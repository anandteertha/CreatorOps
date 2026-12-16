import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from './api';
import type { Health, InboxCounts } from './types';

type AppState = {
  health: Health | null;
  counts: InboxCounts | null;
  toast: string | null;
  notify: (message: string) => void;
  refreshCounts: () => Promise<void>;
  revision: number;
  bump: () => void;
};

const StateContext = createContext<AppState | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [health, setHealth] = useState<Health | null>(null);
  const [counts, setCounts] = useState<InboxCounts | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  const refreshCounts = useCallback(async () => {
    const data = await api.list({ limit: 1 });
    setCounts(data.counts);
  }, []);

  useEffect(() => {
    void api.health().then(setHealth).catch(() => setHealth(null));
    void refreshCounts().catch(() => setCounts(null));
  }, [refreshCounts, revision]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const value = useMemo<AppState>(
    () => ({
      health,
      counts,
      toast,
      notify: setToast,
      refreshCounts,
      revision,
      bump: () => setRevision((current) => current + 1),
    }),
    [health, counts, toast, refreshCounts, revision],
  );

  return (
    <StateContext.Provider value={value}>
      {children}
      {toast ? (
        <div className="toast" role="status">
          {toast}
        </div>
      ) : null}
    </StateContext.Provider>
  );
}

export function useAppState(): AppState {
  const value = useContext(StateContext);
  if (!value) throw new Error('App state is unavailable.');
  return value;
}
