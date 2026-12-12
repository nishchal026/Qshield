import type { RequestHandler } from 'express';
import { ApiError } from './errors.js';

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH']);

/** Rejects non-JSON bodies (multipart, form, text, CBOM XML) before any parsing. */
export const jsonOnly: RequestHandler = (req, _res, next) => {
  if (BODY_METHODS.has(req.method) && req.is('application/json') !== 'application/json') {
    return next(new ApiError(415, 'unsupported_media_type', 'Content-Type must be application/json.'));
  }
  next();
};
