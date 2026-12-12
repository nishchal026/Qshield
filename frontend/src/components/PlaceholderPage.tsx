import { Card } from "./ui/Card";
import { PageHeader } from "./ui/PageHeader";

interface PlaceholderPageProps {
  title: string;
  description: string;
}

export function PlaceholderPage({ title, description }: PlaceholderPageProps) {
  return (
    <div className="page">
      <PageHeader title={title} description={description} />
      <div className="placeholder-grid">
        <Card className="placeholder-card placeholder-card--wide">
          <div className="placeholder-heading">
            <span className="placeholder-icon">QS</span>
            <div>
              <h2>Module foundation ready</h2>
              <p>This workspace is reserved for the next implementation stage.</p>
            </div>
          </div>
          <div className="placeholder-rail">
            <span />
            <span />
            <span />
          </div>
        </Card>
        <Card>
          <span className="eyebrow">Evidence status</span>
          <div className="unknown-state">Unknown</div>
          <p className="muted">No assessment evidence is available for this placeholder.</p>
        </Card>
      </div>
    </div>
  );
}
