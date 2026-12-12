import cors from 'cors';
import express, { type Express } from 'express';
import { defaultConfig, type AppConfig } from './config.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { jsonOnly } from './middleware/jsonOnly.js';
import { consoleLogger, type Logger } from './middleware/logger.js';
import { requestContext } from './middleware/requestContext.js';
import { assessRecord, type RecordAssessor } from './rules/assessRecord.js';
import { assessRouter } from './routes/assess.js';
import { healthRouter } from './routes/health.js';

export interface AppDeps {
  config?: Partial<AppConfig>;
  logger?: Logger;
  /** Rule implementation; defaults to rules/assessRecord. Swappable without touching routes. */
  assessor?: RecordAssessor;
}

export function createApp(deps: AppDeps = {}): Express {
  const config = { ...defaultConfig, ...deps.config };
  const logger = deps.logger ?? consoleLogger;
  const app = express();

  app.disable('x-powered-by');
  app.use(requestContext(logger));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(cors({
    origin: config.corsOrigins.length ? config.corsOrigins : false,
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
  }));
  app.use(jsonOnly);
  app.use(express.json({ limit: config.bodyLimit, strict: true, type: 'application/json' }));

  const assess = assessRouter(deps.assessor ?? assessRecord);
  app.use('/health', healthRouter());
  app.use('/api/v1/assess', assess);
  app.use('/assess', assess); // v0.2 compatibility alias

  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}
