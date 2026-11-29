import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

/// How long a toast stays on screen before it fades itself out.
const TOAST_TTL_MS = 4000;

/// `warning` is for an action that completed but not as asked — archiving a
/// team that cannot be deleted, say. Calling that a success is how an admin
/// ends up believing something happened that did not.
type ToastKind = 'success' | 'error' | 'warning';

interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastApi {
  success: (message: string) => void;
  failure: (message: string) => void;
  warning: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/**
 * The same API, reachable from outside React.
 *
 * The QueryClient is built in main.tsx before any component exists, so the
 * global mutation handler that confirms every save cannot use the hook. This
 * is the same escape hatch the API client uses for session expiry: the
 * provider registers itself on mount and the handler reads it when it fires.
 * Null until then, and a no-op in that window rather than a crash — a toast is
 * never worth taking the page down for.
 */
let bridge: ToastApi | null = null;

export function toast(): ToastApi {
  return (
    bridge ?? {
      success: () => {},
      failure: () => {},
      warning: () => {},
    }
  );
}

/**
 * The confirmation anyone gets after a save.
 *
 * This used to claim every admin write ended in one. It did not: six files
 * called it by hand and the other fourteen said nothing, which is how the site
 * settings page came to put its only confirmation at the top of a long form,
 * out of sight of the save button at the bottom. The global mutation handler
 * in main.tsx now fires one for every successful write, so the claim is true
 * because nothing has to remember to make it true.
 *
 * Fixed to the viewport, so unlike an inline alert it cannot be scrolled past.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);

  const push = useCallback((kind: ToastKind, message: string) => {
    const id = (nextId.current += 1);
    setToasts((current) => [...current, { id, kind, message }]);
    window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), TOAST_TTL_MS);
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      success: (message: string) => push('success', message),
      failure: (message: string) => push('error', message),
      warning: (message: string) => push('warning', message),
    }),
    [push]
  );

  // Hand the same API to the non-React caller. In an effect rather than during
  // render so StrictMode's double render cannot leave a stale closure behind.
  useEffect(() => {
    bridge = api;
    return () => {
      bridge = null;
    };
  }, [api]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-host" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.kind}`}>
            <span aria-hidden>{toast.kind === 'success' ? '✅' : toast.kind === 'warning' ? '⚠️' : '❌'}</span>
            <span>{toast.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside a ToastProvider');
  return api;
}
