import { sportFromPath } from '../lib/sportRoute';

/**
 * Thin fetch wrapper.
 *
 * Access tokens are short-lived; when one expires the client silently swaps it
 * for a new one using the refresh token and retries the original request once.
 * Concurrent 401s share a single refresh so we never stampede the endpoint.
 */

/**
 * Where the API lives.
 *
 * Empty in development: requests stay relative and Vite's dev proxy forwards
 * /api to localhost:4000. In production the client (Vercel) and the API
 * (Render) are on different hosts, so VITE_API_URL supplies the absolute base.
 * Any trailing slash is trimmed so we never build a double slash.
 */
const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

const ACCESS_KEY = 'kab.accessToken';
const REFRESH_KEY = 'kab.refreshToken';
const SPORT_KEY = 'kab.sport';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, details?: unknown) {
    super(code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage blocked */
  }
}

export const tokens = {
  get access() {
    return read(ACCESS_KEY);
  },
  get refresh() {
    return read(REFRESH_KEY);
  },
  set(accessToken: string, refreshToken: string) {
    write(ACCESS_KEY, accessToken);
    write(REFRESH_KEY, refreshToken);
  },
  clear() {
    write(ACCESS_KEY, null);
    write(REFRESH_KEY, null);
  },
};

/**
 * The sport (ענף) the app is working in.
 *
 * Sent with every request as X-Sport; the server narrows everything to it. A
 * sport admin is pinned to their own sport by the server whatever this says —
 * this is the choice, not the permission. Listeners let React re-render when
 * the super admin (or a family) switches.
 */
type SportListener = (sportId: string | null) => void;
const sportListeners = new Set<SportListener>();

export const sportStore = {
  get(): string | null {
    return read(SPORT_KEY);
  },
  set(sportId: string | null) {
    if (sportId === read(SPORT_KEY)) return;
    write(SPORT_KEY, sportId);
    for (const listener of sportListeners) listener(sportId);
  },
  subscribe(listener: SportListener): () => void {
    sportListeners.add(listener);
    return () => sportListeners.delete(listener);
  },
};

function sportHeader(): Record<string, string> {
  // The address bar wins: two tabs may be open on two different sports.
  const sportId = sportFromPath() ?? sportStore.get();
  return sportId ? { 'x-sport': sportId } : {};
}

/// Fires when the session cannot be recovered, so the app can send the user to /login.
type SessionExpiredHandler = () => void;
let onSessionExpired: SessionExpiredHandler = () => undefined;

export function setSessionExpiredHandler(handler: SessionExpiredHandler): void {
  onSessionExpired = handler;
}

let refreshInFlight: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  const refreshToken = tokens.refresh;
  if (!refreshToken) return false;

  // Share one refresh across every request that hit a 401 at the same moment.
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const response = await fetch(`${API_BASE}/api/auth/refresh`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
        });

        if (!response.ok) return false;

        const data = (await response.json()) as { accessToken: string; refreshToken: string };
        tokens.set(data.accessToken, data.refreshToken);
        return true;
      } catch {
        return false;
      } finally {
        // Release the lock on the next tick so followers read the fresh token.
        setTimeout(() => {
          refreshInFlight = null;
        }, 0);
      }
    })();
  }

  return refreshInFlight;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  /// Set for the login endpoints, which must not trigger a refresh loop.
  skipAuth?: boolean;
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  const url = `${API_BASE}/api${path.startsWith('/') ? path : `/${path}`}`;
  if (!query) return url;

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }

  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

async function parseError(response: Response): Promise<ApiError> {
  try {
    const data = (await response.json()) as { error?: { code?: string; details?: unknown } };
    return new ApiError(response.status, data.error?.code ?? 'generic', data.error?.details);
  } catch {
    return new ApiError(response.status, 'generic');
  }
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, query, skipAuth } = options;

  const send = async (): Promise<Response> => {
    const headers: Record<string, string> = { ...sportHeader() };
    if (body !== undefined) headers['content-type'] = 'application/json';

    const access = tokens.access;
    if (access && !skipAuth) headers.authorization = `Bearer ${access}`;

    return fetch(buildUrl(path, query), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };

  let response: Response;
  try {
    response = await send();
  } catch {
    throw new ApiError(0, 'network');
  }

  if (response.status === 401 && !skipAuth) {
    const refreshed = await refreshSession();

    if (refreshed) {
      response = await send();
    } else {
      tokens.clear();
      onSessionExpired();
      throw new ApiError(401, 'unauthorized');
    }
  }

  if (!response.ok) throw await parseError(response);

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

export const api = {
  get: <T>(path: string, query?: RequestOptions['query']) => request<T>(path, { method: 'GET', query }),
  post: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...opts, method: 'POST', body }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),

  /**
   * Fetches a file and hands it to the browser's downloader.
   *
   * Not a plain link: the API is on another host and wants a bearer token,
   * which an <a href> cannot carry. The blob is fetched with the session and
   * then saved under the name the server chose.
   */
  download: async (path: string, fallbackName: string): Promise<void> => {
    const access = tokens.access;
    const response = await fetch(buildUrl(path), {
      headers: { ...sportHeader(), ...(access ? { authorization: `Bearer ${access}` } : {}) },
    });
    if (!response.ok) throw new ApiError(response.status, 'download_failed');

    const disposition = response.headers.get('content-disposition') ?? '';
    const named = /filename="?([^"]+)"?/.exec(disposition)?.[1];

    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = named || fallbackName;
    link.click();
    // Revoked on the next tick: Safari needs the object to outlive the click.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
