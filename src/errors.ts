// Lightweight HTTP error types shared by the API layer.
//
// Handlers (or the parsers they call) throw these; the error-handler middleware
// turns them into a consistent JSON response. Anything that is NOT an HttpError
// is treated as an unexpected 500.

export interface ErrorDetail {
  field: string;
  issue: string;
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: ErrorDetail[],
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends HttpError {
  constructor(message: string, details?: ErrorDetail[]) {
    super(400, message, details);
  }
}

export class UnauthorizedError extends HttpError {
  constructor(message = 'Authentication required') {
    super(401, message);
  }
}
