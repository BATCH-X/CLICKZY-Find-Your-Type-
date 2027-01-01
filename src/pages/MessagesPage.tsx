import { format, formatDistanceToNow, isToday, isYesterday } from 'date-fns';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  Camera,
  Flag,
  Image as ImageIcon,
  Info,
  Languages,
  Loader2,
  MessageCircle,
  Mic,
  MoreVertical,
  Palette,
  Phone,
  RotateCcw,
  Search,
  Send,
  Smile,
  Sparkles,
  Trash2,
  User as UserIcon,
  Video,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AudioMessagePlayer } from '../components/AudioMessagePlayer.tsx';
import { Avatar } from '../components/Avatar.tsx';
import { ChatInfoPanel } from '../components/ChatInfoPanel.tsx';
import { ChatMoreMenu, type ChatMenuItem } from '../components/ChatMoreMenu.tsx';
import { ChatThemePicker } from '../components/ChatThemePicker.tsx';
import { ConversationChemistryDrawer } from '../components/ConversationChemistryDrawer.tsx';
import { EmojiGifStickerPicker } from '../components/EmojiGifStickerPicker.tsx';
import { ReportModal } from '../components/ReportModal.tsx';
import { SetupNotice } from '../components/SetupNotice.tsx';
import { useToast } from '../components/Toast.tsx';
import { VoicemailRecorder } from '../components/VoicemailRecorder.tsx';
import { getChatThemeMeta, normalizeChatTheme, type ChatThemeId } from '../constants/chatThemes.ts';
import { LANGUAGE_OPTIONS } from '../constants/passportOptions.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useCall } from '../context/CallContext.tsx';
import { useSocket } from '../context/SocketContext.tsx';
import { AppLayout } from '../layouts/AppLayout.tsx';
import { apiRequest, isSafeMediaUrl } from '../services/api.ts';
import { ACTIVE_DATA_PROVIDER, dataService, type UserSettingsPayload } from '../services/data/index.ts';
import type { ChatMessage, ConversationItem, UserProfile } from '../types/index.ts';
import { formatLastActive } from '../utils/presenceFormat.ts';
import {
  getCloudinaryVideoPosterUrl,
  optimizeCloudinaryImageUrl,
  optimizeCloudinaryVideoUrl,
} from '../utils/mediaUrl.ts';

interface PendingMediaUpload {
  id: string;
  file: File;
  kind: 'image' | 'video';
  previewUrl: string;
  caption: string;
  progress: number;
  uploading: boolean;
  error: string | null;
}

function formatSeenLabel(
  peerLastReadAt: string | null | undefined,
  messageCreatedAt: string,
  nowMs: number
): string {
  if (!peerLastReadAt) return 'Seen';
  const readMs = Date.parse(peerLastReadAt);
  const msgMs = Date.parse(messageCreatedAt);
  if (!Number.isFinite(readMs) || !Number.isFinite(msgMs) || readMs < msgMs - 5000) {
    return 'Seen';
  }
  const diffSec = Math.max(0, Math.floor((nowMs - readMs) / 1000));
  if (diffSec < 60) return 'Seen just now';
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return `Seen ${mins} ${mins === 1 ? 'min' : 'mins'} ago`;
  }
  const readDate = new Date(readMs);
  if (isToday(readDate)) {
    const hrs = Math.max(1, Math.floor(diffSec / 3600));
    return `Seen ${hrs} ${hrs === 1 ? 'hour' : 'hours'} ago`;
  }
  if (isYesterday(readDate)) return 'Seen yesterday';
  return `Seen ${format(readDate, 'MMM d')}`;
}

export function MessagesPage() {
  const { user, health } = useAuth();
  const { socket, getUserPresence, watchPresence, refreshCounts } = useSocket();
  const { startCall, phase: callPhase } = useCall();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [loadingConvs, setLoadingConvs] = useState(false);
  const [activeConvId, setActiveConvId] = useState<string | null>(searchParams.get('conversation'));
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  const [text, setText] = useState('');
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaPreview, setMediaPreview] = useState('');
  const [mediaKind, setMediaKind] = useState<'image' | 'video' | null>(null);
  const [sendingText, setSendingText] = useState(false);
  const [optimisticMsgs, setOptimisticMsgs] = useState<ChatMessage[]>([]);
  const [activeMediaUpload, setActiveMediaUpload] = useState<PendingMediaUpload | null>(null);
  const activeUploadIdRef = useRef<string | null>(null);
  const mediaAbortRef = useRef<AbortController | null>(null);
  const mediaPreviewRef = useRef<string>('');
  const [recordingVoicemail, setRecordingVoicemail] = useState(false);

  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);
  const [infoPanelOpen, setInfoPanelOpen] = useState(false);
  const [muteBusy, setMuteBusy] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<'block' | 'clear' | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [seenNowTick, setSeenNowTick] = useState(() => Date.now());
  const [mobileViewport, setMobileViewport] = useState<{ height: number; top: number } | null>(null);

  const [blockState, setBlockState] = useState<{ isBlockedByMe: boolean; hasBlockedMe: boolean }>({
    isBlockedByMe: false,
    hasBlockedMe: false,
  });
  const [blockBusy, setBlockBusy] = useState(false);

  const [typingByConv, setTypingByConv] = useState<Record<string, boolean>>({});
  const [newChatQuery, setNewChatQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [reportPeerOpen, setReportPeerOpen] = useState(false);

  // Phase 3: Conversation Chemistry & Live Language Bridge
  const [userPrefs, setUserPrefs] = useState<UserSettingsPayload | null>(null);
  const [chemistryOpen, setChemistryOpen] = useState(false);
  const [langPickerOpen, setLangPickerOpen] = useState(false);
  const [translations, setTranslations] = useState<
    Record<
      string,
      {
        translatedText: string;
        detectedLanguage: string;
        targetLanguage: string;
        sameLanguage: boolean;
        showingTranslation: boolean;
      }
    >
  >({});
  const [translatingIds, setTranslatingIds] = useState<Record<string, boolean>>({});
  const autoAttemptedRef = useRef<Set<string>>(new Set());

  const preferredLanguage = userPrefs?.preferredLanguage || 'English';
  const chemistryEnabled = userPrefs?.conversationChemistryEnabled !== false;
  const autoTranslateEnabled = Boolean(userPrefs?.autoTranslateEnabled);

  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const shouldStickToBottomRef = useRef(true);
  const typingTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const vidInputRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const activeConv = conversations.find((c) => c.id === activeConvId) || null;
  const activeChatTheme: ChatThemeId = normalizeChatTheme(activeConv?.chatTheme);
  const isChatBlocked = blockState.isBlockedByMe || blockState.hasBlockedMe;
  const activePeerId = activeConv?.peer?.id || null;
  const activePeerPresence = getUserPresence(activePeerId);
  const activePeerOnline = activePeerPresence.state === 'online';
  const activePeerLastActive =
    activePeerPresence.state === 'offline'
      ? formatLastActive(activePeerPresence.lastSeen, seenNowTick)
      : null;

  useEffect(() => {
    if (!activePeerId) return;
    return watchPresence(activePeerId);
  }, [activePeerId, watchPresence]);

  const activeClearedMs = activeConv?.clearedAt ? Date.parse(activeConv.clearedAt) : 0;

  const visibleMessages = useMemo(() => {
    const base =
      !Number.isFinite(activeClearedMs) || activeClearedMs <= 0
        ? messages
        : messages.filter((m) => Date.parse(m.createdAt) > activeClearedMs);
    if (optimisticMsgs.length === 0) return base;
    const recentMine = base.filter((m) => m.sender?.id === user?.id && !m.mediaUrl).slice(-12);
    const pending = optimisticMsgs.filter((opt) => {
      if (opt.conversationId !== activeConvId) return false;
      if (base.some((m) => m.id === opt.id)) return false;
      const optMs = Date.parse(opt.createdAt);
      const optText = opt.text.trim();
      return !recentMine.some(
        (m) => m.text.trim() === optText && Date.parse(m.createdAt) >= optMs - 5000
      );
    });
    if (pending.length === 0) return base;
    return [...base, ...pending];
  }, [messages, activeClearedMs, optimisticMsgs, activeConvId, user?.id]);

  const { latestOutgoingId, latestReadOutgoingId } = useMemo(() => {
    let latestOut: string | null = null;
    let latestReadOut: string | null = null;
    if (!user?.id) return { latestOutgoingId: null, latestReadOutgoingId: null };
    const peerId = activeConv?.peer?.id;
    for (let i = visibleMessages.length - 1; i >= 0; i--) {
      const m = visibleMessages[i];
      if (m.sender?.id !== user.id) continue;
      if (!latestOut) latestOut = m.id;
      if (!latestReadOut && peerId && m.readBy.includes(peerId)) {
        latestReadOut = m.id;
      }
      if (latestOut && latestReadOut) break;
    }
    return { latestOutgoingId: latestOut, latestReadOutgoingId: latestReadOut };
  }, [visibleMessages, user?.id, activeConv?.peer?.id]);

  // Refresh relative "Seen X mins ago" labels every 30s
  useEffect(() => {
    const id = window.setInterval(() => setSeenNowTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  // Track visualViewport on mobile so software keyboard never hides the message composer
  useEffect(() => {
    if (!activeConvId || typeof window === 'undefined' || !window.visualViewport) {
      setMobileViewport(null);
      return;
    }
    const vv = window.visualViewport;
    const syncViewport = () => {
      if (window.innerWidth >= 768) {
        setMobileViewport(null);
        return;
      }
      setMobileViewport({
        height: Math.round(vv.height),
        top: Math.round(vv.offsetTop),
      });
    };
    syncViewport();
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
    window.addEventListener('resize', syncViewport);
    return () => {
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
      window.removeEventListener('resize', syncViewport);
    };
  }, [activeConvId]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const closeMenus = useCallback(() => {
    setMoreMenuOpen(false);
    setAttachMenuOpen(false);
    setPickerOpen(false);
    setThemePickerOpen(false);
    setPendingConfirm(null);
  }, []);

  const handleBackToList = useCallback(() => {
    closeMenus();
    setInfoPanelOpen(false);
    setRecordingVoicemail(false);
    setActiveConvId(null);
    if (searchParams.has('conversation') || searchParams.has('peer')) {
      const next = new URLSearchParams(searchParams);
      next.delete('conversation');
      next.delete('peer');
      setSearchParams(next, { replace: true });
    }
  }, [closeMenus, searchParams, setSearchParams]);

  // Load chat assist & translation preferences
  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    dataService
      .getUserSettings(user.id)
      .then((res) => {
        if (active) setUserPrefs(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.id]);

  const handleTranslateMessage = useCallback(
    async (msg: ChatMessage, targetLang = preferredLanguage) => {
      if (!msg.text?.trim()) return;
      const cacheKey = `${msg.id}:${targetLang}`;
      const existing = translations[cacheKey];
      if (existing) {
        setTranslations((prev) => ({
          ...prev,
          [cacheKey]: { ...existing, showingTranslation: !existing.showingTranslation },
        }));
        return;
      }
      if (translatingIds[cacheKey]) return;
      setTranslatingIds((prev) => ({ ...prev, [cacheKey]: true }));
      try {
        const res = await apiRequest<{
          translatedText: string;
          detectedLanguage: string;
          targetLanguage: string;
          sameLanguage: boolean;
        }>('/api/chat-assist/translate', {
          method: 'POST',
          body: JSON.stringify({
            text: msg.text,
            targetLanguage: targetLang,
          }),
        });
        setTranslations((prev) => ({
          ...prev,
          [cacheKey]: {
            ...res,
            showingTranslation: !res.sameLanguage,
          },
        }));
        if (res.sameLanguage) {
          showToast(`Already in ${targetLang}`, 'info');
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Unable to translate message right now.',
          'error'
        );
      } finally {
        setTranslatingIds((prev) => ({ ...prev, [cacheKey]: false }));
      }
    },
    [preferredLanguage, showToast, translatingIds, translations]
  );

  // Auto-translate latest incoming text messages when enabled in Settings
  useEffect(() => {
    if (!autoTranslateEnabled || !user?.id || visibleMessages.length === 0) return;
    const incomingToTranslate = visibleMessages
      .filter((m) => m.sender?.id !== user.id && Boolean(m.text?.trim()))
      .slice(-6);
    for (const msg of incomingToTranslate) {
      const cacheKey = `${msg.id}:${preferredLanguage}`;
      if (translations[cacheKey] || translatingIds[cacheKey] || autoAttemptedRef.current.has(cacheKey)) {
        continue;
      }
      autoAttemptedRef.current.add(cacheKey);
      void handleTranslateMessage(msg, preferredLanguage);
    }
  }, [autoTranslateEnabled, handleTranslateMessage, preferredLanguage, translatingIds, translations, user?.id, visibleMessages]);

  const handleSelectPreferredLanguage = async (lang: string) => {
    if (!user) return;
    const base: UserSettingsPayload = userPrefs || {
      emailNotifications: true,
      messageNotifications: true,
      followNotifications: true,
      newPostNotifications: true,
      callNotifications: true,
      privateProfile: Boolean(user.isPrivate),
      theme: 'system',
      conversationChemistryEnabled: true,
      autoTranslateEnabled: false,
    };
    const next = { ...base, preferredLanguage: lang };
    setUserPrefs(next);
    setLangPickerOpen(false);
    try {
      await dataService.updateUserSettings(user.id, next);
      showToast(`Translation language set to ${lang}`, 'success');
    } catch {
      showToast('Could not save language preference.', 'error');
    }
  };

  const handleDisableChemistry = async () => {
    if (!user) return;
    setChemistryOpen(false);
    const base: UserSettingsPayload = userPrefs || {
      emailNotifications: true,
      messageNotifications: true,
      followNotifications: true,
      newPostNotifications: true,
      callNotifications: true,
      privateProfile: Boolean(user.isPrivate),
      theme: 'system',
      preferredLanguage: 'English',
      autoTranslateEnabled: false,
    };
    const next = { ...base, conversationChemistryEnabled: false };
    setUserPrefs(next);
    try {
      await dataService.updateUserSettings(user.id, next);
      showToast('Conversation Chemistry disabled. Re-enable anytime in Settings.', 'info');
    } catch {
      showToast('Hidden for now.', 'info');
    }
  };

  const selectConversation = useCallback(
    (convId: string) => {
      closeMenus();
      setInfoPanelOpen(false);
      setRecordingVoicemail(false);
      setChemistryOpen(false);
      setHighlightedMsgId(null);
      shouldStickToBottomRef.current = true;
      setActiveConvId(convId);
      setSearchParams({ conversation: convId }, { replace: true });
    },
    [closeMenus, setSearchParams]
  );

  // Close composer Attachment menu on outside click / Escape
  useEffect(() => {
    if (!attachMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (attachMenuRef.current && !attachMenuRef.current.contains(target)) {
        setAttachMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAttachMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [attachMenuOpen]);

  const loadConversations = useCallback(async () => {
    if (!user) {
      setConversations([]);
      return;
    }
    setLoadingConvs(true);
    try {
      const list = await dataService.getConversations(user.id);
      setConversations(list);
    } catch {
      setConversations([]);
    } finally {
      setLoadingConvs(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setConversations([]);
      return;
    }
    if (ACTIVE_DATA_PROVIDER === 'firebase' && dataService.subscribeToConversations) {
      setLoadingConvs(true);
      const unsub = dataService.subscribeToConversations(user.id, (list) => {
        setConversations(list);
        setLoadingConvs(false);
      });
      return unsub;
    }
    loadConversations();
  }, [user, loadConversations]);

  useEffect(() => {
    const peerId = searchParams.get('peer');
    if (!peerId || !user) return;
    let active = true;
    dataService
      .getOrCreateConversation(user.id, peerId)
      .then((conv) => {
        if (!active) return;
        setConversations((prev) => (prev.some((c) => c.id === conv.id) ? prev : [conv, ...prev]));
        shouldStickToBottomRef.current = true;
        setActiveConvId(conv.id);
        setSearchParams({ conversation: conv.id }, { replace: true });
      })
      .catch((err) => {
        if (active) showToast(err instanceof Error ? err.message : 'Unable to start chat.', 'error');
      });
    return () => {
      active = false;
    };
  }, [searchParams, setSearchParams, user, showToast]);

  useEffect(() => {
    if (!activeConvId || !user) {
      setMessages([]);
      return;
    }

    if (ACTIVE_DATA_PROVIDER === 'firebase' && dataService.subscribeToMessages) {
      setLoadingMsgs(true);
      shouldStickToBottomRef.current = true;
      dataService
        .markConversationRead(activeConvId, user.id)
        .then(() => refreshCounts())
        .catch(() => {});
      const unsub = dataService.subscribeToMessages(activeConvId, (items) => {
        setMessages(items);
        setLoadingMsgs(false);
        setConversations((prev) =>
          prev.map((c) => (c.id === activeConvId ? { ...c, unreadCount: 0 } : c))
        );
      });
      return unsub;
    }

    let active = true;
    setLoadingMsgs(true);
    shouldStickToBottomRef.current = true;
    dataService
      .getMessages(activeConvId, user.id)
      .then((list) => {
        if (!active) return;
        setMessages(list);
        setConversations((prev) =>
          prev.map((c) => (c.id === activeConvId ? { ...c, unreadCount: 0 } : c))
        );
        refreshCounts();
      })
      .catch((err) => {
        if (active) showToast(err instanceof Error ? err.message : 'Unable to load messages.', 'error');
      })
      .finally(() => {
        if (active) setLoadingMsgs(false);
      });

    socket?.emit('conversation:join', activeConvId);
    socket?.emit('message:read', activeConvId);

    return () => {
      active = false;
      socket?.emit('conversation:leave', activeConvId);
    };
  }, [activeConvId, user, socket, refreshCounts, showToast]);

  // Real-time per-conversation member state sync (chat theme, mute status, clear timestamp)
  useEffect(() => {
    if (!activeConvId || !user?.id) return;
    if (dataService.subscribeToConversationMemberState) {
      return dataService.subscribeToConversationMemberState(activeConvId, user.id, (state) => {
        setConversations((prev) =>
          prev.map((c) => {
            if (c.id !== activeConvId) return c;
            const nextClearedAt = state.clearedAt ?? c.clearedAt ?? null;
            const hidePreview =
              nextClearedAt &&
              c.lastMessageAt &&
              Date.parse(c.lastMessageAt) <= Date.parse(nextClearedAt);
            return {
              ...c,
              chatTheme: state.chatTheme,
              isMuted: state.isMuted,
              clearedAt: nextClearedAt,
              lastMessage: hidePreview ? null : c.lastMessage,
            };
          })
        );
      });
    }
    if (dataService.subscribeToConversationTheme) {
      return dataService.subscribeToConversationTheme(activeConvId, user.id, (nextTheme) => {
        setConversations((prev) =>
          prev.map((c) => (c.id === activeConvId ? { ...c, chatTheme: nextTheme } : c))
        );
      });
    }
  }, [activeConvId, user?.id]);

  // Real-time peer read receipt timestamp for dynamic "Seen" labels
  useEffect(() => {
    const peerId = activeConv?.peer?.id;
    if (!activeConvId || !peerId || !dataService.subscribeToPeerReadReceipt) return;
    return dataService.subscribeToPeerReadReceipt(activeConvId, peerId, (lastReadAt) => {
      setConversations((prev) =>
        prev.map((c) => (c.id === activeConvId ? { ...c, peerLastReadAt: lastReadAt } : c))
      );
    });
  }, [activeConvId, activeConv?.peer?.id]);

  // Real-time bidirectional block listener for active conversation
  useEffect(() => {
    const peerId = activeConv?.peer?.id;
    setRecordingVoicemail(false);
    setMoreMenuOpen(false);
    setAttachMenuOpen(false);
    setPickerOpen(false);
    if (!user?.id || !peerId) {
      setBlockState({ isBlockedByMe: false, hasBlockedMe: false });
      return;
    }
    if (dataService.subscribeToBlockState) {
      return dataService.subscribeToBlockState(user.id, peerId, (next) => {
        setBlockState(next);
        if (next.isBlockedByMe || next.hasBlockedMe) {
          setRecordingVoicemail(false);
          setPickerOpen(false);
          setAttachMenuOpen(false);
        }
      });
    }
    let active = true;
    dataService
      .isBlockedBetween?.(user.id, peerId)
      .then((res) => {
        if (active) setBlockState(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.id, activeConv?.peer?.id]);

  useEffect(() => {
    if (!socket) return;

    const handleNewMessage = (incoming: ChatMessage) => {
      if (incoming.conversationId === activeConvId) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === incoming.id)) return prev;
          return [...prev, incoming];
        });
        if (incoming.sender?.id !== user?.id) {
          socket.emit('message:read', activeConvId);
        }
      }
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === incoming.conversationId);
        if (!exists) {
          loadConversations();
          return prev;
        }
        return prev
          .map((c) =>
            c.id === incoming.conversationId
              ? {
                  ...c,
                  lastMessage: incoming,
                  lastMessageAt: incoming.createdAt,
                  unreadCount:
                    c.id === activeConvId || incoming.sender?.id === user?.id ? 0 : c.unreadCount + 1,
                }
              : c
          )
          .sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt));
      });
    };

    const handleConvUpdated = () => {
      loadConversations();
    };

    const handleTyping = (payload: { conversationId: string; userId: string; isTyping: boolean }) => {
      if (payload.userId === user?.id) return;
      setTypingByConv((prev) => ({ ...prev, [payload.conversationId]: payload.isTyping }));
    };

    const handleReadReceipt = (payload: { conversationId: string; readerId: string }) => {
      if (payload.conversationId !== activeConvId) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.readBy.includes(payload.readerId) ? m : { ...m, readBy: [...m.readBy, payload.readerId] }
        )
      );
    };

    socket.on('message:new', handleNewMessage);
    socket.on('conversation:updated', handleConvUpdated);
    socket.on('typing:update', handleTyping);
    socket.on('message:read-receipt', handleReadReceipt);

    return () => {
      socket.off('message:new', handleNewMessage);
      socket.off('conversation:updated', handleConvUpdated);
      socket.off('typing:update', handleTyping);
      socket.off('message:read-receipt', handleReadReceipt);
    };
  }, [socket, activeConvId, user?.id, loadConversations]);

  const handleScrollMessages = () => {
    const el = scrollAreaRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldStickToBottomRef.current = distFromBottom < 120;
  };

  useEffect(() => {
    if (!shouldStickToBottomRef.current) return;
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [visibleMessages.length, typingByConv[activeConvId || '']]);

  useEffect(() => {
    if (!newChatQuery.trim()) {
      setSearchResults([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      dataService
        .searchUsers(newChatQuery.trim(), user?.id)
        .then((list) => {
          if (active) setSearchResults(list.filter((u) => u.id !== user?.id));
        })
        .catch(() => {
          if (active) setSearchResults([]);
        });
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [newChatQuery, user?.id]);

  const startConversationWith = async (peer: UserProfile) => {
    if (!user) return;
    try {
      const conv = await dataService.getOrCreateConversation(user.id, peer.id);
      setConversations((prev) => (prev.some((c) => c.id === conv.id) ? prev : [conv, ...prev]));
      selectConversation(conv.id);
      setNewChatQuery('');
      setSearchResults([]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to start conversation.', 'error');
    }
  };

  useEffect(() => {
    mediaPreviewRef.current = mediaPreview;
  }, [mediaPreview]);

  useEffect(() => {
    return () => {
      if (mediaAbortRef.current) {
        mediaAbortRef.current.abort();
        mediaAbortRef.current = null;
      }
      if (mediaPreviewRef.current) {
        URL.revokeObjectURL(mediaPreviewRef.current);
      }
    };
  }, []);

  const handleFilePicked = (e: ChangeEvent<HTMLInputElement>, kind: 'image' | 'video') => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    setMediaFile(file);
    setMediaKind(kind);
    setMediaPreview(URL.createObjectURL(file));
    setAttachMenuOpen(false);
    e.target.value = '';
  };

  const clearAttachment = () => {
    if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    setMediaFile(null);
    setMediaPreview('');
    setMediaKind(null);
  };

  const handleCancelMediaUpload = () => {
    if (mediaAbortRef.current) {
      mediaAbortRef.current.abort();
      mediaAbortRef.current = null;
    }
    setActiveMediaUpload((prev) =>
      prev
        ? {
            ...prev,
            uploading: false,
            progress: 0,
            error: 'Upload canceled. Tap Retry to send again or remove it.',
          }
        : null
    );
  };

  const handleDismissMediaUpload = () => {
    if (mediaAbortRef.current) {
      mediaAbortRef.current.abort();
      mediaAbortRef.current = null;
    }
    activeUploadIdRef.current = null;
    setActiveMediaUpload((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  };

  const handleTextChange = (val: string) => {
    setText(val);
    if (!socket || !activeConvId) return;
    socket.emit('typing:start', activeConvId);
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      socket.emit('typing:stop', activeConvId);
    }, 1400);
  };

  const handleInsertEmoji = (emoji: string) => {
    setText((prev) => `${prev}${emoji}`.slice(0, 2000));
    inputRef.current?.focus();
  };

  const handleSelectPickerMedia = async (url: string, kind: 'gif' | 'sticker') => {
    if (!user || !activeConv || isChatBlocked || sendingText) return;
    if (!isSafeMediaUrl(url)) {
      showToast('Invalid media URL.', 'error');
      return;
    }
    setPickerOpen(false);
    setSendingText(true);
    shouldStickToBottomRef.current = true;
    try {
      const msg = await dataService.sendMessage(user, activeConv, '', null, {
        mediaType: 'image',
        mediaUrl: url,
        mediaSummary: kind === 'sticker' ? 'Sent a sticker' : 'Sent a GIF',
      });
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    } catch (err) {
      showToast(err instanceof Error ? err.message : `Unable to send ${kind}.`, 'error');
    } finally {
      setSendingText(false);
    }
  };

  // Independent background media uploader — never blocks typing or sending text messages.
  const runMediaUpload = async (task: PendingMediaUpload, targetConv: ConversationItem) => {
    if (!user) return;
    const uploadId = task.id;
    if (mediaAbortRef.current) {
      mediaAbortRef.current.abort();
    }
    const controller = new AbortController();
    mediaAbortRef.current = controller;
    activeUploadIdRef.current = uploadId;

    setActiveMediaUpload({ ...task, uploading: true, progress: 0, error: null });
    shouldStickToBottomRef.current = true;

    try {
      const msg = await dataService.sendMessage(user, targetConv, task.caption, task.file, {
        onProgress: (pct) => {
          if (activeUploadIdRef.current === uploadId) {
            setActiveMediaUpload((prev) => (prev && prev.id === uploadId ? { ...prev, progress: pct } : prev));
          }
        },
        signal: controller.signal,
      });
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      if (activeUploadIdRef.current === uploadId) {
        activeUploadIdRef.current = null;
        if (task.previewUrl) URL.revokeObjectURL(task.previewUrl);
        setActiveMediaUpload(null);
      }
    } catch (err) {
      const canceled =
        controller.signal.aborted ||
        (err instanceof Error &&
          (err.message.toLowerCase().includes('cancel') || (err as { canceled?: boolean }).canceled));
      const errMsg = canceled
        ? 'Upload canceled. Tap Retry to send again or remove it.'
        : err instanceof Error
          ? err.message
          : 'Unable to upload attachment.';
      if (activeUploadIdRef.current === uploadId) {
        setActiveMediaUpload((prev) =>
          prev && prev.id === uploadId ? { ...prev, uploading: false, progress: 0, error: errMsg } : prev
        );
      }
    } finally {
      if (mediaAbortRef.current === controller) {
        mediaAbortRef.current = null;
      }
      if (activeUploadIdRef.current === uploadId) {
        setActiveMediaUpload((prev) =>
          prev && prev.id === uploadId && prev.uploading ? { ...prev, uploading: false } : prev
        );
      }
    }
  };

  const handleRetryMediaUpload = () => {
    if (!activeMediaUpload || activeMediaUpload.uploading || !activeConv) return;
    void runMediaUpload(activeMediaUpload, activeConv);
  };

  const submitCurrentMessage = async () => {
    if (!user || !activeConv || isChatBlocked) return;
    const trimmedText = text.trim();
    const pickedFile = mediaFile;
    const pickedKind = mediaKind;
    const pickedPreview = mediaPreview;

    if (!trimmedText && !pickedFile) return;

    setPickerOpen(false);
    setAttachMenuOpen(false);
    shouldStickToBottomRef.current = true;
    socket?.emit('typing:stop', activeConv.id);

    // Media path: detach immediately into background upload so text composer stays 100% free & responsive.
    if (pickedFile && pickedKind) {
      if (activeMediaUpload?.uploading) {
        showToast('Please wait for the current attachment upload to finish before starting another.', 'info');
        return;
      }
      if (activeMediaUpload?.previewUrl) {
        URL.revokeObjectURL(activeMediaUpload.previewUrl);
      }
      const task: PendingMediaUpload = {
        id: `up_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        file: pickedFile,
        kind: pickedKind,
        previewUrl: pickedPreview,
        caption: trimmedText,
        progress: 0,
        uploading: true,
        error: null,
      };
      // Reset composer inputs immediately (do NOT revoke previewUrl; runMediaUpload owns it now).
      setMediaFile(null);
      setMediaPreview('');
      setMediaKind(null);
      setText('');
      void runMediaUpload(task, activeConv);
      return;
    }

    // Text-only path: independent sendingText state + instant optimistic message bubble.
    if (sendingText) return;
    const targetConv = activeConv;
    const tempId = `opt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const optimisticMsg: ChatMessage = {
      id: tempId,
      conversationId: targetConv.id,
      sender: user,
      text: trimmedText,
      mediaType: 'none',
      mediaUrl: '',
      sharedPost: null,
      readBy: [user.id],
      createdAt: new Date().toISOString(),
    };

    setText('');
    setOptimisticMsgs((prev) => [...prev, optimisticMsg]);
    setSendingText(true);

    try {
      if (ACTIVE_DATA_PROVIDER === 'mongodb' && socket?.connected) {
        await new Promise<void>((resolve, reject) => {
          socket.emit(
            'message:send',
            { conversationId: targetConv.id, text: trimmedText, clientTempId: tempId },
            (ack: { ok: boolean; error?: string }) => {
              if (ack?.ok) resolve();
              else reject(new Error(ack?.error || 'Unable to send message.'));
            }
          );
        });
      } else {
        const msg = await dataService.sendMessage(user, targetConv, trimmedText, null);
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      }
      setOptimisticMsgs((prev) => prev.filter((m) => m.id !== tempId));
    } catch (err) {
      setOptimisticMsgs((prev) => prev.filter((m) => m.id !== tempId));
      setText((curr) => (curr ? curr : trimmedText));
      showToast(err instanceof Error ? err.message : 'Unable to send message.', 'error');
    } finally {
      setSendingText(false);
    }
  };

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    await submitCurrentMessage();
  };

  const handleSendVoicemail = async (file: File, durationSec: number, onProgress: (pct: number) => void) => {
    if (!user || !activeConv || isChatBlocked) {
      throw new Error('Messaging is unavailable for this conversation.');
    }
    shouldStickToBottomRef.current = true;
    const msg = await dataService.sendMessage(user, activeConv, '', file, {
      mediaType: 'audio',
      durationSec,
      onProgress,
    });
    setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
  };

  const handleToggleMute = async () => {
    if (!user || !activeConvId || muteBusy) return;
    const prevMuted = Boolean(activeConv?.isMuted);
    const nextMuted = !prevMuted;
    setMoreMenuOpen(false);
    setConversations((prev) =>
      prev.map((c) => (c.id === activeConvId ? { ...c, isMuted: nextMuted } : c))
    );
    setMuteBusy(true);
    try {
      if (dataService.updateConversationMuted) {
        await dataService.updateConversationMuted(activeConvId, user.id, nextMuted);
      }
      showToast(
        nextMuted ? 'Notifications muted for this chat' : 'Notifications unmuted',
        'success'
      );
    } catch (err) {
      setConversations((prev) =>
        prev.map((c) => (c.id === activeConvId ? { ...c, isMuted: prevMuted } : c))
      );
      showToast(err instanceof Error ? err.message : 'Unable to update mute setting.', 'error');
    } finally {
      setMuteBusy(false);
    }
  };

  const handleClearChat = async () => {
    if (!user || !activeConvId || clearBusy) return;
    setClearBusy(true);
    try {
      let clearedIso = new Date().toISOString();
      if (dataService.clearConversationForUser) {
        clearedIso = await dataService.clearConversationForUser(activeConvId, user.id);
      }
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConvId ? { ...c, clearedAt: clearedIso, lastMessage: null } : c
        )
      );
      setPendingConfirm(null);
      setHighlightedMsgId(null);
      showToast('Chat cleared for your view', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to clear chat.', 'error');
    } finally {
      setClearBusy(false);
    }
  };

  const handleJumpToMessage = useCallback((messageId: string) => {
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      setInfoPanelOpen(false);
    }
    shouldStickToBottomRef.current = false;
    window.setTimeout(() => {
      const targetEl = msgRefs.current[messageId];
      if (!targetEl) return;
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedMsgId(messageId);
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedMsgId((curr) => (curr === messageId ? null : curr));
      }, 2200);
    }, 60);
  }, []);

  const handleToggleBlock = async () => {
    if (!user || !activeConv?.peer || blockBusy) return;
    setMoreMenuOpen(false);
    setBlockBusy(true);
    try {
      if (blockState.isBlockedByMe) {
        await dataService.unblockUser?.(user.id, activeConv.peer.id);
        setBlockState((prev) => ({ ...prev, isBlockedByMe: false }));
        showToast(`Unblocked @${activeConv.peer.username}`, 'success');
      } else {
        await dataService.blockUser?.(user.id, activeConv.peer.id);
        setBlockState((prev) => ({ ...prev, isBlockedByMe: true }));
        setRecordingVoicemail(false);
        showToast(`Blocked @${activeConv.peer.username}`, 'info');
      }
      setPendingConfirm(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update block status.', 'error');
    } finally {
      setBlockBusy(false);
    }
  };

  const handleSelectChatTheme = async (nextTheme: ChatThemeId) => {
    if (!user || !activeConvId || savingTheme) return;
    const prevTheme = normalizeChatTheme(activeConv?.chatTheme);
    if (nextTheme === prevTheme) {
      setThemePickerOpen(false);
      return;
    }

    // Optimistic per-conversation update
    setConversations((prev) =>
      prev.map((c) => (c.id === activeConvId ? { ...c, chatTheme: nextTheme } : c))
    );
    setSavingTheme(true);
    try {
      if (dataService.updateConversationTheme) {
        await dataService.updateConversationTheme(activeConvId, user.id, nextTheme);
      }
      setThemePickerOpen(false);
      showToast(`Chat theme set to ${getChatThemeMeta(nextTheme).label}`, 'success');
    } catch (err) {
      // Revert if persistence fails
      setConversations((prev) =>
        prev.map((c) => (c.id === activeConvId ? { ...c, chatTheme: prevTheme } : c))
      );
      showToast(err instanceof Error ? err.message : 'Unable to save chat theme.', 'error');
    } finally {
      setSavingTheme(false);
    }
  };

  const moreMenuItems: ChatMenuItem[] = activeConv?.peer
    ? [
        {
          id: 'info',
          label: 'Chat info',
          icon: <Info className="h-4 w-4" />,
          selected: infoPanelOpen,
          onSelect: () => {
            setMoreMenuOpen(false);
            setInfoPanelOpen((v) => !v);
          },
        },
        {
          id: 'theme',
          label: 'Chat theme',
          icon: <Palette className="h-4 w-4" />,
          selected: themePickerOpen,
          trailing: (
            <span
              className="block h-3.5 w-3.5 rounded-full border border-white/30"
              style={{ background: getChatThemeMeta(activeChatTheme).swatchOutgoing }}
            />
          ),
          onSelect: () => {
            setMoreMenuOpen(false);
            setThemePickerOpen(true);
          },
        },
        {
          id: 'chemistry',
          label: chemistryOpen ? 'Hide prompt ideas' : 'Conversation prompts',
          icon: <Sparkles className="h-4 w-4" />,
          selected: chemistryOpen,
          disabled: !chemistryEnabled || isChatBlocked,
          onSelect: () => {
            setMoreMenuOpen(false);
            setChemistryOpen((v) => !v);
          },
        },
        {
          id: 'language',
          label: 'Translate language',
          icon: <Languages className="h-4 w-4" />,
          trailing: (
            <span className="text-[10.5px] font-medium text-[var(--text-muted)]">
              {preferredLanguage}
            </span>
          ),
          onSelect: () => {
            setMoreMenuOpen(false);
            setLangPickerOpen(true);
          },
        },
        {
          id: 'mute',
          label: activeConv.isMuted ? 'Unmute notifications' : 'Mute notifications',
          icon: activeConv.isMuted ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />,
          selected: Boolean(activeConv.isMuted),
          disabled: muteBusy,
          onSelect: handleToggleMute,
        },
        {
          id: 'voicemail',
          label: 'Record voicemail',
          icon: <Mic className="h-4 w-4" />,
          selected: recordingVoicemail,
          disabled: isChatBlocked,
          onSelect: () => {
            setMoreMenuOpen(false);
            setRecordingVoicemail((v) => !v);
          },
        },
        {
          id: 'profile',
          label: 'View profile',
          icon: <UserIcon className="h-4 w-4" />,
          onSelect: () => {
            setMoreMenuOpen(false);
            navigate(`/profile/${activeConv.peer!.username}`);
          },
        },
        {
          id: 'clear',
          label: 'Clear chat',
          icon: <Trash2 className="h-4 w-4" />,
          danger: true,
          disabled: clearBusy,
          onSelect: () => {
            setMoreMenuOpen(false);
            setPendingConfirm('clear');
          },
        },
        {
          id: 'block',
          label: blockState.isBlockedByMe ? 'Unblock user' : 'Block user',
          icon: blockBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />,
          danger: true,
          disabled: blockBusy,
          onSelect: () => {
            setMoreMenuOpen(false);
            setPendingConfirm('block');
          },
        },
        {
          id: 'report',
          label: 'Report user',
          icon: <Flag className="h-4 w-4" />,
          danger: true,
          onSelect: () => {
            setMoreMenuOpen(false);
            setReportPeerOpen(true);
          },
        },
      ]
    : [];

  return (
    <AppLayout
      fullViewport
      hideRightSidebar
      hideMobileDock={Boolean(activeConvId)}
      hideMobileHeader={Boolean(activeConvId)}
    >
      <div className="flex h-full min-h-0 w-full min-w-0 flex-1 overflow-hidden bg-[var(--canvas)] dark:bg-[#000000]">
        {/* Conversation List — full-height left column */}
        <aside
          aria-label="Conversations"
          className={`min-h-0 min-w-0 flex-col border-[var(--divider)] bg-[var(--canvas)] md:w-[310px] md:shrink-0 md:border-r lg:w-[340px] xl:w-[368px] dark:bg-[#000000] ${
            activeConvId ? 'hidden md:flex' : 'flex w-full'
          }`}
        >
          <div className="shrink-0 space-y-2.5 border-b border-[var(--divider)] px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <h1 className="font-display text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
                Messages
              </h1>
            </div>
            <SetupNotice />
            <div className="liquid-input flex h-10 items-center gap-2 rounded-full px-3.5">
              <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <input
                type="text"
                value={newChatQuery}
                onChange={(e) => setNewChatQuery(e.target.value)}
                placeholder="Search people to message..."
                className="w-full min-w-0 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
            </div>
            {searchResults.length > 0 && (
              <div className="liquid-inset space-y-1 rounded-2xl p-1.5">
                {searchResults.map((person) => (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => startConversationWith(person)}
                    className="flex w-full items-center gap-2.5 rounded-xl p-2 text-left transition-colors hover:bg-[var(--hover-bg)]"
                  >
                    <Avatar src={person.avatarUrl} name={person.displayName} size="xs" />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {person.displayName}
                      </p>
                      <p className="truncate text-[11px] text-[var(--text-muted)]">@{person.username}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] md:pb-3">
            {loadingConvs ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
              </div>
            ) : conversations.length === 0 ? (
              <div className="px-5 py-12 text-center">
                <MessageCircle className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
                <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {health?.database !== 'connected' && health?.database !== 'firebase-active'
                    ? 'Database is currently unavailable. Try again in a moment.'
                    : 'Search for someone above or visit a profile to start a conversation.'}
                </p>
              </div>
            ) : (
              conversations.map((conv) => {
                const peer = conv.peer;
                const peerOnline = peer ? getUserPresence(peer.id).state === 'online' : false;
                const selected = conv.id === activeConvId;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => selectConversation(conv.id)}
                    className={`flex w-full items-center gap-3 border-b border-[var(--divider)] px-4 py-3 text-left transition-colors ${
                      selected
                        ? 'bg-[var(--active-bg)] dark:bg-white/[0.11]'
                        : 'hover:bg-[var(--hover-bg)] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <Avatar
                      src={peer?.avatarUrl}
                      name={peer?.displayName || 'Member'}
                      size="md"
                      isOnline={peerOnline}
                      showPresence
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                            {peer?.displayName || 'Member'}
                          </span>
                          {conv.isMuted && (
                            <BellOff
                              className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                              aria-label="Muted"
                            />
                          )}
                        </span>
                        {conv.unreadCount > 0 && (
                          <span
                            className={`flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full px-1.5 text-[10px] font-bold tabular-nums ${
                              conv.isMuted
                                ? 'bg-[var(--surface-subtle)] text-[var(--text-secondary)]'
                                : 'bg-[var(--accent)] text-[var(--text-on-accent)]'
                            }`}
                          >
                            {conv.unreadCount}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                        {typingByConv[conv.id]
                          ? 'Typing...'
                          : conv.lastMessage?.text ||
                            (conv.lastMessage?.mediaType === 'audio'
                              ? 'Sent a voice message'
                              : conv.lastMessage?.mediaType === 'video'
                                ? 'Sent a video'
                                : conv.lastMessage?.mediaType === 'image'
                                  ? 'Sent a photo'
                                  : 'No messages yet')}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Active Chat Pane — edge-to-edge full-screen on mobile (keyboard-safe), flush flex-1 on desktop */}
        <section
          data-chat-theme={activeConv ? activeChatTheme : 'default'}
          style={
            activeConvId && mobileViewport
              ? { height: `${mobileViewport.height}px`, top: `${mobileViewport.top}px` }
              : undefined
          }
          className={`chat-theme-pane min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--canvas)] dark:bg-[#000000] ${
            activeConvId
              ? 'fixed inset-x-0 top-0 z-40 flex h-[100dvh] md:static md:inset-auto md:z-auto md:h-full'
              : 'hidden md:flex md:h-full'
          }`}
        >
          {!activeConv ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-3xl border border-[var(--glass-border)] bg-[var(--surface-subtle)] text-[var(--text-primary)]">
                <MessageCircle className="h-6 w-6" />
              </div>
              <h2 className="mt-4 font-display text-lg font-semibold text-[var(--text-primary)]">
                Your messages
              </h2>
              <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-[var(--text-secondary)]">
                Select a conversation or search for someone to send private messages, photos, voice notes, and calls.
              </p>
            </div>
          ) : (
            <>
              {/* Pinned Liquid Glass Header: Back + Clickable Peer Info Trigger + Voice/Video Call + Portal More Menu */}
              <div className="chat-theme-header liquid-nav flex shrink-0 items-center justify-between gap-2 border-b border-[var(--divider)] px-2 pb-2.5 pt-[calc(0.625rem+env(safe-area-inset-top,0px))] sm:px-4 md:py-3">
                <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-2">
                  <button
                    type="button"
                    onClick={handleBackToList}
                    aria-label="Back to conversations"
                    title="Back"
                    className="chat-theme-header-btn flex h-10 w-10 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full text-[var(--text-primary)] transition-transform hover:bg-[var(--hover-bg)] active:scale-95 md:min-h-[36px] md:min-w-[36px]"
                  >
                    <ArrowLeft className="h-5 w-5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setAttachMenuOpen(false);
                      setPickerOpen(false);
                      setInfoPanelOpen(true);
                    }}
                    aria-label={`Open chat info for ${activeConv.peer?.displayName || 'Member'}`}
                    title="Chat info"
                    className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-2xl px-1.5 py-1 text-left transition-colors hover:bg-[var(--hover-bg)] active:scale-[0.99]"
                  >
                    <Avatar
                      src={activeConv.peer?.avatarUrl}
                      name={activeConv.peer?.displayName || 'Member'}
                      size="sm"
                      isOnline={activePeerOnline}
                      showPresence
                    />
                    <div className="min-w-0">
                      <p className="chat-theme-header-title flex items-center gap-1.5 truncate text-sm font-semibold leading-tight text-[var(--text-primary)]">
                        <span className="truncate">{activeConv.peer?.displayName || 'Member'}</span>
                        {activeConv.isMuted && (
                          <BellOff
                            className="h-3.5 w-3.5 shrink-0 opacity-65"
                            aria-label="Notifications muted"
                          />
                        )}
                      </p>
                      <p className="chat-theme-header-sub mt-0.5 flex items-center gap-1.5 truncate text-[11px] leading-tight text-[var(--text-muted)]">
                        {typingByConv[activeConv.id] ? (
                          <span>Typing...</span>
                        ) : activePeerOnline ? (
                          <>
                            <span
                              aria-hidden="true"
                              className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--success)]"
                            />
                            <span className="font-medium text-[var(--success)]">Online</span>
                          </>
                        ) : activePeerLastActive ? (
                          <span>{activePeerLastActive}</span>
                        ) : (
                          <span>@{activeConv.peer?.username || 'member'}</span>
                        )}
                      </p>
                    </div>
                  </button>
                </div>

                {activeConv.peer && user && (
                  <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
                    {chemistryEnabled && !isChatBlocked && (
                      <button
                        type="button"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          setAttachMenuOpen(false);
                          setPickerOpen(false);
                          setChemistryOpen((v) => !v);
                        }}
                        aria-label="Conversation Chemistry prompts"
                        aria-pressed={chemistryOpen}
                        title="Conversation prompts"
                        className={`chat-theme-header-btn flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                          chemistryOpen
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Sparkles className="h-[17px] w-[17px]" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isChatBlocked || callPhase !== 'idle'}
                      aria-label="Start voice call"
                      title={isChatBlocked ? 'Unavailable' : 'Voice call'}
                      onClick={() => startCall(activeConv.peer!, activeConv.id, 'voice')}
                      className="chat-theme-header-btn flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-40"
                    >
                      <Phone className="h-[18px] w-[18px]" />
                    </button>
                    <button
                      type="button"
                      disabled={isChatBlocked || callPhase !== 'idle'}
                      aria-label="Start video call"
                      title={isChatBlocked ? 'Unavailable' : 'Video call'}
                      onClick={() => startCall(activeConv.peer!, activeConv.id, 'video')}
                      className="chat-theme-header-btn flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-40"
                    >
                      <Video className="h-[19px] w-[19px]" />
                    </button>

                    <button
                      ref={moreBtnRef}
                      type="button"
                      onClick={() => {
                        setAttachMenuOpen(false);
                        setPickerOpen(false);
                        setMoreMenuOpen((v) => !v);
                      }}
                      aria-label="More chat options"
                      aria-expanded={moreMenuOpen}
                      aria-haspopup="menu"
                      className={`chat-theme-header-btn flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                        moreMenuOpen
                          ? 'bg-[var(--active-bg)] text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <MoreVertical className="h-[18px] w-[18px]" />
                    </button>
                  </div>
                )}
              </div>

              {/* Messages Scroll Area */}
              <div
                ref={scrollAreaRef}
                onScroll={handleScrollMessages}
                className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain px-3 py-4 sm:px-6"
              >
                {loadingMsgs ? (
                  <div className="flex justify-center py-10">
                    <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
                  </div>
                ) : visibleMessages.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-14 text-center">
                    <Avatar
                      src={activeConv.peer?.avatarUrl}
                      name={activeConv.peer?.displayName || 'Member'}
                      size="lg"
                    />
                    <p className="chat-theme-empty-title mt-3 text-sm font-semibold text-[var(--text-primary)]">
                      {activeConv.peer?.displayName || 'Member'}
                    </p>
                    <p className="chat-theme-empty-sub mt-0.5 text-xs text-[var(--text-muted)]">
                      @{activeConv.peer?.username || 'member'}
                    </p>
                    <p className="chat-theme-empty-sub mt-3 text-xs text-[var(--text-muted)]">
                      Send a message to start the conversation.
                    </p>
                  </div>
                ) : (
                  visibleMessages.map((msg) => {
                    const mine = Boolean(user && msg.sender?.id === user.id);
                    const isReadReceiptTarget = mine && msg.id === latestReadOutgoingId;
                    const isSentReceiptTarget =
                      mine && msg.id === latestOutgoingId && latestOutgoingId !== latestReadOutgoingId;
                    const isHighlighted = highlightedMsgId === msg.id;

                    return (
                      <div
                        key={msg.id}
                        ref={(el) => {
                          msgRefs.current[msg.id] = el;
                        }}
                        className={`animate-message-in flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[82%] min-w-0 rounded-[22px] px-3.5 py-2.5 text-sm sm:max-w-[68%] ${
                            mine ? 'msg-bubble-out rounded-br-md' : 'msg-bubble-in rounded-bl-md'
                          } ${isHighlighted ? 'chat-msg-highlight' : ''}`}
                        >
                          {msg.sharedPost && (
                            <Link
                              to={`/post/${msg.sharedPost.shareSlug}`}
                              className={`mb-2 block rounded-xl p-2.5 transition-colors ${
                                mine
                                  ? 'border border-white/20 bg-black/20 hover:bg-black/30'
                                  : 'border border-[var(--divider)] bg-[var(--surface-subtle)] hover:bg-[var(--hover-bg)]'
                              }`}
                            >
                              <p className="text-[11px] font-semibold opacity-95">
                                Shared post by @{msg.sharedPost.author?.username || 'member'}
                              </p>
                              {msg.sharedPost.caption && (
                                <p className="mt-1 line-clamp-2 text-xs opacity-80">
                                  {msg.sharedPost.caption}
                                </p>
                              )}
                            </Link>
                          )}
                          {msg.mediaUrl && isSafeMediaUrl(msg.mediaUrl) && (
                            msg.mediaType === 'audio' ? (
                              <div className="mb-1">
                                <AudioMessagePlayer
                                  src={msg.mediaUrl}
                                  durationSec={msg.mediaDurationSec}
                                  mine={mine}
                                />
                              </div>
                            ) : (
                              <div className="mb-1.5 overflow-hidden rounded-2xl bg-black/15">
                                {msg.mediaType === 'video' ? (
                                  <video
                                    src={optimizeCloudinaryVideoUrl(msg.mediaUrl)}
                                    poster={msg.mediaThumbnailUrl || getCloudinaryVideoPosterUrl(msg.mediaUrl, 640) || undefined}
                                    controls
                                    preload="none"
                                    playsInline
                                    className="max-h-60 w-full rounded-2xl"
                                  />
                                ) : (
                                  <img
                                    src={optimizeCloudinaryImageUrl(msg.mediaUrl, { width: 640 })}
                                    alt="Chat media"
                                    loading="lazy"
                                    decoding="async"
                                    referrerPolicy="no-referrer"
                                    className="max-h-60 w-full rounded-2xl object-contain"
                                  />
                                )}
                              </div>
                            )
                          )}
                          {msg.text && (() => {
                            const cacheKey = `${msg.id}:${preferredLanguage}`;
                            const tr = translations[cacheKey];
                            const showTr = Boolean(tr && tr.showingTranslation && !tr.sameLanguage);
                            return (
                              <div>
                                <p className="whitespace-pre-wrap break-words leading-relaxed [overflow-wrap:anywhere]">
                                  {showTr ? tr!.translatedText : msg.text}
                                </p>
                                {showTr && tr && (
                                  <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-black/10 px-2 py-0.5 text-[9.5px] font-medium opacity-85">
                                    <Languages className="h-2.5 w-2.5" />
                                    Translated from {tr.detectedLanguage}
                                  </p>
                                )}
                              </div>
                            );
                          })()}
                          <div
                            className={`mt-1 flex items-center gap-2 text-[10px] ${
                              mine ? 'justify-end opacity-75' : 'chat-theme-in-meta justify-between text-[var(--text-muted)]'
                            }`}
                          >
                            <span>
                              {msg.id.startsWith('opt_')
                                ? 'Sending...'
                                : formatDistanceToNow(new Date(msg.createdAt), { addSuffix: true })}
                            </span>
                            {!mine && msg.text?.trim() && (() => {
                              const cacheKey = `${msg.id}:${preferredLanguage}`;
                              const tr = translations[cacheKey];
                              const busyTr = Boolean(translatingIds[cacheKey]);
                              if (tr?.sameLanguage) return null;
                              return (
                                <button
                                  type="button"
                                  disabled={busyTr}
                                  onClick={() => void handleTranslateMessage(msg, preferredLanguage)}
                                  className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline disabled:opacity-50"
                                >
                                  {busyTr ? (
                                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                  ) : (
                                    <Languages className="h-2.5 w-2.5" />
                                  )}
                                  {tr?.showingTranslation
                                    ? 'Show original'
                                    : tr
                                      ? 'Show translation'
                                      : `Translate`}
                                </button>
                              );
                            })()}
                          </div>
                        </div>

                        {isReadReceiptTarget && (
                          <span className="chat-theme-in-meta mt-1 px-1 text-[10px] font-medium text-[var(--text-muted)]">
                            {formatSeenLabel(activeConv.peerLastReadAt, msg.createdAt, seenNowTick)}
                          </span>
                        )}
                        {isSentReceiptTarget && (
                          <span className="chat-theme-in-meta mt-1 px-1 text-[10px] text-[var(--text-muted)] opacity-80">
                            Sent
                          </span>
                        )}
                      </div>
                    );
                  })
                )}
                <div ref={endRef} />
              </div>

              {/* Optional Conversation Chemistry Drawer (never auto-sends) */}
              {activeConv.peer && user && chemistryEnabled && !isChatBlocked && (
                <ConversationChemistryDrawer
                  open={chemistryOpen}
                  viewer={user}
                  peer={activeConv.peer}
                  preferredLanguage={preferredLanguage}
                  onInsertText={(prompt) => {
                    setText(prompt.slice(0, 2000));
                    inputRef.current?.focus();
                  }}
                  onClose={() => setChemistryOpen(false)}
                  onDisableForever={() => void handleDisableChemistry()}
                />
              )}

              {/* Pinned Composer / Blocked Notice */}
              {isChatBlocked ? (
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--divider)] bg-[var(--surface-subtle)] px-4 py-3 sm:px-5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Ban className="h-4 w-4 shrink-0 text-[var(--danger)]" />
                      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                        {blockState.isBlockedByMe
                          ? `You blocked @${activeConv.peer?.username || 'this user'}. Messaging and calling are unavailable.`
                          : 'Messaging and calling are unavailable for this conversation.'}
                      </p>
                    </div>
                    {blockState.isBlockedByMe && (
                      <button
                        type="button"
                        disabled={blockBusy}
                        onClick={handleToggleBlock}
                        className="liquid-btn-secondary inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold disabled:opacity-50"
                      >
                        {blockBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Unblock
                      </button>
                    )}
                  </div>
                ) : (
                  <form
                    onSubmit={handleSend}
                    className="chat-theme-composer liquid-nav relative shrink-0 border-t border-[var(--divider)] px-2.5 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom,0px))] sm:px-3.5 sm:py-3"
                  >
                    {recordingVoicemail ? (
                      <VoicemailRecorder
                        disabled={false}
                        onCancel={() => setRecordingVoicemail(false)}
                        onSend={handleSendVoicemail}
                      />
                    ) : (
                      <>
                        {/* Background media upload status bar — never blocks typing or sending text */}
                        {activeMediaUpload && (
                          <div className="mb-2 flex flex-col gap-2 rounded-2xl border border-[var(--glass-border)] bg-[var(--surface-subtle)] p-2.5">
                            <div className="flex items-center gap-3">
                              <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-[var(--glass-border)] bg-black/10">
                                {activeMediaUpload.kind === 'image' ? (
                                  <img
                                    src={activeMediaUpload.previewUrl}
                                    alt="Uploading attachment"
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <video
                                    src={activeMediaUpload.previewUrl}
                                    className="h-full w-full bg-black object-cover"
                                    muted
                                    playsInline
                                  />
                                )}
                              </div>
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <span className="truncate font-medium text-[var(--text-primary)]">
                                    {activeMediaUpload.uploading
                                      ? `Uploading ${activeMediaUpload.kind === 'video' ? 'video' : 'photo'}... ${Math.round(activeMediaUpload.progress)}%`
                                      : `${activeMediaUpload.kind === 'video' ? 'Video' : 'Photo'} not sent`}
                                  </span>
                                  {activeMediaUpload.uploading ? (
                                    <button
                                      type="button"
                                      onClick={handleCancelMediaUpload}
                                      className="liquid-btn-secondary inline-flex h-6.5 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium"
                                    >
                                      <X className="h-3 w-3" />
                                      Cancel
                                    </button>
                                  ) : (
                                    <div className="flex shrink-0 items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={handleRetryMediaUpload}
                                        className="inline-flex h-6.5 items-center gap-1 rounded-full border border-red-500/30 bg-red-500/15 px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-500/25 dark:text-red-200"
                                      >
                                        <RotateCcw className="h-3 w-3" />
                                        Retry
                                      </button>
                                      <button
                                        type="button"
                                        onClick={handleDismissMediaUpload}
                                        aria-label="Dismiss failed upload"
                                        className="flex h-6.5 w-6.5 items-center justify-center rounded-full bg-black/10 text-[var(--text-secondary)] hover:bg-black/20"
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                    </div>
                                  )}
                                </div>
                                {activeMediaUpload.uploading ? (
                                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--hover-bg)]">
                                    <div
                                      className="h-full rounded-full bg-[var(--accent)] transition-all duration-150"
                                      style={{ width: `${Math.max(4, Math.min(100, activeMediaUpload.progress))}%` }}
                                    />
                                  </div>
                                ) : (
                                  activeMediaUpload.error && (
                                    <p className="text-[11px] leading-snug text-red-700 dark:text-red-300">
                                      {activeMediaUpload.error}
                                    </p>
                                  )
                                )}
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Staged attachment preview (ready to send) */}
                        {mediaPreview && mediaKind && (
                          <div className="mb-2 flex items-center gap-3">
                            <div className="relative inline-block overflow-hidden rounded-2xl border border-[var(--glass-border)]">
                              {mediaKind === 'image' ? (
                                <img src={mediaPreview} alt="Preview" className="h-24 w-auto object-cover" />
                              ) : (
                                <video src={mediaPreview} className="h-24 w-auto bg-black" muted playsInline />
                              )}
                              <button
                                type="button"
                                onClick={clearAttachment}
                                aria-label="Remove attachment"
                                className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/75 text-white"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        )}

                        <input
                          ref={imgInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          className="hidden"
                          onChange={(e) => handleFilePicked(e, 'image')}
                        />
                        <input
                          ref={vidInputRef}
                          type="file"
                          accept="video/mp4,video/webm,video/quicktime"
                          className="hidden"
                          onChange={(e) => handleFilePicked(e, 'video')}
                        />

                        {/* Single Rounded Glass Pill Composer: Camera | Message... | Emoji/GIF/Sticker | Mic | Send */}
                        <div className="chat-theme-pill liquid-input relative flex min-h-[48px] min-w-0 items-center gap-0.5 rounded-full p-1 sm:gap-1 sm:p-1.5">
                          {/* LEFT: Camera / Attachment Button */}
                          <div className="relative shrink-0" ref={attachMenuRef}>
                            <button
                              type="button"
                              onClick={() => {
                                setPickerOpen(false);
                                setMoreMenuOpen(false);
                                setAttachMenuOpen((v) => !v);
                              }}
                              aria-label="Attach photo or video"
                              aria-expanded={attachMenuOpen}
                              aria-haspopup="menu"
                              className={`flex h-9 w-9 items-center justify-center rounded-full transition-all active:scale-95 ${
                                attachMenuOpen
                                  ? 'bg-[var(--active-bg)] text-[var(--text-primary)]'
                                  : 'bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <Camera className="h-[18px] w-[18px]" />
                            </button>
                            {attachMenuOpen && (
                              <div
                                role="menu"
                                className="liquid-menu animate-glass-in absolute bottom-12 left-0 z-40 w-44 rounded-2xl border border-[var(--glass-border)] p-1.5 shadow-xl"
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setAttachMenuOpen(false);
                                    imgInputRef.current?.click();
                                  }}
                                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--hover-bg)]"
                                >
                                  <ImageIcon className="h-4 w-4 text-[var(--text-secondary)]" />
                                  Photo
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setAttachMenuOpen(false);
                                    vidInputRef.current?.click();
                                  }}
                                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--hover-bg)]"
                                >
                                  <Video className="h-4 w-4 text-[var(--text-secondary)]" />
                                  Video
                                </button>
                              </div>
                            )}
                          </div>

                          {/* CENTER: Message input */}
                          <input
                            ref={inputRef}
                            type="text"
                            value={text}
                            onChange={(e) => handleTextChange(e.target.value)}
                            maxLength={2000}
                            placeholder="Message..."
                            className="h-9 min-w-0 flex-1 bg-transparent px-2 text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none sm:text-sm"
                          />

                          {/* RIGHT: Combined Emoji/GIF/Sticker + Mic + Send (all inside the glass pill) */}
                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              data-picker-trigger="true"
                              onClick={() => {
                                setAttachMenuOpen(false);
                                setMoreMenuOpen(false);
                                setPickerOpen((v) => !v);
                              }}
                              aria-label="Emoji, GIFs, and stickers"
                              aria-expanded={pickerOpen}
                              className={`chat-theme-composer-btn flex h-9 w-9 items-center justify-center rounded-full transition-all active:scale-95 ${
                                pickerOpen
                                  ? 'bg-[var(--active-bg)] text-[var(--text-primary)]'
                                  : 'text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <Smile className="h-[18px] w-[18px]" />
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setAttachMenuOpen(false);
                                setPickerOpen(false);
                                setMoreMenuOpen(false);
                                setRecordingVoicemail(true);
                              }}
                              aria-label="Record voice message"
                              title="Voice message"
                              className="chat-theme-composer-btn flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-secondary)] transition-all hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] active:scale-95"
                            >
                              <Mic className="h-[18px] w-[18px]" />
                            </button>

                            <button
                              type="submit"
                              disabled={(!mediaFile && sendingText) || (!text.trim() && !mediaFile)}
                              aria-label="Send message"
                              className="liquid-btn-primary flex h-9 w-9 shrink-0 items-center justify-center rounded-full disabled:opacity-40"
                            >
                              {sendingText && !mediaFile ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Send className="h-4 w-4" />
                              )}
                            </button>
                          </div>

                          {pickerOpen && (
                            <EmojiGifStickerPicker
                              onSelectEmoji={handleInsertEmoji}
                              onSelectMedia={handleSelectPickerMedia}
                              onClose={() => setPickerOpen(false)}
                            />
                          )}
                        </div>
                      </>
                    )}
                  </form>
                )}
            </>
          )}
        </section>

        {/* Dedicated Conversation Info Panel (docked on xl desktop, full-screen portal on mobile/tablet) */}
        {activeConv && (
          <ChatInfoPanel
            open={infoPanelOpen}
            peer={activeConv.peer}
            peerOnline={activePeerOnline}
            peerLastActive={activePeerLastActive}
            messages={visibleMessages}
            loadingMessages={loadingMsgs}
            isMuted={Boolean(activeConv.isMuted)}
            muteBusy={muteBusy}
            isBlockedByMe={blockState.isBlockedByMe}
            blockBusy={blockBusy}
            clearBusy={clearBusy}
            onClose={() => setInfoPanelOpen(false)}
            onToggleMute={handleToggleMute}
            onToggleBlock={handleToggleBlock}
            onClearChat={handleClearChat}
            onReportUser={() => setReportPeerOpen(true)}
            onJumpToMessage={handleJumpToMessage}
          />
        )}
      </div>

      {/* Portal Three-Dot Menu (always above messages, headers & composer) */}
      <ChatMoreMenu
        open={moreMenuOpen && Boolean(activeConv?.peer)}
        anchorRef={moreBtnRef}
        items={moreMenuItems}
        onClose={() => setMoreMenuOpen(false)}
      />

      {/* Confirmation dialog when Clear Chat / Block is triggered from the Three-Dot Menu */}
      {pendingConfirm &&
        activeConv?.peer &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[140] flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-md sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPendingConfirm(null);
            }}
          >
            <div className="liquid-modal animate-sheet-up sm:animate-glass-in w-full max-w-sm rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--danger-soft)] text-[var(--danger)]">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                    {pendingConfirm === 'clear'
                      ? 'Clear chat history?'
                      : blockState.isBlockedByMe
                        ? `Unblock @${activeConv.peer.username}?`
                        : `Block @${activeConv.peer.username}?`}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {pendingConfirm === 'clear'
                      ? 'This clears your view of this conversation only. The other person will still keep their messages.'
                      : blockState.isBlockedByMe
                        ? 'They will be able to message and call you again.'
                        : 'You will no longer be able to message or call each other.'}
                  </p>
                </div>
              </div>
              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingConfirm(null)}
                  className="liquid-btn-secondary h-9 rounded-full px-4 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={pendingConfirm === 'clear' ? clearBusy : blockBusy}
                  onClick={() => {
                    if (pendingConfirm === 'clear') {
                      handleClearChat();
                    } else {
                      handleToggleBlock();
                    }
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--danger)] px-4 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {(pendingConfirm === 'clear' ? clearBusy : blockBusy) && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  {pendingConfirm === 'clear'
                    ? 'Clear chat'
                    : blockState.isBlockedByMe
                      ? 'Unblock'
                      : 'Block'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {reportPeerOpen && activeConv?.peer && (
        <ReportModal
          targetType="user"
          targetId={activeConv.peer.id}
          targetLabel={`@${activeConv.peer.username}`}
          onClose={() => setReportPeerOpen(false)}
        />
      )}
      <ChatThemePicker
        open={themePickerOpen}
        value={activeChatTheme}
        saving={savingTheme}
        peerName={activeConv?.peer?.displayName}
        onSelect={handleSelectChatTheme}
        onClose={() => setThemePickerOpen(false)}
      />

      {langPickerOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[140] flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-md sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Choose translation language"
            onClick={(e) => {
              if (e.target === e.currentTarget) setLangPickerOpen(false);
            }}
          >
            <div className="liquid-modal animate-sheet-up sm:animate-glass-in flex max-h-[80dvh] w-full max-w-sm flex-col rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--divider)] pb-3">
                <div className="flex items-center gap-2">
                  <Languages className="h-4 w-4 text-[var(--accent)]" />
                  <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                    Translate messages to
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setLangPickerOpen(false)}
                  aria-label="Close"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-2.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                Original messages are always preserved. You can switch back with one tap.
              </p>
              <div className="mt-3 flex-1 space-y-1 overflow-y-auto pr-1">
                {LANGUAGE_OPTIONS.map((lang) => {
                  const active = preferredLanguage === lang;
                  return (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => void handleSelectPreferredLanguage(lang)}
                      className={`flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-left text-xs font-medium transition-colors ${
                        active
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'text-[var(--text-primary)] hover:bg-[var(--hover-bg)]'
                      }`}
                    >
                      <span>{lang}</span>
                      {active && <span className="text-[10px] font-semibold">Active</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body
        )}
    </AppLayout>
  );
}
