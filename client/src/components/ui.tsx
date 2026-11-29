import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api/client';

/// Small building blocks shared by every page.

export function Spinner() {
  return <div className="spinner" />;
}

/**
 * An Israeli mobile number, local format: "05" + 8 digits, 10 digits total.
 * Keystrokes past the 10th are dropped and non-digits are stripped, so the
 * field can never hold something that will fail server-side normalisation.
 */
export function PhoneInput({
  value,
  onChange,
  placeholder = '0500000000',
  autoFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  // Every number is a login, so it is always a ten-digit 05 mobile. Said as
  // soon as it is clearly wrong, rather than only when Save stays grey.
  const wrong = value.length > 0 && (value.length < 10 || !value.startsWith('05'));
  const startsWrong = value.length >= 2 && !value.startsWith('05');

  return (
    <>
      <input
        className="input num"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        dir="ltr"
        placeholder={placeholder}
        maxLength={10}
        value={value}
        autoFocus={autoFocus}
        aria-invalid={wrong || undefined}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 10))}
      />
      {startsWrong || (wrong && value.length >= 9) ? (
        <span className="field-error">{t('common.phoneTenDigits')}</span>
      ) : null}
    </>
  );
}

export function isValidLocalPhone(value: string): boolean {
  return /^05\d{8}$/.test(value);
}

/**
 * Turns a stored number back into the local "05…" form every input and the
 * admin API expect. Phones live in the database as E.164 (+9725…), which no
 * form here accepts, so an edit screen has to convert before it prefills.
 */
export function toLocalPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  return digits.startsWith('972') ? `0${digits.slice(3)}` : digits;
}

/**
 * Row actions are icons rather than words.
 *
 * A table of forty families repeated "עריכה" and "ביטול התשלום" down every row, which ate
 * horizontal space and made the actual data harder to scan. Both carry a title
 * and aria-label, so the meaning survives for a screen reader and on hover.
 */
export function PencilIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

export function TrashIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M3 6h18" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  );
}

export function Loading({ label }: { label?: string }) {
  const { t } = useTranslation();
  return (
    <div className="loading-block">
      <Spinner />
      <p className="muted small" style={{ marginTop: 10 }}>
        {label ?? t('common.loading')}
      </p>
    </div>
  );
}

export function Empty({ icon = '🗒️', title, action }: { icon?: string; title: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <p>{title}</p>
      {action}
    </div>
  );
}

/// Turns an API error code into a translated sentence.
export function ErrorNote({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (!error) return null;

  const code = error instanceof ApiError ? error.code : 'generic';
  const message = t(`errors.${code}`, { defaultValue: t('errors.generic') });

  return (
    <div className="alert alert-error" role="alert">
      <span>⚠️</span>
      <span>{message}</span>
    </div>
  );
}

export function Alert({
  kind = 'info',
  children,
}: {
  kind?: 'info' | 'success' | 'warning' | 'error';
  children: ReactNode;
}) {
  const icon = { info: 'ℹ️', success: '✅', warning: '⚠️', error: '⚠️' }[kind];
  return (
    <div className={`alert alert-${kind}`}>
      <span>{icon}</span>
      <div>{children}</div>
    </div>
  );
}

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'green' | 'orange' | 'danger' | 'warning';
}) {
  const cls = tone === 'neutral' ? 'badge' : `badge badge-${tone}`;
  return <span className={cls}>{children}</span>;
}

export function Stat({
  label,
  value,
  hint,
  tone,
  icon,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'green' | 'danger';
  /// An emoji in a soft chip above the figure (the finance-screen look).
  icon?: string;
}) {
  return (
    <div className={`stat${tone ? ` ${tone}` : ''}${icon ? ' has-icon' : ''}`}>
      {icon ? (
        <span className="stat-icon" aria-hidden>
          {icon}
        </span>
      ) : null}
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint ? <div className="stat-hint">{hint}</div> : null}
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /// true: 820px; 'xl': as wide as the screen allows, for tables that must fit whole.
  wide?: boolean | 'xl';
}) {
  // Escape closes, and the page behind must not scroll while it is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal"
        style={wide === 'xl' ? { maxWidth: 'min(1180px, 96vw)', width: '100%' } : wide ? { maxWidth: 820 } : undefined}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-head">
          <h3>{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="close">
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

/**
 * The "are you sure?" step in front of anything that writes. Stacks on top of
 * the dialog that raised it, so the admin can still read what they are about
 * to commit.
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel,
  danger,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="modal-backdrop" style={{ zIndex: 150 }} onClick={onCancel} role="presentation">
      <div
        className="modal"
        style={{ maxWidth: 420 }}
        onClick={(e) => e.stopPropagation()}
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-head">
          <h3>{title}</h3>
        </div>
        <div className="modal-body">{typeof message === 'string' ? <p className="muted">{message}</p> : message}</div>
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={danger ? { background: 'var(--danger)', borderColor: 'var(--danger)' } : undefined}
            onClick={onConfirm}
            disabled={busy}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label>{label}</label>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
      {error ? <span className="field-error">{error}</span> : null}
    </div>
  );
}

export function ProgressBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

/**
 * The club crest — the club's own artwork, wordmark and all.
 *
 * Rendered whole (`object-fit: contain`) at every size, never cropped, so the
 * arched "עירוני קריית אתא" wordmark stays part of the mark wherever it
 * appears.
 *
 * There is deliberately no drawn stand-in behind this. An earlier approximation
 * of the crest used to fill in, but showing the wrong logo is worse than
 * showing none, so a load failure simply renders nothing and leaves the club
 * name beside it to carry the header.
 */
export function Logo({ size = 40 }: { size?: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;

  /*
   * Two cuts of the same crest: at header sizes the full logo's lettering is
   * unreadable, so the strip of six athletes stands alone (its own wide
   * shape, the club name sits beside it); from 56px up the whole crest,
   * lettering included.
   */
  const compact = size < 56;

  return (
    <img
      className={`brand-mark${compact ? ' is-compact' : ''}`}
      style={compact ? { height: size, width: 'auto' } : { width: size, height: size, objectFit: 'contain' }}
      src={compact ? '/kiryat-ata-mark.png' : '/kiryat-ata-logo.png'}
      alt=""
      onError={() => setFailed(true)}
    />
  );
}
