import { useTranslation } from 'react-i18next';
import type { Locale } from '../api/types';

/**
 * Records carry paired `*Ar` / `*He` columns; the app is Hebrew only, so this
 * always reads the Hebrew half.
 */
export function useLocalized() {
  const { t } = useTranslation();
  const locale: Locale = 'he';

  /// pick(group, 'name') -> group.nameHe
  function pick(record: object | null | undefined, field: string): string {
    if (!record) return '';
    const bag = record as Record<string, unknown>;
    return (bag[`${field}He`] as string) || '';
  }

  const money = (amount: number, currency = 'ILS'): string => {
    const symbol = currency === 'ILS' ? t('common.currency') : currency;
    // Latin digits, matching dates, times and phone numbers elsewhere.
    const value = Number(amount ?? 0).toLocaleString('en-US', {
      minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
      maximumFractionDigits: 2,
    });
    return `${value} ${symbol}`;
  };

  /// dd/MM/yyyy — unambiguous, unlike locale month names.
  const date = (value: string | Date | null | undefined): string => {
    if (!value) return '—';
    const d = typeof value === 'string' ? new Date(value) : value;
    if (Number.isNaN(d.getTime())) return '—';
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  };

  const dateTime = (value: string | Date | null | undefined): string => {
    if (!value) return '—';
    const d = typeof value === 'string' ? new Date(value) : value;
    if (Number.isNaN(d.getTime())) return '—';
    return `${date(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  const dayName = (dayOfWeek: number): string => t(`days.${dayOfWeek}`);
  const grade = (value: string): string => t(`grades.${value}`);

  /// "ראשון 17:00-18:15" for a weekly slot.
  const slotLabel = (slot: { dayOfWeek: number; startTime: string; endTime: string }): string =>
    `${dayName(slot.dayOfWeek)} ${slot.startTime}–${slot.endTime}`;

  return { locale, pick, money, date, dateTime, dayName, grade, slotLabel, t };
}

/// Days until a date; negative when it has passed.
export function daysUntil(value: string | Date): number {
  const target = typeof value === 'string' ? new Date(value) : value;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const copy = new Date(target);
  copy.setHours(0, 0, 0, 0);
  return Math.round((copy.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
}

/**
 * Picks black or white text for an arbitrary background colour.
 *
 * Group colours are admin-editable, so a card header filled with one cannot
 * assume a fixed text colour: a pale orange needs dark text, a deep green needs
 * white. Uses the WCAG relative-luminance formula.
 */
export function contrastText(hex: string): string {
  const clean = (hex || '').replace('#', '');
  if (clean.length !== 6) return '#1f1b16';

  const channel = (value: number): number => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };

  const r = channel(parseInt(clean.slice(0, 2), 16));
  const g = channel(parseInt(clean.slice(2, 4), 16));
  const b = channel(parseInt(clean.slice(4, 6), 16));
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;

  // Contrast against white vs against the near-black we actually render.
  // 0.0613 is (luminance of #1f1b16) + 0.05 — using pure black here would
  // overstate the dark option and pick it when white reads better.
  const againstWhite = 1.05 / (luminance + 0.05);
  const againstBlack = (luminance + 0.05) / 0.0613;
  return againstBlack >= againstWhite ? '#1f1b16' : '#ffffff';
}

export function initials(firstName: string, lastName?: string): string {
  const a = firstName?.trim()?.[0] ?? '';
  const b = lastName?.trim()?.[0] ?? '';
  return (a + b).toUpperCase();
}
