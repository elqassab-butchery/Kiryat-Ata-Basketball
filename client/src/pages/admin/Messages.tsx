import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { NotificationLog, Paged } from '../../api/types';
import { messagingOffline, useAuth } from '../../context/AuthContext';
import { useLocalized } from '../../hooks/useLocalized';
import { Alert, Badge, Empty, ErrorNote, Field, Loading, Modal, PhoneInput, isValidLocalPhone } from '../../components/ui';

export function AdminMessages() {
  const { t } = useTranslation();
  const { dateTime } = useLocalized();
  const { config, isOwner } = useAuth();

  const [testOpen, setTestOpen] = useState(false);
  const [testForm, setTestForm] = useState({ phone: '', message: '' });
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');

  const logs = useQuery({
    queryKey: ['admin-notifications', statusFilter],
    queryFn: () =>
      api.get<Paged<NotificationLog>>('/admin/notifications', {
        status: statusFilter || undefined,
        pageSize: 100,
      }),
  });

  const sendTest = useMutation({
    // Its own notice distinguishes a real send from a simulated one, which
    // matters far more than "saved".
    meta: { silent: true },
    mutationFn: () => api.post<{ ok: boolean; simulated: boolean }>('/admin/notifications/test', testForm),
    onSuccess: (data) => {
      setNotice(data.simulated ? t('admin.messages.simulatedWarning') : t('common.success'));
      setTestOpen(false);
      void logs.refetch();
    },
    onError: (err) => setError(err),
  });

  /*
   * Proves email either works or does not.
   *
   * Without it the only way to find out was to wait for a parent to write in
   * and then check whether anything arrived — which is how a month of
   * discarded emails went unnoticed, each one recorded as SENT.
   */
  const testEmail = useMutation({
    meta: { silent: true },
    mutationFn: () =>
      api.post<{ delivered: boolean; configured: boolean; to: string; from: string | null; error?: string }>(
        '/admin/notifications/test-email',
        {}
      ),
    onSuccess: (data) => {
      /*
       * Three outcomes, not two. The first version of this said "not
       * configured" whenever nothing arrived, so a correctly configured
       * server that could not reach Gmail reported the one problem that was
       * not happening — and sent someone back to re-check settings that were
       * already right. The reason the server gives is shown verbatim.
       */
      setNotice(
        data.delivered
          ? t('admin.messages.emailSent', { to: data.to })
          : data.configured
            ? t('admin.messages.emailFailed', { reason: `${data.error ?? ''} (from: ${data.from ?? '—'})` })
            : t('admin.messages.emailNotConfigured')
      );
      void logs.refetch();
    },
    onError: (err) => setError(err),
  });

  /// Today's summary, on demand — so the club can see what arrives at
  /// eleven without waiting until eleven.
  const sendDigest = useMutation({
    meta: { silent: true },
    mutationFn: () => api.post<{ sent: boolean; reason?: string }>('/admin/digest/test', {}),
    onSuccess: (data) => {
      setNotice(data.sent ? t('admin.messages.digestSent') : t('admin.messages.digestFailed', { reason: data.reason ?? '' }));
      void logs.refetch();
    },
    onError: (err) => setError(err),
  });

  /// The same workbook the first of the month mails out, downloaded now.
  const downloadBackup = useMutation({
    meta: { successMessage: t('admin.messages.backupDownloaded') },
    mutationFn: () => api.download('/admin/backup', 'kiryat-ata-backup.xlsx'),
    onError: (err) => setError(err),
  });

  /// And the same workbook, mailed now rather than on the first.
  const mailBackup = useMutation({
    meta: { silent: true },
    mutationFn: () => api.post<{ sent: boolean; reason?: string; to: string[] }>('/admin/backup/send', {}),
    onSuccess: (data) => {
      setNotice(
        data.sent
          ? t('admin.messages.backupMailed', { to: data.to.join(', ') })
          : t('admin.messages.digestFailed', { reason: data.reason ?? '' })
      );
      void logs.refetch();
    },
    onError: (err) => setError(err),
  });

  /*
   * What the provider did after accepting a message.
   *
   * "Sent" in our log has only ever meant "the provider took it". When an
   * inbox stays empty the next question is theirs to answer, so this asks
   * them and prints what they say.
   */
  const delivery = useMutation({
    meta: { silent: true },
    mutationFn: () =>
      api.get<{
        provider: string;
        checked: { at: string; template: string; to: string; events: { event: string; reason?: string }[]; error?: string }[];
      }>('/admin/email/delivery'),
    onSuccess: (data) => {
      const lines = data.checked.map((row) => {
        const what = row.error
          ? row.error
          : row.events.length === 0
            ? t('admin.messages.noEvents')
            : row.events.map((e) => `${e.event}${e.reason ? ` (${e.reason})` : ''}`).join(', ');
        return `${row.template}: ${what}`;
      });
      setNotice(lines.join(' · ') || t('admin.messages.noEvents'));
    },
    onError: (err) => setError(err),
  });

  if (logs.isLoading) return <Loading />;

  return (
    <div className="stack">
      {error ? <ErrorNote error={error} /> : null}
      {notice ? <Alert kind="success">{notice}</Alert> : null}

      {messagingOffline(config) ? <Alert kind="warning">{t('admin.messages.simulatedWarning')}</Alert> : null}

      <div className="row-between">
        <div>
          <h2>{t('admin.messages.title')}</h2>
          <p className="muted small" style={{ margin: 0 }}>
            {t('admin.messages.subtitle')}
          </p>
        </div>

        <div className="row">
          <select
            className="select"
            style={{ width: 'auto' }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">{t('common.all')}</option>
            <option value="SENT">{t('admin.messages.statuses.SENT')}</option>
            <option value="FAILED">{t('admin.messages.statuses.FAILED')}</option>
            <option value="QUEUED">{t('admin.messages.statuses.QUEUED')}</option>
          </select>

          {/*
            Owner only. These are about the installation rather than the
            club — one of them is every family's details in a single file —
            and the club's other admins have no use for them. The server
            refuses all three to anyone else; this only keeps the buttons
            off a screen where pressing them could only disappoint.
          */}
          {isOwner ? (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => downloadBackup.mutate()}
                disabled={downloadBackup.isPending}
              >
                {t('admin.messages.downloadBackup')}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => mailBackup.mutate()}
                disabled={mailBackup.isPending}
              >
                {mailBackup.isPending ? t('common.sending') : t('admin.messages.mailBackup')}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => sendDigest.mutate()}
                disabled={sendDigest.isPending}
              >
                {sendDigest.isPending ? t('common.sending') : t('admin.messages.sendDigest')}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => testEmail.mutate()}
                disabled={testEmail.isPending}
              >
                {testEmail.isPending ? t('common.sending') : t('admin.messages.testEmail')}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => delivery.mutate()}
                disabled={delivery.isPending}
              >
                {t('admin.messages.checkDelivery')}
              </button>
            </>
          ) : null}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setTestOpen(true)}>
            {t('admin.messages.testTitle')}
          </button>
        </div>
      </div>

      {logs.data && logs.data.items.length > 0 ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('admin.messages.sentAt')}</th>
                <th>{t('admin.messages.template')}</th>
                <th>{t('admin.messages.to')}</th>
                <th>{t('admin.messages.body')}</th>
                <th>{t('common.status')}</th>
              </tr>
            </thead>
            <tbody>
              {logs.data.items.map((log) => (
                <tr key={log.id}>
                  <td className="num small">{dateTime(log.sentAt ?? log.createdAt)}</td>
                  <td>
                    <Badge tone="neutral">{t(`admin.messages.templates.${log.template}`, { defaultValue: log.template })}</Badge>
                  </td>
                  <td className="small">
                    <div className="num" dir="ltr">
                      {log.toPhone}
                    </div>
                    {log.user ? <div className="muted">{log.user.fullName}</div> : null}
                  </td>
                  <td
                    className="small muted"
                    style={{ maxWidth: 380, whiteSpace: 'pre-wrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                  >
                    {log.body.length > 160 ? `${log.body.slice(0, 160)}…` : log.body}
                  </td>
                  <td>
                    {/*
                      A simulated message was written to the server log and
                      thrown away. It is recorded as SENT, which is true of
                      the code and false of the world — and is how seventy
                      discarded emails sat here looking delivered.
                    */}
                    {log.providerRef === 'simulated' ? (
                      // In the public demo nothing is meant to leave: say so
                      // plainly rather than flag it as a fault.
                      config?.otpDevMode ? (
                        <Badge tone="green">{t('admin.messages.simulatedDemo')}</Badge>
                      ) : (
                        <Badge tone="warning">{t('admin.messages.simulated')}</Badge>
                      )
                    ) : (
                      <Badge tone={log.status === 'FAILED' ? 'danger' : log.status === 'SENT' ? 'green' : 'neutral'}>
                        {t(`admin.messages.statuses.${log.status}`)}
                      </Badge>
                    )}
                    {log.error ? <div className="small" style={{ color: 'var(--danger)' }}>{log.error}</div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="card">
          <Empty icon="💬" title={t('common.noResults')} />
        </div>
      )}

      {testOpen ? (
        <Modal
          title={t('admin.messages.testTitle')}
          onClose={() => setTestOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setTestOpen(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={sendTest.isPending || !isValidLocalPhone(testForm.phone) || testForm.message.length < 1}
                onClick={() => sendTest.mutate()}
              >
                {sendTest.isPending ? t('common.saving') : t('admin.messages.send')}
              </button>
            </>
          }
        >
          <Field label={t('common.phone')}>
            <PhoneInput value={testForm.phone} onChange={(phone) => setTestForm({ ...testForm, phone })} />
          </Field>

          <Field label={t('admin.messages.testMessage')}>
            <textarea
              className="textarea"
              value={testForm.message}
              onChange={(e) => setTestForm({ ...testForm, message: e.target.value })}
            />
          </Field>
        </Modal>
      ) : null}
    </div>
  );
}
