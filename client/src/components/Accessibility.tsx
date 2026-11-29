import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

/**
 * The accessibility widget (תפריט נגישות).
 *
 * A floating button that opens a panel of display adjustments — larger text,
 * stronger contrast, wider spacing, a bigger cursor and so on. Everything is
 * applied by putting attributes on <html> and letting the stylesheet do the
 * work, so a setting survives navigation and there is no per-component wiring
 * to keep in step.
 *
 * Choices are kept in localStorage: someone who needs larger text needs it on
 * every visit, not just this one.
 */

const STORAGE_KEY = 'kab.a11y';

export interface A11ySettings {
  contrast: 'normal' | 'high' | 'dark';
  highlightLinks: boolean;
  fontScale: number;
  lineHeight: 'default' | 'tall' | 'taller';
  textSpacing: boolean;
  textAlign: 'default' | 'start';
  noAnimations: boolean;
  hideImages: boolean;
  dyslexia: boolean;
  bigCursor: boolean;
}

const DEFAULTS: A11ySettings = {
  contrast: 'normal',
  highlightLinks: false,
  fontScale: 100,
  lineHeight: 'default',
  textSpacing: false,
  textAlign: 'default',
  noAnimations: false,
  hideImages: false,
  dyslexia: false,
  bigCursor: false,
};

const FONT_STEPS = [100, 115, 130, 150, 175, 200];

function load(): A11ySettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<A11ySettings>) } : DEFAULTS;
  } catch {
    // Private browsing, or storage turned off — the widget still works, it
    // just forgets between visits.
    return DEFAULTS;
  }
}

/// Pushes the settings onto <html>, where the stylesheet can see them.
function apply(settings: A11ySettings): void {
  const root = document.documentElement;

  root.dataset.a11yContrast = settings.contrast;
  root.dataset.a11yLineHeight = settings.lineHeight;
  root.dataset.a11yAlign = settings.textAlign;

  root.classList.toggle('a11y-links', settings.highlightLinks);
  root.classList.toggle('a11y-spacing', settings.textSpacing);
  root.classList.toggle('a11y-no-anim', settings.noAnimations);
  root.classList.toggle('a11y-hide-img', settings.hideImages);
  root.classList.toggle('a11y-dyslexia', settings.dyslexia);
  root.classList.toggle('a11y-cursor', settings.bigCursor);

  // The whole layout is in rem, so one number rescales the page.
  root.style.fontSize = settings.fontScale === 100 ? '' : `${settings.fontScale}%`;
}

/// A single toggle tile, matching the grid in the panel.
function Tile({
  label,
  hint,
  active,
  icon,
  onClick,
}: {
  label: string;
  hint?: string;
  active: boolean;
  icon: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className={`a11y-tile${active ? ' active' : ''}`} aria-pressed={active} onClick={onClick}>
      <span className="a11y-tile-icon" aria-hidden>
        {icon}
      </span>
      <span className="a11y-tile-label">{label}</span>
      {hint ? <span className="a11y-tile-hint">{hint}</span> : null}
    </button>
  );
}

export function AccessibilityWidget() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<A11ySettings>(load);
  const panelRef = useRef<HTMLDivElement>(null);

  // Apply on mount and on every change, and remember the choice.
  useEffect(() => {
    apply(settings);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      /* storage blocked — the settings still apply for this visit */
    }
  }, [settings]);

  // Escape closes, and focus moves into the panel when it opens so a keyboard
  // user is not left behind on the button.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    panelRef.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Ctrl+U, the shortcut Israeli accessibility menus conventionally use.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && (e.key === 'u' || e.key === 'U')) {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const set = <K extends keyof A11ySettings>(key: K, value: A11ySettings[K]) =>
    setSettings((s) => ({ ...s, [key]: value }));

  const cycleFont = () => {
    const index = FONT_STEPS.indexOf(settings.fontScale);
    set('fontScale', FONT_STEPS[(index + 1) % FONT_STEPS.length]);
  };

  const cycleLineHeight = () =>
    set('lineHeight', settings.lineHeight === 'default' ? 'tall' : settings.lineHeight === 'tall' ? 'taller' : 'default');

  const cycleContrast = () =>
    set('contrast', settings.contrast === 'normal' ? 'high' : settings.contrast === 'high' ? 'dark' : 'normal');

  return (
    <>
      <button
        type="button"
        className="a11y-launcher"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={t('a11y.title')}
        title={`${t('a11y.title')} (Ctrl+U)`}
      >
        <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="12" cy="4" r="2" />
          <path d="M20 7.5c0 .6-.5 1-1.1 1L15 8.2v3.3l2.6 8.1c.2.6-.1 1.2-.7 1.4-.6.2-1.2-.1-1.4-.7L12 13.9l-3.5 6.4c-.2.6-.9.9-1.4.7-.6-.2-.9-.8-.7-1.4L9 11.5V8.2L5.1 8.5C4.5 8.5 4 8.1 4 7.5s.5-1 1.1-1L12 6l6.9.5c.6 0 1.1.4 1.1 1z" />
        </svg>
      </button>

      {open ? (
        <div className="a11y-backdrop" role="presentation" onClick={() => setOpen(false)}>
          <div
            ref={panelRef}
            className="a11y-panel"
            role="dialog"
            aria-modal="true"
            aria-label={t('a11y.title')}
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="a11y-head">
              <strong>{t('a11y.title')}</strong>
              <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label={t('common.close')}>
                ✕
              </button>
            </div>

            <button type="button" className="a11y-reset" onClick={() => setSettings(DEFAULTS)}>
              <span aria-hidden>↺</span>
              {t('a11y.reset')}
            </button>

            <div className="a11y-grid">
              <Tile
                icon="◑"
                label={t('a11y.contrast')}
                hint={settings.contrast === 'normal' ? undefined : t(`a11y.contrastMode.${settings.contrast}`)}
                active={settings.contrast !== 'normal'}
                onClick={cycleContrast}
              />
              <Tile
                icon="🔗"
                label={t('a11y.highlightLinks')}
                active={settings.highlightLinks}
                onClick={() => set('highlightLinks', !settings.highlightLinks)}
              />
              <Tile
                icon="Tt"
                label={t('a11y.largeText')}
                hint={`${settings.fontScale}%`}
                active={settings.fontScale !== 100}
                onClick={cycleFont}
              />
              <Tile
                icon="↔"
                label={t('a11y.textSpacing')}
                active={settings.textSpacing}
                onClick={() => set('textSpacing', !settings.textSpacing)}
              />
              <Tile
                icon="↕"
                label={t('a11y.lineHeight')}
                hint={settings.lineHeight === 'default' ? t('a11y.lineHeightDefault') : t(`a11y.lineHeightMode.${settings.lineHeight}`)}
                active={settings.lineHeight !== 'default'}
                onClick={cycleLineHeight}
              />
              <Tile
                icon="≡"
                label={t('a11y.textAlign')}
                active={settings.textAlign !== 'default'}
                onClick={() => set('textAlign', settings.textAlign === 'default' ? 'start' : 'default')}
              />
              <Tile
                icon="✶"
                label={t('a11y.noAnimations')}
                active={settings.noAnimations}
                onClick={() => set('noAnimations', !settings.noAnimations)}
              />
              <Tile
                icon="🖼"
                label={t('a11y.hideImages')}
                active={settings.hideImages}
                onClick={() => set('hideImages', !settings.hideImages)}
              />
              <Tile
                icon="if"
                label={t('a11y.dyslexia')}
                active={settings.dyslexia}
                onClick={() => set('dyslexia', !settings.dyslexia)}
              />
              <Tile
                icon="➤"
                label={t('a11y.bigCursor')}
                active={settings.bigCursor}
                onClick={() => set('bigCursor', !settings.bigCursor)}
              />
            </div>

            <Link className="a11y-statement" to="/accessibility" onClick={() => setOpen(false)}>
              {t('a11y.statementLink')}
            </Link>

            <p className="a11y-note">{t('a11y.note')}</p>
          </div>
        </div>
      ) : null}
    </>
  );
}
