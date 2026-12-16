import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAppState } from './app-state';
import { ImportDialog } from './components/ImportDialog';

export function App() {
  const { health, counts } = useAppState();
  const [importing, setImporting] = useState(false);
  const location = useLocation();
  const inMail = location.pathname === '/' || location.pathname.startsWith('/emails/');
  const deals = inMail && new URLSearchParams(location.search).get('view') === 'deals';

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <div className="shell">
        <header className="topbar">
          <div className="brand">
            CreatorOps
            <small>Partnership inbox</small>
          </div>
          {health ? (
            <span className={health.provider.simulated ? 'badge' : 'badge live'}>
              {health.provider.simulated ? 'Built-in' : 'Live model'}
              {health.provider.simulated ? null : <span className="badge-model"> · {health.provider.model}</span>}
            </span>
          ) : (
            <span className="badge">Checking provider…</span>
          )}
          <span className="counts">
            {counts ? `${counts.inbox} in inbox · ${counts.needsReview} need review · ${counts.approved} approved` : 'Loading counts…'}
          </span>
          <span className="topbar-spacer" />
          <button type="button" onClick={() => setImporting(true)}>
            Import email
          </button>
        </header>
        <nav className="sidebar" aria-label="Primary">
          <Link to="/" aria-current={!deals && inMail ? 'page' : undefined}>
            <span>Inbox</span>
            {counts ? <span className="nav-count">{counts.inbox}</span> : null}
          </Link>
          <Link to="/?view=deals" aria-current={deals ? 'page' : undefined}>
            <span>Deals</span>
            {counts ? <span className="nav-count">{counts.deals}</span> : null}
          </Link>
          <NavLink to="/activity">
            <span>Activity</span>
          </NavLink>
          <NavLink to="/metrics">
            <span>Metrics</span>
          </NavLink>
          <p className="sidebar-note">Local only. Replies stay on this machine.</p>
        </nav>
        <main id="main" className="main">
          <Outlet />
        </main>
      </div>
      {importing ? <ImportDialog onClose={() => setImporting(false)} /> : null}
    </>
  );
}
