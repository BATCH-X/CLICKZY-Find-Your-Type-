import { Check, Loader2, Search, Star, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Avatar } from './Avatar.tsx';
import { useToast } from './Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { dataService } from '../services/data/index.ts';
import type { UserProfile } from '../types/index.ts';
import { formatFriendlyError } from '../utils/formatError.ts';

interface CloseFriendsModalProps {
  open: boolean;
  onClose: () => void;
  onChange?: (friendIds: Set<string>) => void;
}

export function CloseFriendsModal({ open, onClose, onChange }: CloseFriendsModalProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [following, setFollowing] = useState<UserProfile[]>([]);
  const [closeFriendIds, setCloseFriendIds] = useState<Set<string>>(() => new Set());
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!open || !user?.id) return;
    let active = true;
    setLoading(true);
    Promise.all([
      dataService.getFollowing ? dataService.getFollowing(user.id) : Promise.resolve([]),
      dataService.getCloseFriends ? dataService.getCloseFriends(user.id) : Promise.resolve([]),
    ])
      .then(([followingList, cfList]) => {
        if (!active) return;
        setFollowing(followingList);
        const ids = new Set(cfList.map((f) => f.friendId));
        setCloseFriendIds(ids);
        onChange?.(ids);
      })
      .catch((err) => {
        if (active) showToast(formatFriendlyError(err, 'Unable to load close friends.'), 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, user?.id]);

  useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return following;
    return following.filter(
      (p) =>
        p.username.toLowerCase().includes(q) ||
        p.displayName.toLowerCase().includes(q)
    );
  }, [following, search]);

  const handleToggle = async (person: UserProfile) => {
    if (!user?.id || busyIds[person.id]) return;
    const isAdded = closeFriendIds.has(person.id);
    setBusyIds((prev) => ({ ...prev, [person.id]: true }));
    try {
      if (isAdded) {
        if (!dataService.removeCloseFriend) return;
        await dataService.removeCloseFriend(user.id, person.id);
      } else {
        if (!dataService.addCloseFriend) return;
        await dataService.addCloseFriend(user.id, {
          id: person.id,
          username: person.username,
          displayName: person.displayName,
          avatarUrl: person.avatarUrl,
        });
      }
      setCloseFriendIds((prev) => {
        const next = new Set(prev);
        if (isAdded) next.delete(person.id);
        else next.add(person.id);
        onChange?.(next);
        return next;
      });
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to update close friends.'), 'error');
    } finally {
      setBusyIds((prev) => ({ ...prev, [person.id]: false }));
    }
  };

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Manage close friends"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="liquid-modal animate-sheet-up sm:animate-glass-in flex max-h-[82dvh] w-full max-w-md flex-col rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500">
              <Star className="h-4 w-4 fill-current" />
            </span>
            <div>
              <h2 className="font-display text-base font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                Close friends
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {closeFriendIds.size} selected · Private circle for stories &amp; notes
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close close friends dialog"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="liquid-input mt-4 flex items-center gap-2 rounded-2xl px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search people you follow..."
            aria-label="Search people you follow"
            className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
        </div>

        <div className="mt-3 flex-1 space-y-1.5 overflow-y-auto pr-1">
          {loading ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
            </div>
          ) : following.length === 0 ? (
            <p className="py-10 text-center text-xs leading-relaxed text-[var(--text-muted)]">
              Follow friends on Explore first, then add them to your Close friends list.
            </p>
          ) : filtered.length === 0 ? (
            <p className="py-8 text-center text-xs text-[var(--text-muted)]">
              No matches for &ldquo;{search}&rdquo;.
            </p>
          ) : (
            filtered.map((person) => {
              const selected = closeFriendIds.has(person.id);
              const busy = Boolean(busyIds[person.id]);
              return (
                <button
                  key={person.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void handleToggle(person)}
                  className={`flex w-full items-center justify-between gap-3 rounded-2xl px-3 py-2.5 text-left transition-all ${
                    selected
                      ? 'bg-emerald-500/12 ring-1 ring-emerald-500/35'
                      : 'hover:bg-[var(--hover-bg)]'
                  } disabled:opacity-60`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar src={person.avatarUrl} name={person.displayName} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {person.displayName}
                      </p>
                      <p className="truncate text-[11px] text-[var(--text-muted)]">
                        @{person.username}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-all ${
                      selected
                        ? 'border-emerald-500 bg-emerald-500 text-white'
                        : 'border-[var(--border)] bg-transparent text-transparent'
                    }`}
                  >
                    {busy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--text-primary)]" />
                    ) : (
                      <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="mt-4 flex justify-end border-t border-[var(--divider)] pt-3">
          <button
            type="button"
            onClick={onClose}
            className="liquid-btn-primary inline-flex h-10 items-center rounded-full px-5 text-xs font-semibold"
          >
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
