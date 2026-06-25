import { NextFunction, Request, Response } from 'express';
import { findActorById } from '../data/users';
import type { Actor } from '../data/resources';
import { UnauthorizedError } from '../errors';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: number;
      actor?: Actor;
    }
  }
}

// Auth STUB — there is no real authentication here. It simply reads the
// `x-user-id` header and attaches the claimed id to the request.
export function authStub(req: Request, _res: Response, next: NextFunction) {
  const header = req.header('x-user-id');
  req.userId = header ? Number(header) : undefined;
  next();
}

// Resolves the authorization context (role) for the claimed user id. The stub
// only carries the id, so the role — needed for the admin bypass — is looked up
// here, once per request. A missing/invalid/unknown id simply leaves req.actor
// undefined; endpoints decide whether to require it (see requireActor).
export async function attachActor(req: Request, _res: Response, next: NextFunction) {
  try {
    const id = req.userId;
    if (id !== undefined && Number.isInteger(id) && id > 0) {
      const actor = await findActorById(id);
      if (actor) req.actor = actor;
    }
    next();
  } catch (err) {
    next(err);
  }
}

// Guards a handler: returns the resolved actor or throws 401. Authentication is
// checked before input validation so unauthenticated callers get a uniform 401.
export function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new UnauthorizedError();
  }
  return req.actor;
}
