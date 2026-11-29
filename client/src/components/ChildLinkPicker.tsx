import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { LinkableChild, LinkableChildrenResponse } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';
import { Alert, Badge, Empty, ErrorNote, Loading, Modal, toLocalPhone } from './ui';

/**
 * Picks a child already on file and hands them to a family.
 *
 * The order is the whole point. A child imported from the club's own lists
 * sits on a stand-in guardian with a number nobody answers, and working
 * through that pile is what an admin is actually doing here — so those come
 * first, on their own, under their own heading. Children who already belong to
 * a real family come after, behind a warning, because picking one of those
 * does not fill a gap: it moves the child off the family they are on.
 */
export function ChildLinkPicker({
  excludeIds,
  onPick,
  onClose,
}: {
  /// Children already chosen in the dialog behind this one, plus the family's
  /// own — offering them again would only invite a no-op.
  excludeIds: string[];
  onPick: (child: LinkableChild) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { pick, grade } = useLocalized();
  const [search, setSearch] = useState('');

  const linkable = useQuery({
    queryKey: ['admin-linkable-children', search],
    queryFn: () => api.get<LinkableChildrenResponse>('/admin/children/linkable', { search: search || undefined }),
  });

  const items = (linkable.data?.items ?? []).filter((child) => !excludeIds.includes(child.id));
  const unparented = items.filter((child) => !child.hasRealParent);
  const attached = items.filter((child) => child.hasRealParent);

  const row = (child: LinkableChild) => (
    <button
      key={child.id}
      type="button"
      className="row-between roster-row"
      onClick={() => onPick(child)}
    >
      <span className="stack" style={{ gap: 2 }}>
        <span>
          <strong>
            {child.firstName} {child.lastName}
          </strong>
          <span className="small muted"> · {grade(child.grade)}</span>
        </span>
        <span className="row small muted" style={{ gap: 6, flexWrap: 'wrap' }}>
          {child.teams.length === 0 ? (
            <span>{t('admin.people.noTeam')}</span>
          ) : (
            child.teams.map((team) => (
              <span key={team.id} className="row" style={{ gap: 4 }}>
                <span className="dot" style={{ background: team.color }} />
                {pick(team, 'name')}
              </span>
            ))
          )}
        </span>
      </span>

      {child.hasRealParent ? (
        <span className="stack" style={{ gap: 2, textAlign: 'end' }}>
          <Badge tone="warning">{t('admin.people.alreadyHasFamily')}</Badge>
          <span className="small muted num" dir="ltr">
            {child.parent.fullName} · {toLocalPhone(child.parent.phone)}
          </span>
        </span>
      ) : (
        <Badge tone="green">{t('admin.people.noFamilyYet')}</Badge>
      )}
    </button>
  );

  return (
    <Modal title={t('admin.people.linkExistingChild')} onClose={onClose} wide>
      <div className="stack" style={{ gap: 12 }}>
        <input
          className="input"
          placeholder={t('admin.people.searchChildPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        {linkable.isLoading ? (
          <Loading />
        ) : linkable.isError ? (
          <ErrorNote error={linkable.error} />
        ) : items.length === 0 ? (
          <Empty icon="🔎" title={t('common.noResults')} />
        ) : (
          <>
            <div className="stack" style={{ gap: 4 }}>
              <span className="stat-label">{t('admin.people.withoutFamilyGroup')}</span>
              {unparented.length === 0 ? (
                <span className="small muted">{t('admin.people.noneWithoutFamily')}</span>
              ) : (
                unparented.map(row)
              )}
            </div>

            {attached.length > 0 ? (
              <div className="stack" style={{ gap: 4 }}>
                <hr className="sep" />
                <span className="stat-label">{t('admin.people.withFamilyGroup')}</span>
                {/* Said before the list, not after a click: moving a child off
                    a family is not what this screen is normally for. */}
                <Alert kind="warning">{t('admin.people.alreadyHasFamilyWarning')}</Alert>
                {attached.map(row)}
              </div>
            ) : null}
          </>
        )}
      </div>
    </Modal>
  );
}
