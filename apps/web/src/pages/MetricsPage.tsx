import { useEffect, useState } from 'react';
import { ApiClientError, api } from '../api';
import type { Metrics } from '../types';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <section className="stat">
      <h2>{label}</h2>
      <p>{value}</p>
    </section>
  );
}

export function MetricsPage() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .metrics()
      .then(setMetrics)
      .catch((caught: unknown) => setError(caught instanceof ApiClientError ? caught.message : 'Metrics could not be loaded.'));
  }, []);

  return (
    <div className="page">
      <h1>Metrics</h1>
      <p className="muted">Counts come from the local database. Nothing here is a forecast or a model score.</p>
      {error ? <div className="alert">{error}</div> : null}
      {metrics ? (
        <div className="stat-grid">
          <Stat label="Processed" value={String(metrics.processed)} />
          <Stat label="Needs review" value={String(metrics.needsReview)} />
          <Stat label="Approved" value={String(metrics.approved)} />
          <Stat label="Failed" value={String(metrics.failed)} />
          <Stat label="Duplicate imports" value={String(metrics.duplicateImports)} />
          <Stat label="Deal records" value={String(metrics.deals)} />
          <Stat
            label="Average successful analysis"
            value={metrics.averageSuccessfulProcessingMs == null ? 'Not specified' : `${metrics.averageSuccessfulProcessingMs} ms`}
          />
          <Stat label="Emails sent" value={metrics.sendsEmail ? 'Yes' : 'None'} />
        </div>
      ) : null}
      {metrics && !metrics.sendsEmail ? <p className="muted">Sending is not implemented.</p> : null}
      <p>
        <a className="button-link" href="/api/v1/opportunities.csv">Download opportunities CSV</a>
      </p>
    </div>
  );
}
