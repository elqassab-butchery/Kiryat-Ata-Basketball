import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { GRADES, type Gender, type Grade, type PlayerCardResponse, type PlayerMedia } from '../api/types';
import { useLocalized, contrastText, initials } from '../hooks/useLocalized';
import { Page } from '../components/Layout';
import { Alert, ConfirmDialog, Empty, ErrorNote, Field, Loading, Modal, PencilIcon, PhoneInput, isValidLocalPhone, toLocalPhone } from '../components/ui';
import { MediaUploader } from '../components/MediaUploader';
import { PlayerIdCard } from '../components/PlayerIdCard';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';

/**
 * כרטיס שחקן — one player's card: portrait, name, team, date of birth, and the
 * clips the staff have attached.
 *
 * Staff (an admin, or a coach of one of this player's teams) get the upload and
 * delete controls; everyone else who can reach the card sees it read-only. The
 * server enforces that independently — `canManage` here only decides what to
 * render.
 */

/// "1:07" from 67 seconds. Undefined duration renders nothing rather than 0:00.
function duration(seconds: number | null): string | null {
  if (!seconds) return null;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
}

/// The card's own details — what staff see on it, and therefore what they
/// expect to be able to correct from it.
interface EditForm {
  firstName: string;
  lastName: string;
  birthDate: string;
  grade: Grade;
  gender: Gender;
  /// The guardian's name, edited from here because this is where a staff
  /// member reads it and notices it is wrong. Null when the caller cannot
  /// see the guardian at all.
  parentId: string | null;
  parentName: string;
  originalParentName: string;
}

export function PlayerCardPage() {
  const { childId = '' } = useParams();
  const { t } = useTranslation();
  const { pick, date, grade } = useLocalized();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [playing, setPlaying] = useState<PlayerMedia | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PlayerMedia | null>(null);
  /// The card's own details, open for correction. Null when closed.
  const [editing, setEditing] = useState<EditForm | null>(null);
  const [droppingPhoto, setDroppingPhoto] = useState(false);
  /// The child's own login number, open for editing. Null when closed.
  const [phoneDraft, setPhoneDraft] = useState<string | null>(null);

  const card = useQuery({
    queryKey: ['player', childId],
    queryFn: () => api.get<PlayerCardResponse>(`/players/${childId}`),
    enabled: Boolean(childId),
  });

  const remove = useMutation({
    meta: { successMessage: t('common.deleted') },
    mutationFn: (media: PlayerMedia) => api.delete<void>(`/players/${childId}/media/${media.id}`),
    onSuccess: () => {
      setPendingDelete(null);
      void queryClient.invalidateQueries({ queryKey: ['player', childId] });
      void queryClient.invalidateQueries({ queryKey: ['players'] });
    },
    onError: () => {
      toast.failure(t('common.deleteFailed'));
      setPendingDelete(null);
    },
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['player', childId] });
    void queryClient.invalidateQueries({ queryKey: ['players'] });
  };

  /*
   * The card is where staff actually look at a player, so it is where a wrong
   * spelling or a missing birthday gets noticed. Sending them to the admin
   * directory to fix it meant finding the child a second time, by a name that
   * is wrong — which is how the wrong ones stayed wrong.
   */
  const save = useMutation({
    meta: { successMessage: t('common.saved') },
    mutationFn: async (form: EditForm) => {
      await api.patch(`/admin/children/${childId}`, {
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        birthDate: form.birthDate || null,
        grade: form.grade,
        gender: form.gender,
      });

      // Only when it changed: this is a second record, and a family's name
      // should not be rewritten every time a child's year group is fixed.
      if (form.parentId && form.parentName.trim() !== form.originalParentName) {
        await api.patch(`/admin/parents/${form.parentId}`, { fullName: form.parentName.trim() });
      }
    },
    onSuccess: () => {
      setEditing(null);
      // The roster, the directory and the finance screen all print this name.
      void queryClient.invalidateQueries({ queryKey: ['admin-people'] });
      refresh();
    },
  });

  /*
   * The number the child signs in with. Set here by the child's own parent or
   * by an admin — the server holds the same rule, and refuses a number that
   * already belongs to another account rather than taking it over.
   */
  const savePhone = useMutation({
    meta: { successMessage: t('common.saved') },
    mutationFn: (phone: string) => api.put(`/players/${childId}/phone`, { phone: phone || null }),
    onSuccess: () => {
      setPhoneDraft(null);
      refresh();
      void queryClient.invalidateQueries({ queryKey: ['children'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-children'] });
    },
  });

  const dropPhoto = useMutation({
    meta: { successMessage: t('players.photoRemoved') },
    mutationFn: () => api.delete<void>(`/players/${childId}/photo`),
    onSuccess: () => {
      setDroppingPhoto(false);
      refresh();
    },
    onError: () => setDroppingPhoto(false),
  });

  if (card.isLoading) return <Loading />;
  if (card.error) {
    return (
      <Page title={t('players.cardTitle')}>
        <ErrorNote error={card.error} />
      </Page>
    );
  }
  if (!card.data) return null;

  const { player, canManage, canEditPhone, uploadsEnabled } = card.data;
  const team = player.teams[0];
  const accent = team?.color ?? '#F79420';
  const videos = player.media.filter((media) => media.kind === 'VIDEO');

  return (
    <Page
      title={t('players.cardTitle')}
      actions={
        <>
          {/* Admin only: these are the child's identity, and the directory
              that owns them is admin-only too. A coach manages media. */}
          {isAdmin ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                setEditing({
                  firstName: player.firstName,
                  lastName: player.lastName,
                  // The input wants yyyy-MM-dd; the API sends an ISO stamp.
                  birthDate: player.birthDate ? player.birthDate.slice(0, 10) : '',
                  grade: player.grade,
                  gender: player.gender,
                  parentId: player.parent?.id ?? null,
                  parentName: player.parent?.fullName ?? '',
                  originalParentName: player.parent?.fullName ?? '',
                })
              }
            >
              <PencilIcon /> {t('common.edit')}
            </button>
          ) : null}
          <Link to="/players" className="btn btn-ghost btn-sm">
            {t('common.back')}
          </Link>
        </>
      }
    >
      {/* --- the card itself --- */}
      <PlayerIdCard
        player={player}
        photoActions={
          <>
            {canManage && uploadsEnabled ? (
              <MediaUploader
                childId={player.id}
                kind="PHOTO"
                label={player.photoUrl ? t('players.replacePhoto') : t('players.addPhoto')}
                onUploaded={refresh}
              />
            ) : null}

            {/* Replacing a portrait was possible; removing one was not, so a
                photo put on the wrong child could only be covered over. */}
            {canManage && player.photoUrl ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ color: 'var(--danger)' }}
                onClick={() => setDroppingPhoto(true)}
                disabled={dropPhoto.isPending}
              >
                {t('players.removePhoto')}
              </button>
            ) : null}
          </>
        }
        extraFacts={
          <>
            {/* The child's own login. Only their parent and admins see it. */}
            {canEditPhone ? (
              <div>
                <dt>{t('players.playerPhone')}</dt>
                <dd>
                  {player.playerPhone ? (
                    <span className="ltr num">{toLocalPhone(player.playerPhone)}</span>
                  ) : (
                    <span className="muted small">{t('players.noPlayerPhone')}</span>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ marginInlineStart: 6, verticalAlign: 'middle' }}
                    title={t('common.edit')}
                    aria-label={`${t('common.edit')} — ${t('players.playerPhone')}`}
                    onClick={() => {
                      savePhone.reset();
                      setPhoneDraft(toLocalPhone(player.playerPhone ?? ''));
                    }}
                  >
                    <PencilIcon />
                  </button>
                </dd>
              </div>
            ) : null}

            {/* Staff only — the server withholds this for a parent. */}
            {player.parent ? (
              <div>
                <dt>{t('players.guardian')}</dt>
                <dd>
                  {player.parent.fullName}
                  <a href={`tel:${player.parent.phone}`} className="muted small ltr" style={{ marginInlineStart: 8 }}>
                    {toLocalPhone(player.parent.phone)}
                  </a>
                </dd>
              </div>
            ) : null}
          </>
        }
      />

      {/* --- clips --- */}
      <div className="card" style={{ marginTop: 22 }}>
        <div className="card-head">
          <h2 className="card-title">{t('players.videos')}</h2>
          {canManage && uploadsEnabled ? (
            <MediaUploader childId={player.id} kind="VIDEO" label={t('players.addVideo')} onUploaded={refresh} />
          ) : null}
        </div>

        {canManage && !uploadsEnabled ? (
          <Alert kind="info">{t('players.uploadsDisabled')}</Alert>
        ) : null}

        {videos.length === 0 ? (
          <Empty icon="🎬" title={t('players.noVideos')} />
        ) : (
          <div className="video-grid">
            {videos.map((media) => (
              <div key={media.id} className="video-tile">
                <button type="button" className="video-thumb" onClick={() => setPlaying(media)}>
                  {media.thumbnailUrl ? (
                    <img src={media.thumbnailUrl} alt="" loading="lazy" />
                  ) : (
                    <span className="video-thumb-fallback">🎬</span>
                  )}
                  <span className="video-play" aria-hidden>
                    ▶
                  </span>
                  {duration(media.durationSec) ? (
                    <span className="video-duration">{duration(media.durationSec)}</span>
                  ) : null}
                </button>

                <div className="video-meta">
                  <span className="video-title">{media.title || t('players.untitledClip')}</span>
                  <span className="muted small">{date(media.createdAt)}</span>
                </div>

                {canManage ? (
                  <button
                    type="button"
                    className="icon-btn video-delete"
                    aria-label={t('common.delete')}
                    onClick={() => setPendingDelete(media)}
                  >
                    ✕
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>

      {playing ? (
        <Modal title={playing.title || t('players.videos')} onClose={() => setPlaying(null)} wide>
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <video src={playing.url} controls autoPlay playsInline style={{ width: '100%', borderRadius: 'var(--radius)' }} />
        </Modal>
      ) : null}

      {pendingDelete ? (
        <ConfirmDialog
          title={t('common.confirmDelete')}
          message={pendingDelete.title || t('players.untitledClip')}
          confirmLabel={t('common.delete')}
          cancelLabel={t('common.cancel')}
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate(pendingDelete)}
          onCancel={() => setPendingDelete(null)}
        />
      ) : null}

      {droppingPhoto ? (
        <ConfirmDialog
          title={t('players.removePhoto')}
          message={t('players.removePhotoBody')}
          confirmLabel={t('common.delete')}
          cancelLabel={t('common.cancel')}
          danger
          busy={dropPhoto.isPending}
          onConfirm={() => dropPhoto.mutate()}
          onCancel={() => setDroppingPhoto(false)}
        />
      ) : null}

      {phoneDraft !== null ? (
        <Modal
          title={`${t('players.playerPhone')} — ${player.firstName} ${player.lastName}`}
          onClose={() => setPhoneDraft(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setPhoneDraft(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                // Empty removes the login; anything else must be a whole number.
                disabled={savePhone.isPending || (phoneDraft !== '' && !isValidLocalPhone(phoneDraft))}
                onClick={() => savePhone.mutate(phoneDraft)}
              >
                {savePhone.isPending ? t('common.saving') : t('common.save')}
              </button>
            </>
          }
        >
          {savePhone.error ? <ErrorNote error={savePhone.error} /> : null}
          <Field label={t('children.playerPhone')} hint={t('children.playerPhoneHint')}>
            <PhoneInput value={phoneDraft} onChange={setPhoneDraft} autoFocus />
          </Field>
        </Modal>
      ) : null}

      {editing ? (
        <Modal
          title={t('players.editPlayer')}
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
                  save.isPending ||
                  editing.firstName.trim().length < 2 ||
                  editing.lastName.trim().length < 2
                }
                onClick={() => save.mutate(editing)}
              >
                {save.isPending ? t('common.saving') : t('common.save')}
              </button>
            </>
          }
        >
          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('children.firstName')}>
              <input
                className="input"
                value={editing.firstName}
                onChange={(e) => setEditing({ ...editing, firstName: e.target.value })}
              />
            </Field>
            <Field label={t('children.lastName')}>
              <input
                className="input"
                value={editing.lastName}
                onChange={(e) => setEditing({ ...editing, lastName: e.target.value })}
              />
            </Field>
            <Field label={t('players.dob')}>
              <input
                className="input"
                type="date"
                value={editing.birthDate}
                onChange={(e) => setEditing({ ...editing, birthDate: e.target.value })}
              />
            </Field>
            <Field label={t('children.gender')}>
              <select
                className="select"
                value={editing.gender}
                onChange={(e) => setEditing({ ...editing, gender: e.target.value as Gender })}
              >
                <option value="MALE">{t('children.male')}</option>
                <option value="FEMALE">{t('children.female')}</option>
              </select>
            </Field>
            <Field label={t('children.grade')}>
              <select
                className="select"
                value={editing.grade}
                onChange={(e) => setEditing({ ...editing, grade: e.target.value as Grade })}
              >
                {GRADES.map((g) => (
                  <option key={g} value={g}>
                    {grade(g)}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          {/* A second record, so it sits apart from the child's own details
              rather than reading as one more field about the player. */}
          {editing.parentId ? (
            <Field label={t('players.guardian')} hint={t('players.guardianHint')}>
              <input
                className="input"
                value={editing.parentName}
                onChange={(e) => setEditing({ ...editing, parentName: e.target.value })}
              />
            </Field>
          ) : null}

          {/* The team is not here on purpose: moving a child between teams
              opens and closes subscriptions, and that belongs with the rest
              of the money, in ניהול. */}
          <p className="muted small" style={{ marginBottom: 0 }}>
            {t('players.teamEditedElsewhere')}
          </p>
        </Modal>
      ) : null}
    </Page>
  );
}
