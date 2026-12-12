import { Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { LiveGate } from "./components/LiveState";
import { ExecutiveOverview } from "./pages/ExecutiveOverview";
import { OrganizationOnboarding } from "./pages/OrganizationOnboarding";
import { ExternalDiscovery } from "./pages/ExternalDiscovery";
import { CbomIngestion } from "./pages/CbomIngestion";
import { CryptographicInventory } from "./pages/CryptographicInventory";
import { SupplierIntelligence } from "./pages/SupplierIntelligence";
import { CryptographicDigitalTwin } from "./pages/CryptographicDigitalTwin";
import { QuantumRisk } from "./pages/QuantumRisk";
import { MigrationBlockers } from "./pages/MigrationBlockers";
import { ImpactSimulation } from "./pages/ImpactSimulation";
import { MigrationCommandCentre } from "./pages/MigrationCommandCentre";
import { QuantumPassport } from "./pages/QuantumPassport";
import { SupplierTrustNetwork } from "./pages/SupplierTrustNetwork";
import { EvidenceRequests } from "./pages/EvidenceRequests";
import { ThreatRadar } from "./pages/ThreatRadar";
import { ActionCentre } from "./pages/ActionCentre";
import { Reports } from "./pages/Reports";
import { PrivacySettings } from "./pages/PrivacySettings";

export default function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<ExecutiveOverview />} />
        <Route path="/onboarding" element={<OrganizationOnboarding />} />
        <Route path="/discovery" element={<LiveGate title="External Discovery" feature="Consent-gated external discovery" phase="02"><ExternalDiscovery /></LiveGate>} />
        <Route path="/inventory" element={<CryptographicInventory />} />
        <Route path="/inventory/cbom" element={<CbomIngestion />} />
        <Route path="/suppliers" element={<SupplierIntelligence />} />
        <Route path="/digital-twin" element={<CryptographicDigitalTwin />} />
        <Route path="/risk" element={<LiveGate title="Quantum Risk & Blast Radius" feature="Risk propagation and blast radius" phase="04"><QuantumRisk /></LiveGate>} />
        <Route path="/blockers" element={<LiveGate title="Migration Blockers" feature="Migration blocker analysis" phase="04"><MigrationBlockers /></LiveGate>} />
        <Route path="/simulation" element={<LiveGate title="Impact Simulation" feature="Backend Impact Simulation" phase="05"><ImpactSimulation /></LiveGate>} />
        <Route path="/command-centre" element={<LiveGate title="Migration Command Centre" feature="Migration planning, critical path and optimization" phase="05"><MigrationCommandCentre /></LiveGate>} />
        <Route path="/passport" element={<LiveGate title="Quantum Readiness Passport" feature="Quantum Passport issuance and verification" phase="06"><QuantumPassport /></LiveGate>} />
        <Route path="/trust-network" element={<LiveGate title="Supplier Quantum Trust Network" feature="Supplier invitations and evidence sharing" phase="06"><SupplierTrustNetwork /></LiveGate>} />
        <Route path="/evidence" element={<LiveGate title="Evidence Requests" feature="The supplier evidence-request workflow" phase="06"><EvidenceRequests /></LiveGate>} />
        <Route path="/threat-radar" element={<LiveGate title="Quantum Threat Radar" feature="Threat advisories and continuous reassessment" phase="07"><ThreatRadar /></LiveGate>} />
        <Route path="/action-centre" element={<LiveGate title="Action Centre" feature="Derived migration actions" phase="07"><ActionCentre /></LiveGate>} />
        <Route path="/reports" element={<LiveGate title="Reports & Audit History" feature="Reports built on live analytics" phase="08"><Reports /></LiveGate>} />
        <Route path="/privacy" element={<PrivacySettings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
