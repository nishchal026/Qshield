import type { OrganizationSnapshot } from "../types/domain";

export const forayDataset: OrganizationSnapshot = {
  organization: {
    id: "org-foray",
    name: "Foray National Bank",
    domain: "foray.example",
    industry: "Banking",
    authorized: true,
    budget: { amountMinor: 1_850_000_000, currency: "USD" }, // USD 18.5M (fictional), in cents
    targetDeadline: "2028-12-31",
    assessmentMode: "full-graph",
  },
  suppliers: [
    { id: "sup-nimbus", name: "Nimbus Ledger Systems", tier: 1, fictional: true, readiness: "partial", relationshipStatus: "active", evidenceStatus: "confirmed" },
    { id: "sup-helix", name: "Helix HSM Works", tier: 1, fictional: true, readiness: "blocked", relationshipStatus: "active", evidenceStatus: "verified" },
    { id: "sup-cipher", name: "CipherBridge Networks", tier: 2, fictional: true, readiness: "partial", relationshipStatus: "pilot", evidenceStatus: "observed" },
    { id: "sup-sentinel", name: "SentinelSecure Components", tier: 2, fictional: true, readiness: "unknown", relationshipStatus: "review", evidenceStatus: "unknown" },
    { id: "sup-apex", name: "Apex Core Libraries", tier: 3, fictional: true, readiness: "partial", relationshipStatus: "active", evidenceStatus: "inferred" },
  ],
  products: [
    { id: "prd-hsm-01", name: "Helix HSM Firmware 7.4", supplierId: "sup-helix", category: "firmware", pqcCapable: false, targetAvailability: "2030-06-30" },
    { id: "prd-ledger-02", name: "Nimbus Ledger Gateway", supplierId: "sup-nimbus", category: "application", pqcCapable: true },
    { id: "prd-net-03", name: "CipherBridge PQ Tunnel", supplierId: "sup-cipher", category: "service", pqcCapable: null },
    { id: "prd-core-04", name: "Apex Cryptographic Core", supplierId: "sup-apex", category: "library", pqcCapable: false },
  ],
  assets: [
    { id: "asset-rsa", name: "Banking RSA Signing Estate", algorithm: "RSA-2048", assetType: "signature", evidenceStatus: "verified", ownerId: "org-foray", expiresAt: "2029-03-31", purpose: "Transaction signing", keySize: 2048, supplierId: "sup-nimbus", productVersion: "Ledger Gateway 2.6", exposure: "potential" },
    { id: "asset-tls", name: "Customer Portal TLS", algorithm: "ECDSA P-256 / TLS 1.2", assetType: "tls", evidenceStatus: "observed", ownerId: "sup-cipher", expiresAt: "2027-11-30", purpose: "Customer transport", keySize: 256, supplierId: "sup-cipher", productVersion: "CipherBridge PQ 1.0", exposure: "confirmed" },
    { id: "asset-hsm", name: "HSM Root Key Protection", algorithm: "RSA-3072", assetType: "key", evidenceStatus: "confirmed", ownerId: "sup-helix", purpose: "Root key protection", keySize: 3072, supplierId: "sup-helix", productVersion: "HSM Firmware 7.4", exposure: "confirmed" },
  ],
  discoveryFindings: [
    { id: "disc-dns-1", name: "hsm.foray.example", type: "domain", source: "DNS", timestamp: "2026-10-16T09:12:00Z", confidence: "high", status: "inferred", evidenceStatus: "observed", detail: "Potential HSM management endpoint associated with fictional Helix HSM Works.", fictional: true },
    { id: "disc-ct-1", name: "gateway.foray.example", type: "certificate", source: "Certificate Transparency", timestamp: "2026-10-16T09:18:00Z", confidence: "medium", status: "inferred", evidenceStatus: "claimed", detail: "Certificate chain suggests a fictional Nimbus Ledger Systems gateway.", fictional: true },
    { id: "disc-tls-1", name: "portal.foray.example", type: "tls", source: "authorized TLS", timestamp: "2026-10-16T09:24:00Z", confidence: "high", status: "confirmed", evidenceStatus: "observed", detail: "Authorized mock TLS result observed ECDSA P-256 and TLS 1.2.", fictional: true },
  ],
  applications: [
    { id: "app-payments", name: "Payments Authorization API", owner: "Payments Platform", criticality: "critical", productIds: ["prd-hsm-01"], assetIds: ["asset-hsm"] },
    { id: "app-portal", name: "Digital Banking Web Application", owner: "Digital Channels", criticality: "high", productIds: ["prd-net-03"], assetIds: ["asset-tls"] },
    { id: "app-treasury", name: "Treasury Core Application", owner: "Treasury Operations", criticality: "critical", productIds: ["prd-ledger-02", "prd-core-04"], assetIds: ["asset-rsa"] },
  ],
  evidence: [
    { id: "ev-cbom-1", subjectId: "org-foray", subjectType: "organization", status: "verified", source: "CBOM", summary: "Fictional inventory confirms RSA signing usage across the core banking estate.", observedAt: "2026-10-14", fictional: true },
    { id: "ev-tls-1", subjectId: "asset-tls", subjectType: "asset", status: "observed", source: "authorized TLS", summary: "Authorized scan observed legacy TLS configuration. Client support for a PQC profile is unknown.", observedAt: "2026-10-16", fictional: true },
    { id: "ev-hsm-1", subjectId: "prd-hsm-01", subjectType: "product", status: "contradictory", source: "supplier claim", summary: "Supplier claim indicates PQC readiness, while fictional firmware evidence conflicts with that claim.", observedAt: "2026-09-30", fictional: true },
    { id: "ev-sentinel-1", subjectId: "sup-sentinel", subjectType: "supplier", status: "unknown", source: "unknown", summary: "No approved evidence has been received for the fictional component supplier.", fictional: true },
  ],
  businessServices: [
    { id: "svc-payments", name: "Real-Time Payments", criticality: "critical", owner: "Payments Platform", dependencyIds: ["prd-hsm-01", "asset-hsm"], impactIfDelayed: "Potential interruption to transaction authorization." },
    { id: "svc-portal", name: "Digital Banking Portal", criticality: "high", owner: "Digital Channels", dependencyIds: ["asset-tls", "prd-net-03"], impactIfDelayed: "Customer authentication and API availability could be affected." },
    { id: "svc-settlements", name: "Treasury Settlements", criticality: "critical", owner: "Treasury Operations", dependencyIds: ["prd-ledger-02", "prd-core-04"], impactIfDelayed: "Settlement processing could miss regulatory windows." },
  ],
  dependencies: [
    { id: "dep-1", sourceId: "prd-ledger-02", targetId: "sup-nimbus", sourceType: "product", targetType: "supplier", status: "confirmed", critical: true, label: "depends on" },
    { id: "dep-2", sourceId: "svc-settlements", targetId: "prd-ledger-02", sourceType: "service", targetType: "product", status: "confirmed", critical: true, label: "depends on" },
    { id: "dep-3", sourceId: "prd-hsm-01", targetId: "sup-helix", sourceType: "product", targetType: "supplier", status: "confirmed", critical: true, label: "depends on" },
    { id: "dep-4", sourceId: "svc-payments", targetId: "prd-hsm-01", sourceType: "service", targetType: "product", status: "confirmed", critical: true, label: "blocked by" },
    { id: "dep-5", sourceId: "prd-net-03", targetId: "sup-cipher", sourceType: "product", targetType: "supplier", status: "inferred", critical: false, label: "likely depends on" },
    { id: "dep-6", sourceId: "svc-portal", targetId: "prd-net-03", sourceType: "service", targetType: "product", status: "inferred", critical: false, label: "likely depends on" },
  ],
  migrationTasks: [
    { id: "task-hsm", title: "Deploy PQC-capable HSM firmware", supplierId: "sup-helix", productId: "prd-hsm-01", status: "blocked", plannedStart: "2027-01-01", plannedEnd: "2030-06-30", blockerReason: "Illustrative supplier firmware availability slips to 2030.", evidenceRequired: true, costUsd: 6_200_000, responsibleTeam: "Cryptographic Infrastructure" },
    { id: "task-signing", title: "Migrate core banking signatures", status: "in-progress", plannedStart: "2026-11-01", plannedEnd: "2028-06-30", evidenceRequired: true, costUsd: 4_800_000, responsibleTeam: "Banking Platform" },
    { id: "task-tls", title: "Upgrade customer portal TLS profiles", supplierId: "sup-cipher", status: "planned", plannedStart: "2027-03-01", plannedEnd: "2028-09-30", evidenceRequired: true, costUsd: 1_700_000, responsibleTeam: "Digital Channels" },
  ],
  passports: [
    { id: "passport-ledger", passportId: "QRP-FNB-2026-0042", supplierId: "sup-nimbus", productId: "prd-ledger-02", productVersion: "2.6", issuer: "Fictional Nimbus Certification Authority", signatureStatus: "valid", issuedAt: "2026-08-01", expiresAt: "2028-08-01", capabilities: ["ML-KEM-768", "ML-DSA-65"], evidenceIds: ["ev-cbom-1"], migrationCommitment: "PQC gateway updates committed for 2028.", assessmentScope: "Authorized CBOM and evidence summary", pqcReadiness: "partial", evidenceConfidence: "medium", cbomReferences: ["CBOM-FNB-NIMBUS-001"], revocationStatus: "active", verificationState: "valid", versionHistory: [{ version: "1.0", issuedAt: "2026-08-01", status: "Superseded" }, { version: "1.1", issuedAt: "2026-10-01", status: "Active" }], fictional: true },
  ],
  projectedCompletion: "2030-06-30",
  projectedCostUsd: 12_700_000,
  priorityActions: [
    "Secure a replacement or accelerated firmware plan for the Helix HSM 7.4 dependency.",
    "Request verified evidence for SentinelSecure Components.",
    "Reconcile the contradictory Helix HSM capability claim.",
  ],
  dataStatus: "available",
  source: "demo",
  evidenceRequests: [
    { id: "req-hsm-cbom", supplierId: "sup-helix", enterpriseId: "org-foray", title: "PQC firmware CBOM", evidenceType: "CBOM summary", status: "pending", dueAt: "2026-12-31", createdAt: "2026-10-16", approvedSharing: false, fictional: true },
    { id: "req-nimbus-pqc", supplierId: "sup-nimbus", enterpriseId: "org-foray", title: "Migration commitment evidence", evidenceType: "Supplier commitment", status: "completed", dueAt: "2026-10-31", createdAt: "2026-09-18", responseSummary: "Fictional approved PQC migration commitment.", approvedSharing: true, fictional: true },
  ],
  trustShares: [
    { id: "share-nimbus-foray", supplierId: "sup-nimbus", enterpriseId: "org-foray", scope: "CBOM summary", status: "active", approvedAt: "2026-09-20", fictional: true },
    { id: "share-nimbus-altbank", supplierId: "sup-nimbus", enterpriseId: "ent-altbank", scope: "PQC capability", status: "active", approvedAt: "2026-09-22", fictional: true },
  ],
  trustInvitations: [
    { id: "invite-helix-foray", supplierId: "sup-helix", enterpriseId: "org-foray", status: "accepted", sentAt: "2026-08-12", fictional: true },
    { id: "invite-sentinel-foray", supplierId: "sup-sentinel", enterpriseId: "org-foray", status: "invited", sentAt: "2026-10-10", fictional: true },
  ],
  threatEvents: [
    { id: "thr-hsm-blocker", title: "Helix HSM firmware roadmap slips to 2030", severity: "critical", category: "supplier-roadmap", scope: "organizational-exposure", confidence: "verified", source: "Fictional supplier roadmap update", timestamp: "2026-10-16T09:30:00Z", supplierId: "sup-helix", productId: "prd-hsm-01", assetId: "asset-hsm", serviceId: "svc-payments", detail: "PQC-capable HSM firmware remains unavailable until June 2030 in the demonstration model.", recommendedAction: "Qualify a replacement supplier or acceleration plan.", fictional: true },
    { id: "thr-rsa-advisory", title: "RSA-2048 migration advisory", severity: "high", category: "deprecated-crypto", scope: "general-advisory", confidence: "confirmed", source: "Fictional PQC advisory feed", timestamp: "2026-10-14T12:00:00Z", assetId: "asset-rsa", detail: "Long-lived RSA signatures should be prioritized for cryptographic inventory review.", recommendedAction: "Review the Banking RSA Signing Estate and associated evidence.", fictional: true },
    { id: "thr-sentinel-evidence", title: "SentinelSecure evidence remains unknown", severity: "medium", category: "evidence", scope: "organizational-exposure", confidence: "unknown", source: "Evidence lifecycle", timestamp: "2026-10-12T08:15:00Z", supplierId: "sup-sentinel", detail: "No approved fictional evidence has been received from the supplier.", recommendedAction: "Send a scoped evidence request.", fictional: true },
  ],
  actionTasks: [
    { id: "act-hsm-replacement", title: "Qualify replacement or accelerated HSM migration", priority: "critical", category: "Migration blocker", owner: "Cryptographic Infrastructure", dueAt: "2027-03-31", status: "open", supplierId: "sup-helix", assetId: "asset-hsm", evidenceIds: ["ev-hsm-1"], link: "/blockers", fictional: true },
    { id: "act-sentinel-evidence", title: "Request SentinelSecure PQC evidence", priority: "high", category: "Evidence", owner: "Supplier Risk", dueAt: "2026-12-31", status: "open", supplierId: "sup-sentinel", evidenceIds: ["ev-sentinel-1"], link: "/evidence", fictional: true },
  ],
};
