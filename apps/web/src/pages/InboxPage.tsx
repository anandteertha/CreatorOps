import { useEffect, useState, type KeyboardEvent } from 'react';
import { NavLink, useParams, useSearchParams } from 'react-router-dom';
import { EMAIL_STATUSES, INTENTS, PRIORITIES } from '@creatorops/contracts';
import { ApiClientError, api } from '../api';
import { useAppState } from '../app-state';
import { DetailWorkspace } from '../components/DetailWorkspace';
import { formatWhen, intentLabel, statusLabel } from '../format';
import type { InboxItem } from '../types';

export function InboxPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const { revision } = useAppState();
  const [items, setItems] = useState<InboxItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const deals = params.get('view') === 'deals';
  const q = params.get('q') ?? '';
  const status = params.get('status') ?? '';
  const intent = params.get('intent') ?? '';
  const priority = params.get('priority') ?? '';
  const sort = params.get('sort') === 'priority' ? 'priority' : 'newest';

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .list({
        q,
        status,
        intent,
        priority,
        sort,
        deals: deals ? 'true' : undefined,
        limit: 50,
      })
      .then((data) => {
        if (cancelled) return;
        setItems(data.items);
        setCursor(data.nextCursor);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof ApiClientError ? caught.message : 'The inbox could not be loaded.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [q, status, intent, priority, sort, deals, revision]);

  function updateParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  }

  function onListKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const links = Array.from(event.currentTarget.querySelectorAll<HTMLAnchorElement>('a'));
    if (links.length === 0) return;
    const current = links.findIndex((link) => link === document.activeElement);
    let next = current;
    if (event.key === 'ArrowDown') next = Math.min(links.length - 1, current + 1);
    if (event.key === 'ArrowUp') next = Math.max(0, current === -1 ? 0 : current - 1);
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = links.length - 1;
    event.preventDefault();
    links[next]?.focus();
  }

  return (
    <div className={id ? 'workspace has-selection' : 'workspace'}>
      <section className="inbox-list" aria-label="Inbox">
        <div className="filters">
          <label className="wide">
            Search inbox
            <input value={q} onChange={(event) => updateParam('q', event.target.value)} />
          </label>
          <label>
            Status
            <select value={status} onChange={(event) => updateParam('status', event.target.value)}>
              <option value="">Active</option>
              {EMAIL_STATUSES.map((item) => (
                <option key={item} value={item}>
                  {statusLabel(item)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Intent
            <select value={intent} onChange={(event) => updateParam('intent', event.target.value)}>
              <option value="">Any intent</option>
              {INTENTS.map((item) => (
                <option key={item} value={item}>
                  {intentLabel(item)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Priority
            <select value={priority} onChange={(event) => updateParam('priority', event.target.value)}>
              <option value="">Any priority</option>
              {PRIORITIES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label>
            Sort
            <select value={sort} onChange={(event) => updateParam('sort', event.target.value)}>
              <option value="newest">Newest</option>
              <option value="priority">Priority</option>
            </select>
          </label>
        </div>
        {loading ? (
          <div className="skeleton-list" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        ) : null}
        {loading ? <p className="sr-only">Loading inbox…</p> : null}
        {error ? (
          <div className="alert" role="alert">
            {error}
          </div>
        ) : null}
        {!loading && !error && items.length === 0 ? (
          <div className="empty-inline">
            <p>{deals ? 'No extracted deals yet. Analyze a partnership, follow-up, or general inquiry to add one.' : 'No emails match these filters.'}</p>
          </div>
        ) : null}
        <ul className="messages" aria-label="Inbox messages" tabIndex={0} onKeyDown={onListKeyDown}>
          {items.map((item) => (
            <li key={item.id}>
              <NavLink to={`/emails/${item.id}${params.toString() ? `?${params.toString()}` : ''}`}>
                <span className="row-top">
                  <span>{item.senderName ?? item.senderEmail}</span>
                  <span className="muted">{formatWhen(item.receivedAt)}</span>
                </span>
                <span className="subject">{item.subject}</span>
                <span className="row-meta">
                  <span className="chip">{statusLabel(item.status)}</span>
                  <span className="chip">{intentLabel(item.intent)}</span>
                  <span className={`chip ${item.priority?.toLowerCase() ?? ''}`}>{item.priority ?? 'No priority'}</span>
                  {item.needsReview && item.status !== 'NEEDS_REVIEW' ? <span className="chip alert">Needs review</span> : null}
                </span>
              </NavLink>
            </li>
          ))}
        </ul>
        {cursor ? (
          <button
            type="button"
            className="secondary"
            onClick={() => {
              void api
                .list({ q, status, intent, priority, sort, deals: deals ? 'true' : undefined, limit: 50, cursor })
                .then((data) => {
                  setItems((current) => [...current, ...data.items]);
                  setCursor(data.nextCursor);
                })
                .catch((caught: unknown) => setError(caught instanceof ApiClientError ? caught.message : 'The next page failed.'));
            }}
          >
            Load more
          </button>
        ) : null}
      </section>
      <section className="detail">
        {id ? (
          <DetailWorkspace emailId={id} />
        ) : (
          <div className="empty-detail">
            <p className="eyebrow">Review workspace</p>
            <h2>Select an email to review the original message, extraction, and reply.</h2>
            <ol>
              <li>Open a synthetic message.</li>
              <li>Analyze it and check every quote.</li>
              <li>Acknowledge anything that is still unknown.</li>
              <li>Approve a saved reply. Nothing is sent.</li>
            </ol>
          </div>
        )}
      </section>
    </div>
  );
}
