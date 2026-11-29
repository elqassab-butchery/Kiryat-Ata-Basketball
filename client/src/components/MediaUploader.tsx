import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api/client';
import { useToast } from '../context/ToastContext';
import type { MediaKind, PlayerMedia, UploadTicket } from '../api/types';

/**
 * Uploads one file to a player's card.
 *
 * The file goes straight from the browser to Cloudinary — the API only issues
 * a signature beforehand and records the result afterwards. That keeps a
 * 60 MB clip off the free API instance entirely, and it is the only reason
 * upload progress can be shown at all: `fetch` has no progress event, so the
 * transfer itself uses XHR.
 */

/// Cloudinary's response to a successful upload. Only the fields we store.
interface CloudinaryResult {
  secure_url: string;
  public_id: string;
  version: number;
  signature: string;
  format?: string;
  bytes?: number;
  width?: number;
  height?: number;
  duration?: number;
}

function upload(ticket: UploadTicket, file: File, onProgress: (percent: number) => void): Promise<CloudinaryResult> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('file', file);
    form.append('api_key', ticket.apiKey);
    form.append('timestamp', String(ticket.timestamp));
    form.append('signature', ticket.signature);
    // Signed server-side as part of the public_id, so it must match exactly.
    form.append('public_id', ticket.publicId);
    // Also signed: Cloudinary refuses any other file type.
    form.append('allowed_formats', ticket.allowedFormats);

    const request = new XMLHttpRequest();
    request.open('POST', ticket.uploadUrl);

    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    });

    request.addEventListener('load', () => {
      if (request.status >= 200 && request.status < 300) {
        try {
          resolve(JSON.parse(request.responseText) as CloudinaryResult);
        } catch {
          reject(new Error('bad_upload_response'));
        }
      } else {
        reject(new Error('upload_failed'));
      }
    });

    request.addEventListener('error', () => reject(new Error('upload_failed')));
    request.addEventListener('abort', () => reject(new Error('upload_aborted')));

    request.send(form);
  });
}

export function MediaUploader({
  childId,
  kind,
  label,
  onUploaded,
}: {
  childId: string;
  kind: MediaKind;
  label: string;
  onUploaded: (media: PlayerMedia) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [percent, setPercent] = useState(0);

  const handleFile = async (file: File) => {
    setBusy(true);
    setPercent(0);

    try {
      const ticket = await api.post<UploadTicket>(`/players/${childId}/media/sign`, { kind });

      // Checked after the ticket rather than against a hard-coded number, so the
      // server stays the single source of truth for the limit.
      if (file.size > ticket.maxBytes) {
        toast.failure(t('players.tooLarge', { mb: Math.round(ticket.maxBytes / (1024 * 1024)) }));
        return;
      }

      const result = await upload(ticket, file, setPercent);

      const media = await api.post<PlayerMedia>(`/players/${childId}/media`, {
        kind,
        publicId: result.public_id,
        format: result.format,
        version: result.version,
        signature: result.signature,
        title: file.name.replace(/\.[^.]+$/, '').slice(0, 120),
        durationSec: result.duration ? Math.round(result.duration) : undefined,
        bytes: result.bytes,
        width: result.width,
        height: result.height,
      });

      onUploaded(media);
      toast.success(t('players.uploaded'));
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'upload_failed';
      toast.failure(t(`errors.${code}`, { defaultValue: t('errors.upload_failed') }));
    } finally {
      setBusy(false);
      setPercent(0);
      // Clear the input so re-picking the same file fires `change` again.
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="uploader">
      <input
        ref={inputRef}
        type="file"
        hidden
        accept={kind === 'VIDEO' ? 'video/*' : 'image/*'}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleFile(file);
        }}
      />

      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
      >
        {busy ? `${percent}%` : label}
      </button>

      {busy ? (
        <div className="progress" style={{ marginTop: 8 }}>
          <div className="progress-fill" style={{ width: `${percent}%` }} />
        </div>
      ) : null}
    </div>
  );
}
