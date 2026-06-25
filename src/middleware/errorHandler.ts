import { NextFunction, Request, Response } from 'express';
import { HttpError } from '../errors';

// Central JSON error handler. Registered LAST in createApp(), after all routes.
//
// Without this, thrown errors (and the ValidationErrors raised by the query
// parsers) fall through to Express's default HTML 500 — so "clear error
// responses" would not actually exist. Every error becomes a JSON envelope:
//
//   { "error": { "message": "...", "details"?: [{ "field", "issue" }] } }
//
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  // If headers are already sent, delegate to Express's default handler.
  if (res.headersSent) {
    return next(err);
  }

  if (err instanceof HttpError) {
    return res.status(err.status).json({
      error: {
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    });
  }

  // Unexpected error: log server-side, never leak the stack/SQL to the client.
  console.error(err);
  return res.status(500).json({ error: { message: 'Internal Server Error' } });
}
