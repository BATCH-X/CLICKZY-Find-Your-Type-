import rateLimit from 'express-rate-limit';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { uploadBufferToCloudinary } from '../config/cloudinary.ts';
import { isCloudinaryConfigured } from '../config/env.ts';
import { isVideoMime, uploadPostMedia } from '../middleware/upload.ts';

const router = Router();

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many uploads. Please wait a few minutes and try again.' },
});

const ALLOWED_FOLDERS = new Set(['posts', 'avatars', 'messages']);

router.get('/status', (_req: Request, res: Response) => {
  res.json({
    provider: isCloudinaryConfigured ? 'cloudinary' : 'unconfigured',
    configured: isCloudinaryConfigured,
    maxImageSizeMb: 8,
    maxMediaSizeMb: 40,
  });
});

router.post(
  '/upload',
  uploadLimiter,
  uploadPostMedia.single('file'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!isCloudinaryConfigured) {
        res.status(503).json({
          error:
            'Image and video storage is not configured yet. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET on the server to enable uploads.',
          code: 'MEDIA_NOT_CONFIGURED',
        });
        return;
      }

      if (!req.file) {
        res.status(400).json({ error: 'Select an image or video file to upload.' });
        return;
      }

      const rawFolder = typeof req.body?.folder === 'string' ? req.body.folder.trim().toLowerCase() : 'posts';
      const folder = ALLOWED_FOLDERS.has(rawFolder) ? rawFolder : 'posts';
      const resourceType = isVideoMime(req.file.mimetype) ? 'video' : 'image';

      const uploaded = await uploadBufferToCloudinary(req.file.buffer, folder, resourceType);
      res.status(201).json({
        url: uploaded.url,
        mediaType: uploaded.mediaType,
        folder,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
