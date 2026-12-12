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

const pages = [
  { path: "/threat-radar", title: "Threat Intelligence Radar", description: "Emerging quantum threats and relevant advisories." },
  { path: "/action-centre", title: "Action Centre", description: "Prioritized next steps and assigned actions." },
  { path: "/reports", title: "Reports & Audit History", description: "Reports, decisions and audit records." },
  { path: "/privacy", title: "Privacy & Settings", description: "Branding, evidence consent and workspace controls." },
];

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
