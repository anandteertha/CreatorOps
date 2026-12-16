import { useEffect, useState } from 'react';
import { ApiClientError, api } from '../api';
import type { Metrics } from '../types';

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
        <dl className="facts">
          <dt>Processed</dt>
          <dd>{metrics.processed}</dd>
          <dt>Needs review</dt>
          <dd>{metrics.needsReview}</dd>
          <dt>Approved</dt>
          <dd>{metrics.approved}</dd>
          <dt>Failed</dt>
          <dd>{metrics.failed}</dd>
          <dt>Duplicate imports</dt>
          <dd>{metrics.duplicateImports}</dd>
          <dt>Deal records</dt>
          <dd>{metrics.deals}</dd>
          <dt>Average successful analysis</dt>
          <dd>{metrics.averageSuccessfulProcessingMs == null ? 'Not specified' : `${metrics.averageSuccessfulProcessingMs} ms`}</dd>
          <dt>Emails sent</dt>
          <dd>{metrics.sendsEmail ? 'Yes' : 'None. Sending is not implemented.'}</dd>
        </dl>
      ) : null}
      <p>
        <a href="/api/v1/opportunities.csv">Download opportunities CSV</a>
      </p>
    </div>
  );
}
