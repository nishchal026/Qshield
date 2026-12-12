import type { ErrorRequestHandler, RequestHandler, Response } from 'express';
import type { core } from 'zod';
import { RuleOutputError } from '../services/assessmentService.js';
import type { Logger } from './logger.js';

export interface ErrorIssue { path: string; reason: string }

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly issues?: ErrorIssue[]) {
    super(message);
  }
}

/** Safe error body: code, message, request id and field paths with reasons. Never includes submitted values. */
export function sendError(res: Response, err: ApiError): void {
  res.status(err.status).json({
    error: {
      code: err.code,
      message: err.message,
      request_id: res.locals.requestId,
      ...(err.issues ? { issues: err.issues } : {}),
    },
  });
}

const MAX_ISSUES = 20;

/** Maps Zod issues to reasons built from issue metadata only (Zod messages and unknown key names are not echoed). */
export function toSafeIssues(issues: readonly core.$ZodIssue[]): ErrorIssue[] {
  return issues.slice(0, MAX_ISSUES).map((issue) => {
    const path = issue.path.length ? issue.path.map(String).join('.') : '(root)';
    switch (issue.code) {
      case 'invalid_type':
        return { path, reason: issue.input === undefined ? 'required' : `expected ${issue.expected}` };
      case 'unrecognized_keys':
        return { path, reason: `unknown field(s) not allowed (${issue.keys.length})` };
      case 'invalid_format':
        return { path, reason: 'invalid format' };
      case 'invalid_value':
        return { path, reason: 'value not allowed' };
      case 'too_small':
        return { path, reason: issue.origin === 'array' ? `must contain at least ${issue.minimum} item(s)` : 'too small' };
      case 'too_big':
        return { path, reason: issue.origin === 'array' ? `must contain at most ${issue.maximum} item(s)` : 'too large' };
      case 'custom':
        return { path, reason: issue.message };
      default:
        return { path, reason: 'invalid' };
    }
  });
}

export const notFound: RequestHandler = (_req, res) => {
  sendError(res, new ApiError(404, 'not_found', 'Route not found.'));
};

/** Final error handler. Never logs or returns err.message/err.body (body-parser includes raw input there). */
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err, _req, res, _next) => {
    if (err instanceof ApiError) return sendError(res, err);
    const type = typeof err === 'object' && err !== null ? (err as { type?: unknown }).type : undefined;
    switch (type) {
      case 'entity.parse.failed':
        return sendError(res, new ApiError(400, 'invalid_json', 'Request body is not valid JSON.'));
      case 'entity.too.large':
        return sendError(res, new ApiError(413, 'payload_too_large', 'Request body exceeds the size limit.'));
      case 'encoding.unsupported':
      case 'charset.unsupported':
        return sendError(res, new ApiError(415, 'unsupported_media_type', 'Unsupported content encoding or charset.'));
    }
    if (err instanceof RuleOutputError) {
      logger.error('assessment_rule_failed', { request_id: res.locals.requestId, record_index: err.index });
      return sendError(res, new ApiError(500, 'assessment_failed', 'Assessment could not be completed.'));
    }
    logger.error('unhandled_error', { request_id: res.locals.requestId, error_name: err instanceof Error ? err.name : 'unknown' });
    return sendError(res, new ApiError(500, 'internal_error', 'Internal server error.'));
  };
}
