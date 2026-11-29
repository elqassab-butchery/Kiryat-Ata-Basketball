import { useTranslation } from 'react-i18next';
import { useLocalized, daysUntil } from '../hooks/useLocalized';
import { Badge, Empty } from './ui';
import type { PracticeOccurrence } from '../api/types';

const MONTHS_HE = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

function statusTone(status: PracticeOccurrence['status']) {
  switch (status) {
    case 'CANCELLED':
      return 'danger' as const;
    case 'MOVED':
      return 'orange' as const;
    case 'EXTRA':
      return 'green' as const;
    case 'LOCATION_CHANGED':
      return 'warning' as const;
    default:
      return 'neutral' as const;
  }
}

function statusLabel(status: PracticeOccurrence['status'], t: (key: string) => string): string | null {
  switch (status) {
    case 'CANCELLED':
      return t('schedule.cancelled');
    case 'MOVED':
      return t('schedule.moved');
    case 'EXTRA':
      return t('schedule.extra');
    case 'LOCATION_CHANGED':
      return t('schedule.locationChanged');
    default:
      return null;
  }
}

export function PracticeRow({ practice }: { practice: PracticeOccurrence }) {
  const { t } = useTranslation();
  const { dayName, date: fmtDate } = useLocalized();

  const day = new Date(practice.date);
  const months = MONTHS_HE;
  const delta = daysUntil(practice.date);

  const cancelled = practice.status === 'CANCELLED';
  const changed = practice.status !== 'SCHEDULED' && !cancelled;

  const relative = delta === 0 ? t('schedule.today') : delta === 1 ? t('schedule.tomorrow') : null;
  const location = practice.locationHe;
  const groupName = practice.groupNameHe;
  const reason = practice.reasonHe;
  const label = statusLabel(practice.status, t);

  return (
    <div className={`practice${cancelled ? ' cancelled' : ''}${changed ? ' changed' : ''}`}>
      <div className="practice-date">
        <span className="practice-day">{day.getDate()}</span>
        <span className="practice-month">{months[day.getMonth()]}</span>
      </div>

      <div className="practice-body">
        <div className="practice-title">
          <span className="dot" style={{ background: practice.groupColor }} />
          <span className={cancelled ? 'strike' : ''}>{groupName}</span>
          {label ? <Badge tone={statusTone(practice.status)}>{label}</Badge> : null}
          {relative && !cancelled ? <Badge tone="green">{relative}</Badge> : null}
        </div>

        <div className="practice-meta">
          <span className={cancelled ? 'strike' : ''}>
            {dayName(practice.dayOfWeek)} · <span className="num">{practice.startTime}–{practice.endTime}</span>
          </span>
          {location ? <span>📍 {location}</span> : null}
          {practice.coachName ? (
            <span>
              {t('schedule.coach')}: {practice.coachName}
            </span>
          ) : null}
        </div>

        {practice.originalDate ? (
          <div className="small muted" style={{ marginTop: 3 }}>
            {t('schedule.movedFrom', { date: fmtDate(practice.originalDate) })}
          </div>
        ) : null}

        {reason ? (
          <div className="small muted" style={{ marginTop: 3 }}>
            {t('schedule.reason')}: {reason}
          </div>
        ) : null}

        {practice.children && practice.children.length > 0 ? (
          <div className="row" style={{ marginTop: 6, gap: 6 }}>
            {practice.children.map((child) => (
              <Badge key={child.id}>{child.name}</Badge>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function PracticeList({ practices, limit }: { practices: PracticeOccurrence[]; limit?: number }) {
  const { t } = useTranslation();

  if (practices.length === 0) {
    return <Empty icon="🏀" title={t('schedule.noPractices')} />;
  }

  const shown = limit ? practices.slice(0, limit) : practices;

  return (
    <div className="stack" style={{ gap: 10 }}>
      {shown.map((practice) => (
        <PracticeRow key={practice.id} practice={practice} />
      ))}
    </div>
  );
}
