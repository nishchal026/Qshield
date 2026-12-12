import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { consoleLogger } from './middleware/logger.js';

const config = loadConfig();
const server = createApp({ config, logger: consoleLogger }).listen(config.port, config.host, () => {
  consoleLogger.info('listening', { host: config.host, port: config.port });
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
