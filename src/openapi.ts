// OpenAPI 3.0 description of the API, served as Swagger UI at /docs and as raw
// JSON at /openapi.json. Hand-written (single source of truth, version
// controlled) rather than generated, so it stays small and explicit.
//
// Import http://localhost:3000/openapi.json into any REST client (Postman,
// Insomnia, Thunder Client, the VS Code REST Client …) or just use the
// "Try it out" buttons in /docs.

export const openapiSpec: Record<string, unknown> = {
  openapi: '3.0.3',
  info: {
    title: 'Resources API',
    version: '1.0.0',
    description:
      'List "resources" over Postgres. Phase 1 brings GET /resources to ' +
      'production quality: filtering by type/status, offset pagination, and ' +
      'validated input with JSON 400s.',
  },
  servers: [{ url: 'http://localhost:3000', description: 'Local dev' }],
  tags: [{ name: 'resources', description: 'Resource listing endpoints' }],
  paths: {
    '/resources': {
      get: {
        tags: ['resources'],
        summary: 'List resources (filterable, paginated)',
        description:
          'Returns a page of resources ordered newest-first (created_at DESC, ' +
          'id DESC). When more rows exist, a `Link` header with rel="next" ' +
          'points at the next page. The body is always a bare JSON array.',
        parameters: [
          { $ref: '#/components/parameters/XUserId' },
          {
            name: 'type',
            in: 'query',
            required: false,
            schema: { type: 'string' },
            description: 'Filter by type. Unknown values are valid and match nothing.',
            example: 'doc',
          },
          {
            name: 'status',
            in: 'query',
            required: false,
            schema: { type: 'string' },
            description: 'Filter by status. Unknown values are valid and match nothing.',
            example: 'draft',
          },
          {
            name: 'limit',
            in: 'query',
            required: false,
            schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
            description: 'Page size (1–100).',
          },
          {
            name: 'offset',
            in: 'query',
            required: false,
            schema: { type: 'integer', minimum: 0, default: 0 },
            description: 'Number of rows to skip.',
          },
        ],
        responses: {
          '200': {
            description: 'A page of resources, newest first.',
            headers: {
              Link: {
                description:
                  'RFC 5988 pagination link to the next page; present only when more rows exist.',
                schema: { type: 'string' },
                example: '</resources?limit=10&offset=10>; rel="next"',
              },
            },
            content: {
              'application/json': {
                schema: { type: 'array', items: { $ref: '#/components/schemas/Resource' } },
              },
            },
          },
          '400': { $ref: '#/components/responses/BadRequest' },
        },
      },
    },
    '/resources/recent': {
      get: {
        tags: ['resources'],
        summary: 'The 10 most recently created resources',
        parameters: [{ $ref: '#/components/parameters/XUserId' }],
        responses: {
          '200': {
            description: 'Up to 10 resources, newest first.',
            content: {
              'application/json': {
                schema: { type: 'array', items: { $ref: '#/components/schemas/Resource' } },
              },
            },
          },
        },
      },
    },
    '/users/{userId}/resources': {
      get: {
        tags: ['resources'],
        summary: 'Resources owned by a user',
        parameters: [
          { $ref: '#/components/parameters/XUserId' },
          {
            name: 'userId',
            in: 'path',
            required: true,
            schema: { type: 'integer', minimum: 1 },
            description: 'Owner user id (positive integer).',
            example: 2,
          },
        ],
        responses: {
          '200': {
            description: "The user's resources, newest first.",
            content: {
              'application/json': {
                schema: { type: 'array', items: { $ref: '#/components/schemas/Resource' } },
              },
            },
          },
          '400': { $ref: '#/components/responses/BadRequest' },
        },
      },
    },
  },
  components: {
    parameters: {
      XUserId: {
        name: 'x-user-id',
        in: 'header',
        required: false,
        schema: { type: 'integer' },
        description:
          'Auth stub: populates req.userId. Currently ignored by the data layer ' +
          '(it is wired into access control in Phase 2).',
        example: 2,
      },
    },
    responses: {
      BadRequest: {
        description: 'Invalid query or path parameter.',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/Error' },
            example: {
              error: {
                message: 'Invalid query parameter',
                details: [{ field: 'limit', issue: 'must be an integer between 1 and 100' }],
              },
            },
          },
        },
      },
    },
    schemas: {
      Resource: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'bigint serialized as a string', example: '30' },
          owner_id: { type: 'string', example: '2' },
          type: { type: 'string', example: 'doc' },
          status: { type: 'string', example: 'draft' },
          title: { type: 'string', example: 'doc #30' },
          created_at: { type: 'string', format: 'date-time' },
          updated_at: { type: 'string', format: 'date-time' },
        },
        required: ['id', 'owner_id', 'type', 'status', 'title', 'created_at', 'updated_at'],
      },
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              message: { type: 'string' },
              details: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    field: { type: 'string' },
                    issue: { type: 'string' },
                  },
                  required: ['field', 'issue'],
                },
              },
            },
            required: ['message'],
          },
        },
        required: ['error'],
      },
    },
  },
};
