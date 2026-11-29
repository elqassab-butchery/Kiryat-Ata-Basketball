import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../context/ToastContext';
import { api } from '../../api/client';
import {
  GRADES,
  type Grade,
  type Group,
  type GroupGender,
  type Paged,
  type PracticeSlot,
  type PricePlan,
  type Season,
  type User,
} from '../../api/types';
import { useLocalized } from '../../hooks/useLocalized';
import { HallSelect } from './Halls';
import { Badge, Empty, ErrorNote, Field, Loading, Modal } from '../../components/ui';

interface GroupForm {
  nameAr: string;
  nameHe: string;
  descriptionAr: string;
  descriptionHe: string;
  grades: Grade[];
  gender: GroupGender;
  capacity: number;
  coachName: string;
  coachPhone: string;
  leagueUrl: string;
  color: string;
  sortOrder: number;
  pricePlanId: string;
  isActive: boolean;
  /// Staff accounts allowed to take this team's register.
  coachIds: string[];
}

const EMPTY_GROUP: GroupForm = {
  nameAr: '',
  nameHe: '',
  descriptionAr: '',
  descriptionHe: '',
  grades: [],
  gender: 'MIXED',
  capacity: 25,
  coachName: '',
  coachPhone: '',
  leagueUrl: '',
  color: '#F79420',
  sortOrder: 99,
  pricePlanId: '',
  isActive: true,
  coachIds: [],
};

interface PracticeForm {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  locationAr: string;
  locationHe: string;
}

const EMPTY_PRACTICE: PracticeForm = {
  dayOfWeek: 0,
  startTime: '17:00',
  endTime: '18:15',
  locationAr: '',
  locationHe: '',
};

export function AdminGroups() {
  const toast = useToast();
  const { t } = useTranslation();
  const { pick, grade, dayName, money } = useLocalized();
  const queryClient = useQueryClient();

  const [editingGroup, setEditingGroup] = useState<Group | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupForm, setGroupForm] = useState<GroupForm>(EMPTY_GROUP);

  const [practiceGroup, setPracticeGroup] = useState<Group | null>(null);
  const [practiceForm, setPracticeForm] = useState<PracticeForm>(EMPTY_PRACTICE);
  const [editingPractice, setEditingPractice] = useState<PracticeSlot | null>(null);

  const [seasonModal, setSeasonModal] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const seasons = useQuery({ queryKey: ['admin-seasons'], queryFn: () => api.get<Season[]>('/admin/seasons') });
  const groups = useQuery({ queryKey: ['admin-groups'], queryFn: () => api.get<Group[]>('/admin/groups') });
  const plans = useQuery({ queryKey: ['admin-plans'], queryFn: () => api.get<PricePlan[]>('/admin/price-plans') });
  // The same list the staff screen edits from the other side — a team's coaches
  // and a coach's teams are one relation, reachable from whichever end suits.
  const staff = useQuery({
    queryKey: ['admin-staff'],
    queryFn: () => api.get<Paged<User>>('/admin/parents', { role: 'ADMIN,COACH', pageSize: 100 }),
  });

  const activeSeason = seasons.data?.find((s) => s.isActive);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-groups'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-seasons'] });
    void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
  };

  const saveGroup = useMutation({
    mutationFn: (payload: GroupForm & { id?: string }) => {
      const body = {
        seasonId: activeSeason?.id,
        nameAr: payload.nameHe,
        nameHe: payload.nameHe,
        descriptionAr: payload.descriptionHe || null,
        descriptionHe: payload.descriptionHe || null,
        grades: payload.grades,
        gender: payload.gender,
        capacity: Number(payload.capacity),
        coachName: payload.coachName || null,
        coachPhone: payload.coachPhone || null,
        leagueUrl: payload.leagueUrl.trim() || null,
        color: payload.color,
        sortOrder: Number(payload.sortOrder),
        pricePlanId: payload.pricePlanId || null,
        isActive: payload.isActive,
        coachIds: payload.coachIds,
      };

      return payload.id ? api.patch<Group>(`/admin/groups/${payload.id}`, body) : api.post<Group>('/admin/groups', body);
    },
    onSuccess: () => {
      invalidate();
      closeGroupModal();
    },
    onError: (err) => setError(err),
  });

  /*
   * Two outcomes behind one endpoint.
   *
   * A team with children enrolled is archived rather than deleted, so their
   * attendance and subscriptions survive. That is right, but the screen used
   * to announce "deleted" either way and then show the team still sitting
   * there, which reads as a bug in the delete rather than a decision about
   * it. The confirmation is chosen from the answer instead of assumed.
   */
  const deleteGroup = useMutation({
    meta: { silent: true },
    mutationFn: (id: string) =>
      api.delete<{ deactivated: boolean; enrolled: number }>(`/admin/groups/${id}`),
    onSuccess: (data) => {
      invalidate();
      if (data.deactivated) toast.warning(t('admin.groups.archivedInstead', { count: data.enrolled }));
      else toast.success(t('common.deleted'));
    },
    onError: (err) => setError(err),
  });

  const savePractice = useMutation({
    mutationFn: (payload: PracticeForm & { id?: string; groupId: string }) => {
      const body = {
        groupId: payload.groupId,
        dayOfWeek: Number(payload.dayOfWeek),
        startTime: payload.startTime,
        endTime: payload.endTime,
        locationAr: payload.locationHe,
        locationHe: payload.locationHe,
      };

      return payload.id ? api.patch(`/admin/practices/${payload.id}`, body) : api.post('/admin/practices', body);
    },
    onSuccess: () => {
      invalidate();
      setEditingPractice(null);
      setPracticeForm(EMPTY_PRACTICE);
    },
    onError: (err) => setError(err),
  });

  const deletePractice = useMutation({
    meta: { successMessage: t('common.deleted') },
    mutationFn: (id: string) => api.delete(`/admin/practices/${id}`),
    onSuccess: invalidate,
    onError: (err) => setError(err),
  });

  const saveSeason = useMutation({
    mutationFn: (payload: Partial<Season> & { id: string }) =>
      api.patch(`/admin/seasons/${payload.id}`, {
        registrationOpen: payload.registrationOpen,
        nameAr: payload.nameHe,
        nameHe: payload.nameHe,
      }),
    onSuccess: () => {
      invalidate();
      setSeasonModal(false);
    },
    onError: (err) => setError(err),
  });

  const openCreateGroup = () => {
    setGroupForm({ ...EMPTY_GROUP, pricePlanId: plans.data?.[0]?.id ?? '' });
    setCreatingGroup(true);
    setEditingGroup(null);
    setError(null);
  };

  const openEditGroup = (group: Group) => {
    setGroupForm({
      nameAr: group.nameAr,
      nameHe: group.nameHe,
      descriptionAr: group.descriptionAr ?? '',
      descriptionHe: group.descriptionHe ?? '',
      grades: group.grades,
      gender: group.gender,
      capacity: group.capacity,
      coachName: group.coachName ?? '',
      coachPhone: group.coachPhone ?? '',
      leagueUrl: group.leagueUrl ?? '',
      coachIds: group.coaches?.map((c) => c.id) ?? [],
      color: group.color,
      sortOrder: group.sortOrder,
      pricePlanId: group.pricePlanId ?? '',
      isActive: group.isActive,
    });
    setEditingGroup(group);
    setCreatingGroup(false);
    setError(null);
  };

  const closeGroupModal = () => {
    setEditingGroup(null);
    setCreatingGroup(false);
    setError(null);
  };

  const toggleGrade = (value: Grade) => {
    setGroupForm((form) => ({
      ...form,
      grades: form.grades.includes(value) ? form.grades.filter((g) => g !== value) : [...form.grades, value],
    }));
  };

  if (groups.isLoading || seasons.isLoading) return <Loading />;

  return (
    <div className="stack">
      {error ? <ErrorNote error={error} /> : null}

      {activeSeason ? (
        <div className="card card-tight">
          <div className="row-between">
            <div>
              <span className="stat-label">{t('admin.season.current')}</span>
              <div className="strong">{pick(activeSeason, 'name')}</div>
            </div>
            <div className="row">
              <Badge tone={activeSeason.registrationOpen ? 'green' : 'danger'}>
                {activeSeason.registrationOpen ? t('admin.season.registrationOpen') : t('home.registrationClosed')}
              </Badge>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSeasonModal(true)}>
                {t('common.edit')}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <ErrorNote error={{ code: 'no_active_season' }} />
      )}

      <div className="row-between">
        <h2>{t('admin.groups.title')}</h2>
        <button type="button" className="btn btn-primary" onClick={openCreateGroup} disabled={!activeSeason}>
          + {t('admin.groups.add')}
        </button>
      </div>

      {groups.data && groups.data.length > 0 ? (
        <div className="grid grid-2">
          {groups.data.map((group) => (
            <article key={group.id} className="group-card">
              <div className="group-stripe" style={{ background: group.color }} />
              <div className="group-body">
                <div className="row-between">
                  <h3>{pick(group, 'name')}</h3>
                  {!group.isActive ? <Badge tone="danger">{t('common.inactive')}</Badge> : null}
                </div>

                <div className="row" style={{ gap: 5 }}>
                  <Badge tone={group.gender === 'MIXED' ? 'neutral' : group.gender === 'MALE' ? 'orange' : 'green'}>
                    {t(`groupGender.${group.gender}`)}
                  </Badge>
                  {group.grades.map((g) => (
                    <Badge key={g}>{grade(g)}</Badge>
                  ))}
                </div>

                <div className="row-between small muted">
                  <span>
                    {t('admin.groups.enrolled')}: {group.enrolledCount ?? 0}/{group.capacity}
                  </span>
                  {group.pricePlan ? <span className="num">{money(group.pricePlan.annualAmount)}</span> : null}
                </div>

                {group.coaches && group.coaches.length > 0 ? (
                  <div className="muted small">
                    {t('admin.groups.coaches')}: {group.coaches.map((c) => c.fullName).join(', ')}
                  </div>
                ) : null}
                {group.coachName ? (
                  <div className="small muted">
                    {t('admin.groups.coachName')}: {group.coachName}
                  </div>
                ) : null}

                <hr className="sep" style={{ margin: '4px 0' }} />

                <div className="stack" style={{ gap: 6 }}>
                  <div className="row-between">
                    <span className="small strong">{t('admin.groups.practices')}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setPracticeGroup(group);
                        setEditingPractice(null);
                        setPracticeForm({
                          ...EMPTY_PRACTICE,
                          locationAr: group.practices?.[0]?.locationAr ?? '',
                          locationHe: group.practices?.[0]?.locationHe ?? '',
                        });
                      }}
                    >
                      + {t('admin.groups.addPractice')}
                    </button>
                  </div>

                  {!group.practices || group.practices.length === 0 ? (
                    <span className="small muted">{t('admin.groups.noPractices')}</span>
                  ) : (
                    group.practices.map((slot) => (
                      <div key={slot.id} className="row-between">
                        <span className="small num">
                          {dayName(slot.dayOfWeek)} {slot.startTime}–{slot.endTime}
                          <span className="muted"> · {pick(slot, 'location')}</span>
                        </span>
                        <div className="row" style={{ gap: 2 }}>
                          <button
                            type="button"
                            className="icon-btn"
                            title={t('common.edit')}
                            onClick={() => {
                              setPracticeGroup(group);
                              setEditingPractice(slot);
                              setPracticeForm({
                                dayOfWeek: slot.dayOfWeek,
                                startTime: slot.startTime,
                                endTime: slot.endTime,
                                locationAr: slot.locationAr,
                                locationHe: slot.locationHe,
                              });
                            }}
                          >
                            ✎
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            title={t('common.delete')}
                            onClick={() => {
                              if (window.confirm(t('common.confirmDelete'))) deletePractice.mutate(slot.id);
                            }}
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="row" style={{ marginTop: 6 }}>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEditGroup(group)}>
                    {t('common.edit')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ color: 'var(--danger)' }}
                    onClick={() => {
                      // Say what will happen before it happens: a team with
                      // children on it cannot be deleted, only archived.
                      const enrolled = group.enrolledCount ?? 0;
                      const question =
                        enrolled > 0
                          ? t('admin.groups.confirmArchive', { count: enrolled })
                          : t('common.confirmDelete');
                      if (window.confirm(question)) deleteGroup.mutate(group.id);
                    }}
                  >
                    {t('common.delete')}
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="card">
          <Empty icon="🏀" title={t('common.noResults')} />
        </div>
      )}

      {/* ---- group editor ---- */}
      {creatingGroup || editingGroup ? (
        <Modal
          title={editingGroup ? t('common.edit') : t('admin.groups.add')}
          onClose={closeGroupModal}
          wide
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={closeGroupModal}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saveGroup.isPending || groupForm.grades.length === 0 || !groupForm.nameHe}
                onClick={() => saveGroup.mutate({ ...groupForm, id: editingGroup?.id })}
              >
                {saveGroup.isPending ? t('common.saving') : t('common.save')}
              </button>
            </>
          }
        >
          <Field label={t('admin.groups.nameHe')}>
            <input
              className="input"
              value={groupForm.nameHe}
              onChange={(e) => setGroupForm({ ...groupForm, nameHe: e.target.value })}
            />
          </Field>

          <Field label={t('admin.groups.grades')}>
            <div className="row" style={{ gap: 6 }}>
              {GRADES.map((g) => (
                <button
                  key={g}
                  type="button"
                  className={`child-chip${groupForm.grades.includes(g) ? ' active' : ''}`}
                  onClick={() => toggleGrade(g)}
                >
                  {grade(g)}
                </button>
              ))}
            </div>
          </Field>

          <div className="grid grid-3" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('admin.groups.gender')}>
              <select
                className="select"
                value={groupForm.gender}
                onChange={(e) => setGroupForm({ ...groupForm, gender: e.target.value as GroupGender })}
              >
                <option value="MIXED">{t('groupGender.MIXED')}</option>
                <option value="MALE">{t('groupGender.MALE')}</option>
                <option value="FEMALE">{t('groupGender.FEMALE')}</option>
              </select>
            </Field>

            <Field label={t('admin.groups.capacity')}>
              <input
                className="input num"
                type="number"
                min={1}
                value={groupForm.capacity}
                onChange={(e) => setGroupForm({ ...groupForm, capacity: Number(e.target.value) })}
              />
            </Field>

            <Field label={t('admin.groups.color')}>
              <input
                className="input"
                type="color"
                value={groupForm.color}
                onChange={(e) => setGroupForm({ ...groupForm, color: e.target.value })}
                style={{ height: 42, padding: 4 }}
              />
            </Field>
          </div>

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('admin.groups.coachName')}>
              <input
                className="input"
                value={groupForm.coachName}
                onChange={(e) => setGroupForm({ ...groupForm, coachName: e.target.value })}
              />
            </Field>
            <Field label={t('admin.groups.coachPhone')}>
              <input
                className="input num"
                dir="ltr"
                value={groupForm.coachPhone}
                onChange={(e) => setGroupForm({ ...groupForm, coachPhone: e.target.value })}
              />
            </Field>
          </div>

          <Field label={t('admin.groups.leagueUrl')} hint={t('admin.groups.leagueUrlHint')}>
            <input
              className="input"
              type="url"
              dir="ltr"
              placeholder="https://ibasketball.co.il/team/..."
              value={groupForm.leagueUrl}
              onChange={(e) => setGroupForm({ ...groupForm, leagueUrl: e.target.value })}
            />
          </Field>

          {/* Distinct from the two fields above, which are free text for the
              public page. These are staff logins, and what they grant is the
              register and the roster behind it. */}
          <Field label={t('admin.groups.coaches')} hint={t('admin.groups.coachesHint')}>
            <div className="stack" style={{ gap: 6 }}>
              {staff.data?.items.length ? (
                staff.data.items.map((person) => (
                  <label key={person.id} className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={groupForm.coachIds.includes(person.id)}
                      onChange={() =>
                        setGroupForm((form) => ({
                          ...form,
                          coachIds: form.coachIds.includes(person.id)
                            ? form.coachIds.filter((id) => id !== person.id)
                            : [...form.coachIds, person.id],
                        }))
                      }
                    />
                    {person.fullName}
                    {person.role === 'ADMIN' ? <Badge tone="orange">{t('admin.staff.roles.ADMIN')}</Badge> : null}
                  </label>
                ))
              ) : (
                <p className="muted small" style={{ margin: 0 }}>
                  {t('admin.groups.noStaff')}
                </p>
              )}
            </div>
          </Field>

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('admin.groups.pricePlan')}>
              <select
                className="select"
                value={groupForm.pricePlanId}
                onChange={(e) => setGroupForm({ ...groupForm, pricePlanId: e.target.value })}
              >
                <option value="">—</option>
                {plans.data?.map((plan) => (
                  <option key={plan.id} value={plan.id}>
                    {pick(plan, 'name')} · {money(plan.annualAmount)}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="#">
              <input
                className="input num"
                type="number"
                value={groupForm.sortOrder}
                onChange={(e) => setGroupForm({ ...groupForm, sortOrder: Number(e.target.value) })}
              />
            </Field>
          </div>

          <Field label={t('admin.groups.descriptionHe')}>
            <textarea
              className="textarea"
              value={groupForm.descriptionHe}
              onChange={(e) => setGroupForm({ ...groupForm, descriptionHe: e.target.value })}
            />
          </Field>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={groupForm.isActive}
              onChange={(e) => setGroupForm({ ...groupForm, isActive: e.target.checked })}
            />
            {t('common.active')}
          </label>
        </Modal>
      ) : null}

      {/* ---- practice slot editor ---- */}
      {practiceGroup ? (
        <Modal
          title={`${t('admin.groups.practices')} — ${pick(practiceGroup, 'name')}`}
          onClose={() => {
            setPracticeGroup(null);
            setEditingPractice(null);
          }}
          footer={
            <>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setPracticeGroup(null);
                  setEditingPractice(null);
                }}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={savePractice.isPending || !practiceForm.locationHe}
                onClick={() =>
                  savePractice.mutate({ ...practiceForm, id: editingPractice?.id, groupId: practiceGroup.id })
                }
              >
                {savePractice.isPending ? t('common.saving') : t('common.save')}
              </button>
            </>
          }
        >
          <div className="grid grid-3" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('admin.groups.day')}>
              <select
                className="select"
                value={practiceForm.dayOfWeek}
                onChange={(e) => setPracticeForm({ ...practiceForm, dayOfWeek: Number(e.target.value) })}
              >
                {[0, 1, 2, 3, 4, 5, 6].map((day) => (
                  <option key={day} value={day}>
                    {dayName(day)}
                  </option>
                ))}
              </select>
            </Field>

            <Field label={t('admin.groups.startTime')}>
              <input
                className="input num"
                type="time"
                value={practiceForm.startTime}
                onChange={(e) => setPracticeForm({ ...practiceForm, startTime: e.target.value })}
              />
            </Field>

            <Field label={t('admin.groups.endTime')}>
              <input
                className="input num"
                type="time"
                value={practiceForm.endTime}
                onChange={(e) => setPracticeForm({ ...practiceForm, endTime: e.target.value })}
              />
            </Field>
          </div>

          <Field label={t('admin.groups.locationHe')}>
            <HallSelect value={practiceForm.locationHe} onChange={(v) => setPracticeForm({ ...practiceForm, locationHe: v })} />
          </Field>
        </Modal>
      ) : null}

      {/* ---- season editor ---- */}
      {seasonModal && activeSeason ? (
        <Modal
          title={t('admin.season.title')}
          onClose={() => setSeasonModal(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setSeasonModal(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  saveSeason.mutate({
                    id: activeSeason.id,
                    nameAr: activeSeason.nameAr,
                    nameHe: activeSeason.nameHe,
                    registrationOpen: !activeSeason.registrationOpen,
                  })
                }
              >
                {activeSeason.registrationOpen ? t('home.registrationClosed') : t('admin.season.registrationOpen')}
              </button>
            </>
          }
        >
          <p className="muted">
            {pick(activeSeason, 'name')} —{' '}
            {activeSeason.registrationOpen ? t('admin.season.registrationOpen') : t('home.registrationClosed')}
          </p>
        </Modal>
      ) : null}
    </div>
  );
}
