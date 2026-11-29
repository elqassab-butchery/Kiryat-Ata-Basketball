import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { GRADES, type CatalogResponse, type Gender, type Grade } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';
import { FormLetterhead } from './FormLetterhead';
import { Field, PhoneInput, TrashIcon } from './ui';

/**
 * The sign-up form a family fills in when they join themselves.
 *
 * Children are asked for here rather than later because the club has to
 * decide whether to accept the family, and a bare name is nothing to decide
 * on. The team is a preference, not a booking — the admin places the child,
 * and the form says so rather than implying a seat has been taken.
 */

export interface DraftChild {
  firstName: string;
  lastName: string;
  birthDate: string;
  gender: Gender;
  grade: Grade;
  preferredGroupId: string;
  /// Optional: a number for the child to sign in with themselves.
  playerPhone: string;
}

export function emptyChild(lastName = ''): DraftChild {
  // The surname is carried over from the previous child: siblings almost
  // always share one, and typing it again on a phone is a small cruelty.
  return { firstName: '', lastName, birthDate: '', gender: 'MALE', grade: 'G1', preferredGroupId: '', playerPhone: '' };
}

export function RegistrationFields({
  fullName,
  onFullName,
  children,
  onChildren,
  note,
  onNote,
}: {
  fullName: string;
  onFullName: (value: string) => void;
  children: DraftChild[];
  onChildren: (value: DraftChild[]) => void;
  note: string;
  onNote: (value: string) => void;
}) {
  const { t } = useTranslation();
  const { pick } = useLocalized();

  // The public catalogue — no session yet, which is the whole point of it.
  const catalog = useQuery({
    queryKey: ['catalog'],
    queryFn: () => api.get<CatalogResponse>('/catalog'),
  });

  const groups = catalog.data?.groups ?? [];

  const update = (index: number, patch: Partial<DraftChild>) => {
    onChildren(children.map((child, i) => (i === index ? { ...child, ...patch } : child)));
  };

  return (
    <div className="stack" style={{ gap: 14, marginTop: 12 }}>
      {/* The other form a family fills in themselves: joining the club. */}
      <FormLetterhead compact />

      <Field label={t('auth.nameLabel')}>
        <input
          className="input"
          type="text"
          autoComplete="name"
          placeholder={t('auth.namePlaceholder')}
          value={fullName}
          onChange={(e) => onFullName(e.target.value)}
          required
        />
      </Field>

      {children.map((child, index) => (
        <section className="card" key={index}>
          <div className="row-between" style={{ marginBottom: 10 }}>
            <strong>{t('auth.childNumber', { number: index + 1 })}</strong>
            {children.length > 1 ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onChildren(children.filter((_, i) => i !== index))}
                aria-label={t('common.delete')}
              >
                <TrashIcon />
              </button>
            ) : null}
          </div>

          <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 10 }}>
            <Field label={t('children.firstName')}>
              <input
                className="input"
                value={child.firstName}
                onChange={(e) => update(index, { firstName: e.target.value })}
                required
              />
            </Field>
            <Field label={t('children.lastName')}>
              <input
                className="input"
                value={child.lastName}
                onChange={(e) => update(index, { lastName: e.target.value })}
                required
              />
            </Field>
            <Field label={t('children.birthDate')}>
              <input
                className="input"
                type="date"
                value={child.birthDate}
                onChange={(e) => update(index, { birthDate: e.target.value })}
              />
            </Field>
            <Field label={t('children.gender')}>
              <select
                className="input"
                value={child.gender}
                onChange={(e) => update(index, { gender: e.target.value as Gender })}
              >
                <option value="MALE">{t('children.male')}</option>
                <option value="FEMALE">{t('children.female')}</option>
              </select>
            </Field>
            <Field label={t('children.grade')}>
              <select
                className="input"
                value={child.grade}
                onChange={(e) => update(index, { grade: e.target.value as Grade })}
              >
                {GRADES.map((grade) => (
                  <option key={grade} value={grade}>
                    {t(`grades.${grade}`)}
                  </option>
                ))}
              </select>
            </Field>
            {/* Optional, and explained: most children will not have one, and
                a parent should know what the number is for before typing
                their child's into a form. */}
            <Field label={t('auth.childPhone')} hint={t('auth.childPhoneHint')}>
              <PhoneInput
                value={child.playerPhone}
                onChange={(value) => update(index, { playerPhone: value })}
              />
            </Field>
            <Field label={t('auth.preferredTeam')} hint={t('auth.preferredTeamHint')}>
              <select
                className="input"
                value={child.preferredGroupId}
                onChange={(e) => update(index, { preferredGroupId: e.target.value })}
              >
                <option value="">{t('auth.noPreference')}</option>
                {groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {pick(group, 'name')}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </section>
      ))}

      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => onChildren([...children, emptyChild(children[children.length - 1]?.lastName ?? '')])}
      >
        + {t('auth.addAnotherChild')}
      </button>

      <Field label={t('auth.noteLabel')} hint={t('auth.noteHint')}>
        <textarea className="input" rows={2} value={note} onChange={(e) => onNote(e.target.value)} />
      </Field>
    </div>
  );
}
