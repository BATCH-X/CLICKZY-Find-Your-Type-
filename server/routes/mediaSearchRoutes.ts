import rateLimit from 'express-rate-limit';
import { Router } from 'express';
import { env } from '../config/env.ts';
import { requireFirebaseAuth } from '../middleware/firebaseAuth.ts';

const router = Router();

const mediaSearchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many GIF search requests. Please wait a moment and try again.' },
});

interface MediaSearchItem {
  id: string;
  title: string;
  previewUrl: string;
  url: string;
}

type ProviderResult =
  | { ok: true; provider: 'giphy' | 'tenor'; items: MediaSearchItem[] }
  | { ok: false; provider: 'giphy' | 'tenor'; status: number; reason: string };

function classifyProviderError(provider: 'GIPHY' | 'Tenor', status: number): string {
  if (status === 401 || status === 403) {
    return `${provider} rejected the server API key (HTTP ${status}). Verify the key in AI Studio Secrets.`;
  }
  if (status === 429) {
    return `${provider} rate limit reached (HTTP 429). Please try again shortly.`;
  }
  if (status === 400) {
    return `${provider} rejected the search request (HTTP 400).`;
  }
  if (status === 0) {
    return `Could not reach ${provider} right now (network timeout).`;
  }
  return `Unable to fetch results from ${provider} right now (HTTP ${status}).`;
}

async function fetchFromGiphy(type: 'gif' | 'sticker', query: string, apiKey: string): Promise<ProviderResult> {
  const resource = type === 'sticker' ? 'stickers' : 'gifs';
  const endpoint = query
    ? `https://api.giphy.com/v1/${resource}/search?api_key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query)}&limit=24&rating=pg-13`
    : `https://api.giphy.com/v1/${resource}/trending?api_key=${encodeURIComponent(apiKey)}&limit=24&rating=pg-13`;

  try {
    const upstream = await fetch(endpoint, { signal: AbortSignal.timeout(7000) });
    if (!upstream.ok) {
      return {
        ok: false,
        provider: 'giphy',
        status: upstream.status,
        reason: classifyProviderError('GIPHY', upstream.status),
      };
    }

    const payload = (await upstream.json()) as {
      data?: Array<{
        id?: string;
        title?: string;
        images?: {
          fixed_width_small?: { url?: string };
          fixed_width?: { url?: string };
          downsized?: { url?: string };
        };
      }>;
    };

    const items: MediaSearchItem[] = (payload.data || [])
      .map((row) => {
        const url = row.images?.fixed_width?.url || row.images?.downsized?.url || '';
        const previewUrl = row.images?.fixed_width_small?.url || url;
        if (!url || !url.startsWith('https://')) return null;
        return {
          id: String(row.id || ''),
          title: String(row.title || type),
          previewUrl: previewUrl.startsWith('https://') ? previewUrl : url,
          url,
        };
      })
      .filter((item): item is MediaSearchItem => Boolean(item && item.id));

    return { ok: true, provider: 'giphy', items };
  } catch {
    return {
      ok: false,
      provider: 'giphy',
      status: 0,
      reason: classifyProviderError('GIPHY', 0),
    };
  }
}

async function fetchFromTenor(type: 'gif' | 'sticker', query: string, apiKey: string): Promise<ProviderResult> {
  const searchFilter = type === 'sticker' ? '&searchfilter=sticker' : '';
  const endpoint = query
    ? `https://tenor.googleapis.com/v2/search?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query)}&limit=24&media_filter=gif,tinygif${searchFilter}`
    : `https://tenor.googleapis.com/v2/featured?key=${encodeURIComponent(apiKey)}&limit=24&media_filter=gif,tinygif${searchFilter}`;

  try {
    const upstream = await fetch(endpoint, { signal: AbortSignal.timeout(7000) });
    if (!upstream.ok) {
      return {
        ok: false,
        provider: 'tenor',
        status: upstream.status,
        reason: classifyProviderError('Tenor', upstream.status),
      };
    }

    const payload = (await upstream.json()) as {
      results?: Array<{
        id?: string;
        content_description?: string;
        media_formats?: {
          gif?: { url?: string };
          tinygif?: { url?: string };
        };
      }>;
    };

    const items: MediaSearchItem[] = (payload.results || [])
      .map((row) => {
        const url = row.media_formats?.gif?.url || row.media_formats?.tinygif?.url || '';
        const previewUrl = row.media_formats?.tinygif?.url || url;
        if (!url || !url.startsWith('https://')) return null;
        return {
          id: String(row.id || ''),
          title: String(row.content_description || type),
          previewUrl: previewUrl.startsWith('https://') ? previewUrl : url,
          url,
        };
      })
      .filter((item): item is MediaSearchItem => Boolean(item && item.id));

    return { ok: true, provider: 'tenor', items };
  } catch {
    return {
      ok: false,
      provider: 'tenor',
      status: 0,
      reason: classifyProviderError('Tenor', 0),
    };
  }
}

/**
 * GET /api/media/search?type=gif|sticker&q=...
 * Secure server-side proxy for real GIF and sticker search.
 * Uses GIPHY as primary and automatically falls back to Tenor when GIPHY errors.
 * API keys stay strictly on the server (never exposed to browser clients).
 */
router.get('/search', mediaSearchLimiter, requireFirebaseAuth, async (req, res) => {
  const rawType = String(req.query.type || 'gif').toLowerCase();
  const type: 'gif' | 'sticker' = rawType === 'sticker' ? 'sticker' : 'gif';
  const query = String(req.query.q || '').trim().slice(0, 80);

  const giphyKey = env.giphyApiKey;
  const tenorKey = env.tenorApiKey;

  if (!giphyKey && !tenorKey) {
    res.json({
      configured: false,
      provider: null,
      items: [] as MediaSearchItem[],
      message: 'Configure GIPHY_API_KEY or TENOR_API_KEY on the server to enable real GIF and sticker search.',
    });
    return;
  }

  let giphyError: string | null = null;
  if (giphyKey) {
    const primary = await fetchFromGiphy(type, query, giphyKey);
    if (primary.ok) {
      res.json({ configured: true, provider: 'giphy', items: primary.items });
      return;
    }
    giphyError = primary.reason;
    if (!tenorKey) {
      res.status(primary.status === 429 ? 429 : 502).json({
        configured: true,
        provider: 'giphy',
        items: [],
        error: primary.reason,
      });
      return;
    }
    console.warn(`[MediaSearch] GIPHY failed (${primary.status}); falling back to Tenor.`);
  }

  const fallback = await fetchFromTenor(type, query, tenorKey);
  if (fallback.ok) {
    res.json({
      configured: true,
      provider: 'tenor',
      ...(giphyError ? { fallbackFrom: 'giphy' } : {}),
      items: fallback.items,
    });
    return;
  }

  res.status(fallback.status === 429 ? 429 : 502).json({
    configured: true,
    provider: 'tenor',
    items: [],
    error: giphyError ? `${giphyError} Fallback failed: ${fallback.reason}` : fallback.reason,
  });
});

export default router;
