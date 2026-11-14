import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
// AUDIT fix D7 (Code Review and Change Report, Phase 3): "... error tracking ...". Installed
// once, before the app renders, so an uncaught exception or unhandled promise rejection anywhere
// in the app -- not just the database-write failures SyncEngine already catches itself -- is
// recorded in the shared in-app error log (see lib/errorLog.ts) and visible in
// components/ui/SyncIssuesPanel.tsx, instead of only ever reaching the browser console.
import { installGlobalErrorLogging } from './lib/errorLog';
installGlobalErrorLogging();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Could not find root element to mount to');
}

// Phase 4.1: server-state cache for the paged Asset Register (and later pages).
const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } } });

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>,
);