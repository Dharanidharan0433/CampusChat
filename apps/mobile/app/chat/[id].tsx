import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { Ionicons } from '@expo/vector-icons';
import type { CommunityDTO, ContactDTO, ConversationDTO, GroupInviteDTO, MessageDTO } from '@mca/shared';
import { MobileAttachmentCard } from '../../src/components/MobileAttachmentCard';
import { SaveKnowledgeSheet } from '../../src/components/SaveKnowledgeSheet';
import { mobileFetch, MobileApiError, resolveMobileFileUrl, uploadMobileFile } from '../../src/lib/api';
import {
  enqueueOutboundMessage,
  listOutboundMessages,
  loadCachedMessages,
  loadLocalDraft,
  removeOutboundMessage,
  saveCachedMessages,
  saveLocalDraft,
  type QueuedOutboundMessage,
} from '../../src/lib/offlineDb';
import { connectMobileSocket, getMobileSocket } from '../../src/lib/socket';
import { useMobileStore } from '../../src/stores/useMobileStore';

const QUICK_REACTIONS = ['👍', '❤️', '🔥', '💡', '✅'];

interface MessageInfoPayload {
  messageId: string;
  sentAt: string;
  editedAt: string | null;
  recipients: Array<{
    user: { id: string; displayName: string; username: string };
    deliveredAt: string | null;
    readAt: string | null;
  }>;
}

function makeClientTempId(): string {
  return `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function formatDateHeading(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

export default function ChatDetailScreen() {
  const { id, title, communityId } = useLocalSearchParams<{
    id: string;
    title?: string;
    communityId?: string;
  }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, colors, typingByConv } = useMobileStore();

  const [draft, setDraft] = useState('');
  const [cachedMsgs, setCachedMsgs] = useState<MessageDTO[]>([]);
  const [olderMsgs, setOlderMsgs] = useState<MessageDTO[]>([]);
  const [queuedMsgs, setQueuedMsgs] = useState<QueuedOutboundMessage[]>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const [replyTo, setReplyTo] = useState<MessageDTO | null>(null);
  const [editingMsg, setEditingMsg] = useState<MessageDTO | null>(null);
  const [actionTarget, setActionTarget] = useState<MessageDTO | null>(null);
  const [knowledgeTarget, setKnowledgeTarget] = useState<MessageDTO | null>(null);
  const [forwardTarget, setForwardTarget] = useState<MessageDTO | null>(null);
  const [infoTarget, setInfoTarget] = useState<{ msg: MessageDTO; info: MessageInfoPayload | null; loading: boolean } | null>(null);

  const [showPollModal, setShowPollModal] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);

  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [showGroupInfo, setShowGroupInfo] = useState(false);
  const [groupTitleEdit, setGroupTitleEdit] = useState('');
  const [groupDescEdit, setGroupDescEdit] = useState('');
  const [groupAddSearch, setGroupAddSearch] = useState('');
  const [groupBusy, setGroupBusy] = useState(false);

  const communitiesQuery = useQuery({
    queryKey: ['mobile-communities'],
    queryFn: () => mobileFetch<{ communities: CommunityDTO[] }>('/api/v1/communities'),
  });

  const conversationsQuery = useQuery({
    queryKey: ['mobile-conversations'],
    queryFn: () => mobileFetch<{ conversations: ConversationDTO[] }>('/api/v1/conversations'),
  });

  const messagesQuery = useQuery({
    queryKey: ['mobile-messages', id],
    queryFn: async () => {
      const res = await mobileFetch<{ conversation: ConversationDTO; messages: MessageDTO[] }>(
        `/api/v1/conversations/${id}/messages`,
      );
      setOlderMsgs([]);
      void saveCachedMessages(id, res.messages).catch(() => undefined);
      return res;
    },
    enabled: Boolean(id),
  });

  const refreshQueue = useCallback(async () => {
    if (!id) return;
    const all = await listOutboundMessages().catch(() => []);
    setQueuedMsgs(all.filter((q) => q.conversationId === id));
  }, [id]);

  const baseMessages = messagesQuery.data?.messages ?? cachedMsgs;
  const messages = useMemo(
    () => [...olderMsgs, ...baseMessages.filter((m) => !olderMsgs.some((o) => o.id === m.id))],
    [baseMessages, olderMsgs],
  );
  const reversedMessages = useMemo(() => [...messages].reverse(), [messages]);
  const conversation = messagesQuery.data?.conversation;
  const typingUsers = (id ? typingByConv[id] ?? [] : []).filter((t) => t.userId !== user?.id);

  const isGroup = conversation?.type === 'GROUP';
  const isGroupAdmin = Boolean(
    isGroup && conversation?.participants.some((p) => p.userId === user?.id && p.role === 'ADMIN'),
  );
  const isGroupOwner = Boolean(isGroup && conversation?.ownerId && conversation.ownerId === user?.id);

  const groupContactsQuery = useQuery({
    queryKey: ['mobile-contacts'],
    queryFn: () => mobileFetch<{ contacts: ContactDTO[] }>('/api/v1/contacts'),
    enabled: showGroupInfo && isGroupAdmin,
  });

  const groupInvitesQuery = useQuery({
    queryKey: ['mobile-group-invites', id],
    queryFn: () => mobileFetch<{ invites: GroupInviteDTO[] }>(`/api/v1/conversations/${id}/invites`),
    enabled: showGroupInfo && isGroupAdmin && Boolean(id),
  });

  useEffect(() => {
    if (!id) return;
    void loadCachedMessages(id).then(setCachedMsgs).catch(() => undefined);
    void listOutboundMessages()
      .then((all) => setQueuedMsgs(all.filter((q) => q.conversationId === id)))
      .catch(() => undefined);
    void loadLocalDraft(id).then((saved) => {
      if (saved) setDraft(saved);
    }).catch(() => undefined);

    let active = true;
    let cleanupListeners: (() => void) | undefined;
    (async () => {
      const socket = await connectMobileSocket(user?.id);
      if (!active || !socket) return;
      socket.emit('conversation:join', { conversationId: id });
      void mobileFetch(`/api/v1/conversations/${id}/read`, {
        method: 'POST',
        body: JSON.stringify({}),
      }).catch(() => undefined);

      const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
        void queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
      };
      const onMessageNew = (payload: { message: MessageDTO }) => {
        if (payload.message.conversationId !== id) return;
        if (payload.message.senderId !== user?.id) {
          socket.emit('message:delivered', {
            conversationId: id,
            messageIds: [payload.message.id],
          });
          void mobileFetch(`/api/v1/conversations/${id}/read`, {
            method: 'POST',
            body: JSON.stringify({}),
          }).catch(() => undefined);
        }
        refresh();
      };
      const onMessageUpdated = (payload: { message: MessageDTO }) => {
        if (payload.message.conversationId === id) refresh();
      };
      const onConvEvent = (payload: { conversationId: string }) => {
        if (payload.conversationId === id) refresh();
      };
      socket.on('message:new', onMessageNew);
      socket.on('message:updated', onMessageUpdated);
      socket.on('message:deleted', onConvEvent);
      socket.on('message:hidden', onConvEvent);
      socket.on('reaction:update', onConvEvent);
      socket.on('poll:updated', onConvEvent);
      socket.on('conversation:cleared', onConvEvent);
      socket.on('receipt:update', onConvEvent);

      cleanupListeners = () => {
        socket.off('message:new', onMessageNew);
        socket.off('message:updated', onMessageUpdated);
        socket.off('message:deleted', onConvEvent);
        socket.off('message:hidden', onConvEvent);
        socket.off('reaction:update', onConvEvent);
        socket.off('poll:updated', onConvEvent);
        socket.off('conversation:cleared', onConvEvent);
        socket.off('receipt:update', onConvEvent);
      };
    })();

    return () => {
      active = false;
      cleanupListeners?.();
    };
  }, [id, queryClient, refreshQueue, user?.id]);

  async function sendTextOrAttachment(
    bodyText: string,
    attachmentIds: string[] = [],
    retryQueuedItem?: QueuedOutboundMessage,
  ) {
    if (!id) return;
    setStatusError(null);

    if (editingMsg && bodyText.trim() && !retryQueuedItem) {
      try {
        await mobileFetch(`/api/v1/conversations/messages/${editingMsg.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ body: bodyText.trim() }),
        });
        setEditingMsg(null);
        setDraft('');
        void saveLocalDraft(id, '');
        await queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
      } catch (err) {
        setStatusError(err instanceof MobileApiError ? err.message : 'Failed to edit message');
      }
      return;
    }

    if (!bodyText.trim() && attachmentIds.length === 0) return;

    const clientTempId = retryQueuedItem?.clientTempId ?? makeClientTempId();
    const payload = {
      conversationId: id,
      body: bodyText.trim(),
      attachmentIds,
      replyToId: retryQueuedItem ? retryQueuedItem.replyToId : (replyTo?.id ?? null),
      clientTempId,
    };

    try {
      const socket = getMobileSocket();
      if (socket?.connected) {
        await new Promise<void>((resolve, reject) => {
          socket.emit('message:send', payload, (ack) => {
            if (ack.ok) resolve();
            else reject(new Error(ack.error || 'Failed to send'));
          });
        });
      } else {
        await mobileFetch(`/api/v1/conversations/${id}/messages`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      if (retryQueuedItem) {
        await removeOutboundMessage(retryQueuedItem.clientTempId);
        await refreshQueue();
      } else {
        setDraft('');
        setReplyTo(null);
        void saveLocalDraft(id, '');
      }
      await queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
      await queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
    } catch (err) {
      await enqueueOutboundMessage({
        clientTempId,
        conversationId: id,
        body: payload.body,
        attachmentIds,
        replyToId: payload.replyToId,
        createdAt: retryQueuedItem?.createdAt ?? new Date().toISOString(),
        failed: true,
        lastError: err instanceof Error ? err.message : 'Failed to send',
      });
      await refreshQueue();
      if (!retryQueuedItem) {
        setDraft('');
        setReplyTo(null);
        void saveLocalDraft(id, '');
      }
      setStatusError('Could not send right now. Tap Retry on the message to try again.');
    }
  }

  async function handleAttachFile() {
    setStatusError(null);
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    try {
      const pick = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
      if (pick.canceled || !pick.assets?.[0]) return;
      const asset = pick.assets[0];
      setUploadProgress(0);
      const uploaded = await uploadMobileFile({
        uri: asset.uri,
        fileName: asset.name,
        mimeType: asset.mimeType ?? 'application/pdf',
        sizeBytes: asset.size ?? 1024,
        onProgress: setUploadProgress,
        signal: controller.signal,
      });
      await sendTextOrAttachment(draft || `Shared ${asset.name}`, [uploaded.id]);
    } catch (err) {
      if (err instanceof MobileApiError && err.code === 'UPLOAD_CANCELLED') {
        setStatusError('Upload cancelled.');
      } else {
        setStatusError(err instanceof Error ? err.message : 'File upload failed');
      }
    } finally {
      setUploadProgress(null);
      uploadAbortRef.current = null;
    }
  }

  async function handleLoadOlder() {
    const oldest = messages[0];
    if (!id || !oldest || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = await mobileFetch<{ messages: MessageDTO[] }>(
        `/api/v1/conversations/${id}/messages?before=${encodeURIComponent(oldest.createdAt)}`,
      );
      if (res.messages.length > 0) {
        setOlderMsgs((prev) => [...res.messages, ...prev.filter((p) => !res.messages.some((n) => n.id === p.id))]);
      }
    } catch (err) {
      setStatusError(err instanceof MobileApiError ? err.message : 'Could not load earlier messages');
    } finally {
      setLoadingOlder(false);
    }
  }

  async function handleCreatePoll() {
    if (!id || !pollQuestion.trim()) return;
    const cleaned = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (cleaned.length < 2) {
      setStatusError('Poll requires at least 2 options.');
      return;
    }
    try {
      await mobileFetch(`/api/v1/conversations/${id}/polls`, {
        method: 'POST',
        body: JSON.stringify({ question: pollQuestion.trim(), options: cleaned }),
      });
      setPollQuestion('');
      setPollOptions(['', '']);
      setShowPollModal(false);
      await queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
    } catch (err) {
      setStatusError(err instanceof MobileApiError ? err.message : 'Could not create poll');
    }
  }

  async function openMessageInfo(msg: MessageDTO) {
    setActionTarget(null);
    setInfoTarget({ msg, info: null, loading: true });
    try {
      const info = await mobileFetch<MessageInfoPayload>(`/api/v1/conversations/messages/${msg.id}/info`);
      setInfoTarget({ msg, info, loading: false });
    } catch {
      setInfoTarget({ msg, info: null, loading: false });
    }
  }

  return (
    <SafeAreaView edges={['bottom']} style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 80}
      >
        <Stack.Screen
          options={{
            headerShown: true,
            title: title ?? conversation?.title ?? 'Chat',
            headerRight: isGroup
              ? () => (
                  <Pressable
                    onPress={() => {
                      setGroupTitleEdit(conversation?.title ?? '');
                      setGroupDescEdit(conversation?.description ?? '');
                      setGroupAddSearch('');
                      setShowGroupInfo(true);
                    }}
                    accessibilityLabel="Group Info"
                    style={{ paddingHorizontal: 8, paddingVertical: 6 }}
                  >
                    <Ionicons name="information-circle-outline" size={24} color={colors.text} />
                  </Pressable>
                )
              : undefined,
          }}
        />

        {statusError && (
          <View style={{ backgroundColor: colors.primarySoft, paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: colors.text, fontSize: 13, flex: 1 }}>{statusError}</Text>
            <Pressable onPress={() => setStatusError(null)} style={{ padding: 6 }}>
              <Ionicons name="close" size={18} color={colors.muted} />
            </Pressable>
          </View>
        )}

        {messagesQuery.isLoading && messages.length === 0 ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : (
          <FlatList
            data={reversedMessages}
            inverted
            keyExtractor={(m) => m.id}
            contentContainerStyle={{ padding: 12, gap: 10 }}
            ListHeaderComponent={
              queuedMsgs.length > 0 ? (
                <View style={{ gap: 8, marginTop: 8 }}>
                  {queuedMsgs.map((qm) => (
                    <View
                      key={qm.clientTempId}
                      style={[
                        styles.bubble,
                        {
                          alignSelf: 'flex-end',
                          backgroundColor: colors.primary,
                          opacity: 0.85,
                        },
                      ]}
                    >
                      <Text style={{ color: '#FFF', fontSize: 16 }}>{qm.body || 'Attachment'}</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
                        <Text style={{ color: '#FECACA', fontSize: 12, fontWeight: '600' }}>
                          {qm.failed ? 'Failed to send' : 'Pending'}
                        </Text>
                        <Pressable
                          onPress={() => void sendTextOrAttachment(qm.body, qm.attachmentIds, qm)}
                          style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.22)' }}
                        >
                          <Text style={{ color: '#FFF', fontSize: 12, fontWeight: '700' }}>Retry</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))}
                </View>
              ) : undefined
            }
            ListFooterComponent={
              messages.length >= 20 ? (
                <Pressable onPress={() => void handleLoadOlder()} style={{ alignItems: 'center', paddingVertical: 12 }}>
                  <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>
                    {loadingOlder ? 'Loading...' : 'Load older messages'}
                  </Text>
                </Pressable>
              ) : undefined
            }
            renderItem={({ item, index }) => {
              const isMine = item.senderId === user?.id;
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
                    onLongPress={() => {
                      if (!item.deletedAt) setActionTarget(item);
                    }}
                    style={[
                      styles.bubble,
                      {
                        alignSelf: isMine ? 'flex-end' : 'flex-start',
                        marginTop: groupedWithPrev ? 2 : 8,
                        backgroundColor: isMine ? colors.bubbleMine : colors.bubbleOther,
                        borderColor: colors.border,
                        borderWidth: isMine ? 0 : 1,
                      },
                    ]}
                  >
                    {!isMine &&
                      !groupedWithPrev &&
                      conversation?.type !== 'DIRECT' &&
                      conversation?.type !== 'SELF' && (
                        <Text style={{ fontSize: 13, fontWeight: '700', color: colors.primary, marginBottom: 2 }}>
                          {item.sender.displayName}
                        </Text>
                      )}

                    {item.forwardedFrom && (
                      <Text style={{ fontSize: 12, fontStyle: 'italic', color: isMine ? '#DBEAFE' : colors.muted, marginBottom: 4 }}>
                        Forwarded from {item.forwardedFrom.senderDisplayName}
                      </Text>
                    )}

                    {item.replyTo && (
                      <View
                        style={{
                          borderLeftWidth: 2,
                          borderLeftColor: isMine ? '#93C5FD' : colors.primary,
                          paddingLeft: 8,
                          marginBottom: 4,
                        }}
                      >
                        <Text style={{ fontSize: 13, fontWeight: '700', color: isMine ? '#DBEAFE' : colors.primary }}>
                          {item.replyTo.senderDisplayName}
                        </Text>
                        <Text numberOfLines={1} style={{ fontSize: 13, color: isMine ? '#E0E7FF' : colors.muted }}>
                          {item.replyTo.body}
                        </Text>
                      </View>
                    )}

                    {item.deletedAt ? (
                      <Text style={{ color: isMine ? '#E0E7FF' : colors.muted, fontSize: 15, fontStyle: 'italic' }}>
                        Message deleted
                      </Text>
                    ) : (
                      <>
                        {Boolean(item.body) && (
                          <Text selectable style={{ color: isMine ? '#FFFFFF' : colors.text, fontSize: 16, lineHeight: 22 }}>
                            {item.body}
                          </Text>
                        )}

                        {item.poll && (
                          <View style={{ marginTop: 8, gap: 6, minWidth: 220 }}>
                            <Text style={{ fontWeight: '700', fontSize: 15, color: isMine ? '#FFF' : colors.text }}>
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
                                    borderColor: opt.hasVoted
                                      ? isMine
                                        ? '#FFF'
                                        : colors.primary
                                      : isMine
                                        ? 'rgba(255,255,255,0.3)'
                                        : colors.border,
                                    paddingHorizontal: 12,
                                    paddingVertical: 10,
                                  }}
                                >
                                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <Text style={{ color: isMine ? '#FFF' : colors.text, fontSize: 14, fontWeight: opt.hasVoted ? '700' : '500' }}>
                                      {opt.hasVoted ? '✓ ' : ''}{opt.text}
                                    </Text>
                                    <Text style={{ color: isMine ? '#DBEAFE' : colors.muted, fontSize: 12 }}>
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
                          />
                        ))}
                      </>
                    )}

                    {item.reactions.length > 0 && (
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                        {item.reactions.map((r) => (
                          <View
                            key={r.emoji}
                            style={{
                              borderRadius: 999,
                              paddingHorizontal: 8,
                              paddingVertical: 3,
                              backgroundColor: isMine ? 'rgba(255,255,255,0.2)' : colors.subtle,
                            }}
                          >
                            <Text style={{ fontSize: 13, color: isMine ? '#FFF' : colors.text }}>
                              {r.emoji} {r.count}
                            </Text>
                          </View>
                        ))}
                      </View>
                    )}

                    <View style={styles.metaRow}>
                      {item.pinnedAt && (
                        <Ionicons name="pin" size={12} color={isMine ? '#DBEAFE' : colors.primary} style={{ marginRight: 4 }} />
                      )}
                      {item.editedAt && !item.deletedAt && (
                        <Text style={{ fontSize: 12, color: isMine ? '#DBEAFE' : colors.muted, marginRight: 4 }}>
                          edited
                        </Text>
                      )}
                      <Text style={{ fontSize: 12, color: isMine ? '#E0E7FF' : colors.muted }}>
                        {new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </Text>
                      {isMine && (
                        <Text style={{ fontSize: 12, color: item.receipts.readCount > 0 ? '#93C5FD' : '#E4E4E7' }}>
                          {item.receipts.readCount > 0 || item.receipts.deliveredCount > 0 ? ' ✓✓' : ' ✓'}
                        </Text>
                      )}
                    </View>
                  </Pressable>
                </View>
              );
            }}
          />
        )}

        {typingUsers.length > 0 && (
          <Text style={{ paddingHorizontal: 14, paddingBottom: 4, fontSize: 13, color: colors.muted }}>
            {typingUsers.map((t) => t.displayName).join(', ')} typing...
          </Text>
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
              style={{ padding: 8 }}
            >
              <Text style={{ color: colors.danger, fontSize: 13, fontWeight: '700' }}>
                {uploadProgress !== null ? 'Cancel Upload' : 'Cancel'}
              </Text>
            </Pressable>
          </View>
        )}

        <View style={[styles.composer, { backgroundColor: colors.surface, borderTopColor: colors.border }]}>
          <Pressable onPress={() => void handleAttachFile()} disabled={uploadProgress !== null} style={styles.iconBtn} accessibilityLabel="Attach file">
            <Ionicons name="attach" size={24} color={colors.muted} />
          </Pressable>
          <Pressable onPress={() => setShowPollModal(true)} style={styles.iconBtn} accessibilityLabel="Create Poll">
            <Ionicons name="bar-chart-outline" size={22} color={colors.muted} />
          </Pressable>
          <TextInput
            value={draft}
            onChangeText={(txt) => {
              setDraft(txt);
              if (id) void saveLocalDraft(id, txt);
              getMobileSocket()?.emit(txt.length > 0 ? 'typing:start' : 'typing:stop', {
                conversationId: id,
              });
            }}
            placeholder={editingMsg ? 'Edit message...' : 'Message...'}
            placeholderTextColor={colors.muted}
            style={[styles.input, { color: colors.text, backgroundColor: colors.subtle }]}
          />
          <Pressable
            onPress={() => void sendTextOrAttachment(draft)}
            style={[styles.sendBtn, { backgroundColor: colors.primary }]}
            accessibilityLabel="Send message"
          >
            <Ionicons name={editingMsg ? 'checkmark' : 'send'} size={20} color="#FFF" />
          </Pressable>
        </View>
      </KeyboardAvoidingView>

      {/* Message Action Sheet */}
      <Modal visible={Boolean(actionTarget)} transparent animationType="slide" onRequestClose={() => setActionTarget(null)}>
        <Pressable style={styles.backdrop} onPress={() => setActionTarget(null)}>
          <View style={[styles.sheetCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            {actionTarget && (
              <>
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
                      style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.subtle, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Text style={{ fontSize: 22 }}>{emoji}</Text>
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
                    setForwardTarget(actionTarget);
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
                      await Share.share({ message: msgText }).catch(() => undefined);
                    }}
                    style={[styles.sheetAction, { borderColor: colors.border }]}
                  >
                    <Ionicons name="share-outline" size={20} color={colors.text} />
                    <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>Share / Copy Text</Text>
                  </Pressable>
                )}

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
                    await mobileFetch(`/api/v1/bookmarks/${actionTarget.id}`, {
                      method: 'POST',
                      body: JSON.stringify({}),
                    });
                    setActionTarget(null);
                  }}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="bookmark-outline" size={20} color={colors.text} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>Bookmark</Text>
                </Pressable>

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

                <Pressable
                  onPress={async () => {
                    await mobileFetch(`/api/v1/conversations/messages/${actionTarget.id}?scope=me`, { method: 'DELETE' });
                    setActionTarget(null);
                    await queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
                  }}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="trash-outline" size={20} color={colors.warning} />
                  <Text style={{ color: colors.warning, fontSize: 15, fontWeight: '600' }}>Delete for Me</Text>
                </Pressable>

                {(actionTarget.senderId === user?.id || isGroupAdmin) && !actionTarget.deletedAt && (
                  <Pressable
                    onPress={async () => {
                      await mobileFetch(`/api/v1/conversations/messages/${actionTarget.id}?scope=everyone`, { method: 'DELETE' });
                      setActionTarget(null);
                      await queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
                    }}
                    style={[styles.sheetAction, { borderColor: colors.border }]}
                  >
                    <Ionicons name="trash" size={20} color={colors.danger} />
                    <Text style={{ color: colors.danger, fontSize: 15, fontWeight: '600' }}>Delete for Everyone</Text>
                  </Pressable>
                )}
              </>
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

      {/* Forward Modal */}
      <Modal visible={Boolean(forwardTarget)} transparent animationType="slide" onRequestClose={() => setForwardTarget(null)}>
        <Pressable style={styles.backdrop} onPress={() => setForwardTarget(null)}>
          <View style={[styles.sheetCard, { backgroundColor: colors.surface, borderColor: colors.border, maxHeight: '70%' }]}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 18 }}>Forward Message To</Text>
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
                      if (!forwardTarget) return;
                      await mobileFetch(`/api/v1/conversations/messages/${forwardTarget.id}/forward`, {
                        method: 'POST',
                        body: JSON.stringify({ targetConversationId: c.id }),
                      });
                      setForwardTarget(null);
                      setStatusError(`Forwarded to ${label}.`);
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

      <SaveKnowledgeSheet
        visible={Boolean(knowledgeTarget)}
        message={knowledgeTarget}
        communities={communitiesQuery.data?.communities ?? []}
        defaultCommunityId={communityId ?? conversation?.communityId}
        defaultConversationId={id}
        isPrivateSource={conversation?.type === 'DIRECT' || conversation?.type === 'GROUP'}
        onClose={() => setKnowledgeTarget(null)}
      />

      {/* Group Info Modal */}
      <Modal visible={showGroupInfo} animationType="slide" onRequestClose={() => setShowGroupInfo(false)}>
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface }}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 20 }}>Group Info</Text>
            <Pressable onPress={() => setShowGroupInfo(false)} style={{ padding: 8 }}>
              <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 15 }}>Done</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
            <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                {conversation?.avatarUrl ? (
                  <Image
                    source={{ uri: resolveMobileFileUrl(conversation.avatarUrl) }}
                    style={{ width: 52, height: 52, borderRadius: 14, backgroundColor: colors.subtle }}
                  />
                ) : null}
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontWeight: '800', fontSize: 18 }}>{conversation?.title}</Text>
                  {conversation?.description ? (
                    <Text style={{ color: colors.muted, fontSize: 13 }}>{conversation.description}</Text>
                  ) : null}
                </View>
              </View>
              {isGroupAdmin && (
                <View style={{ gap: 8, marginTop: 6 }}>
                  <Pressable
                    disabled={groupBusy}
                    onPress={async () => {
                      const picked = await DocumentPicker.getDocumentAsync({
                        type: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
                        copyToCacheDirectory: true,
                      });
                      if (picked.canceled || !picked.assets?.[0]) return;
                      const asset = picked.assets[0];
                      setGroupBusy(true);
                      try {
                        const uploaded = await uploadMobileFile({
                          uri: asset.uri,
                          fileName: asset.name ?? 'group.jpg',
                          mimeType: asset.mimeType ?? 'image/jpeg',
                          sizeBytes: asset.size ?? 1024,
                        });
                        await mobileFetch(`/api/v1/conversations/${id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ avatarUrl: uploaded.url }),
                        });
                        await Promise.all([
                          queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] }),
                          queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] }),
                        ]);
                      } catch (err) {
                        setStatusError(err instanceof MobileApiError ? err.message : 'Unable to upload group photo');
                      } finally {
                        setGroupBusy(false);
                      }
                    }}
                    style={[styles.modalInput, { borderColor: colors.border, justifyContent: 'center', alignItems: 'center' }]}
                  >
                    <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>
                      {conversation?.avatarUrl ? 'Change Group Photo' : 'Upload Group Photo'}
                    </Text>
                  </Pressable>
                  <TextInput
                    value={groupTitleEdit}
                    onChangeText={setGroupTitleEdit}
                    placeholder="Group name"
                    placeholderTextColor={colors.muted}
                    style={[styles.modalInput, { color: colors.text, borderColor: colors.border }]}
                  />
                  <TextInput
                    value={groupDescEdit}
                    onChangeText={setGroupDescEdit}
                    placeholder="Description (optional)"
                    placeholderTextColor={colors.muted}
                    style={[styles.modalInput, { color: colors.text, borderColor: colors.border }]}
                  />
                  <Pressable
                    disabled={groupBusy || !groupTitleEdit.trim()}
                    onPress={async () => {
                      setGroupBusy(true);
                      try {
                        await mobileFetch(`/api/v1/conversations/${id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({
                            title: groupTitleEdit.trim(),
                            description: groupDescEdit.trim() || null,
                          }),
                        });
                        await Promise.all([
                          queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] }),
                          queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] }),
                        ]);
                      } catch (err) {
                        setStatusError(err instanceof MobileApiError ? err.message : 'Unable to update group');
                      } finally {
                        setGroupBusy(false);
                      }
                    }}
                    style={[styles.sendBtn, { width: '100%', borderRadius: 12, backgroundColor: colors.primary }]}
                  >
                    <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>Save Group Details</Text>
                  </Pressable>
                </View>
              )}
            </View>

            {isGroupAdmin && (
              <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>Add Saved Contacts</Text>
                <TextInput
                  value={groupAddSearch}
                  onChangeText={setGroupAddSearch}
                  placeholder="Search saved contacts..."
                  placeholderTextColor={colors.muted}
                  style={[styles.modalInput, { color: colors.text, borderColor: colors.border }]}
                />
                {(groupContactsQuery.data?.contacts ?? [])
                  .filter(
                    (c) =>
                      c.isRegistered &&
                      c.contactUser &&
                      !conversation?.participants.some((p) => p.userId === c.contactUser!.id) &&
                      (!groupAddSearch.trim() ||
                        c.displayName.toLowerCase().includes(groupAddSearch.trim().toLowerCase())),
                  )
                  .slice(0, 8)
                  .map((c) => (
                    <Pressable
                      key={c.id}
                      onPress={async () => {
                        try {
                          await mobileFetch(`/api/v1/conversations/${id}/participants`, {
                            method: 'POST',
                            body: JSON.stringify({ userIds: [c.contactUser!.id] }),
                          });
                          await Promise.all([
                            queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] }),
                            queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] }),
                          ]);
                        } catch (err) {
                          setStatusError(err instanceof MobileApiError ? err.message : 'Unable to add member');
                        }
                      }}
                      style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}
                    >
                      <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }}>{c.displayName}</Text>
                      <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>+ Add</Text>
                    </Pressable>
                  ))}
              </View>
            )}

            {isGroupAdmin && (
              <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>Group Invite Links</Text>
                  <Pressable
                    onPress={async () => {
                      await mobileFetch(`/api/v1/conversations/${id}/invites`, {
                        method: 'POST',
                        body: JSON.stringify({}),
                      });
                      await queryClient.invalidateQueries({ queryKey: ['mobile-group-invites', id] });
                    }}
                    style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: colors.primary }}
                  >
                    <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 12 }}>+ Generate</Text>
                  </Pressable>
                </View>
                {(groupInvitesQuery.data?.invites ?? []).map((inv) => (
                  <View key={inv.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>{inv.code}</Text>
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                      <Pressable onPress={() => void Share.share({ message: `Join my CampusChat group with code: ${inv.code}` })}>
                        <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>Share</Text>
                      </Pressable>
                      <Pressable
                        onPress={async () => {
                          await mobileFetch(`/api/v1/conversations/${id}/invites/${inv.id}`, { method: 'DELETE' });
                          await queryClient.invalidateQueries({ queryKey: ['mobile-group-invites', id] });
                        }}
                      >
                        <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>Revoke</Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </View>
            )}

            <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>
                Members ({conversation?.participants.length ?? 0})
              </Text>
              {(conversation?.participants ?? []).map((p) => {
                const isParticipantOwner = conversation?.ownerId === p.userId;
                return (
                  <View key={p.userId} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border, gap: 6 }}>
                    <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }}>
                      {p.user.displayName} ({isParticipantOwner ? 'OWNER' : p.role})
                    </Text>
                    {isGroupAdmin && p.userId !== user?.id && !isParticipantOwner && (
                      <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
                        <Pressable
                          onPress={async () => {
                            await mobileFetch(`/api/v1/conversations/${id}/participants/${p.userId}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ role: p.role === 'ADMIN' ? 'MEMBER' : 'ADMIN' }),
                            });
                            await queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
                          }}
                        >
                          <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 12 }}>
                            {p.role === 'ADMIN' ? 'Demote' : 'Make Admin'}
                          </Text>
                        </Pressable>
                        {isGroupOwner && (
                          <Pressable
                            onPress={async () => {
                              await mobileFetch(`/api/v1/conversations/${id}/transfer-ownership`, {
                                method: 'POST',
                                body: JSON.stringify({ newOwnerId: p.userId }),
                              });
                              await queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
                            }}
                          >
                            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 12 }}>Make Owner</Text>
                          </Pressable>
                        )}
                        <Pressable
                          onPress={async () => {
                            await mobileFetch(`/api/v1/conversations/${id}/participants/${p.userId}`, {
                              method: 'DELETE',
                            });
                            await queryClient.invalidateQueries({ queryKey: ['mobile-messages', id] });
                          }}
                        >
                          <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 12 }}>Remove</Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                );
              })}
            </View>

            <Pressable
              onPress={async () => {
                try {
                  await mobileFetch(`/api/v1/conversations/${id}/leave`, { method: 'POST', body: JSON.stringify({}) });
                  setShowGroupInfo(false);
                  await queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
                  router.replace('/(tabs)/chats');
                } catch (err) {
                  setStatusError(err instanceof MobileApiError ? err.message : 'Unable to leave group');
                }
              }}
              style={[styles.sendBtn, { width: '100%', borderRadius: 12, borderWidth: 1, borderColor: colors.danger }]}
            >
              <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 15 }}>Leave Group</Text>
            </Pressable>
            {(isGroupOwner || isGroupAdmin) && (
              <Pressable
                onPress={async () => {
                  try {
                    await mobileFetch(`/api/v1/conversations/${id}/destroy`, { method: 'DELETE' });
                    setShowGroupInfo(false);
                    await queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
                    router.replace('/(tabs)/chats');
                  } catch (err) {
                    setStatusError(err instanceof MobileApiError ? err.message : 'Unable to delete group');
                  }
                }}
                style={[styles.sendBtn, { width: '100%', borderRadius: 12, backgroundColor: colors.danger }]}
              >
                <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>Delete Group</Text>
              </Pressable>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  bubble: { maxWidth: '84%', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
  metaRow: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', marginTop: 4 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
  },
  iconBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, borderRadius: 22, paddingHorizontal: 14, minHeight: 48, fontSize: 16 },
  sendBtn: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  backdrop: { flex: 1, backgroundColor: 'rgba(24,24,27,0.55)', justifyContent: 'flex-end' },
  sheetCard: { borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, padding: 16, gap: 4 },
  sheetAction: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, borderBottomWidth: 1 },
  centerBackdrop: { flex: 1, backgroundColor: 'rgba(24,24,27,0.55)', justifyContent: 'center', padding: 20 },
  modalCard: { borderRadius: 18, borderWidth: 1, padding: 18, gap: 10 },
  modalInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 48, fontSize: 16 },
});
