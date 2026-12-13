import type { RequestHandler } from 'express';
import { ApiError } from './errors.js';

/**
 * Defence in depth for remote v1 write APIs (schemas already restrict most fields to ID/token patterns).
 * Rejects bodies whose free-text values look like local file paths, source code, key material, credentials or raw
 * CBOM. The offending value and its key are never echoed or logged.
 */
const SENSITIVE: RegExp[] = [
  /(^|[\s"'(=])[A-Za-z]:[\\/]/, // Windows drive path
  /\\\\[A-Za-z0-9._-]+\\/, // UNC path
  /(^|[\s"'(=])(~|\.{1,2})?\/(home|users|etc|var|tmp|opt|usr|root|srv|mnt|src|app)\b/i, // POSIX path
  /\.\.[\\/]/, // traversal
  /\bfile:\/\//i,
  /-----BEGIN [A-Z ]*(PRIVATE KEY|CERTIFICATE|PGP)/,
  /\b(password|passwd|secret|api[_-]?key|access[_-]?token|private[_-]?key)\s*[:=]/i,
  /\b(AKIA|ASIA)[0-9A-Z]{16}\b/, // cloud access key id
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./, // JWT
  /\b(import|package|#include|using)\s+[\w.<>"]+\s*;/,
  /\b(function|def|class|const|let|var|return)\s+[A-Za-z_$][\w$]*\s*[({=:]/,
  /\b(public|private|protected|static|void)\s+[\w<>[\]]+\s+\w+\s*\(/,
  /[{};]\s*$|^\s*[{}]|=>|::|<\?xml|<\/?[a-z][\w-]*[\s>]/im,
  /\b(bomFormat|cryptoProperties|cyclonedx|specVersion)\b/i,
  /[\r\n\u0000]/,
];

const MAX_DEPTH = 12;

function findSensitive(value: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH) return true;
  if (typeof value === 'string') return SENSITIVE.some((re) => re.test(value));
  if (Array.isArray(value)) return value.some((v) => findSensitive(v, depth + 1));
  if (value && typeof value === 'object') {
    return Object.entries(value).some(([k, v]) => findSensitive(k, depth + 1) || findSensitive(v, depth + 1));
  }
  return false;
}

export const privacyGuard: RequestHandler = (req, _res, next) => {
  if (req.body !== undefined && findSensitive(req.body)) {
    return next(new ApiError(400, 'sensitive_content_rejected',
      'Request contains content resembling a file path, source code, credential, key material or raw CBOM.'));
  }
  next();
};

export const containsSensitive = (value: unknown): boolean => findSensitive(value);
