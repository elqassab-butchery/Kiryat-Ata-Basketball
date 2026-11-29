import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import { invalidatePeople } from '../../api/invalidate';
import { GRADES, type Child, type Gender, type Grade, type Group, type LinkableChild, type Paged, type User } from '../../api/types';
import { useLocalized, initials } from '../../hooks/useLocalized';
import { Badge, ConfirmDialog, Empty, ErrorNote, Field, Loading, Modal, PencilIcon, PhoneInput, TrashIcon, isValidLocalPhone, toLocalPhone } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { TeamFilter } from '../../components/TeamFilter';
import { ChildLinkPicker } from '../../components/ChildLinkPicker';

type PersonType = 'PARENT' | 'CHILD';

interface InlineChild {
  firstName: string;
  lastName: string;
  gender: Gender;
  grade: Grade;
  /// YYYY-MM-DD, or '' when not known.
  birthDate: string;
  /// The team to put the child on as the family is saved; '' for none yet.
  groupId: string;
}

const EMPTY_INLINE_CHILD: InlineChild = { firstName: '', lastName: '', gender: 'MALE', grade: 'G1', birthDate: '', groupId: '' };

/// One child inside the family editor. `originalGroupId` is what the child was
/// on when the dialog opened, so a team move can be told from an untouched row.
interface EditChild {
  id: string;
  firstName: string;
  lastName: string;
  gender: Gender;
  grade: Grade;
  birthDate: string;
  /// Sent only when changed, so a list that came back without birthdays can
  /// never blank them on save.
  originalBirthDate: string;
  groupId: string;
  originalGroupId: string;
  /// The enrolment already on file, if any — moving one is a different
  /// operation from opening the child's first.
  enrollmentId: string | null;
}

/// A child being added inside the family editor — no id yet, so it is created
/// rather than patched when the dialog is saved.
interface NewChild {
  firstName: string;
  lastName: string;
  gender: Gender;
  grade: Grade;
  birthDate: string;
  groupId: string;
}

const EMPTY_NEW_CHILD: NewChild = { firstName: '', lastName: '', gender: 'MALE', grade: 'G1', birthDate: '', groupId: '' };

interface EditForm {
  id: string;
  fullName: string;
  phone: string;
  secondaryPhone: string;
  email: string;
  children: EditChild[];
  newChildren: NewChild[];
  /// Children already on file, picked in this dialog to join this family.
  linked: LinkableChild[];
}

/// The child editor, reached by the pencil on the הילדים tab.
interface EditChildForm {
  id: string;
  firstName: string;
  lastName: string;
  gender: Gender;
  grade: Grade;
  birthDate: string;
  originalBirthDate: string;
  groupId: string;
  originalGroupId: string;
  enrollmentId: string | null;
  parentId: string;
  /// The family the child opened with, so moving them to another one can be
  /// told from leaving them where they are.
  originalParentId: string;
  parentName: string;
  /// Kept so a rename can be told from leaving the family as it was, and so
  /// moving the child to another family does not resave the old one's name.
  originalParentName: string;
  parentPhone: string;
  /// The child's own login number, in local form. Empty means they have none.
  playerPhone: string;
  originalPlayerPhone: string;
}

/// Every distinct team the family plays on, across all of its children.
function familyTeams(parent: User): NonNullable<Group>[] {
  const teams = new Map<string, Group>();
  for (const child of parent.children ?? []) {
    for (const enrollment of child.enrollments ?? []) {
      if (enrollment.group) teams.set(enrollment.group.id, enrollment.group);
    }
  }
  return [...teams.values()];
}

export function AdminPeople() {
  const { t } = useTranslation();
  const { pick, grade } = useLocalized();
  const queryClient = useQueryClient();
  const toast = useToast();

  /// Which pending write the confirmation dialog is currently guarding.
  const [confirming, setConfirming] = useState<null | 'parent' | 'child'>(null);

  const [view, setView] = useState<'parents' | 'children'>('parents');
  /// "active" is the working list; "deleted" is the recycle bin.
  const [scope, setScope] = useState<'active' | 'deleted'>('active');
  const [removing, setRemoving] = useState<{ kind: 'parent' | 'child'; id: string; name: string } | null>(null);
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [error, setError] = useState<unknown>(null);

  // --- the one "add person" flow: parent (+ optional children) or a single
  // child (found or created for an existing parent) ------------------------
  const [addOpen, setAddOpen] = useState(false);
  const [personType, setPersonType] = useState<PersonType>('PARENT');

  const [parentForm, setParentForm] = useState({
    phone: '',
    secondaryPhone: '',
    fullName: '',
    email: '',
    children: [] as InlineChild[],
    /// Children already on file, to be handed to this family once it exists.
    linked: [] as LinkableChild[],
  });

  /*
   * Which dialog the child picker is collecting for.
   *
   * Attaching a child who is already on file is the common case — the roster
   * was imported before any contact details were, so most families are being
   * joined up to children that already exist. Typing a child in by hand is the
   * exception, and stays available beside it.
   */
  const [linkPickerFor, setLinkPickerFor] = useState<null | 'add' | 'edit'>(null);

  const [childForm, setChildForm] = useState({
    parentId: '',
    parentPhone: '',
    parentLabel: '',
    firstName: '',
    lastName: '',
    gender: 'MALE' as Gender,
    grade: 'G1' as Grade,
    birthDate: '',
    groupId: '',
    plan: 'INSTALLMENTS' as 'FULL' | 'INSTALLMENTS',
  });

  // --- editing a family: the parent's own details plus every child, in one
  // dialog, so a correction never means hopping between tabs ---------------
  const [editing, setEditing] = useState<EditForm | null>(null);

  const openEdit = (parent: User) => {
    setError(null);
    setEditing({
      id: parent.id,
      fullName: parent.fullName,
      phone: toLocalPhone(parent.phone),
      secondaryPhone: toLocalPhone(parent.secondaryPhone),
      email: parent.email ?? '',
      newChildren: [],
      linked: [],
      children: (parent.children ?? []).map((child) => {
        const enrolment = child.enrollments?.find((e) => e.group) ?? null;
        const teamId = enrolment?.group?.id ?? '';
        return {
          id: child.id,
          firstName: child.firstName,
          lastName: child.lastName,
          gender: child.gender,
          grade: child.grade,
          birthDate: child.birthDate?.slice(0, 10) ?? '',
          originalBirthDate: child.birthDate?.slice(0, 10) ?? '',
          groupId: teamId,
          originalGroupId: teamId,
          enrollmentId: enrolment?.id ?? null,
        };
      }),
    });
  };

  const saveEdit = useMutation({
    mutationFn: async () => {
      const form = editing!;

      await api.patch(`/admin/parents/${form.id}`, {
        fullName: form.fullName,
        // Only a complete local number is a number the API will take; a blank
        // second guardian field means "remove it", which is a real edit.
        ...(isValidLocalPhone(form.phone) ? { phone: form.phone } : {}),
        secondaryPhone: isValidLocalPhone(form.secondaryPhone) ? form.secondaryPhone : null,
        email: form.email.trim(),
      });

      for (const child of form.children) {
        await api.patch(`/admin/children/${child.id}`, {
          firstName: child.firstName,
          lastName: child.lastName,
          gender: child.gender,
          grade: child.grade,
          ...(child.birthDate !== child.originalBirthDate ? { birthDate: child.birthDate || null } : {}),
        });

        if (!child.groupId || child.groupId === child.originalGroupId) continue;

        if (child.enrollmentId) {
          // Repoint the enrolment the child already has. Posting a new one
          // instead would leave the old team's subscription standing and bill
          // the family for both.
          await api.patch(`/admin/enrollments/${child.enrollmentId}`, { groupId: child.groupId });
        } else {
          // First team for this child — the subscription and its instalment
          // schedule have to be opened alongside it, or they owe nothing.
          await api.post('/admin/enrollments', {
            childId: child.id,
            groupId: child.groupId,
            status: 'ACTIVE',
            createSubscription: true,
            plan: 'INSTALLMENTS',
          });
        }
      }

      // Children already on file join the family before any new ones are
      // typed in: re-pointing an existing row is the safer of the two, so it
      // should not be blocked by a validation failure on a new one.
      for (const child of form.linked) {
        await api.patch(`/admin/children/${child.id}`, { parentId: form.id });
      }

      // Children added in this dialog are created last, so a failure part way
      // through never leaves a half-named existing child behind.
      for (const draft of form.newChildren) {
        if (!draft.firstName.trim() || !draft.lastName.trim()) continue;

        const created = await api.post<Child>('/admin/children', {
          parentId: form.id,
          firstName: draft.firstName.trim(),
          lastName: draft.lastName.trim(),
          gender: draft.gender,
          grade: draft.grade,
          birthDate: draft.birthDate || null,
        });

        if (draft.groupId) {
          await api.post('/admin/enrollments', {
            childId: created.id,
            groupId: draft.groupId,
            status: 'ACTIVE',
            createSubscription: true,
            plan: 'INSTALLMENTS',
          });
        }
      }
    },
    onSuccess: () => {
      invalidatePeople(queryClient);
      setConfirming(null);
      setEditing(null);
    },
    onError: (err) => {
      setConfirming(null);
      setError(err);
      toast.failure(t('common.saveFailed'));
    },
  });

  // --- editing one child, reached from the הילדים tab --------------------
  const [editingChild, setEditingChild] = useState<EditChildForm | null>(null);
  /// Typed into the child editor to find the family a child really belongs to.
  const [parentSearch, setParentSearch] = useState('');

  const openEditChild = (child: Child) => {
    setError(null);
    const enrolment = (child.enrollments ?? []).find((e) => e.status !== 'CANCELLED' && e.group) ?? null;
    const teamId = enrolment?.group?.id ?? '';
    setEditingChild({
      id: child.id,
      firstName: child.firstName,
      lastName: child.lastName,
      gender: child.gender,
      grade: child.grade,
      birthDate: child.birthDate?.slice(0, 10) ?? '',
      originalBirthDate: child.birthDate?.slice(0, 10) ?? '',
      groupId: teamId,
      originalGroupId: teamId,
      enrollmentId: enrolment?.id ?? null,
      parentId: child.parentId,
      originalParentId: child.parentId,
      parentName: child.parent?.fullName ?? '',
      originalParentName: child.parent?.fullName ?? '',
      parentPhone: child.parent?.phone ?? '',
      playerPhone: toLocalPhone(child.playerAccount?.phone ?? ''),
      originalPlayerPhone: toLocalPhone(child.playerAccount?.phone ?? ''),
    });
    setParentSearch('');
  };

  const saveChild = useMutation({
    mutationFn: async () => {
      const form = editingChild!;

      await api.patch(`/admin/children/${form.id}`, {
        firstName: form.firstName,
        lastName: form.lastName,
        gender: form.gender,
        grade: form.grade,
        ...(form.birthDate !== form.originalBirthDate ? { birthDate: form.birthDate || null } : {}),
        // Only when it actually changed — moving a child to another family is a
        // correction of the same person, not a new one, so their enrolment,
        // subscription and attendance all come along.
        ...(form.parentId !== form.originalParentId ? { parentId: form.parentId } : {}),
        // Only when touched. Sending it unchanged would be harmless but
        // sending an empty string by accident would delete a working login.
        ...(form.playerPhone !== form.originalPlayerPhone ? { playerPhone: form.playerPhone || null } : {}),
      });

      /*
       * The guardian's name, when it was edited and the child stayed in the
       * same family. Skipped on a move: the name in the box then belongs to
       * the family being left, and writing it onto the new one would rename
       * a household that was never being edited.
       */
      if (
        form.parentId === form.originalParentId &&
        form.parentName.trim() &&
        form.parentName.trim() !== form.originalParentName
      ) {
        await api.patch(`/admin/parents/${form.parentId}`, { fullName: form.parentName.trim() });
      }

      if (form.groupId && form.groupId !== form.originalGroupId) {
        if (form.enrollmentId) {
          await api.patch(`/admin/enrollments/${form.enrollmentId}`, { groupId: form.groupId });
        } else {
          await api.post('/admin/enrollments', {
            childId: form.id,
            groupId: form.groupId,
            status: 'ACTIVE',
            createSubscription: true,
            plan: 'INSTALLMENTS',
          });
        }
      }
    },
    onSuccess: () => {
      invalidatePeople(queryClient);
      setConfirming(null);
      setEditingChild(null);
    },
    onError: (err) => {
      setConfirming(null);
      setError(err);
      toast.failure(t('common.saveFailed'));
    },
  });

  /// Jumps from the child editor to the family it belongs to, so the two
  /// directions of the same relationship are both walkable.
  const openParentOfChild = async (parentId: string) => {
    try {
      const parent = await api.get<User>(`/admin/parents/${parentId}`);
      setEditingChild(null);
      openEdit(parent);
    } catch (err) {
      setError(err);
    }
  };

  const groups = useQuery({ queryKey: ['admin-groups'], queryFn: () => api.get<Group[]>('/admin/groups') });

  /// Families matching what was typed into the child editor's move box.
  const parentSearchResults = useQuery({
    queryKey: ['admin-parent-search', parentSearch],
    queryFn: () => api.get<Paged<User>>('/admin/parents', { search: parentSearch, role: 'PARENT', pageSize: 8 }),
    enabled: editingChild !== null && parentSearch.trim().length >= 2,
  });

  const parents = useQuery({
    queryKey: ['admin-parents', search, groupFilter, scope],
    queryFn: () =>
      api.get<Paged<User>>('/admin/parents', {
        search: search || undefined,
        groupId: groupFilter || undefined,
        role: 'PARENT',
        pageSize: 100,
        deleted: scope,
      }),
  });

  // Live search-by-phone for the Child flow's parent picker — a phone number
  // finds a family faster than scrolling every parent's name.
  const parentMatches = useQuery({
    queryKey: ['admin-parent-phone-search', childForm.parentPhone],
    queryFn: () => api.get<Paged<User>>('/admin/parents', { search: childForm.parentPhone, role: 'PARENT', pageSize: 5 }),
    enabled: personType === 'CHILD' && childForm.parentPhone.length >= 3 && !childForm.parentId,
  });

  const children = useQuery({
    queryKey: ['admin-children', search, groupFilter, scope],
    queryFn: () =>
      api.get<Paged<Child>>('/admin/children', {
        search: search || undefined,
        groupId: groupFilter || undefined,
        pageSize: 200,
        deleted: scope,
      }),
    enabled: view === 'children',
  });

  const resetAddForms = () => {
    setParentForm({ phone: '', secondaryPhone: '', fullName: '', email: '', children: [], linked: [] });
    setChildForm({
      parentId: '',
      parentPhone: '',
      parentLabel: '',
      firstName: '',
      lastName: '',
      gender: 'MALE',
      grade: 'G1',
      birthDate: '',
      groupId: '',
      plan: 'INSTALLMENTS',
    });
  };

  // Creates the parent and, in the same call, every child listed alongside
  // them — a family registers in one submission instead of one-by-one.
  const refreshPeople = () => invalidatePeople(queryClient);

  /*
   * Removing someone is reversible.
   *
   * Nothing is erased — a family's payments are the club's financial record —
   * so this only marks them, and the "deleted" list hands them back.
   */
  const removePerson = useMutation({
    meta: { successMessage: t('admin.people.removed') },
    mutationFn: () =>
      removing!.kind === 'parent'
        ? api.delete(`/admin/parents/${removing!.id}`)
        : api.delete(`/admin/children/${removing!.id}`),
    onSuccess: () => {
      refreshPeople();
      setRemoving(null);
    },
    onError: (err) => {
      setError(err);
      toast.failure(t('common.deleteFailed'));
      setRemoving(null);
    },
  });

  const restorePerson = useMutation({
    meta: { successMessage: t('admin.people.restored') },
    mutationFn: (target: { kind: 'parent' | 'child'; id: string }) =>
      target.kind === 'parent'
        ? api.post(`/admin/parents/${target.id}/restore`, {})
        : api.post(`/admin/children/${target.id}/restore`, {}),
    onSuccess: () => {
      refreshPeople();
    },
    onError: (err) => {
      setError(err);
      toast.failure(t('common.saveFailed'));
    },
  });

  const createParent = useMutation({
    meta: { successMessage: t('admin.people.parentAdded') },
    mutationFn: async () => {
      const parent = await api.post<User>('/admin/parents', {
        phone: parentForm.phone,
        secondaryPhone: parentForm.secondaryPhone || undefined,
        fullName: parentForm.fullName,
        email: parentForm.email.trim() || undefined,
        role: 'PARENT',
        children: parentForm.children
          .filter((c) => c.firstName.trim() && c.lastName.trim())
          .map(({ groupId, birthDate, ...c }) => ({ ...c, birthDate: birthDate || null, groupId: groupId || undefined })),
      });

      // Only now can the children already on file be re-pointed: the family
      // has to exist before anything can belong to it.
      for (const child of parentForm.linked) {
        await api.patch(`/admin/children/${child.id}`, { parentId: parent.id });
      }

      return parent;
    },
    onSuccess: () => {
      invalidatePeople(queryClient);
      setAddOpen(false);
      resetAddForms();
    },
    onError: (err) => {
      setError(err);
      toast.failure(t('common.saveFailed'));
    },
  });


  // Creates the child and, when a group is chosen, enrols them in one step —
  // which is how the admin registers a family that walked into the gym.
  const createChild = useMutation({
    meta: { successMessage: t('admin.people.childAdded') },
    mutationFn: async () => {
      const child = await api.post<Child>('/admin/children', {
        parentId: childForm.parentId,
        firstName: childForm.firstName,
        lastName: childForm.lastName,
        gender: childForm.gender,
        grade: childForm.grade,
        birthDate: childForm.birthDate || null,
      });

      if (childForm.groupId) {
        // createSubscription opens the instalment schedule too — without it the
        // child is enrolled but owes nothing, so no payment can be recorded.
        await api.post('/admin/enrollments', {
          childId: child.id,
          groupId: childForm.groupId,
          status: 'ACTIVE',
          createSubscription: true,
          plan: childForm.plan,
        });
      }

      return child;
    },
    onSuccess: () => {
      invalidatePeople(queryClient);
      setAddOpen(false);
      resetAddForms();
    },
    onError: (err) => {
      setError(err);
      toast.failure(t('common.saveFailed'));
    },
  });

  return (
    <div className="stack">
      {error ? <ErrorNote error={error} /> : null}

      <div className="row-between">
        <div className="tabs" style={{ border: 0, margin: 0 }}>
          <button type="button" className={`tab${view === 'parents' ? ' active' : ''}`} onClick={() => setView('parents')}>
            {t('admin.people.parents')}
          </button>
          <button type="button" className={`tab${view === 'children' ? ' active' : ''}`} onClick={() => setView('children')}>
            {t('admin.people.children')}
          </button>
        </div>

        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => {
            setError(null);
            setPersonType(view === 'parents' ? 'PARENT' : 'CHILD');
            resetAddForms();
            setAddOpen(true);
          }}
        >
          + {t('admin.people.addPerson')}
        </button>
      </div>

      <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
        <input
          className="input"
          style={{ maxWidth: 320 }}
          placeholder={t('admin.people.searchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        {/* The recycle bin. Deleting never erases, so this is where anything
            removed can be found and put back. */}
        <div className="row paid-filter" role="group" style={{ gap: 6 }}>
          {(['active', 'deleted'] as const).map((option) => (
            <button
              key={option}
              type="button"
              className={`child-chip${scope === option ? ' active' : ''}`}
              aria-pressed={scope === option}
              onClick={() => setScope(option)}
            >
              {t(`admin.people.scope.${option}`)}
            </button>
          ))}
        </div>
      </div>

      {/* Scopes either list to one team — a family counts as on the team when
          any of its children plays there. */}
      <TeamFilter teams={groups.data ?? []} selectedId={groupFilter || null} onSelect={(id) => setGroupFilter(id ?? '')} />

      {view === 'parents' ? (
        parents.isLoading ? (
          <Loading />
        ) : parents.data && parents.data.items.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('common.name')}</th>
                  <th>{t('common.phone')}</th>
                  {/* Naming the team on every row is noise once the list is
                      already scoped to one team. */}
                  {groupFilter ? null : <th>{t('admin.changes.group')}</th>}
                  <th>{t('admin.people.children')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {parents.data.items.map((parent) => (
                  <tr key={parent.id}>
                    <td>
                      <div className="row" style={{ gap: 8 }}>
                        <span className="avatar">{initials(parent.fullName)}</span>
                        {parent.fullName}
                      </div>
                    </td>
                    <td className="num" dir="ltr">
                      {toLocalPhone(parent.phone)}
                    </td>
                    {groupFilter ? null : (
                      <td style={{ minWidth: 150 }}>
                        {(() => {
                          // One chip per team the family is on, however many
                          // children share it.
                          const teams = familyTeams(parent);
                          if (teams.length === 0) return <span className="small muted">{t('admin.people.noTeam')}</span>;

                          return (
                            <div className="stack" style={{ gap: 4 }}>
                              {teams.map((team) => (
                                <span key={team.id} className="row small" style={{ gap: 5 }}>
                                  <span className="dot" style={{ background: team.color }} />
                                  {pick(team, 'name')}
                                </span>
                              ))}
                            </div>
                          );
                        })()}
                      </td>
                    )}
                    <td style={{ minWidth: 160 }}>
                      {parent.children && parent.children.length > 0 ? (
                        <div className="stack" style={{ gap: 4 }}>
                          {parent.children.map((child) => (
                            <div key={child.id} className="row" style={{ gap: 7 }}>
                              <span className="small strong">
                                {child.firstName} {child.lastName}
                              </span>
                              <span className="small muted">{grade(child.grade)}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="small muted">{t('admin.people.noChildrenLinked')}</span>
                      )}
                    </td>
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        {scope === 'deleted' ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={restorePerson.isPending}
                            onClick={() => restorePerson.mutate({ kind: 'parent', id: parent.id })}
                          >
                            {t('admin.people.restore')}
                          </button>
                        ) : (
                          <>
                            <Link to={`/admin/family/${parent.id}`} className="btn btn-ghost btn-sm">
                              {t('admin.finance.familyReceipts')}
                            </Link>
                            <button
                              type="button"
                              className="icon-btn"
                              title={t('admin.people.editParent')}
                              aria-label={t('admin.people.editParent')}
                              onClick={() => openEdit(parent)}
                            >
                              <PencilIcon />
                            </button>
                            <button
                              type="button"
                              className="icon-btn danger"
                              title={t('common.delete')}
                              aria-label={t('common.delete')}
                              onClick={() =>
                                setRemoving({ kind: 'parent', id: parent.id, name: parent.fullName })
                              }
                            >
                              <TrashIcon />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card">
            <Empty icon="👥" title={t('common.noResults')} />
          </div>
        )
      ) : children.isLoading ? (
        <Loading />
      ) : children.data && children.data.items.length > 0 ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('common.name')}</th>
                <th>{t('children.grade')}</th>
                <th>{t('children.gender')}</th>
                <th>{t('admin.people.parent')}</th>
                {groupFilter ? null : <th>{t('admin.changes.group')}</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {children.data.items.map((child) => {
                const enrollments = (child.enrollments ?? []).filter((e) => e.status !== 'CANCELLED');

                return (
                  <tr key={child.id}>
                    <td>
                      <div className="row" style={{ gap: 8 }}>
                        <span className="avatar">{initials(child.firstName, child.lastName)}</span>
                        {child.firstName} {child.lastName}
                      </div>
                    </td>
                    <td>{grade(child.grade)}</td>
                    <td>{child.gender === 'MALE' ? t('children.male') : t('children.female')}</td>
                    <td>
                      <div className="small">
                        {child.parent?.fullName}
                        <div className="muted num" dir="ltr">
                          {toLocalPhone(child.parent?.phone)}
                        </div>
                      </div>
                    </td>
                    {groupFilter ? null : (
                      <td>
                        <div className="row" style={{ gap: 5 }}>
                          {enrollments.length === 0 ? (
                            <span className="muted small">{t('children.noEnrollment')}</span>
                          ) : (
                            enrollments.map((enrollment) => (
                              <Badge key={enrollment.id} tone={enrollment.status === 'ACTIVE' ? 'green' : 'orange'}>
                                {pick(enrollment.group, 'name')}
                              </Badge>
                            ))
                          )}
                        </div>
                      </td>
                    )}
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        {scope === 'deleted' ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={restorePerson.isPending}
                            onClick={() => restorePerson.mutate({ kind: 'child', id: child.id })}
                          >
                            {t('admin.people.restore')}
                          </button>
                        ) : (
                          <>
                            <Link
                              to={`/admin/family/${child.parentId}?child=${child.id}`}
                              className="btn btn-ghost btn-sm"
                            >
                              {t('admin.finance.familyReceipts')}
                            </Link>
                            <button
                              type="button"
                              className="icon-btn"
                              title={t('admin.people.editChild')}
                              aria-label={t('admin.people.editChild')}
                              onClick={() => openEditChild(child)}
                            >
                              <PencilIcon />
                            </button>
                            <button
                              type="button"
                              className="icon-btn danger"
                              title={t('common.delete')}
                              aria-label={t('common.delete')}
                              onClick={() =>
                                setRemoving({
                                  kind: 'child',
                                  id: child.id,
                                  name: `${child.firstName} ${child.lastName}`,
                                })
                              }
                            >
                              <TrashIcon />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="card">
          <Empty icon="👦" title={t('common.noResults')} />
        </div>
      )}

      {removing ? (
        <ConfirmDialog
          title={t('admin.people.removeTitle')}
          message={t('admin.people.removeBody', { name: removing.name })}
          confirmLabel={t('common.delete')}
          cancelLabel={t('common.cancel')}
          danger
          busy={removePerson.isPending}
          onConfirm={() => removePerson.mutate()}
          onCancel={() => setRemoving(null)}
        />
      ) : null}

      {addOpen ? (
        <Modal
          title={t('admin.people.addPerson')}
          onClose={() => setAddOpen(false)}
          wide
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setAddOpen(false)}>
                {t('common.cancel')}
              </button>
              {personType === 'PARENT' ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={createParent.isPending || parentForm.fullName.trim().length < 2 || !isValidLocalPhone(parentForm.phone)}
                  onClick={() => createParent.mutate()}
                >
                  {createParent.isPending ? t('common.saving') : t('common.save')}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={
                    createChild.isPending ||
                    !childForm.parentId ||
                    childForm.firstName.trim().length < 2 ||
                    childForm.lastName.trim().length < 2
                  }
                  onClick={() => createChild.mutate()}
                >
                  {createChild.isPending ? t('common.saving') : t('common.save')}
                </button>
              )}
            </>
          }
        >
          <div className="tabs" style={{ border: 0, margin: '0 0 14px' }}>
            <button type="button" className={`tab${personType === 'PARENT' ? ' active' : ''}`} onClick={() => setPersonType('PARENT')}>
              {t('admin.people.parentType')}
            </button>
            <button type="button" className={`tab${personType === 'CHILD' ? ' active' : ''}`} onClick={() => setPersonType('CHILD')}>
              {t('admin.people.childType')}
            </button>
          </div>

          {personType === 'PARENT' ? (
            <>
              <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
                <Field label={t('common.name')}>
                  <input
                    className="input"
                    value={parentForm.fullName}
                    onChange={(e) => setParentForm({ ...parentForm, fullName: e.target.value })}
                  />
                </Field>
                <Field label={t('common.phone')}>
                  <PhoneInput value={parentForm.phone} onChange={(phone) => setParentForm({ ...parentForm, phone })} />
                </Field>
              </div>

              <Field label={t('admin.people.secondaryPhone')} hint={t('admin.people.secondaryPhoneHint')}>
                <PhoneInput
                  value={parentForm.secondaryPhone}
                  onChange={(phone) => setParentForm({ ...parentForm, secondaryPhone: phone })}
                />
              </Field>

              <Field label={t('common.email')} hint={t('admin.people.emailHint')}>
                <input
                  className="input"
                  type="email"
                  multiple
                  dir="ltr"
                  value={parentForm.email}
                  onChange={(e) => setParentForm({ ...parentForm, email: e.target.value })}
                />
              </Field>

              <hr className="sep" />

              <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <strong>{t('admin.people.childrenSection')}</strong>
                <span className="row" style={{ gap: 6 }}>
                  {/* Linking comes first and carries the emphasis: the child is
                      usually already on file, imported long before the family's
                      phone number was known. */}
                  <button type="button" className="btn btn-sm" onClick={() => setLinkPickerFor('add')}>
                    + {t('admin.people.linkExistingChild')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setParentForm((f) => ({ ...f, children: [...f.children, EMPTY_INLINE_CHILD] }))}
                  >
                    + {t('admin.people.addNewChild')}
                  </button>
                </span>
              </div>

              {/* Children already on file, waiting for this family to be saved. */}
              {parentForm.linked.length > 0 ? (
                <div className="stack" style={{ gap: 6, marginTop: 8 }}>
                  {parentForm.linked.map((child) => (
                    <div key={child.id} className="card card-tight row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <span className="stack" style={{ gap: 2 }}>
                        <strong>
                          {child.firstName} {child.lastName}
                          <span className="small muted"> · {grade(child.grade)}</span>
                        </strong>
                        {child.hasRealParent ? (
                          <span className="small" style={{ color: 'var(--danger-ink)' }}>
                            ⚠ {t('admin.people.movingFromFamily', { name: child.parent.fullName })}
                          </span>
                        ) : (
                          <span className="small muted">{t('admin.people.noFamilyYet')}</span>
                        )}
                      </span>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={t('common.cancel')}
                        onClick={() =>
                          setParentForm((f) => ({ ...f, linked: f.linked.filter((c) => c.id !== child.id) }))
                        }
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}

              {parentForm.children.length === 0 ? (
                parentForm.linked.length === 0 ? (
                  <p className="muted small">{t('admin.people.noChildrenYetHint')}</p>
                ) : null
              ) : (
                <div className="stack" style={{ gap: 8, marginTop: 8 }}>
                  {parentForm.children.map((child, idx) => (
                    <div key={idx} className="card" style={{ padding: 10 }}>
                      <div className="row-between">
                        <span className="small muted">
                          {t('children.title')} {idx + 1}
                        </span>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => setParentForm((f) => ({ ...f, children: f.children.filter((_, i) => i !== idx) }))}
                        >
                          ✕
                        </button>
                      </div>

                      <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
                        <Field label={t('children.firstName')}>
                          <input
                            className="input"
                            value={child.firstName}
                            onChange={(e) =>
                              setParentForm((f) => ({
                                ...f,
                                children: f.children.map((c, i) => (i === idx ? { ...c, firstName: e.target.value } : c)),
                              }))
                            }
                          />
                        </Field>
                        <Field label={t('children.lastName')}>
                          <input
                            className="input"
                            value={child.lastName}
                            onChange={(e) =>
                              setParentForm((f) => ({
                                ...f,
                                children: f.children.map((c, i) => (i === idx ? { ...c, lastName: e.target.value } : c)),
                              }))
                            }
                          />
                        </Field>
                      </div>

                      <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
                        <Field label={t('children.grade')}>
                          <select
                            className="select"
                            value={child.grade}
                            onChange={(e) =>
                              setParentForm((f) => ({
                                ...f,
                                children: f.children.map((c, i) =>
                                  i === idx ? { ...c, grade: e.target.value as Grade } : c
                                ),
                              }))
                            }
                          >
                            {GRADES.map((g) => (
                              <option key={g} value={g}>
                                {grade(g)}
                              </option>
                            ))}
                          </select>
                        </Field>
                        <Field label={t('children.gender')}>
                          <select
                            className="select"
                            value={child.gender}
                            onChange={(e) =>
                              setParentForm((f) => ({
                                ...f,
                                children: f.children.map((c, i) =>
                                  i === idx ? { ...c, gender: e.target.value as Gender } : c
                                ),
                              }))
                            }
                          >
                            <option value="MALE">{t('children.male')}</option>
                            <option value="FEMALE">{t('children.female')}</option>
                          </select>
                        </Field>
                      </div>

                <Field label={`${t('children.birthDate')} (${t('common.optional')})`}>
                  <input className="input num" type="date" value={child.birthDate} onChange={(e) => setParentForm((f) => ({ ...f, children: f.children.map((c, i) => (i === idx ? { ...c, birthDate: e.target.value } : c)) }))} />
                </Field>

                      {/* Any active team — the admin decides, whatever the child's grade. */}
                      <Field label={`${t('admin.changes.group')} (${t('common.optional')})`}>
                        <select
                          className="select"
                          value={child.groupId}
                          onChange={(e) =>
                            setParentForm((f) => ({
                              ...f,
                              children: f.children.map((c, i) => (i === idx ? { ...c, groupId: e.target.value } : c)),
                            }))
                          }
                        >
                          <option value="">{t('admin.people.noTeam')}</option>
                          {groups.data
                            ?.filter((group) => group.isActive)
                            .map((group) => (
                              <option key={group.id} value={group.id}>
                                {pick(group, 'name')} ({group.enrolledCount ?? 0}/{group.capacity})
                              </option>
                            ))}
                        </select>
                      </Field>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              <Field label={t('admin.people.parentPhoneSearch')} hint={t('admin.people.parentPhoneSearchHint')}>
                <PhoneInput
                  value={childForm.parentPhone}
                  onChange={(phone) => setChildForm({ ...childForm, parentPhone: phone, parentId: '', parentLabel: '' })}
                />
              </Field>

              {childForm.parentId ? (
                <Badge tone="green">{childForm.parentLabel}</Badge>
              ) : childForm.parentPhone.length >= 3 ? (
                parentMatches.data && parentMatches.data.items.length > 0 ? (
                  <div className="stack" style={{ gap: 4 }}>
                    {parentMatches.data.items.map((match) => (
                      <button
                        key={match.id}
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ justifyContent: 'flex-start' }}
                        onClick={() =>
                          setChildForm({
                            ...childForm,
                            parentId: match.id,
                            parentLabel: `${match.fullName} · ${toLocalPhone(match.phone)}`,
                          })
                        }
                      >
                        {match.fullName} · {toLocalPhone(match.phone)}
                      </button>
                    ))}
                  </div>
                ) : isValidLocalPhone(childForm.parentPhone) ? (
                  <div className="small" style={{ color: 'var(--danger)' }}>
                    {t('admin.people.noParentFound')}{' '}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setParentForm((f) => ({ ...f, phone: childForm.parentPhone }));
                        setPersonType('PARENT');
                      }}
                    >
                      {t('admin.people.switchToParent')}
                    </button>
                  </div>
                ) : null
              ) : null}

              <hr className="sep" />

              <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
                <Field label={t('children.firstName')}>
                  <input
                    className="input"
                    value={childForm.firstName}
                    onChange={(e) => setChildForm({ ...childForm, firstName: e.target.value })}
                  />
                </Field>
                <Field label={t('children.lastName')}>
                  <input
                    className="input"
                    value={childForm.lastName}
                    onChange={(e) => setChildForm({ ...childForm, lastName: e.target.value })}
                  />
                </Field>
              </div>

              <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
                <Field label={t('children.grade')}>
                  <select
                    className="select"
                    value={childForm.grade}
                    onChange={(e) => setChildForm({ ...childForm, grade: e.target.value as Grade })}
                  >
                    {GRADES.map((g) => (
                      <option key={g} value={g}>
                        {grade(g)}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field label={t('children.gender')}>
                  <select
                    className="select"
                    value={childForm.gender}
                    onChange={(e) => setChildForm({ ...childForm, gender: e.target.value as Gender })}
                  >
                    <option value="MALE">{t('children.male')}</option>
                    <option value="FEMALE">{t('children.female')}</option>
                  </select>
                </Field>
              </div>

                <Field label={`${t('children.birthDate')} (${t('common.optional')})`}>
                  <input className="input num" type="date" value={childForm.birthDate} onChange={(e) => setChildForm({ ...childForm, birthDate: e.target.value })} />
                </Field>

              {/* Only groups that actually accept this grade and gender are offered,
                  so the admin cannot create an enrolment the API would reject. */}
              <Field label={t('admin.changes.group')} hint={t('common.optional')}>
                <select
                  className="select"
                  value={childForm.groupId}
                  onChange={(e) => setChildForm({ ...childForm, groupId: e.target.value })}
                >
                  <option value="">—</option>
                  {groups.data
                    ?.filter((g) => g.isActive)
                    .map((group) => (
                      <option key={group.id} value={group.id}>
                        {pick(group, 'name')} ({group.enrolledCount ?? 0}/{group.capacity})
                      </option>
                    ))}
                </select>
              </Field>

              {childForm.groupId ? (
                <Field label={t('enroll.paymentPlan')}>
                  <select
                    className="select"
                    value={childForm.plan}
                    onChange={(e) => setChildForm({ ...childForm, plan: e.target.value as 'FULL' | 'INSTALLMENTS' })}
                  >
                    <option value="INSTALLMENTS">{t('enroll.planInstallments')}</option>
                    <option value="FULL">{t('enroll.planFull')}</option>
                  </select>
                </Field>
              ) : null}
            </>
          )}
        </Modal>
      ) : null}

      {editing ? (
        <Modal
          title={t('admin.people.editParent')}
          wide
          onClose={() => setEditing(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  saveEdit.isPending ||
                  editing.fullName.trim().length < 2 ||
                  !isValidLocalPhone(editing.phone) ||
                  (editing.secondaryPhone.length > 0 && !isValidLocalPhone(editing.secondaryPhone)) ||
                  editing.children.some((c) => c.firstName.trim().length < 2 || c.lastName.trim().length < 2) ||
                  editing.newChildren.some(
                    (c) =>
                      (c.firstName.trim().length > 0 || c.lastName.trim().length > 0) &&
                      (c.firstName.trim().length < 2 || c.lastName.trim().length < 2)
                  )
                }
                onClick={() => setConfirming('parent')}
              >
                {saveEdit.isPending ? t('common.saving') : t('common.save')}
              </button>
            </>
          }
        >
          <Field label={t('common.name')}>
            <input
              className="input"
              value={editing.fullName}
              onChange={(e) => setEditing({ ...editing, fullName: e.target.value })}
            />
          </Field>

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('common.phone')}>
              <PhoneInput value={editing.phone} onChange={(phone) => setEditing({ ...editing, phone })} />
            </Field>

            <Field label={t('admin.people.secondaryPhone')} hint={t('admin.people.secondaryPhoneHint')}>
              <PhoneInput
                value={editing.secondaryPhone}
                onChange={(secondaryPhone) => setEditing({ ...editing, secondaryPhone })}
              />
            </Field>
          </div>

          <Field label={t('common.email')} hint={t('admin.people.emailHint')}>
            <input
              className="input"
              type="email"
              multiple
              dir="ltr"
              value={editing.email}
              onChange={(e) => setEditing({ ...editing, email: e.target.value })}
            />
          </Field>

          <hr className="sep" />

          <div className="card-head row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
            <span className="card-title">{t('admin.people.childrenSection')}</span>
            <button type="button" className="btn btn-sm" onClick={() => setLinkPickerFor('edit')}>
              + {t('admin.people.linkExistingChild')}
            </button>
          </div>

          {/* Picked in this dialog, applied on save. */}
          {editing.linked.length > 0 ? (
            <div className="stack" style={{ gap: 6, marginBottom: 12 }}>
              {editing.linked.map((child) => (
                <div key={child.id} className="card card-tight row-between" style={{ flexWrap: 'wrap', gap: 6, borderColor: 'var(--brand)' }}>
                  <span className="stack" style={{ gap: 2 }}>
                    <strong>
                      {child.firstName} {child.lastName}
                      <span className="small muted"> · {grade(child.grade)}</span>
                    </strong>
                    {child.hasRealParent ? (
                      <span className="small" style={{ color: 'var(--danger-ink)' }}>
                        ⚠ {t('admin.people.movingFromFamily', { name: child.parent.fullName })}
                      </span>
                    ) : (
                      <span className="small muted">{t('admin.people.noFamilyYet')}</span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('common.cancel')}
                    onClick={() => setEditing({ ...editing, linked: editing.linked.filter((c) => c.id !== child.id) })}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          {editing.children.length === 0 ? (
            editing.linked.length === 0 ? (
              <p className="muted small">{t('admin.people.noChildrenLinkedHint')}</p>
            ) : null
          ) : (
            <div className="stack" style={{ gap: 14 }}>
              {editing.children.map((child, idx) => {
                const update = (patch: Partial<EditChild>) =>
                  setEditing({
                    ...editing,
                    children: editing.children.map((c, i) => (i === idx ? { ...c, ...patch } : c)),
                  });

                return (
                  <div key={child.id} className="card card-tight">
                    <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
                      <Field label={t('children.firstName')}>
                        <input
                          className="input"
                          value={child.firstName}
                          onChange={(e) => update({ firstName: e.target.value })}
                        />
                      </Field>
                      <Field label={t('children.lastName')}>
                        <input
                          className="input"
                          value={child.lastName}
                          onChange={(e) => update({ lastName: e.target.value })}
                        />
                      </Field>
                    </div>

                    <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
                      <Field label={t('children.grade')}>
                        <select
                          className="select"
                          value={child.grade}
                          onChange={(e) => update({ grade: e.target.value as Grade })}
                        >
                          {GRADES.map((g) => (
                            <option key={g} value={g}>
                              {grade(g)}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label={t('children.gender')}>
                        <select
                          className="select"
                          value={child.gender}
                          onChange={(e) => update({ gender: e.target.value as Gender })}
                        >
                          <option value="MALE">{t('children.male')}</option>
                          <option value="FEMALE">{t('children.female')}</option>
                        </select>
                      </Field>
                    </div>

                <Field label={`${t('children.birthDate')} (${t('common.optional')})`}>
                  <input className="input num" type="date" value={child.birthDate} onChange={(e) => update({ birthDate: e.target.value })} />
                </Field>

                    <Field
                      label={t('admin.changes.group')}
                      hint={child.groupId !== child.originalGroupId ? t('admin.people.teamChangeHint') : undefined}
                    >
                      <select
                        className="select"
                        value={child.groupId}
                        onChange={(e) => update({ groupId: e.target.value })}
                      >
                        {child.originalGroupId ? null : <option value="">{t('admin.people.noTeam')}</option>}
                        {groups.data
                          ?.filter(
                            (group) =>
                              // Every active team: the admin may place a child
                              // on any of them, whatever the grade. The team
                              // they are already on stays listed even if it has
                              // since been switched off.
                              group.id === child.originalGroupId ||
                              group.isActive
                          )
                          .map((group) => (
                            <option key={group.id} value={group.id}>
                              {pick(group, 'name')} ({group.enrolledCount ?? 0}/{group.capacity})
                            </option>
                          ))}
                      </select>
                    </Field>
                  </div>
                );
              })}
            </div>
          )}

          {/* Adding a sibling here saves a trip to the הילדים tab and its
              separate parent lookup — the family is already on screen. */}
          {editing.newChildren.map((draft, idx) => {
            const update = (patch: Partial<NewChild>) =>
              setEditing({
                ...editing,
                newChildren: editing.newChildren.map((c, i) => (i === idx ? { ...c, ...patch } : c)),
              });

            return (
              <div key={`new-${idx}`} className="card card-tight" style={{ marginTop: 14, borderColor: 'var(--brand)' }}>
                <div className="row-between" style={{ marginBottom: 8 }}>
                  <Badge tone="orange">{t('admin.people.newChild')}</Badge>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ color: 'var(--danger)' }}
                    onClick={() =>
                      setEditing({ ...editing, newChildren: editing.newChildren.filter((_, i) => i !== idx) })
                    }
                  >
                    {t('common.delete')}
                  </button>
                </div>

                <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
                  <Field label={t('children.firstName')}>
                    <input
                      className="input"
                      value={draft.firstName}
                      onChange={(e) => update({ firstName: e.target.value })}
                    />
                  </Field>
                  <Field label={t('children.lastName')}>
                    <input
                      className="input"
                      value={draft.lastName}
                      onChange={(e) => update({ lastName: e.target.value })}
                    />
                  </Field>
                </div>

                <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
                  <Field label={t('children.grade')}>
                    <select
                      className="select"
                      value={draft.grade}
                      onChange={(e) => update({ grade: e.target.value as Grade })}
                    >
                      {GRADES.map((g) => (
                        <option key={g} value={g}>
                          {grade(g)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={t('children.gender')}>
                    <select
                      className="select"
                      value={draft.gender}
                      onChange={(e) => update({ gender: e.target.value as Gender })}
                    >
                      <option value="MALE">{t('children.male')}</option>
                      <option value="FEMALE">{t('children.female')}</option>
                    </select>
                  </Field>
                </div>

                <Field label={`${t('children.birthDate')} (${t('common.optional')})`}>
                  <input className="input num" type="date" value={draft.birthDate} onChange={(e) => update({ birthDate: e.target.value })} />
                </Field>

                <Field label={`${t('admin.changes.group')} (${t('common.optional')})`}>
                  <select className="select" value={draft.groupId} onChange={(e) => update({ groupId: e.target.value })}>
                    <option value="">{t('admin.people.noTeam')}</option>
                    {groups.data
                      ?.filter((group) => group.isActive)
                      .map((group) => (
                        <option key={group.id} value={group.id}>
                          {pick(group, 'name')} ({group.enrolledCount ?? 0}/{group.capacity})
                        </option>
                      ))}
                  </select>
                </Field>
              </div>
            );
          })}

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ marginTop: 12 }}
            onClick={() => setEditing({ ...editing, newChildren: [...editing.newChildren, { ...EMPTY_NEW_CHILD }] })}
          >
            + {t('admin.people.addChildToFamily')}
          </button>
        </Modal>
      ) : null}

      {linkPickerFor ? (
        <ChildLinkPicker
          // Nothing already chosen, and nobody already in this family: both
          // would be a no-op, and offering them invites a pointless round trip.
          excludeIds={
            linkPickerFor === 'add'
              ? parentForm.linked.map((c) => c.id)
              : [...(editing?.linked ?? []).map((c) => c.id), ...(editing?.children ?? []).map((c) => c.id)]
          }
          onPick={(child) => {
            if (linkPickerFor === 'add') setParentForm((f) => ({ ...f, linked: [...f.linked, child] }));
            else if (editing) setEditing({ ...editing, linked: [...editing.linked, child] });
            setLinkPickerFor(null);
          }}
          onClose={() => setLinkPickerFor(null)}
        />
      ) : null}

      {editingChild ? (
        <Modal
          title={t('admin.people.editChild')}
          onClose={() => setEditingChild(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setEditingChild(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  saveChild.isPending ||
                  editingChild.firstName.trim().length < 2 ||
                  editingChild.lastName.trim().length < 2 ||
                  (editingChild.playerPhone !== '' && !isValidLocalPhone(editingChild.playerPhone))
                }
                onClick={() => setConfirming('child')}
              >
                {saveChild.isPending ? t('common.saving') : t('common.save')}
              </button>
            </>
          }
        >
          {/*
            The family this child belongs to, a way into it, and a way to
            change it.

            Moving a child matters: the roster was imported with a placeholder
            guardian per child, so the fix for a wrong family is to point this
            child at the real parent. Without it the only route was to enter
            the child again under the right parent and delete the old row —
            registering them as a new person, opening a second subscription and
            stranding their attendance on the deleted row.
          */}
          <div className="card card-tight" style={{ marginBottom: 14 }}>
            <div className="row-between">
              <div>
                <span className="stat-label">{t('admin.people.parent')}</span>
                {/* Editable in place: a misspelt guardian is noticed while
                    looking at the child, and sending somebody to another
                    screen to fix one word is how it stays misspelt. */}
                <input
                  className="input"
                  value={editingChild.parentName}
                  onChange={(e) => setEditingChild({ ...editingChild, parentName: e.target.value })}
                />
                <div className="small muted num" dir="ltr">
                  {toLocalPhone(editingChild.parentPhone)}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void openParentOfChild(editingChild.parentId)}
              >
                {t('admin.people.editParent')}
              </button>
            </div>

            <hr className="sep" />

            <Field
              label={t('admin.people.moveToFamily')}
              hint={
                editingChild.parentId !== editingChild.originalParentId
                  ? t('admin.people.familyChangeHint')
                  : t('admin.people.moveToFamilyHint')
              }
            >
              <input
                className="input"
                placeholder={t('admin.people.searchPlaceholder')}
                value={parentSearch}
                onChange={(e) => setParentSearch(e.target.value)}
              />
            </Field>

            {parentSearch.trim().length >= 2 ? (
              <div className="stack" style={{ gap: 6, marginTop: 6 }}>
                {parentSearchResults.isLoading ? (
                  <span className="small muted">{t('common.loading')}</span>
                ) : (parentSearchResults.data?.items ?? []).filter((p) => p.id !== editingChild.parentId).length === 0 ? (
                  <span className="small muted">{t('common.noResults')}</span>
                ) : (
                  parentSearchResults.data!.items
                    .filter((p) => p.id !== editingChild.parentId)
                    .map((candidate) => (
                      <button
                        key={candidate.id}
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ justifyContent: 'space-between', width: '100%' }}
                        onClick={() => {
                          setEditingChild({
                            ...editingChild,
                            parentId: candidate.id,
                            parentName: candidate.fullName,
                            // Both, so the new family's name does not look
                            // edited the moment it is picked.
                            originalParentName: candidate.fullName,
                            parentPhone: candidate.phone,
                          });
                          setParentSearch('');
                        }}
                      >
                        <span>{candidate.fullName}</span>
                        <span className="small muted num" dir="ltr">
                          {toLocalPhone(candidate.phone)}
                        </span>
                      </button>
                    ))
                )}
              </div>
            ) : null}
          </div>

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('children.firstName')}>
              <input
                className="input"
                value={editingChild.firstName}
                onChange={(e) => setEditingChild({ ...editingChild, firstName: e.target.value })}
              />
            </Field>
            <Field label={t('children.lastName')}>
              <input
                className="input"
                value={editingChild.lastName}
                onChange={(e) => setEditingChild({ ...editingChild, lastName: e.target.value })}
              />
            </Field>
          </div>

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('children.grade')}>
              <select
                className="select"
                value={editingChild.grade}
                onChange={(e) => setEditingChild({ ...editingChild, grade: e.target.value as Grade })}
              >
                {GRADES.map((g) => (
                  <option key={g} value={g}>
                    {grade(g)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('children.gender')}>
              <select
                className="select"
                value={editingChild.gender}
                onChange={(e) => setEditingChild({ ...editingChild, gender: e.target.value as Gender })}
              >
                <option value="MALE">{t('children.male')}</option>
                <option value="FEMALE">{t('children.female')}</option>
              </select>
            </Field>
          </div>

                <Field label={`${t('children.birthDate')} (${t('common.optional')})`}>
                  <input className="input num" type="date" value={editingChild.birthDate} onChange={(e) => setEditingChild({ ...editingChild, birthDate: e.target.value })} />
                </Field>

          <Field
            label={t('admin.changes.group')}
            hint={editingChild.groupId !== editingChild.originalGroupId ? t('admin.people.teamChangeHint') : undefined}
          >
            <select
              className="select"
              value={editingChild.groupId}
              onChange={(e) => setEditingChild({ ...editingChild, groupId: e.target.value })}
            >
              {editingChild.originalGroupId ? null : <option value="">{t('admin.people.noTeam')}</option>}
              {groups.data
                ?.filter(
                  (group) =>
                    group.id === editingChild.originalGroupId ||
                    group.isActive
                )
                .map((group) => (
                  <option key={group.id} value={group.id}>
                    {pick(group, 'name')} ({group.enrolledCount ?? 0}/{group.capacity})
                  </option>
                ))}
            </select>
          </Field>

          {/*
            The child's own login.

            A phone number here is a credential, not a contact detail: it lets
            this child sign in and see their team's practices, their games,
            their attendance and their own card — and nothing of the family's
            money. Clearing it removes the login with it.
          */}
          <Field label={t('admin.people.playerPhone')} hint={t('admin.people.playerPhoneHint')}>
            <PhoneInput
              value={editingChild.playerPhone}
              onChange={(value) => setEditingChild({ ...editingChild, playerPhone: value })}
            />
          </Field>
        </Modal>
      ) : null}

      {confirming ? (
        <ConfirmDialog
          title={t('common.confirmSave')}
          message={t('common.confirmSaveBody')}
          confirmLabel={t('common.confirm')}
          cancelLabel={t('common.cancel')}
          busy={saveEdit.isPending || saveChild.isPending}
          onCancel={() => setConfirming(null)}
          onConfirm={() => (confirming === 'parent' ? saveEdit.mutate() : saveChild.mutate())}
        />
      ) : null}
    </div>
  );
}
