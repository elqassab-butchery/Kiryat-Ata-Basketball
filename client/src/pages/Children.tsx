import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { invalidatePeople } from '../api/invalidate';
import { GRADES, type Child, type Gender, type Grade } from '../api/types';
import { useLocalized, initials } from '../hooks/useLocalized';
import { Page } from '../components/Layout';
import { Badge, Empty, ErrorNote, Field, Loading, Modal, PencilIcon, PhoneInput, isValidLocalPhone, toLocalPhone } from '../components/ui';

const EMPTY_FORM = {
  firstName: '',
  lastName: '',
  gender: 'MALE' as Gender,
  grade: 'G1' as Grade,
  birthDate: '',
  medicalNotes: '',
};

//push test
/**
 * A parent manages their own family here: add a child, see their group and
 * balance. Placing a child into a group is still done by the club.
 */
/// What a family may correct about their own child.
interface EditForm {
  id: string;
  firstName: string;
  lastName: string;
  birthDate: string;
  gender: Gender;
  grade: Grade;
  /// Local format, as typed. Empty means no login.
  playerPhone: string;
  originalPlayerPhone: string;
}

export function ChildrenPage() {
  const { t } = useTranslation();
  const { pick, money, grade, slotLabel } = useLocalized();
  const queryClient = useQueryClient();

  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState<unknown>(null);
  /// The child open for correction. Null when nothing is being edited.
  const [editing, setEditing] = useState<EditForm | null>(null);

  const children = useQuery({
    queryKey: ['children'],
    queryFn: () => api.get<Child[]>('/children'),
  });

  /*
   * A family correcting its own child.
   *
   * Until now they could add a child and never touch them again, so a name
   * typed wrong on the way in stayed wrong until somebody asked the club to
   * fix it. The team is not here: that is the club's decision and it carries
   * a subscription.
   */
  const saveChild = useMutation({
    meta: { successMessage: t('common.saved') },
    mutationFn: (edit: EditForm) =>
      api.patch(`/children/${edit.id}`, {
        firstName: edit.firstName.trim(),
        lastName: edit.lastName.trim(),
        birthDate: edit.birthDate || null,
        gender: edit.gender,
        grade: edit.grade,
        // Only when touched: sending an empty string by accident would take
        // away a login that works.
        ...(edit.playerPhone !== edit.originalPlayerPhone ? { playerPhone: edit.playerPhone || null } : {}),
      }),
    onSuccess: () => {
      setEditing(null);
      invalidatePeople(queryClient);
    },
    onError: (err) => setFormError(err),
  });

  const addChild = useMutation({
    mutationFn: () =>
      api.post<Child>('/children', {
        firstName: form.firstName,
        lastName: form.lastName,
        gender: form.gender,
        grade: form.grade,
        birthDate: form.birthDate || null,
        medicalNotes: form.medicalNotes || null,
      }),
    onSuccess: () => {
      invalidatePeople(queryClient);
      setAddOpen(false);
      setForm(EMPTY_FORM);
    },
    onError: (err) => setFormError(err),
  });

  const addChildButton = (
    <button type="button" className="btn btn-primary btn-sm" onClick={() => setAddOpen(true)}>
      {t('children.addTitle')}
    </button>
  );

  if (children.isLoading) return <Loading />;
  if (children.isError) {
    return (
      <Page title={t('children.title')}>
        <ErrorNote error={children.error} />
      </Page>
    );
  }

  const items = children.data ?? [];

  return (
    <Page title={t('children.title')} subtitle={t('children.subtitle')} actions={addChildButton}>
      {items.length === 0 ? (
        <div className="card">
          <Empty icon="&#128102;" title={t('children.empty')} action={addChildButton} />
        </div>
      ) : (
        <div className="grid grid-2">
          {items.map((child) => {
            const enrollments = (child.enrollments ?? []).filter((e) => e.status !== 'CANCELLED');

            return (
              <article key={child.id} className="card">
                <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
                  <span className="avatar lg">{initials(child.firstName, child.lastName)}</span>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <h3>
                      {child.firstName} {child.lastName}
                    </h3>
                    <div className="row" style={{ gap: 6, marginTop: 4 }}>
                      <Badge>{grade(child.grade)}</Badge>
                      <Badge tone={child.gender === 'MALE' ? 'orange' : 'green'}>
                        {child.gender === 'MALE' ? t('children.male') : t('children.female')}
                      </Badge>
                    </div>

                    {/* The player card is no longer a top-level destination for
                        a parent — the club's full roster is not their business.
                        Their own child's card is, so it is reachable from the
                        child rather than from a list of everyone. */}
                    {child.playerAccount?.phone ? (
                      <div className="muted small num" dir="ltr" style={{ marginTop: 6 }}>
                        {toLocalPhone(child.playerAccount.phone)}
                      </div>
                    ) : null}

                    <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                      {/* The player card is no longer a top-level destination
                          for a parent — the club's full roster is not their
                          business. Their own child's card is, so it is
                          reachable from the child rather than from a list of
                          everyone. */}
                      <Link to={`/players/${child.id}`} className="btn btn-ghost btn-sm">
                        {t('players.cardTitle')}
                      </Link>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() =>
                          setEditing({
                            id: child.id,
                            firstName: child.firstName,
                            lastName: child.lastName,
                            birthDate: child.birthDate ? child.birthDate.slice(0, 10) : '',
                            gender: child.gender,
                            grade: child.grade,
                            playerPhone: toLocalPhone(child.playerAccount?.phone ?? ''),
                            originalPlayerPhone: toLocalPhone(child.playerAccount?.phone ?? ''),
                          })
                        }
                      >
                        <PencilIcon /> {t('common.edit')}
                      </button>
                    </div>
                  </div>
                </div>

                <hr className="sep" />

                {enrollments.length === 0 ? (
                  <span className="muted small">{t('children.noEnrollment')}</span>
                ) : (
                  <div className="stack" style={{ gap: 14 }}>
                    {enrollments.map((enrollment) => {
                      const subscription = enrollment.subscription;
                      const paid = subscription?.installments?.reduce((sum, i) => sum + i.paidAmount, 0) ?? 0;

                      return (
                        <div key={enrollment.id}>
                          <div className="row" style={{ gap: 7 }}>
                            <span className="dot" style={{ background: enrollment.group?.color ?? 'var(--brand)' }} />
                            <strong>{pick(enrollment.group, 'name')}</strong>
                            <Badge tone={enrollment.status === 'ACTIVE' ? 'green' : 'orange'}>
                              {t(`admin.people.statuses.${enrollment.status}`)}
                            </Badge>
                          </div>

                          <div className="stack" style={{ gap: 2, marginTop: 6 }}>
                            {enrollment.group?.practices?.map((slot) => (
                              <div key={slot.id} className="small muted num">
                                {slotLabel(slot)}
                              </div>
                            ))}
                            {enrollment.group?.practices?.[0] ? (
                              <div className="small muted">{pick(enrollment.group.practices[0], 'location')}</div>
                            ) : null}
                          </div>

                          {subscription ? (
                            <div className="small muted" style={{ marginTop: 6 }}>
                              {t('payments.paid')}: {money(paid)}{' '}
                              {t('payments.ofTotal', { total: money(subscription.totalAmount) })}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}

                {child.medicalNotes ? (
                  <>
                    <hr className="sep" />
                    <div className="small">
                      <span className="muted">{t('children.medicalNotes')}: </span>
                      {child.medicalNotes}
                    </div>
                  </>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      {addOpen ? (
        <Modal
          title={t('children.addTitle')}
          onClose={() => {
            setAddOpen(false);
            setFormError(null);
          }}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setAddOpen(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={addChild.isPending || form.firstName.trim().length < 2 || form.lastName.trim().length < 2}
                onClick={() => addChild.mutate()}
              >
                {addChild.isPending ? t('common.saving') : t('common.save')}
              </button>
            </>
          }
        >
          {formError ? <ErrorNote error={formError} /> : null}

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('children.firstName')}>
              <input
                className="input"
                value={form.firstName}
                onChange={(e) => setForm({ ...form, firstName: e.target.value })}
              />
            </Field>
            <Field label={t('children.lastName')}>
              <input
                className="input"
                value={form.lastName}
                onChange={(e) => setForm({ ...form, lastName: e.target.value })}
              />
            </Field>
          </div>

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('children.grade')}>
              <select
                className="select"
                value={form.grade}
                onChange={(e) => setForm({ ...form, grade: e.target.value as Grade })}
              >
                {GRADES.map((g) => (
                  <option key={g} value={g}>
                    {grade(g)}
                  </option>
                ))}
              </select>
            </Field>

            <Field label={t('children.gender')}>
              <select
                className="select"
                value={form.gender}
                onChange={(e) => setForm({ ...form, gender: e.target.value as Gender })}
              >
                <option value="MALE">{t('children.male')}</option>
                <option value="FEMALE">{t('children.female')}</option>
              </select>
            </Field>
          </div>

          <Field label={t('children.birthDate')} hint={t('common.optional')}>
            <input
              className="input"
              type="date"
              value={form.birthDate}
              onChange={(e) => setForm({ ...form, birthDate: e.target.value })}
            />
          </Field>

          <Field label={t('children.medicalNotes')} hint={t('children.medicalHint')}>
            <textarea
              className="textarea"
              rows={2}
              value={form.medicalNotes}
              onChange={(e) => setForm({ ...form, medicalNotes: e.target.value })}
            />
          </Field>
        </Modal>
      ) : null}

      {editing ? (
        <Modal
          title={t('children.editTitle')}
          onClose={() => setEditing(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  saveChild.isPending ||
                  editing.firstName.trim().length < 2 ||
                  editing.lastName.trim().length < 2 ||
                  (editing.playerPhone !== '' && !isValidLocalPhone(editing.playerPhone))
                }
                onClick={() => saveChild.mutate(editing)}
              >
                {saveChild.isPending ? t('common.saving') : t('common.save')}
              </button>
            </>
          }
        >
          {formError ? <ErrorNote error={formError} /> : null}

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('children.firstName')}>
              <input
                className="input"
                value={editing.firstName}
                onChange={(e) => setEditing({ ...editing, firstName: e.target.value })}
              />
            </Field>
            <Field label={t('children.lastName')}>
              <input
                className="input"
                value={editing.lastName}
                onChange={(e) => setEditing({ ...editing, lastName: e.target.value })}
              />
            </Field>
            <Field label={t('children.birthDate')}>
              <input
                className="input"
                type="date"
                value={editing.birthDate}
                onChange={(e) => setEditing({ ...editing, birthDate: e.target.value })}
              />
            </Field>
            <Field label={t('children.gender')}>
              <select
                className="select"
                value={editing.gender}
                onChange={(e) => setEditing({ ...editing, gender: e.target.value as Gender })}
              >
                <option value="MALE">{t('children.male')}</option>
                <option value="FEMALE">{t('children.female')}</option>
              </select>
            </Field>
            <Field label={t('children.grade')}>
              <select
                className="select"
                value={editing.grade}
                onChange={(e) => setEditing({ ...editing, grade: e.target.value as Grade })}
              >
                {GRADES.map((g) => (
                  <option key={g} value={g}>
                    {grade(g)}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          {/* Its own row, below the rest: this one is not a detail about the
              child, it decides who can sign in as them. */}
          <Field label={t('children.playerPhone')} hint={t('children.playerPhoneHint')}>
            <PhoneInput
              value={editing.playerPhone}
              onChange={(value) => setEditing({ ...editing, playerPhone: value })}
            />
          </Field>
        </Modal>
      ) : null}
    </Page>
  );
}
