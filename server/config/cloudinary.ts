import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { env, isCloudinaryConfigured } from './env.ts';

let appliedConfigKey = '';

function ensureCloudinaryConfigured(): void {
  if (!isCloudinaryConfigured) return;
  const key = `${env.cloudinary.cloudName}|${env.cloudinary.apiKey}|${env.cloudinary.apiSecret.length}`;
  if (appliedConfigKey !== key) {
    cloudinary.config({
      cloud_name: env.cloudinary.cloudName,
      api_key: env.cloudinary.apiKey,
      api_secret: env.cloudinary.apiSecret,
      secure: true,
    });
    appliedConfigKey = key;
  }
}

ensureCloudinaryConfigured();

export type CloudinaryMediaCategory =
  | 'profile'
  | 'cover'
  | 'post_photo'
  | 'post_video'
  | 'thumbnail'
  | 'story'
  | 'message_photo'
  | 'message_video'
  | 'message_audio';

export const ALLOWED_CLOUDINARY_CATEGORIES = new Set<CloudinaryMediaCategory>([
  'profile',
  'cover',
  'post_photo',
  'post_video',
  'thumbnail',
  'story',
  'message_photo',
  'message_video',
  'message_audio',
]);

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_PUBLIC_ID_RE = /^clicksy\/[a-zA-Z0-9/_-]{1,250}$/;

export interface UploadedMedia {
  url: string;
  publicId: string;
  resourceType: 'image' | 'video' | 'raw';
  mediaType: 'image' | 'video';
  format: string;
  bytes: number;
  width?: number;
  height?: number;
  durationSec?: number;
  thumbnailUrl?: string;
  playbackUrl?: string;
}

export interface SignedUploadPayload {
  cloudName: string;
  apiKey: string;
  signature: string;
  timestamp: number;
  uploadUrl: string;
  resourceType: 'image' | 'video' | 'auto';
  folder: string;
  params: Record<string, string | number>;
  uploadPresetConfigured: boolean;
  maxFileBytes: number;
  chunkedUploadThresholdBytes: number;
}

export function isValidSafeId(value: string | undefined): value is string {
  return typeof value === 'string' && SAFE_ID_RE.test(value);
}

/**
 * Strictly maps a validated media category and authenticated UID into an isolated Cloudinary folder.
 * Client input can never override folder boundaries or traverse directories.
 */
export function resolveCloudinaryFolder(
  category: CloudinaryMediaCategory,
  uid: string,
  conversationId?: string
): string {
  if (!isValidSafeId(uid)) {
    throw Object.assign(new Error('Invalid authenticated user identifier.'), { statusCode: 400 });
  }
  switch (category) {
    case 'profile':
      return `clicksy/profiles/${uid}`;
    case 'cover':
      return `clicksy/covers/${uid}`;
    case 'post_photo':
      return `clicksy/posts/${uid}`;
    case 'post_video':
      return `clicksy/posts/videos/${uid}`;
    case 'thumbnail':
      return `clicksy/thumbnails/${uid}`;
    case 'story':
      return `clicksy/stories/${uid}`;
    case 'message_photo':
    case 'message_video':
    case 'message_audio': {
      if (!isValidSafeId(conversationId)) {
        throw Object.assign(new Error('A valid conversationId is required for message media uploads.'), {
          statusCode: 400,
        });
      }
      const leaf =
        category === 'message_photo' ? 'photos' : category === 'message_video' ? 'videos' : 'audio';
      return `clicksy/messages/${conversationId}/${leaf}/${uid}`;
    }
    default:
      throw Object.assign(new Error('Unsupported media category.'), { statusCode: 400 });
  }
}

export function getCloudinaryResourceType(
  category: CloudinaryMediaCategory,
  contentType?: string
): 'image' | 'video' {
  if (
    category === 'post_video' ||
    category === 'message_video' ||
    category === 'message_audio'
  ) {
    return 'video';
  }
  const mime = (contentType || '').toLowerCase();
  if (mime.startsWith('video/') || mime.startsWith('audio/')) {
    return 'video';
  }
  return 'image';
}

export function getMaxBytesForCategory(
  category: CloudinaryMediaCategory,
  resourceType: 'image' | 'video'
): number {
  if (category === 'profile' || category === 'cover') return 8 * 1024 * 1024; // 8 MB
  if (category === 'message_audio') return 15 * 1024 * 1024; // 15 MB
  if (category === 'post_video') return 100 * 1024 * 1024; // 100 MB (chunked direct upload)
  if (category === 'message_video' || (category === 'story' && resourceType === 'video')) {
    return 50 * 1024 * 1024; // 50 MB (chunked direct upload)
  }
  return 12 * 1024 * 1024; // 12 MB photos & thumbnails
}

export function buildCloudinaryVideoThumbnailUrl(publicId: string): string {
  if (!isCloudinaryConfigured || !publicId) return '';
  return `https://res.cloudinary.com/${encodeURIComponent(env.cloudinary.cloudName)}/video/upload/so_0,f_jpg,q_auto,w_720/${publicId}.jpg`;
}

export function buildCloudinaryVideoPlaybackUrl(publicId: string): string {
  if (!isCloudinaryConfigured || !publicId) return '';
  return `https://res.cloudinary.com/${encodeURIComponent(env.cloudinary.cloudName)}/video/upload/f_mp4,q_auto/${publicId}.mp4`;
}

function escapeContextValue(value: string): string {
  return value.replace(/[|=]/g, '_').slice(0, 120);
}

export type UploadPresetStatus =
  | 'unset'
  | 'valid'
  | 'missing'
  | 'unsigned'
  | 'invalid_credentials'
  | 'forbidden'
  | 'network_error'
  | 'error';

export interface ResolvedUploadPreset {
  preset: string | null;
  status: UploadPresetStatus;
  httpCode?: number;
  reason?: string;
}

export interface CloudinaryPingResult {
  reachable: boolean;
  authenticated: boolean;
  status: 'ok' | 'unconfigured' | 'invalid_credentials' | 'forbidden' | 'network_error' | 'error';
  httpCode?: number;
  reason?: string;
}

const PRESET_CACHE_TTL_MS = 5 * 60 * 1000;
let cachedPresetResult: { name: string; result: ResolvedUploadPreset; checkedAt: number } | null = null;
let cachedPingResult: { result: CloudinaryPingResult; checkedAt: number } | null = null;

function extractCloudinaryErrorInfo(err: unknown): { httpCode: number; message: string } {
  const rec = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  const nested =
    rec && rec.error && typeof rec.error === 'object' ? (rec.error as Record<string, unknown>) : null;
  const rawCode = rec?.http_code ?? nested?.http_code ?? rec?.statusCode ?? 0;
  const httpCode = Number.isFinite(Number(rawCode)) ? Number(rawCode) : 0;
  const rawMsg =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof rec?.message === 'string' && rec.message) ||
    (err instanceof Error ? err.message : String(err || ''));
  return { httpCode, message: rawMsg.trim() };
}

function sanitizeCloudinaryReason(message: string): string {
  // Never echo secrets, API keys, or cloud names back to the client
  let safe = message.replace(/\s+/g, ' ').slice(0, 140);
  if (env.cloudinary.apiSecret) {
    safe = safe.split(env.cloudinary.apiSecret).join('[redacted]');
  }
  if (env.cloudinary.apiKey) {
    safe = safe.split(env.cloudinary.apiKey).join('[redacted]');
  }
  if (env.cloudinary.cloudName) {
    safe = safe.split(env.cloudinary.cloudName).join('[cloud]');
  }
  return safe;
}

/**
 * Verifies live Cloudinary API connectivity and credential validity without leaking secrets.
 */
export async function pingCloudinaryApi(force = false): Promise<CloudinaryPingResult> {
  if (!isCloudinaryConfigured) {
    return { reachable: false, authenticated: false, status: 'unconfigured' };
  }
  if (!force && cachedPingResult && Date.now() - cachedPingResult.checkedAt < PRESET_CACHE_TTL_MS) {
    return cachedPingResult.result;
  }

  ensureCloudinaryConfigured();
  let result: CloudinaryPingResult;
  try {
    await cloudinary.api.ping();
    result = { reachable: true, authenticated: true, status: 'ok', httpCode: 200 };
  } catch (err) {
    const { httpCode, message } = extractCloudinaryErrorInfo(err);
    const lower = message.toLowerCase();
    const reason = sanitizeCloudinaryReason(message);
    if (httpCode === 401 || lower.includes('invalid api_key') || lower.includes('invalid signature') || lower.includes('unknown api_key')) {
      result = { reachable: true, authenticated: false, status: 'invalid_credentials', httpCode: httpCode || 401, reason };
    } else if (httpCode === 403) {
      result = { reachable: true, authenticated: false, status: 'forbidden', httpCode, reason };
    } else if (httpCode === 404 && lower.includes('cloud_name')) {
      result = { reachable: true, authenticated: false, status: 'invalid_credentials', httpCode, reason };
    } else if (httpCode === 0 && (lower.includes('enotfound') || lower.includes('timeout') || lower.includes('econn') || lower.includes('network') || lower.includes('fetch'))) {
      result = { reachable: false, authenticated: false, status: 'network_error', httpCode: 0, reason };
    } else {
      result = { reachable: httpCode > 0, authenticated: false, status: 'error', httpCode: httpCode || undefined, reason };
    }
  }

  cachedPingResult = { result, checkedAt: Date.now() };
  return result;
}

export function invalidateUploadPresetCache(): void {
  cachedPresetResult = null;
}

export function isUploadPresetError(err: unknown): boolean {
  const msg =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: unknown }).message || '')
      : String(err || '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('upload preset not found') ||
    lower.includes('upload_preset') && lower.includes('not found') ||
    lower.includes('must be whitelisted for unsigned') ||
    lower.includes('invalid upload preset')
  );
}

/**
 * Checks whether the configured CLOUDINARY_UPLOAD_PRESET actually exists and is a signed preset.
 * Signed server-assisted uploads work cleanly without a preset, so missing/unsigned presets
 * gracefully resolve to `null` instead of failing uploads with "Upload preset not found".
 */
export async function resolveUsableUploadPreset(force = false): Promise<ResolvedUploadPreset> {
  const presetName = env.cloudinary.uploadPreset;
  if (!isCloudinaryConfigured || !presetName) {
    return { preset: null, status: 'unset' };
  }

  if (
    !force &&
    cachedPresetResult &&
    cachedPresetResult.name === presetName &&
    Date.now() - cachedPresetResult.checkedAt < PRESET_CACHE_TTL_MS
  ) {
    return cachedPresetResult.result;
  }

  ensureCloudinaryConfigured();
  let result: ResolvedUploadPreset;
  try {
    const info = (await cloudinary.api.upload_preset(presetName)) as { unsigned?: boolean; name?: string };
    if (info && info.unsigned === true) {
      console.warn(
        `[Media] CLOUDINARY_UPLOAD_PRESET "${presetName}" is unsigned; omitting it for signed server-verified uploads.`
      );
      result = { preset: null, status: 'unsigned', httpCode: 200, reason: 'Preset is unsigned; signed uploads omit it.' };
    } else {
      result = { preset: presetName, status: 'valid', httpCode: 200 };
    }
  } catch (err) {
    const { httpCode, message: msg } = extractCloudinaryErrorInfo(err);
    const lower = msg.toLowerCase();
    const safeReason = sanitizeCloudinaryReason(msg);

    if (httpCode === 404 || lower.includes('not found') || lower.includes("can't find")) {
      console.warn(
        `[Media] CLOUDINARY_UPLOAD_PRESET "${presetName}" was not found in Cloudinary; proceeding with direct signed uploads without a preset.`
      );
      result = { preset: null, status: 'missing', httpCode: httpCode || 404, reason: safeReason || 'Upload preset not found.' };
    } else if (httpCode === 401 || lower.includes('invalid api_key') || lower.includes('invalid signature') || lower.includes('unknown api_key')) {
      console.warn(
        `[Media] Cloudinary rejected API credentials while checking upload preset (${httpCode || 401}).`
      );
      result = { preset: null, status: 'invalid_credentials', httpCode: httpCode || 401, reason: safeReason };
    } else if (httpCode === 403) {
      console.warn(
        `[Media] Cloudinary API key lacks permission to inspect upload preset (${httpCode}); proceeding with direct signed uploads without a preset.`
      );
      result = { preset: null, status: 'forbidden', httpCode, reason: safeReason };
    } else if (httpCode === 0 && (lower.includes('enotfound') || lower.includes('timeout') || lower.includes('econn') || lower.includes('network') || lower.includes('fetch'))) {
      result = { preset: null, status: 'network_error', httpCode: 0, reason: safeReason };
    } else {
      console.warn(
        `[Media] Could not verify CLOUDINARY_UPLOAD_PRESET "${presetName}" (${safeReason || httpCode || 'unknown'}); proceeding with direct signed uploads without a preset.`
      );
      result = { preset: null, status: 'error', httpCode: httpCode || undefined, reason: safeReason };
    }
  }

  cachedPresetResult = { name: presetName, result, checkedAt: Date.now() };
  return result;
}

/**
 * Generates a short-lived signed parameter bundle for direct browser-to-Cloudinary uploads.
 * Never returns CLOUDINARY_API_SECRET to the client.
 */
export function createSignedCloudinaryUpload(options: {
  uid: string;
  category: CloudinaryMediaCategory;
  resourceType: 'image' | 'video';
  conversationId?: string;
  relatedId?: string;
  resolvedPreset?: string | null;
  skipUploadPreset?: boolean;
}): SignedUploadPayload {
  if (!isCloudinaryConfigured) {
    const error = new Error(
      'Cloudinary is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET on the server.'
    ) as Error & { statusCode?: number; code?: string };
    error.statusCode = 503;
    error.code = 'MEDIA_NOT_CONFIGURED';
    throw error;
  }
  ensureCloudinaryConfigured();

  const folder = resolveCloudinaryFolder(options.category, options.uid, options.conversationId);
  const timestamp = Math.floor(Date.now() / 1000);
  const safeRelated =
    options.relatedId && isValidSafeId(options.relatedId)
      ? options.relatedId
      : options.conversationId && isValidSafeId(options.conversationId)
        ? options.conversationId
        : options.uid;

  const context = `owner_uid=${escapeContextValue(options.uid)}|category=${escapeContextValue(options.category)}|related_id=${escapeContextValue(safeRelated)}`;
  const tags = `clicksy,cat_${options.category},owner_${options.uid}`;

  const paramsToSign: Record<string, string | number> = {
    context,
    folder,
    tags,
    timestamp,
  };

  // Only include upload_preset when explicitly verified via resolveUsableUploadPreset().
  // Never fall back to an unverified env preset, which triggers "Upload preset not found".
  const presetToUse = options.skipUploadPreset
    ? null
    : options.resolvedPreset ?? null;

  if (presetToUse) {
    paramsToSign.upload_preset = presetToUse;
  }

  const signature = cloudinary.utils.api_sign_request(paramsToSign, env.cloudinary.apiSecret);
  const uploadUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(env.cloudinary.cloudName)}/${options.resourceType}/upload`;

  return {
    cloudName: env.cloudinary.cloudName,
    apiKey: env.cloudinary.apiKey,
    signature,
    timestamp,
    uploadUrl,
    resourceType: options.resourceType,
    folder,
    params: paramsToSign,
    uploadPresetConfigured: Boolean(presetToUse),
    maxFileBytes: getMaxBytesForCategory(options.category, options.resourceType),
    chunkedUploadThresholdBytes: 6 * 1024 * 1024, // 6 MB
  };
}

function runCloudinaryStreamUpload(
  buffer: Buffer,
  uploadOptions: Record<string, unknown>,
  meta?: { isAudio?: boolean }
): Promise<UploadedMedia> {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      uploadOptions,
      (error, result?: UploadApiResponse) => {
        if (error || !result) {
          reject(error || new Error('Media upload failed'));
          return;
        }
        const resType: 'image' | 'video' | 'raw' =
          result.resource_type === 'video' ? 'video' : result.resource_type === 'raw' ? 'raw' : 'image';
        const isVideoAsset = resType === 'video' && !meta?.isAudio;
        resolve({
          url: result.secure_url,
          publicId: result.public_id,
          resourceType: resType,
          mediaType: resType === 'video' ? 'video' : 'image',
          format: typeof result.format === 'string' ? result.format : '',
          bytes: typeof result.bytes === 'number' ? result.bytes : buffer.length,
          width: typeof result.width === 'number' ? result.width : undefined,
          height: typeof result.height === 'number' ? result.height : undefined,
          durationSec: typeof result.duration === 'number' ? result.duration : undefined,
          thumbnailUrl: isVideoAsset ? buildCloudinaryVideoThumbnailUrl(result.public_id) : undefined,
          playbackUrl: isVideoAsset ? buildCloudinaryVideoPlaybackUrl(result.public_id) : undefined,
        });
      }
    );
    stream.end(buffer);
  });
}

export async function uploadBufferToCloudinary(
  buffer: Buffer,
  folderOrCategory: string,
  resourceType: 'image' | 'video' | 'auto' = 'auto',
  meta?: {
    uid?: string;
    category?: CloudinaryMediaCategory;
    relatedId?: string;
    conversationId?: string;
    isAudio?: boolean;
    resolvedPreset?: string | null;
    skipUploadPreset?: boolean;
  }
): Promise<UploadedMedia> {
  if (!isCloudinaryConfigured) {
    const error = new Error(
      'Cloudinary is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.'
    ) as Error & { statusCode?: number; code?: string };
    error.statusCode = 503;
    error.code = 'MEDIA_NOT_CONFIGURED';
    throw error;
  }
  ensureCloudinaryConfigured();

  const resolvedFolder =
    meta?.uid && meta?.category
      ? resolveCloudinaryFolder(meta.category, meta.uid, meta.conversationId)
      : `clicksy/${folderOrCategory.replace(/[^a-zA-Z0-9/_-]/g, '') || 'posts'}`;

  const uploadOptions: Record<string, unknown> = {
    folder: resolvedFolder,
    resource_type: resourceType,
  };

  // Only include upload_preset when explicitly verified via resolveUsableUploadPreset().
  const presetToUse = meta?.skipUploadPreset
    ? null
    : meta?.resolvedPreset ?? null;

  if (presetToUse) {
    uploadOptions.upload_preset = presetToUse;
  }

  if (meta?.uid && isValidSafeId(meta.uid)) {
    const cat = meta.category || 'post_photo';
    const related = meta.relatedId && isValidSafeId(meta.relatedId) ? meta.relatedId : meta.uid;
    uploadOptions.context = `owner_uid=${escapeContextValue(meta.uid)}|category=${escapeContextValue(cat)}|related_id=${escapeContextValue(related)}`;
    uploadOptions.tags = ['clicksy', `cat_${cat}`, `owner_${meta.uid}`];
  }

  try {
    return await runCloudinaryStreamUpload(buffer, uploadOptions, meta);
  } catch (err) {
    if (uploadOptions.upload_preset && isUploadPresetError(err)) {
      console.warn(
        `[Media] Cloudinary rejected upload_preset "${String(uploadOptions.upload_preset)}"; retrying signed upload without preset.`
      );
      invalidateUploadPresetCache();
      const retryOptions = { ...uploadOptions };
      delete retryOptions.upload_preset;
      return await runCloudinaryStreamUpload(buffer, retryOptions, meta);
    }
    throw err;
  }
}

function doesPublicIdBelongToUid(publicId: string, uid: string): boolean {
  if (!SAFE_PUBLIC_ID_RE.test(publicId) || publicId.includes('..') || !isValidSafeId(uid)) {
    return false;
  }
  const escapedUid = uid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const allowedPatterns = [
    new RegExp(`^clicksy/profiles/${escapedUid}/[^/]+$`),
    new RegExp(`^clicksy/covers/${escapedUid}/[^/]+$`),
    new RegExp(`^clicksy/posts/${escapedUid}/[^/]+$`),
    new RegExp(`^clicksy/posts/videos/${escapedUid}/[^/]+$`),
    new RegExp(`^clicksy/thumbnails/${escapedUid}/[^/]+$`),
    new RegExp(`^clicksy/stories/${escapedUid}/[^/]+$`),
    new RegExp(`^clicksy/messages/[a-zA-Z0-9_-]{1,128}/(photos|videos|audio)/${escapedUid}/[^/]+$`),
  ];
  return allowedPatterns.some((re) => re.test(publicId));
}

/**
 * Verifies authenticated ownership via both strict public_id folder scoping and Cloudinary
 * asset metadata (`context.custom.owner_uid`) before deleting an asset.
 */
export async function verifyAndDeleteCloudinaryAsset(params: {
  uid: string;
  publicId: string;
  resourceType?: 'image' | 'video' | 'raw';
}): Promise<{ deleted: boolean; publicId: string; resourceType: 'image' | 'video' | 'raw'; result: string }> {
  if (!isCloudinaryConfigured) {
    const error = new Error(
      'Cloudinary is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.'
    ) as Error & { statusCode?: number; code?: string };
    error.statusCode = 503;
    error.code = 'MEDIA_NOT_CONFIGURED';
    throw error;
  }
  ensureCloudinaryConfigured();

  const publicId = params.publicId.trim();
  if (!SAFE_PUBLIC_ID_RE.test(publicId) || publicId.includes('..')) {
    throw Object.assign(new Error('Invalid Cloudinary asset identifier.'), { statusCode: 400, code: 'INVALID_PUBLIC_ID' });
  }

  const candidateTypes: Array<'image' | 'video' | 'raw'> = params.resourceType
    ? [params.resourceType]
    : ['image', 'video'];

  const pathMatchesOwner = doesPublicIdBelongToUid(publicId, params.uid);

  for (const rType of candidateTypes) {
    try {
      const resource = (await cloudinary.api.resource(publicId, { resource_type: rType })) as {
        context?: { custom?: Record<string, string> };
      };
      const ownerFromContext = resource?.context?.custom?.owner_uid;

      if (ownerFromContext && ownerFromContext !== params.uid) {
        throw Object.assign(new Error('You do not have permission to delete this media asset.'), {
          statusCode: 403,
          code: 'FORBIDDEN_ASSET_DELETE',
        });
      }
      if (!ownerFromContext && !pathMatchesOwner) {
        throw Object.assign(new Error('You do not have permission to delete this media asset.'), {
          statusCode: 403,
          code: 'FORBIDDEN_ASSET_DELETE',
        });
      }

      const destroyRes = (await cloudinary.uploader.destroy(publicId, {
        resource_type: rType,
        invalidate: true,
      })) as { result?: string };
      const resultStr = String(destroyRes?.result || 'unknown');
      return {
        deleted: resultStr === 'ok',
        publicId,
        resourceType: rType,
        result: resultStr,
      };
    } catch (err) {
      const statusCode =
        err && typeof err === 'object' && 'http_code' in err
          ? Number((err as { http_code: unknown }).http_code)
          : err && typeof err === 'object' && 'statusCode' in err
            ? Number((err as { statusCode: unknown }).statusCode)
            : 0;
      if (statusCode === 403) throw err;
      if (statusCode === 404) continue;
      throw err;
    }
  }

  if (!pathMatchesOwner) {
    throw Object.assign(new Error('You do not have permission to delete this media asset.'), {
      statusCode: 403,
      code: 'FORBIDDEN_ASSET_DELETE',
    });
  }

  return {
    deleted: false,
    publicId,
    resourceType: params.resourceType || 'image',
    result: 'not found',
  };
}

export async function deleteFromCloudinary(
  publicId: string | undefined,
  resourceType: 'image' | 'video' = 'image'
): Promise<void> {
  if (!publicId || !isCloudinaryConfigured) return;
  ensureCloudinaryConfigured();
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, invalidate: true });
  } catch (err) {
    console.warn('[TWIBE] Cloudinary asset deletion warning:', err instanceof Error ? err.message : err);
  }
}
