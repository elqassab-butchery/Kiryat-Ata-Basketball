import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './i18n';
import './styles/theme.css';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider, toast } from './context/ToastContext';
import i18n from './i18n';
import { App } from './App';
import { sportStore } from './api/client';
import { LEGACY_PREFIX, SPORT_ID } from './lib/sportRoute';

/**
 * Every successful write says so.
 *
 * Done here rather than in each of the sixty useMutation calls, because doing
 * it per call is how it ends up missing from the one that matters: the site
 * settings page put its confirmation at the top of a long form, so an admin
 * who saved from the button at the bottom saw nothing happen and pressed it
 * again. A toast is fixed to the viewport, so it cannot be scrolled away from.
 *
 * Opt out with `meta: { silent: true }` where the result is already visible —
 * a sent message appearing in its thread does not also need telling. Override
 * the wording with `meta: { successMessage }` where "saved" is not what
 * happened.
 */
const mutationCache = new MutationCache({
  onSuccess: (_data, _variables, _context, mutation) => {
    const meta = mutation.options.meta;
    if (meta?.silent) return;
    toast().success((meta?.successMessage as string) || i18n.t('common.saved'));
  },
});

const queryClient = new QueryClient({
  mutationCache,
  defaultOptions: {
    queries: {
      // Club data changes rarely; avoid refetch storms on tab focus.
      staleTime: 30_000,
      retry: (failureCount, error) => {
        const status = (error as { status?: number })?.status;
        if (status === 401 || status === 403 || status === 404) return false;
        return failureCount < 2;
      },
      refetchOnWindowFocus: false,
    },
  },
});

/*
 * One sport, served at the root (see lib/sportRoute.ts). A link carrying the
 * old /basketball prefix is rewritten in place before the router reads it.
 */
sportStore.set(SPORT_ID);

const { pathname, search, hash } = window.location;
if (pathname === LEGACY_PREFIX || pathname.startsWith(`${LEGACY_PREFIX}/`)) {
  window.history.replaceState(null, '', `${pathname.slice(LEGACY_PREFIX.length) || '/'}${search}${hash}`);
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>
);
