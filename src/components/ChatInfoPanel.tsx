import { formatDistanceToNow } from 'date-fns';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  ExternalLink,
  FileAudio,
  FileText,
  Flag,
  Image as ImageIcon,
  Link2,
  Loader2,
  MapPin,
  Search,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { isSafeMediaUrl } from '../services/api.ts';
import type { ChatMessage, UserProfile } from '../types/index.ts';
import {
  getCloudinaryVideoPosterUrl,
  optimizeCloudinaryImageUrl,
  optimizeCloudinaryVideoUrl,
} from '../utils/mediaUrl.ts';
import { AudioMessagePlayer } from './AudioMessagePlayer.tsx';
import { Avatar } from './Avatar.tsx';

interface ExtractedLink {
  id: string;
  url: string;
  label: string;
  createdAt: string;
  messageId: string;
}

function extractSafeLinks(messages: ChatMessage[]): ExtractedLink[] {
  const urlRe = /https?:\/\/[^\s<>'"]+/gi;
  const seen = new Set<string>();
  const results: ExtractedLink[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (!msg.text) continue;
    const matches = msg.text.match(urlRe) || [];
    for (const raw of matches) {
      const cleaned = raw.replace(/[.,;!?)\]]+$/, '');
      if (!isSafeMediaUrl(cleaned)) continue;
      if (seen.has(`${msg.id}_${cleaned}`)) continue;
      seen.add(`${msg.id}_${cleaned}`);
      let label = cleaned;
      try {
        const parsed = new URL(cleaned);
        label = `${parsed.hostname}${parsed.pathname === '/' ? '' : parsed.pathname}`;
      } catch {
        // Keep raw URL string
      }
      results.push({
        id: `${msg.id}_${cleaned}`,
        url: cleaned,
        label,
        createdAt: msg.createdAt,
        messageId: msg.id,
      });
    }
  }
  return results;
}

interface ChatInfoPanelProps {
  open: boolean;
  peer: UserProfile | null;
  peerOnline: boolean;
  peerLastActive?: string | null;
  messages: ChatMessage[];
  loadingMessages: boolean;
  isMuted: boolean;
  muteBusy: boolean;
  isBlockedByMe: boolean;
  blockBusy: boolean;
  clearBusy: boolean;
  onClose: () => void;
  onToggleMute: () => void;
  onToggleBlock: () => void;
  onClearChat: () => void;
  onReportUser: () => void;
  onJumpToMessage: (messageId: string) => void;
}

export function ChatInfoPanel({
  open,
  peer,
  peerOnline,
  peerLastActive = null,
  messages,
  loadingMessages,
  isMuted,
  muteBusy,
  isBlockedByMe,
  blockBusy,
  clearBusy,
  onClose,
  onToggleMute,
  onToggleBlock,
  onClearChat,
  onReportUser,
  onJumpToMessage,
}: ChatInfoPanelProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'media' | 'links' | 'files'>('media');
  const [confirmAction, setConfirmAction] = useState<'block' | 'clear' | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<{ url: string; type: 'image' | 'video' } | null>(null);

  useEffect(() => {
    if (!open) {
      setConfirmAction(null);
      setLightboxMedia(null);
      setSearchOpen(false);
      setSearchQuery('');
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (lightboxMedia) {
        setLightboxMedia(null);
      } else if (confirmAction) {
        setConfirmAction(null);
      } else {
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, lightboxMedia, confirmAction, onClose]);

  const sharedMedia = useMemo(
    () =>
      messages
        .filter((m) => (m.mediaType === 'image' || m.mediaType === 'video') && m.mediaUrl && isSafeMediaUrl(m.mediaUrl))
        .slice()
        .reverse(),
    [messages]
  );

  const sharedLinks = useMemo(() => extractSafeLinks(messages), [messages]);

  const sharedFiles = useMemo(
    () =>
      messages
        .filter(
          (m) =>
            (m.mediaType === 'audio' && m.mediaUrl && isSafeMediaUrl(m.mediaUrl)) ||
            Boolean(m.sharedPost)
        )
        .slice()
        .reverse(),
    [messages]
  );

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return messages
      .filter((m) => {
        const inText = m.text?.toLowerCase().includes(q);
        const inPost = m.sharedPost?.caption?.toLowerCase().includes(q);
        return Boolean(inText || inPost);
      })
      .slice()
      .reverse();
  }, [messages, searchQuery]);

  if (!open || !peer) return null;

  const panelBody = (
    <div className="flex h-full min-h-0 flex-col bg-[var(--canvas)] dark:bg-[#000000]">
      {/* Sticky Header */}
      <div className="liquid-nav flex shrink-0 items-center justify-between gap-2 border-b border-[var(--divider)] px-3 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] lg:py-3">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close conversation info"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-primary)] transition-colors hover:bg-[var(--hover-bg)] active:scale-95"
          >
            <ArrowLeft className="h-5 w-5 lg:hidden" />
            <X className="hidden h-5 w-5 lg:block" />
          </button>
          <h2 className="truncate font-display text-sm font-semibold text-[var(--text-primary)]">
            Conversation Info
          </h2>
        </div>
      </div>

      {/* Scrollable Panel Content */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pt-5">
        {/* Public Profile Summary (strictly public fields only — never gender, height, lifestyle, or DOB) */}
        <div className="flex flex-col items-center text-center">
          <Avatar
            src={peer.avatarUrl}
            name={peer.displayName || 'Member'}
            size="lg"
            isOnline={peerOnline}
            showPresence
          />
          <h3 className="mt-3 font-display text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
            {peer.displayName || 'Member'}
          </h3>
          <p className="text-xs text-[var(--text-muted)]">
            @{peer.username}
            {peerOnline ? (
              <span className="text-[var(--success)]"> · Online</span>
            ) : peerLastActive ? (
              <span> · {peerLastActive}</span>
            ) : null}
          </p>
          {peer.country && (
            <p className="mt-1.5 inline-flex items-center gap-1 text-xs text-[var(--text-secondary)]">
              <MapPin className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              {peer.country}
            </p>
          )}
          {peer.bio && (
            <p className="mt-2.5 max-w-[280px] text-xs leading-relaxed text-[var(--text-secondary)]">
              {peer.bio}
            </p>
          )}
        </div>

        {/* Quick Actions */}
        <div className="mt-5 grid grid-cols-3 gap-2">
          <button
            type="button"
            disabled={muteBusy}
            aria-pressed={isMuted}
            onClick={onToggleMute}
            className={`flex flex-col items-center justify-center gap-1.5 rounded-2xl border px-2 py-3 text-[11px] font-medium transition-all active:scale-[0.97] disabled:opacity-50 ${
              isMuted
                ? 'chat-option-selected text-[var(--text-primary)]'
                : 'border-[var(--glass-border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
            }`}
          >
            {muteBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isMuted ? (
              <BellOff className="h-4 w-4" />
            ) : (
              <Bell className="h-4 w-4" />
            )}
            <span>{isMuted ? 'Muted' : 'Mute'}</span>
          </button>

          <button
            type="button"
            aria-pressed={searchOpen}
            onClick={() => setSearchOpen((v) => !v)}
            className={`flex flex-col items-center justify-center gap-1.5 rounded-2xl border px-2 py-3 text-[11px] font-medium transition-all active:scale-[0.97] ${
              searchOpen
                ? 'chat-option-selected text-[var(--text-primary)]'
                : 'border-[var(--glass-border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Search className="h-4 w-4" />
            <span>Search</span>
          </button>

          <Link
            to={`/profile/${peer.username}`}
            onClick={onClose}
            className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-[var(--glass-border)] bg-[var(--surface-subtle)] px-2 py-3 text-[11px] font-medium text-[var(--text-secondary)] transition-all hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] active:scale-[0.97]"
          >
            <UserIcon className="h-4 w-4" />
            <span>Profile</span>
          </Link>
        </div>

        {/* Search in Conversation */}
        {searchOpen && (
          <div className="mt-4 rounded-2xl border border-[var(--glass-border)] bg-[var(--surface-subtle)] p-3">
            <div className="liquid-input flex h-9 items-center gap-2 rounded-full px-3">
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search messages..."
                aria-label="Search in conversation"
                className="w-full min-w-0 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {searchQuery.trim() && (
              <div className="mt-2.5 max-h-52 space-y-1.5 overflow-y-auto">
                {searchMatches.length === 0 ? (
                  <p className="py-3 text-center text-[11px] text-[var(--text-muted)]">
                    No matching messages found.
                  </p>
                ) : (
                  searchMatches.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onJumpToMessage(m.id)}
                      className="w-full rounded-xl border border-transparent bg-[var(--surface-content)] px-3 py-2 text-left transition-colors hover:border-[var(--glass-border-strong)] hover:bg-[var(--hover-bg)]"
                    >
                      <p className="truncate text-[11px] font-semibold text-[var(--text-primary)]">
                        {m.sender?.displayName || 'Member'}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                        {m.text || m.sharedPost?.caption || ''}
                      </p>
                      <p className="mt-1 text-[10px] text-[var(--text-muted)]">
                        {formatDistanceToNow(new Date(m.createdAt), { addSuffix: true })}
                      </p>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        )}

        {/* Media, Links and Files */}
        <section className="mt-6">
          <h4 className="text-xs font-semibold text-[var(--text-primary)]">
            Media, Links and Files
          </h4>

          <div className="liquid-segmented mt-2.5 grid grid-cols-3 gap-1 rounded-2xl p-1">
            {[
              { id: 'media' as const, label: 'Media', count: sharedMedia.length, icon: ImageIcon },
              { id: 'links' as const, label: 'Links', count: sharedLinks.length, icon: Link2 },
              { id: 'files' as const, label: 'Files', count: sharedFiles.length, icon: FileText },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-medium transition-all ${
                    active
                      ? 'chat-option-selected text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{tab.label}</span>
                  {tab.count > 0 && (
                    <span className="text-[10px] opacity-75 tabular-nums">{tab.count}</span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-3">
            {loadingMessages ? (
              <div className="flex justify-center py-8">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--text-muted)]" />
              </div>
            ) : activeTab === 'media' ? (
              sharedMedia.length === 0 ? (
                <p className="rounded-2xl border border-[var(--glass-border)] bg-[var(--surface-subtle)] py-6 text-center text-xs text-[var(--text-muted)]">
                  No shared photos or videos yet.
                </p>
              ) : (
                <div className="grid grid-cols-3 gap-1.5">
                  {sharedMedia.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        setLightboxMedia({
                          url: m.mediaUrl,
                          type: m.mediaType === 'video' ? 'video' : 'image',
                        })
                      }
                      className="relative aspect-square overflow-hidden rounded-xl border border-[var(--glass-border)] bg-black/20 transition-transform hover:scale-[1.02] active:scale-[0.98]"
                    >
                      {m.mediaType === 'video' ? (
                        <img
                          src={
                            m.mediaThumbnailUrl ||
                            getCloudinaryVideoPosterUrl(m.mediaUrl, 240) ||
                            undefined
                          }
                          alt="Shared video"
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <img
                          src={optimizeCloudinaryImageUrl(m.mediaUrl, {
                            width: 240,
                            height: 240,
                            crop: 'fill',
                            gravity: 'auto',
                          })}
                          alt="Shared media"
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      )}
                    </button>
                  ))}
                </div>
              )
            ) : activeTab === 'links' ? (
              sharedLinks.length === 0 ? (
                <p className="rounded-2xl border border-[var(--glass-border)] bg-[var(--surface-subtle)] py-6 text-center text-xs text-[var(--text-muted)]">
                  No links shared in this conversation.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {sharedLinks.map((lnk) => (
                    <a
                      key={lnk.id}
                      href={lnk.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--glass-border)] bg-[var(--surface-subtle)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--hover-bg)]"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                          {lnk.label}
                        </p>
                        <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                          {formatDistanceToNow(new Date(lnk.createdAt), { addSuffix: true })}
                        </p>
                      </div>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    </a>
                  ))}
                </div>
              )
            ) : sharedFiles.length === 0 ? (
              <p className="rounded-2xl border border-[var(--glass-border)] bg-[var(--surface-subtle)] py-6 text-center text-xs text-[var(--text-muted)]">
                No voice notes or shared post files yet.
              </p>
            ) : (
              <div className="space-y-2">
                {sharedFiles.map((m) =>
                  m.mediaType === 'audio' && m.mediaUrl ? (
                    <div
                      key={m.id}
                      className="rounded-2xl border border-[var(--glass-border)] bg-[var(--surface-subtle)] p-2.5"
                    >
                      <div className="mb-1.5 flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                        <FileAudio className="h-3 w-3" />
                        <span>Voice message · {formatDistanceToNow(new Date(m.createdAt), { addSuffix: true })}</span>
                      </div>
                      <AudioMessagePlayer src={m.mediaUrl} durationSec={m.mediaDurationSec} mine={false} />
                    </div>
                  ) : m.sharedPost ? (
                    <Link
                      key={m.id}
                      to={`/post/${m.sharedPost.shareSlug}`}
                      className="block rounded-2xl border border-[var(--glass-border)] bg-[var(--surface-subtle)] px-3 py-2.5 transition-colors hover:bg-[var(--hover-bg)]"
                    >
                      <p className="text-xs font-semibold text-[var(--text-primary)]">
                        Shared post by @{m.sharedPost.author?.username || 'member'}
                      </p>
                      {m.sharedPost.caption && (
                        <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                          {m.sharedPost.caption}
                        </p>
                      )}
                    </Link>
                  ) : null
                )}
              </div>
            )}
          </div>
        </section>

        {/* Privacy & Safety Actions */}
        <section className="mt-6 space-y-1.5 border-t border-[var(--divider)] pt-4">
          <button
            type="button"
            disabled={clearBusy}
            onClick={() => setConfirmAction('clear')}
            className="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-left text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4 shrink-0" />
            <span>Clear chat</span>
          </button>

          <button
            type="button"
            disabled={blockBusy}
            onClick={() => setConfirmAction('block')}
            className="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-left text-xs font-medium text-[var(--danger)] transition-colors hover:bg-[var(--danger-soft)] disabled:opacity-50"
          >
            <Ban className="h-4 w-4 shrink-0" />
            <span>{isBlockedByMe ? 'Unblock user' : 'Block user'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onReportUser();
            }}
            className="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-left text-xs font-medium text-[var(--danger)] transition-colors hover:bg-[var(--danger-soft)]"
          >
            <Flag className="h-4 w-4 shrink-0" />
            <span>Report user</span>
          </button>
        </section>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop docked right panel */}
      <aside
        aria-label="Conversation info"
        className="hidden h-full w-[330px] shrink-0 overflow-hidden border-l border-[var(--divider)] xl:block xl:w-[360px]"
      >
        {panelBody}
      </aside>

      {/* Mobile & tablet full-screen portal overlay */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div
            className="animate-glass-in fixed inset-0 z-[110] flex flex-col xl:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Conversation info"
          >
            {panelBody}
          </div>,
          document.body
        )}

      {/* Confirmation Dialog for Block / Clear Chat */}
      {confirmAction &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[140] flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-md sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            onClick={(e) => {
              if (e.target === e.currentTarget) setConfirmAction(null);
            }}
          >
            <div className="liquid-modal animate-sheet-up sm:animate-glass-in w-full max-w-sm rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--danger-soft)] text-[var(--danger)]">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                    {confirmAction === 'clear'
                      ? 'Clear chat history?'
                      : isBlockedByMe
                        ? `Unblock @${peer.username}?`
                        : `Block @${peer.username}?`}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {confirmAction === 'clear'
                      ? 'This clears your view of this conversation only. The other person will still keep their messages.'
                      : isBlockedByMe
                        ? 'They will be able to message and call you again.'
                        : 'They will no longer be able to send you messages or start calls. This is enforced securely on the server.'}
                  </p>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmAction(null)}
                  className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-4 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={confirmAction === 'clear' ? clearBusy : blockBusy}
                  onClick={() => {
                    const action = confirmAction;
                    setConfirmAction(null);
                    if (action === 'clear') onClearChat();
                    else onToggleBlock();
                  }}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--danger)] px-5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {confirmAction === 'clear'
                    ? 'Clear my view'
                    : isBlockedByMe
                      ? 'Unblock'
                      : 'Block'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Media Lightbox Preview */}
      {lightboxMedia &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[150] flex items-center justify-center bg-black/92 p-4 backdrop-blur-md"
            role="dialog"
            aria-modal="true"
            onClick={(e) => {
              if (e.target === e.currentTarget) setLightboxMedia(null);
            }}
          >
            <button
              type="button"
              onClick={() => setLightboxMedia(null)}
              aria-label="Close preview"
              className="fixed right-4 top-[calc(1rem+env(safe-area-inset-top,0px))] flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            >
              <X className="h-5 w-5" />
            </button>
            {lightboxMedia.type === 'video' ? (
              <video
                src={optimizeCloudinaryVideoUrl(lightboxMedia.url)}
                poster={getCloudinaryVideoPosterUrl(lightboxMedia.url, 960) || undefined}
                controls
                autoPlay
                playsInline
                className="max-h-[85dvh] max-w-full rounded-2xl"
              />
            ) : (
              <img
                src={optimizeCloudinaryImageUrl(lightboxMedia.url, { width: 1200 })}
                alt="Shared preview"
                decoding="async"
                referrerPolicy="no-referrer"
                className="max-h-[85dvh] max-w-full rounded-2xl object-contain"
              />
            )}
          </div>,
          document.body
        )}
    </>
  );
}
