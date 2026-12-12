import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { getApiAdapter } from "../api/adapters";
import {
  Activity,
  Bell,
  Building2,
  Boxes,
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

  useEffect(() => setMobileOpen(false), [location.pathname]);

  return (
    <div className="app-shell">
      <aside className={`sidebar ${collapsed ? "sidebar--collapsed" : ""} ${mobileOpen ? "sidebar--mobile-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark" aria-hidden="true"><ShieldCheck size={20} /></div>
          <div className="brand-copy">
            <strong>QSHIELD</strong>
            <span>Foray National Bank</span>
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
                    end={item.to === "/"}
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
            <label className="global-search">
              <Search size={16} />
              <input type="search" placeholder="Search suppliers, assets, services..." aria-label="Global search" />
              <kbd>⌘ K</kbd>
            </label>
          </div>
          <div className="topbar-actions">
            <button className="environment-button" type="button">
              <span className="status-dot" />
              {apiMode === "mock" ? "Demo Environment" : "Live — no demo fallback"}
            </button>
            <button className="icon-button" type="button" aria-label="Notifications">
              <Bell size={18} />
              <span className="notification-dot" />
            </button>
            <button className="profile-button" type="button" aria-label="Open profile menu">
              <span className="avatar">PR</span>
              <span className="profile-copy">
                <strong>Pranav Raj</strong>
                <small>Frontend Owner</small>
              </span>
            </button>
          </div>
        </header>
        <main className="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
