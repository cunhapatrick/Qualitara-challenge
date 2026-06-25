import express from 'express';
import swaggerUi from 'swagger-ui-express';
import { authStub } from './middleware/auth';
import { errorHandler } from './middleware/errorHandler';
import { findResources } from './data/resources';
import { openapiSpec } from './openapi';
import { parseListResourcesQuery, parseUserId } from './validation';

export function createApp() {
  const app = express();
  app.use(express.json());
  app.use(authStub);

  // API docs: interactive Swagger UI at /docs, raw spec at /openapi.json
  // (importable into Postman/Insomnia/Thunder/VS Code REST Client).
  app.get('/openapi.json', (_req, res) => {
    res.json(openapiSpec);
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapiSpec, {
    customSiteTitle: 'Resources API — Docs',
  }));

  // GET /resources
  // Caller #1 of the shared findResources path.
  // Filterable (type, status), paginated (limit/offset), and input-validated.
  app.get('/resources', async (req, res, next) => {
    try {
      const { type, status, limit, offset } = parseListResourcesQuery(req.query);

      // Fetch one extra row to learn whether a further page exists, avoiding a
      // second COUNT(*). The extra row is sliced off before responding.
      const rows = await findResources({ type, status, limit: limit + 1, offset });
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
  // Caller #2 of the shared findResources path. Relies on the fixed default
  // ordering (created_at DESC, id DESC) for the 10 most recent.
  app.get('/resources/recent', async (_req, res, next) => {
    try {
      const resources = await findResources({ limit: 10 });
      res.json(resources);
    } catch (err) {
      next(err);
    }
  });

  // GET /users/:userId/resources
  // Caller #3 of the shared findResources path.
  // Phase 1 validates the path param; Phase 2 makes the caller's own scope the
  // source of truth (fixing the IDOR).
  app.get('/users/:userId/resources', async (req, res, next) => {
    try {
      const ownerId = parseUserId(req.params.userId);
      const resources = await findResources({ ownerId });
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
