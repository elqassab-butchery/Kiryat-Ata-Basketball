import { useTranslation } from 'react-i18next';
import type { FamilyHomework, HomeworkChild, Homework } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';
import { Badge, Empty } from './ui';

/// yyyy-MM-dd in local time, for comparing against a due date.
function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/// The due-date badge: overdue, today, or the date itself.
export function DueBadge({ homework, done }: { homework: Pick<Homework, 'dueDate'>; done?: boolean }) {
  const { t } = useTranslation();
  const { date } = useLocalized();
  if (!homework.dueDate) return null;

  const due = homework.dueDate.slice(0, 10);
  const today = todayKey();
  const label = t('homework.due', { date: date(due + 'T00:00:00') });

  if (done) return <Badge>{label}</Badge>;
  if (due < today) return <Badge tone="danger">{t('homework.overdue')} · {label}</Badge>;
  if (due === today) return <Badge tone="warning">{t('homework.dueToday')}</Badge>;
  return <Badge tone="orange">{label}</Badge>;
}

/// The instructions and the link, shared by the family and staff cards.
export function HomeworkBody({ homework }: { homework: Pick<Homework, 'description' | 'linkUrl'> }) {
  const { t } = useTranslation();
  return (
    <>
      {homework.description ? <p className="hw-desc">{homework.description}</p> : null}
      {homework.linkUrl ? (
        <a className="btn btn-ghost btn-sm hw-link" href={homework.linkUrl} target="_blank" rel="noopener noreferrer">
          ▶ {t('homework.openLink')}
        </a>
      ) : null}
    </>
  );
}

/**
 * Homework as a family or a player sees it, open items first.
 *
 * A parent with two children on the same team gets a tick per child; a
 * player (`single`) gets one "done" button.
 */
export function HomeworkList({
  items,
  onToggle,
  busy,
  single,
}: {
  items: FamilyHomework[];
  onToggle: (homework: FamilyHomework, child: HomeworkChild, done: boolean) => void;
  /// "homeworkId:childId" of the tick being saved, if any.
  busy?: string | null;
  single?: boolean;
}) {
  const { t } = useTranslation();
  const { pick } = useLocalized();

  if (items.length === 0) {
    return (
      <div className="card">
        <Empty icon="📝" title={t('homework.empty')} />
      </div>
    );
  }

  const isDone = (item: FamilyHomework) => item.children.length > 0 && item.children.every((c) => c.done);
  const open = items.filter((item) => !isDone(item));
  const finished = items.filter(isDone);

  const card = (item: FamilyHomework) => {
    const done = isDone(item);
    return (
      <article key={item.id} className={`card hw-card${done ? ' is-done' : ''}`}>
        <div className="hw-head">
          <span className="dot" style={{ background: item.group.color }} />
          <span className="small muted">{pick(item.group, 'name')}</span>
          <DueBadge homework={item} done={done} />
          {done ? <Badge tone="green">✓ {t('homework.done')}</Badge> : null}
        </div>
        <h4 className="hw-title">{item.title}</h4>
        <HomeworkBody homework={item} />

        <div className="hw-ticks">
          {item.children.map((child) => {
            const key = `${item.id}:${child.id}`;
            return (
              <button
                key={child.id}
                type="button"
                className={`child-chip hw-tick${child.done ? ' active' : ''}`}
                aria-pressed={child.done}
                disabled={busy === key}
                onClick={() => onToggle(item, child, !child.done)}
              >
                <span className="hw-check" aria-hidden="true">
                  {child.done ? '✓' : ''}
                </span>
                {single
                  ? child.done
                    ? t('homework.done')
                    : t('homework.markDone')
                  : child.firstName}
              </button>
            );
          })}
        </div>
      </article>
    );
  };

  return (
    <div className="stack" style={{ gap: 12 }}>
      {open.map(card)}
      {finished.length > 0 ? (
        <>
          <h4 className="muted" style={{ margin: '8px 0 0' }}>
            {t('homework.completed')} ({finished.length})
          </h4>
          {finished.map(card)}
        </>
      ) : null}
    </div>
  );
}
