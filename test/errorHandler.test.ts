import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { errorHandler } from '../src/middleware/errorHandler';
import { HttpError, ValidationError } from '../src/errors';

// Pure unit test (no DB): exercises the branches that the HTTP integration tests
// can't easily reach — the generic 500 fallback and the headersSent guard.
function mockRes(headersSent = false) {
  const res = {
    headersSent,
    statusCode: undefined as number | undefined,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

const noopNext = (() => {}) as NextFunction;

describe('errorHandler', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('maps an HttpError to its status with the JSON envelope + details', () => {
    const res = mockRes();
    const err = new ValidationError('Invalid query parameter', [{ field: 'limit', issue: 'bad' }]);
    errorHandler(err, {} as Request, res as unknown as Response, noopNext);
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      error: { message: 'Invalid query parameter', details: [{ field: 'limit', issue: 'bad' }] },
    });
  });

  it('omits details when the HttpError carries none', () => {
    const res = mockRes();
    errorHandler(new HttpError(404, 'Not Found'), {} as Request, res as unknown as Response, noopNext);
    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({ error: { message: 'Not Found' } });
  });

  it('maps an unexpected error to a generic 500 and logs it (no leak)', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = mockRes();
    errorHandler(new Error('boom: secret SQL'), {} as Request, res as unknown as Response, noopNext);
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ error: { message: 'Internal Server Error' } });
    expect(spy).toHaveBeenCalledOnce();
  });

  it('delegates to next when headers are already sent', () => {
    const res = mockRes(true);
    const next = vi.fn();
    const err = new Error('late');
    errorHandler(err, {} as Request, res as unknown as Response, next as unknown as NextFunction);
    expect(next).toHaveBeenCalledWith(err);
    expect(res.statusCode).toBeUndefined();
  });
});
