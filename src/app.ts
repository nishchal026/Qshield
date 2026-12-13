import cors from 'cors';
import express, { Router, type Express } from 'express';
import { ApiKeyAuthenticator, type Authenticator } from './auth/apiKeys.js';
import { defaultConfig, type AppConfig } from './config.js';
import { openDatabase, type Db } from './db/database.js';
import { authenticate } from './middleware/auth.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { jsonOnly } from './middleware/jsonOnly.js';
import { consoleLogger, type Logger } from './middleware/logger.js';
import { privacyGuard } from './middleware/privacyGuard.js';
import { requestContext } from './middleware/requestContext.js';
import { SqliteEvidenceLifecycle } from './repositories/sqliteEvidenceLifecycle.js';
import { SqliteGraphRepository } from './repositories/sqliteGraphRepository.js';
import { SqliteOrganizationRepository } from './repositories/sqliteOrganizationRepository.js';
import { assessRecord, type RecordAssessor } from './rules/assessRecord.js';
import { assessRouter } from './routes/assess.js';
import { cbomRouter } from './routes/v1/cbom.js';
import { CbomIngestionService } from './services/cbomIngestion.js';
import { healthRouter } from './routes/health.js';
import { evidenceRouter } from './routes/v1/evidence.js';
import { graphRouter } from './routes/v1/graph.js';
import { organizationRouter } from './routes/v1/organization.js';
import { OrganizationSnapshotService } from './services/organizationSnapshot.js';
import { intelligenceRouter } from './routes/v1/intelligence.js';
import { migrationRouter } from './routes/v1/migration.js';
import { SqliteMigrationRepository } from './repositories/sqliteMigrationRepository.js';
import { RiskPropagationService } from './services/intelligence/riskPropagation.js';
import { SupplierReadinessService } from './services/intelligence/supplierReadiness.js';
import { MigrationEngineService } from './services/migration/migrationEngine.js';
import type { EventBus } from './services/boundaries.js';
import { InMemoryEventBus } from './services/eventBus.js';
import { operationsRouter } from './routes/v1/operations.js';
import { passportRouter } from './routes/v1/passports.js';
import { trustRouter } from './routes/v1/trust.js';
import { DiscoveryService } from './services/discovery/discoveryService.js';
import { OperationsService } from './services/operations/operationsService.js';
import { PassportKeyring } from './services/passport/keys.js';
import { PassportService } from './services/passport/passportService.js';
import { ReassessmentService } from './services/reassessment/reassessor.js';
import { TrustNetworkService } from './services/trust/trustNetwork.js';
import type { AccessContext } from './contracts/index.js';

export interface AppDeps {
  config?: Partial<AppConfig>;
  logger?: Logger;
  /** Rule implementation; defaults to rules/assessRecord. Swappable without touching routes. */
  assessor?: RecordAssessor;
  /** SQLite handle; defaults to openDatabase(config.dbPath) (':memory:' unless configured). */
  db?: Db;
  /** Resolves bearer tokens to AccessContext. Default has no keys, so every v1 graph/evidence call is denied. */
  authenticator?: Authenticator;
  eventBus?: EventBus;
  /** Phase 03: passport signing key and trust store. Default: no signing key, empty trust store (issuance 503). */
  passportKeyring?: PassportKeyring;
  /** Phase 03: event-driven reassessment (default on). */
  reassessment?: boolean;
  /** Quiet period before a coalesced post-write reassessment runs (default 250 ms; 0 = synchronous, for tests). */
  reassessmentDelayMs?: number;
}

/** Path prefixes of the authenticated v1 API. /health and /api/v1/assess are not included. */
export const PROTECTED_V1_PATHS = ['/suppliers', '/product-versions', '/business-services', '/crypto-assets', '/graph', '/evidence', '/cbom-ingestions', '/organization', '/intelligence', '/migration',
  // Phase 03
  '/passports', '/trust', '/discovery', '/reassessment', '/actions', '/alerts', '/reports'];

/** Successful writes under these prefixes trigger a reassessment of the caller's scope (after the response). */
const REASSESS_ON_WRITE = /^\/api\/v1\/(suppliers|product-versions|business-services|crypto-assets|graph\/edges|organization|migration\/(plans|tasks|alternatives|commitments))(\/|$)/;

export interface QshieldApp extends Express {
  /** Phase 03 services exposed for the server process and tests (not routes). */
  qshield?: { reassessment: ReassessmentService };
}

export function createApp(deps: AppDeps = {}): QshieldApp {
  const config = { ...defaultConfig, ...deps.config };
  const logger = deps.logger ?? consoleLogger;
  const app: QshieldApp = express();

  app.disable('x-powered-by');
  app.use(requestContext(logger));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(cors({
    origin: config.corsOrigins.length ? config.corsOrigins : false,
    methods: ['GET', 'POST', 'PATCH'],
    allowedHeaders: ['Content-Type', 'X-Request-Id', 'Authorization'],
    exposedHeaders: ['X-Request-Id'],
  }));
  app.use(jsonOnly);
  app.use(express.json({ limit: config.bodyLimit, strict: true, type: 'application/json' }));

  const assess = assessRouter(deps.assessor ?? assessRecord);
  app.use('/health', healthRouter());
  app.use('/api/v1/assess', assess);
  app.use('/assess', assess); // v0.2 compatibility alias

  const db = deps.db ?? openDatabase(config.dbPath);
  const events = deps.eventBus ?? new InMemoryEventBus(logger);
  const v1 = Router();
  v1.use(PROTECTED_V1_PATHS, authenticate(deps.authenticator ?? new ApiKeyAuthenticator([])), privacyGuard);
  const graph = new SqliteGraphRepository(db);
  const evidence = new SqliteEvidenceLifecycle(db, events, logger);
  v1.use(graphRouter(graph));
  v1.use(evidenceRouter(evidence));
  const cbom = new CbomIngestionService(db, graph, evidence);
  const organizations = new SqliteOrganizationRepository(db, graph);
  v1.use(cbomRouter(cbom));
  v1.use(organizationRouter(organizations, new OrganizationSnapshotService(organizations, graph, evidence, cbom)));
  const migration = new SqliteMigrationRepository(db);
  const intelligenceDeps = { organizations, graph, evidence, cbom, migration };
  const engine = new MigrationEngineService(intelligenceDeps);
  v1.use(intelligenceRouter({ deps: intelligenceDeps, readiness: new SupplierReadinessService(intelligenceDeps), risk: new RiskPropagationService(intelligenceDeps), engine }));
  v1.use(migrationRouter(migration, engine));

  // Phase 03: passports, trust network, discovery, continuous reassessment, actions, alerts and reports.
  const passports = new PassportService(db, intelligenceDeps, deps.passportKeyring ?? new PassportKeyring(null, []), events, logger);
  const trust = new TrustNetworkService(db, passports, events, logger);
  passports.setGrantCheck((ctx, owner, id) => trust.grantCoversPassport(ctx, owner, id));
  const reassessment = new ReassessmentService(db, intelligenceDeps, engine, logger);
  const reassessOn = deps.reassessment !== false;
  if (reassessOn) {
    reassessment.subscribe(events);
    // Writes with no domain event (registry, plans, commitments) trigger a run once the response has been sent.
    app.use((req, res, next) => {
      if ((req.method === 'POST' || req.method === 'PATCH') && REASSESS_ON_WRITE.test(req.path)) {
        res.on('finish', () => {
          const ctx = res.locals.access as AccessContext | undefined;
          if (ctx && res.statusCode >= 200 && res.statusCode < 300 && !/\/(simulate|optimize)$/.test(req.path)) {
            reassessment.schedule(ctx, req.path.includes('/migration/commitments') ? 'supplier_migration_commitment' : 'registry_update', [], deps.reassessmentDelayMs ?? 250);
          }
        });
      }
      next();
    });
  }
  const discovery = new DiscoveryService(db, cbom, reassessOn ? (ctx, supplierId) => { reassessment.trigger(ctx, 'discovery_import', null, [supplierId]); } : undefined);
  v1.use(passportRouter(passports));
  v1.use(trustRouter(trust));
  v1.use(operationsRouter({ discovery, reassessment, operations: new OperationsService(intelligenceDeps, engine, passports, trust, reassessment), evidence }));
  app.use('/api/v1', v1);
  app.qshield = { reassessment };

  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}
