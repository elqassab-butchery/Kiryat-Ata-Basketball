import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { Alert, ErrorNote, Field, PhoneInput, isValidLocalPhone } from '../components/ui';
import { useSport } from '../hooks/useSport';
import {
  AuthCard,
  CodeStep,
  WrongSportNotice,
  phoneFromQuery,
  codeSentLine,
  useAuthFinish,
  type AuthHandoff,
  type OtpRequestResponse,
  type VerifyResponse,
} from './auth/shared';

/**
 * Signing in — families, players and staff alike.
 *
 * Joining the club is its own screen (/signup), linked at the foot of this
 * card. A number with no account is not quietly turned into a sign-up here:
 * the screen says so and offers the way there, with the number carried over.
 */
export function LoginPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const handoff = (location.state as AuthHandoff | null) ?? {};
  const { sport, sportId, sportName } = useSport();
  const finish = useAuthFinish();

  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState(handoff.phone ?? phoneFromQuery());
  /// The number belongs to another sport — which ones.
  const [wrongSport, setWrongSport] = useState<string[] | null>(null);
  /// The number has no account — offer sign-up instead of a code.
  const [unknown, setUnknown] = useState(false);
  /// An account with several addresses on file: which ones get the code.
  const [emailOptions, setEmailOptions] = useState<string[] | null>(null);
  const [chosen, setChosen] = useState<boolean[]>([]);
  const [code, setCode] = useState('');
  const [request, setRequest] = useState<OtpRequestResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const toSignup: AuthHandoff = { from: handoff.from, phone: phone || undefined, unknownNumber: unknown || undefined };

  const requestCode = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!sportId) return;
    setError(null);
    setBusy(true);
    try {
      const response = await api.post<OtpRequestResponse>(
        '/auth/otp/request',
        {
          phone,
          locale: 'he',
          ...(emailOptions ? { emailChoice: chosen.flatMap((on, i) => (on ? [i] : [])) } : {}),
        },
        { skipAuth: true }
      );
      setRequest(response);
      setStep('code');
      if (response.devCode) setCode(response.devCode);
    } catch (err) {
      const failure = err as { code?: string; details?: { options?: string[]; sports?: string[] } };
      if (failure?.code === 'wrong_sport' && failure.details?.sports?.length) {
        setWrongSport(failure.details.sports);
      } else if (failure?.code === 'email_required') {
        // No account behind this number.
        setUnknown(true);
      } else if (failure?.code === 'choose_email' && failure.details?.options?.length) {
        setEmailOptions(failure.details.options);
        setChosen(failure.details.options.map(() => true));
      } else {
        setError(err);
      }
    } finally {
      setBusy(false);
    }
  };

  const verify = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const response = await api.post<VerifyResponse>('/auth/otp/verify', { phone, code, locale: 'he' }, { skipAuth: true });
      await finish(response);
    } catch (err) {
      // WhatsApp mode: a new number gets a code, and only then is it known to have no account.
      if ((err as { code?: string })?.code === 'registration_required') {
        setUnknown(true);
        setStep('phone');
        setCode('');
      } else {
        setError(err);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard
      title={t('auth.loginTitle')}
      subtitle={step === 'phone' ? t('auth.loginSubtitle') : codeSentLine(t, request, phone)}
      switchPrompt={t('auth.noAccountPrompt')}
      switchLabel={t('auth.goToSignup')}
      switchTo="/signup"
      switchState={toSignup}
    >
      {handoff.alreadyRegistered && step === 'phone' ? (
        <div style={{ marginBottom: 12 }}>
          <Alert kind="info">{t('auth.alreadyRegistered')}</Alert>
        </div>
      ) : null}

      {error ? <ErrorNote error={error} /> : null}

      {step === 'phone' ? (
        <form onSubmit={requestCode} style={{ marginTop: 16 }}>
          <Field label={t('auth.phoneLabel')}>
            <PhoneInput
              value={phone}
              onChange={(next) => {
                setPhone(next);
                // A different number may well have an account of its own.
                if (unknown) setUnknown(false);
                if (emailOptions) setEmailOptions(null);
                if (wrongSport) setWrongSport(null);
              }}
              placeholder={t('auth.phonePlaceholder')}
              autoFocus
            />
          </Field>

          {wrongSport ? (
            <WrongSportNotice sports={wrongSport} phone={phone} />
          ) : unknown ? (
            <div className="stack" style={{ gap: 10, marginBottom: 14 }}>
              <Alert kind="warning">{t('auth.numberNotRegistered')}</Alert>
              <Link to="/signup" state={toSignup} replace className="btn btn-green btn-block">
                {t('auth.signupWithThisNumber')}
              </Link>
            </div>
          ) : emailOptions ? (
            <fieldset className="email-choice" style={{ border: 0, padding: 0, margin: '0 0 14px' }}>
              <legend className="small" style={{ fontWeight: 600, marginBottom: 8 }}>
                {t('auth.chooseEmail')}
              </legend>
              {emailOptions.map((option, i) => (
                <label key={option} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={chosen[i] ?? false}
                    onChange={(e) => setChosen((prev) => prev.map((on, j) => (j === i ? e.target.checked : on)))}
                    style={{ width: 18, height: 18 }}
                  />
                  <span dir="ltr">{option}</span>
                </label>
              ))}
            </fieldset>
          ) : null}

          {!unknown && !wrongSport ? (
            <button
              type="submit"
              className="btn btn-primary btn-block"
              disabled={busy || !sport || !isValidLocalPhone(phone) || (emailOptions !== null && !chosen.some(Boolean))}
            >
              {busy ? t('auth.sending') : sport ? `${t('auth.sendCode')} · ${sport.icon} ${sportName(sport)}` : t('auth.sendCode')}
            </button>
          ) : null}

          <p className="muted small center" style={{ marginTop: 12, marginBottom: 0 }}>
            {t('auth.termsHint')}
          </p>
        </form>
      ) : (
        <form onSubmit={verify} style={{ marginTop: 16 }}>
          <CodeStep
            request={request}
            code={code}
            onCode={setCode}
            busy={busy}
            onResend={() => void requestCode()}
            onBack={() => {
              setStep('phone');
              setCode('');
              setEmailOptions(null);
              setError(null);
            }}
            backLabel={t('auth.changeNumber')}
          >
            <button type="submit" className="btn btn-primary btn-block" disabled={busy || code.length < 4}>
              {busy ? t('auth.verifying') : t('auth.verify')}
            </button>
          </CodeStep>
        </form>
      )}
    </AuthCard>
  );
}
