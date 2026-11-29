import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { CoachChildDetail } from '../api/types';
import { useLocalized, initials } from '../hooks/useLocalized';
import { Badge, ErrorNote, Loading, Stat, toLocalPhone } from './ui';

const CONSENT_TYPES = ['REGISTRATION_FORM'] as const;

/// Strips a stored E.164 number down to digits for a tel:/wa.me link.
function dialable(phone: string): string {
  return phone.replace(/[^\d+]/g, '');
}

/**
 * Everything about one child and their family, opened from a team roster.
 *
 * Written for the coach standing at the side of a court: the medical note and
 * the numbers that reach the family come first and are one tap from dialling,
 * because that is what the screen is for in the moment it gets opened. The
 * register — attendance, forms, money — sits below.
 *
 * Money and the child's ID number only exist here for an admin; the API leaves
 * them out for a coach, and `canSeeMoney` is what tells the two apart from a
 * family that simply has no subscription yet.
 */
export function ChildDetail({ childId }: { childId: string }) {
  const { t } = useTranslation();
  const { pick, date, grade, money } = useLocalized();

  const detail = useQuery({
    queryKey: ['coach-child', childId],
    queryFn: () => api.get<CoachChildDetail>(`/coach/children/${childId}`),
  });

  if (detail.isLoading) return <Loading />;
  if (detail.isError) return <ErrorNote error={detail.error} />;

  const { child, parent, attendance, consents, subscription, canSeeMoney } = detail.data!;
  const signed = new Map(consents.map((c) => [c.type, c]));

  return (
    <div className="stack" style={{ gap: 16 }}>
      {/* --- who this is ------------------------------------------------- */}
      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
        {child.photoUrl ? (
          <img
            src={child.photoUrl}
            alt=""
            style={{ width: 64, height: 64, borderRadius: '50%', objectFit: 'cover' }}
          />
        ) : (
          <span className="avatar" style={{ width: 64, height: 64, fontSize: 22 }}>
            {initials(child.firstName, child.lastName)}
          </span>
        )}

        <div className="stack" style={{ gap: 4 }}>
          <h3 style={{ margin: 0 }}>
            {child.firstName} {child.lastName}
          </h3>
          <div className="row small muted" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span>{grade(child.grade)}</span>
            <span>·</span>
            <span>{child.gender === 'MALE' ? t('children.male') : t('children.female')}</span>
            {child.age !== null ? (
              <>
                <span>·</span>
                <span className="num">{t('players.yearsOld', { count: child.age })}</span>
              </>
            ) : null}
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {child.teams.map((team) => (
              <Badge key={team.enrollmentId} tone={team.status === 'ACTIVE' ? 'green' : 'orange'}>
                {pick(team, 'name')}
              </Badge>
            ))}
          </div>
        </div>
      </div>

      {/* The medical note is the one thing on this screen that can matter
          within seconds, so it is called out rather than listed. */}
      {child.medicalNotes ? (
        <div className="card card-tight" style={{ borderColor: 'var(--danger)', background: 'var(--danger-soft)' }}>
          <span className="stat-label">⚕ {t('children.medicalNotes')}</span>
          <div style={{ marginTop: 4 }}>{child.medicalNotes}</div>
        </div>
      ) : null}

      {/* --- the family -------------------------------------------------- */}
      <div className="card card-tight">
        <span className="card-title">{t('admin.people.parent')}</span>
        <hr className="sep" />

        <div className="stack" style={{ gap: 8 }}>
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
            <strong>{parent.fullName}</strong>
          </div>

          {/* Tap to call, or open WhatsApp — this is how the club actually
              reaches a parent, so it should not need copying out by hand. */}
          {[parent.phone, parent.secondaryPhone].filter((p): p is string => Boolean(p)).map((phone, idx) => (
            <div key={phone} className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
              <span className="small muted">
                {idx === 0 ? t('common.phone') : t('admin.people.secondaryPhone')}
              </span>
              <span className="row" style={{ gap: 8 }}>
                <a className="num" dir="ltr" href={`tel:${dialable(phone)}`}>
                  {toLocalPhone(phone)}
                </a>
                <a
                  className="btn btn-ghost btn-sm"
                  href={`https://wa.me/${dialable(phone).replace('+', '')}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  WhatsApp
                </a>
              </span>
            </div>
          ))}

          {parent.email ? (
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
              <span className="small muted">{t('common.email')}</span>
              <a href={`mailto:${parent.email}`} dir="ltr">
                {parent.email}
              </a>
            </div>
          ) : null}
        </div>

        {/* Siblings, because a call about one child is often a call about
            both. */}
        {parent.siblings.length > 0 ? (
          <>
            <hr className="sep" />
            <span className="stat-label">{t('coach.siblingsInClub')}</span>
            <div className="stack" style={{ gap: 4, marginTop: 4 }}>
              {parent.siblings.map((sibling) => (
                <div key={sibling.id} className="row-between small" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <span>
                    {sibling.firstName} {sibling.lastName} · {grade(sibling.grade)}
                  </span>
                  <span className="row" style={{ gap: 4 }}>
                    {sibling.teams.map((team) => (
                      <span key={team.id} className="row small muted" style={{ gap: 4 }}>
                        <span className="dot" style={{ background: team.color }} />
                        {pick(team, 'name')}
                      </span>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : null}
      </div>

      {/* --- attendance -------------------------------------------------- */}
      <div className="card card-tight">
        <span className="card-title">{t('admin.attendance.title')}</span>
        <hr className="sep" />

        {attendance.total === 0 ? (
          <span className="small muted">{t('admin.attendance.noHistory')}</span>
        ) : (
          <>
            <div className="grid grid-3" style={{ gap: 8 }}>
              <Stat label={t('admin.attendance.present')} value={attendance.present} tone="green" />
              <Stat
                label={t('admin.attendance.absent')}
                value={attendance.absent}
                tone={attendance.absent > 0 ? 'danger' : undefined}
              />
              <Stat label={t('admin.attendance.rate')} value={`${attendance.rate}%`} />
            </div>

            <div className="stack" style={{ gap: 4, marginTop: 10 }}>
              {attendance.recent.map((mark) => (
                <div key={mark.id} className="row-between small" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <span className="row" style={{ gap: 6 }}>
                    <span className="dot" style={{ background: mark.practiceSlot.group.color }} />
                    <span className="num">{date(mark.date)}</span>
                    {mark.note ? <span className="muted">· {mark.note}</span> : null}
                  </span>
                  <Badge tone={mark.present ? 'green' : 'danger'}>
                    {mark.present ? `✓ ${t('admin.attendance.present')}` : `✕ ${t('admin.attendance.absent')}`}
                  </Badge>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* --- forms ------------------------------------------------------- */}
      <div className="card card-tight">
        <span className="card-title">{t('forms.title')}</span>
        <hr className="sep" />
        <div className="stack" style={{ gap: 6 }}>
          {CONSENT_TYPES.map((type) => {
            const consent = signed.get(type);
            return (
              <div key={type} className="row-between small" style={{ flexWrap: 'wrap', gap: 6 }}>
                <span>{t(`forms.types.${type}`)}</span>
                {consent ? (
                  <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <span className="muted num">{date(consent.acceptedAt)}</span>
                    <Badge tone="green">✓ {t('forms.signedBy', { name: consent.signedName })}</Badge>
                    {/* What staff must know before posting a photo or clip. */}
                    {consent.mediaConsent === null ? null : (
                      <Badge tone={consent.mediaConsent ? 'green' : 'danger'}>
                        📷 {consent.mediaConsent ? t('forms.reg.mediaAllowed') : t('forms.reg.mediaRefused')}
                      </Badge>
                    )}
                  </span>
                ) : (
                  <Badge tone="danger">{t('forms.notSigned')}</Badge>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* --- money, admin only ------------------------------------------- */}
      {canSeeMoney ? (
        <div className="card card-tight">
          <span className="card-title">{t('admin.finance.subscriptions')}</span>
          <hr className="sep" />

          {!subscription ? (
            <span className="small muted">{t('admin.finance.noSubscriptionShort')}</span>
          ) : (
            <>
              <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <Badge tone={subscription.status === 'ACTIVE' || subscription.status === 'COMPLETED' ? 'green' : 'orange'}>
                  {t(`payments.subscriptionStatus.${subscription.status}`)}
                </Badge>
                <span className="num strong">{money(subscription.totalAmount, subscription.currency)}</span>
              </div>

              <div className="stack" style={{ gap: 4, marginTop: 8 }}>
                {subscription.installments.map((installment) => (
                  <div key={installment.id} className="row-between small" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <span className="num muted">
                      {installment.sequence}. {date(installment.dueDate)}
                    </span>
                    <span className="row" style={{ gap: 6 }}>
                      <span className="num">{money(installment.amount, subscription.currency)}</span>
                      <Badge tone={installment.status === 'PAID' ? 'green' : installment.status === 'OVERDUE' ? 'danger' : 'neutral'}>
                        {t(`payments.installmentStatus.${installment.status}`)}
                      </Badge>
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      ) : null}

      {/* --- the register, and the way on to the player card ------------- */}
      <div className="row-between small muted" style={{ flexWrap: 'wrap', gap: 8 }}>
        <span>
          {t('coach.registeredOn')} <span className="num">{date(child.registeredAt)}</span>
          {child.nationalId ? (
            <>
              {' · '}
              {t('children.nationalId')} <span className="num" dir="ltr">{child.nationalId}</span>
            </>
          ) : null}
        </span>
        <Link className="btn btn-ghost btn-sm" to={`/players/${child.id}`}>
          {t('players.cardTitle')}
        </Link>
      </div>
    </div>
  );
}
