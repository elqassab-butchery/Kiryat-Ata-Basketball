import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, tokens } from '../../api/client';
import type {
  ConversationSummary,
  ConversationThread,
  Paged,
  ThreadMessage,
  User,
} from '../../api/types';
import { messagingOffline, useAuth } from '../../context/AuthContext';
import { useLocalized } from '../../hooks/useLocalized';
import { Alert, Empty, ErrorNote, Loading, Modal, toLocalPhone } from '../../components/ui';

/**
 * The club's WhatsApp inbox.
 *
 * Everything the club sends a family and everything they write back shares one
 * thread, because both live in the same log keyed on the family's number. The
 * automated messages are shown too, muted: the payment reminder immediately
 * above a parent's reply is usually the reason they wrote.
 *
 * The rule this screen exists to make visible is Meta's. A message can be
 * typed freely only within 24 hours of the parent's last one. Outside that —
 * including every conversation the club starts — it has to travel inside an
 * approved template. Both cases use the same composer; only the banner above it
 * and the endpoint behind it change, because to whoever is typing it is the
 * same act either way.
 */

/// Templates that mean a person wrote this, rather than the system sending it.
const HUMAN_TEMPLATES = ['inbound', 'inbound_optout', 'reply', 'direct'];

/// How often the list and the open thread re-check for new messages. WhatsApp
/// arrives by webhook, so polling is only how the browser finds out.
const LIST_POLL_MS = 30_000;
const THREAD_POLL_MS = 15_000;

const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

/**
 * An attachment a parent sent — a photo, or a voice note.
 *
 * Fetched rather than linked: the endpoint needs the admin's bearer token,
 * which an <img> or <audio> src cannot carry. The blob URL is revoked on
 * unmount so a long session does not accumulate them.
 */
function Attachment({
  messageId,
  mediaType,
  alt,
}: {
  messageId: string;
  mediaType: string | null;
  alt: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;

    void (async () => {
      try {
        const response = await fetch(`${API_BASE}/api/admin/conversations/media/${messageId}`, {
          headers: tokens.access ? { Authorization: `Bearer ${tokens.access}` } : {},
        });
        if (!response.ok) throw new Error(String(response.status));

        const blob = await response.blob();
        if (cancelled) return;

        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [messageId]);

  if (failed) return <div className="muted small">📎 {alt}</div>;
  if (!url) return <div className="muted small">…</div>;

  const kind = mediaType ?? '';

  // WhatsApp records voice notes as Ogg/Opus. Chrome and Firefox play that
  // natively; Safari is unreliable about it, so the download link below is not
  // decoration — on an iPhone it may be the only way to hear the message.
  if (kind.startsWith('audio/')) {
    return (
      <div className="bubble-audio">
        <audio controls preload="metadata" src={url} />
        <a href={url} download={`voice-${messageId}.ogg`} className="muted small">
          ⬇︎ {alt}
        </a>
      </div>
    );
  }

  if (kind.startsWith('video/')) return <video className="bubble-media" controls preload="metadata" src={url} />;
  if (kind.startsWith('image/')) return <img className="bubble-media" src={url} alt={alt} />;

  // A PDF or document — nothing to render inline, so offer it.
  return (
    <a href={url} download={`file-${messageId}`} className="muted small">
      📎 {alt}
    </a>
  );
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

function Bubble({
  message,
  t,
  dateTime,
}: {
  message: ThreadMessage;
  t: Translate;
  dateTime: (v: string) => string;
}) {
  const inbound = message.direction === 'INBOUND';
  const automated = !HUMAN_TEMPLATES.includes(message.template);

  const classes = [
    'bubble',
    inbound ? 'bubble-in' : 'bubble-out',
    automated ? 'bubble-auto' : '',
    message.status === 'FAILED' ? 'bubble-failed' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={classes}>
      {message.hasMedia ? (
        <Attachment
          messageId={message.id}
          mediaType={message.mediaType}
          alt={t('admin.conversations.attachment')}
        />
      ) : null}

      {message.body}

      <div className="bubble-meta">
        <span>{dateTime(message.createdAt)}</span>
        {automated ? (
          // A template added on the server but not yet here shows its own name
          // rather than a raw i18n key.
          <span>· {t(`admin.conversations.templates.${message.template}`, { defaultValue: message.template })}</span>
        ) : null}
        {message.status === 'QUEUED' ? <span>· {t('admin.conversations.queued')}</span> : null}
        {message.status === 'FAILED' ? (
          <span style={{ color: 'var(--danger-ink)' }}>· {t('admin.conversations.failed')}</span>
        ) : null}
      </div>
    </div>
  );
}

/// "3h 20m" — how long is left to answer freely.
function timeLeft(expiresAt: string | null): string | null {
  if (!expiresAt) return null;

  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return null;

  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);

  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

/**
 * Picks the family to open a new conversation with.
 *
 * Any number works — a family who has never written still gets the message,
 * because it goes out as a template. The thread then appears in the list even
 * before they reply.
 */
function NewConversation({ onPick, onClose }: { onPick: (phone: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');

  const parents = useQuery({
    queryKey: ['admin-parent-search', search],
    queryFn: () => api.get<Paged<User>>('/admin/parents', { search, role: 'PARENT', pageSize: 10 }),
  });

  return (
    <Modal title={t('admin.conversations.newMessage')} onClose={onClose}>
      <div className="stack">
        <input
          className="input"
          autoFocus
          value={search}
          placeholder={t('common.search')}
          onChange={(e) => setSearch(e.target.value)}
        />

        {parents.isLoading ? (
          <Loading />
        ) : parents.data && parents.data.items.length > 0 ? (
          <div className="convo-list" style={{ maxHeight: '40vh' }}>
            {parents.data.items.map((parent) => (
              <button
                key={parent.id}
                type="button"
                className="convo-item"
                onClick={() => {
                  onPick(parent.phone);
                  onClose();
                }}
              >
                <div className="convo-item-name">
                  <span>{parent.fullName}</span>
                </div>
                <div className="convo-item-preview">{toLocalPhone(parent.phone)}</div>
              </button>
            ))}
          </div>
        ) : (
          <p className="muted small">{t('common.noResults')}</p>
        )}
      </div>
    </Modal>
  );
}

export function AdminConversations() {
  const { t } = useTranslation();
  const { dateTime } = useLocalized();
  const { config } = useAuth();
  const queryClient = useQueryClient();

  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [picking, setPicking] = useState(false);
  const [windowFilter, setWindowFilter] = useState<'all' | 'alive' | 'dead'>('all');
  const [error, setError] = useState<unknown>(null);

  const messagesRef = useRef<HTMLDivElement | null>(null);

  const list = useQuery({
    queryKey: ['admin-conversations'],
    queryFn: () => api.get<Paged<ConversationSummary>>('/admin/conversations', { pageSize: 100 }),
    refetchInterval: LIST_POLL_MS,
  });

  const thread = useQuery({
    queryKey: ['admin-conversation', selected],
    queryFn: () => api.get<ConversationThread>(`/admin/conversations/${encodeURIComponent(selected!)}`),
    enabled: Boolean(selected),
    refetchInterval: selected ? THREAD_POLL_MS : false,
  });

  const refreshBadges = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-conversations'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-notifications'] });
  };

  const markRead = useMutation({
    // Housekeeping the admin did not ask for by name.
    meta: { silent: true },
    mutationFn: (phone: string) => api.post(`/admin/conversations/${encodeURIComponent(phone)}/read`),
    onSuccess: refreshBadges,
  });

  // Two endpoints, one composer. Inside the window the message can say
  // anything; outside it, the same words travel as a template instead.
  const windowOpen = Boolean(thread.data?.window.open);

  const send = useMutation({
    // The message appearing in the thread is the confirmation.
    meta: { silent: true },
    mutationFn: (message: string) =>
      api.post(
        `/admin/conversations/${encodeURIComponent(selected!)}/${windowOpen ? 'reply' : 'direct'}`,
        { message }
      ),
    onSuccess: () => {
      setDraft('');
      setError(null);
      void thread.refetch();
      refreshBadges();
    },
    onError: (err) => setError(err),
  });

  // Opening a thread is what marks it read — but only when there is something
  // unread, so the poll above does not re-fire the mutation.
  const unreadInThread = thread.data?.messages.some((m) => m.direction === 'INBOUND' && !m.readAt);

  useEffect(() => {
    if (selected && unreadInThread && !markRead.isPending) markRead.mutate(selected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, unreadInThread]);

  // Land on the newest message, the way a chat should open.
  useEffect(() => {
    const node = messagesRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [thread.data?.messages.length, selected]);

  if (list.isLoading) return <Loading />;

  const all = list.data?.items ?? [];

  /*
   * Alive vs dead is Meta's 24-hour rule made visible.
   *
   * A thread is alive while the family's last message is less than a day old:
   * anything can be typed back, free. Once it lapses the conversation still
   * exists and is still worth reading, but reaching that family again costs an
   * approved template. Knowing which is which is the difference between
   * answering the four people you still can and discovering it too late.
   */
  const aliveCount = all.filter((c) => c.window.open).length;
  const conversations =
    windowFilter === 'all' ? all : all.filter((c) => (windowFilter === 'alive' ? c.window.open : !c.window.open));

  const active = thread.data;
  const remaining = active ? timeLeft(active.window.expiresAt) : null;


  const openThread = (phone: string) => {
    setSelected(phone);
    setDraft('');
    setError(null);
  };

  return (
    <div className="stack">
      {error ? <ErrorNote error={error} /> : null}

      {messagingOffline(config) ? <Alert kind="warning">{t('admin.messages.simulatedWarning')}</Alert> : null}

      <div className="row-between">
        <div>
          <h2>{t('admin.conversations.title')}</h2>
          <p className="muted small" style={{ margin: 0 }}>
            {t('admin.conversations.subtitle')}
          </p>
        </div>

        <button type="button" className="btn btn-primary btn-sm" onClick={() => setPicking(true)}>
          {t('admin.conversations.newMessage')}
        </button>
      </div>

      {picking ? <NewConversation onPick={openThread} onClose={() => setPicking(false)} /> : null}

      {all.length > 0 ? (
        <div className="subtabs">
          {(['all', 'alive', 'dead'] as const).map((key) => {
            const count = key === 'all' ? all.length : key === 'alive' ? aliveCount : all.length - aliveCount;
            return (
              <button
                key={key}
                type="button"
                className={`subtab${windowFilter === key ? ' active' : ''}`}
                onClick={() => setWindowFilter(key)}
              >
                {t(`admin.conversations.filters.${key}`)}
                <span className="chip-count">{count}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {all.length === 0 && !selected ? (
        <Empty icon="💬" title={t('admin.conversations.empty')} />
      ) : (
        <div className={`convo-layout${selected ? ' has-selection' : ''}`}>
          <div className="convo-list">
            {conversations.length === 0 ? (
              <p className="muted small" style={{ padding: 16, margin: 0 }}>
                {t('admin.conversations.noneInFilter')}
              </p>
            ) : null}
            {conversations.map((conversation) => (
              <button
                key={conversation.phone}
                type="button"
                className={`convo-item${conversation.phone === selected ? ' active' : ''}`}
                onClick={() => openThread(conversation.phone)}
              >
                <div className="convo-item-name">
                  <span>{conversation.user?.fullName ?? toLocalPhone(conversation.phone)}</span>
                  {conversation.unread > 0 ? <span className="convo-unread">{conversation.unread}</span> : null}
                </div>

                <div className="convo-item-preview">
                  {conversation.lastMessage?.hasMedia ? '📎 ' : ''}
                  {conversation.lastMessage?.body ?? ''}
                </div>

                <div className="bubble-meta">
                  <span>{conversation.lastMessage ? dateTime(conversation.lastMessage.createdAt) : ''}</span>
                  {conversation.window.open ? (
                    <span style={{ color: 'var(--accent-strong)' }}>
                      · {t('admin.conversations.windowOpen', { time: timeLeft(conversation.window.expiresAt) ?? '' })}
                    </span>
                  ) : (
                    <span>· {t('admin.conversations.windowShut')}</span>
                  )}
                </div>
              </button>
            ))}
          </div>

          <div className="convo-thread">
            {!selected ? (
              <div className="center muted" style={{ padding: 32 }}>
                {t('admin.conversations.pick')}
              </div>
            ) : thread.isLoading ? (
              <Loading />
            ) : active ? (
              <>
                <div className="convo-head row-between">
                  <div>
                    <button type="button" className="btn btn-ghost btn-sm convo-back" onClick={() => setSelected(null)}>
                      ←
                    </button>

                    <strong>{active.user?.fullName ?? toLocalPhone(active.phone)}</strong>

                    <div className="muted small">
                      {toLocalPhone(active.phone)}
                      {active.user?.children.length
                        ? ` · ${active.user.children.map((c) => c.firstName).join(', ')}`
                        : ''}
                    </div>
                  </div>

                  {active.window.open && remaining ? (
                    <span className="badge badge-green">
                      {t('admin.conversations.windowOpen', { time: remaining })}
                    </span>
                  ) : (
                    <span className="badge badge-warning">{t('admin.conversations.windowShut')}</span>
                  )}
                </div>

                <div className="convo-messages" ref={messagesRef}>
                  {active.messages.length === 0 ? (
                    <p className="muted small center">{t('admin.conversations.freshThread')}</p>
                  ) : (
                    active.messages.map((message) => (
                      <Bubble key={message.id} message={message} t={t} dateTime={dateTime} />
                    ))
                  )}
                </div>

                {!active.window.open ? (
                  <Alert kind="info">{t('admin.conversations.templateNotice')}</Alert>
                ) : null}

                <div className="convo-composer">
                  <textarea
                    className="input"
                    value={draft}
                    maxLength={1000}
                    placeholder={t('admin.conversations.placeholder')}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      // Enter sends, Shift+Enter makes a new line — what anyone
                      // typing in a chat box expects.
                      if (e.key === 'Enter' && !e.shiftKey && draft.trim()) {
                        e.preventDefault();
                        send.mutate(draft.trim());
                      }
                    }}
                  />

                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={send.isPending || !draft.trim()}
                    onClick={() => send.mutate(draft.trim())}
                  >
                    {send.isPending ? t('common.saving') : t('admin.conversations.send')}
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
