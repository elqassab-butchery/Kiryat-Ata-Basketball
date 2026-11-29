import { useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Gender, Grade, Group } from '../../api/types';
import { messagingOffline, useAuth } from '../../context/AuthContext';
import { useLocalized, initials } from '../../hooks/useLocalized';
import { TeamFilter } from '../../components/TeamFilter';
import { Alert, Badge, ConfirmDialog, Empty, ErrorNote, Loading, Modal, toLocalPhone } from '../../components/ui';

/**
 * The registration form from the club's side: who has signed it this season,
 * who has not, what each family answered, and a WhatsApp link to the form for
 * anyone still missing it.
 */

type Status = 'all' | 'signed' | 'unsigned';

interface FormRow {
  child: { id: string; firstName: string; lastName: string; grade: Grade; gender: Gender };
  parent: { id: string; fullName: string; phone: string; reachable: boolean };
  groups: { id: string; nameAr: string; nameHe: string; color: string }[];
  form: { acceptedAt: string; signedName: string; mediaConsent: boolean | null } | null;
  lastRemindedAt: string | null;
}

interface FormsList {
  season: { id: string; nameAr: string; nameHe: string };
  counts: Record<Status, number>;
  items: FormRow[];
}

export interface FormDetail {
  season: { nameAr: string; nameHe: string };
  child: { id: string; firstName: string; lastName: string; grade: Grade; gender: Gender };
  form: {
    acceptedAt: string;
    signedName: string;
    answers: Record<string, unknown> | null;
    user: { fullName: string; phone: string };
  } | null;
}

interface RemindResult {
  queued: number;
  families: number;
  recentlySent: number;
  alreadySigned: number;
  unreachable: number;
}

export function AdminForms() {
  const { t } = useTranslation();
  const { pick, date, grade } = useLocalized();
  const { config } = useAuth();
  const queryClient = useQueryClient();

  const [status, setStatus] = useState<Status>('all');
  const [groupFilter, setGroupFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [viewing, setViewing] = useState<string | null>(null);
  /// The children a confirmed send will go to, held while the dialog is open.
  const [confirming, setConfirming] = useState<FormRow[] | null>(null);
  const [result, setResult] = useState<RemindResult | null>(null);
  const [error, setError] = useState<unknown>(null);

  const groups = useQuery({ queryKey: ['admin-groups'], queryFn: () => api.get<Group[]>('/admin/groups') });

  const list = useQuery({
    queryKey: ['admin-forms', status, groupFilter, search],
    queryFn: () =>
      api.get<FormsList>('/admin/forms', {
        status,
        groupId: groupFilter || undefined,
        search: search.trim() || undefined,
      }),
    placeholderData: (previous) => previous,
  });

  const detail = useQuery({
    queryKey: ['admin-form', viewing],
    queryFn: () => api.get<FormDetail>(`/admin/forms/${viewing}`),
    enabled: Boolean(viewing),
  });

  const remind = useMutation({
    // Its own panel reports how many went out, which a generic toast would
    // only talk over.
    meta: { silent: true },
    mutationFn: (rows: FormRow[]) =>
      api.post<RemindResult>('/admin/forms/remind', { childIds: rows.map((r) => r.child.id) }),
    onSuccess: (data) => {
      setResult(data);
      setConfirming(null);
      setSelected(new Set());
      void queryClient.invalidateQueries({ queryKey: ['admin-forms'] });
    },
    onError: (err) => {
      setError(err);
      setConfirming(null);
    },
  });

  const items = list.data?.items ?? [];

  /// Only these can be sent: not signed yet, and a parent with a real number.
  const sendable = (row: FormRow) => !row.form && row.parent.reachable;
  const unsignedInView = useMemo(() => items.filter(sendable), [items]);
  const selectedRows = items.filter((row) => selected.has(row.child.id));
  const families = (rows: FormRow[]) => new Set(rows.map((r) => r.parent.id)).size;

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const allSendableSelected = unsignedInView.length > 0 && unsignedInView.every((r) => selected.has(r.child.id));

  const startSend = (rows: FormRow[]) => {
    setError(null);
    setResult(null);
    setConfirming(rows);
  };

  return (
    <div className="stack">
      {error ? <ErrorNote error={error} /> : null}

      {result ? (
        <Alert kind="success">
          <div>{t('admin.forms.sentResult', { count: result.queued })}</div>
          {result.recentlySent > 0 ? <div className="small">{t('admin.forms.skippedRecent', { count: result.recentlySent })}</div> : null}
          {result.alreadySigned > 0 ? <div className="small">{t('admin.forms.skippedSigned', { count: result.alreadySigned })}</div> : null}
          {result.unreachable > 0 ? <div className="small">{t('admin.forms.skippedUnreachable', { count: result.unreachable })}</div> : null}
        </Alert>
      ) : null}

      {messagingOffline(config) ? <Alert kind="warning">{t('admin.messages.simulatedWarning')}</Alert> : null}

      <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2>{t('admin.forms.title')}</h2>
          <p className="muted small" style={{ margin: 0 }}>
            {t('admin.forms.subtitle', { season: list.data ? pick(list.data.season, 'name') : '' })}
          </p>
        </div>

        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {selectedRows.length > 0 ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => startSend(selectedRows.filter(sendable))}>
              {t('admin.forms.sendSelected', { count: selectedRows.filter(sendable).length })}
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={unsignedInView.length === 0}
            onClick={() => startSend(unsignedInView)}
          >
            {t('admin.forms.sendAllUnsigned', { count: unsignedInView.length })}
          </button>
        </div>
      </div>

      <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
        <input
          className="input"
          style={{ maxWidth: 320 }}
          placeholder={t('admin.forms.search')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <div className="row paid-filter" role="group" style={{ gap: 6 }}>
          {(['all', 'signed', 'unsigned'] as const).map((option) => (
            <button
              key={option}
              type="button"
              className={`child-chip${status === option ? ' active' : ''}`}
              aria-pressed={status === option}
              onClick={() => {
                setStatus(option);
                setSelected(new Set());
              }}
            >
              {t(`admin.forms.status.${option}`)}
              {list.data ? <span className="num"> ({list.data.counts[option]})</span> : null}
            </button>
          ))}
        </div>
      </div>

      <TeamFilter
        teams={groups.data ?? []}
        selectedId={groupFilter || null}
        onSelect={(id) => {
          setGroupFilter(id ?? '');
          setSelected(new Set());
        }}
      />

      {list.isLoading ? (
        <Loading />
      ) : list.isError ? (
        <ErrorNote error={list.error} />
      ) : items.length > 0 ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 32 }}>
                  <input
                    type="checkbox"
                    aria-label={t('admin.forms.selectAll')}
                    title={t('admin.forms.selectAll')}
                    checked={allSendableSelected}
                    disabled={unsignedInView.length === 0}
                    onChange={() =>
                      setSelected(allSendableSelected ? new Set() : new Set(unsignedInView.map((r) => r.child.id)))
                    }
                  />
                </th>
                <th>{t('common.name')}</th>
                <th>{t('admin.people.parent')}</th>
                {groupFilter ? null : <th>{t('admin.changes.group')}</th>}
                <th>{t('admin.forms.formColumn')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr
                  key={row.child.id}
                  // The whole row opens a signed form; an unsigned one has nothing to show.
                  onClick={row.form ? () => setViewing(row.child.id) : undefined}
                  style={row.form ? { cursor: 'pointer' } : undefined}
                >
                  <td onClick={(e) => e.stopPropagation()}>
                    {sendable(row) ? (
                      <input
                        type="checkbox"
                        aria-label={`${row.child.firstName} ${row.child.lastName}`}
                        checked={selected.has(row.child.id)}
                        onChange={() => toggle(row.child.id)}
                      />
                    ) : null}
                  </td>
                  <td>
                    <div className="row" style={{ gap: 8 }}>
                      <span className="avatar">{initials(row.child.firstName, row.child.lastName)}</span>
                      <div>
                        {row.child.firstName} {row.child.lastName}
                        <div className="muted small">{grade(row.child.grade)}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="small">
                      {row.parent.fullName}
                      <div className="muted num" dir="ltr">
                        {row.parent.reachable ? toLocalPhone(row.parent.phone) : t('admin.forms.noPhone')}
                      </div>
                    </div>
                  </td>
                  {groupFilter ? null : (
                    <td>
                      <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                        {row.groups.length === 0 ? (
                          <span className="muted small">{t('children.noEnrollment')}</span>
                        ) : (
                          row.groups.map((group) => (
                            <Badge key={group.id} tone="neutral">
                              {pick(group, 'name')}
                            </Badge>
                          ))
                        )}
                      </div>
                    </td>
                  )}
                  <td>
                    {row.form ? (
                      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                        <Badge tone="green">✓ {date(row.form.acceptedAt)}</Badge>
                        {row.form.mediaConsent === null ? null : (
                          <Badge tone={row.form.mediaConsent ? 'green' : 'danger'}>
                            📷 {row.form.mediaConsent ? t('forms.reg.mediaAllowed') : t('forms.reg.mediaRefused')}
                          </Badge>
                        )}
                      </div>
                    ) : (
                      <div>
                        <Badge tone="danger">{t('forms.notSigned')}</Badge>
                        {row.lastRemindedAt ? (
                          <div className="muted small">{t('admin.forms.remindedOn', { date: date(row.lastRemindedAt) })}</div>
                        ) : null}
                      </div>
                    )}
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    {row.form ? (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setViewing(row.child.id)}>
                        {t('admin.forms.view')}
                      </button>
                    ) : sendable(row) ? (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => startSend([row])}>
                        {t('admin.forms.sendOne')}
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="card">
          <Empty icon="📝" title={t('common.noResults')} />
        </div>
      )}

      {confirming ? (
        <ConfirmDialog
          title={t('admin.forms.confirmTitle')}
          message={t('admin.forms.confirmBody', { families: families(confirming), children: confirming.length })}
          confirmLabel={t('admin.forms.confirmSend')}
          cancelLabel={t('common.cancel')}
          busy={remind.isPending}
          onConfirm={() => remind.mutate(confirming)}
          onCancel={() => setConfirming(null)}
        />
      ) : null}

      {viewing ? <FormAnswers detail={detail.data} loading={detail.isLoading} error={detail.error} onClose={() => setViewing(null)} /> : null}
    </div>
  );
}

/// The signed form, laid out in the order the parent filled it in.
export function FormAnswers({
  detail,
  loading,
  error,
  onClose,
}: {
  detail: FormDetail | undefined;
  loading: boolean;
  error: unknown;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { pick, dateTime, grade } = useLocalized();

  const name = detail ? `${detail.child.firstName} ${detail.child.lastName}` : '';
  const a = (detail?.form?.answers ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof a[key] === 'string' && a[key] ? String(a[key]) : '—');
  const agreed = (key: string) =>
    a[key] === true ? <Badge tone="green">✓ {t('forms.reg.agree')}</Badge> : <Badge tone="danger">✗</Badge>;

  const line = (label: string, value: ReactNode, ltr = false) => (
    <div className="row-between small" style={{ gap: 12, padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
      <span className="muted">{label}</span>
      <span className={ltr ? 'num' : undefined} dir={ltr ? 'ltr' : undefined} style={{ textAlign: 'end' }}>
        {value}
      </span>
    </div>
  );

  return (
    <Modal title={t('admin.forms.answersTitle', { name })} onClose={onClose}>
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorNote error={error} />
      ) : !detail?.form ? (
        <Empty icon="📝" title={t('forms.notSigned')} />
      ) : (
        <div className="stack" style={{ gap: 16 }}>
          <p className="muted small" style={{ margin: 0 }}>
            {t('forms.reg.season', { season: pick(detail.season, 'name') })}
          </p>

          <div>
            <h4>{t('forms.reg.playerDetails')}</h4>
            {line(t('forms.reg.playerName'), name)}
            {line(t('forms.reg.grade'), grade(detail.child.grade))}
            {line(t('forms.reg.gender'), detail.child.gender === 'FEMALE' ? t('children.female') : t('children.male'))}
            {line(t('forms.reg.school'), text('school'))}
          </div>

          <div>
            <h4>{t('forms.reg.parentDetails')}</h4>
            {line(t('forms.reg.parentName'), text('parentName'))}
            {line(t('forms.reg.phone'), text('phone'), true)}
            {line(t('forms.reg.secondaryPhone'), text('secondaryPhone'), true)}
            {line(t('forms.reg.email'), text('email'), true)}
          </div>

          <div>
            <h4>{t('forms.reg.declarations')}</h4>
            {line(t('forms.reg.healthTitle'), agreed('healthDeclared'))}
            {line(
              t('forms.reg.mediaTitle'),
              a.mediaConsent === true ? (
                <Badge tone="green">{t('forms.reg.mediaYes')}</Badge>
              ) : a.mediaConsent === false ? (
                <Badge tone="danger">{t('forms.reg.mediaNo')}</Badge>
              ) : (
                '—'
              )
            )}
            {line(t('forms.reg.insuranceTitle'), agreed('insuranceAcknowledged'))}
            {line(t('forms.reg.refundTitle'), agreed('refundPolicyAcknowledged'))}
          </div>

          <div>
            <h4>{t('forms.reg.parentApproval')}</h4>
            {line(t('forms.reg.idNumber'), text('parentIdNumber'), true)}
            {line(t('forms.reg.signature'), detail.form.signedName)}
            <div style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
              <div className="muted small" style={{ marginBottom: 6 }}>
                {t('forms.reg.electronicSignature')}
              </div>
              {typeof a.signatureImage === 'string' && a.signatureImage.startsWith('data:image/png;base64,') ? (
                <img
                  src={a.signatureImage}
                  alt={t('forms.reg.electronicSignature')}
                  style={{ maxWidth: '100%', height: 120, objectFit: 'contain', background: '#fff', borderRadius: 8, border: '1px solid var(--line)' }}
                />
              ) : (
                <span className="muted small">{t('forms.reg.noSignatureImage')}</span>
              )}
            </div>
            {line(t('forms.reg.date'), dateTime(detail.form.acceptedAt))}
            {line(
              t('admin.forms.submittedFrom'),
              `${detail.form.user.fullName} · ${toLocalPhone(detail.form.user.phone)}`
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
