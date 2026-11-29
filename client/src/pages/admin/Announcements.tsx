import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Announcement, Group } from '../../api/types';
import { useLocalized } from '../../hooks/useLocalized';
import { Alert, Badge, Empty, ErrorNote, Field, Loading, Modal } from '../../components/ui';

interface Form {
  titleAr: string;
  titleHe: string;
  bodyAr: string;
  bodyHe: string;
  audience: 'ALL' | 'GROUP';
  groupId: string;
  isPinned: boolean;
  publish: boolean;
  sendWhatsapp: boolean;
}

const EMPTY: Form = {
  titleAr: '',
  titleHe: '',
  bodyAr: '',
  bodyHe: '',
  audience: 'ALL',
  groupId: '',
  isPinned: false,
  publish: true,
  sendWhatsapp: false,
};

export function AdminAnnouncements() {
  const { t } = useTranslation();
  const { pick, date } = useLocalized();
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const groups = useQuery({ queryKey: ['admin-groups'], queryFn: () => api.get<Group[]>('/admin/groups') });

  const announcements = useQuery({
    queryKey: ['admin-announcements'],
    queryFn: () => api.get<Announcement[]>('/admin/announcements'),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-announcements'] });
    void queryClient.invalidateQueries({ queryKey: ['public-announcements'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const create = useMutation({
    mutationFn: async () => {
      const payload = {
        ...form,
        // The app is Hebrew only; the Arabic columns mirror the Hebrew text.
        titleAr: form.titleHe,
        bodyAr: form.bodyHe,
        groupId: form.audience === 'GROUP' ? form.groupId : null,
      };

      // Editing patches in place; notifying parents again is a separate action,
      // so a typo fix never re-notifies every parent.
      if (editingId) {
        await api.patch(`/admin/announcements/${editingId}`, payload);
        return { delivery: { queued: 0 } };
      }

      return api.post<{ announcement: Announcement; delivery: { queued: number } }>('/admin/announcements', payload);
    },
    onSuccess: (data) => {
      invalidate();
      setOpen(false);
      setEditingId(null);
      setForm(EMPTY);
      if (data.delivery.queued > 0) setNotice(t('admin.changes.queued', { count: data.delivery.queued }));
    },
    onError: (err) => setError(err),
  });

  const openEdit = (item: Announcement) => {
    setForm({
      titleAr: item.titleAr,
      titleHe: item.titleHe,
      bodyAr: item.bodyAr,
      bodyHe: item.bodyHe,
      audience: item.audience === 'GROUP' ? 'GROUP' : 'ALL',
      groupId: item.groupId ?? '',
      isPinned: item.isPinned,
      publish: Boolean(item.publishedAt),
      sendWhatsapp: false,
    });
    setEditingId(item.id);
    setError(null);
    setOpen(true);
  };

  const remove = useMutation({
    meta: { successMessage: t('common.deleted') },
    mutationFn: (id: string) => api.delete(`/admin/announcements/${id}`),
    onSuccess: invalidate,
    onError: (err) => setError(err),
  });

  const notify = useMutation({
    // Its own panel reports how many went out, which a generic toast would
    // only talk over.
    meta: { silent: true },
    mutationFn: (id: string) => api.post<{ queued: number }>(`/admin/announcements/${id}/notify`, {}),
    onSuccess: (data) => setNotice(t('admin.changes.queued', { count: data.queued })),
    onError: (err) => setError(err),
  });

  if (announcements.isLoading) return <Loading />;

  return (
    <div className="stack">
      {error ? <ErrorNote error={error} /> : null}
      {notice ? <Alert kind="success">{notice}</Alert> : null}

      <div className="row-between">
        <h2>{t('admin.announcements.title')}</h2>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setForm(EMPTY);
            setEditingId(null);
            setError(null);
            setOpen(true);
          }}
        >
          + {t('admin.announcements.add')}
        </button>
      </div>

      {announcements.data && announcements.data.length > 0 ? (
        <div className="stack">
          {announcements.data.map((item) => (
            <article key={item.id} className="card">
              <div className="row-between">
                <div className="row" style={{ gap: 8 }}>
                  {item.isPinned ? <Badge tone="orange">★</Badge> : null}
                  <h3>{pick(item, 'title')}</h3>
                  <Badge tone={item.publishedAt ? 'green' : 'neutral'}>
                    {item.publishedAt ? t('admin.announcements.published') : t('admin.announcements.draft')}
                  </Badge>
                  <Badge tone="neutral">
                    {item.audience === 'ALL' ? t('admin.announcements.audienceAll') : pick(item.group, 'name')}
                  </Badge>
                </div>

                <div className="row" style={{ gap: 4 }}>
                  <span className="small muted num">{date(item.publishedAt ?? item.createdAt)}</span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEdit(item)}>
                    {t('common.edit')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={notify.isPending}
                    onClick={() => notify.mutate(item.id)}
                  >
                    {t('admin.announcements.sendWhatsapp')}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => {
                      if (window.confirm(t('common.confirmDelete'))) remove.mutate(item.id);
                    }}
                  >
                    ✕
                  </button>
                </div>
              </div>

              <p className="muted" style={{ margin: '8px 0 0', whiteSpace: 'pre-wrap' }}>
                {pick(item, 'body')}
              </p>

              {item.notifiedAt ? (
                <div className="small muted" style={{ marginTop: 6 }}>
                  {t('admin.messages.sentAt')}: {date(item.notifiedAt)}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      ) : (
        <div className="card">
          <Empty icon="📣" title={t('common.noResults')} />
        </div>
      )}

      {open ? (
        <Modal
          title={editingId ? t('common.edit') : t('admin.announcements.add')}
          onClose={() => {
            setOpen(false);
            setEditingId(null);
          }}
          wide
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={create.isPending || !form.titleHe || !form.bodyHe}
                onClick={() => create.mutate()}
              >
                {create.isPending ? t('common.saving') : editingId ? t('common.save') : t('admin.announcements.publish')}
              </button>
            </>
          }
        >
          <Field label={t('admin.announcements.titleHe')}>
            <input className="input" value={form.titleHe} onChange={(e) => setForm({ ...form, titleHe: e.target.value })} />
          </Field>

          <Field label={t('admin.announcements.bodyHe')}>
            <textarea className="textarea" value={form.bodyHe} onChange={(e) => setForm({ ...form, bodyHe: e.target.value })} />
          </Field>

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('admin.announcements.audience')}>
              <select
                className="select"
                value={form.audience}
                onChange={(e) => setForm({ ...form, audience: e.target.value as 'ALL' | 'GROUP' })}
              >
                <option value="ALL">{t('admin.announcements.audienceAll')}</option>
                <option value="GROUP">{t('admin.announcements.audienceGroup')}</option>
              </select>
            </Field>

            {form.audience === 'GROUP' ? (
              <Field label={t('admin.changes.group')}>
                <select className="select" value={form.groupId} onChange={(e) => setForm({ ...form, groupId: e.target.value })}>
                  <option value="">—</option>
                  {groups.data?.map((group) => (
                    <option key={group.id} value={group.id}>
                      {pick(group, 'name')}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
          </div>

          <label className="checkbox-row">
            <input type="checkbox" checked={form.isPinned} onChange={(e) => setForm({ ...form, isPinned: e.target.checked })} />
            {t('admin.announcements.pinned')}
          </label>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={form.sendWhatsapp}
              onChange={(e) => setForm({ ...form, sendWhatsapp: e.target.checked })}
            />
            {t('admin.announcements.sendWhatsapp')}
          </label>
        </Modal>
      ) : null}
    </div>
  );
}
