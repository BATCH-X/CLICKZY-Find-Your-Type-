import { Loader2, Search, Smile, Sparkles, Sticker } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiError, apiRequest } from '../services/api.ts';

type PickerTab = 'emoji' | 'gif' | 'sticker';

interface MediaSearchItem {
  id: string;
  title: string;
  previewUrl: string;
  url: string;
}

interface MediaSearchResponse {
  configured: boolean;
  provider: string | null;
  items: MediaSearchItem[];
  message?: string;
  error?: string;
}

interface EmojiGifStickerPickerProps {
  onSelectEmoji: (emoji: string) => void;
  onSelectMedia: (url: string, kind: 'gif' | 'sticker') => void;
  onClose: () => void;
}

const EMOJI_SECTIONS: Array<{ label: string; emojis: string[] }> = [
  {
    label: 'Reactions',
    emojis: ['😀', '😂', '🥹', '😍', '🥰', '😎', '🤩', '😊', '😉', '🤔', '😮', '😢', '😭', '😤', '😴', '🤯', '🥳', '😇', '🙃', '😬', '🤗', '🤭', '😌', '😏'],
  },
  {
    label: 'Gestures',
    emojis: ['👍', '👎', '👏', '🙌', '🤝', '🙏', '✌️', '🤞', '🤙', '👌', '🫶', '💪', '👋', '🫡', '🫵', '👀'],
  },
  {
    label: 'Hearts & Vibes',
    emojis: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '💖', '💯', '🔥', '✨', '🎉', '🎶', '☕', '🌟'],
  },
];

export function EmojiGifStickerPicker({
  onSelectEmoji,
  onSelectMedia,
  onClose,
}: EmojiGifStickerPickerProps) {
  const [tab, setTab] = useState<PickerTab>('emoji');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [notice, setNotice] = useState('');
  const [items, setItems] = useState<MediaSearchItem[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (containerRef.current && !containerRef.current.contains(target)) {
        const trigger = (target as Element | null)?.closest?.('[data-picker-trigger="true"]');
        if (!trigger) onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  useEffect(() => {
    if (tab === 'emoji') return;
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setNotice('');

    const timer = window.setTimeout(async () => {
      try {
        const data = await apiRequest<MediaSearchResponse>(
          `/api/media/search?type=${tab}&q=${encodeURIComponent(query.trim())}`,
          { signal: controller.signal }
        );
        if (!active) return;
        setConfigured(data.configured !== false);
        setItems(Array.isArray(data.items) ? data.items : []);
        if (!data.configured) {
          setNotice(
            data.message ||
              'Configure GIPHY_API_KEY or TENOR_API_KEY on the server to enable real GIF and sticker search.'
          );
        } else if (data.error) {
          setNotice(data.error);
        } else {
          setNotice('');
        }
      } catch (err) {
        if (!active || (err instanceof Error && err.name === 'AbortError')) return;
        setItems([]);
        setNotice(err instanceof ApiError ? err.message : 'Could not load results right now.');
      } finally {
        if (active) setLoading(false);
      }
    }, 260);

    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [tab, query]);

  const handleTabChange = (nextTab: PickerTab) => {
    if (nextTab === tab) return;
    setTab(nextTab);
    setItems([]);
    setNotice('');
  };

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Emoji, GIF, and sticker picker"
      className="liquid-menu animate-glass-in absolute bottom-full right-0 z-40 mb-2 flex h-[340px] w-[min(340px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-[var(--glass-border)] shadow-2xl"
    >
      {/* Tabs */}
      <div className="flex shrink-0 items-center gap-1 border-b border-[var(--divider)] p-1.5">
        {(
          [
            { id: 'emoji', label: 'Emoji', icon: Smile },
            { id: 'gif', label: 'GIFs', icon: Sparkles },
            { id: 'sticker', label: 'Stickers', icon: Sticker },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => handleTabChange(id)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-semibold transition-colors ${
              tab === id
                ? 'bg-[var(--active-bg)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'emoji' ? (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {EMOJI_SECTIONS.map((section) => (
            <div key={section.label}>
              <p className="mb-1.5 px-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {section.label}
              </p>
              <div className="grid grid-cols-8 gap-0.5">
                {section.emojis.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => onSelectEmoji(emoji)}
                    aria-label={`Insert ${emoji}`}
                    className="flex h-9 w-full items-center justify-center rounded-lg text-lg transition-transform hover:scale-110 hover:bg-[var(--hover-bg)] active:scale-95"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 p-2.5 pb-2">
            <div className="liquid-input flex h-9 items-center gap-2 rounded-full px-3">
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tab === 'gif' ? 'Search real GIFs...' : 'Search real stickers...'}
                aria-label={tab === 'gif' ? 'Search GIFs' : 'Search stickers'}
                className="w-full min-w-0 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-2.5">
            {loading ? (
              <div className="flex h-full items-center justify-center py-10">
                <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
              </div>
            ) : !configured || (notice && items.length === 0) ? (
              <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  {!configured
                    ? `${tab === 'gif' ? 'GIF' : 'Sticker'} search not configured`
                    : 'No results available'}
                </p>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                  {notice}
                </p>
              </div>
            ) : items.length === 0 ? (
              <div className="flex h-full items-center justify-center px-4 text-center text-xs text-[var(--text-muted)]">
                No {tab === 'gif' ? 'GIFs' : 'stickers'} matched &ldquo;{query}&rdquo;.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                {items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectMedia(item.url, tab)}
                    title={item.title}
                    className={`group overflow-hidden rounded-xl border border-[var(--divider)] transition-transform hover:scale-[1.02] active:scale-[0.98] ${
                      tab === 'sticker' ? 'bg-[var(--surface-subtle)] p-2' : 'bg-black/10'
                    }`}
                  >
                    <img
                      src={item.previewUrl}
                      alt={item.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className={`h-24 w-full ${tab === 'sticker' ? 'object-contain' : 'object-cover'}`}
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
