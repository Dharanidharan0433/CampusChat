import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import {
  formatFileSizeLabel,
  resolveUploadMimeType,
  type AttachmentDTO,
  type CommunityDTO,
  type ConversationDTO,
  type MessageDTO,
  type MessageType,
  type PublicUserDTO,
} from '@mca/shared';

interface MessageReceiptInfo {
  sentAt: string;
  recipients: Array<{
    user: PublicUserDTO;
    deliveredAt: string | null;
    readAt: string | null;
  }>;
}
import { UserAvatar } from './BrandHeader';
import { ConversationInfoSheet } from './ConversationInfoSheet';
import { MobileAttachmentCard } from './MobileAttachmentCard';
import { SaveKnowledgeSheet } from './SaveKnowledgeSheet';
import { VoiceRecorderBar } from './VoiceRecorderBar';
import {
  mobileFetch,
  MobileApiError,
  prepareMobileUploadFile,
  uploadMobileFile,
  type PreparedMobileUploadFile,
} from '../lib/api';
import {
  cacheSentAttachmentLocally,
  enqueueOutboundMessage,
  listOutboundMessages,
  loadCachedMessages,
  loadLocalDraft,
  removeOutboundMessage,
  saveCachedMessages,
  saveLocalDraft,
} from '../lib/offlineDb';
import { connectMobileSocket, getMobileSocket } from '../lib/socket';
import { useMobileStore } from '../stores/useMobileStore';

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥'];
const EMOJI_PALETTE = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '🎉', '👏', '🎓', '📚', '✅', '⚡', '🤝'];

type StagedAttachment = {
  localId: string;
  uri: string;
  fileName: string;
  mimeType: string;
  sizeBytes?: number;
  kind: 'image' | 'video' | 'document';
  status: 'ready' | 'uploading' | 'failed' | 'uploaded';
  progress?: number;
  error?: string | null;
  errorCode?: string | null;
  preparedFile?: PreparedMobileUploadFile;
  uploadedAttachment?: AttachmentDTO;
};

type LocalMessageItem = MessageDTO & {
  localStatus?: 'pending' | 'failed';
  localError?: string | null;
};

function formatDateHeading(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return 'Today';
  const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

function makeTempId(): string {
  return `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function nowIsoString(): string {
  return new Date().toISOString();
}

export function MobileChatConversation({
  id,
  title,
  communityId,
  embedded = false,
}: {
  id: string;
  title?: string;
  communityId?: string;
  embedded?: boolean;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, colors, darkMode, typingByConv } = useMobileStore();
  const flatListRef = useRef<FlatList<LocalMessageItem>>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const sendingComposerRef = useRef(false);
  const batchClientTempIdRef = useRef<string | null>(null);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSentAtRef = useRef<number>(0);

  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<MessageDTO | null>(null);
  const [editingMsg, setEditingMsg] = useState<MessageDTO | null>(null);
  const [actionTarget, setActionTarget] = useState<LocalMessageItem | null>(null);
  const [knowledgeTarget, setKnowledgeTarget] = useState<MessageDTO | null>(null);
  const [forwardTargets, setForwardTargets] = useState<MessageDTO[]>([]);
  const [threadRoot, setThreadRoot] = useState<MessageDTO | null>(null);
  const [reportTarget, setReportTarget] = useState<MessageDTO | null>(null);
  const [reportReason, setReportReason] = useState('Inappropriate or harmful content');
  const [infoTarget, setInfoTarget] = useState<{
    message: MessageDTO;
    loading: boolean;
    info: MessageReceiptInfo | null;
  } | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const selectionMode = selectedIds.size > 0;

  const [showPollModal, setShowPollModal] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);

  const [showInfoSheet, setShowInfoSheet] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [inChatSearch, setInChatSearch] = useState('');
  const [pinnedIdx, setPinnedIdx] = useState(0);
  const [isScrolledUp, setIsScrolledUp] = useState(false);

  const typingUsers = useMemo(
    () => (typingByConv[id] ?? []).filter((t) => t.userId !== user?.id),
    [id, typingByConv, user?.id],
  );
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [stagedAttachments, setStagedAttachments] = useState<StagedAttachment[]>([]);
  const flushingOutboxRef = useRef(false);
  const [olderState, setOlderState] = useState<{ convId: string; messages: MessageDTO[] }>({
    convId: '',
    messages: [],
  });
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [cachedState, setCachedState] = useState<{ convId: string; messages: MessageDTO[] }>({
    convId: '',
    messages: [],
  });
  const [optimisticMessages, setOptimisticMessages] = useState<LocalMessageItem[]>([]);
  const [bookmarkedIds, setBookmarkedIds] = useState<Set<string>>(new Set());
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const cachedConvFromList = useMemo(() => {
    const listData = queryClient.getQueryData<{ conversations: ConversationDTO[] }>(['mobile-conversations']);
    return listData?.conversations.find((c) => c.id === id) ?? null;
  }, [id, queryClient]);

  const messagesQuery = useQuery({
    queryKey: ['mobile-messages', id],
    queryFn: async () => {
      const res = await mobileFetch<{
        conversation?: ConversationDTO;
        messages: MessageDTO[];
        nextCursor: string | null;
      }>(`/api/v1/conversations/${id}/messages`);
      void saveCachedMessages(id, res.messages).catch(() => undefined);
      setNextCursor(res.nextCursor);
      return res;
    },
    enabled: Boolean(id),
  });

  // Load communities only when user taps Save to Study Library
  const communitiesQuery = useQuery({
    queryKey: ['mobile-communities'],
    queryFn: () => mobileFetch<{ communities: CommunityDTO[] }>('/api/v1/communities'),
    enabled: Boolean(knowledgeTarget),
  });

  // Load conversations only when user taps Forward
  const conversationsQuery = useQuery({
    queryKey: ['mobile-conversations'],
    queryFn: () => mobileFetch<{ conversations: ConversationDTO[] }>('/api/v1/conversations'),
    enabled: forwardTargets.length > 0,
  });

  const threadQuery = useQuery({
    queryKey: ['mobile-thread', threadRoot?.id],
    queryFn: () =>
      mobileFetch<{ root: MessageDTO; replies: MessageDTO[] }>(
        `/api/v1/conversations/messages/${threadRoot!.id}/thread`,
      ),
    enabled: Boolean(threadRoot?.id),
  });

  const conversation = messagesQuery.data?.conversation ?? cachedConvFromList ?? null;

  const isGroupAdmin = Boolean(
    user &&
      conversation?.type === 'GROUP' &&
      (conversation.ownerId === user.id ||
        conversation.participants.some((p) => p.userId === user.id && p.role === 'ADMIN')),
  );
  const canPost = useMemo(() => {
    if (!conversation) return true;
    if (conversation.type === 'GROUP') {
      if ((conversation.postingPolicy === 'ADMINS_ONLY' || conversation.isAnnouncementOnly) && !isGroupAdmin) {
        return false;
      }
    }
    return true;
  }, [conversation, isGroupAdmin]);

  const otherParticipant = useMemo(() => {
    if (!conversation || conversation.type !== 'DIRECT') return null;
    return conversation.participants.find((p) => p.userId !== user?.id)?.user ?? null;
  }, [conversation, user?.id]);

  const headerTitleText = useMemo(() => {
    if (conversation?.type === 'SELF') return 'Saved Messages';
    if (conversation?.title) return conversation.title;
    if (otherParticipant?.displayName) return otherParticipant.displayName;
    return title || 'Conversation';
  }, [conversation?.title, conversation?.type, otherParticipant?.displayName, title]);

  const headerSubtitleText = useMemo(() => {
    if (typingUsers.length > 0) {
      return typingUsers.length === 1
        ? `${typingUsers[0]!.displayName.split(' ')[0]} is typing...`
        : `${typingUsers.map((t) => t.displayName.split(' ')[0]).join(', ')} typing...`;
    }
    if (!conversation) return '';
    if (conversation.type === 'SELF') return 'Private notes & files';
    if (conversation.type === 'GROUP') {
      const n = conversation.participants.length;
      return `${n} ${n === 1 ? 'member' : 'members'} · Tap for group info`;
    }
    if (otherParticipant) {
      if (otherParticipant.isOnline) return 'Online';
      if (otherParticipant.lastSeenAt) {
        const d = new Date(otherParticipant.lastSeenAt);
        if (!Number.isNaN(d.getTime())) {
          return `Last seen ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
        }
      }
      return 'Tap for contact info';
    }
    return '';
  }, [conversation, otherParticipant, typingUsers]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 2200);
  }, []);

  // Load cached messages, draft & queued offline messages immediately
  useEffect(() => {
    if (!id) return;
    void loadCachedMessages(id).then((rows) => {
      if (rows.length > 0) setCachedState({ convId: id, messages: rows });
    });
    void loadLocalDraft(id).then((saved) => {
      if (saved) setDraft(saved);
    });
    void listOutboundMessages().then((queued) => {
      const convQueued = queued.filter((q) => q.conversationId === id);
      if (convQueued.length > 0 && user) {
        setOptimisticMessages(
          convQueued.map((q) => ({
            id: q.clientTempId,
            conversationId: id,
            senderId: user.id,
            sender: user,
            type: 'TEXT',
            body: q.body,
            attachments: [],
            reactions: [],
            replyToId: q.replyToId,
            replyTo: null,
            replyCount: 0,
            forwardedFromId: null,
            forwardedFrom: null,
            poll: null,
            pinnedAt: null,
            pinnedById: null,
            editedAt: null,
            deletedAt: null,
            receipts: { deliveredCount: 0, readCount: 0, deliveredToUserIds: [], readByUserIds: [] },
            createdAt: q.createdAt,
            localStatus: q.failed ? 'failed' : 'pending',
            localError: q.lastError ?? null,
          })),
        );
      }
    });
  }, [id, user]);

  // Mark conversation as read once messages load
  useEffect(() => {
    if (!id || !messagesQuery.data?.messages.length) return;
    void mobileFetch(`/api/v1/conversations/${id}/read`, { method: 'POST', body: JSON.stringify({}) })
      .then(() => {
        queryClient.setQueryData<{ conversations: ConversationDTO[] }>(['mobile-conversations'], (old) => {
          if (!old) return old;
          return {
            conversations: old.conversations.map((c) =>
              c.id === id ? { ...c, unreadCount: 0, markedUnread: false } : c,
            ),
          };
        });
      })
      .catch(() => undefined);
  }, [id, messagesQuery.data?.messages.length, queryClient]);

  // Socket room join/leave + live typing + receipt updates + delta sync
  useEffect(() => {
    if (!id) return;
    let mounted = true;
    let activeSocket: Awaited<ReturnType<typeof connectMobileSocket>> = null;
    let onReconnectRef: (() => void) | null = null;

    const flushQueuedOutbound = async () => {
      if (flushingOutboxRef.current) return;
      flushingOutboxRef.current = true;
      try {
        const queued = await listOutboundMessages();
        const convQueued = queued.filter((q) => q.conversationId === id && !q.failed);
        for (const item of convQueued) {
          const rest = await mobileFetch<{ message: MessageDTO }>(`/api/v1/conversations/${id}/messages`, {
            method: 'POST',
            body: JSON.stringify({
              body: item.body,
              type: item.attachmentIds.length > 0 ? 'FILE' : 'TEXT',
              attachmentIds: item.attachmentIds,
              replyToId: item.replyToId,
              clientTempId: item.clientTempId,
            }),
          }).catch(() => null);
          if (rest?.message) {
            await removeOutboundMessage(item.clientTempId);
            setOptimisticMessages((prev) =>
              prev.filter((m) => m.id !== item.clientTempId && m.clientMessageId !== item.clientTempId),
            );
            queryClient.setQueryData<{
              conversation?: ConversationDTO;
              messages: MessageDTO[];
              nextCursor: string | null;
            }>(['mobile-messages', id], (old) => {
              if (!old) return old;
              const without = old.messages.filter(
                (m) =>
                  m.id !== rest.message.id &&
                  m.id !== item.clientTempId &&
                  m.clientMessageId !== item.clientTempId,
              );
              return { ...old, messages: [...without, rest.message] };
            });
          }
        }
      } finally {
        flushingOutboxRef.current = false;
      }
    };

    void connectMobileSocket(user?.id).then((socket) => {
      if (!socket || !mounted) return;
      activeSocket = socket;
      socket.emit('conversation:join', { conversationId: id });

      const onReconnect = () => {
        socket.emit('conversation:join', { conversationId: id });
        void flushQueuedOutbound();
        void queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
      };

      onReconnectRef = onReconnect;
      socket.on('connect', onReconnect);
    });

    return () => {
      mounted = false;
      if (typingStopTimerRef.current) {
        clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      lastTypingSentAtRef.current = 0;
      activeSocket?.emit('typing:stop', { conversationId: id });
      activeSocket?.emit('conversation:leave', { conversationId: id });
      if (onReconnectRef) activeSocket?.off('connect', onReconnectRef);
    };
  }, [id, queryClient, user?.id]);

  // Debounced server draft persistence (best-effort)
  const syncDraft = (txt: string) => {
    if (!id) return;
    void saveLocalDraft(id, txt);
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => {
      void mobileFetch(`/api/v1/conversations/${id}/draft`, {
        method: 'PUT',
        body: JSON.stringify({ draftBody: txt.trim() || null }),
      }).catch(() => undefined);
    }, 900);
  };

  async function loadOlderMessages() {
    if (!id || !nextCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = await mobileFetch<{ messages: MessageDTO[]; nextCursor: string | null }>(
        `/api/v1/conversations/${id}/messages?cursor=${encodeURIComponent(nextCursor)}`,
      );
      setNextCursor(res.nextCursor);
      setOlderState((prev) => {
        const current = prev.convId === id ? prev.messages : [];
        const seen = new Set(current.map((m) => m.id));
        return {
          convId: id,
          messages: [...res.messages.filter((m) => !seen.has(m.id)), ...current],
        };
      });
    } catch {
      setStatusError('Could not load older messages');
    } finally {
      setLoadingOlder(false);
    }
  }

  const serverMessages = useMemo(
    () => messagesQuery.data?.messages ?? (cachedState.convId === id ? cachedState.messages : []),
    [cachedState.convId, cachedState.messages, id, messagesQuery.data?.messages],
  );

  useEffect(() => {
    if (optimisticMessages.length === 0 || serverMessages.length === 0) return;
    const confirmedIds = new Set(serverMessages.map((m) => m.id));
    const confirmedClientIds = new Set(
      serverMessages.map((m) => m.clientMessageId).filter((v): v is string => Boolean(v)),
    );
    const matchedTempIds = optimisticMessages
      .filter((opt) => confirmedIds.has(opt.id) || confirmedClientIds.has(opt.id))
      .map((opt) => opt.id);
    if (matchedTempIds.length > 0) {
      for (const tid of matchedTempIds) {
        void removeOutboundMessage(tid).catch(() => undefined);
      }
    }
  }, [optimisticMessages, serverMessages]);

  const allChronological = useMemo<LocalMessageItem[]>(() => {
    const olderList = olderState.convId === id ? olderState.messages : [];
    const map = new Map<string, LocalMessageItem>();
    const seenClientIds = new Set<string>();
    for (const m of olderList) {
      map.set(m.id, m);
      if (m.clientMessageId) seenClientIds.add(m.clientMessageId);
    }
    for (const m of serverMessages) {
      map.set(m.id, m);
      if (m.clientMessageId) seenClientIds.add(m.clientMessageId);
    }
    for (const opt of optimisticMessages) {
      if (!map.has(opt.id) && !seenClientIds.has(opt.id)) {
        map.set(opt.id, opt);
      }
    }
    const list = Array.from(map.values()).sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
    if (!inChatSearch.trim()) return list;
    const q = inChatSearch.trim().toLowerCase();
    return list.filter((m) => m.body.toLowerCase().includes(q));
  }, [id, inChatSearch, olderState.convId, olderState.messages, optimisticMessages, serverMessages]);

  const pinnedMessages = useMemo(
    () => allChronological.filter((m) => Boolean(m.pinnedAt) && !m.deletedAt),
    [allChronological],
  );

  // Inverted FlatList expects newest messages first
  const reversedMessages = useMemo(() => [...allChronological].reverse(), [allChronological]);

  async function sendTextOrAttachment(
    text: string,
    attachmentIds: string[] = [],
    type: MessageType = 'TEXT',
    retryTempId?: string,
    localAttachments: AttachmentDTO[] = [],
  ) {
    const trimmed = text.trim();
    if (!trimmed && attachmentIds.length === 0) return;
    if (!user) return;
    setStatusError(null);

    if (editingMsg) {
      try {
        await mobileFetch(`/api/v1/conversations/messages/${editingMsg.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ body: trimmed }),
        });
        setEditingMsg(null);
        setDraft('');
        syncDraft('');
        await queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
      } catch (err) {
        setStatusError(err instanceof MobileApiError ? err.message : 'Unable to edit message');
      }
      return;
    }

    const clientTempId = retryTempId ?? makeTempId();
    const nowIso = nowIsoString();

    const optimistic: LocalMessageItem = {
      id: clientTempId,
      conversationId: id,
      senderId: user.id,
      sender: user,
      clientMessageId: clientTempId,
      type: trimmed.length === 0 && attachmentIds.length > 0 ? 'FILE' : type,
      body: trimmed,
      attachments: localAttachments,
      reactions: [],
      replyToId: replyTo?.id ?? null,
      replyTo: replyTo
        ? {
            id: replyTo.id,
            senderDisplayName: replyTo.sender.displayName,
            body: replyTo.body,
            deletedAt: replyTo.deletedAt,
          }
        : null,
      replyCount: 0,
      forwardedFromId: null,
      forwardedFrom: null,
      poll: null,
      pinnedAt: null,
      pinnedById: null,
      editedAt: null,
      deletedAt: null,
      receipts: { deliveredCount: 0, readCount: 0, deliveredToUserIds: [], readByUserIds: [] },
      createdAt: nowIso,
      localStatus: 'pending',
    };

    const replyIdToSend = replyTo?.id ?? null;
    setOptimisticMessages((prev) => [...prev.filter((m) => m.id !== clientTempId), optimistic]);
    if (!retryTempId && attachmentIds.length === 0) {
      setDraft('');
      syncDraft('');
      setReplyTo(null);
    }
    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    lastTypingSentAtRef.current = 0;
    getMobileSocket()?.emit('typing:stop', { conversationId: id });

    try {
      await enqueueOutboundMessage({
        clientTempId,
        conversationId: id,
        body: trimmed,
        attachmentIds,
        replyToId: replyIdToSend,
        createdAt: nowIso,
      });

      const socket = getMobileSocket();
      let sentMsg: MessageDTO | null = null;

      if (socket?.connected && attachmentIds.length === 0) {
        sentMsg = await new Promise<MessageDTO>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('timeout')), 4000);
          socket.emit(
            'message:send',
            {
              conversationId: id,
              body: trimmed,
              clientTempId,
              replyToId: replyIdToSend ?? undefined,
            },
            (ack) => {
              clearTimeout(timer);
              if (ack.ok && ack.data?.message) resolve(ack.data.message);
              else reject(new Error(ack.error ?? 'Send failed'));
            },
          );
        }).catch(() => null);
      }

      if (!sentMsg) {
        const rest = await mobileFetch<{ message: MessageDTO }>(`/api/v1/conversations/${id}/messages`, {
          method: 'POST',
          body: JSON.stringify({
            body: trimmed,
            type: trimmed.length === 0 && attachmentIds.length > 0 ? 'FILE' : type,
            attachmentIds,
            replyToId: replyIdToSend,
            clientTempId,
          }),
        });
        sentMsg = rest.message;
      }

      await removeOutboundMessage(clientTempId);
      setOptimisticMessages((prev) =>
        prev.filter((m) => m.id !== clientTempId && m.clientMessageId !== clientTempId),
      );
      queryClient.setQueryData<{
        conversation?: ConversationDTO;
        messages: MessageDTO[];
        nextCursor: string | null;
      }>(['mobile-messages', id], (old) => {
        if (!old || !sentMsg) return old;
        const without = old.messages.filter(
          (m) =>
            m.id !== sentMsg!.id &&
            m.id !== clientTempId &&
            m.clientMessageId !== clientTempId,
        );
        return { ...old, messages: [...without, sentMsg!] };
      });
      void queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
    } catch (err) {
      const msg = err instanceof MobileApiError ? err.message : 'Message failed to send. Tap to retry.';
      setOptimisticMessages((prev) =>
        prev.map((m) => (m.id === clientTempId ? { ...m, localStatus: 'failed', localError: msg } : m)),
      );
      setStatusError(msg);
    }
  }

  async function uploadAndSendMedia(file: {
    uri: string;
    fileName: string;
    mimeType: string;
    sizeBytes?: number;
    durationMs?: number;
    isVoiceNote?: boolean;
  }) {
    setStatusError(null);
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploadProgress(5);
    try {
      const uploaded = await uploadMobileFile({
        uri: file.uri,
        fileName: file.fileName,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        durationMs: file.durationMs,
        isVoiceNote: file.isVoiceNote,
        onProgress: setUploadProgress,
        signal: controller.signal,
      });
      await cacheSentAttachmentLocally({
        id: uploaded.id,
        title: uploaded.originalName,
        sourceUri: file.uri,
        originalName: uploaded.originalName,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
        communityId: conversation?.communityId ?? communityId ?? null,
      });
      await sendTextOrAttachment(
        draft.trim(),
        [uploaded.id],
        'FILE',
        undefined,
        [uploaded],
      );
      if (draft.trim()) {
        setDraft('');
        syncDraft('');
      }
    } catch (err) {
      if (err instanceof MobileApiError && err.code === 'UPLOAD_CANCELLED') {
        setStatusError('Upload cancelled');
      } else {
        setStatusError(err instanceof MobileApiError ? err.message : 'Upload failed');
      }
    } finally {
      uploadAbortRef.current = null;
      setUploadProgress(null);
    }
  }

  async function retrySingleStagedAttachment(localId: string) {
    if (sendingComposerRef.current) return;
    const item = stagedAttachments.find((s) => s.localId === localId);
    if (!item || item.uploadedAttachment) return;
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setStagedAttachments((prev) =>
      prev.map((s) =>
        s.localId === localId ? { ...s, status: 'uploading', progress: 5, error: null, errorCode: null } : s,
      ),
    );
    setUploadProgress(5);
    try {
      const uploaded = await uploadMobileFile({
        uri: item.uri,
        fileName: item.fileName,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        preparedFile: item.preparedFile,
        onProgress: (pct) => {
          setUploadProgress(pct);
          setStagedAttachments((prev) =>
            prev.map((s) => (s.localId === localId ? { ...s, progress: pct } : s)),
          );
        },
        signal: controller.signal,
      });
      await cacheSentAttachmentLocally({
        id: uploaded.id,
        title: uploaded.originalName,
        sourceUri: item.preparedFile?.localUri ?? item.uri,
        originalName: uploaded.originalName,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
        communityId: conversation?.communityId ?? communityId ?? null,
      });
      setStagedAttachments((prev) =>
        prev.map((s) =>
          s.localId === localId
            ? { ...s, status: 'uploaded', progress: 100, error: null, errorCode: null, uploadedAttachment: uploaded }
            : s,
        ),
      );
    } catch (err) {
      const cancelled = err instanceof MobileApiError && err.code === 'UPLOAD_CANCELLED';
      const errMsg = cancelled
        ? 'Upload cancelled'
        : err instanceof MobileApiError
          ? err.message
          : 'Upload failed. Tap Retry.';
      setStagedAttachments((prev) =>
        prev.map((s) =>
          s.localId === localId
            ? {
                ...s,
                status: 'failed',
                error: errMsg,
                errorCode: err instanceof MobileApiError ? err.code : 'UPLOAD_FAILED',
              }
            : s,
        ),
      );
    } finally {
      uploadAbortRef.current = null;
      setUploadProgress(null);
    }
  }

  async function handleSendComposer() {
    if (sendingComposerRef.current) return;
    if (editingMsg || stagedAttachments.length === 0) {
      await sendTextOrAttachment(draft);
      return;
    }

    const nonRetryable = stagedAttachments.find(
      (s) => s.status === 'failed' && (s.errorCode === 'UNSUPPORTED_FILE_TYPE' || s.errorCode === 'FILE_TOO_LARGE' || s.errorCode === 'EMPTY_FILE'),
    );
    if (nonRetryable) {
      return;
    }

    sendingComposerRef.current = true;
    setStatusError(null);
    const snapshot = [...stagedAttachments];
    const uploadedList: AttachmentDTO[] = [];
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    if (!batchClientTempIdRef.current) {
      batchClientTempIdRef.current = makeTempId();
    }
    const batchTempId = batchClientTempIdRef.current;

    try {
      for (const item of snapshot) {
        if (controller.signal.aborted) {
          throw new MobileApiError('Upload cancelled', 0, 'UPLOAD_CANCELLED');
        }
        if (item.uploadedAttachment) {
          uploadedList.push(item.uploadedAttachment);
          continue;
        }
        setStagedAttachments((prev) =>
          prev.map((s) =>
            s.localId === item.localId
              ? { ...s, status: 'uploading', progress: 5, error: null, errorCode: null }
              : s,
          ),
        );
        setUploadProgress(5);
        try {
          const uploaded = await uploadMobileFile({
            uri: item.uri,
            fileName: item.fileName,
            mimeType: item.mimeType,
            sizeBytes: item.sizeBytes,
            preparedFile: item.preparedFile,
            onProgress: (pct) => {
              setUploadProgress(pct);
              setStagedAttachments((prev) =>
                prev.map((s) => (s.localId === item.localId ? { ...s, progress: pct } : s)),
              );
            },
            signal: controller.signal,
          });
          await cacheSentAttachmentLocally({
            id: uploaded.id,
            title: uploaded.originalName,
            sourceUri: item.preparedFile?.localUri ?? item.uri,
            originalName: uploaded.originalName,
            mimeType: uploaded.mimeType,
            sizeBytes: uploaded.sizeBytes,
            communityId: conversation?.communityId ?? communityId ?? null,
          });
          setStagedAttachments((prev) =>
            prev.map((s) =>
              s.localId === item.localId
                ? {
                    ...s,
                    status: 'uploaded',
                    progress: 100,
                    error: null,
                    errorCode: null,
                    uploadedAttachment: uploaded,
                  }
                : s,
            ),
          );
          uploadedList.push(uploaded);
        } catch (err) {
          const errMsg =
            err instanceof MobileApiError && err.code === 'UPLOAD_CANCELLED'
              ? 'Upload cancelled'
              : err instanceof MobileApiError
                ? err.message
                : 'Upload failed. Tap Retry.';
          setStagedAttachments((prev) =>
            prev.map((s) =>
              s.localId === item.localId
                ? {
                    ...s,
                    status: 'failed',
                    error: errMsg,
                    errorCode: err instanceof MobileApiError ? err.code : 'UPLOAD_FAILED',
                  }
                : s,
            ),
          );
          return;
        }
      }

      const captionToSend = draft.trim();
      setStagedAttachments([]);
      batchClientTempIdRef.current = null;
      setDraft('');
      syncDraft('');
      await sendTextOrAttachment(
        captionToSend,
        uploadedList.map((u) => u.id),
        'FILE',
        batchTempId,
        uploadedList,
      );
    } finally {
      sendingComposerRef.current = false;
      uploadAbortRef.current = null;
      setUploadProgress(null);
    }
  }

  function stageSelectedFile(file: {
    uri: string;
    fileName: string;
    mimeType: string;
    sizeBytes?: number;
    kind: 'image' | 'video' | 'document';
  }) {
    setStatusError(null);
    const localId = makeTempId();
    const resolvedMime = resolveUploadMimeType(file.fileName, file.mimeType) ?? file.mimeType;
    let added = false;
    setStagedAttachments((prev) => {
      if (prev.length >= 5) {
        setStatusError('You can attach up to 5 files per message.');
        return prev;
      }
      added = true;
      return [
        ...prev,
        {
          localId,
          uri: file.uri,
          fileName: file.fileName,
          mimeType: resolvedMime,
          sizeBytes: file.sizeBytes,
          kind: file.kind,
          status: 'ready',
        },
      ];
    });
    if (!added) return;

    void prepareMobileUploadFile({
      uri: file.uri,
      fileName: file.fileName,
      mimeType: resolvedMime,
      sizeBytes: file.sizeBytes,
    })
      .then((prepared) => {
        setStagedAttachments((prev) =>
          prev.map((s) =>
            s.localId === localId
              ? {
                  ...s,
                  mimeType: prepared.mimeType,
                  sizeBytes: prepared.sizeBytes,
                  preparedFile: prepared,
                }
              : s,
          ),
        );
      })
      .catch((err) => {
        const msg = err instanceof MobileApiError ? err.message : 'Unable to read selected file.';
        const code = err instanceof MobileApiError ? err.code : 'FILE_PREP_FAILED';
        setStagedAttachments((prev) =>
          prev.map((s) =>
            s.localId === localId ? { ...s, status: 'failed', error: msg, errorCode: code } : s,
          ),
        );
      });
  }

  async function handlePickGallery() {
    setShowAttachMenu(false);
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission needed', 'Allow photo library access to send photos and videos.');
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      quality: 0.85,
    });
    if (picked.canceled || !picked.assets[0]) return;
    const asset = picked.assets[0];
    const isVid = asset.type === 'video';
    stageSelectedFile({
      uri: asset.uri,
      fileName: asset.fileName ?? `${isVid ? 'video' : 'photo'}-${Date.now()}.${isVid ? 'mp4' : 'jpg'}`,
      mimeType: asset.mimeType ?? (isVid ? 'video/mp4' : 'image/jpeg'),
      ...(typeof asset.fileSize === 'number' && asset.fileSize > 0 ? { sizeBytes: asset.fileSize } : {}),
      kind: isVid ? 'video' : 'image',
    });
  }

  async function handleCaptureCamera() {
    setShowAttachMenu(false);
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera Permission', 'Allow camera access to take and send photos.');
      return;
    }
    const captured = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images', 'videos'],
      quality: 0.85,
    });
    if (captured.canceled || !captured.assets[0]) return;
    const asset = captured.assets[0];
    const isVid = asset.type === 'video';
    stageSelectedFile({
      uri: asset.uri,
      fileName: asset.fileName ?? `camera-${Date.now()}.${isVid ? 'mp4' : 'jpg'}`,
      mimeType: asset.mimeType ?? (isVid ? 'video/mp4' : 'image/jpeg'),
      ...(typeof asset.fileSize === 'number' && asset.fileSize > 0 ? { sizeBytes: asset.fileSize } : {}),
      kind: isVid ? 'video' : 'image',
    });
  }

  async function handlePickDocument() {
    setShowAttachMenu(false);
    const pick = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
    if (pick.canceled || !pick.assets?.[0]) return;
    const asset = pick.assets[0];
    stageSelectedFile({
      uri: asset.uri,
      fileName: asset.name,
      mimeType: asset.mimeType ?? 'application/octet-stream',
      ...(typeof asset.size === 'number' && asset.size > 0 ? { sizeBytes: asset.size } : {}),
      kind: 'document',
    });
  }

  async function handleCreatePoll() {
    const cleanOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!pollQuestion.trim() || cleanOpts.length < 2) {
      setStatusError('Poll needs a question and at least 2 options');
      return;
    }
    try {
      await mobileFetch(`/api/v1/conversations/${id}/polls`, {
        method: 'POST',
        body: JSON.stringify({ question: pollQuestion.trim(), options: cleanOpts }),
      });
      setPollQuestion('');
      setPollOptions(['', '']);
      setShowPollModal(false);
      await queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
    } catch (err) {
      setStatusError(err instanceof MobileApiError ? err.message : 'Unable to create poll');
    }
  }

  async function openMessageInfo(msg: MessageDTO) {
    setActionTarget(null);
    setInfoTarget({ message: msg, loading: true, info: null });
    try {
      const info = await mobileFetch<MessageReceiptInfo>(
        `/api/v1/conversations/messages/${msg.id}/info`,
      );
      setInfoTarget({ message: msg, loading: false, info });
    } catch {
      setInfoTarget({ message: msg, loading: false, info: null });
    }
  }

  function toggleSelection(msgId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(msgId)) next.delete(msgId);
      else next.add(msgId);
      return next;
    });
  }

  async function handleBulkDeleteForMe() {
    const ids = Array.from(selectedIds);
    Alert.alert('Delete Messages', `Delete ${ids.length} message(s) for yourself?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void mobileFetch('/api/v1/conversations/messages/bulk-delete', {
            method: 'POST',
            body: JSON.stringify({ messageIds: ids, scope: 'me' }),
          }).then(() => {
            setSelectedIds(new Set());
            void queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
          });
        },
      },
    ]);
  }

  async function handleBulkCopy() {
    const selectedMsgs = allChronological.filter((m) => selectedIds.has(m.id) && m.body);
    const combined = selectedMsgs.map((m) => m.body).join('\n');
    if (combined) {
      await Clipboard.setStringAsync(combined);
      showToast(`Copied ${selectedMsgs.length} message(s)`);
    }
    setSelectedIds(new Set());
  }

  const activePinned = pinnedMessages[pinnedIdx % Math.max(1, pinnedMessages.length)] ?? null;

  const content = (
    <>
      {!embedded && (
        <Stack.Screen
          options={{
            headerTitle: selectionMode
              ? `${selectedIds.size} selected`
              : () => (
                  <Pressable
                    onPress={() => setShowInfoSheet(true)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 }}
                  >
                    <UserAvatar
                      name={headerTitleText}
                      uri={conversation?.type === 'GROUP' ? conversation.avatarUrl : otherParticipant?.avatarUrl}
                      size={34}
                      isGroup={conversation?.type === 'GROUP'}
                      isSelf={conversation?.type === 'SELF'}
                      online={Boolean(otherParticipant?.isOnline)}
                    />
                    <View style={{ maxWidth: 200 }}>
                      <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '800', fontSize: 16 }}>
                        {headerTitleText}
                      </Text>
                      {headerSubtitleText ? (
                        <Text
                          numberOfLines={1}
                          style={{
                            fontSize: 11,
                            fontWeight: typingUsers.length > 0 || otherParticipant?.isOnline ? '700' : '500',
                            color:
                              typingUsers.length > 0 || otherParticipant?.isOnline
                                ? colors.primary
                                : colors.muted,
                          }}
                        >
                          {headerSubtitleText}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>
                ),
            headerRight: () =>
              selectionMode ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Pressable onPress={() => void handleBulkCopy()} style={{ padding: 6 }}>
                    <Ionicons name="copy-outline" size={20} color={colors.text} />
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      const targets = allChronological.filter((m) => selectedIds.has(m.id));
                      setForwardTargets(targets);
                    }}
                    style={{ padding: 6 }}
                  >
                    <Ionicons name="arrow-redo-outline" size={20} color={colors.text} />
                  </Pressable>
                  <Pressable onPress={() => void handleBulkDeleteForMe()} style={{ padding: 6 }}>
                    <Ionicons name="trash-outline" size={20} color={colors.danger} />
                  </Pressable>
                  <Pressable onPress={() => setSelectedIds(new Set())} style={{ padding: 6 }}>
                    <Ionicons name="close" size={22} color={colors.text} />
                  </Pressable>
                </View>
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                  <Pressable onPress={() => setShowSearchBar((s) => !s)} style={{ padding: 8 }}>
                    <Ionicons name="search-outline" size={20} color={colors.text} />
                  </Pressable>
                  <Pressable onPress={() => setShowInfoSheet(true)} style={{ padding: 8 }}>
                    <Ionicons name="information-circle-outline" size={22} color={colors.text} />
                  </Pressable>
                </View>
              ),
          }}
        />
      )}

      {embedded && selectionMode && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 14,
            paddingVertical: 8,
            backgroundColor: colors.surface,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
          }}
        >
          <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
            {selectedIds.size} selected
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Pressable onPress={() => void handleBulkCopy()} style={{ padding: 6 }}>
              <Ionicons name="copy-outline" size={20} color={colors.text} />
            </Pressable>
            <Pressable
              onPress={() => {
                const targets = allChronological.filter((m) => selectedIds.has(m.id));
                setForwardTargets(targets);
              }}
              style={{ padding: 6 }}
            >
              <Ionicons name="arrow-redo-outline" size={20} color={colors.text} />
            </Pressable>
            <Pressable onPress={() => void handleBulkDeleteForMe()} style={{ padding: 6 }}>
              <Ionicons name="trash-outline" size={20} color={colors.danger} />
            </Pressable>
            <Pressable onPress={() => setSelectedIds(new Set())} style={{ padding: 6 }}>
              <Ionicons name="close" size={22} color={colors.text} />
            </Pressable>
          </View>
        </View>
      )}

      {showSearchBar && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 8,
            backgroundColor: colors.surface,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
          }}
        >
          <Ionicons name="search" size={16} color={colors.muted} />
          <TextInput
            value={inChatSearch}
            onChangeText={setInChatSearch}
            autoFocus
            placeholder="Find messages in this chat..."
            placeholderTextColor={colors.muted}
            style={{ flex: 1, color: colors.text, fontSize: 15, paddingVertical: 4 }}
          />
          <Pressable
            onPress={() => {
              setInChatSearch('');
              setShowSearchBar(false);
            }}
          >
            <Text style={{ color: colors.primary, fontWeight: '700' }}>Done</Text>
          </Pressable>
        </View>
      )}

      {/* Pinned Message Banner */}
      {activePinned && (
        <Pressable
          onPress={() => setPinnedIdx((i) => i + 1)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 14,
            paddingVertical: 8,
            backgroundColor: colors.primarySoft,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
            gap: 10,
          }}
        >
          <Ionicons name="pin" size={16} color={colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 11, fontWeight: '700', color: colors.primary }}>
              Pinned message {pinnedMessages.length > 1 ? `(${(pinnedIdx % pinnedMessages.length) + 1}/${pinnedMessages.length})` : ''}
            </Text>
            <Text numberOfLines={1} style={{ fontSize: 13, color: colors.text }}>
              {activePinned.body || 'Pinned attachment'}
            </Text>
          </View>
        </Pressable>
      )}

      {statusError && (
        <Pressable
          onPress={() => setStatusError(null)}
          style={{ backgroundColor: colors.danger, paddingHorizontal: 14, paddingVertical: 8 }}
        >
          <Text style={{ color: '#FFF', fontSize: 13, fontWeight: '600' }}>{statusError}</Text>
        </Pressable>
      )}

      {toastMsg && (
        <View style={{ backgroundColor: '#18181B', paddingHorizontal: 14, paddingVertical: 8, alignItems: 'center' }}>
          <Text style={{ color: '#FFF', fontSize: 13, fontWeight: '600' }}>{toastMsg}</Text>
        </View>
      )}

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={embedded ? 130 : 90}
        style={{ flex: 1 }}
      >
        {messagesQuery.isLoading && serverMessages.length === 0 ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : (
          <View style={{ flex: 1, position: 'relative' }}>
            <FlatList
              ref={flatListRef}
              inverted
              data={reversedMessages}
              keyExtractor={(m) => m.id}
              contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 10 }}
              onScroll={(e) => setIsScrolledUp(e.nativeEvent.contentOffset.y > 260)}
              scrollEventThrottle={100}
              ListFooterComponent={
                nextCursor ? (
                  <Pressable
                    onPress={() => void loadOlderMessages()}
                    disabled={loadingOlder}
                    style={{ alignSelf: 'center', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.subtle, marginVertical: 10 }}
                  >
                    <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>
                      {loadingOlder ? 'Loading...' : 'Load older messages'}
                    </Text>
                  </Pressable>
                ) : undefined
              }
              ListEmptyComponent={
                <View style={{ padding: 28, alignItems: 'center' }}>
                  <Text style={{ color: colors.muted, fontSize: 14 }}>
                    No messages yet. Say hello!
                  </Text>
                </View>
              }
              renderItem={({ item, index }) => {
                const isMine = item.senderId === user?.id;
                const isSelected = selectedIds.has(item.id);
                const prevChronological = reversedMessages[index + 1];
                const showDateSep =
                  !prevChronological ||
                  new Date(item.createdAt).toDateString() !== new Date(prevChronological.createdAt).toDateString();
                const groupedWithPrev =
                  Boolean(prevChronological) &&
                  !showDateSep &&
                  prevChronological.senderId === item.senderId &&
                  new Date(item.createdAt).getTime() - new Date(prevChronological.createdAt).getTime() < 5 * 60 * 1000;

                return (
                  <View>
                    {showDateSep && (
                      <View style={{ alignItems: 'center', marginVertical: 10 }}>
                        <View style={{ backgroundColor: colors.subtle, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999 }}>
                          <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '700' }}>
                            {formatDateHeading(item.createdAt)}
                          </Text>
                        </View>
                      </View>
                    )}

                    <Pressable
                      onPress={() => {
                        if (selectionMode) {
                          toggleSelection(item.id);
                        } else if (item.localStatus === 'failed') {
                          void sendTextOrAttachment(
                            item.body,
                            item.attachments.map((a) => a.id),
                            item.attachments.length > 0 ? 'FILE' : 'TEXT',
                            item.id,
                          );
                        }
                      }}
                      onLongPress={() => {
                        if (item.deletedAt) return;
                        if (selectionMode) {
                          toggleSelection(item.id);
                        } else {
                          setActionTarget(item);
                        }
                      }}
                        style={[
                        styles.bubble,
                        {
                          alignSelf: isMine ? 'flex-end' : 'flex-start',
                          marginTop: groupedWithPrev ? 2 : 8,
                          backgroundColor: isSelected
                            ? colors.primarySoft
                            : isMine
                              ? colors.bubbleMine
                              : colors.bubbleOther,
                          borderColor: isSelected
                            ? colors.primary
                            : isMine
                              ? darkMode
                                ? '#2C4E7E'
                                : '#CBD9F0'
                              : colors.border,
                          borderWidth: 1,
                          opacity: item.localStatus === 'pending' ? 0.85 : 1,
                        },
                      ]}
                    >
                      {!isMine &&
                        !groupedWithPrev &&
                        conversation?.type !== 'DIRECT' &&
                        conversation?.type !== 'SELF' && (
                          <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primary, marginBottom: 2 }}>
                            {item.sender.displayName}
                          </Text>
                        )}

                      {item.forwardedFrom && (
                        <Text style={{ fontSize: 11, fontStyle: 'italic', color: colors.muted, marginBottom: 4 }}>
                          Forwarded from {item.forwardedFrom.senderDisplayName}
                        </Text>
                      )}

                      {item.replyTo && (
                        <View
                          style={{
                            borderLeftWidth: 2,
                            borderLeftColor: colors.primary,
                            paddingLeft: 8,
                            marginBottom: 4,
                          }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primary }}>
                            {item.replyTo.senderDisplayName}
                          </Text>
                          <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted }}>
                            {item.replyTo.body}
                          </Text>
                        </View>
                      )}

                      {item.deletedAt ? (
                        <Text style={{ color: colors.muted, fontSize: 14, fontStyle: 'italic' }}>
                          Message deleted
                        </Text>
                      ) : (
                        <>
                          {Boolean(item.body) && (
                            <Text selectable style={{ color: isSelected ? colors.text : isMine ? colors.bubbleMineText : colors.bubbleOtherText, fontSize: 15, lineHeight: 21 }}>
                              {item.body}
                            </Text>
                          )}

                          {item.poll && (
                            <View style={{ marginTop: 8, gap: 6, minWidth: 220 }}>
                              <Text style={{ fontWeight: '700', fontSize: 14, color: isMine ? colors.bubbleMineText : colors.text }}>
                                {item.poll.question}
                              </Text>
                              {item.poll.options.map((opt) => {
                                const total = Math.max(1, item.poll!.totalVotes);
                                const pct = Math.round((opt.voteCount / total) * 100);
                                return (
                                  <Pressable
                                    key={opt.id}
                                    onPress={async () => {
                                      await mobileFetch(`/api/v1/conversations/polls/${item.poll!.id}/vote`, {
                                        method: 'POST',
                                        body: JSON.stringify({ optionId: opt.id }),
                                      });
                                      await queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
                                    }}
                                    style={{
                                      borderRadius: 10,
                                      borderWidth: 1,
                                      borderColor: opt.hasVoted ? colors.primary : colors.border,
                                      backgroundColor: opt.hasVoted ? colors.primarySoft : colors.surface,
                                      paddingHorizontal: 10,
                                      paddingVertical: 8,
                                    }}
                                  >
                                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                                      <Text style={{ color: colors.text, fontSize: 13, fontWeight: opt.hasVoted ? '700' : '500' }}>
                                        {opt.hasVoted ? '✓ ' : ''}{opt.text}
                                      </Text>
                                      <Text style={{ color: colors.muted, fontSize: 11 }}>
                                        {opt.voteCount} ({pct}%)
                                      </Text>
                                    </View>
                                  </Pressable>
                                );
                              })}
                            </View>
                          )}

                          {item.attachments.map((att) => (
                            <MobileAttachmentCard
                              key={att.id}
                              attachment={att}
                              communityId={conversation?.communityId ?? communityId}
                              invertedBubble={isMine}
                              isSender={isMine}
                            />
                          ))}
                        </>
                      )}

                      {item.reactions.length > 0 && (
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                          {item.reactions.map((r) => (
                            <Pressable
                              key={r.emoji}
                              onPress={async () => {
                                await mobileFetch(`/api/v1/conversations/messages/${item.id}/reactions`, {
                                  method: 'POST',
                                  body: JSON.stringify({ emoji: r.emoji }),
                                });
                                await queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
                              }}
                              style={{
                                borderRadius: 999,
                                paddingHorizontal: 8,
                                paddingVertical: 2,
                                borderWidth: 1,
                                borderColor: colors.border,
                                backgroundColor: colors.surface,
                              }}
                            >
                              <Text style={{ fontSize: 12, color: colors.text }}>
                                {r.emoji} {r.count}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      )}

                      <View style={styles.metaRow}>
                        {item.pinnedAt && (
                          <Ionicons name="pin" size={11} color={colors.primary} style={{ marginRight: 4 }} />
                        )}
                        {item.editedAt && !item.deletedAt && (
                          <Text style={{ fontSize: 11, color: colors.muted, marginRight: 4 }}>
                            edited
                          </Text>
                        )}
                        <Text style={{ fontSize: 11, color: colors.muted }}>
                          {new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </Text>
                        {isMine && (
                          item.localStatus === 'failed' ? (
                            <Text style={{ fontSize: 11, color: colors.danger, fontWeight: '700' }}> · Failed (Tap to retry)</Text>
                          ) : item.localStatus === 'pending' ? (
                            <Ionicons name="time-outline" size={12} color={colors.muted} style={{ marginLeft: 3 }} />
                          ) : (
                            <Text style={{ fontSize: 11, fontWeight: '700', color: item.receipts.readCount > 0 ? colors.primary : colors.muted }}>
                              {item.receipts.readCount > 0 || item.receipts.deliveredCount > 0 ? ' ✓✓' : ' ✓'}
                            </Text>
                          )
                        )}
                      </View>
                    </Pressable>
                  </View>
                );
              }}
            />

            {isScrolledUp && (
              <Pressable
                onPress={() => flatListRef.current?.scrollToOffset({ offset: 0, animated: true })}
                accessibilityLabel="Scroll to latest message"
                style={{
                  position: 'absolute',
                  right: 16,
                  bottom: 14,
                  width: 42,
                  height: 42,
                  borderRadius: 21,
                  backgroundColor: colors.surface,
                  borderWidth: 1,
                  borderColor: colors.border,
                  alignItems: 'center',
                  justifyContent: 'center',
                  elevation: 3,
                }}
              >
                <Ionicons name="chevron-down" size={22} color={colors.text} />
              </Pressable>
            )}
          </View>
        )}

        {stagedAttachments.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{
              backgroundColor: colors.surface,
              borderTopWidth: 1,
              borderTopColor: colors.border,
              maxHeight: 112,
            }}
            contentContainerStyle={{ paddingHorizontal: 10, paddingVertical: 8, gap: 8, alignItems: 'center' }}
          >
            {stagedAttachments.map((att) => (
              <View
                key={att.localId}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  padding: 7,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: att.status === 'failed' ? colors.danger : colors.border,
                  backgroundColor: colors.subtle,
                  maxWidth: 268,
                }}
              >
                {att.kind === 'image' ? (
                  <Image
                    source={{ uri: att.uri }}
                    style={{ width: 52, height: 52, borderRadius: 8, backgroundColor: colors.border, flexShrink: 0 }}
                    resizeMode="cover"
                  />
                ) : (
                  <View
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 8,
                      backgroundColor: colors.primarySoft,
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Ionicons
                      name={att.kind === 'video' ? 'videocam-outline' : 'document-text-outline'}
                      size={22}
                      color={colors.primary}
                    />
                  </View>
                )}
                <View style={{ flex: 1, minWidth: 96, flexShrink: 1 }}>
                  <Text numberOfLines={2} style={{ color: colors.text, fontSize: 12, fontWeight: '700' }}>
                    {att.fileName}
                  </Text>
                  <Text
                    numberOfLines={2}
                    style={{ color: att.status === 'failed' ? colors.danger : colors.muted, fontSize: 11 }}
                  >
                    {att.status === 'uploading'
                      ? `Uploading ${att.progress ?? 0}%`
                      : att.status === 'uploaded'
                        ? 'Uploaded · Tap Send'
                        : att.status === 'failed'
                          ? att.error ?? 'Upload failed'
                          : att.sizeBytes
                            ? `${formatFileSizeLabel(att.sizeBytes)} · Ready`
                            : 'Ready to send'}
                  </Text>
                  {att.status === 'failed' &&
                    att.errorCode !== 'UNSUPPORTED_FILE_TYPE' &&
                    att.errorCode !== 'FILE_TOO_LARGE' &&
                    att.errorCode !== 'EMPTY_FILE' && (
                    <Pressable
                      onPress={() => void retrySingleStagedAttachment(att.localId)}
                      style={{ marginTop: 3, alignSelf: 'flex-start' }}
                      accessibilityLabel={`Retry ${att.fileName}`}
                    >
                      <Text style={{ color: colors.primary, fontSize: 11.5, fontWeight: '700' }}>Retry Upload</Text>
                    </Pressable>
                  )}
                </View>
                <Pressable
                  onPress={() => {
                    if (att.status === 'uploading' && uploadAbortRef.current) {
                      uploadAbortRef.current.abort();
                    }
                    if (att.preparedFile?.tempCacheUri) {
                      void FileSystem.deleteAsync(att.preparedFile.tempCacheUri, { idempotent: true }).catch(() => undefined);
                    }
                    setStagedAttachments((prev) => prev.filter((s) => s.localId !== att.localId));
                  }}
                  hitSlop={8}
                  accessibilityLabel={`Remove ${att.fileName}`}
                  style={{ padding: 4 }}
                >
                  <Ionicons name="close-circle" size={20} color={colors.muted} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        )}

        {(replyTo || editingMsg || uploadProgress !== null) && (
          <View style={[styles.banner, { backgroundColor: colors.surface, borderTopColor: colors.border }]}>
            <Text numberOfLines={1} style={{ flex: 1, fontSize: 13, color: colors.text }}>
              {uploadProgress !== null
                ? `Uploading file... ${uploadProgress}%`
                : editingMsg
                  ? `Editing: ${editingMsg.body}`
                  : `Replying to ${replyTo?.sender.displayName}: ${replyTo?.body}`}
            </Text>
            <Pressable
              onPress={() => {
                if (uploadAbortRef.current) uploadAbortRef.current.abort();
                setReplyTo(null);
                setEditingMsg(null);
              }}
              style={{ padding: 6 }}
            >
              <Text style={{ color: colors.danger, fontSize: 13, fontWeight: '700' }}>
                {uploadProgress !== null ? 'Cancel Upload' : 'Cancel'}
              </Text>
            </Pressable>
          </View>
        )}

        {showEmojiPicker && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border, maxHeight: 48 }}
            contentContainerStyle={{ paddingHorizontal: 10, alignItems: 'center', gap: 6 }}
          >
            {EMOJI_PALETTE.map((em) => (
              <Pressable
                key={em}
                onPress={() => {
                  const next = `${draft}${em}`;
                  setDraft(next);
                  syncDraft(next);
                }}
                style={{ paddingHorizontal: 8, paddingVertical: 6 }}
              >
                <Text style={{ fontSize: 22 }}>{em}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}

        {!canPost ? (
          <View
            style={{
              backgroundColor: colors.surface,
              borderTopWidth: 1,
              borderTopColor: colors.border,
              padding: 14,
              alignItems: 'center',
            }}
          >
            <Text style={{ color: colors.muted, fontSize: 13, fontWeight: '600' }}>
              Only group administrators can send messages in this group.
            </Text>
          </View>
        ) : recordingVoice ? (
          <VoiceRecorderBar
            onCancel={() => setRecordingVoice(false)}
            onSendVoice={async (file) => {
              setRecordingVoice(false);
              await uploadAndSendMedia({ ...file, isVoiceNote: true });
            }}
          />
        ) : (
          <View style={[styles.composer, { backgroundColor: colors.surface, borderTopColor: colors.border }]}>
            <Pressable
              onPress={() => setShowEmojiPicker((v) => !v)}
              style={styles.iconBtn}
              accessibilityLabel="Toggle Emoji"
            >
              <Ionicons name={showEmojiPicker ? 'keypad-outline' : 'happy-outline'} size={22} color={colors.muted} />
            </Pressable>
            <Pressable
              onPress={() => setShowAttachMenu(true)}
              disabled={uploadProgress !== null}
              style={styles.iconBtn}
              accessibilityLabel="Attach media or document"
            >
              <Ionicons name="add-circle-outline" size={24} color={colors.muted} />
            </Pressable>
            <TextInput
              value={draft}
              onChangeText={(txt) => {
                setDraft(txt);
                syncDraft(txt);
                if (typingStopTimerRef.current) {
                  clearTimeout(typingStopTimerRef.current);
                  typingStopTimerRef.current = null;
                }
                if (!txt.trim()) {
                  lastTypingSentAtRef.current = 0;
                  getMobileSocket()?.emit('typing:stop', { conversationId: id });
                  return;
                }
                const now = Date.now();
                if (now - lastTypingSentAtRef.current > 1400) {
                  lastTypingSentAtRef.current = now;
                  getMobileSocket()?.emit('typing:start', { conversationId: id });
                }
                typingStopTimerRef.current = setTimeout(() => {
                  lastTypingSentAtRef.current = 0;
                  getMobileSocket()?.emit('typing:stop', { conversationId: id });
                }, 2400);
              }}
              multiline
              placeholder={
                editingMsg
                  ? 'Edit message...'
                  : stagedAttachments.length > 0
                    ? 'Add a caption (optional)...'
                    : 'Message...'
              }
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, backgroundColor: colors.subtle }]}
            />
            {draft.trim() || editingMsg || stagedAttachments.length > 0 ? (
              <Pressable
                onPress={() => void handleSendComposer()}
                disabled={uploadProgress !== null}
                style={[
                  styles.sendBtn,
                  { backgroundColor: colors.primary, opacity: uploadProgress !== null ? 0.65 : 1 },
                ]}
                accessibilityLabel="Send message"
              >
                <Ionicons name={editingMsg ? 'checkmark' : 'send'} size={18} color="#FFF" />
              </Pressable>
            ) : (
              <Pressable
                onPress={() => setRecordingVoice(true)}
                disabled={uploadProgress !== null}
                style={[styles.sendBtn, { backgroundColor: colors.primary }]}
                accessibilityLabel="Record Voice Message"
              >
                <Ionicons name="mic" size={20} color="#FFF" />
              </Pressable>
            )}
          </View>
        )}
      </KeyboardAvoidingView>

      {/* Attachment Picker Sheet */}
      <Modal visible={showAttachMenu} transparent animationType="slide" onRequestClose={() => setShowAttachMenu(false)}>
        <Pressable style={styles.backdrop} onPress={() => setShowAttachMenu(false)}>
          <View style={[styles.sheetCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 17, marginBottom: 6 }}>
              Share in Chat
            </Text>
            <Pressable onPress={() => void handlePickGallery()} style={[styles.sheetAction, { borderColor: colors.border }]}>
              <Ionicons name="images-outline" size={20} color={colors.primary} />
              <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>Photo &amp; Video Gallery</Text>
            </Pressable>
            <Pressable onPress={() => void handleCaptureCamera()} style={[styles.sheetAction, { borderColor: colors.border }]}>
              <Ionicons name="camera-outline" size={20} color={colors.primary} />
              <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>Camera</Text>
            </Pressable>
            <Pressable onPress={() => void handlePickDocument()} style={[styles.sheetAction, { borderColor: colors.border }]}>
              <Ionicons name="document-outline" size={20} color={colors.primary} />
              <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>Document / PDF</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setShowAttachMenu(false);
                setShowPollModal(true);
              }}
              style={[styles.sheetAction, { borderColor: colors.border }]}
            >
              <Ionicons name="bar-chart-outline" size={20} color={colors.primary} />
              <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>Create Poll</Text>
            </Pressable>
            <Pressable onPress={() => setShowAttachMenu(false)} style={{ alignItems: 'center', paddingVertical: 12 }}>
              <Text style={{ color: colors.muted, fontWeight: '700' }}>Cancel</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {/* Message Long-Press Action Sheet */}
      <Modal visible={Boolean(actionTarget)} transparent animationType="slide" onRequestClose={() => setActionTarget(null)}>
        <Pressable style={styles.backdrop} onPress={() => setActionTarget(null)}>
          <View style={[styles.sheetCard, { backgroundColor: colors.surface, borderColor: colors.border, maxHeight: '85%' }]}>
            {actionTarget && (
              <ScrollView>
                <View style={{ flexDirection: 'row', justifyContent: 'space-around', paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                  {QUICK_REACTIONS.map((emoji) => (
                    <Pressable
                      key={emoji}
                      onPress={async () => {
                        await mobileFetch(`/api/v1/conversations/messages/${actionTarget.id}/reactions`, {
                          method: 'POST',
                          body: JSON.stringify({ emoji }),
                        });
                        setActionTarget(null);
                        await queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
                      }}
                      style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: colors.subtle, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Text style={{ fontSize: 20 }}>{emoji}</Text>
                    </Pressable>
                  ))}
                </View>

                <Pressable
                  onPress={() => {
                    setReplyTo(actionTarget);
                    setEditingMsg(null);
                    setActionTarget(null);
                  }}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="return-up-back-outline" size={20} color={colors.text} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>Reply</Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setThreadRoot(actionTarget);
                    setActionTarget(null);
                  }}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="chatbox-ellipses-outline" size={20} color={colors.text} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>View Thread</Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setForwardTargets([actionTarget]);
                    setActionTarget(null);
                  }}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="arrow-redo-outline" size={20} color={colors.text} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>Forward</Text>
                </Pressable>

                {Boolean(actionTarget.body) && (
                  <Pressable
                    onPress={async () => {
                      const msgText = actionTarget.body;
                      setActionTarget(null);
                      await Clipboard.setStringAsync(msgText);
                      showToast('Message copied to clipboard');
                    }}
                    style={[styles.sheetAction, { borderColor: colors.border }]}
                  >
                    <Ionicons name="copy-outline" size={20} color={colors.text} />
                    <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>Copy Text</Text>
                  </Pressable>
                )}

                <Pressable
                  onPress={() => {
                    toggleSelection(actionTarget.id);
                    setActionTarget(null);
                  }}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="checkbox-outline" size={20} color={colors.text} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>Select Multiple</Text>
                </Pressable>

                <Pressable
                  onPress={async () => {
                    await mobileFetch(`/api/v1/conversations/messages/${actionTarget.id}/pin`, {
                      method: actionTarget.pinnedAt ? 'DELETE' : 'POST',
                      ...(actionTarget.pinnedAt ? {} : { body: JSON.stringify({}) }),
                    });
                    setActionTarget(null);
                    await queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
                  }}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="pin-outline" size={20} color={colors.text} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                    {actionTarget.pinnedAt ? 'Unpin Message' : 'Pin Message'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={async () => {
                    const isSaved = bookmarkedIds.has(actionTarget.id);
                    await mobileFetch(`/api/v1/bookmarks/${actionTarget.id}`, {
                      method: isSaved ? 'DELETE' : 'POST',
                      ...(isSaved ? {} : { body: JSON.stringify({}) }),
                    });
                    setBookmarkedIds((prev) => {
                      const next = new Set(prev);
                      if (isSaved) next.delete(actionTarget.id);
                      else next.add(actionTarget.id);
                      return next;
                    });
                    setActionTarget(null);
                    showToast(isSaved ? 'Bookmark removed' : 'Saved to Bookmarks');
                  }}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name={bookmarkedIds.has(actionTarget.id) ? 'bookmark' : 'bookmark-outline'} size={20} color={colors.text} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                    {bookmarkedIds.has(actionTarget.id) ? 'Remove Bookmark' : 'Bookmark'}
                  </Text>
                </Pressable>

                {(conversation?.type === 'CHANNEL' || Boolean(conversation?.communityId)) ? (
                  <Pressable
                    onPress={() => {
                      setKnowledgeTarget(actionTarget);
                      setActionTarget(null);
                    }}
                    style={[styles.sheetAction, { borderColor: colors.border }]}
                  >
                    <Ionicons name="bulb-outline" size={20} color={colors.primary} />
                    <Text style={{ color: colors.primary, fontSize: 15, fontWeight: '600' }}>Save to Study Library</Text>
                  </Pressable>
                ) : null}

                <Pressable onPress={() => void openMessageInfo(actionTarget)} style={[styles.sheetAction, { borderColor: colors.border }]}>
                  <Ionicons name="information-circle-outline" size={20} color={colors.text} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>Message Info</Text>
                </Pressable>

                {actionTarget.senderId === user?.id && !actionTarget.deletedAt && (
                  <Pressable
                    onPress={() => {
                      setEditingMsg(actionTarget);
                      setReplyTo(null);
                      setDraft(actionTarget.body);
                      setActionTarget(null);
                    }}
                    style={[styles.sheetAction, { borderColor: colors.border }]}
                  >
                    <Ionicons name="create-outline" size={20} color={colors.text} />
                    <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>Edit Message</Text>
                  </Pressable>
                )}

                {actionTarget.senderId !== user?.id && (
                  <Pressable
                    onPress={() => {
                      setReportTarget(actionTarget);
                      setActionTarget(null);
                    }}
                    style={[styles.sheetAction, { borderColor: colors.border }]}
                  >
                    <Ionicons name="flag-outline" size={20} color={colors.warning} />
                    <Text style={{ color: colors.warning, fontSize: 15, fontWeight: '600' }}>Report Message</Text>
                  </Pressable>
                )}

                <Pressable
                  onPress={() => {
                    const target = actionTarget;
                    setActionTarget(null);
                    Alert.alert('Delete Message', 'Delete this message for yourself?', [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Delete for Me',
                        style: 'destructive',
                        onPress: () => {
                          void mobileFetch(`/api/v1/conversations/messages/${target.id}?scope=me`, {
                            method: 'DELETE',
                          }).then(() => queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] }));
                        },
                      },
                    ]);
                  }}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="trash-outline" size={20} color={colors.warning} />
                  <Text style={{ color: colors.warning, fontSize: 15, fontWeight: '600' }}>Delete for Me</Text>
                </Pressable>

                {(actionTarget.senderId === user?.id || isGroupAdmin) && !actionTarget.deletedAt && (
                  <Pressable
                    onPress={() => {
                      const target = actionTarget;
                      setActionTarget(null);
                      Alert.alert('Delete for Everyone', 'Remove this message for all participants?', [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Delete for Everyone',
                          style: 'destructive',
                          onPress: () => {
                            void mobileFetch(`/api/v1/conversations/messages/${target.id}?scope=everyone`, {
                              method: 'DELETE',
                            }).then(() => queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] }));
                          },
                        },
                      ]);
                    }}
                    style={[styles.sheetAction, { borderColor: colors.border }]}
                  >
                    <Ionicons name="trash" size={20} color={colors.danger} />
                    <Text style={{ color: colors.danger, fontSize: 15, fontWeight: '600' }}>Delete for Everyone</Text>
                  </Pressable>
                )}
              </ScrollView>
            )}
          </View>
        </Pressable>
      </Modal>

      {/* Poll Modal */}
      <Modal visible={showPollModal} transparent animationType="fade" onRequestClose={() => setShowPollModal(false)}>
        <View style={styles.centerBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 18 }}>Create Poll</Text>
            <TextInput
              value={pollQuestion}
              onChangeText={setPollQuestion}
              placeholder="Poll question..."
              placeholderTextColor={colors.muted}
              style={[styles.modalInput, { color: colors.text, borderColor: colors.border }]}
            />
            {pollOptions.map((opt, idx) => (
              <TextInput
                key={idx}
                value={opt}
                onChangeText={(txt) =>
                  setPollOptions((prev) => prev.map((v, i) => (i === idx ? txt : v)))
                }
                placeholder={`Option ${idx + 1}`}
                placeholderTextColor={colors.muted}
                style={[styles.modalInput, { color: colors.text, borderColor: colors.border }]}
              />
            ))}
            {pollOptions.length < 5 && (
              <Pressable onPress={() => setPollOptions((p) => [...p, ''])} style={{ paddingVertical: 6 }}>
                <Text style={{ color: colors.primary, fontWeight: '600', fontSize: 14 }}>+ Add Option</Text>
              </Pressable>
            )}
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10 }}>
              <Pressable onPress={() => setShowPollModal(false)} style={{ padding: 12 }}>
                <Text style={{ color: colors.muted, fontWeight: '600', fontSize: 15 }}>Cancel</Text>
              </Pressable>
              <Pressable onPress={() => void handleCreatePoll()} style={{ backgroundColor: colors.primary, borderRadius: 10, paddingHorizontal: 18, paddingVertical: 12 }}>
                <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>Post Poll</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Forward Modal (Single & Bulk) */}
      <Modal visible={forwardTargets.length > 0} transparent animationType="slide" onRequestClose={() => setForwardTargets([])}>
        <Pressable style={styles.backdrop} onPress={() => setForwardTargets([])}>
          <View style={[styles.sheetCard, { backgroundColor: colors.surface, borderColor: colors.border, maxHeight: '70%' }]}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 18, marginBottom: 8 }}>
              Forward {forwardTargets.length > 1 ? `${forwardTargets.length} Messages` : 'Message'} To
            </Text>
            <ScrollView>
              {(conversationsQuery.data?.conversations ?? []).map((c) => {
                const label =
                  c.type === 'SELF'
                    ? 'Saved Messages'
                    : c.type === 'DIRECT'
                      ? c.participants.find((p) => p.userId !== user?.id)?.user.displayName ?? 'Direct Chat'
                      : c.title ?? 'Group';
                return (
                  <Pressable
                    key={c.id}
                    onPress={async () => {
                      const ids = forwardTargets.map((m) => m.id);
                      if (ids.length > 1) {
                        await mobileFetch('/api/v1/conversations/messages/bulk-forward', {
                          method: 'POST',
                          body: JSON.stringify({ messageIds: ids, targetConversationId: c.id }),
                        });
                      } else if (ids[0]) {
                        await mobileFetch(`/api/v1/conversations/messages/${ids[0]}/forward`, {
                          method: 'POST',
                          body: JSON.stringify({ targetConversationId: c.id }),
                        });
                      }
                      setForwardTargets([]);
                      setSelectedIds(new Set());
                      showToast(`Forwarded to ${label}`);
                    }}
                    style={[styles.sheetAction, { borderColor: colors.border }]}
                  >
                    <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>{label}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>

      {/* Message Info Modal */}
      <Modal visible={Boolean(infoTarget)} transparent animationType="fade" onRequestClose={() => setInfoTarget(null)}>
        <Pressable style={styles.centerBackdrop} onPress={() => setInfoTarget(null)}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 18 }}>Message Info</Text>
            {infoTarget?.loading ? (
              <ActivityIndicator color={colors.primary} />
            ) : (
              <>
                <Text style={{ color: colors.muted, fontSize: 13 }}>
                  Sent {infoTarget?.info?.sentAt ? new Date(infoTarget.info.sentAt).toLocaleString() : 'Recently'}
                </Text>
                {(infoTarget?.info?.recipients ?? []).length === 0 ? (
                  <Text style={{ color: colors.muted, fontSize: 13 }}>No receipt details yet.</Text>
                ) : (
                  (infoTarget?.info?.recipients ?? []).map((rec) => (
                    <View key={rec.user.id} style={{ paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                      <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>{rec.user.displayName}</Text>
                      <Text style={{ color: colors.muted, fontSize: 12 }}>
                        {rec.readAt
                          ? `Read · ${new Date(rec.readAt).toLocaleString()}`
                          : rec.deliveredAt
                            ? `Delivered · ${new Date(rec.deliveredAt).toLocaleString()}`
                            : 'Sent'}
                      </Text>
                    </View>
                  ))
                )}
              </>
            )}
          </View>
        </Pressable>
      </Modal>

      {/* Thread Replies Modal */}
      <Modal visible={Boolean(threadRoot)} transparent animationType="slide" onRequestClose={() => setThreadRoot(null)}>
        <Pressable style={styles.backdrop} onPress={() => setThreadRoot(null)}>
          <View style={[styles.sheetCard, { backgroundColor: colors.surface, borderColor: colors.border, maxHeight: '75%' }]}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 18, marginBottom: 8 }}>Thread</Text>
            {threadRoot && (
              <View style={{ padding: 10, borderRadius: 10, backgroundColor: colors.subtle, marginBottom: 8 }}>
                <Text style={{ fontWeight: '700', color: colors.primary, fontSize: 13 }}>{threadRoot.sender.displayName}</Text>
                <Text style={{ color: colors.text, fontSize: 14 }}>{threadRoot.body}</Text>
              </View>
            )}
            <ScrollView contentContainerStyle={{ gap: 8 }}>
              {threadQuery.isLoading ? (
                <ActivityIndicator color={colors.primary} />
              ) : (threadQuery.data?.replies ?? []).length === 0 ? (
                <Text style={{ color: colors.muted, fontSize: 13 }}>No replies in this thread yet.</Text>
              ) : (
                (threadQuery.data?.replies ?? []).map((rep) => (
                  <View key={rep.id} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                    <Text style={{ fontWeight: '700', color: colors.text, fontSize: 13 }}>{rep.sender.displayName}</Text>
                    <Text style={{ color: colors.text, fontSize: 14 }}>{rep.body}</Text>
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>

      {/* Report Modal */}
      <Modal visible={Boolean(reportTarget)} transparent animationType="fade" onRequestClose={() => setReportTarget(null)}>
        <View style={styles.centerBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 18 }}>Report Message</Text>
            <TextInput
              value={reportReason}
              onChangeText={setReportReason}
              placeholder="Reason..."
              placeholderTextColor={colors.muted}
              style={[styles.modalInput, { color: colors.text, borderColor: colors.border }]}
            />
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10 }}>
              <Pressable onPress={() => setReportTarget(null)} style={{ padding: 10 }}>
                <Text style={{ color: colors.muted, fontWeight: '600' }}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={async () => {
                  if (!reportTarget) return;
                  await mobileFetch('/api/v1/reports', {
                    method: 'POST',
                    body: JSON.stringify({
                      targetType: 'MESSAGE',
                      targetMessageId: reportTarget.id,
                      reason: reportReason.trim() || 'Inappropriate content',
                    }),
                  });
                  setReportTarget(null);
                  showToast('Report submitted');
                }}
                style={{ backgroundColor: colors.danger, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 }}
              >
                <Text style={{ color: '#FFF', fontWeight: '700' }}>Submit Report</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <SaveKnowledgeSheet
        visible={Boolean(knowledgeTarget)}
        message={knowledgeTarget}
        communities={communitiesQuery.data?.communities ?? []}
        defaultCommunityId={communityId ?? conversation?.communityId}
        defaultConversationId={id}
        isPrivateSource={conversation?.type === 'DIRECT' || conversation?.type === 'GROUP'}
        onClose={() => setKnowledgeTarget(null)}
      />

      {/* Unified Group Info & Contact Info Sheet */}
      <ConversationInfoSheet
        visible={showInfoSheet}
        conversation={conversation}
        onClose={() => setShowInfoSheet(false)}
        onOpenSearch={() => setShowSearchBar(true)}
        onConversationCleared={() => void queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] })}
        onConversationDeleted={() => router.replace('/(tabs)/chats')}
        onOpenDirectWithUser={async (targetUserId) => {
          const res = await mobileFetch<{ conversation: ConversationDTO }>('/api/v1/conversations/direct', {
            method: 'POST',
            body: JSON.stringify({ targetUserId }),
          });
          router.replace({ pathname: '/chat/[id]', params: { id: res.conversation.id } });
        }}
      />
    </>
  );

  if (embedded) {
    return <View style={[styles.container, { backgroundColor: colors.background }]}>{content}</View>;
  }

  return (
    <SafeAreaView edges={['bottom']} style={[styles.container, { backgroundColor: colors.background }]}>
      {content}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  bubble: { maxWidth: '84%', borderRadius: 16, paddingHorizontal: 13, paddingVertical: 9 },
  metaRow: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', marginTop: 4 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderTopWidth: 1,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderTopWidth: 1,
  },
  iconBtn: { width: 40, height: 42, alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 42,
    maxHeight: 112,
    fontSize: 15,
  },
  sendBtn: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  backdrop: { flex: 1, backgroundColor: 'rgba(24,24,27,0.55)', justifyContent: 'flex-end' },
  sheetCard: { borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, padding: 16, gap: 4 },
  sheetAction: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, borderBottomWidth: 1 },
  centerBackdrop: { flex: 1, backgroundColor: 'rgba(24,24,27,0.55)', justifyContent: 'center', padding: 20 },
  modalCard: { borderRadius: 18, borderWidth: 1, padding: 18, gap: 10 },
  modalInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 46, fontSize: 15 },
});
