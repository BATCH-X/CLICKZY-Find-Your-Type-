import { formatDistanceToNow } from 'date-fns';
import {
  ArrowLeft,
  Ban,
  Check,
  CheckCheck,
  Flag,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Search,
  Send,
  Video,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar.tsx';
import { ReportModal } from '../components/ReportModal.tsx';
import { SetupNotice } from '../components/SetupNotice.tsx';
import { useToast } from '../components/Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useSocket } from '../context/SocketContext.tsx';
import { AppLayout } from '../layouts/AppLayout.tsx';
import { isSafeMediaUrl } from '../services/api.ts';
import { ACTIVE_DATA_PROVIDER, dataService } from '../services/data/index.ts';
import type { ChatMessage, ConversationItem, UserProfile } from '../types/index.ts';

export function MessagesPage() {
  const { user, health } = useAuth();
  const { socket, onlineUsers, refreshCounts } = useSocket();
  const { showToast } = useToast();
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
  const [sending, setSending] = useState(false);

  const [typingByConv, setTypingByConv] = useState<Record<string, boolean>>({});
  const [newChatQuery, setNewChatQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [reportPeerOpen, setReportPeerOpen] = useState(false);

  const endRef = useRef<HTMLDivElement>(null);
  const typingTimerRef = useRef<number | null>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const vidInputRef = useRef<HTMLInputElement>(null);

  const activeConv = conversations.find((c) => c.id === activeConvId) || null;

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
      dataService.markConversationRead(activeConvId, user.id).catch(() => {});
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

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, typingByConv[activeConvId || '']]);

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
      setActiveConvId(conv.id);
      setNewChatQuery('');
      setSearchResults([]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to start conversation.', 'error');
    }
  };

  const handleFilePicked = (e: ChangeEvent<HTMLInputElement>, kind: 'image' | 'video') => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    setMediaFile(file);
    setMediaKind(kind);
    setMediaPreview(URL.createObjectURL(file));
    e.target.value = '';
  };

  const clearAttachment = () => {
    if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    setMediaFile(null);
    setMediaPreview('');
    setMediaKind(null);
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

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !activeConv || (!text.trim() && !mediaFile)) return;
    setSending(true);
    socket?.emit('typing:stop', activeConv.id);

    try {
      if (ACTIVE_DATA_PROVIDER === 'mongodb' && !mediaFile && socket?.connected) {
        const clientTempId = `tmp_${Date.now()}`;
        await new Promise<void>((resolve, reject) => {
          socket.emit(
            'message:send',
            { conversationId: activeConv.id, text: text.trim(), clientTempId },
            (ack: { ok: boolean; error?: string }) => {
              if (ack?.ok) resolve();
              else reject(new Error(ack?.error || 'Unable to send message.'));
            }
          );
        });
      } else {
        const msg = await dataService.sendMessage(user, activeConv, text.trim(), mediaFile);
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      }
      setText('');
      clearAttachment();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to send message.', 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <AppLayout hideRightSidebar>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h1 className="font-display text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
            Messages
          </h1>
          {activeConv && (
            <button
              type="button"
              onClick={() => setActiveConvId(null)}
              className="liquid-btn-secondary inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium md:hidden"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              All chats
            </button>
          )}
        </div>

        <SetupNotice />

        <div className="liquid-surface grid h-[min(640px,calc(100dvh-195px))] min-h-[460px] overflow-hidden rounded-3xl md:grid-cols-12">
          {/* Conversation List */}
          <div
            className={`flex min-h-0 flex-col border-[var(--divider)] md:col-span-4 md:border-r ${
              activeConvId ? 'hidden md:flex' : 'flex'
            }`}
          >
            <div className="border-b border-[var(--divider)] p-3.5">
              <div className="liquid-input flex h-10 items-center gap-2 rounded-full px-3.5">
                <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={newChatQuery}
                  onChange={(e) => setNewChatQuery(e.target.value)}
                  placeholder="Start chat with a user..."
                  className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
              </div>
              {searchResults.length > 0 && (
                <div className="liquid-inset mt-2 space-y-1 rounded-2xl p-1.5">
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

            <div className="min-h-0 flex-1 overflow-y-auto">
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
                  const peerOnline = peer ? onlineUsers.has(peer.id) || peer.isOnline : false;
                  const selected = conv.id === activeConvId;
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => setActiveConvId(conv.id)}
                      className={`flex w-full items-center gap-3 border-b border-[var(--divider)] px-4 py-3.5 text-left transition-colors ${
                        selected ? 'bg-[var(--active-bg)]' : 'hover:bg-[var(--hover-bg)]'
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
                          <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                            {peer?.displayName || 'Member'}
                          </span>
                          {conv.unreadCount > 0 && (
                            <span className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[var(--accent)] px-1.5 text-[10px] font-bold text-[var(--text-on-accent)] tabular-nums">
                              {conv.unreadCount}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                          {typingByConv[conv.id]
                            ? 'Typing...'
                            : conv.lastMessage?.text ||
                              (conv.lastMessage?.mediaType === 'video'
                                ? 'Sent a video'
                                : conv.lastMessage?.mediaType === 'image'
                                  ? 'Sent an image'
                                  : 'No messages yet')}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Active Chat Pane */}
          <div className={`min-h-0 flex-col md:col-span-8 ${activeConvId ? 'flex' : 'hidden md:flex'}`}>
            {!activeConv ? (
              <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <MessageCircle className="h-6 w-6" />
                </div>
                <h2 className="mt-4 font-display text-lg font-semibold text-[var(--text-primary)]">
                  Your private inbox
                </h2>
                <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-[var(--text-secondary)]">
                  Select a conversation or search for a member to chat in real time with typing indicators and read receipts.
                </p>
              </div>
            ) : (
              <>
                {/* Thread Header */}
                <div className="flex shrink-0 items-center justify-between border-b border-[var(--divider)] px-4 py-3 sm:px-5">
                  <Link
                    to={activeConv.peer ? `/profile/${activeConv.peer.username}` : '#'}
                    className="group flex min-w-0 items-center gap-3"
                  >
                    <Avatar
                      src={activeConv.peer?.avatarUrl}
                      name={activeConv.peer?.displayName || 'Member'}
                      size="sm"
                      isOnline={Boolean(
                        activeConv.peer && (onlineUsers.has(activeConv.peer.id) || activeConv.peer.isOnline)
                      )}
                      showPresence
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                        {activeConv.peer?.displayName || 'Member'}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        {typingByConv[activeConv.id]
                          ? 'Typing...'
                          : activeConv.peer && (onlineUsers.has(activeConv.peer.id) || activeConv.peer.isOnline)
                            ? 'Online'
                            : 'Offline'}
                      </p>
                    </div>
                  </Link>
                  {activeConv.peer && user && (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        aria-label="Block user"
                        title="Block user"
                        onClick={async () => {
                          if (!dataService.blockUser || !activeConv.peer) return;
                          await dataService.blockUser(user.id, activeConv.peer.id);
                          showToast(`Blocked @${activeConv.peer.username}`, 'info');
                        }}
                        className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                      >
                        <Ban className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="Report user"
                        title="Report user"
                        onClick={() => setReportPeerOpen(true)}
                        className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                      >
                        <Flag className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Messages Scroll Area */}
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 sm:px-5">
                  {loadingMsgs ? (
                    <div className="flex justify-center py-10">
                      <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
                    </div>
                  ) : messages.length === 0 ? (
                    <p className="py-12 text-center text-xs text-[var(--text-muted)]">
                      Say hello to {activeConv.peer?.displayName || 'start chatting'}.
                    </p>
                  ) : (
                    messages.map((msg) => {
                      const mine = Boolean(user && msg.sender?.id === user.id);
                      const isReadByPeer = Boolean(activeConv.peer && msg.readBy.includes(activeConv.peer.id));
                      return (
                        <div key={msg.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                          <div
                            className={`max-w-[82%] rounded-[20px] px-3.5 py-2.5 text-sm sm:max-w-[76%] ${
                              mine
                                ? 'bg-[var(--accent)] text-[var(--text-on-accent)] rounded-br-md'
                                : 'bg-[var(--surface-subtle)] border border-[var(--glass-border)] text-[var(--text-primary)] rounded-bl-md'
                            }`}
                          >
                            {msg.sharedPost && (
                              <Link
                                to={`/post/${msg.sharedPost.shareSlug}`}
                                className={`mb-2 block rounded-xl p-2.5 transition-colors ${
                                  mine
                                    ? 'border border-white/20 bg-black/20 hover:bg-black/30 dark:border-black/15 dark:bg-black/10 dark:hover:bg-black/15'
                                    : 'border border-[var(--divider)] bg-[var(--canvas-elevated)] hover:bg-[var(--hover-bg)]'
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
                              <div className="mb-2 overflow-hidden rounded-xl bg-black/20">
                                {msg.mediaType === 'video' ? (
                                  <video src={msg.mediaUrl} controls className="max-h-60 w-full" />
                                ) : (
                                  <img
                                    src={msg.mediaUrl}
                                    alt="Chat attachment"
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    className="max-h-60 w-full object-cover"
                                  />
                                )}
                              </div>
                            )}
                            {msg.text && <p className="whitespace-pre-wrap break-words leading-relaxed">{msg.text}</p>}
                            <div
                              className={`mt-1 flex items-center gap-1 text-[10px] ${
                                mine ? 'justify-end text-[var(--text-on-accent)] opacity-75' : 'text-[var(--text-muted)]'
                              }`}
                            >
                              <span>{formatDistanceToNow(new Date(msg.createdAt), { addSuffix: true })}</span>
                              {mine &&
                                (isReadByPeer ? (
                                  <CheckCheck className="h-3.5 w-3.5" aria-label="Read" />
                                ) : (
                                  <Check className="h-3.5 w-3.5" aria-label="Sent" />
                                ))}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={endRef} />
                </div>

                {/* Composer */}
                <form onSubmit={handleSend} className="shrink-0 border-t border-[var(--divider)] p-3 sm:p-3.5">
                  {mediaPreview && mediaKind && (
                    <div className="relative mb-2.5 inline-block overflow-hidden rounded-2xl border border-[var(--glass-border)]">
                      {mediaKind === 'image' ? (
                        <img src={mediaPreview} alt="Preview" className="h-24 w-auto object-cover" />
                      ) : (
                        <video src={mediaPreview} className="h-24 w-auto bg-black" />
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
                  )}

                  <div className="flex items-center gap-1.5 sm:gap-2">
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
                    <button
                      type="button"
                      onClick={() => imgInputRef.current?.click()}
                      aria-label="Attach image"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
                    >
                      <ImageIcon className="h-[18px] w-[18px]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => vidInputRef.current?.click()}
                      aria-label="Attach video"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
                    >
                      <Video className="h-[18px] w-[18px]" />
                    </button>
                    <input
                      type="text"
                      value={text}
                      onChange={(e) => handleTextChange(e.target.value)}
                      maxLength={2000}
                      placeholder="Write a message..."
                      className="liquid-input h-10 min-w-0 flex-1 rounded-full px-4 text-sm"
                    />
                    <button
                      type="submit"
                      disabled={sending || (!text.trim() && !mediaFile)}
                      aria-label="Send message"
                      className="liquid-btn-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-full disabled:opacity-45"
                    >
                      {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      </div>
      {reportPeerOpen && activeConv?.peer && (
        <ReportModal
          targetType="user"
          targetId={activeConv.peer.id}
          targetLabel={`@${activeConv.peer.username}`}
          onClose={() => setReportPeerOpen(false)}
        />
      )}
    </AppLayout>
  );
}
