import express from 'express';
import swaggerUi from 'swagger-ui-express';
import { attachActor, authStub, requireActor } from './middleware/auth';
import { errorHandler } from './middleware/errorHandler';
import { findResources } from './data/resources';
import { openapiSpec } from './openapi';
import { parseListResourcesQuery, parseUserId } from './validation';

export function createApp() {
  const app = express();
  app.use(express.json());

  // Public API docs (no auth): interactive Swagger UI at /docs, raw spec at
  // /openapi.json (importable into Postman/Insomnia/Thunder/VS Code REST Client).
  app.get('/openapi.json', (_req, res) => {
    res.json(openapiSpec);
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapiSpec, {
    customSiteTitle: 'Resources API — Docs',
  }));

  // Authentication stub (reads x-user-id) + actor resolution (looks up the role).
  app.use(authStub);
  app.use(attachActor);

  // GET /resources
  // Caller #1 of the shared findResources path.
  // Access-controlled, filterable (type, status), paginated (limit/offset), validated.
  app.get('/resources', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const { type, status, limit, offset } = parseListResourcesQuery(req.query);

      // Fetch one extra row to learn whether a further page exists, avoiding a
      // second COUNT(*). The extra row is sliced off before responding.
      const rows = await findResources(actor, { type, status, limit: limit + 1, offset });
      const hasNext = rows.length > limit;
      const page = hasNext ? rows.slice(0, limit) : rows;

      // Body stays a bare array (preserving the existing contract); the next-page
      // pointer travels in a Link header (RFC 5988 / GitHub style).
      if (hasNext) {
        res.set('Link', buildNextLink({ type, status, limit, offset: offset + limit }));
      }
      res.json(page);
    } catch (err) {
      next(err);
    }
  });

  // GET /resources/recent
  // Caller #2. The 10 most recent resources visible to the caller.
  app.get('/resources/recent', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const resources = await findResources(actor, { limit: 10 });
      res.json(resources);
    } catch (err) {
      next(err);
    }
  });

  // GET /users/:userId/resources
  // Caller #3. The :userId is a filter, not an authorization grant: a caller
  // sees only the slice of that owner's resources they're allowed to see
  // (their own or shared-with-them; admins see all). This closes the IDOR.
  app.get('/users/:userId/resources', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const ownerId = parseUserId(req.params.userId);
      const resources = await findResources(actor, { ownerId });
      res.json(resources);
    } catch (err) {
      next(err);
    }
  });

  // JSON error handler — must be registered LAST, after all routes.
  app.use(errorHandler);

  return app;
}

function buildNextLink(opts: {
  type?: string;
  status?: string;
  limit: number;
  offset: number;
}): string {
  const params = new URLSearchParams();
  if (opts.type) params.set('type', opts.type);
  if (opts.status) params.set('status', opts.status);
  params.set('limit', String(opts.limit));
  params.set('offset', String(opts.offset));
  return `</resources?${params.toString()}>; rel="next"`;
}
