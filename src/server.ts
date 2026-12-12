import { ApiKeyAuthenticator, loadApiKeys } from './auth/apiKeys.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/database.js';
import { consoleLogger } from './middleware/logger.js';

const config = loadConfig();
const keys = loadApiKeys();
if (keys.length && process.env.NODE_ENV === 'production') {
  throw new Error('Local API keys are a development mechanism; configure a production identity provider instead.');
}
const authenticator = new ApiKeyAuthenticator(keys);
if (!authenticator.size) consoleLogger.warn('no_api_keys_configured', { effect: 'all v1 graph/evidence requests will be rejected' });
const db = openDatabase(config.dbPath);

const server = createApp({ config, logger: consoleLogger, db, authenticator }).listen(config.port, config.host, () => {
  consoleLogger.info('listening', { host: config.host, port: config.port, api_keys: authenticator.size });
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => { db.close(); process.exit(0); }));
}
