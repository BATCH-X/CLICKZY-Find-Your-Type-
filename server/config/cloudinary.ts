import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { env, isCloudinaryConfigured } from './env.ts';

if (isCloudinaryConfigured) {
  cloudinary.config({
    cloud_name: env.cloudinary.cloudName,
    api_key: env.cloudinary.apiKey,
    api_secret: env.cloudinary.apiSecret,
    secure: true,
  });
}

export interface UploadedMedia {
  url: string;
  publicId: string;
  mediaType: 'image' | 'video';
}

export function uploadBufferToCloudinary(
  buffer: Buffer,
  folder: string,
  resourceType: 'image' | 'video' | 'auto' = 'auto'
): Promise<UploadedMedia> {
  if (!isCloudinaryConfigured) {
    const error = new Error(
      'Cloudinary is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.'
    ) as Error & { statusCode?: number; code?: string };
    error.statusCode = 503;
    error.code = 'MEDIA_NOT_CONFIGURED';
    return Promise.reject(error);
  }

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: `clicksy/${folder}`,
        resource_type: resourceType,
      },
      (error, result?: UploadApiResponse) => {
        if (error || !result) {
          reject(error || new Error('Media upload failed'));
          return;
        }
        resolve({
          url: result.secure_url,
          publicId: result.public_id,
          mediaType: result.resource_type === 'video' ? 'video' : 'image',
        });
      }
    );
    stream.end(buffer);
  });
}

export async function deleteFromCloudinary(
  publicId: string | undefined,
  resourceType: 'image' | 'video' = 'image'
): Promise<void> {
  if (!publicId || !isCloudinaryConfigured) return;
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
  } catch (err) {
    console.warn('[CLICKSY] Cloudinary asset deletion warning:', err instanceof Error ? err.message : err);
  }
}
