/**
 * Cloudinary uploads for the player card (כרטיס שחקן).
 *
 * Files never pass through this server. The browser asks for a signature,
 * uploads straight to Cloudinary, and hands us back the result — so a 40 MB
 * clip does not have to squeeze through Render's free instance, and the
 * ephemeral disk (wiped on every deploy) never holds anything.
 *
 * The whole REST surface we need is two signed POSTs, so this talks to the API
 * directly with `fetch` rather than pulling in the Cloudinary SDK.
 */

import crypto from 'crypto';
import { env } from '../env';
import { ApiError } from '../lib/http';

export type ResourceType = 'image' | 'video';

/// Everything under one prefix, so a stray public_id from a tampered client is
/// easy to reject and the club's media is easy to find in the dashboard.
const ROOT_FOLDER = 'kiryat-ata/players';

function credentials(): { cloudName: string; apiKey: string; apiSecret: string } {
  if (!env.cloudinaryEnabled) throw ApiError.badRequest('uploads_not_configured');
  return {
    cloudName: env.CLOUDINARY_CLOUD_NAME!,
    apiKey: env.CLOUDINARY_API_KEY!,
    apiSecret: env.CLOUDINARY_API_SECRET!,
  };
}

/**
 * Cloudinary's signature: every signed parameter sorted by name, joined as a
 * query string, with the api_secret appended before hashing. `file`,
 * `api_key`, `resource_type` and `cloud_name` are excluded by the spec.
 */
function sign(params: Record<string, string | number>, apiSecret: string): string {
  const payload = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return crypto.createHash('sha1').update(payload + apiSecret).digest('hex');
}

/// The only file types a player card accepts. Signed into the upload ticket,
/// so Cloudinary itself refuses anything else — an SVG, an HTML page, a zip.
export const ALLOWED_FORMATS: Record<ResourceType, string[]> = {
  image: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'gif'],
  video: ['mp4', 'mov', 'webm', 'm4v', '3gp'],
};

export interface UploadTicket {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  publicId: string;
  resourceType: ResourceType;
  uploadUrl: string;
  /// Must be sent with the upload exactly as given — it is part of the signature.
  allowedFormats: string;
  /// What the client must not exceed. Cloudinary's own free-tier ceiling for an
  /// unchunked upload is 100 MB; we stay well under it so a parent on a phone
  /// connection is not left waiting for an upload that will be rejected.
  maxBytes: number;
}

/**
 * A one-shot permission slip for the browser to upload a single file into this
 * player's folder. The signature covers the folder and public_id, so the ticket
 * cannot be re-aimed at someone else's card.
 */
export function createUploadTicket(childId: string, resourceType: ResourceType): UploadTicket {
  const { cloudName, apiKey, apiSecret } = credentials();

  const timestamp = Math.floor(Date.now() / 1000);
  const folder = `${ROOT_FOLDER}/${childId}`;
  const publicId = `${folder}/${crypto.randomUUID()}`;

  // public_id already carries the folder, so `folder` is not signed separately —
  // sending both makes Cloudinary nest the path twice.
  const allowedFormats = ALLOWED_FORMATS[resourceType].join(',');
  const signature = sign({ allowed_formats: allowedFormats, public_id: publicId, timestamp }, apiSecret);

  return {
    cloudName,
    apiKey,
    timestamp,
    signature,
    folder,
    publicId,
    resourceType,
    uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`,
    allowedFormats,
    maxBytes: resourceType === 'video' ? 80 * 1024 * 1024 : 8 * 1024 * 1024,
  };
}

/**
 * Proves an upload result really came from Cloudinary before it is stored.
 *
 * The client is trusted to *start* an upload but not to report its outcome —
 * without this check a coach could POST any URL on the internet and have it
 * play inside a child's card. Cloudinary signs every upload response with the
 * same secret, so re-deriving that signature settles it.
 */
export function verifyUploadResult(publicId: string, version: number, signature: string): boolean {
  const { apiSecret } = credentials();
  const expected = sign({ public_id: publicId, version }, apiSecret);
  // Both are hex of the same length; timingSafeEqual still needs equal buffers.
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Where a verified upload is served from, built here rather than taken from
 * the browser.
 *
 * The upload signature covers the public id and version only, so trusting a
 * URL the client sent let anyone replay one real upload with any address at
 * all — a child's portrait pointing at an outside image or a tracking pixel.
 */
export function deliveryUrl(resourceType: ResourceType, publicId: string, version: number, format?: string): string {
  const { cloudName } = credentials();
  const ext = format && ALLOWED_FORMATS[resourceType].includes(format) ? `.${format}` : '';
  return `https://res.cloudinary.com/${cloudName}/${resourceType}/upload/v${version}/${publicId}${ext}`;
}

/// True when the id sits inside the folder we signed for this player.
export function belongsToPlayer(publicId: string, childId: string): boolean {
  return publicId.startsWith(`${ROOT_FOLDER}/${childId}/`);
}

/**
 * Removes the file itself. Called when a clip is deleted or a portrait is
 * replaced; failure is reported to the caller, which logs it and still drops
 * the row — an orphaned file is a quota problem, a stuck row is a UI bug.
 */
export async function destroyAsset(publicId: string, resourceType: ResourceType): Promise<boolean> {
  const { cloudName, apiKey, apiSecret } = credentials();

  const timestamp = Math.floor(Date.now() / 1000);
  const signature = sign({ public_id: publicId, timestamp }, apiSecret);

  const body = new URLSearchParams({
    public_id: publicId,
    api_key: apiKey,
    timestamp: String(timestamp),
    signature,
  });

  try {
    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/destroy`, {
      method: 'POST',
      body,
    });
    if (!response.ok) return false;

    const data = (await response.json()) as { result?: string };
    // "not found" means someone already deleted it in the dashboard — for our
    // purposes that is the same as a successful delete.
    return data.result === 'ok' || data.result === 'not found';
  } catch {
    return false;
  }
}

/**
 * A poster frame for a video, derived from its public_id rather than stored —
 * Cloudinary renders the first frame as a JPEG on request. `so_0` picks second
 * zero; the transform keeps it small enough for a grid thumbnail.
 */
export function videoThumbnail(publicId: string): string | null {
  if (!env.cloudinaryEnabled) return null;
  const { cloudName } = credentials();
  return `https://res.cloudinary.com/${cloudName}/video/upload/so_0,c_fill,w_640,h_360,q_auto,f_jpg/${publicId}.jpg`;
}
