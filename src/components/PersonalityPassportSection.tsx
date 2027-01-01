import {
  Compass,
  Eye,
  EyeOff,
  Globe2,
  Loader2,
  MessageSquareHeart,
  Music2,
  Pencil,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from './Toast.tsx';
import {
  COMMON_GOAL_OPTIONS,
  CONVERSATION_STYLE_OPTIONS,
  DEFAULT_PASSPORT_VISIBILITY,
  FAVORITE_ACTIVITY_OPTIONS,
  getCommonGoalLabel,
  getConversationStyleLabel,
  LANGUAGE_OPTIONS,
  PERSONALITY_TRAIT_OPTIONS,
  TRAVEL_INTEREST_OPTIONS,
  type ConversationStyleValue,
  type PassportVisibilitySettings,
} from '../constants/passportOptions.ts';
import { dataService } from '../services/data/index.ts';
import type { PersonalityPassportData, UserProfile } from '../types/index.ts';
import { formatFriendlyError } from '../utils/formatError.ts';
import { emitRecommendationsChanged } from '../utils/recommendationEvents.ts';

interface PersonalityPassportSectionProps {
  profile: UserProfile;
  isSelf: boolean;
  onEditExistingTraits?: () => void;
}

function toggleChip(list: string[], item: string, max: number): string[] {
  if (list.includes(item)) return list.filter((x) => x !== item);
  if (list.length >= max) return list;
  return [...list, item];
}

function VisibilityToggle({
  isPublic,
  onToggle,
  label,
}: {
  isPublic: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={`${label}: ${isPublic ? 'Public' : 'Hidden'}`}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-medium transition-colors ${
        isPublic
          ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
          : 'bg-[var(--surface-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
      }`}
    >
      {isPublic ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
      {isPublic ? 'Public' : 'Hidden'}
    </button>
  );
}

export function PersonalityPassportSection({
  profile,
  isSelf,
  onEditExistingTraits,
}: PersonalityPassportSectionProps) {
  const { showToast } = useToast();
  const [passport, setPassport] = useState<PersonalityPassportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [editOpen, setEditOpen] = useState(false);

  const [traits, setTraits] = useState<string[]>([]);
  const [languages, setLanguages] = useState<string[]>([]);
  const [activities, setActivities] = useState<string[]>([]);
  const [travel, setTravel] = useState<string[]>([]);
  const [convStyle, setConvStyle] = useState<ConversationStyleValue>('');
  const [goals, setGoals] = useState<string[]>([]);
  const [visibility, setVisibility] = useState<PassportVisibilitySettings>(DEFAULT_PASSPORT_VISIBILITY);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!profile.id || !dataService.getUserPassport) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    dataService
      .getUserPassport(profile.id)
      .then((data) => {
        if (active) setPassport(data);
      })
      .catch(() => {
        // Permission denied (e.g., cross-age cohort or blocked) fails closed quietly.
        if (active) setPassport(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [profile.id]);

  const openEditor = () => {
    setTraits(passport?.personalityTraits || []);
    setLanguages(passport?.languages || []);
    setActivities(passport?.favoriteActivities || []);
    setTravel(passport?.travelInterests || []);
    setConvStyle(passport?.conversationStyle || '');
    setGoals(passport?.commonGoals || []);
    setVisibility({ ...DEFAULT_PASSPORT_VISIBILITY, ...(passport?.visibility || {}) });
    setEditOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!dataService.upsertUserPassport || saving) return;
    setSaving(true);
    try {
      const saved = await dataService.upsertUserPassport(profile.id, {
        personalityTraits: traits,
        languages,
        favoriteActivities: activities,
        travelInterests: travel,
        conversationStyle: convStyle,
        commonGoals: goals,
        visibility,
      });
      setPassport(saved);
      setEditOpen(false);
      emitRecommendationsChanged('passport_updated');
      showToast('Personality Passport saved', 'success');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to save Personality Passport.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return null;

  const vis = { ...DEFAULT_PASSPORT_VISIBILITY, ...(passport?.visibility || {}) };
  const visibleTraits = passport && (isSelf || vis.personalityTraits) ? passport.personalityTraits : [];
  const visibleLangs = passport && (isSelf || vis.languages) ? passport.languages : [];
  const visibleActivities = passport && (isSelf || vis.favoriteActivities) ? passport.favoriteActivities : [];
  const visibleTravel = passport && (isSelf || vis.travelInterests) ? passport.travelInterests : [];
  const visibleStyle = passport && (isSelf || vis.conversationStyle) ? passport.conversationStyle : '';
  const visibleGoals = passport && (isSelf || vis.commonGoals) ? passport.commonGoals : [];
  // Reuse existing profile fields without duplicating entry
  const visibleHobbies = (isSelf || vis.hobbies) ? (profile.hobbies || []) : [];
  const visibleMusic = (isSelf || vis.musicTaste) ? (profile.musicTaste || []) : [];

  const hasAnyContent =
    visibleTraits.length > 0 ||
    visibleLangs.length > 0 ||
    visibleActivities.length > 0 ||
    visibleTravel.length > 0 ||
    Boolean(visibleStyle) ||
    visibleGoals.length > 0 ||
    visibleHobbies.length > 0 ||
    visibleMusic.length > 0;

  if (!hasAnyContent && !isSelf) return null;

  return (
    <section
      aria-label="Personality Passport"
      className="liquid-surface rounded-3xl p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <h2 className="font-display text-base font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              Personality Passport
            </h2>
            <p className="text-[11.5px] text-[var(--text-muted)]">
              {isSelf
                ? 'Choose what you share. Private profile details stay hidden.'
                : 'Shared voluntarily for meaningful connection.'}
            </p>
          </div>
        </div>
        {isSelf && dataService.upsertUserPassport && (
          <button
            type="button"
            onClick={openEditor}
            className="liquid-btn-secondary inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold"
          >
            <Pencil className="h-3 w-3" />
            {passport ? 'Edit passport' : 'Set up passport'}
          </button>
        )}
      </div>

      {!hasAnyContent ? (
        <div className="mt-4 rounded-2xl border border-dashed border-[var(--divider)] bg-[var(--surface-subtle)] p-5 text-center">
          <p className="text-xs font-medium text-[var(--text-primary)]">
            Your Personality Passport is empty
          </p>
          <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
            Share traits, languages, conversation style, and favorite activities to help compatible people discover you — with per-section privacy controls.
          </p>
          <button
            type="button"
            onClick={openEditor}
            className="liquid-btn-primary mt-3.5 inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Build passport
          </button>
        </div>
      ) : (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {visibleTraits.length > 0 && (
            <div className="liquid-inset rounded-2xl p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Personality
                </span>
                {isSelf && !vis.personalityTraits && (
                  <span className="text-[10px] text-[var(--text-muted)]">Hidden</span>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {visibleTraits.map((item) => (
                  <span
                    key={item}
                    className="rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)]"
                  >
                    {item}
                  </span>
                ))}
              </div>
            </div>
          )}

          {visibleStyle && (
            <div className="liquid-inset rounded-2xl p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <MessageSquareHeart className="h-3 w-3" />
                  Conversation style
                </span>
                {isSelf && !vis.conversationStyle && (
                  <span className="text-[10px] text-[var(--text-muted)]">Hidden</span>
                )}
              </div>
              <p className="mt-2 text-xs font-semibold text-[var(--text-primary)]">
                {getConversationStyleLabel(visibleStyle)}
              </p>
            </div>
          )}

          {visibleLangs.length > 0 && (
            <div className="liquid-inset rounded-2xl p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <Globe2 className="h-3 w-3" />
                  Languages
                </span>
                {isSelf && !vis.languages && (
                  <span className="text-[10px] text-[var(--text-muted)]">Hidden</span>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {visibleLangs.map((item) => (
                  <span
                    key={item}
                    className="rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)]"
                  >
                    {item}
                  </span>
                ))}
              </div>
            </div>
          )}

          {visibleGoals.length > 0 && (
            <div className="liquid-inset rounded-2xl p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <Target className="h-3 w-3" />
                  Looking to connect around
                </span>
                {isSelf && !vis.commonGoals && (
                  <span className="text-[10px] text-[var(--text-muted)]">Hidden</span>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {visibleGoals.map((g) => (
                  <span
                    key={g}
                    className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)]"
                  >
                    {getCommonGoalLabel(g)}
                  </span>
                ))}
              </div>
            </div>
          )}

          {visibleActivities.length > 0 && (
            <div className="liquid-inset rounded-2xl p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Favorite activities
                </span>
                {isSelf && !vis.favoriteActivities && (
                  <span className="text-[10px] text-[var(--text-muted)]">Hidden</span>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {visibleActivities.map((item) => (
                  <span
                    key={item}
                    className="rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)]"
                  >
                    {item}
                  </span>
                ))}
              </div>
            </div>
          )}

          {visibleTravel.length > 0 && (
            <div className="liquid-inset rounded-2xl p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <Compass className="h-3 w-3" />
                  Travel interests
                </span>
                {isSelf && !vis.travelInterests && (
                  <span className="text-[10px] text-[var(--text-muted)]">Hidden</span>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {visibleTravel.map((item) => (
                  <span
                    key={item}
                    className="rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)]"
                  >
                    {item}
                  </span>
                ))}
              </div>
            </div>
          )}

          {isSelf && visibleHobbies.length > 0 && (
            <div className="liquid-inset rounded-2xl p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Hobbies (from profile)
                </span>
                <span className="text-[10px] text-[var(--text-muted)]">
                  {vis.hobbies ? 'Public' : 'Hidden'}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {visibleHobbies.map((item) => (
                  <span
                    key={item}
                    className="rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)]"
                  >
                    {item}
                  </span>
                ))}
              </div>
            </div>
          )}

          {isSelf && visibleMusic.length > 0 && (
            <div className="liquid-inset rounded-2xl p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <Music2 className="h-3 w-3" />
                  Music (from profile)
                </span>
                <span className="text-[10px] text-[var(--text-muted)]">
                  {vis.musicTaste ? 'Public' : 'Hidden'}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {visibleMusic.map((item) => (
                  <span
                    key={item}
                    className="rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)]"
                  >
                    {item}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Edit Personality Passport Modal */}
      {editOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[95] flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-sm sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Edit Personality Passport"
            onClick={(e) => {
              if (e.target === e.currentTarget && !saving) setEditOpen(false);
            }}
          >
            <form
              onSubmit={handleSave}
              className="liquid-modal animate-sheet-up sm:animate-glass-in flex max-h-[88dvh] w-full max-w-lg flex-col rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--divider)] pb-3">
                <div>
                  <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                    Edit Personality Passport
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Optional answers · Toggles control profile visibility &amp; recommendation matching
                  </p>
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setEditOpen(false)}
                  aria-label="Close"
                  className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 flex-1 space-y-5 overflow-y-auto pr-1">
                {/* Link to existing profile fields */}
                {onEditExistingTraits && (
                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--divider)] bg-[var(--surface-subtle)] px-3.5 py-2.5">
                    <div className="min-w-0 text-[11px] text-[var(--text-secondary)]">
                      Hobbies, music taste, and country are synced from your main profile.
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setEditOpen(false);
                        onEditExistingTraits();
                      }}
                      className="liquid-btn-secondary shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold"
                    >
                      Edit profile
                    </button>
                  </div>
                )}

                {/* Personality Traits */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">
                      Personality traits ({traits.length}/6)
                    </label>
                    <VisibilityToggle
                      label="Personality traits"
                      isPublic={visibility.personalityTraits}
                      onToggle={() =>
                        setVisibility((v) => ({ ...v, personalityTraits: !v.personalityTraits }))
                      }
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {PERSONALITY_TRAIT_OPTIONS.map((item) => {
                      const active = traits.includes(item);
                      return (
                        <button
                          key={item}
                          type="button"
                          onClick={() => setTraits((prev) => toggleChip(prev, item, 6))}
                          className={`rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-[var(--accent)] text-[var(--text-on-accent)]'
                              : 'bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {item}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Conversation Style */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">
                      Conversation style
                    </label>
                    <VisibilityToggle
                      label="Conversation style"
                      isPublic={visibility.conversationStyle}
                      onToggle={() =>
                        setVisibility((v) => ({ ...v, conversationStyle: !v.conversationStyle }))
                      }
                    />
                  </div>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {CONVERSATION_STYLE_OPTIONS.map((opt) => {
                      const active = convStyle === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setConvStyle(active ? '' : opt.value)}
                          className={`rounded-2xl border px-3 py-2 text-left text-[11.5px] font-medium transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'border-[var(--divider)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Languages */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">
                      Languages ({languages.length}/8)
                    </label>
                    <VisibilityToggle
                      label="Languages"
                      isPublic={visibility.languages}
                      onToggle={() => setVisibility((v) => ({ ...v, languages: !v.languages }))}
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {LANGUAGE_OPTIONS.map((item) => {
                      const active = languages.includes(item);
                      return (
                        <button
                          key={item}
                          type="button"
                          onClick={() => setLanguages((prev) => toggleChip(prev, item, 8))}
                          className={`rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-[var(--accent)] text-[var(--text-on-accent)]'
                              : 'bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {item}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Common Goals */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">
                      Goals &amp; connection interests ({goals.length}/6)
                    </label>
                    <VisibilityToggle
                      label="Goals"
                      isPublic={visibility.commonGoals}
                      onToggle={() => setVisibility((v) => ({ ...v, commonGoals: !v.commonGoals }))}
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {COMMON_GOAL_OPTIONS.map((opt) => {
                      const active = goals.includes(opt.value);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setGoals((prev) => toggleChip(prev, opt.value, 6))}
                          className={`rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-[var(--accent)] text-[var(--text-on-accent)]'
                              : 'bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Favorite Activities */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">
                      Favorite activities ({activities.length}/10)
                    </label>
                    <VisibilityToggle
                      label="Favorite activities"
                      isPublic={visibility.favoriteActivities}
                      onToggle={() =>
                        setVisibility((v) => ({ ...v, favoriteActivities: !v.favoriteActivities }))
                      }
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {FAVORITE_ACTIVITY_OPTIONS.map((item) => {
                      const active = activities.includes(item);
                      return (
                        <button
                          key={item}
                          type="button"
                          onClick={() => setActivities((prev) => toggleChip(prev, item, 10))}
                          className={`rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-[var(--accent)] text-[var(--text-on-accent)]'
                              : 'bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {item}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Travel Interests */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">
                      Travel interests ({travel.length}/8)
                    </label>
                    <VisibilityToggle
                      label="Travel interests"
                      isPublic={visibility.travelInterests}
                      onToggle={() =>
                        setVisibility((v) => ({ ...v, travelInterests: !v.travelInterests }))
                      }
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {TRAVEL_INTEREST_OPTIONS.map((item) => {
                      const active = travel.includes(item);
                      return (
                        <button
                          key={item}
                          type="button"
                          onClick={() => setTravel((prev) => toggleChip(prev, item, 8))}
                          className={`rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-[var(--accent)] text-[var(--text-on-accent)]'
                              : 'bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {item}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="mt-4 flex justify-end gap-2 border-t border-[var(--divider)] pt-3">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setEditOpen(false)}
                  className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-4 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="liquid-btn-primary inline-flex h-10 items-center gap-1.5 rounded-full px-5 text-xs font-semibold disabled:opacity-50"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save passport
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </section>
  );
}
