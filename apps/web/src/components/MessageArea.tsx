import { Fragment, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  BarChart2,
  Bookmark,
  Check,
  CheckCheck,
  CheckSquare,
  ChevronDown,
  Clock,
  Copy,
  FileText,
  Flag,
  Forward,
  Info,
  Lightbulb,
  MessageSquare,
  Mic,
  MoreVertical,
  Paperclip,
  Pencil,
  Pin,
  Reply,
  RotateCcw,
  Search,
  Send,
  Smile,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { formatFileSizeLabel, formatFileTypeLabel, type AttachmentDTO, type CommunityDTO, type ConversationDTO, type MessageDTO } from '@mca/shared';
import { apiFetch, resolveFileUrl, uploadFileAttachment } from '../lib/api';
import { saveUploadedFileLocally } from '../lib/offlineFiles';
import { AttachmentCard } from './AttachmentCard';
import { useAppStore, type LocalPendingMessage } from '../stores/useAppStore';
import { Avatar } from './ui';

const QUICK_EMOJIS = ['👍', '❤️', '🎉', '🔥', '💡', '✅'];

function formatDateHeading(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

export function MessageArea({
  conversation,
  community,
  messages,
  pendingMessages,
  initialUnreadCount,
  hasMore,
  searchQuery,
  searchResults,
  onSearchQueryChange,
  onLoadOlder,
  onSendMessage,
  onRetryPending,
  onEditMessage,
  onDeleteMessage,
  onBulkDeleteForMe,
  onBulkForward,
  onVotePoll,
  onCreatePoll,
  onOpenMessageInfo,
  onToggleReaction,
  onTogglePin,
  onToggleBookmark,
  onOpenForward,
  onOpenThread,
  onTypingChange,
  onReportMessage,
  onSaveAsKnowledge,
  onOpenMobileList,
}: {
  conversation: ConversationDTO | null;
  community: CommunityDTO | null;
  messages: MessageDTO[];
  pendingMessages: LocalPendingMessage[];
  initialUnreadCount?: number;
  hasMore: boolean;
  searchQuery: string;
  searchResults: MessageDTO[];
  onSearchQueryChange: (q: string) => void;
  onLoadOlder: () => void;
  onSendMessage: (payload: {
    body: string;
    attachmentIds: string[];
    replyToId?: string | null;
    clientTempId?: string;
  }) => Promise<void>;
  onRetryPending: (pending: LocalPendingMessage) => Promise<void>;
  onEditMessage: (messageId: string, body: string) => Promise<void>;
  onDeleteMessage: (messageId: string, scope: 'me' | 'everyone') => Promise<void>;
  onBulkDeleteForMe?: (messageIds: string[]) => Promise<void>;
  onBulkForward?: (messageIds: string[]) => void;
  onVotePoll?: (pollId: string, optionId: string) => Promise<void>;
  onCreatePoll?: (payload: { question: string; options: string[]; allowMultiple: boolean }) => Promise<void>;
  onOpenMessageInfo?: (msg: MessageDTO) => void;
  onToggleReaction: (messageId: string, emoji: string) => Promise<void>;
  onTogglePin: (msg: MessageDTO) => Promise<void>;
  onToggleBookmark: (msg: MessageDTO) => Promise<void>;
  onOpenForward: (msg: MessageDTO) => void;
  onOpenThread: (msg: MessageDTO) => void;
  onTypingChange: (isTyping: boolean) => void;
  onReportMessage: (msg: MessageDTO) => void;
  onSaveAsKnowledge?: (msg: MessageDTO) => void;
  onOpenMobileList?: () => void;
}) {
  const { user, onlineUsers, typingByConv, isDetailsOpen, setDetailsOpen, draftsByConv, setDraft: saveDraft } =
    useAppStore();

  const initialDraft = conversation ? draftsByConv[conversation.id] ?? conversation.draftBody ?? '' : '';
  const [draft, setDraft] = useState(initialDraft);
  const [attachments, setAttachments] = useState<AttachmentDTO[]>([]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  const [replyTo, setReplyTo] = useState<MessageDTO | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletePromptMsg, setDeletePromptMsg] = useState<{ msg: MessageDTO; canEveryone: boolean } | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [showPollCreator, setShowPollCreator] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [pollMultiple, setPollMultiple] = useState(false);

  const [showSearch, setShowSearch] = useState(false);
  const [composerEmojiOpen, setComposerEmojiOpen] = useState(false);
  const [lightboxImg, setLightboxImg] = useState<{ url: string; name: string } | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [pinnedIdx, setPinnedIdx] = useState(0);
  const [isScrolledUp, setIsScrolledUp] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordIntervalRef = useRef<number | null>(null);
  const recordStartRef = useRef<number>(0);
  const recordCancelRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const loadingOlderRef = useRef(false);
  const prevConvIdRef = useRef<string | null>(null);
  const draftSyncTimerRef = useRef<number | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    convId: string;
    msg: MessageDTO;
    x: number;
    y: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const typingTimerRef = useRef<number | null>(null);
  const lastTypingEmitRef = useRef<number>(0);
  const longPressTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (prevConvIdRef.current !== (conversation?.id ?? null)) {
      prevConvIdRef.current = conversation?.id ?? null;
      nearBottomRef.current = true;
      setIsScrolledUp(false);
      lastTypingEmitRef.current = 0;
      if (typingTimerRef.current) {
        window.clearTimeout(typingTimerRef.current);
        typingTimerRef.current = null;
      }
      bottomRef.current?.scrollIntoView?.({ behavior: 'auto' });
      return;
    }
    if (loadingOlderRef.current) {
      loadingOlderRef.current = false;
      return;
    }
    if (nearBottomRef.current) {
      bottomRef.current?.scrollIntoView?.({ behavior: 'smooth' });
    }
  }, [conversation?.id, messages.length, pendingMessages.length]);

  const onTypingChangeRef = useRef(onTypingChange);
  useEffect(() => {
    onTypingChangeRef.current = onTypingChange;
  }, [onTypingChange]);

  useEffect(() => {
    return () => {
      if (typingTimerRef.current) {
        window.clearTimeout(typingTimerRef.current);
        typingTimerRef.current = null;
      }
      lastTypingEmitRef.current = 0;
      onTypingChangeRef.current(false);
      if (recordIntervalRef.current) window.clearInterval(recordIntervalRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        recordCancelRef.current = true;
        mediaRecorderRef.current.stop();
      }
    };
  }, [conversation?.id]);

  const activeContextMenu =
    contextMenu && conversation && contextMenu.convId === conversation.id ? contextMenu : null;

  useEffect(() => {
    if (!activeContextMenu) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeContextMenu]);

  if (!conversation) {
    return (
      <main className="flex-1 flex flex-col bg-[var(--bg-canvas)] min-w-0">
        {onOpenMobileList && (
          <div className="p-3 border-b border-[var(--border-color)] bg-[var(--bg-surface)] md:hidden">
            <button
              type="button"
              onClick={onOpenMobileList}
              className="min-h-[44px] text-xs font-semibold px-3.5 py-2 rounded-lg border border-[var(--border-color)]"
            >
              Browse Conversations
            </button>
          </div>
        )}
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center max-w-md mx-auto">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-400 flex items-center justify-center mb-3">
            <MessageSquare className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold">Select a conversation</h2>
          <p className="text-sm text-[var(--text-muted)] mt-1">
            Pick a direct message, group chat, Saved Messages, or subject channel—or start a new chat.
          </p>
        </div>
      </main>
    );
  }

  const otherParticipant =
    conversation.type === 'DIRECT'
      ? conversation.participants.find((p) => p.userId !== user?.id)?.user
      : null;

  const isOtherOnline = otherParticipant
    ? (onlineUsers[otherParticipant.id] ?? otherParticipant.isOnline ?? false)
    : false;

  const title =
    conversation.type === 'SELF'
      ? 'Saved Messages'
      : conversation.type === 'DIRECT'
        ? otherParticipant?.displayName ?? 'Direct Message'
        : conversation.type === 'CHANNEL'
          ? community && community.channels.length <= 1
            ? community.name
            : `#${conversation.title}`
          : conversation.title ?? 'Group Chat';

  const isGroupAdmin =
    conversation.type === 'GROUP' &&
    ((conversation.ownerId && conversation.ownerId === user?.id) ||
      conversation.participants.some((p) => p.userId === user?.id && p.role === 'ADMIN'));

  const canManage = Boolean(
    isGroupAdmin || (community?.myRole && ['OWNER', 'ADMIN', 'MODERATOR'].includes(community.myRole)),
  );
  const canPost =
    conversation.type === 'GROUP'
      ? (!(conversation.postingPolicy === 'ADMINS_ONLY' || conversation.isAnnouncementOnly) || isGroupAdmin)
      : !conversation.isAnnouncementOnly || canManage;
  const canPin = conversation.type !== 'CHANNEL' || canManage;

  const typingUsers = (typingByConv[conversation.id] ?? []).filter((t) => t.userId !== user?.id);

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setUploadError(null);
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploadProgress(5);
    try {
      for (const file of files.slice(0, 5)) {
        const uploaded = await uploadFileAttachment(file, {
          signal: controller.signal,
          onProgress: (pct) => setUploadProgress(pct),
        });
        await saveUploadedFileLocally(uploaded, file);
        setAttachments((prev) => [...prev, uploaded]);
      }
      setUploadProgress(100);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'File upload failed');
    } finally {
      uploadAbortRef.current = null;
      setTimeout(() => setUploadProgress(null), 300);
      e.target.value = '';
    }
  }

  function handleDraftChange(val: string) {
    setDraft(val);
    if (conversation) {
      saveDraft(conversation.id, val);
      if (draftSyncTimerRef.current) window.clearTimeout(draftSyncTimerRef.current);
      const cid = conversation.id;
      draftSyncTimerRef.current = window.setTimeout(() => {
        void apiFetch(`/api/v1/conversations/${cid}/draft`, {
          method: 'PUT',
          body: JSON.stringify({ draftBody: val.trim() || null }),
        }).catch(() => undefined);
      }, 900);
    }
    if (typingTimerRef.current) {
      window.clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    if (!val.trim()) {
      lastTypingEmitRef.current = 0;
      onTypingChange(false);
      return;
    }
    const now = Date.now();
    if (now - lastTypingEmitRef.current > 1400) {
      lastTypingEmitRef.current = now;
      onTypingChange(true);
    }
    typingTimerRef.current = window.setTimeout(() => {
      lastTypingEmitRef.current = 0;
      onTypingChange(false);
    }, 2400);
  }

  async function startVoiceRecording() {
    if (recording || typeof navigator === 'undefined' || !navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
      setUploadError('Voice recording is unavailable in this browser.');
      return;
    }
    setUploadError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
      const recorder = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
      recordedChunksRef.current = [];
      recordCancelRef.current = false;
      recordStartRef.current = Date.now();
      setRecordSeconds(0);
      setRecording(true);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordIntervalRef.current) window.clearInterval(recordIntervalRef.current);
        setRecording(false);
        if (recordCancelRef.current || recordedChunksRef.current.length === 0) return;

        const mime = recorder.mimeType.split(';')[0] || 'audio/webm';
        const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
        const blob = new Blob(recordedChunksRef.current, { type: mime });
        const voiceFile = new File([blob], `voice-${Date.now()}.${ext}`, { type: mime });
        const durationMs = Math.max(500, Date.now() - recordStartRef.current);
        setUploadProgress(5);
        try {
          const uploaded = await uploadFileAttachment(voiceFile, {
            onProgress: (p) => setUploadProgress(p),
            durationMs,
            isVoiceNote: true,
          });
          await onSendMessage({ body: '', attachmentIds: [uploaded.id] });
        } catch (err) {
          setUploadError(err instanceof Error ? err.message : 'Unable to send voice message');
        } finally {
          setUploadProgress(null);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      recordIntervalRef.current = window.setInterval(() => {
        setRecordSeconds(Math.floor((Date.now() - recordStartRef.current) / 1000));
      }, 250);
    } catch {
      setUploadError('Microphone permission denied or unavailable.');
      setRecording(false);
    }
  }

  function stopVoiceRecording(cancel = false) {
    recordCancelRef.current = cancel;
    if (recordIntervalRef.current) window.clearInterval(recordIntervalRef.current);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      setRecording(false);
    }
  }

  function jumpToMessage(targetId: string) {
    const el = document.getElementById(`msg-${targetId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(targetId);
    window.setTimeout(() => setHighlightedMsgId((cur) => (cur === targetId ? null : cur)), 1600);
  }

  async function triggerSend() {
    if (!draft.trim() && attachments.length === 0) return;

    const bodyToSend = draft.trim();
    const attIds = attachments.map((a) => a.id);
    const replyId = replyTo?.id ?? null;

    setDraft('');
    if (conversation) {
      saveDraft(conversation.id, '');
      void apiFetch(`/api/v1/conversations/${conversation.id}/draft`, {
        method: 'PUT',
        body: JSON.stringify({ draftBody: null }),
      }).catch(() => undefined);
    }
    setAttachments([]);
    setReplyTo(null);
    setComposerEmojiOpen(false);
    if (typingTimerRef.current) {
      window.clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    lastTypingEmitRef.current = 0;
    onTypingChange(false);

    await onSendMessage({ body: bodyToSend, attachmentIds: attIds, replyToId: replyId });
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    await triggerSend();
  }

  const displayedMessages = searchQuery.trim() ? searchResults : messages;
  const effectiveUnread = initialUnreadCount ?? conversation.unreadCount;
  const firstUnreadIdx =
    effectiveUnread > 0 && !searchQuery.trim()
      ? Math.max(0, displayedMessages.length - effectiveUnread)
      : -1;
  const pinnedMessages = displayedMessages.filter((m) => Boolean(m.pinnedAt) && !m.deletedAt);
  const activePinned = pinnedMessages[pinnedIdx % Math.max(1, pinnedMessages.length)] ?? null;

  return (
    <main className="flex-1 flex flex-col bg-[var(--bg-canvas)] overflow-hidden min-w-0 relative">
      {/* Conversation Header */}
      <header className="min-h-[56px] shrink-0 px-4 border-b border-[var(--border-color)] bg-[var(--bg-surface)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          {onOpenMobileList && (
            <button
              type="button"
              onClick={onOpenMobileList}
              aria-label="Open conversations list"
              className="md:hidden min-h-[44px] px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-semibold"
            >
              Chats
            </button>
          )}
          <button
            type="button"
            onClick={() => setDetailsOpen(true)}
            className="flex items-center gap-3 min-w-0 text-left hover:opacity-85 transition"
          >
            <Avatar
              name={title}
              src={conversation.avatarUrl ?? otherParticipant?.avatarUrl}
              size="sm"
              online={conversation.type === 'DIRECT' ? isOtherOnline : undefined}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-bold text-sm truncate">{title}</h1>
                {(conversation.isAnnouncementOnly || conversation.postingPolicy === 'ADMINS_ONLY') && (
                  <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-xs font-semibold">
                    {conversation.type === 'GROUP' ? 'Admins only' : 'Announcements'}
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--text-muted)] truncate">
                {conversation.type === 'SELF'
                  ? 'Private personal notes, bookmarks & files'
                  : conversation.type === 'DIRECT'
                    ? isOtherOnline
                      ? 'Online now'
                      : otherParticipant?.lastSeenAt
                        ? `Last seen ${new Date(otherParticipant.lastSeenAt).toLocaleString()}`
                        : 'Offline'
                    : conversation.communityName
                      ? `${conversation.communityName} · ${conversation.description || 'Channel'}`
                      : `${conversation.participants.length} members · Click for group info`}
              </p>
            </div>
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowSearch((v) => !v)}
            aria-label="Search messages"
            className={`min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--bg-subtle)] ${
              showSearch ? 'bg-blue-50 dark:bg-blue-950 text-[#2563EB] dark:text-blue-400' : ''
            }`}
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setDetailsOpen(!isDetailsOpen)}
            aria-label="Toggle conversation details"
            className={`min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--bg-subtle)] ${
              isDetailsOpen ? 'bg-blue-50 dark:bg-blue-950 text-[#2563EB] dark:text-blue-400' : ''
            }`}
          >
            <Info className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Multi-Select Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="px-4 py-2 border-b border-[var(--border-color)] bg-blue-50 dark:bg-blue-950/50 flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[#2563EB] dark:text-blue-300">
            {selectedIds.length} message{selectedIds.length === 1 ? '' : 's'} selected
          </span>
          <div className="flex items-center gap-2">
            {onBulkForward && (
              <button
                type="button"
                onClick={() => {
                  onBulkForward(selectedIds);
                  setSelectedIds([]);
                }}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-color)] font-semibold"
              >
                Forward
              </button>
            )}
            {onBulkDeleteForMe && (
              <button
                type="button"
                onClick={async () => {
                  await onBulkDeleteForMe(selectedIds);
                  setSelectedIds([]);
                }}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold"
              >
                Delete for me
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="min-h-[36px] px-2.5 py-1 rounded-lg hover:bg-[var(--bg-subtle)]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {showSearch && (
        <div className="px-4 py-2 border-b border-[var(--border-color)] bg-[var(--bg-subtle)] flex items-center gap-2">
          <Search className="w-4 h-4 text-[var(--text-muted)]" />
          <input
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="Search message history in this conversation..."
            aria-label="Search message history"
            className="flex-1 bg-transparent text-sm focus:outline-none py-1"
          />
          {searchQuery && (
            <button type="button" onClick={() => onSearchQueryChange('')} aria-label="Clear search" className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center">
              <X className="w-4 h-4 text-[var(--text-muted)]" />
            </button>
          )}
        </div>
      )}

      {activePinned && !searchQuery && (
        <div className="px-4 py-2 border-b border-[var(--border-color)] bg-blue-50/70 dark:bg-blue-950/30 flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            onClick={() => {
              jumpToMessage(activePinned.id);
              setPinnedIdx((i) => i + 1);
            }}
            className="flex items-center gap-2 min-w-0 text-left flex-1"
          >
            <Pin className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
            <span className="font-semibold text-[#2563EB] shrink-0">
              Pinned{pinnedMessages.length > 1 ? ` (${(pinnedIdx % pinnedMessages.length) + 1}/${pinnedMessages.length})` : ''}:
            </span>
            <span className="truncate text-[var(--text-main)]">
              {activePinned.body || 'Pinned attachment'}
            </span>
          </button>
        </div>
      )}

      {/* Message Stream */}
      <div
        ref={scrollContainerRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
          nearBottomRef.current = distFromBottom < 140;
          setIsScrolledUp(distFromBottom > 260);
        }}
        className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-2 relative"
      >
        {hasMore && !searchQuery && (
          <div className="flex justify-center pb-2">
            <button
              type="button"
              onClick={() => {
                const el = scrollContainerRef.current;
                const prevHeight = el?.scrollHeight ?? 0;
                loadingOlderRef.current = true;
                void Promise.resolve(onLoadOlder()).then(() => {
                  requestAnimationFrame(() => {
                    if (el) {
                      el.scrollTop += el.scrollHeight - prevHeight;
                    }
                  });
                });
              }}
              className="min-h-[36px] text-xs font-semibold px-4 py-1.5 rounded-full border border-[var(--border-color)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]"
            >
              Load older messages
            </button>
          </div>
        )}

        {displayedMessages.length === 0 && pendingMessages.length === 0 ? (
          <div className="text-center text-sm text-[var(--text-muted)] py-14">
            {searchQuery
              ? 'No matching messages found.'
              : conversation.type === 'SELF'
                ? 'Save important notes, study links, or files here for instant cross-device access.'
                : 'No messages yet. Say hello to start collaborating!'}
          </div>
        ) : (
          displayedMessages.map((msg, idx) => {
            const prev = idx > 0 ? displayedMessages[idx - 1] : null;
            const currentDay = new Date(msg.createdAt).toDateString();
            const prevDay = prev ? new Date(prev.createdAt).toDateString() : null;
            const showDateSep = currentDay !== prevDay;

            const groupedWithPrev =
              Boolean(prev) &&
              !showDateSep &&
              prev!.senderId === msg.senderId &&
              new Date(msg.createdAt).getTime() - new Date(prev!.createdAt).getTime() < 5 * 60 * 1000;

            const isMine = msg.senderId === user?.id;
            const isDeleted = Boolean(msg.deletedAt);
            const isSelected = selectedIds.includes(msg.id);

            return (
              <Fragment key={msg.id}>
                {showDateSep && (
                  <div className="flex items-center gap-3 my-4">
                    <div className="flex-1 h-px bg-[var(--border-color)]" />
                    <span className="text-xs font-semibold text-[var(--text-muted)] px-3 py-0.5 rounded-full surface-subtle">
                      {formatDateHeading(msg.createdAt)}
                    </span>
                    <div className="flex-1 h-px bg-[var(--border-color)]" />
                  </div>
                )}

                {idx === firstUnreadIdx && (
                  <div className="flex items-center gap-3 my-3">
                    <div className="flex-1 h-px bg-rose-400/60" />
                    <span className="text-xs font-bold uppercase tracking-wider text-rose-500">
                      New messages
                    </span>
                    <div className="flex-1 h-px bg-rose-400/60" />
                  </div>
                )}

                <div
                  id={`msg-${msg.id}`}
                  className={`group flex flex-col ${isMine ? 'items-end' : 'items-start'} ${
                    groupedWithPrev ? 'mt-0.5' : 'mt-2.5'
                  } ${
                    highlightedMsgId === msg.id
                      ? 'ring-2 ring-[#2563EB]/60 bg-blue-500/10 rounded-xl p-1 transition'
                      : isSelected
                        ? 'bg-blue-500/10 rounded-xl p-1'
                        : ''
                  }`}
                >
                  {!groupedWithPrev &&
                    ((conversation.type !== 'DIRECT' && conversation.type !== 'SELF' && !isMine) ||
                      msg.pinnedAt) && (
                      <div
                        className={`flex items-center gap-1.5 mb-1 text-xs text-[var(--text-muted)] ${
                          isMine ? 'flex-row-reverse' : ''
                        }`}
                      >
                        {conversation.type !== 'DIRECT' && conversation.type !== 'SELF' && !isMine && (
                          <>
                            <Avatar name={msg.sender.displayName} src={msg.sender.avatarUrl} size="xs" />
                            <span className="font-semibold text-[var(--text-main)]">
                              {msg.sender.displayName}
                            </span>
                          </>
                        )}
                        {msg.pinnedAt && (
                          <span className="inline-flex items-center gap-0.5 text-[11px] text-[#2563EB] dark:text-blue-400 font-semibold">
                            <Pin className="w-3 h-3" /> Pinned
                          </span>
                        )}
                      </div>
                    )}

                  <div
                    onTouchStart={(e) => {
                      if (isDeleted) return;
                      const touch = e.touches[0];
                      const tx = touch?.clientX ?? 160;
                      const ty = touch?.clientY ?? 240;
                      const convId = conversation.id;
                      longPressTimerRef.current = window.setTimeout(() => {
                        setContextMenu({ convId, msg, x: tx, y: ty });
                      }, 450);
                    }}
                    onTouchMove={() => {
                      if (longPressTimerRef.current) {
                        clearTimeout(longPressTimerRef.current);
                        longPressTimerRef.current = null;
                      }
                    }}
                    onTouchEnd={() => {
                      if (longPressTimerRef.current) {
                        clearTimeout(longPressTimerRef.current);
                        longPressTimerRef.current = null;
                      }
                    }}
                    onContextMenu={(e) => {
                      if (!isDeleted) {
                        e.preventDefault();
                        setContextMenu({ convId: conversation.id, msg, x: e.clientX, y: e.clientY });
                      }
                    }}
                    className={`relative max-w-[85%] sm:max-w-[70%] rounded-2xl px-3.5 py-2 text-[15px] leading-snug border ${
                      isMine
                        ? 'bg-[#E1ECFC] text-[#182230] border-[#CBD9F0] dark:bg-[#1E3A5F] dark:text-[#F1F5F9] dark:border-[#2C4E7E]'
                        : 'bg-[#FFFFFF] text-[#182230] border-[#E2E8F0] dark:bg-[#20242C] dark:text-[#F1F5F9] dark:border-[#2E3440]'
                    }`}
                  >
                    {!isDeleted && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          setContextMenu((cur) =>
                            cur?.msg.id === msg.id && cur.convId === conversation.id
                              ? null
                              : { convId: conversation.id, msg, x: rect.left, y: rect.bottom + 4 },
                          );
                        }}
                        aria-label="Message actions"
                        title="Message actions"
                        className={`hidden sm:inline-flex items-center justify-center w-7 h-7 rounded-full surface-panel shadow-sm border border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] absolute top-1 transition ${
                          activeContextMenu?.msg.id === msg.id
                            ? 'opacity-100'
                            : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                        } ${isMine ? '-left-8' : '-right-8'}`}
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {msg.forwardedFromId && !isDeleted && (
                      <div className={`mb-1 text-xs italic opacity-85 flex items-center gap-1`}>
                        <Forward className="w-3 h-3" /> Forwarded
                        {msg.forwardedFrom?.senderDisplayName ? ` from ${msg.forwardedFrom.senderDisplayName}` : ''}
                      </div>
                    )}

                    {msg.replyTo && (
                      <button
                        type="button"
                        onClick={() => jumpToMessage(msg.replyTo!.id)}
                        className={`w-full text-left mb-1.5 px-2.5 py-1 rounded-lg text-xs border-l-2 hover:opacity-90 ${
                          isMine
                            ? 'bg-[#D3E3FA]/70 border-[#2563EB] text-[#475569] dark:bg-[#162C4A] dark:border-blue-400 dark:text-slate-300'
                            : 'surface-subtle border-[#2563EB] text-[var(--text-muted)]'
                        }`}
                      >
                        <div className="font-semibold text-[#2563EB] dark:text-blue-400">{msg.replyTo.senderDisplayName}</div>
                        <div className="truncate">{msg.replyTo.body}</div>
                      </button>
                    )}

                    {isDeleted ? (
                      <span className="italic opacity-80 text-xs">This message was deleted.</span>
                    ) : editingId === msg.id ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!editingText.trim()) return;
                          await onEditMessage(msg.id, editingText.trim());
                          setEditingId(null);
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          className="rounded-lg px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300"
                        />
                        <button type="submit" className="text-xs font-semibold underline min-h-[32px] px-1">Save</button>
                        <button type="button" onClick={() => setEditingId(null)} className="text-xs opacity-85 min-h-[32px] px-1">Cancel</button>
                      </form>
                    ) : msg.type === 'POLL' && msg.poll ? (
                      <div className="space-y-2 min-w-[230px]">
                        <div className="font-bold text-sm flex items-center gap-1.5">
                          <BarChart2 className="w-4 h-4 shrink-0" />
                          <span>{msg.poll.question}</span>
                        </div>
                        <div className="space-y-1.5">
                          {msg.poll.options.map((opt) => {
                            const pct =
                              msg.poll!.totalVotes > 0
                                ? Math.round((opt.voteCount / msg.poll!.totalVotes) * 100)
                                : 0;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => void onVotePoll?.(msg.poll!.id, opt.id)}
                                className={`w-full text-left rounded-xl px-3 py-2 border text-xs transition relative overflow-hidden ${
                                  opt.hasVoted
                                    ? 'bg-blue-50 dark:bg-blue-950/60 border-[#2563EB] font-semibold'
                                    : isMine
                                      ? 'bg-white/70 border-[#BFD5F6] hover:bg-white dark:bg-[#162C4A] dark:border-[#2C4E7E]'
                                      : 'surface-subtle hover:opacity-90'
                                }`}
                              >
                                <div className="relative z-10 flex items-center justify-between gap-2">
                                  <span>{opt.text}</span>
                                  <span>{pct}% ({opt.voteCount})</span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                        <div className="text-xs opacity-80">
                          {msg.poll.totalVotes} {msg.poll.totalVotes === 1 ? 'vote' : 'votes'}
                          {msg.poll.allowMultiple ? ' · Multiple choices allowed' : ''}
                        </div>
                      </div>
                    ) : (
                      <>
                        {msg.body && <p className="whitespace-pre-wrap break-words leading-relaxed">{msg.body}</p>}
                        {msg.attachments.length > 0 && (
                          <div className="mt-2 space-y-2">
                            {msg.attachments.map((att) => {
                              const url = resolveFileUrl(att.url);
                              const isImg = att.mimeType.startsWith('image/');

                              if (isImg) {
                                return (
                                  <div key={att.id} className="space-y-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setLightboxZoom(1);
                                        setLightboxImg({ url, name: att.originalName });
                                      }}
                                      className="block text-left focus:outline-none"
                                    >
                                      <img
                                        src={url}
                                        alt={att.originalName}
                                        className="max-h-56 rounded-xl object-cover border border-[var(--border-color)] hover:opacity-95 transition"
                                      />
                                    </button>
                                  </div>
                                );
                              }

                              return (
                                <AttachmentCard
                                  key={att.id}
                                  attachment={att}
                                  variant={isMine ? 'bubble-mine' : 'surface'}
                                  isSender={isMine}
                                />
                              );
                            })}
                          </div>
                        )}
                      </>
                    )}

                    <div className="mt-1 flex items-center justify-end gap-1.5 text-[11px] text-[#64748B] dark:text-slate-300">
                      {copiedId === msg.id && <span className="font-semibold text-[#2563EB] dark:text-blue-400">Copied</span>}
                      {msg.editedAt && !isDeleted && <span>(edited)</span>}
                      <time dateTime={msg.createdAt}>
                        {new Date(msg.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </time>
                      {msg.replyCount > 0 && (
                        <button
                          type="button"
                          onClick={() => onOpenThread(msg)}
                          className="underline font-medium hover:opacity-100"
                        >
                          {msg.replyCount} {msg.replyCount === 1 ? 'reply' : 'replies'}
                        </button>
                      )}
                      {isMine && !isDeleted && (
                        <span
                          aria-label={
                            msg.receipts.readCount > 0
                              ? 'Read'
                              : msg.receipts.deliveredCount > 0
                                ? 'Delivered'
                                : 'Sent'
                          }
                          title={
                            msg.receipts.readCount > 0
                              ? 'Read'
                              : msg.receipts.deliveredCount > 0
                                ? 'Delivered'
                                : 'Sent'
                          }
                        >
                          {msg.receipts.readCount > 0 ? (
                            <CheckCheck className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                          ) : msg.receipts.deliveredCount > 0 ? (
                            <CheckCheck className="w-3.5 h-3.5 text-[#64748B] dark:text-slate-300" />
                          ) : (
                            <Check className="w-3.5 h-3.5 text-[#64748B] dark:text-slate-300" />
                          )}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Emoji Reactions Bar */}
                  {!isDeleted && msg.reactions.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {msg.reactions.map((r) => {
                        const iReacted = user ? r.userIds.includes(user.id) : false;
                        return (
                          <button
                            key={r.emoji}
                            type="button"
                            onClick={() => void onToggleReaction(msg.id, r.emoji)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs border transition ${
                              iReacted
                                ? 'bg-blue-50 dark:bg-blue-950 border-blue-400 text-[#2563EB] dark:text-blue-300 font-semibold'
                                : 'surface-panel hover:bg-[var(--bg-subtle)]'
                            }`}
                          >
                            <span>{r.emoji}</span>
                            <span>{r.count}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </Fragment>
            );
          })
        )}

        {/* Optimistic Sending / Failed Messages */}
        {pendingMessages.map((pm) => (
          <div key={pm.clientTempId} className="flex flex-col items-end mt-2">
            <div className="max-w-[85%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 text-sm border bg-[#E1ECFC]/80 text-[#182230] border-[#CBD9F0] dark:bg-[#1E3A5F]/80 dark:text-[#F1F5F9] dark:border-[#2C4E7E]">
              <p className="whitespace-pre-wrap break-words">{pm.body}</p>
              <div className="mt-1 flex items-center justify-end gap-2 text-xs text-[#64748B] dark:text-slate-300">
                {pm.status === 'SENDING' ? (
                  <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" /> Sending...</span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-300 font-semibold">
                    <AlertCircle className="w-3 h-3" /> Failed to send
                    <button
                      type="button"
                      onClick={() => void onRetryPending(pm)}
                      className="underline inline-flex items-center gap-0.5 text-[#2563EB] dark:text-blue-300"
                    >
                      <RotateCcw className="w-3 h-3" /> Retry
                    </button>
                  </span>
                )}
              </div>
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {isScrolledUp && (
        <button
          type="button"
          onClick={() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' })}
          aria-label="Scroll to latest message"
          className="absolute right-6 bottom-24 z-20 w-10 h-10 rounded-full surface-panel border border-[var(--border-color)] shadow-lg flex items-center justify-center hover:bg-[var(--bg-subtle)]"
        >
          <ChevronDown className="w-5 h-5" />
        </button>
      )}

      {/* Full-Screen Image Lightbox */}
      {lightboxImg && (
        <div
          onClick={() => setLightboxImg(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setLightboxImg(null);
          }}
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImg.name}
          className="fixed inset-0 z-50 bg-black/90 flex flex-col items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl flex items-center justify-between text-white pb-3 gap-2"
          >
            <span className="text-sm font-semibold truncate">{lightboxImg.name}</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setLightboxZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                aria-label="Zoom out"
                className="text-xs px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25"
              >
                −
              </button>
              <span className="text-xs font-semibold tabular-nums min-w-[38px] text-center">
                {Math.round(lightboxZoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setLightboxZoom((z) => Math.min(3, Number((z + 0.5).toFixed(1))))}
                aria-label="Zoom in"
                className="text-xs px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25"
              >
                +
              </button>
              <a
                href={lightboxImg.url}
                target="_blank"
                rel="noreferrer"
                className="text-xs px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25"
              >
                Open original
              </a>
              <button
                type="button"
                onClick={() => setLightboxImg(null)}
                aria-label="Close image viewer"
                className="p-2 rounded-lg hover:bg-white/15"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82vh] max-w-full overflow-auto rounded-xl flex items-center justify-center"
          >
            <img
              src={lightboxImg.url}
              alt={lightboxImg.name}
              onClick={() => setLightboxZoom((z) => (z > 1 ? 1 : 2))}
              style={{ transform: `scale(${lightboxZoom})`, transformOrigin: 'center center' }}
              className="max-h-[80vh] max-w-full rounded-xl object-contain transition-transform cursor-zoom-in"
            />
          </div>
        </div>
      )}

      {/* Floating Message Context Menu (Right-click / 3-dot / Long-press) */}
      {activeContextMenu && (() => {
        const cm = activeContextMenu.msg;
        const cmIsMine = cm.senderId === user?.id;
        const cmSelected = selectedIds.includes(cm.id);
        const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1024;
        const viewportH = typeof window !== 'undefined' ? window.innerHeight : 768;
        const menuLeft = Math.max(12, Math.min(activeContextMenu.x, viewportW - 236));
        const menuTop = Math.max(12, Math.min(activeContextMenu.y, viewportH - 370));
        return (
          <div
            ref={contextMenuRef}
            role="menu"
            aria-label="Message context menu"
            style={{ top: menuTop, left: menuLeft }}
            className="fixed z-50 w-56 surface-panel rounded-2xl border border-[var(--border-color)] shadow-2xl p-1.5 space-y-1"
          >
            <div className="flex items-center justify-between px-1 py-1 border-b border-[var(--border-color)]">
              {QUICK_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    void onToggleReaction(cm.id, emoji);
                  }}
                  aria-label={`React ${emoji}`}
                  className="w-8 h-8 rounded-lg hover:bg-[var(--bg-subtle)] text-base flex items-center justify-center"
                >
                  {emoji}
                </button>
              ))}
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setReplyTo(cm);
                setContextMenu(null);
              }}
              className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-[var(--bg-subtle)]"
            >
              <Reply className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Reply
            </button>
            {cm.body && (
              <button
                type="button"
                role="menuitem"
                onClick={async () => {
                  await navigator.clipboard?.writeText(cm.body);
                  setCopiedId(cm.id);
                  setTimeout(() => setCopiedId((cur) => (cur === cm.id ? null : cur)), 1500);
                  setContextMenu(null);
                }}
                className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-[var(--bg-subtle)]"
              >
                <Copy className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Copy text
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setSelectedIds((prevIds) =>
                  prevIds.includes(cm.id)
                    ? prevIds.filter((x) => x !== cm.id)
                    : [...prevIds, cm.id],
                );
                setContextMenu(null);
              }}
              className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-[var(--bg-subtle)]"
            >
              {cmSelected ? (
                <CheckSquare className="w-3.5 h-3.5 text-[#2563EB]" />
              ) : (
                <Square className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              )}{' '}
              {cmSelected ? 'Deselect message' : 'Select message'}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onOpenThread(cm);
                setContextMenu(null);
              }}
              className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-[var(--bg-subtle)]"
            >
              <MessageSquare className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Open thread
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onOpenForward(cm);
                setContextMenu(null);
              }}
              className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-[var(--bg-subtle)]"
            >
              <Forward className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Forward
            </button>
            {onSaveAsKnowledge && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onSaveAsKnowledge(cm);
                  setContextMenu(null);
                }}
                className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#2563EB] dark:text-blue-400 hover:bg-[var(--bg-subtle)]"
              >
                <Lightbulb className="w-3.5 h-3.5" /> Save to Library
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void onToggleBookmark(cm);
                setContextMenu(null);
              }}
              className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-[var(--bg-subtle)]"
            >
              <Bookmark className="w-3.5 h-3.5 text-[var(--text-muted)]" />{' '}
              {cm.isBookmarked ? 'Remove bookmark' : 'Bookmark'}
            </button>
            {canPin && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void onTogglePin(cm);
                  setContextMenu(null);
                }}
                className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-[var(--bg-subtle)]"
              >
                <Pin className="w-3.5 h-3.5 text-[var(--text-muted)]" />{' '}
                {cm.pinnedAt ? 'Unpin message' : 'Pin message'}
              </button>
            )}
            {(cmIsMine || canManage) && onOpenMessageInfo && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onOpenMessageInfo(cm);
                  setContextMenu(null);
                }}
                className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-[var(--bg-subtle)]"
              >
                <Info className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Message info
              </button>
            )}
            {cmIsMine && cm.type === 'TEXT' && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setEditingId(cm.id);
                  setEditingText(cm.body);
                  setContextMenu(null);
                }}
                className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-[var(--bg-subtle)]"
              >
                <Pencil className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Edit message
              </button>
            )}
            {!cmIsMine && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onReportMessage(cm);
                  setContextMenu(null);
                }}
                className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-amber-600 hover:bg-amber-500/10"
              >
                <Flag className="w-3.5 h-3.5" /> Report message
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setDeletePromptMsg({ msg: cm, canEveryone: cmIsMine || canManage });
                setContextMenu(null);
              }}
              className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete message
            </button>
          </div>
        );
      })()}

      {/* Delete Scope Modal */}
      {deletePromptMsg && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Delete message options">
          <div className="w-full max-w-sm surface-panel rounded-2xl p-5 shadow-2xl space-y-3">
            <h3 className="font-bold text-base">Delete message?</h3>
            <p className="text-xs text-[var(--text-muted)]">
              Choose whether to hide this message only for you or delete it permanently for everyone in the conversation.
            </p>
            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={async () => {
                  await onDeleteMessage(deletePromptMsg.msg.id, 'me');
                  setDeletePromptMsg(null);
                }}
                className="w-full min-h-[44px] rounded-xl border border-[var(--border-color)] hover:bg-[var(--bg-subtle)] text-xs font-semibold"
              >
                Delete for me
              </button>
              {deletePromptMsg.canEveryone && (
                <button
                  type="button"
                  onClick={async () => {
                    await onDeleteMessage(deletePromptMsg.msg.id, 'everyone');
                    setDeletePromptMsg(null);
                  }}
                  className="w-full min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                >
                  Delete for everyone
                </button>
              )}
              <button
                type="button"
                onClick={() => setDeletePromptMsg(null)}
                className="w-full min-h-[40px] rounded-xl text-xs text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Poll Creation Modal */}
      {showPollCreator && onCreatePoll && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Create poll">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const cleanOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
              if (!pollQuestion.trim() || cleanOpts.length < 2) return;
              await onCreatePoll({ question: pollQuestion.trim(), options: cleanOpts, allowMultiple: pollMultiple });
              setPollQuestion('');
              setPollOptions(['', '']);
              setPollMultiple(false);
              setShowPollCreator(false);
            }}
            className="w-full max-w-md surface-panel rounded-2xl p-5 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Create Poll</h3>
              <button type="button" onClick={() => setShowPollCreator(false)} aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            <div>
              <label htmlFor="poll-q" className="block text-xs font-semibold mb-1">Question</label>
              <input id="poll-q" required value={pollQuestion} onChange={(e) => setPollQuestion(e.target.value)} placeholder="Best time for group revision?" className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm" />
            </div>
            <div className="space-y-2">
              <div className="text-xs font-semibold">Options</div>
              {pollOptions.map((opt, i) => (
                <input
                  key={i}
                  required={i < 2}
                  value={opt}
                  onChange={(e) => setPollOptions((prev) => prev.map((x, idx) => (idx === i ? e.target.value : x)))}
                  placeholder={`Option ${i + 1}`}
                  className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                />
              ))}
              {pollOptions.length < 6 && (
                <button type="button" onClick={() => setPollOptions((p) => [...p, ''])} className="text-xs font-semibold text-[#2563EB]">
                  + Add option
                </button>
              )}
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={pollMultiple} onChange={(e) => setPollMultiple(e.target.checked)} />
              Allow multiple answers
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowPollCreator(false)} className="min-h-[40px] px-3.5 rounded-lg border border-[var(--border-color)] text-xs font-semibold">Cancel</button>
              <button type="submit" className="min-h-[40px] px-4 rounded-lg bg-[#2563EB] text-white text-xs font-semibold">Post Poll</button>
            </div>
          </form>
        </div>
      )}

      {/* Typing Indicator */}
      <div aria-live="polite" className="px-4 h-6 flex items-center text-xs text-[var(--text-muted)]">
        {typingUsers.length > 0 && (
          <div className="flex items-center gap-1.5">
            <span>
              {typingUsers.map((t) => t.displayName).join(', ')}{' '}
              {typingUsers.length === 1 ? 'is' : 'are'} typing
            </span>
            <span className="inline-flex gap-0.5 items-center">
              <span className="typing-dot" />
              <span className="typing-dot" />
              <span className="typing-dot" />
            </span>
          </div>
        )}
      </div>

      {/* Composer */}
      <footer className="p-3 border-t border-[var(--border-color)] bg-[var(--bg-surface)] space-y-2 relative">
        {replyTo && (
          <div className="flex items-center justify-between surface-subtle px-3 py-2 rounded-lg text-xs">
            <span className="truncate">
              Replying to <strong>{replyTo.sender.displayName}</strong>: {replyTo.body || 'Attachment'}
            </span>
            <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply" className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl border border-[#CBD9F0] bg-[#E1ECFC]/60 dark:bg-[#1E3A5F]/60 dark:border-[#2C4E7E] text-[#182230] dark:text-[#F1F5F9] text-xs"
              >
                {att.mimeType.startsWith('image/') ? (
                  <img
                    src={resolveFileUrl(att.url)}
                    alt={att.originalName}
                    className="w-7 h-7 rounded-md object-cover shrink-0"
                  />
                ) : (
                  <FileText className="w-4 h-4 text-[#2563EB] dark:text-blue-300 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="max-w-[160px] truncate font-semibold">{att.originalName}</div>
                  <div className="text-[10px] text-[#64748B] dark:text-slate-300">
                    {formatFileTypeLabel(att.mimeType, att.originalName)} · {formatFileSizeLabel(att.sizeBytes)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                  aria-label="Remove attachment"
                  className="p-0.5 text-[#64748B] hover:text-rose-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {uploadProgress !== null && (
          <div className="flex items-center gap-2 text-xs">
            <div className="flex-1 h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
              <div className="h-full bg-[#2563EB] transition-all" style={{ width: `${uploadProgress}%` }} />
            </div>
            <span className="font-semibold">{uploadProgress}%</span>
            <button
              type="button"
              onClick={() => uploadAbortRef.current?.abort()}
              className="text-rose-600 font-semibold hover:underline"
            >
              Cancel
            </button>
          </div>
        )}

        {uploadError && <div className="text-xs text-rose-500">{uploadError}</div>}

        {composerEmojiOpen && (
          <div className="absolute bottom-16 left-4 z-30 surface-panel rounded-xl p-2 shadow-xl flex gap-1.5">
            {['👍', '❤️', '😂', '🎉', '🔥', '💡', '✅', '📚', '🚀'].map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  handleDraftChange(`${draft}${emoji}`);
                  setComposerEmojiOpen(false);
                }}
                className="p-2 rounded-lg hover:bg-[var(--bg-subtle)] text-base"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        {!canPost ? (
          <div className="text-xs text-center text-[var(--text-muted)] py-2">
            {conversation.type === 'GROUP'
              ? 'Only group administrators can send messages in this group.'
              : 'Only faculty and workspace moderators can post in this announcement channel.'}
          </div>
        ) : recording ? (
          <div className="flex items-center justify-between gap-3 px-2 py-1.5 rounded-xl surface-subtle">
            <button
              type="button"
              onClick={() => stopVoiceRecording(true)}
              className="text-xs font-semibold text-rose-600 px-2.5 py-1.5 rounded-lg hover:bg-rose-500/10"
            >
              Cancel
            </button>
            <div className="flex items-center gap-2 text-sm font-bold tabular-nums">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
              <span>
                {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, '0')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => stopVoiceRecording(false)}
              className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" /> Send Voice
            </button>
          </div>
        ) : (
          <form onSubmit={handleSend} className="flex items-end gap-1.5 sm:gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleFileSelect}
              accept="image/*,audio/*,video/*,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv,.zip"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadProgress !== null}
              aria-label="Attach study material or image"
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setComposerEmojiOpen((v) => !v)}
              aria-label="Open emoji picker"
              className="inline-flex min-w-[44px] min-h-[44px] items-center justify-center rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-subtle)]"
            >
              <Smile className="w-4 h-4" />
            </button>
            {onCreatePoll && (
              <button
                type="button"
                onClick={() => setShowPollCreator(true)}
                aria-label="Create poll"
                title="Create poll"
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-subtle)]"
              >
                <BarChart2 className="w-4 h-4" />
              </button>
            )}
            <textarea
              rows={1}
              value={draft}
              onChange={(e) => handleDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void triggerSend();
                }
              }}
              placeholder={uploadProgress !== null ? 'Uploading attachment...' : `Message ${title}...`}
              aria-label="Message input"
              className="flex-1 min-w-0 min-h-[44px] max-h-32 resize-none rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3.5 py-2 text-base focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
            />
            {draft.trim() || attachments.length > 0 ? (
              <button
                type="submit"
                disabled={uploadProgress !== null}
                aria-label="Send message"
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg bg-[#2563EB] text-white hover:bg-blue-700 disabled:opacity-50 transition"
              >
                <Send className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void startVoiceRecording()}
                disabled={uploadProgress !== null}
                aria-label="Record voice message"
                title="Record voice message"
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg bg-[#2563EB] text-white hover:bg-blue-700 disabled:opacity-50 transition"
              >
                <Mic className="w-4 h-4" />
              </button>
            )}
          </form>
        )}
      </footer>
    </main>
  );
}
