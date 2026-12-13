import { z } from 'zod';
import { AssessmentRequestSchema, AssessmentResponseSchema } from './assessment.js';
import { CbomIngestionRequestSchema, CbomIngestionSchema } from './cbom.js';
import { CONTRACT_VERSION, MigrationBudgetSchema } from './common.js';
import * as d from './domain.js';
import * as e from './events.js';
import * as o from './organization.js';
import * as m from './migration.js';
import * as i from './intelligence.js';

/** Every published schema, by name. Single source for fixtures tests and JSON Schema generation. */
export const DomainSchemas = {
  Organization: d.OrganizationSchema,
  Supplier: d.SupplierSchema,
  SupplierProductVersion: d.SupplierProductVersionSchema,
  CryptographicAsset: d.CryptographicAssetSchema,
  BusinessService: d.BusinessServiceSchema,
  DependencyEdge: d.DependencyEdgeSchema,
  EvidenceRecord: d.EvidenceRecordSchema,
  AssessmentScope: d.AssessmentScopeSchema,
  ConsentRecord: d.ConsentRecordSchema,
  SupplierReadiness: d.SupplierReadinessSchema,
  MigrationTask: d.MigrationTaskSchema,
  MigrationBlocker: d.MigrationBlockerSchema,
  ImpactSimulation: d.ImpactSimulationSchema,
  MigrationPlan: d.MigrationPlanSchema,
  QuantumPassport: d.QuantumPassportSchema,
} as const;

export const IntegrationSchemas = {
  ExternalDiscoveryJob: e.ExternalDiscoveryJobSchema,
  SupplierEvidenceUpdate: e.SupplierEvidenceUpdateSchema,
  MigrationReplanRequested: e.MigrationReplanRequestedSchema,
  ActionItem: e.ActionItemSchema,
  SupplierInvitation: e.SupplierInvitationSchema,
  EvidenceAccessGrant: e.EvidenceAccessGrantSchema,
  EvidenceRequest: e.EvidenceRequestSchema,
  SupplierMigrationCommitment: e.SupplierMigrationCommitmentSchema,
  ThreatAdvisory: e.ThreatAdvisorySchema,
  PassportRevocation: e.PassportRevocationSchema,
} as const;

export const ApiSchemas = {
  AssessmentRequest: AssessmentRequestSchema,
  AssessmentResponse: AssessmentResponseSchema,
  DomainEvent: e.DomainEventSchema,
  CbomIngestionRequest: CbomIngestionRequestSchema,
  CbomIngestion: CbomIngestionSchema,
  MigrationBudget: MigrationBudgetSchema,
  OrganizationUpdate: o.OrganizationUpdateSchema,
  OrganizationSnapshot: o.OrganizationSnapshotSchema,
  SupplierUpdate: o.SupplierUpdateSchema,
  ProductVersionUpdate: o.ProductVersionUpdateSchema,
  BusinessServiceUpdate: o.BusinessServiceUpdateSchema,
  CryptoAssetUpdate: o.CryptoAssetUpdateSchema,
  PlanningPlan: m.PlanningPlanSchema,
  PlanningPlanCreate: m.PlanningPlanCreateSchema,
  PlanningPlanUpdate: m.PlanningPlanUpdateSchema,
  PlanTask: m.PlanTaskSchema,
  PlanTaskCreate: m.PlanTaskCreateSchema,
  PlanTaskUpdate: m.PlanTaskUpdateSchema,
  MigrationAlternative: m.MigrationAlternativeSchema,
  MigrationAlternativeCreate: m.MigrationAlternativeCreateSchema,
  MigrationAlternativeUpdate: m.MigrationAlternativeUpdateSchema,
  SupplierCommitmentCreate: m.SupplierCommitmentCreateSchema,
  PlanEvaluation: m.PlanEvaluationSchema,
  SimulationRequest: m.SimulationRequestSchema,
  SimulationResult: m.SimulationResultSchema,
  OptimizationRequest: m.OptimizationRequestSchema,
  OptimizationResult: m.OptimizationResultSchema,
  CryptoInventoryReport: i.CryptoInventoryReportSchema,
  SupplierReadinessList: i.SupplierReadinessListSchema,
  RiskPropagationReport: i.RiskPropagationReportSchema,
  BlastRadiusReport: i.BlastRadiusReportSchema,
  MigrationBlockerReport: i.MigrationBlockerReportSchema,
} as const;

export const AllSchemas: Record<string, z.ZodType> = { ...ApiSchemas, ...DomainSchemas, ...IntegrationSchemas };

/** JSON Schema (draft 2020-12) artifacts derived from the Zod schemas. Uniqueness refinements are not representable. */
export function buildJsonSchemas(): Record<string, object> {
  const out: Record<string, object> = {};
  for (const [name, schema] of Object.entries(AllSchemas)) {
    out[name] = {
      $id: `urn:qshield:contracts:v1:${name}`,
      title: `Qshield ${name} v${CONTRACT_VERSION}`,
      ...z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input', unrepresentable: 'any' }),
    };
  }
  return out;
}
