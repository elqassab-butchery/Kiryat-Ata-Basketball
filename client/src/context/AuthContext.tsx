import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, setSessionExpiredHandler, sportStore, tokens } from '../api/client';
import type { Approval, User } from '../api/types';

interface SessionResponse {
  user: User;
  /// Whether this account has children of its own. The personal area is about
  /// one's own family, so it is offered on that basis rather than on role — a
  /// coach has teams, not sons.
  hasFamily: boolean;
  /// Whether the club has let this account in. Read on every session check,
  /// so an approval reaches the waiting screen without a fresh login.
  approval: Approval;
  /// The account that runs the installation rather than the club. Hides the
  /// controls that belong to whoever set the system up; the server refuses
  /// them to anyone else in any case.
  isOwner: boolean;
  /// The sport this session ran in — for a sport admin or coach, always their own.
  sportId: string | null;
  /// An ADMIN with no sport of their own: may switch between every sport.
  isSuperAdmin: boolean;
  /// Whether the sport picker in the header is offered (super admin, families).
  canSwitchSport: boolean;
  config: {
    otpDevMode: boolean;
    whatsappLive: boolean;
    /// How the club's messages travel. Email unless the server says otherwise.
    messageChannel?: 'email' | 'whatsapp';
    /// Whether an email provider is configured, when the channel is email.
    emailLive?: boolean;
    /// How far back the attendance register may still be changed. The server
    /// owns this number and enforces it; the UI only mirrors it.
    attendanceEditDays: number;
  };
}

interface AuthState {
  user: User | null;
  loading: boolean;
  isAdmin: boolean;
  isCoach: boolean;
  hasFamily: boolean;
  approval: Approval;
  isOwner: boolean;
  isSuperAdmin: boolean;
  canSwitchSport: boolean;
  config: SessionResponse['config'] | null;
  signIn: (accessToken: string, refreshToken: string, user: User) => Promise<void>;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

/// The channel the club's messages go out on. Email unless told otherwise.
export function messageChannel(config: SessionResponse['config'] | null): 'email' | 'whatsapp' {
  return config?.messageChannel ?? 'email';
}

/**
 * True when sends are only being logged, not delivered — worth a warning to
 * the admin. Never shown in demo mode, where that is the expected state.
 */
export function messagingOffline(config: SessionResponse['config'] | null): boolean {
  if (!config || config.otpDevMode) return false;
  return messageChannel(config) === 'email' ? config.emailLive === false : !config.whatsappLive;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [config, setConfig] = useState<SessionResponse['config'] | null>(null);
  const [hasFamily, setHasFamily] = useState(false);
  /// Assumed approved until a session says otherwise, so an existing family
  /// is never flashed a waiting screen while their session loads.
  const [approval, setApproval] = useState<Approval>('APPROVED');
  const [isOwner, setIsOwner] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [canSwitchSport, setCanSwitchSport] = useState(true);
  const [loading, setLoading] = useState(true);

  const clearSession = useCallback(() => {
    tokens.clear();
    setUser(null);
    setHasFamily(false);
    setApproval('APPROVED');
    setIsOwner(false);
    setIsSuperAdmin(false);
    setCanSwitchSport(true);
  }, []);

  // The API client calls this when a refresh fails and the session is gone.
  useEffect(() => {
    setSessionExpiredHandler(clearSession);
  }, [clearSession]);

  const loadSession = useCallback(async () => {
    if (!tokens.access && !tokens.refresh) {
      setUser(null);
      setLoading(false);
      return;
    }

    try {
      const data = await api.get<SessionResponse>('/auth/session');
      setUser(data.user);
      setConfig(data.config);
      setHasFamily(data.hasFamily);
      setApproval(data.approval);
      setIsOwner(Boolean(data.isOwner));
      setIsSuperAdmin(Boolean(data.isSuperAdmin));
      setCanSwitchSport(Boolean(data.canSwitchSport));

      // A sport admin is pinned to their own sport by the server; make the
      // browser agree, so headers and pickers show the sport actually in force.
      if (data.sportId && data.sportId !== sportStore.get()) sportStore.set(data.sportId);
    } catch {
      clearSession();
    } finally {
      setLoading(false);
    }
  }, [clearSession]);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  const signIn = useCallback(
    async (accessToken: string, refreshToken: string, nextUser: User) => {
      tokens.set(accessToken, refreshToken);
      setUser(nextUser);

      /*
       * Then ask the server who this actually is.
       *
       * Signing in used to set the user and leave approval and hasFamily at
       * their defaults until the next full page load. The route guards read
       * both, so a parent logging in was judged on "approved, no family" —
       * which bounced them from /app to /app and rendered a blank page. The
       * session is the only thing that knows; nothing here should guess it.
       */
      await loadSession();
    },
    [loadSession]
  );

  const signOut = useCallback(async () => {
    const refreshToken = tokens.refresh;
    try {
      await api.post('/auth/logout', { refreshToken }, { skipAuth: true });
    } catch {
      /* logging out locally matters more than the server call succeeding */
    }
    clearSession();
  }, [clearSession]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      config,
      isAdmin: user?.role === 'ADMIN',
      isCoach: user?.role === 'COACH',
      hasFamily,
      approval,
      isOwner,
      isSuperAdmin,
      canSwitchSport,
      signIn,
      signOut,
      refreshUser: loadSession,
    }),
    [user, loading, config, hasFamily, approval, isOwner, isSuperAdmin, canSwitchSport, signIn, signOut, loadSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
