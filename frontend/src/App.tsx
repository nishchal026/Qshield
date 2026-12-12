import { Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { PlaceholderPage } from "./components/PlaceholderPage";
import { ExecutiveOverview } from "./pages/ExecutiveOverview";
import { OrganizationOnboarding } from "./pages/OrganizationOnboarding";
import { ExternalDiscovery } from "./pages/ExternalDiscovery";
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

interface PlaceholderPageDefinition {
  path: string;
  title: string;
  description: string;
}

const pages: PlaceholderPageDefinition[] = [];

export default function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<ExecutiveOverview />} />
        <Route path="/onboarding" element={<OrganizationOnboarding />} />
        <Route path="/discovery" element={<ExternalDiscovery />} />
        <Route path="/inventory" element={<CryptographicInventory />} />
        <Route path="/suppliers" element={<SupplierIntelligence />} />
        <Route path="/digital-twin" element={<CryptographicDigitalTwin />} />
        <Route path="/risk" element={<QuantumRisk />} />
        <Route path="/blockers" element={<MigrationBlockers />} />
        <Route path="/simulation" element={<ImpactSimulation />} />
        <Route path="/command-centre" element={<MigrationCommandCentre />} />
        <Route path="/passport" element={<QuantumPassport />} />
        <Route path="/trust-network" element={<SupplierTrustNetwork />} />
        <Route path="/evidence" element={<EvidenceRequests />} />
        <Route path="/threat-radar" element={<ThreatRadar />} />
        <Route path="/action-centre" element={<ActionCentre />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/privacy" element={<PrivacySettings />} />
        {pages.map((page) => (
          <Route
            key={page.path}
            path={page.path}
            element={<PlaceholderPage title={page.title} description={page.description} />}
          />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
