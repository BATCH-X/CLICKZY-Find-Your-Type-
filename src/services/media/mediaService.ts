import { deleteObject, getDownloadURL, ref as storageRef, uploadBytesResumable } from 'firebase/storage';
import { getAuthToken } from '../api.ts';
import { auth, FIREBASE_STORAGE_BUCKET, storage } from '../firebase.ts';

export type MediaCategory = 'profile' | 'posts' | 'stories' | 'chat-media';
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

export const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);
export const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
export const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/ogg',
  'audio/mpeg',
  'audio/wav',
  'audio/aac',
]);

export const MEDIA_LIMITS = {
  maxPostPhotos: 10,
  maxImageBytes: 12 * 1024 * 1024, // 12 MB
  maxAvatarBytes: 8 * 1024 * 1024, // 8 MB
  maxPostVideoBytes: 50 * 1024 * 1024, // 50 MB (Firebase Storage fallback)
  maxCloudinaryPostVideoBytes: 100 * 1024 * 1024, // 100 MB (Cloudinary chunked direct upload)
  maxServerMediaBytes: 40 * 1024 * 1024, // 40 MB (Express multer fallback)
  maxStoryVideoBytes: 35 * 1024 * 1024, // 35 MB (Firebase Storage fallback)
  maxCloudinaryStoryVideoBytes: 50 * 1024 * 1024, // 50 MB (Cloudinary direct upload)
  maxChatVideoBytes: 35 * 1024 * 1024, // 35 MB (Firebase Storage fallback)
  maxCloudinaryChatVideoBytes: 50 * 1024 * 1024, // 50 MB (Cloudinary direct upload)
  maxAudioBytes: 15 * 1024 * 1024, // 15 MB
  chunkSizeBytes: 5 * 1024 * 1024, // 5 MB chunks for Cloudinary chunked video uploads
  chunkThresholdBytes: 6 * 1024 * 1024, // Use chunked upload for videos > 6 MB
  maxOptimizedDimension: 2048,
};

export interface MediaDiagnostic {
  operation: string;
  errorCode: string;
  errorMessage: string;
  requestStatus?: number | string;
  authReady: boolean;
  authUid: string | null;
  storagePath?: string;
  bucket?: string;
  rejectedBy: 'auth' | 'validation' | 'server' | 'storage' | 'firestore' | 'network' | 'canceled';
  timestamp: string;
}

export class MediaOperationError extends Error {
  code: string;
  diagnostic: MediaDiagnostic;
  canceled: boolean;

  constructor(message: string, diagnostic: MediaDiagnostic) {
    super(message);
    this.name = 'MediaOperationError';
    this.code = diagnostic.errorCode;
    this.diagnostic = diagnostic;
    this.canceled = diagnostic.rejectedBy === 'canceled';
  }
}

export function logMediaDiagnostic(diag: MediaDiagnostic): void {
  console.error('[TWIBE Media Diagnostic]', JSON.stringify(diag));
}

function makeFileId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}_${rand.slice(0, 18)}`;
}

function normalizeMime(raw: string): string {
  return (raw || '').split(';')[0].trim().toLowerCase();
}

export function inferMediaKind(file: File): 'image' | 'video' | 'audio' | 'unknown' {
  const mime = normalizeMime(file.type);
  if (ALLOWED_IMAGE_MIMES.has(mime)) return 'image';
  if (ALLOWED_VIDEO_MIMES.has(mime)) return 'video';
  if (ALLOWED_AUDIO_MIMES.has(mime)) return 'audio';
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return 'image';
  if (['mp4', 'm4v', 'mov', 'webm'].includes(ext)) return 'video';
  if (['webm', 'm4a', 'mp3', 'ogg', 'wav', 'aac'].includes(ext)) return 'audio';
  return 'unknown';
}

function getSafeContentType(file: File, kind: 'image' | 'video' | 'audio'): string {
  const mime = normalizeMime(file.type);
  if (kind === 'image' && ALLOWED_IMAGE_MIMES.has(mime)) return mime === 'image/jpg' ? 'image/jpeg' : mime;
  if (kind === 'video' && ALLOWED_VIDEO_MIMES.has(mime)) return mime;
  if (kind === 'audio' && ALLOWED_AUDIO_MIMES.has(mime)) return mime;
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (kind === 'image') {
    if (ext === 'png') return 'image/png';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'gif') return 'image/gif';
    return 'image/jpeg';
  }
  if (kind === 'video') {
    if (ext === 'webm') return 'video/webm';
    if (ext === 'mov') return 'video/quicktime';
    return 'video/mp4';
  }
  if (ext === 'm4a' || ext === 'mp4') return 'audio/mp4';
  if (ext === 'ogg') return 'audio/ogg';
  return 'audio/webm';
}

function getSafeExtension(contentType: string): string {
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'audio/webm': 'webm',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/m4a': 'm4a',
    'audio/ogg': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
    'audio/aac': 'aac',
  };
  return map[contentType] || 'bin';
}

function resolveCloudinaryCategory(
  category: MediaCategory,
  kind: 'image' | 'video' | 'audio',
  prefix?: string
): CloudinaryMediaCategory {
  if (category === 'profile') {
    return prefix?.includes('cover') ? 'cover' : 'profile';
  }
  if (category === 'stories') return 'story';
  if (category === 'chat-media') {
    if (kind === 'audio') return 'message_audio';
    if (kind === 'video') return 'message_video';
    return 'message_photo';
  }
  if (prefix?.includes('thumb')) return 'thumbnail';
  return kind === 'video' ? 'post_video' : 'post_photo';
}

export function validateMediaFile(
  file: File,
  category: MediaCategory,
  expectedKind?: 'image' | 'video' | 'audio'
): { kind: 'image' | 'video' | 'audio'; contentType: string; ext: string } {
  const kind = inferMediaKind(file);
  if (kind === 'unknown' || (expectedKind && kind !== expectedKind)) {
    const label =
      expectedKind === 'image'
        ? 'JPG, JPEG, PNG, WebP, or GIF image'
        : expectedKind === 'video'
          ? 'MP4, WebM, or MOV video'
          : expectedKind === 'audio'
            ? 'audio file'
            : 'JPG, JPEG, PNG, WebP, GIF, MP4, WebM, or MOV file';
    throw new MediaOperationError(`Unsupported file type. Please choose a ${label}.`, {
      operation: `validate:${category}`,
      errorCode: 'INVALID_FILE_TYPE',
      errorMessage: `Unsupported MIME "${file.type}" for file "${file.name}"`,
      authReady: Boolean(auth.currentUser),
      authUid: auth.currentUser?.uid || null,
      rejectedBy: 'validation',
      timestamp: new Date().toISOString(),
    });
  }

  const cloudinaryReady = Boolean(cachedStorageStatus?.cloudinaryConfigured);
  const maxBytes =
    category === 'profile'
      ? MEDIA_LIMITS.maxAvatarBytes
      : kind === 'image'
        ? MEDIA_LIMITS.maxImageBytes
        : kind === 'audio'
          ? MEDIA_LIMITS.maxAudioBytes
          : category === 'stories'
            ? cloudinaryReady
              ? MEDIA_LIMITS.maxCloudinaryStoryVideoBytes
              : MEDIA_LIMITS.maxStoryVideoBytes
            : category === 'chat-media'
              ? cloudinaryReady
                ? MEDIA_LIMITS.maxCloudinaryChatVideoBytes
                : MEDIA_LIMITS.maxChatVideoBytes
              : cloudinaryReady
                ? MEDIA_LIMITS.maxCloudinaryPostVideoBytes
                : MEDIA_LIMITS.maxPostVideoBytes;

  if (file.size === 0) {
    throw new MediaOperationError('Selected file is empty. Please choose another file.', {
      operation: `validate:${category}`,
      errorCode: 'EMPTY_FILE',
      errorMessage: `File "${file.name}" has 0 bytes`,
      authReady: Boolean(auth.currentUser),
      authUid: auth.currentUser?.uid || null,
      rejectedBy: 'validation',
      timestamp: new Date().toISOString(),
    });
  }

  if (file.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new MediaOperationError(`File is too large. Maximum allowed size is ${maxMb} MB.`, {
      operation: `validate:${category}`,
      errorCode: 'FILE_TOO_LARGE',
      errorMessage: `File size ${file.size} exceeds ${maxBytes} bytes`,
      authReady: Boolean(auth.currentUser),
      authUid: auth.currentUser?.uid || null,
      rejectedBy: 'validation',
      timestamp: new Date().toISOString(),
    });
  }

  const contentType = getSafeContentType(file, kind);
  return { kind, contentType, ext: getSafeExtension(contentType) };
}

export function formatDuration(seconds: number | undefined | null): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export interface VideoMetadataResult {
  durationSec: number;
  width: number;
  height: number;
  thumbnailBlob: Blob | null;
  thumbnailDataUrl: string | null;
}

export async function extractVideoMetadata(file: File): Promise<VideoMetadataResult> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    let settled = false;

    const finish = (result: VideoMetadataResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(objectUrl);
      resolve(result);
    };

    const timeout = window.setTimeout(() => {
      finish({ durationSec: 0, width: 0, height: 0, thumbnailBlob: null, thumbnailDataUrl: null });
    }, 6000);

    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = objectUrl;

    video.onerror = () => {
      finish({ durationSec: 0, width: 0, height: 0, thumbnailBlob: null, thumbnailDataUrl: null });
    };

    video.onloadedmetadata = () => {
      const durationSec = Number.isFinite(video.duration) ? Math.min(3600, Math.round(video.duration * 10) / 10) : 0;
      const width = video.videoWidth || 0;
      const height = video.videoHeight || 0;
      const targetTime = durationSec > 0.6 ? Math.min(1, durationSec * 0.15) : 0;
      try {
        video.currentTime = targetTime;
      } catch {
        finish({ durationSec, width, height, thumbnailBlob: null, thumbnailDataUrl: null });
      }
    };

    video.onseeked = () => {
      const durationSec = Number.isFinite(video.duration) ? Math.min(3600, Math.round(video.duration * 10) / 10) : 0;
      const width = video.videoWidth || 0;
      const height = video.videoHeight || 0;
      if (!width || !height) {
        finish({ durationSec, width, height, thumbnailBlob: null, thumbnailDataUrl: null });
        return;
      }
      try {
        const maxSide = 720;
        const scale = Math.min(1, maxSide / Math.max(width, height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish({ durationSec, width, height, thumbnailBlob: null, thumbnailDataUrl: null });
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
        canvas.toBlob(
          (blob) => {
            finish({ durationSec, width, height, thumbnailBlob: blob, thumbnailDataUrl: dataUrl });
          },
          'image/jpeg',
          0.8
        );
      } catch {
        finish({ durationSec, width, height, thumbnailBlob: null, thumbnailDataUrl: null });
      }
    };
  });
}

export async function optimizeImageFile(file: File, maxDimension = MEDIA_LIMITS.maxOptimizedDimension): Promise<{
  file: File;
  width?: number;
  height?: number;
}> {
  const mime = normalizeMime(file.type);
  if (mime === 'image/gif') return { file };

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const { naturalWidth: w, naturalHeight: h } = img;
      URL.revokeObjectURL(objectUrl);
      if (!w || !h || (Math.max(w, h) <= maxDimension && file.size <= 1.8 * 1024 * 1024)) {
        resolve({ file, width: w, height: h });
        return;
      }
      try {
        const scale = Math.min(1, maxDimension / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ file, width: w, height: h });
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const outType = mime === 'image/png' ? 'image/png' : 'image/webp';
        canvas.toBlob(
          (blob) => {
            if (!blob || blob.size >= file.size) {
              resolve({ file, width: w, height: h });
              return;
            }
            const ext = outType === 'image/png' ? 'png' : 'webp';
            const cleanBase = file.name.replace(/\.[^.]+$/, '') || 'photo';
            const optimized = new File([blob], `${cleanBase}.${ext}`, { type: outType });
            resolve({ file: optimized, width: canvas.width, height: canvas.height });
          },
          outType,
          0.86
        );
      } catch {
        resolve({ file, width: w, height: h });
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ file });
    };
    img.src = objectUrl;
  });
}

export interface StorageStatusInfo {
  cloudinaryConfigured: boolean;
  cloudinaryAuthStatus?: string;
  cloudinaryReason?: string | null;
  signedUploadsEnabled?: boolean;
  uploadPresetConfigured?: boolean;
  uploadPresetValid?: boolean | null;
  uploadPresetStatus?: string;
  uploadPresetReason?: string | null;
  firebaseStorageBucketReady: boolean | null;
  storageBucket?: string;
  projectId?: string;
  maxMediaSizeMb?: number;
  serverUploadMaxSizeMb?: number;
  chunkedUploadThresholdMb?: number;
}

let cachedStorageStatus: StorageStatusInfo | null = null;
let cachedServerCheckedAt = 0;

export function resetStorageStatusCache(): void {
  cachedStorageStatus = null;
  cachedServerCheckedAt = 0;
}

export async function getStorageStatus(force = false): Promise<StorageStatusInfo> {
  if (!force && cachedStorageStatus !== null && Date.now() - cachedServerCheckedAt < 60_000) {
    return cachedStorageStatus;
  }
  try {
    const res = await fetch(force ? '/api/storage/status?fresh=1' : '/api/storage/status', {
      credentials: 'include',
    });
    if (!res.ok) {
      cachedStorageStatus = { cloudinaryConfigured: false, firebaseStorageBucketReady: null };
      cachedServerCheckedAt = Date.now();
      return cachedStorageStatus;
    }
    const json = (await res.json()) as {
      configured?: boolean;
      cloudinaryAuthStatus?: string;
      cloudinaryReason?: string | null;
      signedUploadsEnabled?: boolean;
      uploadPresetConfigured?: boolean;
      uploadPresetValid?: boolean | null;
      uploadPresetStatus?: string;
      uploadPresetReason?: string | null;
      firebaseStorageBucketReady?: boolean | null;
      storageBucket?: string;
      projectId?: string;
      maxMediaSizeMb?: number;
      serverUploadMaxSizeMb?: number;
      chunkedUploadThresholdMb?: number;
    };
    cachedStorageStatus = {
      cloudinaryConfigured: Boolean(json.configured),
      cloudinaryAuthStatus: typeof json.cloudinaryAuthStatus === 'string' ? json.cloudinaryAuthStatus : undefined,
      cloudinaryReason: typeof json.cloudinaryReason === 'string' ? json.cloudinaryReason : null,
      signedUploadsEnabled: Boolean(json.signedUploadsEnabled),
      uploadPresetConfigured: Boolean(json.uploadPresetConfigured),
      uploadPresetValid: typeof json.uploadPresetValid === 'boolean' ? json.uploadPresetValid : null,
      uploadPresetStatus: typeof json.uploadPresetStatus === 'string' ? json.uploadPresetStatus : undefined,
      uploadPresetReason: typeof json.uploadPresetReason === 'string' ? json.uploadPresetReason : null,
      firebaseStorageBucketReady:
        typeof json.firebaseStorageBucketReady === 'boolean' ? json.firebaseStorageBucketReady : null,
      storageBucket: json.storageBucket,
      projectId: json.projectId,
      maxMediaSizeMb: typeof json.maxMediaSizeMb === 'number' ? json.maxMediaSizeMb : undefined,
      serverUploadMaxSizeMb: typeof json.serverUploadMaxSizeMb === 'number' ? json.serverUploadMaxSizeMb : 40,
      chunkedUploadThresholdMb: typeof json.chunkedUploadThresholdMb === 'number' ? json.chunkedUploadThresholdMb : 6,
    };
    cachedServerCheckedAt = Date.now();
    return cachedStorageStatus;
  } catch {
    cachedStorageStatus = { cloudinaryConfigured: false, firebaseStorageBucketReady: null };
    cachedServerCheckedAt = Date.now();
    return cachedStorageStatus;
  }
}

export async function isServerStorageConfigured(force = false): Promise<boolean> {
  const status = await getStorageStatus(force);
  return status.cloudinaryConfigured;
}

export interface UploadMediaResult {
  url: string;
  mediaType: 'image' | 'video' | 'audio';
  storagePath: string;
  provider: 'firebase' | 'cloudinary';
  publicId?: string;
  resourceType?: 'image' | 'video' | 'raw';
  format?: string;
  bytes?: number;
  width?: number;
  height?: number;
  durationSec?: number;
  thumbnailUrl?: string;
  playbackUrl?: string;
  cloudinaryCategory?: CloudinaryMediaCategory;
}

async function getBearerAuthHeader(): Promise<string | null> {
  if (auth.currentUser) {
    try {
      const idToken = await auth.currentUser.getIdToken();
      if (idToken) return `Bearer ${idToken}`;
    } catch {
      // Fall back to in-memory token below
    }
  }
  const fallback = getAuthToken();
  return fallback ? `Bearer ${fallback}` : null;
}

interface SignedUploadBundle {
  cloudName: string;
  apiKey: string;
  signature: string;
  timestamp: number;
  uploadUrl: string;
  resourceType: 'image' | 'video' | 'auto';
  folder: string;
  params: Record<string, string | number>;
  maxFileBytes: number;
  chunkedUploadThresholdBytes: number;
}

function buildCloudinaryThumbFromUrl(cloudName: string, publicId: string): string {
  return `https://res.cloudinary.com/${encodeURIComponent(cloudName)}/video/upload/so_0,f_jpg,q_auto,w_720/${publicId}.jpg`;
}

function buildCloudinaryPlaybackFromUrl(cloudName: string, publicId: string): string {
  return `https://res.cloudinary.com/${encodeURIComponent(cloudName)}/video/upload/f_mp4,q_auto/${publicId}.mp4`;
}

async function requestSignedCloudinaryUpload(params: {
  category: CloudinaryMediaCategory;
  contentType: string;
  fileSizeBytes: number;
  fileName: string;
  conversationId?: string;
  relatedId?: string;
  skipUploadPreset?: boolean;
  signal?: AbortSignal;
}): Promise<{ ok: true; data: SignedUploadBundle } | { ok: false; unconfigured: boolean; status: number; error: string }> {
  const authHeader = await getBearerAuthHeader();
  if (!authHeader) {
    return { ok: false, unconfigured: false, status: 401, error: 'Please sign in again before uploading media.' };
  }

  const res = await fetch('/api/storage/sign', {
    method: 'POST',
    credentials: 'include',
    signal: params.signal,
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'CLICKSY',
      Authorization: authHeader,
    },
    body: JSON.stringify({
      category: params.category,
      contentType: params.contentType,
      fileSizeBytes: params.fileSizeBytes,
      fileName: params.fileName.slice(0, 200),
      conversationId: params.conversationId,
      relatedId: params.relatedId,
      ...(params.skipUploadPreset ? { skipUploadPreset: true } : {}),
    }),
  });

  let parsed: Record<string, unknown> = {};
  try {
    parsed = (await res.json()) as Record<string, unknown>;
  } catch {
    parsed = {};
  }

  if (res.ok && parsed.uploadUrl && parsed.signature && parsed.apiKey && parsed.params) {
    return { ok: true, data: parsed as unknown as SignedUploadBundle };
  }

  return {
    ok: false,
    unconfigured:
      parsed.code !== 'CLOUDINARY_INVALID_CREDENTIALS' &&
      (res.status === 503 || parsed.code === 'MEDIA_NOT_CONFIGURED'),
    status: res.status,
    error: typeof parsed.error === 'string' ? parsed.error : `Unable to prepare upload (${res.status}).`,
  };
}

interface CloudinaryUploadResponseJson {
  secure_url?: string;
  public_id?: string;
  resource_type?: string;
  format?: string;
  bytes?: number;
  width?: number;
  height?: number;
  duration?: number;
  error?: { message?: string };
}

function sendCloudinaryXhr(params: {
  uploadUrl: string;
  formData: FormData;
  headers?: Record<string, string>;
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<{ ok: true; json: CloudinaryUploadResponseJson } | { ok: false; status: number; canceled: boolean; network: boolean; error: string }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', params.uploadUrl);
    if (params.headers) {
      Object.entries(params.headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    }

    const onAbort = () => xhr.abort();
    if (params.signal) {
      if (params.signal.aborted) {
        resolve({ ok: false, status: 0, canceled: true, network: false, error: 'Upload canceled.' });
        return;
      }
      params.signal.addEventListener('abort', onAbort, { once: true });
    }

    const cleanup = () => {
      params.signal?.removeEventListener('abort', onAbort);
    };

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        params.onProgress?.(ev.loaded, ev.total);
      }
    };

    xhr.onload = () => {
      cleanup();
      let json: CloudinaryUploadResponseJson = {};
      try {
        json = JSON.parse(xhr.responseText || '{}') as CloudinaryUploadResponseJson;
      } catch {
        json = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve({ ok: true, json });
        return;
      }
      resolve({
        ok: false,
        status: xhr.status,
        canceled: false,
        network: false,
        error: json.error?.message || `Cloudinary upload failed (${xhr.status}).`,
      });
    };

    xhr.onerror = () => {
      cleanup();
      resolve({ ok: false, status: 0, canceled: false, network: true, error: 'Network error uploading media.' });
    };

    xhr.onabort = () => {
      cleanup();
      resolve({ ok: false, status: 0, canceled: true, network: false, error: 'Upload canceled.' });
    };

    xhr.send(params.formData);
  });
}

async function uploadDirectToCloudinary(params: {
  file: File;
  signed: SignedUploadBundle;
  kind: 'image' | 'video' | 'audio';
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
}): Promise<{ ok: true; result: UploadMediaResult } | { ok: false; canceled: boolean; network: boolean; status: number; error: string }> {
  const { signed, file, kind } = params;

  const appendSignedParams = (formData: FormData) => {
    formData.append('api_key', signed.apiKey);
    formData.append('signature', signed.signature);
    Object.entries(signed.params).forEach(([key, val]) => {
      formData.append(key, String(val));
    });
  };

  let finalJson: CloudinaryUploadResponseJson | null = null;
  const shouldChunk =
    (kind === 'video' || kind === 'audio') &&
    file.size > (signed.chunkedUploadThresholdBytes || MEDIA_LIMITS.chunkThresholdBytes);

  if (shouldChunk) {
    const chunkSize = MEDIA_LIMITS.chunkSizeBytes;
    const totalSize = file.size;
    const uniqueUploadId = makeFileId('clz');
    let start = 0;

    while (start < totalSize) {
      const end = Math.min(start + chunkSize, totalSize);
      const chunk = file.slice(start, end);
      const contentRange = `bytes ${start}-${end - 1}/${totalSize}`;

      let attemptOk = false;
      let lastRes: Awaited<ReturnType<typeof sendCloudinaryXhr>> | null = null;

      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const formData = new FormData();
        formData.append('file', chunk, file.name);
        appendSignedParams(formData);

        const res = await sendCloudinaryXhr({
          uploadUrl: signed.uploadUrl,
          formData,
          headers: {
            'X-Unique-Upload-Id': uniqueUploadId,
            'Content-Range': contentRange,
          },
          onProgress: (loaded) => {
            const overall = ((start + loaded) / totalSize) * 100;
            params.onProgress?.(Math.min(98, Math.max(2, Math.round(overall))));
          },
          signal: params.signal,
        });

        lastRes = res;
        if (res.ok) {
          finalJson = res.json;
          attemptOk = true;
          break;
        }
        if (res.canceled || !res.network || attempt >= 2) {
          break;
        }
        await new Promise((r) => window.setTimeout(r, 700 * attempt));
      }

      if (!attemptOk && lastRes && !lastRes.ok) {
        return {
          ok: false,
          canceled: lastRes.canceled,
          network: lastRes.network,
          status: lastRes.status,
          error: lastRes.error,
        };
      }
      start = end;
    }
  } else {
    const formData = new FormData();
    formData.append('file', file);
    appendSignedParams(formData);

    const res = await sendCloudinaryXhr({
      uploadUrl: signed.uploadUrl,
      formData,
      onProgress: (loaded, total) => {
        params.onProgress?.(Math.min(98, Math.max(2, Math.round((loaded / total) * 100))));
      },
      signal: params.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        canceled: res.canceled,
        network: res.network,
        status: res.status,
        error: res.error,
      };
    }
    finalJson = res.json;
  }

  if (!finalJson?.secure_url || !finalJson?.public_id) {
    return {
      ok: false,
      canceled: false,
      network: false,
      status: 502,
      error: 'Cloudinary upload response was incomplete.',
    };
  }

  const resType: 'image' | 'video' | 'raw' =
    finalJson.resource_type === 'video' ? 'video' : finalJson.resource_type === 'raw' ? 'raw' : 'image';
  const isVideoAsset = resType === 'video' && kind === 'video';

  params.onProgress?.(100);
  return {
    ok: true,
    result: {
      url: finalJson.secure_url,
      publicId: finalJson.public_id,
      resourceType: resType,
      mediaType: kind,
      storagePath: '',
      provider: 'cloudinary',
      format: finalJson.format || '',
      bytes: typeof finalJson.bytes === 'number' ? finalJson.bytes : file.size,
      width: typeof finalJson.width === 'number' ? finalJson.width : undefined,
      height: typeof finalJson.height === 'number' ? finalJson.height : undefined,
      durationSec: typeof finalJson.duration === 'number' ? finalJson.duration : undefined,
      thumbnailUrl: isVideoAsset ? buildCloudinaryThumbFromUrl(signed.cloudName, finalJson.public_id) : undefined,
      playbackUrl: isVideoAsset ? buildCloudinaryPlaybackFromUrl(signed.cloudName, finalJson.public_id) : undefined,
    },
  };
}

function mapFirebaseStorageError(err: unknown): {
  code: string;
  message: string;
  status?: number | string;
  userMessage: string;
  rejectedBy: MediaDiagnostic['rejectedBy'];
} {
  const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  const code = errObj && 'code' in errObj ? String(errObj.code || '') : '';
  const rawStatus = errObj && typeof errObj.status_ === 'number' ? errObj.status_ : undefined;
  const customData =
    errObj && errObj.customData && typeof errObj.customData === 'object'
      ? (errObj.customData as Record<string, unknown>)
      : null;
  const serverResponse = customData && typeof customData.serverResponse === 'string' ? customData.serverResponse : '';
  const message = err instanceof Error ? err.message : String(err);
  const lower = `${code} ${message} ${serverResponse}`.toLowerCase();

  if (code === 'storage/canceled' || lower.includes('canceled')) {
    return {
      code: code || 'storage/canceled',
      message,
      status: rawStatus,
      userMessage: 'Upload canceled.',
      rejectedBy: 'canceled',
    };
  }
  if (
    rawStatus === 404 ||
    code === 'storage/bucket-not-found' ||
    code === 'storage/project-not-found' ||
    lower.includes('"code":404') ||
    lower.includes('"code": 404') ||
    lower.includes('bucket does not exist') ||
    lower.includes('not found.')
  ) {
    return {
      code: 'storage/bucket-not-found',
      message: serverResponse || message,
      status: 404,
      userMessage:
        'Media storage is not configured yet. Add Cloudinary credentials on the server (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) or enable Firebase Storage in Firebase Console.',
      rejectedBy: 'storage',
    };
  }
  if (
    rawStatus === 401 ||
    rawStatus === 403 ||
    code === 'storage/unauthorized' ||
    code === 'storage/unauthenticated' ||
    lower.includes('permission') ||
    lower.includes('unauthorized')
  ) {
    return {
      code: code || 'storage/unauthorized',
      message: serverResponse || message,
      status: rawStatus,
      userMessage:
        'Storage rejected this upload. Make sure you are signed in and storage security rules are deployed.',
      rejectedBy: 'storage',
    };
  }
  if (code === 'storage/quota-exceeded' || lower.includes('quota')) {
    return {
      code: code || 'storage/quota-exceeded',
      message: serverResponse || message,
      status: rawStatus,
      userMessage: 'Storage quota exceeded. Please try again later or upgrade your storage plan.',
      rejectedBy: 'storage',
    };
  }
  if (code === 'storage/retry-limit-exceeded' || lower.includes('network') || lower.includes('offline')) {
    return {
      code: code || 'storage/network-error',
      message: serverResponse || message,
      status: rawStatus,
      userMessage: 'Network error during upload. Check your connection and retry.',
      rejectedBy: 'network',
    };
  }
  if (code === 'storage/object-not-found') {
    return {
      code: code || 'storage/object-not-found',
      message: serverResponse || message,
      status: rawStatus,
      userMessage: 'Uploaded file could not be verified in storage. Please retry.',
      rejectedBy: 'storage',
    };
  }
  return {
    code: code || 'storage/unknown',
    message: serverResponse || message,
    status: rawStatus,
    userMessage: 'Unable to upload media right now. Check storage configuration or try again.',
    rejectedBy: 'storage',
  };
}

async function uploadViaServerXhr(params: {
  file: File;
  folder: 'posts' | 'avatars' | 'covers' | 'messages' | 'stories' | 'thumbnails';
  category: CloudinaryMediaCategory;
  conversationId?: string;
  relatedId?: string;
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
}): Promise<
  | { ok: true; result: UploadMediaResult }
  | { ok: false; unconfigured: boolean; status: number; error: string }
> {
  const authHeader = await getBearerAuthHeader();
  if (!authHeader) {
    return { ok: false, unconfigured: false, status: 401, error: 'Please sign in again before uploading media.' };
  }

  return new Promise((resolve) => {
    const formData = new FormData();
    formData.append('file', params.file);
    formData.append('folder', params.folder);
    formData.append('category', params.category);
    if (params.conversationId) formData.append('conversationId', params.conversationId);
    if (params.relatedId) formData.append('relatedId', params.relatedId);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/storage/upload');
    xhr.setRequestHeader('X-Requested-With', 'CLICKSY');
    xhr.setRequestHeader('Authorization', authHeader);
    xhr.withCredentials = true;

    const onAbort = () => xhr.abort();
    if (params.signal) {
      if (params.signal.aborted) {
        resolve({ ok: false, unconfigured: false, status: 0, error: 'Upload canceled.' });
        return;
      }
      params.signal.addEventListener('abort', onAbort, { once: true });
    }

    const cleanup = () => {
      params.signal?.removeEventListener('abort', onAbort);
    };

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        params.onProgress?.(Math.min(95, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      cleanup();
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as {
          url?: string;
          publicId?: string;
          resourceType?: 'image' | 'video' | 'raw';
          mediaType?: 'image' | 'video' | 'audio';
          format?: string;
          bytes?: number;
          width?: number;
          height?: number;
          durationSec?: number;
          thumbnailUrl?: string;
          playbackUrl?: string;
          code?: string;
          error?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.url) {
          params.onProgress?.(100);
          resolve({
            ok: true,
            result: {
              url: parsed.url,
              publicId: parsed.publicId,
              resourceType: parsed.resourceType,
              mediaType: parsed.mediaType || 'image',
              format: parsed.format,
              bytes: parsed.bytes,
              width: parsed.width,
              height: parsed.height,
              durationSec: parsed.durationSec,
              thumbnailUrl: parsed.thumbnailUrl,
              playbackUrl: parsed.playbackUrl,
              storagePath: '',
              provider: 'cloudinary',
              cloudinaryCategory: params.category,
            },
          });
          return;
        }
        resolve({
          ok: false,
          unconfigured: xhr.status === 503 || parsed.code === 'MEDIA_NOT_CONFIGURED',
          status: xhr.status,
          error: parsed.error || `Upload failed (${xhr.status}).`,
        });
      } catch {
        resolve({
          ok: false,
          unconfigured: xhr.status === 503,
          status: xhr.status,
          error: `Upload failed (${xhr.status}).`,
        });
      }
    };

    xhr.onerror = () => {
      cleanup();
      resolve({ ok: false, unconfigured: false, status: 0, error: 'Network error uploading media.' });
    };

    xhr.onabort = () => {
      cleanup();
      resolve({ ok: false, unconfigured: false, status: 0, error: 'Upload canceled.' });
    };

    xhr.send(formData);
  });
}

async function uploadToFirebaseStorageOnce(params: {
  file: File | Blob;
  storagePath: string;
  contentType: string;
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const ref = storageRef(storage, params.storagePath);
  return new Promise<string>((resolve, reject) => {
    if (params.signal?.aborted) {
      reject(Object.assign(new Error('Upload canceled.'), { code: 'storage/canceled' }));
      return;
    }

    const task = uploadBytesResumable(ref, params.file, {
      contentType: params.contentType,
      cacheControl: 'public, max-age=31536000, immutable',
    });

    const onAbort = () => {
      task.cancel();
    };
    params.signal?.addEventListener('abort', onAbort, { once: true });

    const cleanup = () => {
      params.signal?.removeEventListener('abort', onAbort);
    };

    task.on(
      'state_changed',
      (snap) => {
        if (snap.totalBytes > 0) {
          params.onProgress?.(Math.min(98, Math.round((snap.bytesTransferred / snap.totalBytes) * 100)));
        }
      },
      (err) => {
        cleanup();
        reject(err);
      },
      async () => {
        cleanup();
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          params.onProgress?.(100);
          resolve(url);
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}

export async function uploadUserMedia(params: {
  uid: string;
  file: File | Blob;
  fileName?: string;
  contentType?: string;
  category: MediaCategory;
  cloudinaryCategory?: CloudinaryMediaCategory;
  conversationId?: string;
  relatedId?: string;
  prefix?: string;
  expectedKind?: 'image' | 'video' | 'audio';
  optimizeImage?: boolean;
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
  retries?: number;
}): Promise<UploadMediaResult> {
  const currentUid = auth.currentUser?.uid || null;
  if (!currentUid || currentUid !== params.uid) {
    const diag: MediaDiagnostic = {
      operation: `upload:${params.category}`,
      errorCode: 'AUTH_REQUIRED',
      errorMessage: currentUid ? 'Authenticated UID does not match target upload path.' : 'No authenticated Firebase user.',
      authReady: Boolean(currentUid),
      authUid: currentUid,
      bucket: FIREBASE_STORAGE_BUCKET,
      rejectedBy: 'auth',
      timestamp: new Date().toISOString(),
    };
    logMediaDiagnostic(diag);
    throw new MediaOperationError('Please sign in again before uploading media.', diag);
  }

  let uploadFile: File;
  let width: number | undefined;
  let height: number | undefined;

  if (params.file instanceof File) {
    uploadFile = params.file;
  } else {
    const ct = params.contentType || params.file.type || 'image/jpeg';
    const ext = getSafeExtension(ct);
    uploadFile = new File([params.file], params.fileName || `${params.prefix || 'media'}.${ext}`, { type: ct });
  }

  // Refresh storage status first so size limits reflect the active provider (Cloudinary 100 MB vs Firebase 50 MB).
  const storageStatus = await getStorageStatus();
  const validated = validateMediaFile(uploadFile, params.category, params.expectedKind);

  if (validated.kind === 'image' && params.optimizeImage !== false) {
    const optimized = await optimizeImageFile(uploadFile);
    uploadFile = optimized.file;
    width = optimized.width;
    height = optimized.height;
  }

  const finalContentType = getSafeContentType(uploadFile, validated.kind);
  const finalExt = getSafeExtension(finalContentType);
  const prefix = params.prefix || (validated.kind === 'video' ? 'vid' : validated.kind === 'audio' ? 'aud' : 'img');
  const cloudinaryCategory =
    params.cloudinaryCategory || resolveCloudinaryCategory(params.category, validated.kind, params.prefix);

  const safeConversationId =
    params.category === 'chat-media' &&
    typeof params.conversationId === 'string' &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(params.conversationId)
      ? params.conversationId
      : '';
  const storagePath = safeConversationId
    ? `conversations/${safeConversationId}/media/${params.uid}_${makeFileId(prefix)}.${finalExt}`
    : `users/${params.uid}/${params.category}/${makeFileId(prefix)}.${finalExt}`;

  params.onProgress?.(2);

  // 1) Preferred path: Authenticated signed direct-to-Cloudinary upload (supports chunked video uploads up to 100 MB).
  if (storageStatus.cloudinaryConfigured) {
    const signRes = await requestSignedCloudinaryUpload({
      category: cloudinaryCategory,
      contentType: finalContentType,
      fileSizeBytes: uploadFile.size,
      fileName: uploadFile.name,
      conversationId: safeConversationId || undefined,
      relatedId: params.relatedId,
      signal: params.signal,
    }).catch((err) => ({
      ok: false as const,
      unconfigured: false,
      status: 0,
      error: params.signal?.aborted ? 'Upload canceled.' : err instanceof Error ? err.message : 'Network error signing upload.',
    }));

    if (signRes.ok) {
      let directRes = await uploadDirectToCloudinary({
        file: uploadFile,
        signed: signRes.data,
        kind: validated.kind,
        onProgress: params.onProgress,
        signal: params.signal,
      });

      const presetError =
        !directRes.ok &&
        Boolean(signRes.data.params.upload_preset) &&
        /upload preset not found|invalid upload preset|must be whitelisted for unsigned/i.test(directRes.error);

      if (presetError) {
        const retrySign = await requestSignedCloudinaryUpload({
          category: cloudinaryCategory,
          contentType: finalContentType,
          fileSizeBytes: uploadFile.size,
          fileName: uploadFile.name,
          conversationId: safeConversationId || undefined,
          relatedId: params.relatedId,
          skipUploadPreset: true,
          signal: params.signal,
        }).catch(() => null);

        if (retrySign?.ok) {
          directRes = await uploadDirectToCloudinary({
            file: uploadFile,
            signed: retrySign.data,
            kind: validated.kind,
            onProgress: params.onProgress,
            signal: params.signal,
          });
        }
      }

      if (directRes.ok) {
        return {
          ...directRes.result,
          width: directRes.result.width ?? width,
          height: directRes.result.height ?? height,
          cloudinaryCategory,
        };
      }

      if (directRes.canceled || params.signal?.aborted) {
        const diag: MediaDiagnostic = {
          operation: `upload:${cloudinaryCategory}`,
          errorCode: 'UPLOAD_CANCELED',
          errorMessage: 'Upload canceled by user.',
          requestStatus: directRes.status,
          authReady: true,
          authUid: currentUid,
          rejectedBy: 'canceled',
          timestamp: new Date().toISOString(),
        };
        throw new MediaOperationError('Upload canceled.', diag);
      }

      // If direct browser upload hit a network error (or persistent preset rejection) on a smaller file, fall back to authenticated Express route.
      const serverMaxBytes = (storageStatus.serverUploadMaxSizeMb || 40) * 1024 * 1024;
      const shouldFallbackToServer =
        (directRes.network ||
          /upload preset not found|invalid upload preset|must be whitelisted for unsigned/i.test(directRes.error)) &&
        uploadFile.size <= serverMaxBytes;
      if (!shouldFallbackToServer) {
        const diag: MediaDiagnostic = {
          operation: `upload:${cloudinaryCategory}`,
          errorCode: `CLOUDINARY_${directRes.status || 'ERROR'}`,
          errorMessage: directRes.error,
          requestStatus: directRes.status,
          authReady: true,
          authUid: currentUid,
          rejectedBy: directRes.network ? 'network' : 'storage',
          timestamp: new Date().toISOString(),
        };
        logMediaDiagnostic(diag);
        throw new MediaOperationError(directRes.error, diag);
      }
    } else if (params.signal?.aborted || signRes.error === 'Upload canceled.') {
      const diag: MediaDiagnostic = {
        operation: `upload:${cloudinaryCategory}`,
        errorCode: 'UPLOAD_CANCELED',
        errorMessage: 'Upload canceled by user.',
        requestStatus: signRes.status,
        authReady: true,
        authUid: currentUid,
        rejectedBy: 'canceled',
        timestamp: new Date().toISOString(),
      };
      throw new MediaOperationError('Upload canceled.', diag);
    } else if (signRes.unconfigured) {
      cachedStorageStatus = { ...storageStatus, cloudinaryConfigured: false };
    } else if (signRes.status === 400 || signRes.status === 401 || signRes.status === 403 || signRes.status === 413 || signRes.status === 503) {
      const diag: MediaDiagnostic = {
        operation: `sign:${cloudinaryCategory}`,
        errorCode: `SIGN_${signRes.status}`,
        errorMessage: signRes.error,
        requestStatus: signRes.status,
        authReady: signRes.status !== 401,
        authUid: currentUid,
        rejectedBy: signRes.status === 401 ? 'auth' : signRes.status === 503 ? 'storage' : 'validation',
        timestamp: new Date().toISOString(),
      };
      logMediaDiagnostic(diag);
      throw new MediaOperationError(signRes.error, diag);
    }

    // Authenticated server-side upload fallback (for <= 40 MB files when direct upload couldn't connect)
    if (cachedStorageStatus?.cloudinaryConfigured) {
      const serverMaxMb = storageStatus.serverUploadMaxSizeMb || Math.round(MEDIA_LIMITS.maxServerMediaBytes / (1024 * 1024));
      if (uploadFile.size > serverMaxMb * 1024 * 1024) {
        const diag: MediaDiagnostic = {
          operation: `upload:${cloudinaryCategory}`,
          errorCode: 'FILE_TOO_LARGE',
          errorMessage: `Direct upload failed and file exceeds server fallback limit (${serverMaxMb} MB).`,
          authReady: true,
          authUid: currentUid,
          rejectedBy: 'validation',
          timestamp: new Date().toISOString(),
        };
        logMediaDiagnostic(diag);
        throw new MediaOperationError(
          `Direct video upload was interrupted and the file exceeds the ${serverMaxMb} MB server fallback limit. Please check your connection and retry.`,
          diag
        );
      }
      const serverFolder =
        cloudinaryCategory === 'profile'
          ? 'avatars'
          : cloudinaryCategory === 'cover'
            ? 'covers'
            : cloudinaryCategory === 'thumbnail'
              ? 'thumbnails'
              : params.category === 'chat-media'
                ? 'messages'
                : params.category === 'stories'
                  ? 'stories'
                  : 'posts';
      const serverRes = await uploadViaServerXhr({
        file: uploadFile,
        folder: serverFolder,
        category: cloudinaryCategory,
        conversationId: safeConversationId || undefined,
        relatedId: params.relatedId,
        onProgress: params.onProgress,
        signal: params.signal,
      });
      if (serverRes.ok) {
        return {
          ...serverRes.result,
          width: serverRes.result.width ?? width,
          height: serverRes.result.height ?? height,
          cloudinaryCategory,
        };
      }
      if (params.signal?.aborted || serverRes.error === 'Upload canceled.') {
        const diag: MediaDiagnostic = {
          operation: `upload:${cloudinaryCategory}`,
          errorCode: 'UPLOAD_CANCELED',
          errorMessage: 'Upload canceled by user.',
          requestStatus: serverRes.status,
          authReady: true,
          authUid: currentUid,
          rejectedBy: 'canceled',
          timestamp: new Date().toISOString(),
        };
        throw new MediaOperationError('Upload canceled.', diag);
      }
      if (!serverRes.unconfigured) {
        const diag: MediaDiagnostic = {
          operation: `upload:${cloudinaryCategory}`,
          errorCode: `SERVER_${serverRes.status || 'ERROR'}`,
          errorMessage: serverRes.error,
          requestStatus: serverRes.status,
          authReady: true,
          authUid: currentUid,
          rejectedBy: 'server',
          timestamp: new Date().toISOString(),
        };
        logMediaDiagnostic(diag);
        throw new MediaOperationError(serverRes.error, diag);
      }
      cachedStorageStatus = { ...storageStatus, cloudinaryConfigured: false };
    }
  }

  // 2) Fail fast if neither Cloudinary nor Firebase Storage is configured.
  if (storageStatus.firebaseStorageBucketReady === false) {
    const diag: MediaDiagnostic = {
      operation: `upload:${params.category}`,
      errorCode: 'MEDIA_NOT_CONFIGURED',
      errorMessage: `Neither Cloudinary nor Firebase Storage bucket "${FIREBASE_STORAGE_BUCKET}" is configured.`,
      requestStatus: 503,
      authReady: Boolean(auth.currentUser),
      authUid: auth.currentUser?.uid || null,
      storagePath,
      bucket: FIREBASE_STORAGE_BUCKET,
      rejectedBy: 'storage',
      timestamp: new Date().toISOString(),
    };
    logMediaDiagnostic(diag);
    throw new MediaOperationError(
      'Media storage is not configured yet. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET on the server (or enable Firebase Storage in Firebase Console) to upload photos and videos.',
      diag
    );
  }

  // 3) Preserved Firebase Storage fallback (never abruptly removed).
  const maxAttempts = Math.max(1, (params.retries ?? 1) + 1);
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const url = await uploadToFirebaseStorageOnce({
        file: uploadFile,
        storagePath,
        contentType: finalContentType,
        onProgress: params.onProgress,
        signal: params.signal,
      });
      return {
        url,
        mediaType: validated.kind,
        storagePath,
        provider: 'firebase',
        resourceType: validated.kind === 'image' ? 'image' : 'video',
        format: finalExt,
        bytes: uploadFile.size,
        width,
        height,
        cloudinaryCategory,
      };
    } catch (err) {
      lastError = err;
      const mapped = mapFirebaseStorageError(err);
      if (mapped.code === 'storage/bucket-not-found') {
        cachedStorageStatus = {
          ...storageStatus,
          cloudinaryConfigured: false,
          firebaseStorageBucketReady: false,
        };
        cachedServerCheckedAt = Date.now();
      }
      if (mapped.rejectedBy === 'canceled' || mapped.rejectedBy === 'storage' || attempt >= maxAttempts) {
        const diag: MediaDiagnostic = {
          operation: `upload:${params.category}`,
          errorCode: mapped.code,
          errorMessage: mapped.message,
          requestStatus: mapped.status ?? mapped.code,
          authReady: Boolean(auth.currentUser),
          authUid: auth.currentUser?.uid || null,
          storagePath,
          bucket: FIREBASE_STORAGE_BUCKET,
          rejectedBy: mapped.rejectedBy,
          timestamp: new Date().toISOString(),
        };
        if (mapped.rejectedBy !== 'canceled') {
          logMediaDiagnostic(diag);
        }
        throw new MediaOperationError(mapped.userMessage, diag);
      }
      await new Promise((r) => window.setTimeout(r, 700 * attempt));
    }
  }

  const mapped = mapFirebaseStorageError(lastError);
  const diag: MediaDiagnostic = {
    operation: `upload:${params.category}`,
    errorCode: mapped.code,
    errorMessage: mapped.message,
    authReady: Boolean(auth.currentUser),
    authUid: auth.currentUser?.uid || null,
    storagePath,
    bucket: FIREBASE_STORAGE_BUCKET,
    rejectedBy: mapped.rejectedBy,
    timestamp: new Date().toISOString(),
  };
  logMediaDiagnostic(diag);
  throw new MediaOperationError(mapped.userMessage, diag);
}

/**
 * Safely extracts a Cloudinary public_id and resourceType from a res.cloudinary.com URL.
 */
export function parseCloudinaryAssetFromUrl(url: string | undefined): {
  publicId: string;
  resourceType: 'image' | 'video' | 'raw';
} | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.endsWith('res.cloudinary.com')) return null;
    const match = /\/(image|video|raw)\/upload\/(?:[^/]+\/)*?(?:v\d+\/)?(clicksy\/.+?)(?:\.[a-zA-Z0-9]+)?$/.exec(
      decodeURIComponent(parsed.pathname)
    );
    if (!match) return null;
    return {
      resourceType: match[1] as 'image' | 'video' | 'raw',
      publicId: match[2],
    };
  } catch {
    return null;
  }
}

function isOwnedStoragePath(uid: string, candidatePath: string): boolean {
  if (candidatePath.startsWith(`users/${uid}/`) || candidatePath.startsWith(`avatars/${uid}/`)) {
    return true;
  }
  const escapedUid = uid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|/)conversations/[a-zA-Z0-9_-]{1,128}/media/${escapedUid}_[a-zA-Z0-9._-]+$`).test(candidatePath);
}

/**
 * Safely deletes a Firebase Storage file owned by `uid`.
 * Accepts a storagePath (`users/{uid}/...` or `conversations/{conversationId}/media/{uid}_...`)
 * or a Firebase Storage download URL for those paths.
 * Never throws so callers can run best-effort cleanup after DB commits or rollback.
 */
export async function deleteFirebaseMediaSafe(uid: string, pathOrUrl: string | undefined): Promise<void> {
  if (!uid || !pathOrUrl) return;
  try {
    if (isOwnedStoragePath(uid, pathOrUrl)) {
      await deleteObject(storageRef(storage, pathOrUrl));
      return;
    }
    const parsed = new URL(pathOrUrl);
    if (!parsed.hostname.includes('firebasestorage.googleapis.com')) return;
    const decodedPath = decodeURIComponent(parsed.pathname);
    if (
      !decodedPath.includes(`/users/${uid}/`) &&
      !decodedPath.includes(`/avatars/${uid}/`) &&
      !isOwnedStoragePath(uid, decodedPath)
    ) {
      return;
    }
    await deleteObject(storageRef(storage, pathOrUrl));
  } catch {
    // Non-fatal best-effort cleanup
  }
}

/**
 * Safely deletes a Cloudinary asset via the authenticated backend route (verifies ownership).
 * Never throws so callers can run best-effort cleanup after Firestore updates or rollbacks.
 */
export async function deleteCloudinaryMediaSafe(params: {
  publicId?: string;
  url?: string;
  resourceType?: 'image' | 'video' | 'raw';
}): Promise<boolean> {
  const fromUrl = !params.publicId ? parseCloudinaryAssetFromUrl(params.url) : null;
  const publicId = (params.publicId || fromUrl?.publicId || '').trim();
  if (!publicId || !publicId.startsWith('clicksy/')) return false;
  const resourceType = params.resourceType || fromUrl?.resourceType;

  try {
    const authHeader = await getBearerAuthHeader();
    if (!authHeader) return false;
    const res = await fetch('/api/storage/delete', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CLICKSY',
        Authorization: authHeader,
      },
      body: JSON.stringify({ publicId, resourceType }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { deleted?: boolean };
    return Boolean(data.deleted);
  } catch {
    return false;
  }
}

/**
 * Unified safe media deletion covering both Cloudinary (backend ownership check)
 * and legacy Firebase Storage (existing path/URL owner check).
 */
export async function deleteMediaAssetSafe(params: {
  uid: string;
  pathOrUrl?: string;
  publicId?: string;
  resourceType?: 'image' | 'video' | 'raw';
}): Promise<void> {
  const { uid, pathOrUrl, publicId, resourceType } = params;
  if (publicId || (pathOrUrl && pathOrUrl.includes('res.cloudinary.com'))) {
    await deleteCloudinaryMediaSafe({ publicId, url: pathOrUrl, resourceType });
    return;
  }
  if (uid && pathOrUrl) {
    await deleteFirebaseMediaSafe(uid, pathOrUrl);
  }
}
