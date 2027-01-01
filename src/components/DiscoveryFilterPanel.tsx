import {
  AlertCircle,
  Loader2,
  Lock,
  RotateCcw,
  Ruler,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  cmToFeetInches,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  HOBBY_OPTIONS,
  LIFESTYLE_OPTIONS,
  MUSIC_GENRE_OPTIONS,
  type HeightUnit,
} from '../constants/profileOptions.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useFilters } from '../context/FilterContext.tsx';
import { ACTIVE_DATA_PROVIDER } from '../services/data/index.ts';
import {
  AiNotConfiguredError,
  interpretDescriptionToFilters,
  type AiInterpretResult,
} from '../services/discovery/aiFilterService.ts';
import {
  clampFiltersToViewerAge,
  EMPTY_DISCOVERY_FILTERS,
  hasActiveDiscoveryFilters,
  type DiscoveryFilters,
} from '../services/discovery/discoveryService.ts';
import { getAllowedAgeBounds } from '../utils/profileCompletion.ts';
import { CountrySelector } from './CountrySelector.tsx';

function toggleInList(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

const CM_OPTIONS: number[] = [];
for (let cm = HEIGHT_MIN_CM; cm <= HEIGHT_MAX_CM; cm += 1) {
  CM_OPTIONS.push(cm);
}

function formatHeightLabel(cm: number, unit: HeightUnit): string {
  if (unit === 'ft_in') {
    const { feet, inches } = cmToFeetInches(cm);
    return `${feet}'${inches}"`;
  }
  return `${cm} cm`;
}

const AI_EXAMPLE_PROMPTS = [
  'People in Japan who enjoy photography and indie music',
  'Members who love cafes, travelling, and nature',
  'People aged 20 to 28 into gaming and technology',
  'People who enjoy football and music',
];

export function DiscoveryFilterPanel() {
  const { user } = useAuth();
  const {
    completion,
    isFilterUnlocked,
    activeFilters,
    filterPanelOpen,
    closeFilterPanel,
    applyFilters,
    resetFilters,
  } = useFilters();
  const navigate = useNavigate();
  const location = useLocation();

  const ageBounds = getAllowedAgeBounds(user?.isMinor);
  const [activeTab, setActiveTab] = useState<'manual' | 'ai'>('manual');
  const [draft, setDraft] = useState<DiscoveryFilters>(activeFilters);
  const [heightUnit, setHeightUnit] = useState<HeightUnit>(activeFilters.heightUnit || 'cm');

  // AI Filters state (kept separate from manual draft until user reviews/applies)
  const [aiDescription, setAiDescription] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiNotConfigured, setAiNotConfigured] = useState(false);
  const [aiResult, setAiResult] = useState<AiInterpretResult | null>(null);

  useEffect(() => {
    if (filterPanelOpen) {
      setDraft(activeFilters);
      setHeightUnit(activeFilters.heightUnit || user?.heightUnit || 'cm');
    }
  }, [filterPanelOpen, activeFilters, user?.heightUnit]);

  useEffect(() => {
    if (!filterPanelOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeFilterPanel();
    };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [filterPanelOpen, closeFilterPanel]);

  const heightRangeInvalid = useMemo(() => {
    if (draft.heightMinCm === null || draft.heightMaxCm === null) return false;
    return draft.heightMinCm > draft.heightMaxCm;
  }, [draft.heightMinCm, draft.heightMaxCm]);

  if (!filterPanelOpen || !user) return null;

  const isMinor = Boolean(user.isMinor);

  const handleHeightUnitChange = (nextUnit: HeightUnit) => {
    setHeightUnit(nextUnit);
    setDraft((prev) => ({ ...prev, heightUnit: nextUnit }));
  };

  const handleResetHeight = () => {
    setDraft((prev) => ({
      ...prev,
      heightMinCm: null,
      heightMaxCm: null,
      heightUnit,
    }));
  };

  const handleApplyManual = () => {
    const normalized = clampFiltersToViewerAge(
      { ...draft, heightUnit },
      isMinor
    );
    applyFilters(normalized);
    if (location.pathname !== '/explore') {
      navigate('/explore');
    }
  };

  const handleResetAll = () => {
    setDraft({ ...EMPTY_DISCOVERY_FILTERS, heightUnit });
    resetFilters();
  };

  const handleGenerateAiFilters = async () => {
    const trimmed = aiDescription.trim();
    if (trimmed.length < 3) {
      setAiError('Describe the kind of people you would like to discover first.');
      return;
    }
    setAiLoading(true);
    setAiError('');
    setAiNotConfigured(false);
    try {
      const result = await interpretDescriptionToFilters({
        description: trimmed,
        isMinor,
        profileCompletion: completion.percentage,
      });
      setAiResult({
        ...result,
        filters: clampFiltersToViewerAge(
          { ...result.filters, heightUnit },
          isMinor
        ),
      });
    } catch (err) {
      setAiResult(null);
      if (err instanceof AiNotConfiguredError) {
        setAiNotConfigured(true);
      }
      setAiError(err instanceof Error ? err.message : 'Unable to generate filters right now.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleClearAi = () => {
    setAiDescription('');
    setAiError('');
    setAiNotConfigured(false);
    setAiResult(null);
  };

  const handleApplyAiFilters = () => {
    if (!aiResult) return;
    const sanitized = clampFiltersToViewerAge(
      { ...aiResult.filters, heightUnit },
      isMinor
    );
    setDraft(sanitized);
    applyFilters(sanitized);
    if (location.pathname !== '/explore') {
      navigate('/explore');
    }
  };

  const handleEditAiInManual = () => {
    if (!aiResult) return;
    setDraft(clampFiltersToViewerAge({ ...aiResult.filters, heightUnit }, isMinor));
    setActiveTab('manual');
  };

  const aiHasCriteria = aiResult ? hasActiveDiscoveryFilters(aiResult.filters) : false;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--scrim)] backdrop-blur-sm md:items-start md:justify-end md:p-4 md:pt-16"
      role="dialog"
      aria-modal="true"
      aria-labelledby="discovery-filter-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeFilterPanel();
      }}
    >
      <div className="liquid-modal animate-sheet-up md:animate-glass-in flex max-h-[90dvh] w-full flex-col rounded-t-[28px] md:max-h-[calc(100dvh-5rem)] md:w-[420px] md:rounded-[28px]">
        {/* Header */}
        <div className="shrink-0 space-y-3 border-b border-[var(--divider)] px-5 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              {activeTab === 'ai' ? (
                <Sparkles className="h-4 w-4 text-[var(--accent)]" />
              ) : (
                <SlidersHorizontal className="h-4 w-4 text-[var(--accent)]" />
              )}
              <h2
                id="discovery-filter-title"
                className="font-display text-base font-semibold tracking-[-0.02em] text-[var(--text-primary)]"
              >
                Discovery Filters
              </h2>
            </div>
            <button
              type="button"
              onClick={closeFilterPanel}
              aria-label="Close filters"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Mode Switch: Manual Filters | AI Filters */}
          <div
            role="tablist"
            aria-label="Filter mode"
            className="liquid-segmented grid grid-cols-2 gap-1 rounded-full p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'manual'}
              onClick={() => setActiveTab('manual')}
              className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-full px-2 text-xs font-semibold transition-all whitespace-nowrap ${
                activeTab === 'manual'
                  ? 'liquid-segmented-active'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
              Manual
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ai'}
              onClick={() => setActiveTab('ai')}
              className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-full px-2 text-xs font-semibold transition-all whitespace-nowrap ${
                activeTab === 'ai'
                  ? 'liquid-segmented-active'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              AI Filters
            </button>
          </div>
        </div>

        {/* Tab Body */}
        {!isFilterUnlocked ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 overflow-y-auto px-6 py-10 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Lock className="h-5 w-5" />
            </span>
            <div className="space-y-1.5">
              <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Complete your profile to unlock {activeTab === 'ai' ? 'AI Filters' : 'Manual Filters'}
              </h3>
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                Your profile is <span className="font-semibold tabular-nums">{completion.percentage}%</span> complete. Finish the remaining details to unlock Filters.
              </p>
            </div>
            <div className="h-2 w-full max-w-[240px] overflow-hidden rounded-full bg-[var(--surface-subtle)]">
              <div
                className="h-full rounded-full bg-[var(--accent)] transition-all"
                style={{ width: `${completion.percentage}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  closeFilterPanel();
                  navigate(`/profile/${user.username}`);
                }}
                className="liquid-btn-contrast inline-flex h-9 items-center rounded-full px-5 text-xs font-semibold"
              >
                Complete profile
              </button>
            </div>
          </div>
        ) : activeTab === 'manual' ? (
          <>
            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
              {/* 1. Country */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">Country</label>
                  {draft.countries.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, countries: [] }))}
                      className="text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      Any
                    </button>
                  )}
                </div>
                <CountrySelector
                  multiple
                  label="Filter by country"
                  value={draft.countries}
                  onChange={(countries) => setDraft((prev) => ({ ...prev, countries }))}
                  placeholder="Search countries..."
                />
              </div>

              {/* 2. Age Range */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">Age Range</label>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {isMinor ? 'Protected teen range (13–17)' : 'Adults only (18–100)'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="mb-1 block text-[11px] text-[var(--text-muted)]">Min age</span>
                    <input
                      type="number"
                      min={ageBounds.min}
                      max={ageBounds.max}
                      value={draft.ageMin ?? ''}
                      placeholder={`${ageBounds.min}`}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraft((prev) => ({
                          ...prev,
                          ageMin: val === '' ? null : Number(val),
                        }));
                      }}
                      className="liquid-input h-10 w-full rounded-2xl px-3.5 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <span className="mb-1 block text-[11px] text-[var(--text-muted)]">Max age</span>
                    <input
                      type="number"
                      min={ageBounds.min}
                      max={ageBounds.max}
                      value={draft.ageMax ?? ''}
                      placeholder={`${ageBounds.max}`}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraft((prev) => ({
                          ...prev,
                          ageMax: val === '' ? null : Number(val),
                        }));
                      }}
                      className="liquid-input h-10 w-full rounded-2xl px-3.5 text-sm tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* 3. Height (Strictly Private — Never Displayed or Ranked) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    <Ruler className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    Height
                  </label>
                  <div className="flex items-center gap-2">
                    {!isMinor && (draft.heightMinCm !== null || draft.heightMaxCm !== null) && (
                      <button
                        type="button"
                        onClick={handleResetHeight}
                        className="text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        Reset
                      </button>
                    )}
                    {!isMinor && (
                      <div className="liquid-segmented inline-flex rounded-full p-0.5 text-[10.5px]">
                        <button
                          type="button"
                          aria-pressed={heightUnit === 'cm'}
                          onClick={() => handleHeightUnitChange('cm')}
                          className={`rounded-full px-2 py-0.5 font-semibold transition-all ${
                            heightUnit === 'cm'
                              ? 'liquid-segmented-active'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          cm
                        </button>
                        <button
                          type="button"
                          aria-pressed={heightUnit === 'ft_in'}
                          onClick={() => handleHeightUnitChange('ft_in')}
                          className={`rounded-full px-2 py-0.5 font-semibold transition-all ${
                            heightUnit === 'ft_in'
                              ? 'liquid-segmented-active'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          ft/in
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {isMinor ? (
                  <div className="liquid-inset flex items-start gap-2 rounded-2xl p-3 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    <span>
                      Height filtering is disabled for accounts under 18 to protect privacy and safety.
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        aria-pressed={draft.heightMinCm === null && draft.heightMaxCm === null}
                        onClick={handleResetHeight}
                        className={`rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                          draft.heightMinCm === null && draft.heightMaxCm === null
                            ? 'border-transparent bg-[var(--accent)] text-[var(--text-on-accent)]'
                            : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        Any Height
                      </button>
                      {(draft.heightMinCm !== null || draft.heightMaxCm !== null) && (
                        <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                          {draft.heightMinCm !== null ? formatHeightLabel(draft.heightMinCm, heightUnit) : 'Any'}
                          {' – '}
                          {draft.heightMaxCm !== null ? formatHeightLabel(draft.heightMaxCm, heightUnit) : 'Any'}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="filter-height-min" className="mb-1 block text-[11px] text-[var(--text-muted)]">
                          Min height
                        </label>
                        <select
                          id="filter-height-min"
                          value={draft.heightMinCm ?? ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDraft((prev) => ({
                              ...prev,
                              heightMinCm: val === '' ? null : Number(val),
                            }));
                          }}
                          className="liquid-input h-10 w-full rounded-2xl px-3 text-sm tabular-nums"
                        >
                          <option value="">Any</option>
                          {CM_OPTIONS.map((cm) => (
                            <option key={`min-${cm}`} value={cm}>
                              {formatHeightLabel(cm, heightUnit)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="filter-height-max" className="mb-1 block text-[11px] text-[var(--text-muted)]">
                          Max height
                        </label>
                        <select
                          id="filter-height-max"
                          value={draft.heightMaxCm ?? ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDraft((prev) => ({
                              ...prev,
                              heightMaxCm: val === '' ? null : Number(val),
                            }));
                          }}
                          className="liquid-input h-10 w-full rounded-2xl px-3 text-sm tabular-nums"
                        >
                          <option value="">Any</option>
                          {CM_OPTIONS.map((cm) => (
                            <option key={`max-${cm}`} value={cm}>
                              {formatHeightLabel(cm, heightUnit)}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    {heightRangeInvalid && (
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        Minimum and maximum heights will be swapped automatically when applied.
                      </p>
                    )}
                    <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                      {ACTIVE_DATA_PROVIDER === 'firebase'
                        ? 'Exact heights remain strictly owner-only in Firestore and are never displayed on profiles or used to rank users. Server-side height matching activates with the backend database.'
                        : 'Matched privately on the server. Exact heights are never displayed publicly or used to rank users.'}
                    </p>
                  </>
                )}
              </div>

              {/* 4. Hobbies */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">Hobbies</label>
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, hobbies: [] }))}
                    className="text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    {draft.hobbies.length === 0 ? 'Any' : 'Clear'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {HOBBY_OPTIONS.map((hobby) => {
                    const active = draft.hobbies.includes(hobby);
                    return (
                      <button
                        key={hobby}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setDraft((prev) => ({ ...prev, hobbies: toggleInList(prev.hobbies, hobby) }))}
                        className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                          active
                            ? 'border-transparent bg-[var(--accent)] text-[var(--text-on-accent)]'
                            : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {hobby}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 5. Music Taste */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">Music Taste</label>
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, musicTaste: [] }))}
                    className="text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    {draft.musicTaste.length === 0 ? 'Any' : 'Clear'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {MUSIC_GENRE_OPTIONS.map((genre) => {
                    const active = draft.musicTaste.includes(genre);
                    return (
                      <button
                        key={genre}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setDraft((prev) => ({ ...prev, musicTaste: toggleInList(prev.musicTaste, genre) }))
                        }
                        className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                          active
                            ? 'border-transparent bg-[var(--accent)] text-[var(--text-on-accent)]'
                            : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {genre}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 6. Lifestyle Preferences (strictly private — never shown publicly) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    <Lock className="h-3 w-3 text-[var(--text-muted)]" />
                    Lifestyle Preferences
                  </label>
                  {draft.lifestylePreferences.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, lifestylePreferences: [] }))}
                      className="text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                  {ACTIVE_DATA_PROVIDER === 'firebase'
                    ? 'Private preferences stay strictly owner-only in Firestore security rules. Country, age, hobbies, and music taste match live now; server-side private lifestyle matching activates with the backend server.'
                    : 'Private preferences are matched securely on the server and never displayed publicly.'}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {LIFESTYLE_OPTIONS.map((item) => {
                    const active = draft.lifestylePreferences.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            lifestylePreferences: toggleInList(prev.lifestylePreferences, item),
                          }))
                        }
                        className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                          active
                            ? 'border-transparent bg-[var(--accent)] text-[var(--text-on-accent)]'
                            : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {item}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Manual Actions Footer */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--divider)] px-5 py-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
              <button
                type="button"
                onClick={handleResetAll}
                className="liquid-btn-secondary inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Filters
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closeFilterPanel}
                  className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-4 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleApplyManual}
                  className="liquid-btn-contrast inline-flex h-10 items-center rounded-full px-5 text-xs font-semibold"
                >
                  Apply Filters
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* AI Filters Tab Body */}
            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <div className="space-y-1.5">
                <label htmlFor="ai-filter-description" className="text-xs font-semibold text-[var(--text-primary)]">
                  Describe who you want to discover
                </label>
                <textarea
                  id="ai-filter-description"
                  rows={4}
                  maxLength={500}
                  value={aiDescription}
                  onChange={(e) => {
                    setAiDescription(e.target.value);
                    if (aiError) setAiError('');
                  }}
                  placeholder="Describe the kind of people you would like to discover..."
                  className="liquid-input w-full resize-none rounded-2xl p-3.5 text-sm leading-relaxed"
                />
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>Converted into structured filters you can review before applying.</span>
                  <span className="tabular-nums">{aiDescription.length}/500</span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleGenerateAiFilters}
                  disabled={aiLoading || aiDescription.trim().length < 3}
                  className="liquid-btn-contrast inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-50"
                >
                  {aiLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {aiLoading ? 'Generating...' : 'Generate Filters'}
                </button>
                <button
                  type="button"
                  onClick={handleClearAi}
                  disabled={aiLoading}
                  className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-4 text-xs font-medium disabled:opacity-50"
                >
                  Clear
                </button>
              </div>

              {/* Example prompts */}
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Examples
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {AI_EXAMPLE_PROMPTS.map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => {
                        setAiDescription(example);
                        setAiError('');
                      }}
                      className="rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-left text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>

              {/* Honest Error / Setup Notice */}
              {aiError && (
                <div className="space-y-2 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] p-3.5 text-xs text-[var(--danger)]">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="leading-relaxed">{aiError}</span>
                  </div>
                  {aiNotConfigured && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('manual')}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-solid)] px-3 py-1 text-[11px] font-semibold text-[var(--text-primary)]"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      Switch to Manual Filters
                    </button>
                  )}
                </div>
              )}

              {/* Generated Structured Criteria Review */}
              {aiResult && (
                <div className="liquid-inset space-y-3 rounded-2xl p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-[var(--text-primary)]">
                        Review Generated Filters
                      </p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        {aiResult.summary}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleEditAiInManual}
                      className="shrink-0 text-[11px] font-semibold text-[var(--accent)] hover:underline whitespace-nowrap"
                    >
                      Edit manually
                    </button>
                  </div>

                  {!aiHasCriteria ? (
                    <p className="text-xs text-[var(--text-muted)]">
                      No matching filter options were detected. Try describing countries, age range, hobbies, music genres, or lifestyle preferences.
                    </p>
                  ) : (
                    <div className="space-y-2.5 text-xs">
                      {aiResult.filters.countries.length > 0 && (
                        <div className="space-y-1">
                          <span className="text-[11px] font-medium text-[var(--text-muted)]">Countries</span>
                          <div className="flex flex-wrap gap-1.5">
                            {aiResult.filters.countries.map((c) => (
                              <button
                                key={c}
                                type="button"
                                onClick={() =>
                                  setAiResult((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          filters: {
                                            ...prev.filters,
                                            countries: prev.filters.countries.filter((item) => item !== c),
                                          },
                                        }
                                      : null
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] ring-1 ring-[var(--divider)] hover:bg-[var(--hover-bg)]"
                              >
                                {c}
                                <X className="h-2.5 w-2.5 text-[var(--text-muted)]" />
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {(aiResult.filters.ageMin !== null || aiResult.filters.ageMax !== null) && (
                        <div className="space-y-1">
                          <span className="text-[11px] font-medium text-[var(--text-muted)]">Age Range</span>
                          <div>
                            <button
                              type="button"
                              onClick={() =>
                                setAiResult((prev) =>
                                  prev
                                    ? { ...prev, filters: { ...prev.filters, ageMin: null, ageMax: null } }
                                    : null
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] ring-1 ring-[var(--divider)] tabular-nums hover:bg-[var(--hover-bg)]"
                            >
                              {aiResult.filters.ageMin ?? ageBounds.min}–{aiResult.filters.ageMax ?? ageBounds.max}
                              <X className="h-2.5 w-2.5 text-[var(--text-muted)]" />
                            </button>
                          </div>
                        </div>
                      )}

                      {!isMinor && (aiResult.filters.heightMinCm !== null || aiResult.filters.heightMaxCm !== null) && (
                        <div className="space-y-1">
                          <span className="text-[11px] font-medium text-[var(--text-muted)]">Height (Private)</span>
                          <div>
                            <button
                              type="button"
                              onClick={() =>
                                setAiResult((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        filters: { ...prev.filters, heightMinCm: null, heightMaxCm: null },
                                      }
                                    : null
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] ring-1 ring-[var(--divider)] tabular-nums hover:bg-[var(--hover-bg)]"
                            >
                              {aiResult.filters.heightMinCm !== null
                                ? formatHeightLabel(aiResult.filters.heightMinCm, heightUnit)
                                : 'Any'}
                              {' – '}
                              {aiResult.filters.heightMaxCm !== null
                                ? formatHeightLabel(aiResult.filters.heightMaxCm, heightUnit)
                                : 'Any'}
                              <X className="h-2.5 w-2.5 text-[var(--text-muted)]" />
                            </button>
                          </div>
                        </div>
                      )}

                      {aiResult.filters.hobbies.length > 0 && (
                        <div className="space-y-1">
                          <span className="text-[11px] font-medium text-[var(--text-muted)]">Hobbies</span>
                          <div className="flex flex-wrap gap-1.5">
                            {aiResult.filters.hobbies.map((h) => (
                              <button
                                key={h}
                                type="button"
                                onClick={() =>
                                  setAiResult((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          filters: {
                                            ...prev.filters,
                                            hobbies: prev.filters.hobbies.filter((item) => item !== h),
                                          },
                                        }
                                      : null
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] ring-1 ring-[var(--divider)] hover:bg-[var(--hover-bg)]"
                              >
                                {h}
                                <X className="h-2.5 w-2.5 text-[var(--text-muted)]" />
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {aiResult.filters.musicTaste.length > 0 && (
                        <div className="space-y-1">
                          <span className="text-[11px] font-medium text-[var(--text-muted)]">Music Taste</span>
                          <div className="flex flex-wrap gap-1.5">
                            {aiResult.filters.musicTaste.map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() =>
                                  setAiResult((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          filters: {
                                            ...prev.filters,
                                            musicTaste: prev.filters.musicTaste.filter((item) => item !== m),
                                          },
                                        }
                                      : null
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] ring-1 ring-[var(--divider)] hover:bg-[var(--hover-bg)]"
                              >
                                {m}
                                <X className="h-2.5 w-2.5 text-[var(--text-muted)]" />
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {aiResult.filters.lifestylePreferences.length > 0 && (
                        <div className="space-y-1">
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)]">
                            <Lock className="h-2.5 w-2.5" />
                            Lifestyle Preferences
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {aiResult.filters.lifestylePreferences.map((l) => (
                              <button
                                key={l}
                                type="button"
                                onClick={() =>
                                  setAiResult((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          filters: {
                                            ...prev.filters,
                                            lifestylePreferences: prev.filters.lifestylePreferences.filter(
                                              (item) => item !== l
                                            ),
                                          },
                                        }
                                      : null
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] ring-1 ring-[var(--divider)] hover:bg-[var(--hover-bg)]"
                              >
                                {l}
                                <X className="h-2.5 w-2.5 text-[var(--text-muted)]" />
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {aiResult.notes.length > 0 && (
                    <ul className="space-y-0.5 border-t border-[var(--divider)] pt-2 text-[11px] text-[var(--text-muted)]">
                      {aiResult.notes.map((note, idx) => (
                        <li key={idx}>• {note}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                AI Filters strictly interpret your description into filter criteria using existing safety rules (13–17 vs 18+). Results always come from real accounts and never expose private fields.
              </p>
            </div>

            {/* AI Actions Footer */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--divider)] px-5 py-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
              <button
                type="button"
                onClick={handleClearAi}
                className="liquid-btn-secondary inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Clear
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closeFilterPanel}
                  className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-4 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!aiHasCriteria}
                  onClick={handleApplyAiFilters}
                  className="liquid-btn-contrast inline-flex h-10 items-center rounded-full px-5 text-xs font-semibold disabled:opacity-50"
                >
                  Apply Filters
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
