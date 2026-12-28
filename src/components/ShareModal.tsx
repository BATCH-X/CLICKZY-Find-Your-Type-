import { Check, Copy, ExternalLink, Search, Send, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Avatar } from './Avatar.tsx';
import { useToast } from './Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { getPublicPostUrl } from '../services/api.ts';
import { dataService } from '../services/data/index.ts';
import type { PostItem, UserProfile } from '../types/index.ts';

interface ShareModalProps {
  post: PostItem;
  onClose: () => void;
}

export function ShareModal({ post, onClose }: ShareModalProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [note, setNote] = useState('');
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const shareUrl = getPublicPostUrl(post.shareSlug);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      dataService
        .searchUsers(query.trim(), user?.id)
        .then((list) => {
          if (active) setUsers(list.filter((u) => u.id !== user?.id));
        })
        .catch(() => {
          if (active) setUsers([]);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, user?.id]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      showToast('Post link copied', 'success');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast('Copy failed. Select the URL manually.', 'error');
    }
  };

  const handleExternalShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Post by ${post.author?.displayName || 'CLICKSY member'}`,
          text: post.caption || 'Check out this post on CLICKSY',
          url: shareUrl,
        });
        return;
      } catch {
        // User cancelled or share unsupported
      }
    }
    await handleCopyLink();
  };

  const handleSendToUser = async (recipient: UserProfile) => {
    if (!user) {
      showToast('Sign in to share posts in messages.', 'error');
      return;
    }
    setSendingTo(recipient.id);
    try {
      await dataService.sharePostToUser(user, post, recipient.id, note.trim());
      showToast(`Shared with @${recipient.username}`, 'success');
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to share post.', 'error');
    } finally {
      setSendingTo(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Share post"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="liquid-modal animate-sheet-up sm:animate-glass-in w-full max-w-md rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
            Share post
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Public Link Copy */}
        <div className="mt-4 space-y-2.5">
          <label className="block text-xs font-medium text-[var(--text-secondary)]">Public link</label>
          <div className="liquid-inset flex items-center gap-2 rounded-2xl p-1.5 pl-3">
            <input
              type="text"
              readOnly
              value={shareUrl}
              aria-label="Public post link"
              className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleCopyLink}
              className="liquid-btn-secondary inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-medium whitespace-nowrap"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[var(--success)]" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <button
            type="button"
            onClick={handleExternalShare}
            className="liquid-btn-secondary inline-flex h-10 w-full items-center justify-center gap-2 rounded-2xl text-xs font-medium"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Share externally
          </button>
        </div>

        {/* Direct CLICKSY Share */}
        {user && (
          <div className="mt-5 border-t border-[var(--divider)] pt-4">
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Send to a CLICKSY friend
            </label>
            <div className="liquid-input mt-2 flex items-center gap-2 rounded-2xl px-3.5 py-2.5">
              <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by username or name"
                className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
            </div>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={240}
              placeholder="Add an optional note..."
              className="liquid-input mt-2 w-full rounded-2xl px-3.5 py-2.5 text-xs"
            />
            <div className="mt-3 max-h-44 space-y-1.5 overflow-y-auto pr-1">
              {users.length === 0 ? (
                <p className="py-4 text-center text-xs text-[var(--text-muted)]">No other members found yet.</p>
              ) : (
                users.map((recipient) => (
                  <div
                    key={recipient.id}
                    className="flex items-center justify-between gap-3 rounded-2xl p-2 transition-colors hover:bg-[var(--hover-bg)]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar src={recipient.avatarUrl} name={recipient.displayName} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                          {recipient.displayName}
                        </p>
                        <p className="truncate text-[11px] text-[var(--text-muted)]">@{recipient.username}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={sendingTo === recipient.id}
                      onClick={() => handleSendToUser(recipient)}
                      className="liquid-btn-primary inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium whitespace-nowrap disabled:opacity-50"
                    >
                      <Send className="h-3 w-3" />
                      {sendingTo === recipient.id ? 'Sending' : 'Send'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
