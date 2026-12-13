import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { getApiAdapter } from "../api/adapters";
import { useOrganization } from "../context/OrganizationContext";
import {
  Activity,
  Bell,
  Building2,
  Boxes,
  FileJson2,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  ClipboardCheck,
  FileCheck2,
  Fingerprint,
  Gauge,
  Globe2,
  Grid2X2,
  History,
  Menu,
  Network,
  Radar,
  Search,
  Settings,
  ShieldCheck,
  Target,
  Users,
  X,
} from "lucide-react";

const navigation = [
  {
    label: "Workspace",
    items: [
      { label: "Organization Setup", to: "/onboarding", icon: Building2 },
    ],
  },
  {
    label: "Intelligence",
    items: [
      { label: "Executive Overview", to: "/", icon: Gauge },
      { label: "External Discovery", to: "/discovery", icon: Globe2 },
      { label: "Cryptographic Inventory", to: "/inventory", icon: Boxes },
      { label: "Supplier CBOM Ingestion", to: "/inventory/cbom", icon: FileJson2 },
      { label: "Supplier Intelligence", to: "/suppliers", icon: Users },
      { label: "Digital Twin", to: "/digital-twin", icon: Network },
      { label: "Risk & Blast Radius", to: "/risk", icon: Target },
    ],
  },
  {
    label: "Migration",
    items: [
      { label: "Migration Blockers", to: "/blockers", icon: CircleHelp },
      { label: "Impact Simulation", to: "/simulation", icon: Activity },
      { label: "Command Centre", to: "/command-centre", icon: Grid2X2 },
    ],
  },
  {
    label: "Collaboration",
    items: [
      { label: "Quantum Passport", to: "/passport", icon: Fingerprint },
      { label: "Supplier Trust Network", to: "/trust-network", icon: ShieldCheck },
      { label: "Evidence Requests", to: "/evidence", icon: ClipboardCheck },
    ],
  },
  {
    label: "Continuous Operations",
    items: [
      { label: "Threat Radar", to: "/threat-radar", icon: Radar },
      { label: "Action Centre", to: "/action-centre", icon: FileCheck2 },
      { label: "Reports & Audit", to: "/reports", icon: History },
      { label: "Privacy & Settings", to: "/privacy", icon: Settings },
    ],
  },
];

export function AppShell() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const apiMode = getApiAdapter().mode;
  const { snapshot } = useOrganization();

  useEffect(() => setMobileOpen(false), [location.pathname]);

  return (
    <div className="app-shell">
      <aside className={`sidebar ${collapsed ? "sidebar--collapsed" : ""} ${mobileOpen ? "sidebar--mobile-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark" aria-hidden="true"><ShieldCheck size={20} /></div>
          <div className="brand-copy">
            <strong>QSHIELD</strong>
            <span>{snapshot?.organization.name ?? (apiMode === "mock" ? "Foray National Bank" : "Live workspace")}</span>
          </div>
          <button className="icon-button sidebar-close" onClick={() => setMobileOpen(false)} aria-label="Close navigation">
            <X size={18} />
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Primary navigation">
          {navigation.map((section) => (
            <div className="nav-section" key={section.label}>
              <div className="nav-section-label">{section.label}</div>
              {section.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === "/" || item.to === "/inventory"}
                    className={({ isActive }) => `nav-item ${isActive ? "nav-item--active" : ""}`}
                    title={collapsed ? item.label : undefined}
                  >
                    <Icon size={18} strokeWidth={1.8} />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <button
          className="collapse-button"
          onClick={() => setCollapsed((value) => !value)}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
        </button>
      </aside>

      {mobileOpen && <button className="sidebar-backdrop" onClick={() => setMobileOpen(false)} aria-label="Close navigation overlay" />}

      <div className="main-column">
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-button mobile-menu" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
              <Menu size={19} />
            </button>
            <label className="global-search" title="Global search is not available in this frontend stage">
              <Search size={16} />
              <input type="search" placeholder="Global search unavailable" aria-label="Global search unavailable" disabled />
              <kbd>Unavailable</kbd>
            </label>
          </div>
          <div className="topbar-actions">
            <div className="environment-button" aria-label="Current environment">
              <span className={apiMode === "mock" ? "status-dot" : "status-dot status-dot--pending"} />
              {apiMode === "mock" ? "Demo Environment" : "Live data — no demo fallback"}
            </div>
            <div className="icon-button" aria-label="Notifications unavailable" title="Notifications are not available in this frontend stage">
              <Bell size={18} />
            </div>
            <div className="profile-button" aria-label="Workspace owner">
              <span className="avatar">PR</span>
              <span className="profile-copy">
                <strong>Pranav Raj</strong>
                <small>Frontend Owner</small>
              </span>
            </div>
          </div>
        </header>
        <main className="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
