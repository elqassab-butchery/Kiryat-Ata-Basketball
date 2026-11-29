import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { tokens } from '../../api/client';
import type { Approval, User } from '../../api/types';
import { goToSport, sportFromPath, sportUrl } from '../../lib/sportRoute';
import { useAuth } from '../../context/AuthContext';
import { Alert, Field, Logo } from '../../components/ui';
import { SportBadge } from '../../components/SportPicker';
import { useSport } from '../../hooks/useSport';

/*
 * What the login and sign-up screens share: the card they sit in (with the
 * "other screen" link at its foot), the code step, and where a fresh session
 * goes once the code checks out.
 */

export interface OtpRequestResponse {
  phone: string;
  expiresAt: string;
  devCode?: string;
  simulated: boolean;
  /// Where the code actually went, so the screen points the right way.
  channel: 'email' | 'whatsapp';
  sentTo?: string;
}

export interface VerifyResponse {
  accessToken: string;
  refreshToken: string;
  created: boolean;
  /// A family that has just applied holds a real session but belongs on the
  /// waiting screen, not in a personal area with nothing in it.
  approval: Approval;
  /// The sport the session opens in — a sport admin's own, whatever was picked.
  sportId: string | null;
  isSuperAdmin: boolean;
  user: User;
}

export const RESEND_SECONDS = 45;
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/// Carried between the two screens so a parent never types their number twice.
export interface AuthHandoff {
  from?: string;
  phone?: string;
  /// Set when the login screen sends a number with no account to sign-up.
  unknownNumber?: boolean;
  /// Set when sign-up finds the number already has an account.
  alreadyRegistered?: boolean;
}

function areaFor(response: VerifyResponse, fallback: string): string {
  if (response.approval !== 'APPROVED') return '/pending';
  if (response.user.role === 'ADMIN') return '/admin';
  if (response.user.role === 'COACH') return '/coach';
  if (response.user.role === 'PLAYER') return '/player';
  return fallback;
}

/**
 * Turns a verified code into a session and sends the person where they belong.
 * Also sends anyone already signed in straight on.
 */
export function useAuthFinish() {
  const { signIn, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = (location.state as AuthHandoff | null)?.from ?? '/app';

  useEffect(() => {
    if (user) navigate(redirectTo, { replace: true });
  }, [user, navigate, redirectTo]);

  return async (response: VerifyResponse) => {
    // Staff who came in through another sport's address go to their own.
    if (response.sportId && response.sportId !== sportFromPath()) {
      tokens.set(response.accessToken, response.refreshToken);
      goToSport(response.sportId, areaFor(response, '/app'));
      return;
    }
    // Awaited: the route guards on the other side read what it loads.
    await signIn(response.accessToken, response.refreshToken, response.user);
    navigate(areaFor(response, redirectTo), { replace: true });
  };
}

/// The card both screens sit in, with the switch to the other one at its foot.
export function AuthCard({
  title,
  subtitle,
  children,
  switchPrompt,
  switchLabel,
  switchTo,
  switchState,
  wide = false,
}: {
  title: string;
  subtitle: ReactNode;
  children: ReactNode;
  switchPrompt?: string;
  switchLabel: string;
  switchTo: '/login' | '/signup';
  switchState?: AuthHandoff;
  wide?: boolean;
}) {
  const { sport } = useSport();

  return (
    <div className="page">
      <div className="container" style={{ maxWidth: wide ? 620 : 460 }}>
        <div className="card" style={{ marginTop: 24 }}>
          <div className="center" style={{ marginBottom: 18 }}>
            <Logo size={72} />
            <h1 style={{ marginTop: 10 }}>{title}</h1>
            {sport ? (
              <div style={{ marginTop: 8 }}>
                <SportBadge sport={sport} />
              </div>
            ) : null}
            <p className="muted small" style={{ margin: '6px 0 0' }}>
              {subtitle}
            </p>
          </div>

          {children}

          <div className="auth-switch">
            {switchPrompt ? <span className="muted small">{switchPrompt}</span> : null}
            <Link to={switchTo} state={switchState} className="btn btn-outline btn-block" replace>
              {switchLabel}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

/// The one-time-code box, with "back" and a rate-limited "send again".
export function CodeStep({
  request,
  code,
  onCode,
  busy,
  onResend,
  onBack,
  backLabel,
  children,
}: {
  request: OtpRequestResponse | null;
  code: string;
  onCode: (code: string) => void;
  busy: boolean;
  onResend: () => void;
  onBack: () => void;
  backLabel: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLInputElement>(null);
  const [cooldown, setCooldown] = useState(RESEND_SECONDS);

  useEffect(() => ref.current?.focus(), []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  return (
    <>
      {/* No demo notices: a demo account's code is filled in quietly; a real one says to check the inbox. */}
      {request && !request.devCode && !request.simulated && request.channel === 'email' ? (
        <div style={{ marginBottom: 14 }}>
          <Alert kind="info">{t('auth.checkEmail')}</Alert>
        </div>
      ) : null}

      <Field label={t('auth.codeLabel')}>
        <input
          ref={ref}
          className="input otp-input"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => onCode(e.target.value.replace(/\D/g, ''))}
          required
        />
      </Field>

      {children}

      <div className="row-between" style={{ marginTop: 14 }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>
          {backLabel}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={cooldown > 0 || busy}
          onClick={() => {
            setCooldown(RESEND_SECONDS);
            onResend();
          }}
        >
          {cooldown > 0 ? t('auth.resendIn', { seconds: cooldown }) : t('auth.resend')}
        </button>
      </div>
    </>
  );
}

/// The subtitle once a code is out: where it went.
export function codeSentLine(t: (key: string, opts?: Record<string, unknown>) => string, request: OtpRequestResponse | null, phone: string) {
  return request?.channel === 'email' && request.sentTo
    ? t('auth.codeSentToEmail', { email: request.sentTo })
    : t('auth.codeSentTo', { phone: request?.phone ?? phone });
}

/// The number belongs to another sport: say which, and go there with the number filled in.
export function WrongSportNotice({ sports, phone }: { sports: string[]; phone: string }) {
  const { t } = useTranslation();
  const { sports: all, sportName } = useSport();
  const theirs = sports.map((id) => all.find((s) => s.id === id)).filter((s): s is NonNullable<typeof s> => Boolean(s));
  const names = theirs.map((s) => `${s.icon} ${sportName(s)}`).join(', ');
  return (
    <div className="stack" style={{ gap: 10, marginBottom: 14 }}>
      <Alert kind="warning">{t('auth.wrongSport', { sports: names })}</Alert>
      {theirs.map((s) => (
        <a key={s.id} className="btn btn-primary btn-block" href={sportUrl(s.id, `/login?phone=${encodeURIComponent(phone)}`)}>
          {t('auth.goToSportLogin', { sport: `${s.icon} ${sportName(s)}` })}
        </a>
      ))}
    </div>
  );
}

/// A phone number handed over in the address (from another sport's login screen).
export function phoneFromQuery(): string {
  const value = new URLSearchParams(window.location.search).get('phone') ?? '';
  return value.replace(/[^\d+]/g, '').slice(0, 15);
}
