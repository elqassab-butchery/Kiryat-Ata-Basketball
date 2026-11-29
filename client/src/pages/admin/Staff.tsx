import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { invalidatePeople } from '../../api/invalidate';
import type { Group, Paged, User } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useLocalized, initials } from '../../hooks/useLocalized';
import {
  Alert,
  Badge,
  ConfirmDialog,
  Empty,
  ErrorNote,
  Field,
  Loading,
  Modal,
  PhoneInput,
  isValidLocalPhone,
  toLocalPhone,
} from '../../components/ui';
import { useToast } from '../../context/ToastContext';

type StaffRole = 'ADMIN' | 'COACH';

interface Form {
  phone: string;
  fullName: string;
  email: string;
  role: StaffRole;
  groupIds: string[];
}

const EMPTY: Form = { phone: '', fullName: '', email: '', role: 'COACH', groupIds: [] };

/**
 * Admins and coaches — deliberately a separate list from parents. Mixing club
 * staff into the families table made columns like "paid" and "children"
 * meaningless for half the rows. A coach is scoped to one or more teams; an
 * admin sees everything, so no team picker applies to them.
 */
export function AdminStaff() {
  const { t } = useTranslation();
  const { pick } = useLocalized();
  const { user: currentUser, isSuperAdmin: viewerIsSuperAdmin } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();

  /// Which pending write the confirmation dialog is guarding.
  const [confirming, setConfirming] = useState<null | { kind: 'save' } | { kind: 'delete' }>(null);

  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  /// Editing your own account: name, phone, email and teams yes — your own role
  /// and deleting yourself no.
  const editingSelf = editingId !== null && editingId === currentUser?.id;
  const [form, setForm] = useState<Form>(EMPTY);
  const [error, setError] = useState<unknown>(null);

  const groups = useQuery({ queryKey: ['admin-groups'], queryFn: () => api.get<Group[]>('/admin/groups') });

  const staff = useQuery({
    queryKey: ['admin-staff'],
    queryFn: () => api.get<Paged<User>>('/admin/parents', { role: 'ADMIN,COACH', pageSize: 100 }),
  });

  const invalidate = () => invalidatePeople(queryClient);

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        // The API only accepts a complete local number, so an untouched or
        // half-typed field is left out of the patch rather than sent empty.
        ...(isValidLocalPhone(form.phone) ? { phone: form.phone } : {}),
        fullName: form.fullName,
        email: form.email.trim(),
        role: form.role,
        groupIds: form.role === 'COACH' ? form.groupIds : [],
      };
      return editingId ? api.patch(`/admin/parents/${editingId}`, payload) : api.post<User>('/admin/parents', payload);
    },
    onSuccess: () => {
      invalidate();
      setConfirming(null);
      setOpen(false);
      setEditingId(null);
      setForm(EMPTY);
    },
    onError: (err) => {
      setConfirming(null);
      setError(err);
      toast.failure(t('common.saveFailed'));
    },
  });

  const openCreate = () => {
    setForm(EMPTY);
    setEditingId(null);
    setError(null);
    setOpen(true);
  };

  const openEdit = (person: User) => {
    setForm({
      phone: toLocalPhone(person.phone),
      fullName: person.fullName,
      email: person.email ?? '',
      role: person.role === 'COACH' ? 'COACH' : 'ADMIN',
      groupIds: person.coachedGroups?.map((g) => g.id) ?? [],
    });
    setEditingId(person.id);
    setError(null);
    setOpen(true);
  };

  /// Deleting the account outright. The endpoint deactivates instead of
  /// deleting when money is already recorded against the person, so history
  /// is never dropped on the floor.
  const remove = useMutation({
    meta: { successMessage: t('common.deleted') },
    mutationFn: (id: string) => api.delete(`/admin/parents/${id}`),
    onSuccess: () => {
      invalidate();
      setConfirming(null);
      setOpen(false);
      setEditingId(null);
    },
    onError: (err) => {
      setConfirming(null);
      setError(err);
      toast.failure(t('common.deleteFailed'));
    },
  });

  const toggleGroup = (id: string) => {
    setForm((f) => ({
      ...f,
      groupIds: f.groupIds.includes(id) ? f.groupIds.filter((g) => g !== id) : [...f.groupIds, id],
    }));
  };

  if (staff.isLoading) return <Loading />;

  const items = staff.data?.items ?? [];

  return (
    <div className="stack">
      {error ? <ErrorNote error={error} /> : null}

      <div className="row-between">
        <div>
          <h2>{t('admin.staff.title')}</h2>
          <p className="muted small" style={{ margin: 0 }}>
            {t('admin.staff.subtitle')}
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openCreate}>
          + {t('admin.staff.add')}
        </button>
      </div>

      {items.length === 0 ? (
        <div className="card">
          <Empty icon="👤" title={t('common.noResults')} />
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('common.name')}</th>
                <th>{t('admin.staff.role')}</th>
                <th>{t('admin.staff.teams')}</th>
                <th>{t('common.phone')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((person) => {
                const isSelf = person.id === currentUser?.id;

                return (
                  <tr key={person.id}>
                    <td>
                      <div className="row" style={{ gap: 8 }}>
                        <span className="avatar">{initials(person.fullName)}</span>
                        {person.fullName}
                        {isSelf ? <Badge tone="orange">{t('admin.staff.you')}</Badge> : null}
                      </div>
                    </td>
                    <td>
                      <Badge tone={person.role === 'ADMIN' ? 'orange' : 'green'}>
                        {t(`admin.staff.roles.${person.role}`)}
                      </Badge>
                    </td>
                    <td>
                      {person.role === 'COACH' ? (
                        person.coachedGroups && person.coachedGroups.length > 0 ? (
                          <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                            {person.coachedGroups.map((g) => (
                              <Badge key={g.id}>{pick(g, 'name')}</Badge>
                            ))}
                          </div>
                        ) : (
                          <span className="muted small">—</span>
                        )
                      ) : (
                        <span className="muted small">{t('admin.staff.allTeams')}</span>
                      )}
                    </td>
                    <td className="num" dir="ltr">
                      {toLocalPhone(person.phone)}
                    </td>
                    <td>
                      {/* A sport admin edits every coach and admin of the sport,
                          themselves included, but never the super admin. */}
                      {person.role === 'ADMIN' && !person.sportId && !viewerIsSuperAdmin ? (
                        <Badge tone="neutral">{t('admin.staff.superAdmin')}</Badge>
                      ) : (
                        <div className="row" style={{ gap: 4 }}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            title={t('common.edit')}
                            aria-label={t('common.edit')}
                            onClick={() => openEdit(person)}
                          >
                            ✎
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {open ? (
        <Modal
          title={editingId ? t('common.edit') : t('admin.staff.add')}
          onClose={() => setOpen(false)}
          footer={
            <>
              {/* Deleting lives in here rather than on the row: it belongs
                  next to the record it destroys, behind two deliberate steps. */}
              {editingId && !editingSelf ? (
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ color: 'var(--danger)', marginInlineEnd: 'auto' }}
                  disabled={remove.isPending}
                  onClick={() => setConfirming({ kind: 'delete' })}
                >
                  {t('common.delete')}
                </button>
              ) : null}
              <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={save.isPending || form.fullName.trim().length < 2 || !isValidLocalPhone(form.phone)}
                onClick={() => setConfirming({ kind: 'save' })}
              >
                {save.isPending ? t('common.saving') : t('common.save')}
              </button>
            </>
          }
        >
          {!editingId ? <Alert kind="info">{t('admin.staff.loginHint')}</Alert> : null}

          <div style={{ marginTop: 14 }}>
            <Field label={t('admin.staff.role')}>
              <select
                className="select"
                disabled={editingSelf}
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as StaffRole })}
              >
                <option value="COACH">{t('admin.staff.roles.COACH')}</option>
                <option value="ADMIN">{t('admin.staff.roles.ADMIN')}</option>
              </select>
            </Field>

            <Field label={t('common.name')}>
              <input className="input" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
            </Field>

            <Field label={t('common.phone')}>
              <PhoneInput value={form.phone} onChange={(phone) => setForm({ ...form, phone })} />
            </Field>

            <Field label={t('common.email')} hint={t('admin.staff.emailHint')}>
              <input
                className="input"
                type="email"
                multiple
                dir="ltr"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </Field>

            {form.role === 'COACH' ? (
              <Field label={t('admin.staff.teams')} hint={t('admin.staff.teamsHint')}>
                <div className="stack" style={{ gap: 6 }}>
                  {groups.data?.map((group) => (
                    <label key={group.id} className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={form.groupIds.includes(group.id)}
                        onChange={() => toggleGroup(group.id)}
                      />
                      <span className="dot" style={{ background: group.color }} />
                      {pick(group, 'name')}
                    </label>
                  ))}
                </div>
              </Field>
            ) : null}
          </div>
        </Modal>
      ) : null}

      {confirming ? (
        <ConfirmDialog
          title={confirming.kind === 'delete' ? t('admin.staff.deleteTitle') : t('common.confirmSave')}
          message={confirming.kind === 'delete' ? t('admin.staff.deleteBody') : t('common.confirmSaveBody')}
          confirmLabel={confirming.kind === 'delete' ? t('common.delete') : t('common.confirm')}
          cancelLabel={t('common.cancel')}
          danger={confirming.kind === 'delete'}
          busy={save.isPending || remove.isPending}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            if (confirming.kind === 'delete') {
              if (editingId) remove.mutate(editingId);
            } else {
              save.mutate();
            }
          }}
        />
      ) : null}
    </div>
  );
}
