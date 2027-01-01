/**
 * Client-side Cloudinary delivery URL optimizer.
 * Applies non-destructive on-the-fly transformations (f_auto, q_auto, responsive widths, video posters)
 * without altering or deleting original uploaded Cloudinary assets.
 * Non-Cloudinary URLs and URLs that already contain explicit transformation segments are returned unchanged.
 */

const CLOUDINARY_HOST_RE = /(^|\.)res\.cloudinary\.com$/i;

export interface ImageTransformOptions {
  width?: number;
  height?: number;
  crop?: 'limit' | 'fill' | 'thumb';
  gravity?: 'auto' | 'face';
}

function splitCloudinaryUploadUrl(
  rawUrl: string | undefined,
  resourceSegment: 'image/upload/' | 'video/upload/'
): { prefix: string; rest: string } | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('https://') && !trimmed.startsWith('http://')) return null;

  try {
    const parsed = new URL(trimmed);
    if (!CLOUDINARY_HOST_RE.test(parsed.hostname)) return null;
    const markerIdx = trimmed.indexOf(`/${resourceSegment}`);
    if (markerIdx === -1) return null;
    const splitAt = markerIdx + resourceSegment.length + 1;
    const prefix = trimmed.slice(0, splitAt);
    const rest = trimmed.slice(splitAt);
    if (!rest) return null;
    // Skip URLs that already have a transformation segment before version (v123/) or folder
    const firstSeg = rest.split('/')[0] || '';
    if (firstSeg && !/^v\d+$/.test(firstSeg) && (firstSeg.includes(',') || /^(f|q|w|h|c|g|so|dpr|e)_/.test(firstSeg))) {
      return null;
    }
    return { prefix, rest };
  } catch {
    return null;
  }
}

export function optimizeCloudinaryImageUrl(
  url: string | undefined,
  options: ImageTransformOptions = {}
): string {
  if (!url) return '';
  const parts = splitCloudinaryUploadUrl(url, 'image/upload/');
  if (!parts) return url;

  const transforms: string[] = ['f_auto', 'q_auto'];
  const crop = options.crop || 'limit';
  if (options.width && options.width > 0) {
    transforms.push(`c_${crop}`);
    transforms.push(`w_${Math.round(options.width)}`);
    if (options.height && options.height > 0) {
      transforms.push(`h_${Math.round(options.height)}`);
    }
    if ((crop === 'fill' || crop === 'thumb') && options.gravity) {
      transforms.push(`g_${options.gravity}`);
    }
  }
  return `${parts.prefix}${transforms.join(',')}/${parts.rest}`;
}

export function optimizeCloudinaryVideoUrl(url: string | undefined): string {
  if (!url) return '';
  const parts = splitCloudinaryUploadUrl(url, 'video/upload/');
  if (!parts) return url;
  return `${parts.prefix}f_auto,q_auto/${parts.rest}`;
}

export function getCloudinaryVideoPosterUrl(url: string | undefined, width = 720): string {
  if (!url) return '';
  const parts = splitCloudinaryUploadUrl(url, 'video/upload/');
  if (!parts) return '';
  // Replace trailing video extension with .jpg for fast frame-0 poster delivery
  const noExt = parts.rest.replace(/\.(mp4|webm|mov|m4v|ogv)(\?.*)?$/i, '');
  const w = Math.max(160, Math.min(1280, Math.round(width)));
  return `${parts.prefix}so_0,f_auto,q_auto,c_limit,w_${w}/${noExt}.jpg`;
}
