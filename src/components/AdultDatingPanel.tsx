import {
  Heart,
  Loader2,
  MapPin,
  MessageCircle,
  Pencil,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from './Avatar.tsx';
import { useToast } from './Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { dataService } from '../services/data/index.ts';
import type {
  AdultDatingProfile,
  ConnectionRecommendation,
  DatingIntent,
} from '../types/index.ts';
import { formatFriendlyError } from '../utils/formatError.ts';

const INTENT_OPTIONS: Array<{ value: DatingIntent; label: string }> = [
  { value: 'getting_to_know', label: 'Getting to know someone' },
  { value: 'long_term', label: 'Long-term relationship' },
  { value: 'casual_dating', label: 'Casual dating' },
  { value: 'open_to_both', label: 'Open to both' },
];

function getIntentLabel(intent: DatingIntent): string {
  return INTENT_OPTIONS.find((o) => o.value === intent)?.label || 'Getting to know someone';
}

export function AdultDatingPanel() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const isVerifiedAdult = Boolean(
    user && !user.isMinor && typeof user.age === 'number' && user.age >= 18
  );

  const [myProfile, setMyProfile] = useState<AdultDatingProfile | null>(null);
  const [matches, setMatches] = useState<ConnectionRecommendation[]>([]);
  const [loading, setLoading] = useState(true);

  const [editorOpen, setEditorOpen] = useState(false);
  const [intent, setIntent] = useState<DatingIntent>('getting_to_know');
  const [prompt, setPrompt] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [showCountry, setShowCountry] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadDating = useCallback(async () => {
    if (!user || !isVerifiedAdult) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [mine, list] = await Promise.all([
        dataService.getUserDatingProfile ? dataService.getUserDatingProfile(user.id) : Promise.resolve(null),
        dataService.discoverDatingProfiles ? dataService.discoverDatingProfiles(user).catch(() => []) : Promise.resolve([]),
      ]);
      setMyProfile(mine);
      setMatches(list);
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to load dating discovery.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [user, isVerifiedAdult, showToast]);

  useEffect(() => {
    void loadDating();
  }, [loadDating]);

  const openEditor = () => {
    setIntent(myProfile?.intent || 'getting_to_know');
    setPrompt(myProfile?.prompt || '');
    setIsActive(myProfile ? myProfile.isActive : true);
    setShowCountry(myProfile ? myProfile.showCountry : true);
    setEditorOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !dataService.upsertUserDatingProfile || saving) return;
    setSaving(true);
    try {
      const saved = await dataService.upsertUserDatingProfile(user.id, {
        intent,
        prompt,
        isActive,
        showCountry,
      });
      setMyProfile(saved);
      setEditorOpen(false);
      showToast(saved.isActive ? 'Dating card saved & active (18+ only)' : 'Dating card paused', 'success');
      void loadDating();
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to save dating card.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!user || !dataService.deleteUserDatingProfile || deleting) return;
    setDeleting(true);
    try {
      await dataService.deleteUserDatingProfile(user.id);
      setMyProfile(null);
      setEditorOpen(false);
      showToast('Removed from adult dating discovery', 'info');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to remove dating card.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  // Hard client guard (mirrored by strict Firestore rules)
  if (!isVerifiedAdult || !user) return null;

  return (
    <div className="space-y-4">
      <div className="liquid-surface flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4 sm:p-5">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <ShieldCheck className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              Adult Dating Discovery · 18+ Only
            </p>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
              Separate opt-in space enforced in Firestore security rules. Minors can never view or appear here.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={openEditor}
          className="liquid-btn-secondary inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-semibold"
        >
          {myProfile ? <Pencil className="h-3.5 w-3.5" /> : <Heart className="h-3.5 w-3.5" />}
          {myProfile ? (myProfile.isActive ? 'Edit card' : 'Card paused') : 'Opt in'}
        </button>
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
        </div>
      ) : matches.length === 0 ? (
        <div className="liquid-surface rounded-3xl px-6 py-12 text-center">
          <Heart className="mx-auto h-7 w-7 text-[var(--accent)]" />
          <h2 className="mt-3 font-display text-base font-semibold text-[var(--text-primary)]">
            {myProfile ? 'No other opted-in 18+ members yet' : 'Ready to explore adult dating discovery?'}
          </h2>
          <p className="mx-auto mt-1.5 max-w-sm text-xs leading-relaxed text-[var(--text-secondary)]">
            {myProfile
              ? 'Only real verified 18+ accounts who explicitly opt in appear here. No fake profiles are ever generated.'
              : 'Create your optional dating card with your relationship intent and a short conversation prompt.'}
          </p>
          {!myProfile && (
            <button
              type="button"
              onClick={openEditor}
              className="liquid-btn-primary mt-4 inline-flex h-9 items-center gap-1.5 rounded-full px-5 text-xs font-semibold"
            >
              Create dating card
            </button>
          )}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {matches.map((rec) => {
            const person = rec.user;
            const dp = rec.datingProfile;
            return (
              <div key={person.id} className="liquid-surface flex flex-col justify-between gap-3 rounded-3xl p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <Link to={`/profile/${person.username}`} className="group flex min-w-0 items-center gap-3">
                    <Avatar src={person.avatarUrl} name={person.displayName} size="md" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                        {person.displayName}
                        {typeof person.age === 'number' && (
                          <span className="ml-1.5 font-normal text-[var(--text-secondary)]">{person.age}</span>
                        )}
                      </p>
                      <p className="truncate text-xs text-[var(--text-muted)]">@{person.username}</p>
                    </div>
                  </Link>
                  <button
                    type="button"
                    onClick={() => navigate(`/messages?peer=${person.id}`)}
                    className="liquid-btn-primary inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    Message
                  </button>
                </div>

                {dp && (
                  <div className="space-y-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--accent)]">
                      {getIntentLabel(dp.intent)}
                    </span>
                    {dp.prompt && (
                      <p className="rounded-2xl bg-[var(--surface-subtle)] p-3 text-xs leading-relaxed text-[var(--text-primary)]">
                        &ldquo;{dp.prompt}&rdquo;
                      </p>
                    )}
                  </div>
                )}

                {rec.reasons.length > 0 && (
                  <div className="space-y-1">
                    {rec.reasons.map((reason, idx) => (
                      <p key={idx} className="flex items-start gap-1.5 text-[11.5px] text-[var(--text-secondary)]">
                        <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-[var(--accent)]" />
                        <span>{reason}</span>
                      </p>
                    ))}
                  </div>
                )}

                {dp?.showCountry && person.country && (
                  <p className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <MapPin className="h-3 w-3" />
                    {person.country}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Opt-in / Edit Adult Dating Card Modal */}
      {editorOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[95] flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-sm sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Adult dating discovery card"
            onClick={(e) => {
              if (e.target === e.currentTarget && !saving && !deleting) setEditorOpen(false);
            }}
          >
            <form
              onSubmit={handleSave}
              className="liquid-modal animate-sheet-up sm:animate-glass-in w-full max-w-md space-y-4 rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                    Adult Dating Card (18+)
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Only visible to other verified 18+ opted-in adults.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={saving || deleting}
                  onClick={() => setEditorOpen(false)}
                  aria-label="Close"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-[var(--text-primary)]">
                  Relationship intent
                </label>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {INTENT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setIntent(opt.value)}
                      className={`rounded-2xl border px-3 py-2 text-left text-xs font-medium transition-colors ${
                        intent === opt.value
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--divider)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-[var(--text-primary)]">
                  Conversation starter / intro prompt
                </label>
                <textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  maxLength={240}
                  rows={3}
                  placeholder="Share what kind of connection or first conversation makes your day..."
                  className="liquid-input w-full resize-none rounded-2xl p-3 text-xs"
                />
                <p className="text-right text-[10.5px] tabular-nums text-[var(--text-muted)]">
                  {prompt.length}/240
                </p>
              </div>

              <div className="space-y-2 rounded-2xl border border-[var(--divider)] bg-[var(--surface-subtle)] p-3 text-xs">
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span className="font-medium text-[var(--text-primary)]">Show my card in 18+ discovery</span>
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span className="font-medium text-[var(--text-primary)]">Display my country</span>
                  <input
                    type="checkbox"
                    checked={showCountry}
                    onChange={(e) => setShowCountry(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                {myProfile ? (
                  <button
                    type="button"
                    disabled={saving || deleting}
                    onClick={() => void handleDelete()}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)] disabled:opacity-50"
                  >
                    {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                    Opt out
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saving || deleting}
                    onClick={() => setEditorOpen(false)}
                    className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-4 text-xs font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving || deleting}
                    className="liquid-btn-primary inline-flex h-10 items-center gap-1.5 rounded-full px-5 text-xs font-semibold disabled:opacity-50"
                  >
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save card
                  </button>
                </div>
              </div>
            </form>
          </div>,
          document.body
        )}
    </div>
  );
}
