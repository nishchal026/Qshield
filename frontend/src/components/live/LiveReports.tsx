import type { ReactNode } from "react";
import { Download, FileText, Printer } from "lucide-react";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { PageHeader } from "../ui/PageHeader";
import { fetchDecisionReport } from "../../api/livePhase03Api";
import { exportFileName, reportCsv, type ReportSection } from "../../api/livePhase03";
import { FEASIBILITY_LABEL, READINESS_LABEL, feasibilityTone, formatMoneyShort, levelTone } from "../../api/liveIntelligence";
import { ExplanationList, LiveAnalyticError, LiveAnalyticLoading, humanize, useLiveAnalytic } from "./LiveAnalyticsKit";
import { LiveSection, StatusBadge, downloadText, shortDate } from "./Phase03Kit";

function Section<T>({ eyebrow, title, section, children }: { eyebrow: string; title: string; section: ReportSection<T>; children: (data: T) => ReactNode }) {
  return <LiveSection eyebrow={eyebrow} title={title}>{section.status === "included" ? children(section.data) : <p className="muted">{humanize(section.status)}: {section.reason}</p>}</LiveSection>;
}

/** Live Migration Decision Report: assembled by the backend from the current engines at request time. */
export function LiveReports() {
  const report = useLiveAnalytic(fetchDecisionReport, "report");
  const title = "Reports & Audit History";
  if (report.status === "loading") return <LiveAnalyticLoading title={title} />;
  if (report.status === "error") return <LiveAnalyticError title={title} error={report.error} onRetry={report.reload} />;
  const r = report.data;
  const cur = r.constraints.currency ?? "INR";
  const stamp = r.generated_at.slice(0, 10);
  return (
    <div className="page live-report-print">
      <PageHeader title="Migration Decision Report" description="Computed now from live backend data and engines. Nothing in this report is hand-entered or cached."
        actions={<><Badge tone="success">Live</Badge>{r.fictional && <Badge tone="warning">Fictional demo data</Badge>}</>} />
      <div className="live-buttons">
        <Button onClick={() => downloadText(exportFileName("decision-report", stamp, "json"), `${JSON.stringify(r, null, 2)}\n`, "application/json")}><Download size={14} />Export JSON</Button>
        <Button onClick={() => downloadText(exportFileName("decision-report", stamp, "csv"), reportCsv(r), "text/csv")}><Download size={14} />Export CSV</Button>
        <Button onClick={() => window.print()}><Printer size={14} />Print / save as PDF</Button>
      </div>

      <LiveSection eyebrow={`Report ${r.report_version} · generated ${r.generated_at.replace("T", " ").slice(0, 19)} UTC by ${r.generated_by}`} title={(r.organization?.display_name as string | undefined) ?? r.organization?.id ?? "Organization not provisioned"} icon={<FileText size={16} />}>
        <div className="metric-grid live-metric-row">
          <div><span>Budget</span><strong>{formatMoneyShort(r.constraints.budget_minor, cur)}</strong></div>
          <div><span>Deadline</span><strong>{r.constraints.deadline ?? "Not set"}</strong></div>
          {r.plan.status === "included" && <div><span>Baseline plan</span><strong><Badge tone={feasibilityTone(r.plan.data.baseline.feasibility)}>{FEASIBILITY_LABEL[r.plan.data.baseline.feasibility]}</Badge></strong></div>}
          {r.alternatives.status === "included" && <div><span>Recommended</span><strong>{r.alternatives.data.recommended?.labels.join(" + ") ?? "No feasible alternative"}</strong></div>}
        </div>
      </LiveSection>

      <Section eyebrow="Migration plan" title="Baseline and alternatives" section={r.alternatives}>{(o) => (<>
        {r.plan.status === "included" && <p className="muted">{r.plan.data.name}{r.plan.data.fictional ? " (fictional estimates)" : ""}: baseline finishes week {r.plan.data.baseline.completion_week ?? "—"} ({r.plan.data.baseline.completion_date ?? "—"}) at {formatMoneyShort(r.plan.data.baseline.total_cost_minor, cur)}.</p>}
        <div className="responsive-table"><table>
          <thead><tr><th>Rank</th><th>Alternative</th><th>Completion</th><th>Cost</th><th>Outcome</th><th>Reason</th></tr></thead>
          <tbody>{o.candidates.map((c, i) => <tr key={i}><td>{c.rank ?? "—"}</td><td><strong>{c.labels.join(" + ")}</strong></td><td>Week {c.completion_week ?? "—"} · {c.completion_date ?? "—"}</td><td>{formatMoneyShort(c.total_cost_minor, o.constraints.currency)}</td><td><Badge tone={feasibilityTone(c.feasibility)}>{FEASIBILITY_LABEL[c.feasibility]}</Badge></td><td><small>{c.rejected_reason ?? (c === o.recommended || c.rank === 1 ? "Recommended" : "")}</small></td></tr>)}</tbody>
        </table></div>
        <ExplanationList lines={o.explanation} />
      </>)}</Section>

      <Section eyebrow="Supplier readiness" title="Suppliers" section={r.supplier_readiness}>{(rows) => (
        <div className="responsive-table"><table>
          <thead><tr><th>Supplier</th><th>Readiness</th><th>Score</th><th>Risk</th><th>Evidence confidence</th><th>Stale evidence</th><th>Commitment</th></tr></thead>
          <tbody>{rows.map((s) => <tr key={s.supplier_id}><td><strong>{s.alias}</strong></td><td>{READINESS_LABEL[s.readiness_class as keyof typeof READINESS_LABEL] ?? humanize(s.readiness_class)}</td><td>{s.readiness_score ?? "—"}</td><td><Badge tone={levelTone(s.risk)}>{s.risk}</Badge></td><td>{s.evidence_confidence}</td><td>{s.stale_evidence}</td><td>{s.commitment_date ?? "—"}{s.commitment_after_deadline ? <Badge tone="danger">after deadline</Badge> : null}</td></tr>)}</tbody>
        </table></div>)}</Section>

      <div className="live-two">
        <Section eyebrow="Cryptographic inventory" title="Assessment summary" section={r.inventory}>{(inv) => (
          <ul className="live-analytics-list">{Object.entries(inv.summary).map(([k, v]) => <li key={k}><span>{humanize(k)}</span><strong>{v}</strong></li>)}<li><span>Ruleset</span><strong>{inv.ruleset_version}</strong></li></ul>)}</Section>
        <Section eyebrow="Evidence" title="Evidence states" section={r.evidence}>{(e) => (
          <ul className="live-analytics-list"><li><span>Total</span><strong>{e.total}</strong></li>{Object.entries(e.by_state).map(([k, v]) => <li key={k}><span>{humanize(k)}</span><strong>{v}</strong></li>)}<li><span>Expired (uncertain)</span><strong>{e.expired}</strong></li></ul>)}</Section>
      </div>

      <Section eyebrow="Blockers" title="Migration blockers" section={r.blockers}>{(b) => b.blockers.length === 0 ? <p className="muted">No blockers recorded.</p> : (
        <ul className="live-explanation">{b.blockers.map((x) => <li key={x.id}><Badge tone={levelTone(x.severity)}>{x.severity}</Badge> {x.description} — {x.recommended_action}</li>)}</ul>)}</Section>

      <div className="live-two">
        <Section eyebrow="Risk" title="Vulnerable dependencies" section={r.vulnerable_dependencies}>{(rows) => rows.length === 0 ? <p className="muted">None at high or critical propagated risk.</p> : (
          <ul className="live-analytics-list">{rows.map((d) => <li key={`${d.node.kind}:${d.node.id}`}><span>{d.label ?? d.node.id} ({humanize(d.node.kind)}){d.uncertain ? " · uncertain" : ""}</span><Badge tone={levelTone(d.propagated_level)}>{d.propagated_level}</Badge></li>)}</ul>)}</Section>
        <Section eyebrow="Impact" title="Business services" section={r.business_service_impact}>{(rows) => rows.length === 0 ? <p className="muted">No business services recorded.</p> : (
          <ul className="live-analytics-list">{rows.map((s) => <li key={s.service_id}><span>{s.label ?? s.service_id}{s.uncertain ? " · uncertain" : ""}</span><Badge tone={levelTone(s.propagated_risk)}>{s.propagated_risk}</Badge></li>)}</ul>)}</Section>
      </div>

      <Section eyebrow="Passports" title="Quantum Readiness Passports" section={r.passports}>{(rows) => rows.length === 0 ? <p className="muted">No passports issued.</p> : (
        <ul className="live-analytics-list">{rows.map((p) => <li key={p.passport_id}><span>{p.product_version_id} ({p.supplier_id}) · {p.alg ?? "unsigned"} · issued {shortDate(p.issued_at)} · until {shortDate(p.valid_until)}</span><StatusBadge status={p.status} /></li>)}</ul>)}</Section>

      <div className="live-two">
        <LiveSection eyebrow="Assumptions" title="Assumptions"><ExplanationList lines={r.assumptions} /></LiveSection>
        <LiveSection eyebrow="Limitations" title="Limitations"><ExplanationList lines={r.limitations} /></LiveSection>
      </div>
    </div>
  );
}
