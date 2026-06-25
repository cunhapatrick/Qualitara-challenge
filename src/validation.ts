import { Request } from 'express';
import { ErrorDetail, ValidationError } from './errors';

// Hand-rolled query/param parsing for the API layer (no schema lib — `zod` is
// intentionally not a dependency). Keeping this out of findResources() lets the
// data layer stay a pure, HTTP-agnostic function.
//
// Parsers collect ALL problems and throw a single ValidationError, so a bad
// request reports every offending field at once.

export const DEFAULT_LIMIT = 50; // must stay >= the seeded row count so an
export const MAX_LIMIT = 100; //    unparameterised GET /resources returns all.

export interface ListResourcesQuery {
  type?: string;
  status?: string;
  limit: number;
  offset: number;
}

export function parseListResourcesQuery(query: Request['query']): ListResourcesQuery {
  const details: ErrorDetail[] = [];

  const type = parseFilter(query.type, 'type', details);
  const status = parseFilter(query.status, 'status', details);
  const limit = parseBoundedInt(query.limit, 'limit', { def: DEFAULT_LIMIT, min: 1, max: MAX_LIMIT }, details);
  const offset = parseBoundedInt(query.offset, 'offset', { def: 0, min: 0 }, details);

  if (details.length > 0) {
    throw new ValidationError('Invalid query parameter', details);
  }
  return { type, status, limit, offset };
}

export function parseUserId(param: string): number {
  if (!/^\d+$/.test(param) || Number(param) < 1) {
    throw new ValidationError('Invalid path parameter', [
      { field: 'userId', issue: 'must be a positive integer' },
    ]);
  }
  return Number(param);
}

// --- internals ---------------------------------------------------------------

// Express/qs parses `?k=a&k=b` into an array and `?k[x]=1` into an object;
// every parameter we accept must be a single scalar string.
function asSingleString(value: unknown, field: string, details: ErrorDetail[]): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    details.push({ field, issue: 'must be a single value' });
    return undefined;
  }
  return value;
}

function parseFilter(value: unknown, field: string, details: ErrorDetail[]): string | undefined {
  const raw = asSingleString(value, field, details);
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed === '') {
    details.push({ field, issue: 'must not be empty' });
    return undefined;
  }
  // No whitelist: unknown values are valid filters that simply match nothing.
  return trimmed;
}

interface IntBounds {
  def: number;
  min: number;
  max?: number;
}

function parseBoundedInt(value: unknown, field: string, bounds: IntBounds, details: ErrorDetail[]): number {
  const raw = asSingleString(value, field, details);
  if (raw === undefined) return bounds.def; // not provided (or already flagged)

  // `^\d+$` rejects negatives, decimals, whitespace and non-numerics outright.
  if (!/^\d+$/.test(raw)) {
    details.push({ field, issue: boundsMessage(bounds) });
    return bounds.def;
  }
  const n = Number(raw);
  if (n < bounds.min || (bounds.max !== undefined && n > bounds.max)) {
    details.push({ field, issue: boundsMessage(bounds) });
    return bounds.def;
  }
  return n;
}

function boundsMessage(bounds: IntBounds): string {
  return bounds.max !== undefined
    ? `must be an integer between ${bounds.min} and ${bounds.max}`
    : `must be an integer >= ${bounds.min}`;
}
