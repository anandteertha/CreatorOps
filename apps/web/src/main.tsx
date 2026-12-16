import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { App } from './App';
import { AppStateProvider } from './app-state';
import { ActivityPage } from './pages/ActivityPage';
import { InboxPage } from './pages/InboxPage';
import { MetricsPage } from './pages/MetricsPage';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Root element is missing.');

createRoot(root).render(
  <StrictMode>
    <AppStateProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<App />}>
            <Route index element={<InboxPage />} />
            <Route path="emails/:id" element={<InboxPage />} />
            <Route path="activity" element={<ActivityPage />} />
            <Route path="metrics" element={<MetricsPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AppStateProvider>
  </StrictMode>,
);
