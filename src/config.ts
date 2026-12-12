export interface AppConfig {
  host: string;
  port: number;
  corsOrigins: string[];
  bodyLimit: string;
  /** SQLite file path, or ':memory:'. */
  dbPath: string;
}

export const defaultConfig: AppConfig = { host: '127.0.0.1', port: 3000, corsOrigins: [], bodyLimit: '256kb', dbPath: ':memory:' };

export const DEFAULT_DB_PATH = 'data/qshield.db';

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const port = env.PORT ? Number(env.PORT) : defaultConfig.port;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be an integer 0-65535');
  const bodyLimit = env.BODY_LIMIT?.trim() || defaultConfig.bodyLimit;
  if (!/^\d+(b|kb|mb)$/i.test(bodyLimit)) throw new Error('BODY_LIMIT must look like 256kb');
  return {
    host: env.HOST?.trim() || defaultConfig.host,
    port,
    corsOrigins: (env.CORS_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean),
    bodyLimit,
    dbPath: env.QSHIELD_DB_PATH?.trim() || DEFAULT_DB_PATH,
  };
}
