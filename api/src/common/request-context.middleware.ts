import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { logger } from './json-logger';
import type { UserContext } from '../auth/auth.types';

export interface RvRequest extends Request {
  traceId?: string;
  user?: UserContext;
}

const TRACE_HEADER_PATTERN = /^[A-Za-z0-9\-_.]{8,128}$/;

/** Assigns a trace id (from x-request-id / traceparent when present) and logs each request as JSON. */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: RvRequest, res: Response, next: NextFunction): void {
    const incoming = req.header('x-request-id');
    const traceparent = req.header('traceparent');
    const fromTraceparent = traceparent?.split('-')[1];
    req.traceId =
      incoming && TRACE_HEADER_PATTERN.test(incoming)
        ? incoming
        : fromTraceparent && /^[0-9a-f]{32}$/.test(fromTraceparent)
          ? fromTraceparent
          : randomUUID();
    res.setHeader('x-trace-id', req.traceId);
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
      if (req.originalUrl.startsWith('/api/health')) return;
      logger.write(res.statusCode >= 500 ? 'error' : 'info', {
        msg: 'request',
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status: res.statusCode,
        durationMs: Math.round(durationMs * 10) / 10,
        traceId: req.traceId,
        userId: req.user?.userId,
      });
    });
    next();
  }
}
