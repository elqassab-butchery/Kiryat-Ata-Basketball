import { z } from 'zod';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

/// An error we deliberately surface to the client. `code` is a stable string the
/// frontend maps to a translated message, so the API never sends Hebrew/Arabic.
export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message?: string, details?: unknown) {
    super(message ?? code);
    this.status = status;
    this.code = code;
    this.details = details;
    Error.captureStackTrace?.(this, ApiError);
  }

  static badRequest(code = 'bad_request', details?: unknown) {
    return new ApiError(400, code, code, details);
  }
  static unauthorized(code = 'unauthorized') {
    return new ApiError(401, code);
  }
  static forbidden(code = 'forbidden') {
    return new ApiError(403, code);
  }
  static notFound(code = 'not_found') {
    return new ApiError(404, code);
  }
  static conflict(code = 'conflict', details?: unknown) {
    return new ApiError(409, code, code, details);
  }
  static tooMany(code = 'too_many_requests') {
    return new ApiError(429, code);
  }
}

/// Wraps an async route so rejected promises reach the error middleware.
export function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

/**
 * A boolean read from a query string.
 *
 * `z.coerce.boolean()` cannot be used for this: it applies JavaScript's own
 * truthiness, and the string "false" is truthy, so `?flag=false` arrived as
 * true. Every filter built that way was stuck permanently on — which is how the
 * admin subscriptions tab came to hide paid families no matter what the
 * checkbox said.
 *
 * Only "true" and "1" mean true here; everything else, including an absent
 * parameter, means false.
 */
export const queryBoolean = z
  .union([z.string(), z.boolean()])
  .optional()
  .transform((value) => value === true || value === 'true' || value === '1');
