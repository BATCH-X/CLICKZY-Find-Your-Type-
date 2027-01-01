import {
  Compass,
  EyeOff,
  HelpCircle,
  Languages,
  Loader2,
  MessageSquareHeart,
  RefreshCw,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../services/api.ts';
import { dataService } from '../services/data/index.ts';
import { computeCompatibility } from '../services/discovery/compatibilityEngine.ts';
import type { UserProfile } from '../types/index.ts';

type ChemistryMode = 'icebreakers' | 'questions' | 'trivia' | 'language' | 'activities';

interface ChemistrySuggestion {
  title: string;
  text: string;
  why: string;
}

const MODE_TABS: Array<{ id: ChemistryMode; label: string; icon: typeof Sparkles }> = [
  { id: 'icebreakers', label: 'Icebreakers', icon: Sparkles },
  { id: 'questions', label: 'Questions', icon: MessageSquareHeart },
  { id: 'trivia', label: 'Quiz / Trivia', icon: Trophy },
  { id: 'language', label: 'Language', icon: Languages },
  { id: 'activities', label: 'Activities', icon: Compass },
];

interface ConversationChemistryDrawerProps {
  open: boolean;
  viewer: UserProfile;
  peer: UserProfile;
  preferredLanguage: string;
  onInsertText: (text: string) => void;
  onClose: () => void;
  onDisableForever: () => void;
}

export function ConversationChemistryDrawer({
  open,
  viewer,
  peer,
  preferredLanguage,
  onInsertText,
  onClose,
  onDisableForever,
}: ConversationChemistryDrawerProps) {
  const [mode, setMode] = useState<ChemistryMode>('icebreakers');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sharedInterests, setSharedInterests] = useState<string[]>([]);
  const [sharedLanguages, setSharedLanguages] = useState<string[]>([]);
  const [suggestionsByMode, setSuggestionsByMode] = useState<Partial<Record<ChemistryMode, ChemistrySuggestion[]>>>({});
  const [contextLoadedForPeer, setContextLoadedForPeer] = useState<string | null>(null);

  const loadSharedContext = useCallback(async () => {
    if (contextLoadedForPeer === peer.id) {
      return { interests: sharedInterests, languages: sharedLanguages };
    }
    try {
      const [vPass, pPass] = await Promise.all([
        dataService.getUserPassport ? dataService.getUserPassport(viewer.id).catch(() => null) : Promise.resolve(null),
        dataService.getUserPassport ? dataService.getUserPassport(peer.id).catch(() => null) : Promise.resolve(null),
      ]);
      const rec = computeCompatibility({
        viewer,
        viewerPassport: vPass,
        candidate: peer,
        candidatePassport: pPass,
      });
      const interests = Array.from(
        new Set([
          ...rec.sharedHobbies,
          ...rec.sharedInterests,
          ...rec.sharedActivities,
          ...rec.sharedMusic,
          ...rec.sharedTravel,
        ])
      ).slice(0, 10);
      const langs = rec.sharedLanguages.slice(0, 6);
      setSharedInterests(interests);
      setSharedLanguages(langs);
      setContextLoadedForPeer(peer.id);
      return { interests, languages: langs };
    } catch {
      setContextLoadedForPeer(peer.id);
      return { interests: [], languages: [] };
    }
  }, [contextLoadedForPeer, peer, sharedInterests, sharedLanguages, viewer]);

  const fetchSuggestions = useCallback(
    async (targetMode: ChemistryMode, force = false) => {
      if (!force && suggestionsByMode[targetMode]?.length) return;
      setLoading(true);
      setError('');
      try {
        const ctx = await loadSharedContext();
        const res = await apiRequest<{ mode: ChemistryMode; suggestions: ChemistrySuggestion[] }>(
          '/api/chat-assist/chemistry',
          {
            method: 'POST',
            body: JSON.stringify({
              mode: targetMode,
              sharedInterests: ctx.interests,
              sharedLanguages: ctx.languages,
              preferredLanguage,
              peerDisplayName: peer.displayName || peer.username,
              isMinor: Boolean(viewer.isMinor || peer.isMinor),
            }),
          }
        );
        setSuggestionsByMode((prev) => ({
          ...prev,
          [targetMode]: res.suggestions || [],
        }));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load conversation suggestions right now.');
      } finally {
        setLoading(false);
      }
    },
    [loadSharedContext, peer.displayName, peer.isMinor, peer.username, preferredLanguage, suggestionsByMode, viewer.isMinor]
  );

  // Reset cached suggestions when switching conversation peer
  useEffect(() => {
    setSuggestionsByMode({});
    setSharedInterests([]);
    setSharedLanguages([]);
    setContextLoadedForPeer(null);
    setError('');
  }, [peer.id]);

  useEffect(() => {
    if (!open) return;
    void fetchSuggestions(mode);
  }, [open, mode, fetchSuggestions]);

  if (!open) return null;

  const activeItems = suggestionsByMode[mode] || [];

  return (
    <div
      role="region"
      aria-label="Conversation Chemistry suggestions"
      className="animate-glass-in shrink-0 border-t border-[var(--divider)] bg-[var(--surface-solid)]/95 px-3 py-3 backdrop-blur-xl sm:px-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            <h3 className="truncate font-display text-xs font-semibold text-[var(--text-primary)]">
              Conversation Chemistry
            </h3>
            <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[9.5px] font-medium text-[var(--accent)]">
              Optional AI
            </span>
          </div>
          <p className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">
            {sharedInterests.length > 0
              ? `Tailored to shared interests: ${sharedInterests.slice(0, 3).join(', ')} · Never auto-sends`
              : 'Tap any suggestion to edit it in your message box · Never auto-sends'}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchSuggestions(mode, true)}
            aria-label="Refresh suggestions"
            title="Generate fresh ideas"
            className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onDisableForever}
            title="Disable Conversation Chemistry in Settings"
            aria-label="Disable Conversation Chemistry"
            className="flex h-7 items-center gap-1 rounded-full px-2 text-[10.5px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
          >
            <EyeOff className="h-3 w-3" />
            <span className="hidden sm:inline">Disable</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close suggestions"
            className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-1">
        {MODE_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = mode === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMode(tab.id)}
              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
                active
                  ? 'bg-[var(--accent)] text-[var(--text-on-accent)]'
                  : 'bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="h-3 w-3" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Content */}
      <div className="mt-2.5 max-h-[180px] overflow-y-auto pr-0.5">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-[var(--text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
            Thinking of thoughtful prompts...
          </div>
        ) : error ? (
          <div className="flex items-start gap-2 rounded-2xl border border-[var(--divider)] bg-[var(--surface-subtle)] p-3 text-[11.5px] text-[var(--text-secondary)]">
            <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" />
            <div className="min-w-0 flex-1">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => void fetchSuggestions(mode, true)}
                className="mt-1.5 text-[11px] font-semibold text-[var(--accent)] hover:underline"
              >
                Try again
              </button>
            </div>
          </div>
        ) : activeItems.length === 0 ? (
          <p className="py-5 text-center text-xs text-[var(--text-muted)]">
            No suggestions available right now.
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {activeItems.map((item, idx) => (
              <button
                key={`${mode}-${idx}`}
                type="button"
                onClick={() => onInsertText(item.text)}
                className="liquid-inset group flex flex-col justify-between gap-1 rounded-2xl p-3 text-left transition-colors hover:bg-[var(--hover-bg)]"
              >
                <div>
                  <p className="text-[10.5px] font-semibold text-[var(--accent)]">{item.title}</p>
                  <p className="mt-0.5 text-xs leading-snug text-[var(--text-primary)]">{item.text}</p>
                </div>
                <p className="mt-1 text-[10px] leading-tight text-[var(--text-muted)]">
                  {item.why}
                </p>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
