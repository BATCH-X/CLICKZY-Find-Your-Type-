import { formatDistanceToNow } from 'date-fns';
import { Loader2, Plus, Send, Star, Trash2, Users, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Avatar } from './Avatar.tsx';
import { CloseFriendsModal } from './CloseFriendsModal.tsx';
import { useToast } from './Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { dataService } from '../services/data/index.ts';
import type { NoteItem } from '../types/index.ts';
import { formatFriendlyError } from '../utils/formatError.ts';

const MOOD_EMOJIS = ['', '😊', '☕', '🎧', '🔥', '💭', '🌙', '✨', '🎯'];

export function NotesBar() {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [composerOpen, setComposerOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [moodEmoji, setMoodEmoji] = useState('');
  const [audience, setAudience] = useState<'followers' | 'close_friends'>('followers');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [selectedNote, setSelectedNote] = useState<NoteItem | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  const [closeFriendsOpen, setCloseFriendsOpen] = useState(false);

  const myNote = notes.find((n) => n.authorId === user?.id) || null;
  const friendNotes = notes.filter((n) => n.authorId !== user?.id);

  const loadNotes = useCallback(async () => {
    if (!user?.id || !dataService.getNotes) return;
    try {
      const list = await dataService.getNotes(user.id);
      setNotes(list);
    } catch {
      // Non-blocking
    }
  }, [user?.id]);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  const openComposer = () => {
    if (myNote) {
      setNoteText(myNote.text);
      setMoodEmoji(myNote.moodEmoji || '');
      setAudience(myNote.audience);
    } else {
      setNoteText('');
      setMoodEmoji('');
      setAudience('followers');
    }
    setComposerOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !dataService.upsertNote || saving) return;
    const trimmed = noteText.trim();
    if (!trimmed) {
      showToast('Write a quick thought first.', 'error');
      return;
    }
    setSaving(true);
    try {
      const saved = await dataService.upsertNote(user, {
        text: trimmed,
        moodEmoji: moodEmoji || undefined,
        audience,
      });
      setNotes((prev) => [saved, ...prev.filter((n) => n.authorId !== user.id)]);
      setComposerOpen(false);
      showToast('Note shared for 24 hours', 'success');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to share note.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!user || !dataService.deleteNote || deleting) return;
    setDeleting(true);
    try {
      await dataService.deleteNote(user.id);
      setNotes((prev) => prev.filter((n) => n.authorId !== user.id));
      setComposerOpen(false);
      showToast('Note removed', 'info');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to delete note.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleReplySubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !selectedNote || sendingReply) return;
    const trimmed = replyText.trim();
    if (!trimmed) return;
    setSendingReply(true);
    try {
      const conv = await dataService.getOrCreateConversation(user.id, selectedNote.authorId);
      const quote = selectedNote.text.length > 50 ? `${selectedNote.text.slice(0, 50)}…` : selectedNote.text;
      await dataService.sendMessage(
        user,
        conv,
        `Replied to your note "${quote}": ${trimmed}`,
        null
      );
      setReplyText('');
      setSelectedNote(null);
      showToast(`Reply sent to @${selectedNote.authorUsername}`, 'success');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to send reply.'), 'error');
    } finally {
      setSendingReply(false);
    }
  };

  if (!user || !dataService.getNotes) return null;

  return (
    <section aria-label="24-hour notes" className="px-0.5">
      <div className="scrollbar-none flex items-end gap-3 overflow-x-auto pb-1 pt-2 snap-x touch-pan-x">
        {/* Current User's Note Bubble */}
        <button
          type="button"
          onClick={openComposer}
          className="group relative flex w-[76px] shrink-0 snap-start flex-col items-center gap-1.5 transition-transform active:scale-95"
        >
          <div
            className={`relative mb-0.5 max-w-[84px] rounded-2xl border px-2.5 py-1.5 text-center text-[10.5px] leading-tight shadow-sm backdrop-blur-md transition-colors ${
              myNote
                ? myNote.audience === 'close_friends'
                  ? 'border-emerald-500/40 bg-emerald-500/12 text-[var(--text-primary)]'
                  : 'border-[var(--glass-border-strong)] bg-[var(--surface-solid)] text-[var(--text-primary)]'
                : 'border-[var(--divider)] bg-[var(--surface-subtle)] text-[var(--text-muted)] group-hover:bg-[var(--hover-bg)]'
            }`}
          >
            {myNote ? (
              <span className="line-clamp-2 break-words font-medium">
                {myNote.moodEmoji ? `${myNote.moodEmoji} ` : ''}
                {myNote.text}
              </span>
            ) : (
              <span className="font-medium">Note...</span>
            )}
          </div>
          <div className="relative">
            <Avatar src={user.avatarUrl} name={user.displayName} size="md" />
            <span
              aria-hidden="true"
              className={`absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-[var(--canvas)] text-[var(--text-on-accent)] ${
                myNote?.audience === 'close_friends' ? 'bg-emerald-500' : 'bg-[var(--accent)]'
              }`}
            >
              {myNote?.audience === 'close_friends' ? (
                <Star className="h-2 w-2 fill-current" />
              ) : (
                <Plus className="h-2.5 w-2.5" strokeWidth={2.75} />
              )}
            </span>
          </div>
          <span className="w-full truncate text-center text-[10.5px] font-medium text-[var(--text-secondary)]">
            {myNote ? 'Edit note' : 'Your note'}
          </span>
        </button>

        {/* Friends' Active Notes */}
        {friendNotes.map((note) => {
          const isCF = note.audience === 'close_friends';
          return (
            <button
              key={note.id}
              type="button"
              onClick={() => {
                setReplyText('');
                setSelectedNote(note);
              }}
              className="group relative flex w-[76px] shrink-0 snap-start flex-col items-center gap-1.5 transition-transform active:scale-95"
            >
              <div
                className={`relative mb-0.5 max-w-[84px] rounded-2xl border px-2.5 py-1.5 text-center text-[10.5px] leading-tight shadow-sm backdrop-blur-md transition-colors ${
                  isCF
                    ? 'border-emerald-500/40 bg-emerald-500/12 text-[var(--text-primary)]'
                    : 'border-[var(--glass-border-strong)] bg-[var(--surface-solid)] text-[var(--text-primary)]'
                }`}
              >
                <span className="line-clamp-2 break-words font-medium">
                  {note.moodEmoji ? `${note.moodEmoji} ` : ''}
                  {note.text}
                </span>
              </div>
              <div className="relative">
                <Avatar src={note.authorAvatarUrl} name={note.authorDisplayName} size="md" />
                {isCF && (
                  <span
                    aria-label="Close friends note"
                    className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-[var(--canvas)] bg-emerald-500 text-white"
                  >
                    <Star className="h-2 w-2 fill-current" />
                  </span>
                )}
              </div>
              <span className="w-full truncate text-center text-[10.5px] font-medium text-[var(--text-primary)]">
                {note.authorDisplayName.split(' ')[0] || note.authorUsername}
              </span>
            </button>
          );
        })}

        {friendNotes.length === 0 && (
          <p className="self-center pb-3 pl-1 text-[11px] text-[var(--text-muted)]">
            Leave a short 24h status for friends to reply to.
          </p>
        )}
      </div>

      {/* Note Composer Modal */}
      {composerOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-sm sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Share a note"
            onClick={(e) => {
              if (e.target === e.currentTarget && !saving && !deleting) setComposerOpen(false);
            }}
          >
            <form
              onSubmit={handleSave}
              className="liquid-modal animate-sheet-up sm:animate-glass-in w-full max-w-sm space-y-4 rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                  {myNote ? 'Update your note' : 'Share a note'}
                </h2>
                <button
                  type="button"
                  disabled={saving || deleting}
                  onClick={() => setComposerOpen(false)}
                  aria-label="Close"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-col items-center gap-2 py-2">
                <div
                  className={`max-w-[260px] rounded-2xl border px-4 py-2.5 text-center shadow-sm ${
                    audience === 'close_friends'
                      ? 'border-emerald-500/40 bg-emerald-500/12'
                      : 'border-[var(--glass-border-strong)] bg-[var(--surface-solid)]'
                  }`}
                >
                  <textarea
                    value={noteText}
                    onChange={(e) => setNoteText(e.target.value)}
                    maxLength={80}
                    rows={2}
                    placeholder="What's on your mind right now?"
                    className="w-56 resize-none bg-transparent text-center text-sm font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                  />
                </div>
                <Avatar src={user.avatarUrl} name={user.displayName} size="lg" />
                <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
                  {noteText.length}/80 · Lasts 24 hours
                </span>
              </div>

              {/* Mood Emoji Strip */}
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {MOOD_EMOJIS.map((em, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setMoodEmoji(em)}
                    aria-label={em ? `Mood ${em}` : 'No mood emoji'}
                    className={`flex h-9 w-9 items-center justify-center rounded-full text-base transition-all ${
                      moodEmoji === em
                        ? 'bg-[var(--active-bg)] ring-1 ring-[var(--accent)] scale-105'
                        : 'hover:bg-[var(--hover-bg)]'
                    }`}
                  >
                    {em || <span className="text-[10px] font-medium text-[var(--text-muted)]">None</span>}
                  </button>
                ))}
              </div>

              {/* Audience Selector */}
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAudience('followers')}
                    className={`flex h-10 items-center justify-center gap-1.5 rounded-2xl border text-xs font-semibold transition-all ${
                      audience === 'followers'
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--divider)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)]'
                    }`}
                  >
                    <Users className="h-3.5 w-3.5" />
                    Followers
                  </button>
                  <button
                    type="button"
                    onClick={() => setAudience('close_friends')}
                    className={`flex h-10 items-center justify-center gap-1.5 rounded-2xl border text-xs font-semibold transition-all ${
                      audience === 'close_friends'
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'border-[var(--divider)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)]'
                    }`}
                  >
                    <Star className={`h-3.5 w-3.5 ${audience === 'close_friends' ? 'fill-current' : ''}`} />
                    Close friends
                  </button>
                </div>
                {audience === 'close_friends' && (
                  <button
                    type="button"
                    onClick={() => setCloseFriendsOpen(true)}
                    className="w-full text-center text-[11px] font-medium text-emerald-600 hover:underline dark:text-emerald-400"
                  >
                    Edit close friends list
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                {myNote ? (
                  <button
                    type="button"
                    disabled={saving || deleting}
                    onClick={() => void handleDelete()}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--danger)] transition-colors hover:bg-[var(--danger-soft)] disabled:opacity-50"
                  >
                    {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                    Delete
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saving || deleting}
                    onClick={() => setComposerOpen(false)}
                    className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-4 text-xs font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving || deleting || !noteText.trim()}
                    className="liquid-btn-primary inline-flex h-10 items-center gap-1.5 rounded-full px-5 text-xs font-semibold disabled:opacity-45"
                  >
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Share
                  </button>
                </div>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* Friend Note Viewer & DM Reply Modal */}
      {selectedNote &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-sm sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label={`Note from ${selectedNote.authorDisplayName}`}
            onClick={(e) => {
              if (e.target === e.currentTarget && !sendingReply) setSelectedNote(null);
            }}
          >
            <div className="liquid-modal animate-sheet-up sm:animate-glass-in w-full max-w-sm space-y-4 rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <Link
                  to={`/profile/${selectedNote.authorUsername}`}
                  onClick={() => setSelectedNote(null)}
                  className="flex min-w-0 items-center gap-2.5"
                >
                  <Avatar
                    src={selectedNote.authorAvatarUrl}
                    name={selectedNote.authorDisplayName}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {selectedNote.authorDisplayName}
                    </p>
                    <p className="truncate text-[10.5px] text-[var(--text-muted)]">
                      @{selectedNote.authorUsername} ·{' '}
                      {formatDistanceToNow(new Date(selectedNote.createdAt), { addSuffix: true })}
                    </p>
                  </div>
                </Link>
                <button
                  type="button"
                  onClick={() => setSelectedNote(null)}
                  aria-label="Close"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div
                className={`rounded-2xl border px-4 py-4 text-center ${
                  selectedNote.audience === 'close_friends'
                    ? 'border-emerald-500/40 bg-emerald-500/12'
                    : 'border-[var(--glass-border-strong)] bg-[var(--surface-subtle)]'
                }`}
              >
                {selectedNote.moodEmoji && (
                  <p className="mb-1 text-2xl">{selectedNote.moodEmoji}</p>
                )}
                <p className="whitespace-pre-wrap break-words text-sm font-semibold leading-relaxed text-[var(--text-primary)]">
                  {selectedNote.text}
                </p>
                {selectedNote.audience === 'close_friends' && (
                  <p className="mt-2 inline-flex items-center gap-1 text-[10.5px] font-medium text-emerald-600 dark:text-emerald-400">
                    <Star className="h-3 w-3 fill-current" />
                    Shared with close friends
                  </p>
                )}
              </div>

              <form onSubmit={handleReplySubmit} className="flex items-center gap-2">
                <input
                  type="text"
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  maxLength={300}
                  placeholder={`Reply to ${selectedNote.authorDisplayName.split(' ')[0]}...`}
                  aria-label="Reply in direct message"
                  className="liquid-input h-10 flex-1 rounded-full px-4 text-xs"
                />
                <button
                  type="submit"
                  disabled={sendingReply || !replyText.trim()}
                  aria-label="Send reply"
                  className="liquid-btn-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-full disabled:opacity-45"
                >
                  {sendingReply ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                </button>
              </form>
            </div>
          </div>,
          document.body
        )}

      <CloseFriendsModal open={closeFriendsOpen} onClose={() => setCloseFriendsOpen(false)} />
    </section>
  );
}
