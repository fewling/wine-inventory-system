import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { NextFunction, Response } from 'express';
import type { RequestWithContext } from '../guards/api-key-rbac.guard';

@Injectable()
export class RequestLoggerMiddleware implements NestMiddleware {
  use(req: RequestWithContext, res: Response, next: NextFunction): void {
    const startNs = process.hrtime.bigint();
    const rawReqId = req.headers['x-request-id'];
    const incomingId = Array.isArray(rawReqId) ? rawReqId[0] : rawReqId;
    const requestId =
      typeof incomingId === 'string' && incomingId.trim().length > 0 && incomingId.trim().length <= 128
        ? incomingId.trim()
        : randomUUID();

    req.requestId = requestId;
    res.setHeader('X-Request-ID', requestId);

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      const rawRole = req.headers['x-user-role'];
      const headerRole = Array.isArray(rawRole) ? rawRole[0] : rawRole;
      const role =
        req.userRole ??
        (typeof headerRole === 'string' && headerRole.trim().length > 0
          ? headerRole.trim().toUpperCase()
          : null);

      const level =
        res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';

      const logEntry = {
        timestamp: new Date().toISOString(),
        level,
        requestId,
        method: req.method,
        path: (req.originalUrl || req.url || '').split('?')[0],
        statusCode: res.statusCode,
        durationMs: Number(durationMs.toFixed(2)),
        role,
      };

      process.stdout.write(`${JSON.stringify(logEntry)}\n`);
    });

    next();
  }
}
