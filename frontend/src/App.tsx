import { Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { LiveSwitch } from "./components/LiveState";
import { LiveBlockers } from "./components/live/LiveBlockers";
import { LiveActionCentre } from "./components/live/LiveActionCentre";
import { LiveCommandCentre } from "./components/live/LiveCommandCentre";
import { LiveDiscovery } from "./components/live/LiveDiscovery";
import { LiveEvidenceRequests } from "./components/live/LiveEvidenceRequests";
import { LiveImpactSimulation } from "./components/live/LiveImpactSimulation";
import { LivePassport } from "./components/live/LivePassport";
import { LiveReports } from "./components/live/LiveReports";
import { LiveRisk } from "./components/live/LiveRisk";
import { LiveThreatRadar } from "./components/live/LiveThreatRadar";
import { LiveTrustNetwork } from "./components/live/LiveTrustNetwork";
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
        <Route path="/discovery" element={<LiveSwitch live={<LiveDiscovery />}><ExternalDiscovery /></LiveSwitch>} />
        <Route path="/inventory" element={<CryptographicInventory />} />
        <Route path="/inventory/cbom" element={<CbomIngestion />} />
        <Route path="/suppliers" element={<SupplierIntelligence />} />
        <Route path="/digital-twin" element={<CryptographicDigitalTwin />} />
        <Route path="/risk" element={<LiveSwitch live={<LiveRisk />}><QuantumRisk /></LiveSwitch>} />
        <Route path="/blockers" element={<LiveSwitch live={<LiveBlockers />}><MigrationBlockers /></LiveSwitch>} />
        <Route path="/simulation" element={<LiveSwitch live={<LiveImpactSimulation />}><ImpactSimulation /></LiveSwitch>} />
        <Route path="/command-centre" element={<LiveSwitch live={<LiveCommandCentre />}><MigrationCommandCentre /></LiveSwitch>} />
        <Route path="/passport" element={<LiveSwitch live={<LivePassport />}><QuantumPassport /></LiveSwitch>} />
        <Route path="/trust-network" element={<LiveSwitch live={<LiveTrustNetwork />}><SupplierTrustNetwork /></LiveSwitch>} />
        <Route path="/evidence" element={<LiveSwitch live={<LiveEvidenceRequests />}><EvidenceRequests /></LiveSwitch>} />
        <Route path="/threat-radar" element={<LiveSwitch live={<LiveThreatRadar />}><ThreatRadar /></LiveSwitch>} />
        <Route path="/action-centre" element={<LiveSwitch live={<LiveActionCentre />}><ActionCentre /></LiveSwitch>} />
        <Route path="/reports" element={<LiveSwitch live={<LiveReports />}><Reports /></LiveSwitch>} />
        <Route path="/privacy" element={<PrivacySettings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
