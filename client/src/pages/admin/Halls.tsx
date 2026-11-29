import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useLocalized } from '../../hooks/useLocalized';
import { useSport } from '../../hooks/useSport';
import { ConfirmDialog, Empty, ErrorNote, Field, Loading } from '../../components/ui';

/**
 * Halls (אולמות), per sport.
 *
 * A sport's admin sees and keeps their own sport's halls; the super admin
 * sees every sport's, filters by sport, and adds a hall to any of them.
 * Practices and home games pick their place from this list (HallSelect).
 */

export interface Hall {
  id: string;
  sportId: string;
  nameHe: string;
  addressHe: string | null;
  notes: string | null;
  practices: number;
  teams: number;
}

export function AdminHalls() {
  const { t } = useTranslation();
  const { pick } = useLocalized();
  const { sports, sportId: currentSport } = useSport();
  const { isSuperAdmin } = useAuth();
  // Sport pickers only mean something when the club runs more than one sport.
  const multiSport = isSuperAdmin && sports.length > 1;
  const queryClient = useQueryClient();

  const [filter, setFilter] = useState<string>('all');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [newSport, setNewSport] = useState<string>(currentSport ?? '');
  const [editing, setEditing] = useState<{ id: string; name: string; address: string } | null>(null);
  const [removing, setRemoving] = useState<Hall | null>(null);

  const halls = useQuery({ queryKey: ['admin-halls'], queryFn: () => api.get<Hall[]>('/admin/halls') });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-halls'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-club-overview'] });
  };

  const add = useMutation({
    mutationFn: () => api.post('/admin/halls', { nameHe: name.trim(), addressHe: address.trim() || null, ...(isSuperAdmin ? { sportId: newSport || currentSport } : {}) }),
    onSuccess: () => {
      setName('');
      setAddress('');
      refresh();
    },
  });
  const save = useMutation({
    mutationFn: (e: { id: string; name: string; address: string }) => api.patch(`/admin/halls/${e.id}`, { nameHe: e.name.trim(), addressHe: e.address.trim() || null }),
    onSuccess: () => {
      setEditing(null);
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (hall: Hall) => api.delete(`/admin/halls/${hall.id}`),
    onSuccess: () => {
      setRemoving(null);
      refresh();
    },
  });

  if (halls.isLoading) return <Loading />;
  if (halls.isError) return <ErrorNote error={halls.error} />;

  const list = (halls.data ?? []).filter((h) => filter === 'all' || h.sportId === filter);
  const sportOf = (id: string) => sports.find((s) => s.id === id);
  const bySport = multiSport
    ? sports.filter((s) => filter === 'all' || s.id === filter).map((s) => ({ sport: s, halls: list.filter((h) => h.sportId === s.id) }))
    : [{ sport: sportOf(list[0]?.sportId ?? currentSport ?? '') ?? null, halls: list }];

  return (
    <div className="stack">
      <div>
        <h2 style={{ margin: 0 }}>🏟️ {t('halls.title')}</h2>
        <p className="small muted" style={{ margin: '4px 0 0' }}>
          {multiSport ? t('halls.subtitleSuper') : t('halls.subtitle')}
        </p>
      </div>

      {/* Adding a hall — one line. */}
      <div className="card card-tight">
        <div className="hall-add">
          {multiSport ? (
            <Field label={t('halls.sport')}>
              <select className="select" value={newSport} onChange={(e) => setNewSport(e.target.value)}>
                <option value="">—</option>
                {sports.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.icon} {pick(s, 'name')}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Field label={t('halls.name')}>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('halls.namePlaceholder')} />
          </Field>
          <Field label={`${t('halls.address')} (${t('common.optional')})`}>
            <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} />
          </Field>
          <button
            type="button"
            className="btn btn-primary"
            disabled={name.trim().length < 2 || (multiSport && !newSport) || add.isPending}
            onClick={() => add.mutate()}
          >
            + {t('halls.add')}
          </button>
        </div>
        {add.isError ? <ErrorNote error={add.error} /> : null}
      </div>

      {multiSport ? (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className={`child-chip${filter === 'all' ? ' active' : ''}`} onClick={() => setFilter('all')}>
            {t('sports.allSports')} <span className="chip-count">{halls.data?.length ?? 0}</span>
          </button>
          {sports.map((s) => (
            <button key={s.id} type="button" className={`child-chip${filter === s.id ? ' active' : ''}`} onClick={() => setFilter(s.id)}>
              {s.icon} {pick(s, 'name')} <span className="chip-count">{halls.data?.filter((h) => h.sportId === s.id).length ?? 0}</span>
            </button>
          ))}
        </div>
      ) : null}

      {save.isError ? <ErrorNote error={save.error} /> : null}
      {remove.isError ? <ErrorNote error={remove.error} /> : null}

      {bySport.map(({ sport, halls: group }) => (
        <div key={sport?.id ?? 'own'} className="stack" style={{ gap: 8 }}>
          {multiSport && sport ? (
            <div className="strong">
              {sport.icon} {pick(sport, 'name')} <span className="muted num">({group.length})</span>
            </div>
          ) : null}
          {group.length === 0 ? (
            <div className="card card-tight">
              <Empty icon="🏟️" title={t('halls.none')} />
            </div>
          ) : (
            <div className="hall-grid">
              {group.map((hall) =>
                editing?.id === hall.id ? (
                  <div key={hall.id} className="card card-tight stack" style={{ gap: 8 }}>
                    <input className="input" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} autoFocus />
                    <input className="input" value={editing.address} placeholder={t('halls.address')} onChange={(e) => setEditing({ ...editing, address: e.target.value })} />
                    {hall.practices > 0 ? <p className="small muted" style={{ margin: 0 }}>{t('halls.renameNote', { count: hall.practices })}</p> : null}
                    <div className="row" style={{ gap: 6 }}>
                      <button type="button" className="btn btn-primary btn-sm" disabled={editing.name.trim().length < 2 || save.isPending} onClick={() => save.mutate(editing)}>
                        {t('common.save')}
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
                        {t('common.cancel')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div key={hall.id} className="card card-tight hall-card">
                    <div>
                      <div className="strong">📍 {hall.nameHe}</div>
                      {hall.addressHe ? <div className="small muted">{hall.addressHe}</div> : null}
                      <div className="small" style={{ marginTop: 4 }}>
                        {hall.practices > 0 ? t('halls.usage', { practices: hall.practices, teams: hall.teams }) : <span className="muted">{t('halls.unused')}</span>}
                      </div>
                    </div>
                    <div className="row" style={{ gap: 4 }}>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing({ id: hall.id, name: hall.nameHe, address: hall.addressHe ?? '' })}>
                        ✏️ {t('common.edit')}
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" aria-label={t('common.delete')} onClick={() => setRemoving(hall)}>
                        🗑
                      </button>
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      ))}

      {removing ? (
        <ConfirmDialog
          title={t('halls.removeTitle')}
          message={removing.practices > 0 ? t('halls.removeInUse', { name: removing.nameHe, count: removing.practices }) : t('halls.removeConfirm', { name: removing.nameHe })}
          confirmLabel={t('common.delete')}
          cancelLabel={t('common.cancel')}
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate(removing)}
          onCancel={() => setRemoving(null)}
        />
      ) : null}
    </div>
  );
}

/// The hall a practice or home game is held in: the sport's halls, or another place typed in.
export function HallSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  const { sportId } = useSport();
  const halls = useQuery({
    queryKey: ['admin-halls', sportId],
    queryFn: () => api.get<Hall[]>('/admin/halls', sportId ? { sportId } : {}),
  });
  const names = (halls.data ?? []).filter((h) => !sportId || h.sportId === sportId).map((h) => h.nameHe);
  const [typing, setTyping] = useState(false);
  const other = typing || (value !== '' && !names.includes(value) && !halls.isLoading);

  if (other) {
    return (
      <div className="row" style={{ gap: 6 }}>
        <input className="input" value={value} onChange={(e) => onChange(e.target.value)} placeholder={t('halls.otherPlaceholder')} autoFocus={typing} />
        {names.length > 0 ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setTyping(false);
              onChange(names[0]);
            }}
          >
            {t('halls.fromList')}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <select
      className="select"
      value={value}
      onChange={(e) => {
        if (e.target.value === '__other') {
          setTyping(true);
          onChange('');
        } else onChange(e.target.value);
      }}
    >
      <option value="">{t('halls.choose')}</option>
      {names.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
      <option value="__other">{t('halls.other')}</option>
    </select>
  );
}
