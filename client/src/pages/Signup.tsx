import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { RegistrationFields, emptyChild, type DraftChild } from '../components/RegistrationFields';
import { Alert, ErrorNote, Field, PhoneInput, isValidLocalPhone } from '../components/ui';
import { MarketingConsent } from '../components/MarketingConsent';
import { toast } from '../context/ToastContext';
import { useSport } from '../hooks/useSport';
import {
  AuthCard,
  CodeStep,
  WrongSportNotice,
  EMAIL_RE,
  codeSentLine,
  useAuthFinish,
  type AuthHandoff,
  type OtpRequestResponse,
  type VerifyResponse,
} from './auth/shared';

/**
 * A family joining the club.
 *
 * Everything is filled in first and the code is sent last: a code lives for a
 * few minutes, and naming two children with their grades on a phone takes
 * longer than that. The application then goes to the club for approval, and
 * the family waits on /pending.
 *
 * A number that already has an account is never re-registered — the server
 * ignores sign-up details for it and simply signs the family in, and this
 * screen says so.
 */
export function SignupPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const handoff = (location.state as AuthHandoff | null) ?? {};
  const { sport, sportId, sportName } = useSport();
  const finish = useAuthFinish();

  const [step, setStep] = useState<'details' | 'code'>('details');
  const [phone, setPhone] = useState(handoff.phone ?? '');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [children, setChildren] = useState<DraftChild[]>([emptyChild()]);
  const [note, setNote] = useState('');
  const [marketingWhatsapp, setMarketingWhatsapp] = useState(false);
  const [marketingEmail, setMarketingEmail] = useState(false);
  const [code, setCode] = useState('');
  const [request, setRequest] = useState<OtpRequestResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [wrongSport, setWrongSport] = useState<string[] | null>(null);

  const ready =
    Boolean(sport) &&
    isValidLocalPhone(phone) &&
    EMAIL_RE.test(email.trim()) &&
    fullName.trim().length >= 2 &&
    children.length > 0 &&
    children.every(
      (child) =>
        child.firstName.trim() &&
        child.lastName.trim() &&
        (child.playerPhone.trim() === '' || isValidLocalPhone(child.playerPhone.trim()))
    );

  const toLogin: AuthHandoff = { from: handoff.from, phone: phone || undefined };

  const requestCode = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!sportId) return;
    setError(null);
    setBusy(true);
    try {
      const response = await api.post<OtpRequestResponse>(
        '/auth/otp/request',
        { phone, email: email.trim(), locale: 'he' },
        { skipAuth: true }
      );
      setRequest(response);
      setStep('code');
      if (response.devCode) setCode(response.devCode);
    } catch (err) {
      const failure = (err as { code?: string })?.code;
      const sports = (err as { details?: { sports?: string[] } })?.details?.sports;
      if (failure === 'wrong_sport' && sports?.length) {
        setWrongSport(sports);
      } else if (failure === 'choose_email' || failure === 'no_email_on_file') {
        // Both mean the number already has an account: that is a sign-in.
        navigate('/login', { replace: true, state: { ...toLogin, alreadyRegistered: true } satisfies AuthHandoff });
      } else {
        setError(err);
      }
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const response = await api.post<VerifyResponse>(
        '/auth/otp/verify',
        {
          phone,
          code,
          fullName: fullName.trim(),
          email: email.trim() || undefined,
          note: note.trim() || undefined,
          marketingWhatsapp,
          marketingEmail,
          children: children.map((child) => ({
            firstName: child.firstName.trim(),
            lastName: child.lastName.trim(),
            birthDate: child.birthDate || null,
            gender: child.gender,
            grade: child.grade,
            playerPhone: child.playerPhone.trim() || null,
            preferredGroupId: child.preferredGroupId || null,
          })),
          locale: 'he',
        },
        { skipAuth: true }
      );
      if (!response.created) toast().warning(t('auth.alreadyRegisteredSignedIn'));
      await finish(response);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard
      wide={step === 'details'}
      title={t('auth.signupTitle')}
      subtitle={step === 'details' ? t('auth.signupSubtitle') : codeSentLine(t, request, phone)}
      switchLabel={t('auth.goToLogin')}
      switchTo="/login"
      switchState={toLogin}
    >
      {handoff.unknownNumber && step === 'details' ? (
        <div style={{ marginBottom: 12 }}>
          <Alert kind="info">{t('auth.newAccountHint')}</Alert>
        </div>
      ) : null}

      {error ? <ErrorNote error={error} /> : null}
      {wrongSport ? <WrongSportNotice sports={wrongSport} phone={phone} /> : null}

      {step === 'details' ? (
        <form onSubmit={requestCode} style={{ marginTop: 16 }}>
          <Field label={t('auth.phoneLabel')}>
            <PhoneInput value={phone} onChange={setPhone} placeholder={t('auth.phonePlaceholder')} autoFocus={!handoff.phone} />
          </Field>

          <Field label={t('auth.emailLabel')}>
            <input
              className="input"
              type="email"
              dir="ltr"
              autoComplete="email"
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoFocus={Boolean(handoff.phone)}
            />
          </Field>

          <RegistrationFields
            fullName={fullName}
            onFullName={setFullName}
            children={children}
            onChildren={setChildren}
            note={note}
            onNote={setNote}
          />

          <MarketingConsent
            whatsapp={marketingWhatsapp}
            email={marketingEmail}
            onWhatsapp={setMarketingWhatsapp}
            onEmail={setMarketingEmail}
          />

          <button type="submit" className="btn btn-primary btn-block" style={{ marginTop: 16 }} disabled={busy || !ready}>
            {busy
              ? t('auth.sending')
              : sport
                ? `${t('auth.signupSendCode')} · ${sport.icon} ${sportName(sport)}`
                : t('auth.signupSendCode')}
          </button>

          <p className="muted small center" style={{ marginTop: 12, marginBottom: 0 }}>
            {t('auth.termsHint')}
          </p>
        </form>
      ) : (
        <form onSubmit={submit} style={{ marginTop: 16 }}>
          <CodeStep
            request={request}
            code={code}
            onCode={setCode}
            busy={busy}
            onResend={() => void requestCode()}
            onBack={() => {
              setStep('details');
              setCode('');
              setError(null);
            }}
            backLabel={t('auth.backToDetails')}
          >
            <button type="submit" className="btn btn-primary btn-block" disabled={busy || code.length < 4}>
              {busy ? t('auth.verifying') : t('auth.submitRegistration')}
            </button>
          </CodeStep>
        </form>
      )}
    </AuthCard>
  );
}
