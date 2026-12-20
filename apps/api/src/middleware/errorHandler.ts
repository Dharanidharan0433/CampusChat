import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { env } from '../config/env.js';

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ZodError) {
    const fieldErrors: Record<string, string[]> = {};
    const formErrors: string[] = [];
    const summaryMessages: string[] = [];

    for (const issue of err.issues) {
      const topKey = issue.path[0] !== undefined ? String(issue.path[0]) : '';
      if (topKey) {
        fieldErrors[topKey] = fieldErrors[topKey] ?? [];
        if (!fieldErrors[topKey].includes(issue.message)) {
          fieldErrors[topKey].push(issue.message);
        }
      } else if (!formErrors.includes(issue.message)) {
        formErrors.push(issue.message);
      }

      if (!summaryMessages.includes(issue.message)) {
        summaryMessages.push(issue.message);
      }
    }

    const message =
      summaryMessages.length > 0
        ? summaryMessages.slice(0, 3).join('. ')
        : 'Please review the highlighted fields and try again.';

    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message,
        details: { formErrors, fieldErrors },
      },
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
    return;
  }

  // Prisma known unique/FK/transaction timeout errors
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const prismaErr = err as { code?: string; meta?: { target?: string[] } };
    if (prismaErr.code === 'P2002') {
      res.status(409).json({
        error: {
          code: 'CONFLICT',
          message: `Duplicate value for ${prismaErr.meta?.target?.join(', ') || 'unique field'}`,
        },
      });
      return;
    }
    if (prismaErr.code === 'P2025') {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Requested record was not found',
        },
      });
      return;
    }
    if (prismaErr.code === 'P2003') {
      res.status(400).json({
        error: {
          code: 'INVALID_REFERENCE',
          message: 'Referenced record was not found or is no longer available.',
        },
      });
      return;
    }
    if (prismaErr.code === 'P2028' || prismaErr.code === 'P2024') {
      res.status(503).json({
        error: {
          code: 'DATABASE_TIMEOUT',
          message: 'The server took too long to save your changes. Please try again.',
        },
      });
      return;
    }
  }

  if (env.NODE_ENV !== 'test') {
    const summary =
      err instanceof Error ? `${err.name}: ${err.message}` : 'Unknown non-Error exception';
    console.error('Unhandled API Error:', env.NODE_ENV === 'production' ? summary : err);
  }

  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: env.NODE_ENV === 'production' ? 'An unexpected error occurred' : String(err),
    },
  });
}
