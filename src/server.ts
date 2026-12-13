import { ApiKeyAuthenticator, loadApiKeys } from './auth/apiKeys.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/database.js';
import { consoleLogger } from './middleware/logger.js';
import { loadPassportKeyring } from './services/passport/keys.js';

const config = loadConfig();
const keys = loadApiKeys();
if (keys.length && process.env.NODE_ENV === 'production') {
  throw new Error('Local API keys are a development mechanism; configure a production identity provider instead.');
}
const authenticator = new ApiKeyAuthenticator(keys);
if (!authenticator.size) consoleLogger.warn('no_api_keys_configured', { effect: 'all v1 graph/evidence requests will be rejected' });
const db = openDatabase(config.dbPath);
const passportKeyring = loadPassportKeyring();
if (!passportKeyring.signing) consoleLogger.warn('no_passport_signing_key', { effect: 'passport issuance returns 503; verification uses the trust store only' });

const server = createApp({ config, logger: consoleLogger, db, authenticator, passportKeyring }).listen(config.port, config.host, () => {
  consoleLogger.info('listening', { host: config.host, port: config.port, api_keys: authenticator.size,
    passport_signing: passportKeyring.signing ? passportKeyring.signing.alg : 'off', trusted_passport_keys: passportKeyring.trusted.length });
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => { db.close(); process.exit(0); }));
}
