import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { ApiError } from '../lib/http';
import { env } from '../env';

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({ error: { code: 'route_not_found' } });
}

/**
 * Single exit point for every failure. The response always carries a stable
 * `code` the client translates; human-readable text never comes from the API.
 */
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ApiError) {
    res.status(err.status).json({ error: { code: err.code, details: err.details } });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'validation_error',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      const target = (err.meta?.target as string[] | undefined)?.join(', ');
      res.status(409).json({ error: { code: 'duplicate_value', details: { target } } });
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json({ error: { code: 'not_found' } });
      return;
    }
    if (err.code === 'P2003') {
      res.status(409).json({ error: { code: 'related_records_exist' } });
      return;
    }
  }

  // eslint-disable-next-line no-console
  console.error('[unhandled]', err);

  res.status(500).json({
    error: {
      code: 'internal_error',
      details: env.isProd ? undefined : String(err instanceof Error ? err.stack : err),
    },
  });
}
