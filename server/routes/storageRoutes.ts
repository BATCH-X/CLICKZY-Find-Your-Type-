import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import rateLimit from 'express-rate-limit';
import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import {
  ALLOWED_CLOUDINARY_CATEGORIES,
  createSignedCloudinaryUpload,
  getCloudinaryResourceType,
  getMaxBytesForCategory,
  invalidateUploadPresetCache,
  pingCloudinaryApi,
  resolveUsableUploadPreset,
  uploadBufferToCloudinary,
  verifyAndDeleteCloudinaryAsset,
  type CloudinaryMediaCategory,
} from '../config/cloudinary.ts';
import { env, isCloudinaryConfigured } from '../config/env.ts';
import { requireFirebaseAuth, type FirebaseAuthRequest } from '../middleware/firebaseAuth.ts';
import { isAudioMime, isVideoMime, uploadPostMedia } from '../middleware/upload.ts';

const router = Router();

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);
const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/ogg',
  'audio/mpeg',
  'audio/wav',
  'audio/aac',
]);

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many uploads. Please wait a few minutes and try again.' },
});

const signLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many upload requests. Please wait a moment and try again.' },
});

const deleteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many delete requests. Please wait a moment and try again.' },
});

const LEGACY_FOLDER_TO_CATEGORY: Record<string, CloudinaryMediaCategory> = {
  posts: 'post_photo',
  avatars: 'profile',
  covers: 'cover',
  messages: 'message_photo',
  stories: 'story',
  thumbnails: 'thumbnail',
};

const signSchema = z.object({
  category: z.enum([
    'profile',
    'cover',
    'post_photo',
    'post_video',
    'thumbnail',
    'story',
    'message_photo',
    'message_video',
    'message_audio',
  ]),
  contentType: z.string().min(3).max(120),
  fileSizeBytes: z.number().int().positive().max(100 * 1024 * 1024),
  fileName: z.string().max(200).optional(),
  conversationId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
  relatedId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
  skipUploadPreset: z.boolean().optional(),
});

const deleteSchema = z.object({
  publicId: z.string().min(8).max(260),
  resourceType: z.enum(['image', 'video', 'raw']).optional(),
});

function normalizeMime(raw: string): string {
  return (raw || '').split(';')[0].trim().toLowerCase();
}

function formatCloudinaryCredentialError(reason?: string): string {
  const cleanReason = (reason || '').trim();
  const lower = cleanReason.toLowerCase();
  if (lower.includes('unknown api_key') || lower.includes('invalid api_key')) {
    return 'Cloudinary did not recognize CLOUDINARY_API_KEY for the configured CLOUDINARY_CLOUD_NAME (unknown api_key). Verify both come from the same Cloudinary account.';
  }
  if (lower.includes('cloud_name')) {
    return 'Cloudinary could not find the configured CLOUDINARY_CLOUD_NAME. Verify the Cloud name matches your Cloudinary Dashboard.';
  }
  if (lower.includes('mismatch') || lower.includes('signature')) {
    return 'Cloudinary rejected CLOUDINARY_API_SECRET (api_secret mismatch). Verify CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET match the same Cloudinary account.';
  }
  return 'Cloudinary rejected the server API credentials. Verify CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET match the same Cloudinary account.';
}

function isMimeAllowedForCategory(category: CloudinaryMediaCategory, mime: string): boolean {
  if (category === 'profile' || category === 'cover' || category === 'post_photo' || category === 'thumbnail' || category === 'message_photo') {
    return ALLOWED_IMAGE_MIMES.has(mime);
  }
  if (category === 'post_video' || category === 'message_video') {
    return ALLOWED_VIDEO_MIMES.has(mime);
  }
  if (category === 'message_audio') {
    return ALLOWED_AUDIO_MIMES.has(mime);
  }
  // story allows image or video
  return ALLOWED_IMAGE_MIMES.has(mime) || ALLOWED_VIDEO_MIMES.has(mime);
}

function readFirebaseConfig(): { projectId: string; storageBucket: string } {
  try {
    const raw = readFileSync(resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string; storageBucket?: string };
    return {
      projectId: typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '',
      storageBucket: typeof parsed.storageBucket === 'string' ? parsed.storageBucket.trim() : '',
    };
  } catch {
    return { projectId: '', storageBucket: '' };
  }
}

let cachedBucketReady: boolean | null = null;
let cachedBucketCheckedAt = 0;

async function checkFirebaseStorageBucketReady(force = false): Promise<{
  ready: boolean | null;
  bucket: string;
  projectId: string;
}> {
  const { projectId, storageBucket } = readFirebaseConfig();
  if (!storageBucket) {
    return { ready: false, bucket: '', projectId };
  }
  if (!force && cachedBucketCheckedAt > 0 && Date.now() - cachedBucketCheckedAt < 60_000) {
    return { ready: cachedBucketReady, bucket: storageBucket, projectId };
  }
  try {
    const probeUrl = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(storageBucket)}/o`;
    const response = await fetch(probeUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(3000),
    });
    // 404 means the Firebase Storage bucket has not been initialized yet;
    // 200, 401, or 403 all confirm the bucket exists.
    const ready = response.status === 404 ? false : true;
    cachedBucketReady = ready;
    cachedBucketCheckedAt = Date.now();
    return { ready, bucket: storageBucket, projectId };
  } catch {
    cachedBucketReady = null;
    cachedBucketCheckedAt = Date.now();
    return { ready: null, bucket: storageBucket, projectId };
  }
}

router.get('/status', async (req: FirebaseAuthRequest, res: Response) => {
  const force = req.query.fresh === '1';
  const firebase = isCloudinaryConfigured
    ? { ready: null, bucket: readFirebaseConfig().storageBucket, projectId: readFirebaseConfig().projectId }
    : await checkFirebaseStorageBucketReady(force);

  const [presetInfo, pingInfo] = isCloudinaryConfigured
    ? await Promise.all([resolveUsableUploadPreset(force), pingCloudinaryApi(force)])
    : [
        { preset: null, status: 'unset' as const, httpCode: undefined, reason: undefined },
        { reachable: false, authenticated: false, status: 'unconfigured' as const, httpCode: undefined, reason: undefined },
      ];

  const anyReady = (isCloudinaryConfigured && pingInfo.status !== 'invalid_credentials') || firebase.ready === true;
  res.json({
    provider: isCloudinaryConfigured
      ? 'cloudinary'
      : firebase.ready === true
        ? 'firebase-storage'
        : 'unconfigured',
    configured: isCloudinaryConfigured,
    cloudinaryAuthStatus: pingInfo.status,
    cloudinaryHttpCode: pingInfo.httpCode ?? null,
    cloudinaryReason: pingInfo.reason ?? null,
    signedUploadsEnabled: isCloudinaryConfigured && pingInfo.status !== 'invalid_credentials',
    uploadPresetConfigured: Boolean(env.cloudinary.uploadPreset),
    uploadPresetValid:
      !env.cloudinary.uploadPreset
        ? null
        : presetInfo.status === 'valid'
          ? true
          : presetInfo.status === 'missing' || presetInfo.status === 'unsigned'
            ? false
            : null,
    uploadPresetStatus: presetInfo.status,
    uploadPresetHttpCode: presetInfo.httpCode ?? null,
    uploadPresetReason: presetInfo.reason ?? null,
    firebaseStorageBucketReady: firebase.ready,
    storageBucket: firebase.bucket,
    projectId: firebase.projectId,
    mediaReady: anyReady,
    maxImageSizeMb: 12,
    maxMediaSizeMb: isCloudinaryConfigured ? 100 : 50,
    serverUploadMaxSizeMb: 40,
    chunkedUploadThresholdMb: 6,
  });
});

router.post(
  '/sign',
  signLimiter,
  requireFirebaseAuth,
  async (req: FirebaseAuthRequest, res: Response, next: NextFunction) => {
    try {
      if (!isCloudinaryConfigured) {
        res.status(503).json({
          error:
            'Cloudinary is not configured yet. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET on the server.',
          code: 'MEDIA_NOT_CONFIGURED',
        });
        return;
      }

      const parsed = signSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid upload signature request.',
          code: 'INVALID_UPLOAD_REQUEST',
        });
        return;
      }

      const uid = req.firebaseUser?.uid || '';
      const { category, contentType, fileSizeBytes, conversationId, relatedId, skipUploadPreset } = parsed.data;
      const mime = normalizeMime(contentType);

      if (!ALLOWED_CLOUDINARY_CATEGORIES.has(category)) {
        res.status(400).json({ error: 'Unsupported media category.', code: 'INVALID_CATEGORY' });
        return;
      }

      if (!isMimeAllowedForCategory(category, mime)) {
        res.status(400).json({
          error: 'Unsupported file type for this upload category.',
          code: 'INVALID_FILE_TYPE',
        });
        return;
      }

      if (
        (category === 'message_photo' || category === 'message_video' || category === 'message_audio') &&
        !conversationId
      ) {
        res.status(400).json({
          error: 'Conversation ID is required for message attachments.',
          code: 'MISSING_CONVERSATION_ID',
        });
        return;
      }

      const resourceType = getCloudinaryResourceType(category, mime);
      const maxBytes = getMaxBytesForCategory(category, resourceType);
      if (fileSizeBytes > maxBytes) {
        const maxMb = Math.round(maxBytes / (1024 * 1024));
        res.status(413).json({
          error: `File is too large. Maximum allowed size for this upload is ${maxMb} MB.`,
          code: 'FILE_TOO_LARGE',
        });
        return;
      }

      if (skipUploadPreset) {
        invalidateUploadPresetCache();
      }
      const pingInfo = await pingCloudinaryApi(Boolean(skipUploadPreset));
      if (pingInfo.status === 'invalid_credentials') {
        res.status(503).json({
          error: formatCloudinaryCredentialError(pingInfo.reason),
          code: 'CLOUDINARY_INVALID_CREDENTIALS',
        });
        return;
      }

      const presetInfo = skipUploadPreset ? { preset: null } : await resolveUsableUploadPreset();

      const signed = createSignedCloudinaryUpload({
        uid,
        category,
        resourceType,
        conversationId,
        relatedId,
        resolvedPreset: presetInfo.preset,
        skipUploadPreset,
      });

      res.json(signed);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/upload',
  uploadLimiter,
  requireFirebaseAuth,
  uploadPostMedia.single('file'),
  async (req: FirebaseAuthRequest, res: Response, next: NextFunction) => {
    try {
      if (!isCloudinaryConfigured) {
        res.status(503).json({
          error:
            'Cloudinary is not configured yet. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET on the server.',
          code: 'MEDIA_NOT_CONFIGURED',
        });
        return;
      }

      if (!req.file) {
        res.status(400).json({ error: 'Select an image, video, or audio file to upload.', code: 'MISSING_FILE' });
        return;
      }

      const uid = req.firebaseUser?.uid || '';
      const rawCategory = typeof req.body?.category === 'string' ? req.body.category.trim().toLowerCase() : '';
      const rawFolder = typeof req.body?.folder === 'string' ? req.body.folder.trim().toLowerCase() : 'posts';
      const conversationId =
        typeof req.body?.conversationId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(req.body.conversationId.trim())
          ? req.body.conversationId.trim()
          : undefined;
      const relatedId =
        typeof req.body?.relatedId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(req.body.relatedId.trim())
          ? req.body.relatedId.trim()
          : undefined;

      const audio = isAudioMime(req.file.mimetype);
      const video = isVideoMime(req.file.mimetype);

      let category: CloudinaryMediaCategory =
        ALLOWED_CLOUDINARY_CATEGORIES.has(rawCategory as CloudinaryMediaCategory)
          ? (rawCategory as CloudinaryMediaCategory)
          : LEGACY_FOLDER_TO_CATEGORY[rawFolder] || (video ? 'post_video' : 'post_photo');

      if (rawFolder === 'messages' && !rawCategory) {
        category = audio ? 'message_audio' : video ? 'message_video' : 'message_photo';
      } else if (rawFolder === 'posts' && !rawCategory && video) {
        category = 'post_video';
      }

      if (
        (category === 'message_photo' || category === 'message_video' || category === 'message_audio') &&
        !conversationId
      ) {
        res.status(400).json({
          error: 'Conversation ID is required for message attachments.',
          code: 'MISSING_CONVERSATION_ID',
        });
        return;
      }

      const pingInfo = await pingCloudinaryApi();
      if (pingInfo.status === 'invalid_credentials') {
        res.status(503).json({
          error: formatCloudinaryCredentialError(pingInfo.reason),
          code: 'CLOUDINARY_INVALID_CREDENTIALS',
        });
        return;
      }

      const presetInfo = await resolveUsableUploadPreset();
      const resourceType = video || audio ? 'video' : 'image';
      const uploaded = await uploadBufferToCloudinary(req.file.buffer, rawFolder, resourceType, {
        uid,
        category,
        conversationId,
        relatedId,
        isAudio: audio,
        resolvedPreset: presetInfo.preset,
      });

      res.status(201).json({
        url: uploaded.url,
        publicId: uploaded.publicId,
        resourceType: uploaded.resourceType,
        mediaType: audio ? 'audio' : uploaded.mediaType,
        format: uploaded.format,
        bytes: uploaded.bytes,
        width: uploaded.width,
        height: uploaded.height,
        durationSec: uploaded.durationSec,
        thumbnailUrl: uploaded.thumbnailUrl,
        playbackUrl: uploaded.playbackUrl,
        category,
        ownerId: uid,
        contentType: req.file.mimetype,
      });
    } catch (err) {
      const rec = err && typeof err === 'object' ? (err as { http_code?: number; message?: string }) : null;
      const code = Number(rec?.http_code || 0);
      const msg = String(rec?.message || '').toLowerCase();
      if (code === 401 || msg.includes('invalid api_key') || msg.includes('invalid signature') || msg.includes('unknown api_key')) {
        res.status(503).json({
          error: formatCloudinaryCredentialError(rec?.message),
          code: 'CLOUDINARY_INVALID_CREDENTIALS',
        });
        return;
      }
      next(err);
    }
  }
);

router.post(
  '/delete',
  deleteLimiter,
  requireFirebaseAuth,
  async (req: FirebaseAuthRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = deleteSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid asset deletion request.',
          code: 'INVALID_DELETE_REQUEST',
        });
        return;
      }

      const uid = req.firebaseUser?.uid || '';
      const result = await verifyAndDeleteCloudinaryAsset({
        uid,
        publicId: parsed.data.publicId,
        resourceType: parsed.data.resourceType,
      });

      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

export default router;
