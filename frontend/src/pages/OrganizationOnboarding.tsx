import { useEffect, useState, type FormEvent } from "react";
import { Building2, CheckCircle2, KeyRound, RotateCcw, Search, ShieldCheck } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { LiveLoadError } from "../components/LiveState";
import { useOrganization } from "../context/OrganizationContext";
import { formatBudget, isDeadlineInWindow, minorToMajorText, parseMajorAmount } from "../api/liveMapping";
import type { AssessmentMode, CurrencyCode, Organization } from "../types/domain";

const modes: { id: AssessmentMode; title: string; description: string; icon: typeof Search }[] = [
  { id: "inventory-only", title: "Cryptographic Inventory", description: "Start with CBOMs or optional local scanner evidence.", icon: KeyRound },
  { id: "authorized-discovery", title: "Authorized Discovery", description: "Use approved DNS, certificate transparency and TLS evidence.", icon: Search },
  { id: "full-graph", title: "Full Supply Chain Graph", description: "Combine inventory and discovery for dependency analysis.", icon: ShieldCheck },
];
const INDUSTRIES = ["Banking", "Healthcare", "Government", "Energy", "Technology", "Other"];
const CURRENCY_OPTIONS: { code: CurrencyCode; minor: string }[] = [
  { code: "INR", minor: "paise" }, { code: "USD", minor: "cents" }, { code: "EUR", minor: "cents" }, { code: "GBP", minor: "pence" },
];

interface FormState {
  name: string;
  domain: string;
  industry: string;
  authorized: boolean;
  budgetAmount: string;
  currency: CurrencyCode;
  targetDeadline: string;
  assessmentMode: AssessmentMode;
}

/** Form values from the stored organization. Missing constraints stay blank ("not configured"), never defaulted. */
function formFrom(org: Organization): FormState {
  return {
    name: org.name,
    domain: org.domain ?? "",
    industry: org.industry ?? "",
    authorized: org.authorized ?? false,
    budgetAmount: org.budget ? minorToMajorText(org.budget.amountMinor, org.budget.currency) : "",
    currency: org.budget?.currency ?? "INR",
    targetDeadline: org.targetDeadline ?? "",
    assessmentMode: org.assessmentMode ?? "inventory-only",
  };
}

export function OrganizationOnboarding() {
  const { snapshot, loading, error, mode, saveOrganization, reload } = useOrganization();
  const live = mode === "real";
  const [form, setForm] = useState<FormState | null>(null);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [message, setMessage] = useState("");

  // Take values from the loaded organization until the user starts editing.
  useEffect(() => {
    if (snapshot && !dirty) setForm(formFrom(snapshot.organization));
  }, [snapshot, dirty]);

  if (loading && !form) return <div className="page"><PageHeader title="Organization Onboarding" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <LiveLoadError title="Organization Onboarding" error={error} />;
  if (!snapshot || !form) return null;

  const budgetPreview = form.budgetAmount.trim() ? parseMajorAmount(form.budgetAmount, form.currency) : null;
  const minorName = CURRENCY_OPTIONS.find((c) => c.code === form.currency)?.minor ?? "minor units";

  function updateForm(changes: Partial<FormState>) {
    setForm((current) => current ? { ...current, ...changes } : current);
    setDirty(true);
    setStatus("idle");
    setMessage("");
  }

  function discard() {
    if (!snapshot) return;
    setForm(formFrom(snapshot.organization));
    setDirty(false);
    setStatus("idle");
    setMessage("");
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!snapshot || !form) return;
    const fail = (text: string) => { setStatus("error"); setMessage(text); };
    if (!form.name.trim()) return fail("Organization name is required.");
    if (!live && !form.domain.trim()) return fail("Organization domain is required.");
    let budget: Organization["budget"] = null;
    if (form.budgetAmount.trim()) {
      const parsed = parseMajorAmount(form.budgetAmount, form.currency);
      if (!parsed.ok) return fail(parsed.error);
      budget = { amountMinor: parsed.amountMinor, currency: form.currency };
    }
    const deadline = form.targetDeadline.trim();
    if (deadline && !isDeadlineInWindow(deadline)) return fail("Deadline must be a real calendar date (YYYY-MM-DD) between 2000 and 2100.");

    const organization: Organization = {
      ...snapshot.organization,
      name: form.name.trim(),
      industry: form.industry.trim() || null,
      budget,
      targetDeadline: deadline || null,
      // Domain, authorization and assessment mode are demo-only preferences; the backend does not store them yet.
      ...(live ? {} : { domain: form.domain.trim(), authorized: form.authorized, assessmentMode: form.assessmentMode }),
    };
    setStatus("saving");
    setMessage("");
    try {
      await saveOrganization(organization);
      setDirty(false);
      setStatus("saved");
      setMessage(live ? "Saved to the Qshield backend. Reloading the page shows the persisted values." : "Organization assessment preferences saved locally (demo mode).");
    } catch (cause) {
      // Form values are kept so nothing typed is lost; nothing is reported as saved.
      fail(cause instanceof Error ? cause.message : "Unable to save onboarding settings.");
    }
  }

  const industries = form.industry && !INDUSTRIES.includes(form.industry) ? [form.industry, ...INDUSTRIES] : INDUSTRIES;

  return (
    <div className="page onboarding-page">
      <PageHeader
        title="Organization Onboarding"
        description="Configure the authorized scope and migration constraints for this workspace."
        actions={<Badge tone={live ? "success" : "warning"}>{live ? `Live · revision ${snapshot.live?.revision ?? "new"}` : "Demo data"}</Badge>}
      />
      {live && <p className="live-note">Live mode: changes are saved to the backend for organization <strong>{snapshot.organization.id}</strong> and need the org:admin permission. Leave budget or deadline blank to record it as not configured; a budget of 0 is a real value.</p>}
      <form onSubmit={handleSubmit}>
        <div className="onboarding-grid">
          <Card className="onboarding-card">
            <div className="card-header"><div><span className="eyebrow">Organization</span><h2>{live ? "Profile" : "Assessment scope"}</h2></div><Building2 size={18} /></div>
            <label className="field"><span>Organization name</span><input value={form.name} onChange={(event) => updateForm({ name: event.target.value })} maxLength={200} required /></label>
            {!live && <label className="field"><span>Organization domain</span><input value={form.domain} onChange={(event) => updateForm({ domain: event.target.value })} placeholder="example.com" required /></label>}
            <label className="field"><span>{live ? "Sector" : "Industry"}</span><select value={form.industry} onChange={(event) => updateForm({ industry: event.target.value })}>{live && <option value="">Not specified</option>}{industries.map((item) => <option key={item}>{item}</option>)}</select></label>
            {!live && <label className="check-field"><input type="checkbox" checked={form.authorized} onChange={(event) => updateForm({ authorized: event.target.checked })} /><span><strong>Authorized assessment</strong><small>I confirm that discovery and evidence collection are authorized for this domain.</small></span></label>}
            {live && <p className="scope-note">Domain, discovery authorization and assessment mode are not stored by the backend yet; consent records are planned for roadmap phase 03.</p>}
          </Card>

          <Card className="onboarding-card">
            <div className="card-header"><div><span className="eyebrow">Constraints</span><h2>Migration targets</h2></div></div>
            <label className="field"><span>Budget currency</span><select value={form.currency} onChange={(event) => updateForm({ currency: event.target.value as CurrencyCode })}>{CURRENCY_OPTIONS.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}</select></label>
            <label className="field"><span>Budget ({form.currency}, blank = not configured)</span><input inputMode="decimal" value={form.budgetAmount} onChange={(event) => updateForm({ budgetAmount: event.target.value })} placeholder="e.g. 3000000" /></label>
            <p className="scope-note">
              {budgetPreview === null ? "No budget constraint will be recorded."
                : budgetPreview.ok ? `${formatBudget({ amountMinor: budgetPreview.amountMinor, currency: form.currency })} · stored exactly as ${budgetPreview.amountMinor} ${minorName}`
                  : budgetPreview.error}
            </p>
            <label className="field"><span>Target deadline (blank = not configured)</span><input type="date" min="2000-01-01" max="2100-12-31" value={form.targetDeadline} onChange={(event) => updateForm({ targetDeadline: event.target.value })} /></label>
          </Card>
        </div>

        {!live && (
          <Card className="assessment-card">
            <div className="card-header"><div><span className="eyebrow">Assessment mode</span><h2>Choose evidence approach</h2></div></div>
            <div className="mode-grid">
              {modes.map((item) => {
                const Icon = item.icon;
                return (
                  <label key={item.id} className={`mode-option ${form.assessmentMode === item.id ? "mode-option--active" : ""}`}>
                    <input type="radio" name="assessmentMode" value={item.id} checked={form.assessmentMode === item.id} onChange={() => updateForm({ assessmentMode: item.id })} />
                    <Icon size={18} /><strong>{item.title}</strong><p>{item.description}</p>
                  </label>
                );
              })}
            </div>
          </Card>
        )}

        <div className="form-footer">
          {status === "saved" && <span className="form-message form-message--success"><CheckCircle2 size={15} />{message}</span>}
          {status === "error" && <span className="form-message form-message--error">{message}</span>}
          {live && <Button type="button" variant="ghost" onClick={() => { discard(); void reload(); }} disabled={status === "saving"}><RotateCcw size={14} />Reload from backend</Button>}
          {!live && dirty && <Button type="button" variant="ghost" onClick={discard}>Discard changes</Button>}
          <Button type="submit" variant="primary" disabled={status === "saving"}>{status === "saving" ? "Saving..." : live ? "Save to backend" : "Save assessment setup"}</Button>
        </div>
      </form>
    </div>
  );
}
