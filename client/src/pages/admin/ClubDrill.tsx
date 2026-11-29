import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type {
  ClubHall,
  ClubHallSlot,
  ClubOverview,
  ClubSportPicture,
  DrillCoach,
  DrillFamily,
  DrillOverdue,
  DrillPending,
  DrillPlayer,
} from '../../api/types';
import { useLocalized } from '../../hooks/useLocalized';
import { sportUrl } from '../../lib/sportRoute';
import { Badge, Empty, ErrorNote, Loading, Modal, ProgressBar, toLocalPhone } from '../../components/ui';
import { CAMP_ICON } from './Camps';
import { monthLabel } from './Payroll';

/*
 * The drill-downs of the club screen. Every number there opens one of these:
 * a searchable list of the rows behind it, which in turn opens the next level
 * (a team's roster, a family's own page). Tables are kept to as few columns as
 * say everything — money is one column, not four — so they fit the window
 * without scrolling sideways.
 */

export type Drill =
  | { kind: 'players'; sportId?: string; teamId?: string; teamName?: string; owing?: boolean }
  | { kind: 'families'; sportId?: string }
  | { kind: 'coaches'; sportId?: string }
  | { kind: 'pending'; sportId?: string }
  | { kind: 'overdue'; sportId?: string; teamId?: string; teamName?: string }
  | { kind: 'teams'; sportId?: string; sort?: 'fill' | 'outstanding' }
  | { kind: 'money'; sportId?: string }
  | { kind: 'camps'; sportId?: string }
  | { kind: 'payroll'; sportId?: string }
  | { kind: 'calendar'; sportId?: string; hall?: string };

type SportRef = ClubSportPicture['sport'];

/// A stat tile that opens its drill-down. Same look as <Stat>, plus an affordance.
export function DrillStat({
  label,
  value,
  hint,
  tone,
  onClick,
  icon,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'green' | 'danger';
  onClick: () => void;
  icon?: string;
}) {
  const { t } = useTranslation();
  return (
    <button type="button" className={`stat stat-drill${tone ? ` ${tone}` : ''}${icon ? ' has-icon' : ''}`} onClick={onClick} title={t('admin.club.drill.open')}>
      {icon ? (
        <span className="stat-icon" aria-hidden>
          {icon}
        </span>
      ) : null}
      <div className="stat-label">
        {label}
        <span className="stat-drill-arrow" aria-hidden>
          ‹
        </span>
      </div>
      <div className="stat-value">{value}</div>
      {hint ? <div className="stat-hint">{hint}</div> : null}
    </button>
  );
}

/// A number inside a table that drills further.
export function DrillLink({ children, onClick, title }: { children: ReactNode; onClick: () => void; title?: string }) {
  return (
    <button type="button" className="drill-link" onClick={onClick} title={title}>
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Practice calendar (יומן אימונים) — the week of every hall, filterable by hall
// ---------------------------------------------------------------------------

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

type CalSlot = ClubHallSlot & { hall: string };

/// Every weekly practice in view, with the double bookings (same hall, same
/// day, overlapping times, two different teams) picked out.
export function calendarOf(halls: ClubHall[], sportId?: string, hall?: string) {
  const all: CalSlot[] = halls.flatMap((h) => h.slots.map((s) => ({ ...s, hall: h.name })));
  const clashIds = new Set<string>();
  const clashes: [CalSlot, CalSlot][] = [];
  for (const h of halls) {
    for (let i = 0; i < h.slots.length; i++) {
      for (let j = i + 1; j < h.slots.length; j++) {
        const a = h.slots[i];
        const b = h.slots[j];
        if (a.dayOfWeek !== b.dayOfWeek || a.team.id === b.team.id) continue;
        if (minutes(a.startTime) < minutes(b.endTime) && minutes(b.startTime) < minutes(a.endTime)) {
          clashIds.add(a.id);
          clashIds.add(b.id);
          clashes.push([{ ...a, hall: h.name }, { ...b, hall: h.name }]);
        }
      }
    }
  }
  const slots = all
    .filter((s) => (!sportId || s.sportId === sportId) && (!hall || s.hall === hall))
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || minutes(a.startTime) - minutes(b.startTime));
  const inView = new Set(slots.map((s) => s.id));
  const hours = slots.reduce((sum, s) => sum + Math.max(0, minutes(s.endTime) - minutes(s.startTime)), 0) / 60;
  return {
    slots,
    clashIds,
    clashes: clashes.filter(([a, b]) => inView.has(a.id) || inView.has(b.id)),
    sessions: slots.length,
    hours: Math.round(hours * 10) / 10,
    teams: new Set(slots.map((s) => s.team.id)).size,
    halls: new Set(slots.map((s) => s.hall)).size,
  };
}

export function TrainingCalendar({
  data,
  sportId,
  initialHall,
  onDrill,
}: {
  data: ClubOverview;
  sportId?: string;
  initialHall?: string;
  onDrill: (d: Drill) => void;
}) {
  const { t } = useTranslation();
  const { dayName, pick } = useLocalized();
  const sports = useSportIndex(data);
  const [hall, setHall] = useState<string | undefined>(initialHall);

  // The halls this sport uses (or every hall), busiest first, for the filter.
  const hallOptions = useMemo(
    () =>
      data.halls
        .map((h) => ({ name: h.name, count: h.slots.filter((s) => !sportId || s.sportId === sportId).length }))
        .filter((h) => h.count > 0)
        .sort((a, b) => b.count - a.count),
    [data.halls, sportId]
  );
  const cal = calendarOf(data.halls, sportId, hall);
  const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => d < 6 || cal.slots.some((s) => s.dayOfWeek === d));

  return (
    <div className="stack" style={{ gap: 12 }}>
      {/* The filter: one chip per hall, with how many practices it holds. */}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} role="radiogroup" aria-label={t('admin.club.calendar.filter')}>
        <button type="button" role="radio" aria-checked={!hall} className={`child-chip${!hall ? ' active' : ''}`} onClick={() => setHall(undefined)}>
          🏟️ {t('admin.club.calendar.allHalls')}
        </button>
        {hallOptions.map((h) => (
          <button
            key={h.name}
            type="button"
            role="radio"
            aria-checked={hall === h.name}
            className={`child-chip${hall === h.name ? ' active' : ''}`}
            onClick={() => setHall(h.name)}
          >
            {h.name} <span className="chip-count">{h.count}</span>
          </button>
        ))}
      </div>

      <div className="row small" style={{ gap: 16, flexWrap: 'wrap' }}>
        <span>{t('admin.club.calendar.sessions')}: <span className="strong num">{cal.sessions}</span></span>
        <span>{t('admin.club.calendar.hours')}: <span className="strong num">{cal.hours}</span></span>
        <span>{t('admin.club.teams')}: <span className="strong num">{cal.teams}</span></span>
        {!hall ? <span>{t('admin.club.calendar.halls')}: <span className="strong num">{cal.halls}</span></span> : null}
      </div>

      {cal.clashes.length > 0 ? (
        <div className="alert alert-error" role="alert">
          <span>⚠️</span>
          <div>
            <div className="strong">{t('admin.club.calendar.clashTitle', { count: cal.clashes.length })}</div>
            {cal.clashes.map(([a, b]) => (
              <div key={`${a.id}-${b.id}`} className="small">
                {dayName(a.dayOfWeek)} · {a.hall}: {pick(a.team, 'name')} (<span dir="ltr">{a.startTime}–{a.endTime}</span>) ↔ {pick(b.team, 'name')} (
                <span dir="ltr">{b.startTime}–{b.endTime}</span>)
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {cal.sessions === 0 ? (
        <Empty icon="📅" title={t('admin.club.calendar.none')} />
      ) : (
        <div className="cal-week">
          {days.map((day) => {
            const today = cal.slots.filter((s) => s.dayOfWeek === day);
            return (
              <div key={day} className="cal-day">
                <div className="cal-day-head">
                  {dayName(day)} <span className="muted num">({today.length})</span>
                </div>
                {today.length === 0 ? (
                  <div className="small muted cal-free">{t('admin.club.calendar.free')}</div>
                ) : (
                  today.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`cal-slot${cal.clashIds.has(s.id) ? ' is-clash' : ''}`}
                      style={{ borderInlineStartColor: s.team.color }}
                      onClick={() => onDrill({ kind: 'players', teamId: s.team.id, teamName: pick(s.team, 'name') })}
                      title={t('admin.club.calendar.openRoster')}
                    >
                      <span className="cal-time num" dir="ltr">
                        {s.startTime}–{s.endTime}
                      </span>
                      <span className="cal-team">
                        {sports.get(s.sportId)?.icon} {pick(s.team, 'name')}
                      </span>
                      {!hall ? <span className="cal-hall">📍 {s.hall}</span> : null}
                      <span className="cal-meta">
                        {t('admin.club.drill.playersN', { count: s.players })}
                        {cal.clashIds.has(s.id) ? ' · ⚠' : ''}
                      </span>
                    </button>
                  ))
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The drill-down window
// ---------------------------------------------------------------------------

function useSportIndex(data: ClubOverview) {
  const { pick } = useLocalized();
  const map = new Map<string, SportRef>(data.sports.map((p) => [p.sport.id, p.sport]));
  return {
    get: (id: string | null | undefined) => (id ? map.get(id) : undefined),
    name: (id: string | null | undefined) => {
      const s = id ? map.get(id) : undefined;
      return s ? `${s.icon} ${pick(s, 'name')}` : '—';
    },
  };
}

/// A family's own page lives in a sport's admin; opened in a new tab so the club screen stays put.
function familyHref(sportId: string | null | undefined, parentId: string): string {
  return sportUrl(sportId || 'basketball', `/admin/family/${parentId}`);
}

const SERVER_KINDS = new Set(['players', 'families', 'coaches', 'pending', 'overdue']);

export function DrillModal({
  drill,
  data,
  onClose,
  onDrill,
  onBack,
}: {
  drill: Drill;
  data: ClubOverview;
  onClose: () => void;
  onDrill: (d: Drill) => void;
  /// Present when there is a level above this one to go back to.
  onBack?: () => void;
}) {
  const { t } = useTranslation();
  const { pick } = useLocalized();
  const sports = useSportIndex(data);
  const [search, setSearch] = useState('');

  const params: Record<string, string> = { kind: drill.kind };
  if (drill.sportId) params.sportId = drill.sportId;
  if ((drill.kind === 'players' || drill.kind === 'overdue') && drill.teamId) params.teamId = drill.teamId;
  if (drill.kind === 'players' && drill.owing) params.owing = '1';

  const query = useQuery({
    queryKey: ['admin-club-drill', params],
    queryFn: () => api.get<{ rows: unknown[] }>('/admin/club/drill', params),
    enabled: SERVER_KINDS.has(drill.kind),
  });

  const sportSuffix = drill.sportId ? ` · ${sports.name(drill.sportId)}` : '';
  const teamSuffix = 'teamName' in drill && drill.teamName ? ` · ${drill.teamName}` : '';
  const title = `${t(`admin.club.drill.title.${drill.kind === 'players' && drill.owing ? 'owing' : drill.kind}`)}${teamSuffix}${sportSuffix}`;

  const needle = search.trim().toLowerCase();
  const matches = (...fields: (string | null | undefined)[]) => !needle || fields.some((f) => f?.toLowerCase().includes(needle));

  let body: ReactNode;
  if (SERVER_KINDS.has(drill.kind) && query.isLoading) body = <Loading />;
  else if (query.isError) body = <ErrorNote error={query.error} />;
  else {
    const rows = query.data?.rows ?? [];
    const common = { sports, matches, onDrill, pick };
    switch (drill.kind) {
      case 'players':
        body = <PlayersTable rows={rows as DrillPlayer[]} {...common} hideTeam={Boolean(drill.teamId)} />;
        break;
      case 'families':
        body = <FamiliesTable rows={rows as DrillFamily[]} {...common} />;
        break;
      case 'coaches':
        body = <CoachesTable rows={rows as DrillCoach[]} {...common} />;
        break;
      case 'pending':
        body = <PendingTable rows={rows as DrillPending[]} {...common} />;
        break;
      case 'overdue':
        body = <OverdueTable rows={rows as DrillOverdue[]} {...common} />;
        break;
      case 'teams':
        body = <TeamsTable data={data} sportId={drill.sportId} sort={drill.sort} {...common} />;
        break;
      case 'money':
        body = <MoneyBreakdown data={data} sportId={drill.sportId} {...common} />;
        break;
      case 'camps':
        body = <CampsTable data={data} sportId={drill.sportId} {...common} />;
        break;
      case 'payroll':
        body = <PayrollTable data={data} sportId={drill.sportId} {...common} />;
        break;
      case 'calendar':
        body = <TrainingCalendar data={data} sportId={drill.sportId} initialHall={drill.hall} onDrill={onDrill} />;
        break;
    }
  }

  const searchable = SERVER_KINDS.has(drill.kind) || drill.kind === 'teams' || drill.kind === 'camps' || drill.kind === 'payroll';

  return (
    <Modal title={title} onClose={onClose} wide="xl">
      {onBack ? (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onBack} style={{ marginBottom: 10 }}>
          → {t('admin.club.drill.back')}
        </button>
      ) : null}
      {searchable ? (
        <input
          className="input"
          type="search"
          placeholder={t('admin.club.drill.search')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ marginBottom: 12 }}
          autoFocus
        />
      ) : null}
      {body}
    </Modal>
  );
}

interface Common {
  sports: ReturnType<typeof useSportIndex>;
  matches: (...fields: (string | null | undefined)[]) => boolean;
  onDrill: (d: Drill) => void;
  pick: ReturnType<typeof useLocalized>['pick'];
}

function Count({ shown, total, extra }: { shown: number; total: number; extra?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <p className="small muted num" style={{ margin: '0 0 8px' }}>
      {t('admin.club.drill.count', { shown, total })}
      {extra}
    </p>
  );
}

/// A table sized to fit: no minimum width, cells that wrap.
function Table({ head, children, empty }: { head: string[]; children: ReactNode; empty: boolean }) {
  const { t } = useTranslation();
  if (empty) return <Empty icon="🔍" title={t('common.noResults')} />;
  return (
    <div className="table-wrap table-fit-wrap">
      <table className="table table-fit">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function TeamDot({ team, pick }: { team: { color: string; nameHe: string; nameAr: string }; pick: Common['pick'] }) {
  return (
    <span className="row" style={{ gap: 6 }}>
      <span className="dot" style={{ background: team.color }} aria-hidden />
      {pick(team, 'name')}
    </span>
  );
}

/// Billed, paid, left and late — one cell, read top to bottom.
function MoneyCell({ row }: { row: { billed: number; paid: number; balance: number; overdue: number } }) {
  const { t } = useTranslation();
  const { money } = useLocalized();
  return (
    <td>
      <div className="small num">{t('admin.club.drill.paidOf', { paid: money(row.paid), billed: money(row.billed) })}</div>
      {row.balance > 0 ? (
        <div className="num strong">{t('admin.club.drill.leftN', { amount: money(row.balance) })}</div>
      ) : (
        <Badge tone="green">✓ {t('admin.club.drill.paidUp')}</Badge>
      )}
      {row.overdue > 0 ? (
        <div style={{ marginTop: 3 }}>
          <Badge tone="danger">⚠ {t('admin.club.drill.lateN', { amount: money(row.overdue) })}</Badge>
        </div>
      ) : null}
    </td>
  );
}

function PlayersTable({ rows, sports, matches, onDrill, pick, hideTeam }: Common & { rows: DrillPlayer[]; hideTeam: boolean }) {
  const { t } = useTranslation();
  const { grade, money } = useLocalized();
  const shown = rows.filter((r) => matches(`${r.child.firstName} ${r.child.lastName}`, r.parent.fullName, r.parent.phone, pick(r.team, 'name')));
  const left = shown.reduce((sum, r) => sum + r.balance, 0);
  return (
    <>
      <Count shown={shown.length} total={rows.length} extra={left > 0 ? <> · {t('admin.club.drill.leftN', { amount: money(left) })}</> : null} />
      <Table
        empty={shown.length === 0}
        head={[t('admin.club.drill.player'), ...(hideTeam ? [] : [t('admin.club.team')]), t('admin.club.drill.parent'), t('admin.club.drill.payment')]}
      >
        {shown.map((r) => (
          <tr key={r.id}>
            <td>
              <a className="strong" href={`${familyHref(r.sportId, r.parent.id)}?child=${r.child.id}`} target="_blank" rel="noreferrer">
                {r.child.firstName} {r.child.lastName}
              </a>
              <div className="small muted">
                {grade(r.child.grade)}
                {r.status === 'PENDING' ? ` · ${t('admin.club.drill.pendingPlacement')}` : ''}
              </div>
            </td>
            {hideTeam ? null : (
              <td>
                <DrillLink onClick={() => onDrill({ kind: 'players', teamId: r.team.id, teamName: pick(r.team, 'name') })}>
                  <TeamDot team={r.team} pick={pick} />
                </DrillLink>
                <div className="small muted">{sports.name(r.sportId)}</div>
              </td>
            )}
            <td>
              <div>{r.parent.fullName}</div>
              <a className="small num" href={`tel:${r.parent.phone}`}>
                {toLocalPhone(r.parent.phone)}
              </a>
            </td>
            {r.hasSubscription ? <MoneyCell row={r} /> : <td className="small muted">{t('admin.club.drill.noSubscription')}</td>}
          </tr>
        ))}
      </Table>
    </>
  );
}

function FamiliesTable({ rows, sports, matches, pick }: Common & { rows: DrillFamily[] }) {
  const { t } = useTranslation();
  const shown = rows.filter((r) => matches(r.fullName, r.phone, r.email, ...r.children.map((c) => `${c.firstName} ${c.lastName}`)));
  return (
    <>
      <Count shown={shown.length} total={rows.length} />
      <Table empty={shown.length === 0} head={[t('admin.club.drill.family'), t('admin.club.drill.children'), t('admin.club.drill.payment')]}>
        {shown.map((r) => (
          <tr key={r.id}>
            <td>
              <a className="strong" href={familyHref(r.homeSportId, r.id)} target="_blank" rel="noreferrer">
                {r.fullName}
              </a>
              <div className="small">
                <a className="num" href={`tel:${r.phone}`}>
                  {toLocalPhone(r.phone)}
                </a>
                {r.approval !== 'APPROVED' ? (
                  <>
                    {' '}
                    · <Badge tone="warning">{t(`admin.club.drill.approval.${r.approval}`)}</Badge>
                  </>
                ) : null}
              </div>
            </td>
            <td>
              {r.children.length === 0 ? (
                <span className="small muted">—</span>
              ) : (
                r.children.map((c) => (
                  <div key={c.id} className="small">
                    {c.firstName}
                    {c.teams.length > 0 ? (
                      <span className="muted"> · {c.teams.map((tm) => `${sports.get(tm.sportId)?.icon ?? ''} ${pick(tm, 'name')}`).join(', ')}</span>
                    ) : (
                      <span className="muted"> · {t('admin.club.drill.notOnTeam')}</span>
                    )}
                  </div>
                ))
              )}
            </td>
            <MoneyCell row={r} />
          </tr>
        ))}
      </Table>
    </>
  );
}

function CoachesTable({ rows, sports, matches, onDrill, pick }: Common & { rows: DrillCoach[] }) {
  const { t } = useTranslation();
  const { date } = useLocalized();
  const shown = rows.filter((r) => matches(r.fullName, r.phone, r.email, ...r.teams.map((tm) => pick(tm, 'name'))));
  return (
    <>
      <Count shown={shown.length} total={rows.length} />
      <Table empty={shown.length === 0} head={[t('admin.club.coach'), t('admin.club.teams'), t('admin.club.players')]}>
        {shown.map((r) => (
          <tr key={r.id}>
            <td>
              <div className="strong">{r.fullName}</div>
              <div className="small">
                <a className="num" href={`tel:${r.phone}`}>
                  {toLocalPhone(r.phone)}
                </a>{' '}
                · {sports.name(r.sportId ?? r.teams[0]?.sportId)}
              </div>
              <div className="small muted num">
                {t('admin.club.drill.lastLogin')}: {r.lastLogin ? date(r.lastLogin) : '—'}
              </div>
            </td>
            <td>
              {r.teams.length === 0 ? (
                <span className="small muted">{t('admin.club.drill.noTeams')}</span>
              ) : (
                r.teams.map((tm) => (
                  <div key={tm.id}>
                    <DrillLink onClick={() => onDrill({ kind: 'players', teamId: tm.id, teamName: pick(tm, 'name') })}>
                      <TeamDot team={tm} pick={pick} />
                    </DrillLink>{' '}
                    <span className="small muted num">({tm.players})</span>
                  </div>
                ))
              )}
            </td>
            <td className="num">{r.players}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}

function PendingTable({ rows, sports, matches, pick }: Common & { rows: DrillPending[] }) {
  const { t } = useTranslation();
  const { date, grade } = useLocalized();
  const shown = rows.filter((r) => matches(r.user.fullName, r.user.phone, r.user.email, ...r.children.map((c) => `${c.firstName} ${c.lastName}`)));
  return (
    <>
      <Count shown={shown.length} total={rows.length} />
      <Table empty={shown.length === 0} head={[t('admin.club.drill.family'), t('admin.club.drill.children'), t('admin.club.drill.waiting')]}>
        {shown.map((r) => (
          <tr key={r.id}>
            <td>
              <a className="strong" href={sportUrl(r.sportId || 'basketball', '/admin')} target="_blank" rel="noreferrer">
                {r.user.fullName}
              </a>
              <div className="small">
                <a className="num" href={`tel:${r.user.phone}`}>
                  {toLocalPhone(r.user.phone)}
                </a>{' '}
                · {sports.name(r.sportId)}
              </div>
              {r.user.email ? <div className="small muted">{r.user.email}</div> : null}
              {r.note ? <div className="small muted">“{r.note}”</div> : null}
            </td>
            <td>
              {r.children.map((c, i) => (
                <div key={i} className="small">
                  {c.firstName} {c.lastName}{' '}
                  <span className="muted">
                    · {grade(c.grade)}
                    {c.preferredGroup ? ` · ${pick(c.preferredGroup, 'name')}` : ''}
                  </span>
                </div>
              ))}
            </td>
            <td>
              <Badge tone={r.daysWaiting > 3 ? 'danger' : 'warning'}>{t('admin.club.drill.days', { count: r.daysWaiting })}</Badge>
              <div className="small muted num">{date(r.createdAt)}</div>
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

function OverdueTable({ rows, sports, matches, onDrill, pick }: Common & { rows: DrillOverdue[] }) {
  const { t } = useTranslation();
  const { money, date } = useLocalized();
  const shown = rows.filter((r) => matches(`${r.child.firstName} ${r.child.lastName}`, r.parent.fullName, r.parent.phone, pick(r.team, 'name')));
  const total = shown.reduce((sum, r) => sum + r.left, 0);
  return (
    <>
      <Count shown={shown.length} total={rows.length} extra={<> · <span className="strong">{money(total)}</span></>} />
      <Table empty={shown.length === 0} head={[t('admin.club.drill.player'), t('admin.club.drill.parent'), t('admin.club.drill.dueDate'), t('admin.club.drill.left')]}>
        {shown.map((r) => (
          <tr key={r.id}>
            <td>
              <a className="strong" href={`${familyHref(r.sportId, r.parent.id)}?child=${r.child.id}`} target="_blank" rel="noreferrer">
                {r.child.firstName} {r.child.lastName}
              </a>
              <div className="small">
                <DrillLink onClick={() => onDrill({ kind: 'overdue', teamId: r.team.id, teamName: pick(r.team, 'name') })}>
                  <TeamDot team={r.team} pick={pick} />
                </DrillLink>{' '}
                <span className="muted">· {sports.name(r.sportId)}</span>
              </div>
            </td>
            <td>
              <div>{r.parent.fullName}</div>
              <a className="small num" href={`tel:${r.parent.phone}`}>
                {toLocalPhone(r.parent.phone)}
              </a>
            </td>
            <td>
              <div className="num">{date(r.dueDate)}</div>
              <Badge tone="danger">{t('admin.club.drill.days', { count: r.daysLate })}</Badge>
              <div className="small muted">{t('admin.club.drill.installment', { n: r.sequence })}</div>
            </td>
            <td className="num strong">
              {money(r.left)}
              {r.paid > 0 ? <div className="small muted">{t('admin.club.drill.ofAmount', { amount: money(r.amount) })}</div> : null}
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

function TeamsTable({ data, sportId, sort, sports, matches, onDrill, pick }: Common & { data: ClubOverview; sportId?: string; sort?: 'fill' | 'outstanding' }) {
  const { t } = useTranslation();
  const { money } = useLocalized();
  const rows = useMemo(() => {
    const list = data.sports
      .filter((p) => !sportId || p.sport.id === sportId)
      .flatMap((p) => p.teams.map((team) => ({ ...team, sportId: p.sport.id })));
    if (sort === 'fill') list.sort((a, b) => b.fillRate - a.fillRate);
    if (sort === 'outstanding') list.sort((a, b) => b.outstanding - a.outstanding);
    return list;
  }, [data, sportId, sort]);
  const shown = rows.filter((r) => matches(pick(r, 'name'), r.coachName));

  return (
    <>
      <Count shown={shown.length} total={rows.length} />
      <Table empty={shown.length === 0} head={[t('admin.club.team'), t('admin.club.fill'), t('admin.club.drill.payment')]}>
        {shown.map((r) => {
          const players = () => onDrill({ kind: 'players', teamId: r.id, teamName: pick(r, 'name') });
          return (
            <tr key={r.id}>
              <td>
                <DrillLink onClick={players}>
                  <TeamDot team={r} pick={pick} />
                </DrillLink>
                <div className="small muted">
                  {sports.name(r.sportId)}
                  {r.coachName ? ` · ${r.coachName}` : ''}
                </div>
              </td>
              <td style={{ minWidth: 110 }}>
                <DrillLink onClick={players}>
                  <span className="small num">
                    {r.enrolled}/{r.capacity} · {r.fillRate}%
                  </span>
                </DrillLink>
                <ProgressBar value={r.enrolled} max={Math.max(1, r.capacity)} />
              </td>
              <td>
                <div className="small num">{t('admin.club.drill.paidOf', { paid: money(r.collected), billed: money(r.billed) })}</div>
                {r.outstanding > 0 ? (
                  <DrillLink onClick={() => onDrill({ kind: 'players', teamId: r.id, teamName: pick(r, 'name'), owing: true })}>
                    <span className="strong num">{t('admin.club.drill.leftN', { amount: money(r.outstanding) })}</span>
                  </DrillLink>
                ) : (
                  <Badge tone="green">✓ {t('admin.club.drill.paidUp')}</Badge>
                )}
                {r.overdueInstallments > 0 ? (
                  <div style={{ marginTop: 3 }}>
                    <DrillLink onClick={() => onDrill({ kind: 'overdue', teamId: r.id, teamName: pick(r, 'name') })}>
                      <Badge tone="danger">⚠ {t('admin.club.drill.lateN', { amount: money(r.overdueAmount) })}</Badge>
                    </DrillLink>
                  </div>
                ) : null}
              </td>
            </tr>
          );
        })}
      </Table>
    </>
  );
}

function MoneyBreakdown({ data, sportId, onDrill, pick }: Common & { data: ClubOverview; sportId?: string }) {
  const { t } = useTranslation();
  const { money } = useLocalized();
  const pictures = data.sports.filter((p) => !sportId || p.sport.id === sportId);
  return (
    <div className="stack" style={{ gap: 14 }}>
      {pictures.map((p) => (
        <div key={p.sport.id}>
          <div className="row-between" style={{ marginBottom: 6, flexWrap: 'wrap', gap: 6 }}>
            <span className="strong">
              {p.sport.icon} {pick(p.sport, 'name')}
            </span>
            <span className="small num">
              {money(p.money.collected)} / {money(p.money.billed)} · <span className="strong">{p.money.collectionRate}%</span>
            </span>
          </div>
          <ProgressBar value={p.money.collected} max={Math.max(1, p.money.billed)} />
          <div className="row small" style={{ gap: 12, marginTop: 6, flexWrap: 'wrap' }}>
            <DrillLink onClick={() => onDrill({ kind: 'teams', sportId: p.sport.id, sort: 'outstanding' })}>{t('admin.club.drill.byTeam')} ‹</DrillLink>
            <DrillLink onClick={() => onDrill({ kind: 'players', sportId: p.sport.id, owing: true })}>
              {t('admin.club.outstanding')}: {money(p.money.outstanding)} ‹
            </DrillLink>
            {p.money.overdueInstallments > 0 ? (
              <DrillLink onClick={() => onDrill({ kind: 'overdue', sportId: p.sport.id })}>
                {t('admin.club.overdue')}: {money(p.money.overdueAmount)} ‹
              </DrillLink>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}

/// Camps in view (the sport's own and the whole club's), with sign-ups and money.
function CampsTable({ data, sportId, sports, matches }: Common & { data: ClubOverview; sportId?: string }) {
  const { t } = useTranslation();
  const { money, date } = useLocalized();
  const rows = data.camps.filter((c) => !sportId || !c.sportId || c.sportId === sportId);
  const shown = rows.filter((c) => matches(c.nameHe));
  return (
    <>
      <Count shown={shown.length} total={rows.length} />
      <Table empty={shown.length === 0} head={[t('camps.camp'), t('camps.registrations'), t('admin.club.drill.payment')]}>
        {shown.map((c) => (
          <tr key={c.id}>
            <td>
              <div className="strong">
                {CAMP_ICON[c.kind]} {c.nameHe}
              </div>
              <div className="small muted num">
                {date(c.startDate)} – {date(c.endDate)} · {c.sportId ? sports.name(c.sportId) : `🏟️ ${t('camps.wholeClub')}`}
              </div>
            </td>
            <td style={{ minWidth: 120 }}>
              <div className="small num">{t('camps.registeredOf', { registered: c.registered, capacity: c.capacity })}</div>
              <ProgressBar value={c.registered} max={Math.max(1, c.capacity)} />
              {c.pending > 0 ? <Badge tone="warning">{t('camps.pendingN', { count: c.pending })}</Badge> : null}
            </td>
            <td>
              <div className="small num">{t('admin.club.drill.paidOf', { paid: money(c.collected), billed: money(c.billed) })}</div>
              {c.outstanding > 0 ? (
                <div className="strong num">{t('admin.club.drill.leftN', { amount: money(c.outstanding) })}</div>
              ) : (
                <Badge tone="green">✓ {t('admin.club.drill.paidUp')}</Badge>
              )}
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

/// This month's salaries, coach by coach.
function PayrollTable({ data, sportId, sports, matches }: Common & { data: ClubOverview; sportId?: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { money } = useLocalized();
  const rows = data.payroll.rows.filter((r) => !sportId || r.sportIds.includes(sportId));
  const shown = rows.filter((r) => matches(r.fullName));
  return (
    <>
      <div className="row-between" style={{ margin: '0 0 10px', flexWrap: 'wrap', gap: 8 }}>
        <span className="small muted">{monthLabel(data.payroll.month)}</span>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/admin?view=payroll')}>
          💼 {t('payroll.goToPayroll')} ←
        </button>
      </div>
      <Table empty={shown.length === 0} head={[t('admin.club.coach'), t('payroll.hours'), t('payroll.toPay')]}>
        {shown.map((r) => (
          <tr key={r.id}>
            <td>
              <div className="strong">{r.fullName}</div>
              <div className="small muted">
                {r.sportIds.map((id) => sports.get(id)?.icon).join(' ')} · {t('payroll.teamsN', { count: r.teams })}
              </div>
            </td>
            <td className="num">{r.monthHours}</td>
            <td>
              <div className="strong num">{r.rate === null ? '—' : money(r.amount)}</div>
              {r.rate === null ? (
                <Badge tone="warning">{t('payroll.noRate')}</Badge>
              ) : r.status === 'PAID' ? (
                <Badge tone="green">✓ {t('payroll.paidShort')}</Badge>
              ) : (
                <Badge tone="warning">{t('payroll.waiting')}</Badge>
              )}
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}
