import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { ConsentType, Gender, Grade } from '../api/types';
import { useAuth } from '../context/AuthContext';
import { useLocalized, initials } from '../hooks/useLocalized';
import { Page } from '../components/Layout';
import { FormLetterhead } from '../components/FormLetterhead';
import { SignaturePad } from '../components/SignaturePad';
import { Alert, Empty, ErrorNote, Field, Loading, Modal, toLocalPhone } from '../components/ui';
import { FormAnswers } from './admin/Forms';

/**
 * The club's personal registration form (טופס רישום אישי),
 * one per child per season, laid out section by section like the paper one:
 * player and parent details, the health declaration, media consent, the
 * insurance notice and the refund policy, then the parent's ID and signature.
 */

interface RegistrationAnswers {
  school: string;
  parentName: string;
  phone: string;
  secondaryPhone: string;
  email: string;
  healthDeclared: boolean;
  /// null until the parent picks one — there is deliberately no default.
  mediaConsent: boolean | null;
  insuranceAcknowledged: boolean;
  refundPolicyAcknowledged: boolean;
  parentIdNumber: string;
  /// The drawn signature, a PNG data URL. Asked afresh on every submission.
  signatureImage: string | null;
}

interface FormStatus {
  type: ConsentType;
  signed: boolean;
  acceptedAt: string | null;
  signedName: string | null;
  answers: Partial<RegistrationAnswers> | null;
}

interface FormsResponse {
  season: { nameAr: string; nameHe: string } | null;
  items: {
    child: { id: string; firstName: string; lastName: string; grade: Grade; gender: Gender };
    forms: FormStatus[];
  }[];
  pendingCount: number;
}

type OpenForm = { child: FormsResponse['items'][number]['child']; previous: FormStatus };

export function FormsPage() {
  const { t } = useTranslation();
  const { pick, date, grade } = useLocalized();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [openFor, setOpenFor] = useState<OpenForm | null>(null);
  const [answers, setAnswers] = useState<RegistrationAnswers | null>(null);
  const [signedName, setSignedName] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [viewing, setViewing] = useState<{ child: OpenForm['child']; form: FormStatus } | null>(null);

  const forms = useQuery({ queryKey: ['forms'], queryFn: () => api.get<FormsResponse>('/forms') });

  const submit = useMutation({
    meta: { successMessage: t('forms.submitted') },
    mutationFn: () =>
      api.post('/forms', { childId: openFor!.child.id, type: 'REGISTRATION_FORM', signedName, answers }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['forms'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setOpenFor(null);
    },
    onError: (err) => setError(err),
  });

  /// Opens a form that has not been signed, prefilled from the parent's
  /// account. Never reached for a signed one — there is no second submission.
  const open = (child: OpenForm['child'], previous: FormStatus) => {
    const before = previous.answers ?? {};
    setAnswers({
      school: before.school ?? '',
      parentName: before.parentName ?? user?.fullName ?? '',
      phone: before.phone ?? toLocalPhone(user?.phone),
      secondaryPhone: before.secondaryPhone ?? '',
      email: before.email ?? user?.email ?? '',
      // The declarations are agreed afresh each time the form is submitted.
      healthDeclared: false,
      mediaConsent: before.mediaConsent ?? null,
      insuranceAcknowledged: false,
      refundPolicyAcknowledged: false,
      parentIdNumber: before.parentIdNumber ?? '',
      signatureImage: null,
    });
    setSignedName(previous.signedName ?? user?.fullName ?? '');
    setError(null);
    setOpenFor({ child, previous });
  };

  if (forms.isLoading) return <Loading />;
  if (forms.isError) {
    return (
      <Page title={t('forms.title')}>
        <ErrorNote error={forms.error} />
      </Page>
    );
  }

  const data = forms.data!;
  const set = (patch: Partial<RegistrationAnswers>) => setAnswers((a) => (a ? { ...a, ...patch } : a));

  const complete =
    answers !== null &&
    answers.parentName.trim().length >= 2 &&
    answers.phone.trim().length >= 6 &&
    answers.healthDeclared &&
    answers.mediaConsent !== null &&
    answers.insuranceAcknowledged &&
    answers.refundPolicyAcknowledged &&
    /^\d{5,9}$/.test(answers.parentIdNumber.trim()) &&
    signedName.trim().length >= 2 &&
    Boolean(answers.signatureImage);

  /// One declaration block: its heading, the club's wording, and the box.
  const declaration = (title: string, text: string, checked: boolean, onChange: (v: boolean) => void, extra?: string) => (
    <div className="card card-tight" style={{ marginBottom: 12 }}>
      <div className="strong" style={{ marginBottom: 6 }}>
        {title}
      </div>
      <p style={{ margin: '0 0 8px' }}>{text}</p>
      {extra ? <p className="small muted" style={{ margin: '0 0 8px' }}>{extra}</p> : null}
      <label className="checkbox-row">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span>{t('forms.reg.agree')}</span>
      </label>
    </div>
  );

  return (
    <Page title={t('forms.title')} subtitle={t('forms.subtitle')}>
      <FormLetterhead compact />

      {data.pendingCount > 0 ? (
        <div style={{ marginBottom: 18 }}>
          <Alert kind="warning">{t('forms.pending', { count: data.pendingCount })}</Alert>
        </div>
      ) : null}

      {data.items.length === 0 ? (
        <div className="card">
          <Empty icon="📝" title={t('children.empty')} />
        </div>
      ) : (
        <div className="stack">
          {data.items.map((item) => (
            <article key={item.child.id} className="card">
              <div className="row" style={{ gap: 10, marginBottom: 14 }}>
                <span className="avatar lg">{initials(item.child.firstName, item.child.lastName)}</span>
                <div>
                  <h3>
                    {item.child.firstName} {item.child.lastName}
                  </h3>
                  <div className="small muted">{grade(item.child.grade)}</div>
                </div>
              </div>

              {item.forms.map((form) => (
                <div key={form.type} className={`installment${form.signed ? ' paid' : ''}`}>
                  <span className="installment-seq">{form.signed ? '✓' : '!'}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="strong small">{t(`forms.types.${form.type}`)}</div>
                    <div className="small muted">
                      {form.signed
                        ? `${t('forms.signedBy', { name: form.signedName ?? '' })} · ${date(form.acceptedAt)}`
                        : t('forms.notSigned')}
                    </div>
                  </div>
                  {/*
                    No way back in once it is signed. These are declarations,
                    not settings: what the club was told, and when. The server
                    refuses a second submission regardless — this is so nobody
                    fills the whole form again to be told no at the end.
                  */}
                  {form.signed ? (
                    <div className="row" style={{ gap: 6 }}>
                      <span className="badge badge-green">{t('forms.locked')}</span>
                      {/* Read-only: the signed form as the club holds it, signature included. */}
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setViewing({ child: item.child, form })}>
                        👁️ {t('forms.viewSigned')}
                      </button>
                    </div>
                  ) : (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => open(item.child, form)}>
                      {t('forms.fill')}
                    </button>
                  )}
                </div>
              ))}
            </article>
          ))}
        </div>
      )}

      {openFor && answers ? (
        <Modal
          title={`${t('forms.reg.title')} — ${openFor.child.firstName} ${openFor.child.lastName}`}
          onClose={() => setOpenFor(null)}
          wide
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setOpenFor(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-green"
                disabled={!complete || submit.isPending}
                onClick={() => submit.mutate()}
              >
                {t('forms.sign')}
              </button>
            </>
          }
        >
          {/* At the head of the form, because this is what the family is
              signing and who they are signing it to. */}
          <FormLetterhead />

          {error ? <ErrorNote error={error} /> : null}

          {data.season ? (
            <p className="muted" style={{ marginTop: 0 }}>
              {t('forms.reg.season', { season: pick(data.season, 'name') })}
            </p>
          ) : null}

          {/* --- player ------------------------------------------------- */}
          <h4>{t('forms.reg.playerDetails')}</h4>
          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('forms.reg.playerName')}>
              <input className="input" value={`${openFor.child.firstName} ${openFor.child.lastName}`} readOnly disabled />
            </Field>
            <Field label={t('forms.reg.grade')}>
              <input className="input" value={grade(openFor.child.grade)} readOnly disabled />
            </Field>
            <Field label={t('forms.reg.gender')}>
              <input
                className="input"
                value={openFor.child.gender === 'FEMALE' ? t('children.female') : t('children.male')}
                readOnly
                disabled
              />
            </Field>
            <Field label={`${t('forms.reg.school')} (${t('common.optional')})`}>
              <input className="input" value={answers.school} onChange={(e) => set({ school: e.target.value })} />
            </Field>
          </div>

          {/* --- parents ------------------------------------------------ */}
          <h4>{t('forms.reg.parentDetails')}</h4>
          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('forms.reg.parentName')}>
              <input className="input" value={answers.parentName} onChange={(e) => set({ parentName: e.target.value })} />
            </Field>
            <Field label={t('forms.reg.phone')}>
              <input
                className="input num"
                dir="ltr"
                inputMode="tel"
                value={answers.phone}
                onChange={(e) => set({ phone: e.target.value })}
              />
            </Field>
            <Field label={`${t('forms.reg.secondaryPhone')} (${t('common.optional')})`}>
              <input
                className="input num"
                dir="ltr"
                inputMode="tel"
                value={answers.secondaryPhone}
                onChange={(e) => set({ secondaryPhone: e.target.value })}
              />
            </Field>
            <Field label={`${t('forms.reg.email')} (${t('common.optional')})`}>
              <input
                className="input"
                dir="ltr"
                type="email"
                value={answers.email}
                onChange={(e) => set({ email: e.target.value })}
              />
            </Field>
          </div>

          {/* --- declarations ------------------------------------------- */}
          <h4>{t('forms.reg.declarations')}</h4>

          {declaration(t('forms.reg.healthTitle'), t('forms.reg.healthText'), answers.healthDeclared, (v) =>
            set({ healthDeclared: v })
          )}

          {/* Media consent is a real choice, not a box to tick. */}
          <div className="card card-tight" style={{ marginBottom: 12 }}>
            <div className="strong" style={{ marginBottom: 6 }}>
              {t('forms.reg.mediaTitle')}
            </div>
            <p style={{ margin: '0 0 8px' }}>{t('forms.reg.mediaText')}</p>
            <div className="row" style={{ gap: 18, flexWrap: 'wrap' }}>
              <label className="checkbox-row">
                <input
                  type="radio"
                  name="mediaConsent"
                  checked={answers.mediaConsent === true}
                  onChange={() => set({ mediaConsent: true })}
                />
                <span>{t('forms.reg.mediaYes')}</span>
              </label>
              <label className="checkbox-row">
                <input
                  type="radio"
                  name="mediaConsent"
                  checked={answers.mediaConsent === false}
                  onChange={() => set({ mediaConsent: false })}
                />
                <span>{t('forms.reg.mediaNo')}</span>
              </label>
            </div>
          </div>

          {declaration(
            t('forms.reg.insuranceTitle'),
            t('forms.reg.insuranceText'),
            answers.insuranceAcknowledged,
            (v) => set({ insuranceAcknowledged: v }),
            t('forms.reg.insuranceNote')
          )}

          {declaration(
            t('forms.reg.refundTitle'),
            t('forms.reg.refundText'),
            answers.refundPolicyAcknowledged,
            (v) => set({ refundPolicyAcknowledged: v }),
            t('forms.reg.refundDeadline')
          )}

          {/* --- parent approval ---------------------------------------- */}
          <h4>{t('forms.reg.parentApproval')}</h4>
          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('forms.reg.idNumber')}>
              <input
                className="input num"
                dir="ltr"
                inputMode="numeric"
                maxLength={9}
                value={answers.parentIdNumber}
                onChange={(e) => set({ parentIdNumber: e.target.value.replace(/\D/g, '') })}
              />
            </Field>
            <Field label={t('forms.reg.date')}>
              <input className="input num" value={date(new Date().toISOString())} readOnly disabled />
            </Field>
          </div>
          <Field label={t('forms.reg.signature')}>
            <input className="input" value={signedName} onChange={(e) => setSignedName(e.target.value)} />
          </Field>
          <Field label={t('forms.reg.electronicSignature')}>
            <SignaturePad onChange={(signatureImage) => set({ signatureImage })} />
          </Field>
          <p className="small muted" style={{ marginTop: -4 }}>
            {t('forms.reg.signatureHint')}
          </p>
        </Modal>
      ) : null}

      {viewing && data.season ? (
        <FormAnswers
          detail={{
            season: data.season,
            child: viewing.child,
            form: {
              acceptedAt: viewing.form.acceptedAt ?? '',
              signedName: viewing.form.signedName ?? '',
              answers: (viewing.form.answers ?? null) as Record<string, unknown> | null,
              user: { fullName: user?.fullName ?? '', phone: user?.phone ?? '' },
            },
          }}
          loading={false}
          error={null}
          onClose={() => setViewing(null)}
        />
      ) : null}
    </Page>
  );
}
