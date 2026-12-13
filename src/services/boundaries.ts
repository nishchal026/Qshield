/**
 * Module boundaries (interfaces only; no Phase 1 implementations). Owners implement behind these types so the
 * API layer never changes when an implementation lands. All types come from src/contracts.
 */
import type {
  AccessContext, AssessmentRequest, ConsentRecord, CryptographicAsset, DependencyEdge, DomainEvent,
  DomainEventType, EvidenceRecord, EvidenceState, ExternalDiscoveryJob, ImpactSimulation, MigrationPlan,
  NodeRef, Permission, QuantumPassport, SupplierReadiness,
} from '../contracts/index.js';

export type { RecordAssessor } from '../rules/assessRecord.js';

/* ---------- Nishchal: API, access, graph storage, evidence lifecycle, events, discovery, passport verification ---------- */

export interface AccessControl {
  authorize(ctx: AccessContext, permission: Permission, resource: NodeRef): Promise<boolean>;
}

export interface GraphRepository {
  getEdges(ctx: AccessContext, node: NodeRef, direction: 'in' | 'out' | 'both'): Promise<DependencyEdge[]>;
  upsertEdge(ctx: AccessContext, edge: DependencyEdge): Promise<void>;
  getCryptoAssets(ctx: AccessContext, owner: NodeRef): Promise<CryptographicAsset[]>;
}

export interface EvidenceLifecycle {
  record(ctx: AccessContext, evidence: EvidenceRecord): Promise<void>;
  transition(ctx: AccessContext, evidenceId: string, to: EvidenceState, reason: string): Promise<EvidenceRecord>;
  /** Marks evidence past expires_at/review_by as stale; returns affected ids. */
  markStale(ctx: AccessContext, asOf: Date): Promise<string[]>;
}

export interface EventBus {
  publish(event: DomainEvent): Promise<void>;
  subscribe<T extends DomainEventType>(
    type: T, handler: (event: Extract<DomainEvent, { event_type: T }>) => Promise<void>,
  ): () => void;
}

export interface DiscoveryOrchestrator {
  /** Must refuse without an active external_discovery consent. */
  request(ctx: AccessContext, target: NodeRef, consent: ConsentRecord): Promise<ExternalDiscoveryJob>;
}

export type PassportVerification =
  | { valid: true; trust: QuantumPassport['issuer']['trust'] }
  | { valid: false; reason: 'bad_signature' | 'unsigned' | 'revoked' | 'expired' | 'unknown_issuer' | 'malformed'
    /* Phase 03 additions (implemented by services/passport/passportService.ts). */
    | 'unsupported_algorithm' | 'not_yet_valid' | 'revocation_unknown' };

export interface PassportVerifier {
  verify(passport: QuantumPassport, asOf: Date): Promise<PassportVerification>;
}

/* ---------- Saibal: supplier intelligence, propagation, critical path, simulation, optimization, reassessment ---------- */

export interface SupplierIntelligence {
  readiness(ctx: AccessContext, supplierId: string): Promise<SupplierReadiness>;
}

export interface RiskPropagation {
  /** Must terminate on cyclic graphs. */
  propagate(ctx: AccessContext, roots: NodeRef[]): Promise<Map<string, CryptographicAsset['quantum_risk']>>;
}

export interface CriticalPathAnalyzer {
  criticalPath(ctx: AccessContext, planId: string): Promise<string[]>;
}

/**
 * @deprecated Unimplemented legacy signature: ImpactSimulation/MigrationPlan carry float `Money` and fractional effort.
 * The working, integer-minor-unit engine is MigrationEngineService.simulate / .optimize (services/migration) behind
 * POST /api/v1/migration/plans/:id/{simulate,optimize}. Kept only so existing imports compile; do not implement.
 */
export interface ImpactSimulator {
  simulate(ctx: AccessContext, simulation: ImpactSimulation): Promise<ImpactSimulation>;
}

/** @deprecated See ImpactSimulator: superseded by MigrationEngineService.optimize (integer planning model). */
export interface MigrationOptimizer {
  plan(ctx: AccessContext, scopeId: string): Promise<MigrationPlan>;
}

export interface Reassessor {
  onEvent(event: DomainEvent): Promise<DomainEvent[]>;
}

/* ---------- Rahul: CryptoDrishti/CBOM adapter, local sanitization & approval, passport signing, evidence ingestion ---------- */

/** Runs client-side. Raw CBOM never reaches the API; only the approved sanitized request does. */
export interface CbomAdapter {
  toSanitizedRequest(localCbom: unknown): AssessmentRequest;
}

export interface SharingApproval {
  /** Shows the exact outgoing payload; resolves only on explicit customer approval. */
  approve(payload: AssessmentRequest): Promise<{ approved: boolean }>;
}

export interface PassportSigner {
  /** Signs passportSigningInput(passport) and returns the passport with `signature` set. */
  sign(passport: QuantumPassport, keyId: string): Promise<QuantumPassport>;
}

export interface SupplierEvidenceIngestor {
  ingest(ctx: AccessContext, supplierId: string, evidence: EvidenceRecord[]): Promise<void>;
}

/* ---------- Pranav: UI consumes the HTTP API and src/contracts types; no backend interface. ---------- */
