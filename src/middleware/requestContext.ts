import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Logger } from './logger.js';

const INCOMING_ID = /^[A-Za-z0-9._-]{8,64}$/;

/** Assigns X-Request-Id (accepting a well-formed incoming one) and logs method, path, status and duration only. */
export function requestContext(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const incoming = req.get('x-request-id');
    const requestId = incoming && INCOMING_ID.test(incoming) ? incoming : randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    const path = (req.originalUrl.split('?')[0] ?? '').slice(0, 128);
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      logger.info('request', {
        request_id: requestId,
        method: req.method,
        path,
        status: res.statusCode,
        duration_ms: Number((process.hrtime.bigint() - start) / 1_000_000n),
      });
    });
    next();
  };
}
