import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, type AppDeps } from '../src/app.js';
import type { Logger, LogFields } from '../src/middleware/logger.js';

export const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', name), 'utf8'));

export function captureLogger(): Logger & { lines: string[] } {
  const lines: string[] = [];
  const log = (level: string) => (msg: string, fields?: LogFields) => { lines.push(JSON.stringify({ level, msg, ...fields })); };
  return { lines, info: log('info'), warn: log('warn'), error: log('error') };
}

export function testApp(deps: AppDeps = {}) {
  const logger = captureLogger();
  return { app: createApp({ logger, ...deps }), logger };
}
