import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError, api } from '../api';
import { formatWhen } from '../format';
import type { ActivityItem } from '../types';

export function ActivityPage() {
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .activity()
      .then((data) => setItems(data.items))
      .catch((caught: unknown) => setError(caught instanceof ApiClientError ? caught.message : 'Activity could not be loaded.'));
  }, []);

  return (
    <div className="page">
      <h1>Activity</h1>
      <p className="muted">Recent recorded changes. This list does not include model reasoning or email bodies.</p>
      {error ? <div className="alert">{error}</div> : null}
      {items.length === 0 && !error ? <p>No activity yet.</p> : null}
      <ul className="activity">
        {items.map((item) => (
          <li key={item.id}>
            {formatWhen(item.timestamp)} · {item.message} · <Link to={`/emails/${item.emailId}`}>{item.subject}</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
