import multer from 'multer';

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const ALLOWED_VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const ALLOWED_AUDIO_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/ogg',
  'audio/mpeg',
  'audio/wav',
  'audio/aac',
]);

function normalizeMime(raw: string): string {
  return (raw || '').split(';')[0].trim().toLowerCase();
}

export const uploadPostMedia = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 40 * 1024 * 1024, // 40 MB
  },
  fileFilter: (_req, file, cb) => {
    const mime = normalizeMime(file.mimetype);
    if (ALLOWED_IMAGE_TYPES.has(mime) || ALLOWED_VIDEO_TYPES.has(mime) || ALLOWED_AUDIO_TYPES.has(mime)) {
      cb(null, true);
      return;
    }
    const err = new Error('Unsupported file type. Upload JPG, PNG, WebP, GIF, MP4, WebM, MOV, or audio files.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    cb(err);
  },
});

export const uploadAvatar = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024, // 8 MB
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_TYPES.has(normalizeMime(file.mimetype))) {
      cb(null, true);
      return;
    }
    const err = new Error('Profile pictures must be JPG, PNG, WebP, or GIF images.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    cb(err);
  },
});

export const isVideoMime = (mime: string): boolean => ALLOWED_VIDEO_TYPES.has(normalizeMime(mime));
export const isAudioMime = (mime: string): boolean => ALLOWED_AUDIO_TYPES.has(normalizeMime(mime));
