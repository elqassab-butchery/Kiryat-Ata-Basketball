import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Approval, Gender, Grade, Paged, User } from '../../api/types';
import { useLocalized } from '../../hooks/useLocalized';
import { useToast } from '../../context/ToastContext';
import { Badge, ConfirmDialog, Empty, ErrorNote, Field, Loading, Modal, toLocalPhone } from '../../components/ui';
import { MarketingBadges } from '../../components/MarketingConsent';

/**
 * Families waiting to be let into the club.
 *
 * Oldest first, which is the opposite of every other list here and
 * deliberate: the family that has been waiting longest is the one to answer
 * next. Approving creates their children and enrols them, pending, in the
 * team they asked for; declining keeps the record and tells them why.
 */

interface RequestChild {
  id: string;
  firstName: string;
  lastName: string;
  birthDate: string | null;
  gender: Gender;
  grade: Grade;
  playerPhone: string | null;
  preferredGroup: { id: string; nameAr: string; nameHe: string; color: string } | null;
  /// Children already on file under the same name, in another family — the
  /// sign-up is most likely that family's other parent.
  matches?: {
    id: string;
    firstName: string;
    lastName: string;
    grade: Grade;
    parent: { id: string; fullName: string; phone: string; secondaryPhone: string | null };
    enrollments: { group: { id: string; nameAr: string; nameHe: string; color: string } }[];
  }[];
}

type Linking = { request: RegistrationRequest; family: NonNullable<RequestChild['matches']>[number]['parent'] };

interface RegistrationRequest {
  id: string;
  status: Approval;
  note: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  user: { id: string; fullName: string; phone: string; email: string | null; createdAt: string; marketingWhatsapp?: boolean; marketingEmail?: boolean };
  reviewedBy: { id: string; fullName: string } | null;
  children: RequestChild[];
}

const TONE: Record<Approval, 'warning' | 'green' | 'danger'> = {
  PENDING: 'warning',
  APPROVED: 'green',
  DECLINED: 'danger',
};

export function AdminRegistrations() {
  const { t } = useTranslation();
  const { pick, date, grade } = useLocalized();
  const queryClient = useQueryClient();
  const toast = useToast();

  const [status, setStatus] = useState<Approval | 'ALL'>('PENDING');
  const [declining, setDeclining] = useState<RegistrationRequest | null>(null);
  const [approving, setApproving] = useState<RegistrationRequest | null>(null);
  const [linking, setLinking] = useState<Linking | null>(null);
  /// The sign-up being matched to a family by hand, when the names do not line
  /// up (one typed in Latin letters, say).
  const [searchingFor, setSearchingFor] = useState<RegistrationRequest | null>(null);
  const [familySearch, setFamilySearch] = useState('');

  const families = useQuery({
    queryKey: ['admin-parent-search', 'registration-link', familySearch],
    queryFn: () => api.get<Paged<User>>('/admin/parents', { search: familySearch, role: 'PARENT', pageSize: 8 }),
    enabled: Boolean(searchingFor) && familySearch.trim().length >= 2,
  });
  const [reason, setReason] = useState('');
  const [error, setError] = useState<unknown>(null);

  const requests = useQuery({
    queryKey: ['admin-registrations', status],
    queryFn: () =>
      api.get<{ requests: RegistrationRequest[]; pending: number }>('/admin/registrations', {
        status: status === 'ALL' ? undefined : status,
      }),
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-registrations'] });
    // Approving creates children, so the family directory is now out of date.
    void queryClient.invalidateQueries({ queryKey: ['admin-people'] });
  };

  const approve = useMutation({
    // Spoken from the answer, not assumed: approving usually places every
    // child on their team, and when it cannot the admin has to hear so.
    meta: { silent: true },
    mutationFn: (id: string) =>
      api.post<{ childrenCreated: number; skippedLogins: string[]; notPlaced: string[] }>(
        `/admin/registrations/${id}/approve`,
        {}
      ),
    onSuccess: (data) => {
      setApproving(null);
      refresh();

      if (data.notPlaced.length > 0) {
        toast.warning(t('admin.registrations.notPlaced', { names: data.notPlaced.join(', ') }));
      } else if (data.skippedLogins.length > 0) {
        toast.warning(t('admin.registrations.loginTaken', { names: data.skippedLogins.join(', ') }));
      } else {
        toast.success(t('admin.registrations.approved'));
      }
    },
    onError: (err) => {
      setApproving(null);
      setError(err);
    },
  });

  /*
   * The sign-up is the other parent of a family the club already has: their
   * number joins that family as its second login rather than the child being
   * created a second time beside the one with the team and the attendance.
   */
  const link = useMutation({
    meta: { silent: true },
    mutationFn: (input: Linking) =>
      api.post<{ familyName: string; childrenAdded: number; notPlaced: string[] }>(
        `/admin/registrations/${input.request.id}/link`,
        { familyId: input.family.id }
      ),
    onSuccess: (data) => {
      setLinking(null);
      refresh();
      void queryClient.invalidateQueries({ queryKey: ['admin-parents'] });
      if (data.notPlaced.length > 0) {
        toast.warning(t('admin.registrations.notPlaced', { names: data.notPlaced.join(', ') }));
      } else {
        toast.success(t('admin.registrations.linked', { family: data.familyName }));
      }
    },
    onError: (err) => {
      setLinking(null);
      setError(err);
    },
  });

  const decline = useMutation({
    meta: { successMessage: t('admin.registrations.declined') },
    mutationFn: (input: { id: string; reason: string }) =>
      api.post(`/admin/registrations/${input.id}/decline`, { reason: input.reason || undefined }),
    onSuccess: () => {
      setDeclining(null);
      setReason('');
      refresh();
    },
    onError: (err) => {
      setDeclining(null);
      setError(err);
    },
  });

  if (requests.isLoading) return <Loading />;

  const rows = requests.data?.requests ?? [];

  return (
    <div className="stack">
      {error ? <ErrorNote error={error} /> : null}

      <div className="row-between">
        <div>
          <h2>{t('admin.registrations.title')}</h2>
          <p className="muted small" style={{ margin: 0 }}>
            {t('admin.registrations.subtitle')}
          </p>
        </div>
      </div>

      <div className="child-switch" role="tablist">
        {(['PENDING', 'APPROVED', 'DECLINED', 'ALL'] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={status === key}
            className={`child-chip${status === key ? ' active' : ''}`}
            onClick={() => setStatus(key)}
          >
            {t(`admin.registrations.filter.${key}`)}
          </button>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="card">
          <Empty icon="📝" title={t('admin.registrations.none')} />
        </div>
      ) : null}

      {rows.map((request) => (
        <article className="card stack" key={request.id} style={{ gap: 10 }}>
          <div className="row-between">
            <div style={{ minWidth: 0 }}>
              <strong>{request.user.fullName}</strong>
              <p className="muted small" style={{ margin: 0, direction: 'ltr', textAlign: 'start' }}>
                {toLocalPhone(request.user.phone)}
                {request.user.email ? ` · ${request.user.email}` : ''}
              </p>
              <MarketingBadges whatsapp={request.user.marketingWhatsapp} email={request.user.marketingEmail} />
            </div>
            <div style={{ textAlign: 'end' }}>
              <Badge tone={TONE[request.status]}>{t(`admin.registrations.filter.${request.status}`)}</Badge>
              <p className="muted small" style={{ margin: 0 }}>
                {date(request.createdAt)}
              </p>
            </div>
          </div>

          <div className="stack" style={{ gap: 6 }}>
            {request.children.map((child) => (
              <div key={child.id} className="row-between" style={{ gap: 8 }}>
                <span>
                  {child.firstName} {child.lastName}
                  <span className="muted small">
                    {' · '}
                    {grade(child.grade)}
                    {' · '}
                    {t(child.gender === 'MALE' ? 'children.male' : 'children.female')}
                    {child.birthDate ? ` · ${date(child.birthDate)}` : ''}
                  </span>
                  {/* The number the family asked for their child to sign in
                      with. It becomes a login on approval, so it is shown
                      here where it can still be questioned. */}
                  {child.playerPhone ? (
                    <span className="small muted num" dir="ltr">
                      {' · '}
                      {toLocalPhone(child.playerPhone)}
                    </span>
                  ) : null}
                </span>
                {child.preferredGroup ? (
                  <span className="row" style={{ gap: 6 }}>
                    <span className="dot" style={{ background: child.preferredGroup.color }} />
                    <span className="small">{pick(child.preferredGroup, 'name')}</span>
                  </span>
                ) : (
                  <span className="muted small">{t('auth.noPreference')}</span>
                )}
              </div>
            ))}

            {/* Same name already on the roster: offer to add this number to
                that family instead of approving a second copy of the child. */}
            {request.status === 'PENDING'
              ? request.children.flatMap((child) =>
                  (child.matches ?? []).map((match) => (
                    <div key={`${child.id}-${match.id}`} className="alert alert-warning" style={{ margin: 0 }}>
                      <span>⚠️</span>
                      <div className="stack" style={{ gap: 6 }}>
                        <span className="small">
                          {t('admin.registrations.alreadyOnFile', {
                            name: `${match.firstName} ${match.lastName}`,
                            grade: grade(match.grade),
                            team:
                              match.enrollments.map((e) => pick(e.group, 'name')).join(', ') ||
                              t('admin.registrations.noTeam'),
                            family: `${match.parent.fullName} (${toLocalPhone(match.parent.phone)})`,
                          })}
                        </span>
                        {match.parent.secondaryPhone && match.parent.secondaryPhone !== request.user.phone ? (
                          <span className="small muted">
                            {t('admin.registrations.familyHasSecond', { phone: toLocalPhone(match.parent.secondaryPhone) })}
                          </span>
                        ) : (
                          <div>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={link.isPending}
                              onClick={() => setLinking({ request, family: match.parent })}
                            >
                              {t('admin.registrations.linkToFamily', { phone: toLocalPhone(request.user.phone) })}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )
              : null}
          </div>

          {request.note ? (
            <p className="muted small" style={{ margin: 0 }}>
              “{request.note}”
            </p>
          ) : null}

          {request.status === 'PENDING' ? (
            <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setFamilySearch('');
                  setSearchingFor(request);
                }}
              >
                {t('admin.registrations.linkOther')}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setDeclining(request)}
                disabled={decline.isPending}
              >
                {t('admin.registrations.decline')}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setApproving(request)}
                disabled={approve.isPending}
              >
                {t('admin.registrations.approve')}
              </button>
            </div>
          ) : (
            <p className="muted small" style={{ margin: 0 }}>
              {t('admin.registrations.reviewed', {
                name: request.reviewedBy?.fullName ?? '—',
                when: request.reviewedAt ? date(request.reviewedAt) : '—',
              })}
              {request.reviewNote ? ` — ${request.reviewNote}` : ''}
            </p>
          )}
        </article>
      ))}

      {approving ? (
        <ConfirmDialog
          title={t('admin.registrations.approveTitle')}
          message={t('admin.registrations.approveBody', {
            name: approving.user.fullName,
            count: approving.children.length,
          })}
          confirmLabel={t('admin.registrations.approve')}
          cancelLabel={t('common.cancel')}
          onConfirm={() => approve.mutate(approving.id)}
          onCancel={() => setApproving(null)}
          busy={approve.isPending}
        />
      ) : null}

      {searchingFor ? (
        <Modal
          title={t('admin.registrations.linkSearchTitle', { phone: toLocalPhone(searchingFor.user.phone) })}
          onClose={() => setSearchingFor(null)}
        >
          <Field label={t('common.search')} hint={t('admin.registrations.linkSearchHint')}>
            <input
              className="input"
              autoFocus
              value={familySearch}
              onChange={(e) => setFamilySearch(e.target.value)}
            />
          </Field>
          <div className="stack" style={{ gap: 8 }}>
            {(families.data?.items ?? []).map((family) => (
              <div key={family.id} className="row-between" style={{ gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <div className="strong small">{family.fullName}</div>
                  <div className="muted small num" dir="ltr" style={{ textAlign: 'start' }}>
                    {toLocalPhone(family.phone)}
                    {family.secondaryPhone ? ` · ${toLocalPhone(family.secondaryPhone)}` : ''}
                  </div>
                  <div className="muted small">
                    {(family.children ?? []).map((c) => `${c.firstName} ${c.lastName}`).join(', ')}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  // A family has room for two numbers.
                  disabled={Boolean(family.secondaryPhone && family.secondaryPhone !== searchingFor.user.phone)}
                  title={
                    family.secondaryPhone
                      ? t('admin.registrations.familyHasSecond', { phone: toLocalPhone(family.secondaryPhone) })
                      : undefined
                  }
                  onClick={() => {
                    setLinking({
                      request: searchingFor,
                      family: { id: family.id, fullName: family.fullName, phone: family.phone, secondaryPhone: family.secondaryPhone ?? null },
                    });
                    setSearchingFor(null);
                  }}
                >
                  {t('admin.registrations.choose')}
                </button>
              </div>
            ))}
          </div>
        </Modal>
      ) : null}

      {linking ? (
        <ConfirmDialog
          title={t('admin.registrations.linkTitle')}
          message={t('admin.registrations.linkBody', {
            phone: toLocalPhone(linking.request.user.phone),
            family: linking.family.fullName,
          })}
          confirmLabel={t('admin.registrations.linkConfirm')}
          cancelLabel={t('common.cancel')}
          onConfirm={() => link.mutate(linking)}
          onCancel={() => setLinking(null)}
          busy={link.isPending}
        />
      ) : null}

      {declining ? (
        <ConfirmDialog
          title={t('admin.registrations.declineTitle')}
          message={
            <div className="stack" style={{ gap: 10 }}>
              <p className="muted" style={{ margin: 0 }}>
                {t('admin.registrations.declineBody', { name: declining.user.fullName })}
              </p>
              {/* The reason travels to the family in the message, so it is
                  worth asking for: a family told only "no" rings the club
                  to ask why, and whoever answers has not seen the request. */}
              <Field label={t('admin.registrations.reasonLabel')} hint={t('admin.registrations.reasonHint')}>
                <textarea className="input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
            </div>
          }
          confirmLabel={t('admin.registrations.decline')}
          cancelLabel={t('common.cancel')}
          danger
          onConfirm={() => decline.mutate({ id: declining.id, reason })}
          onCancel={() => {
            setDeclining(null);
            setReason('');
          }}
          busy={decline.isPending}
        />
      ) : null}
    </div>
  );
}
