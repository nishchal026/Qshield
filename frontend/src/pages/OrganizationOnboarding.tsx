import { useState, type FormEvent } from "react";
import { Building2, CheckCircle2, KeyRound, Search, ShieldCheck } from "lucide-react";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { getApiAdapter } from "../api/adapters";
import { useOrganization } from "../context/OrganizationContext";
import type { AssessmentMode, Organization } from "../types/domain";

const modes: { id: AssessmentMode; title: string; description: string; icon: typeof Search }[] = [
  { id: "inventory-only", title: "Cryptographic Inventory", description: "Start with CBOMs or optional local scanner evidence.", icon: KeyRound },
  { id: "authorized-discovery", title: "Authorized Discovery", description: "Use approved DNS, certificate transparency and TLS evidence.", icon: Search },
  { id: "full-graph", title: "Full Supply Chain Graph", description: "Combine inventory and discovery for dependency analysis.", icon: ShieldCheck },
];

export function OrganizationOnboarding() {
  const { updateSnapshot } = useOrganization();
  const [form, setForm] = useState({
    domain: "foray.example",
    industry: "Banking",
    authorized: true,
    budgetUsd: "18500000",
    targetDeadline: "2028-12-31",
    assessmentMode: "full-graph" as AssessmentMode,
  });
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [message, setMessage] = useState("");

  function updateForm(changes: Partial<typeof form>) {
    setForm((current) => ({ ...current, ...changes }));
    setStatus("idle");
    setMessage("");
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const budgetUsd = Number(form.budgetUsd);
    if (!Number.isFinite(budgetUsd) || budgetUsd < 0) {
      setStatus("error");
      setMessage("Budget must be a non-negative number.");
      return;
    }
    if (!form.domain.trim()) {
      setStatus("error");
      setMessage("Organization domain is required.");
      return;
    }
    setStatus("saving");
    const organization: Organization = {
      id: "org-foray",
      name: "Foray National Bank",
      domain: form.domain.trim(),
      industry: form.industry,
      authorized: form.authorized,
      budgetUsd,
      targetDeadline: form.targetDeadline,
      assessmentMode: form.assessmentMode,
    };
    try {
      const adapter = getApiAdapter();
      await adapter.saveOrganizationOnboarding(organization);
      if (adapter.mode === "mock") {
        await updateSnapshot((current) => ({ ...current, organization }));
      }
      setStatus("saved");
      setMessage("Organization assessment preferences saved.");
    } catch (error) {
      setStatus("error");
      setMessage(error instanceof Error ? error.message : "Unable to save onboarding settings.");
    }
  }

  return (
    <div className="page onboarding-page">
      <PageHeader title="Organization Onboarding" description="Configure the authorized scope and migration constraints for this workspace." />
      <form onSubmit={handleSubmit}>
        <div className="onboarding-grid">
          <Card className="onboarding-card">
            <div className="card-header"><div><span className="eyebrow">Organization</span><h2>Assessment scope</h2></div><Building2 size={18} /></div>
            <label className="field"><span>Organization domain</span><input value={form.domain} onChange={(event) => updateForm({ domain: event.target.value })} placeholder="example.com" required /></label>
            <label className="field"><span>Industry</span><select value={form.industry} onChange={(event) => updateForm({ industry: event.target.value })}><option>Banking</option><option>Healthcare</option><option>Government</option><option>Energy</option><option>Technology</option><option>Other</option></select></label>
            <label className="check-field"><input type="checkbox" checked={form.authorized} onChange={(event) => updateForm({ authorized: event.target.checked })} /><span><strong>Authorized assessment</strong><small>I confirm that discovery and evidence collection are authorized for this domain.</small></span></label>
          </Card>

          <Card className="onboarding-card">
            <div className="card-header"><div><span className="eyebrow">Constraints</span><h2>Migration targets</h2></div></div>
            <label className="field"><span>Budget (USD)</span><input type="number" min="0" value={form.budgetUsd} onChange={(event) => updateForm({ budgetUsd: event.target.value })} required /></label>
            <label className="field"><span>Target deadline</span><input type="date" value={form.targetDeadline} onChange={(event) => updateForm({ targetDeadline: event.target.value })} required /></label>
          </Card>
        </div>

        <Card className="assessment-card">
          <div className="card-header"><div><span className="eyebrow">Assessment mode</span><h2>Choose evidence approach</h2></div></div>
          <div className="mode-grid">
            {modes.map((mode) => {
              const Icon = mode.icon;
              return (
                <label key={mode.id} className={`mode-option ${form.assessmentMode === mode.id ? "mode-option--active" : ""}`}>
                  <input type="radio" name="assessmentMode" value={mode.id} checked={form.assessmentMode === mode.id} onChange={() => updateForm({ assessmentMode: mode.id })} />
                  <Icon size={18} /><strong>{mode.title}</strong><p>{mode.description}</p>
                </label>
              );
            })}
          </div>
        </Card>

        <div className="form-footer">
          {status === "saved" && <span className="form-message form-message--success"><CheckCircle2 size={15} />{message}</span>}
          {status === "error" && <span className="form-message form-message--error">{message}</span>}
          <Button type="submit" variant="primary" disabled={status === "saving"}>{status === "saving" ? "Saving..." : "Save assessment setup"}</Button>
        </div>
      </form>
    </div>
  );
}
