import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import type { ContactDTO, ContactLookupResultDTO, ConversationDTO, MessageDTO } from '@mca/shared';
import { AuthenticatedImage, CampusChatBrandMark, UserAvatar } from '../../src/components/BrandHeader';
import { mobileFetch, MobileApiError, uploadMobileFile } from '../../src/lib/api';
import {
  clearConversationCache,
  loadCachedConversations,
  saveCachedConversations,
} from '../../src/lib/offlineDb';
import { useMobileStore } from '../../src/stores/useMobileStore';

function formatMessagePreview(conv: ConversationDTO, currentUserId?: string): string {
  if (conv.draftBody) return `Draft: ${conv.draftBody}`;
  const msg = conv.lastMessage;
  if (!msg) return conv.type === 'GROUP' ? 'Group conversation' : 'Start chatting';
  if (msg.deletedAt) return 'Message deleted';
  const senderPrefix =
    conv.type === 'GROUP' && msg.sender.id !== currentUserId ? `${msg.sender.displayName.split(' ')[0]}: ` : '';
  if (msg.poll) return `${senderPrefix}📊 Poll: ${msg.poll.question}`;
  if (msg.attachments && msg.attachments.length > 0) {
    const first = msg.attachments[0]!;
    if (first.isVoiceNote || first.mimeType.startsWith('audio/')) {
      return `${senderPrefix}🎤 Voice message${msg.body ? ` · ${msg.body}` : ''}`;
    }
    if (first.mimeType.startsWith('image/')) {
      return `${senderPrefix}📷 Photo${msg.body ? ` · ${msg.body}` : ''}`;
    }
    if (first.mimeType.startsWith('video/')) {
      return `${senderPrefix}🎥 Video${msg.body ? ` · ${msg.body}` : ''}`;
    }
    return `${senderPrefix}📄 ${first.originalName}`;
  }
  return `${senderPrefix}${msg.body || 'Message'}`;
}

export default function ChatsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, colors, onlineUsers, typingByConv } = useMobileStore();

  const [filter, setFilter] = useState<'all' | 'unread' | 'groups'>('all');
  const [showArchived, setShowArchived] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [cachedConversations, setCachedConversations] = useState<ConversationDTO[]>([]);

  const [showNewModal, setShowNewModal] = useState<'chat' | 'group' | null>(null);
  const [groupTitle, setGroupTitle] = useState('');
  const [groupAvatarUrl, setGroupAvatarUrl] = useState<string | null>(null);
  const [uploadingGroupPhoto, setUploadingGroupPhoto] = useState(false);
  const [lookupInput, setLookupInput] = useState('');
  const [lookupResult, setLookupResult] = useState<ContactLookupResultDTO | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [peopleSearch, setPeopleSearch] = useState('');
  const [selectedPeers, setSelectedPeers] = useState<string[]>([]);
  const [menuConv, setMenuConv] = useState<ConversationDTO | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  // Real-time socket updates patch ['mobile-conversations'] directly;
  // avoid refetching on every tab switch so cached rows stay instant.
  useEffect(() => {
    void loadCachedConversations()
      .then((rows) => {
        if (rows.length > 0) setCachedConversations(rows);
      })
      .catch(() => undefined);
  }, []);

  const conversationsQuery = useQuery({
    queryKey: ['mobile-conversations'],
    queryFn: async () => {
      const res = await mobileFetch<{ conversations: ConversationDTO[] }>('/api/v1/conversations');
      void saveCachedConversations(res.conversations).catch(() => undefined);
      return res;
    },
  });

  const contactsQuery = useQuery({
    queryKey: ['mobile-contacts'],
    queryFn: () => mobileFetch<{ contacts: ContactDTO[] }>('/api/v1/contacts'),
    enabled: Boolean(showNewModal),
  });

  const messageSearchQuery = useQuery({
    queryKey: ['mobile-msg-search', debouncedSearch],
    queryFn: () =>
      mobileFetch<{ messages: MessageDTO[] }>(
        `/api/v1/search/messages?q=${encodeURIComponent(debouncedSearch)}&limit=15`,
      ),
    enabled: debouncedSearch.length >= 2,
  });

  const labelForConv = useCallback(
    (c: ConversationDTO) => {
      if (c.type === 'SELF') return 'Saved Messages';
      if (c.title) return c.title;
      const other = c.participants.find((p) => p.userId !== user?.id)?.user;
      return other?.displayName ?? 'Direct Chat';
    },
    [user?.id],
  );

  const rawList = conversationsQuery.data?.conversations ?? cachedConversations;

  const list = useMemo(
    () =>
      rawList
        .filter((c) => {
          if (showArchived) return Boolean(c.archivedAt);
          if (c.archivedAt) return false;
          if (filter === 'unread') return c.unreadCount > 0 || Boolean(c.markedUnread);
          if (filter === 'groups') return c.type === 'GROUP' || c.type === 'CHANNEL';
          return true;
        })
        .filter((c) => {
          if (!search.trim()) return true;
          return labelForConv(c).toLowerCase().includes(search.trim().toLowerCase());
        })
        .sort((a, b) => {
          if (Boolean(a.pinnedAt) !== Boolean(b.pinnedAt)) return a.pinnedAt ? -1 : 1;
          return (
            new Date(b.lastMessageAt ?? b.pinnedAt ?? 0).getTime() -
            new Date(a.lastMessageAt ?? a.pinnedAt ?? 0).getTime()
          );
        }),
    [filter, labelForConv, rawList, search, showArchived],
  );

  const registeredContacts = (contactsQuery.data?.contacts ?? []).filter((c) => {
    if (!c.isRegistered || !c.contactUser) return false;
    const q = peopleSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      c.displayName.toLowerCase().includes(q) ||
      (c.phoneNumber ?? '').toLowerCase().includes(q) ||
      (c.email ?? '').toLowerCase().includes(q)
    );
  });

  async function openSavedMessages() {
    setErrorMsg(null);
    setBusyAction(true);
    try {
      const res = await mobileFetch<{ conversation: ConversationDTO }>('/api/v1/conversations/self', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
      router.push({ pathname: '/chat/[id]', params: { id: res.conversation.id, title: 'Saved Messages' } });
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Unable to open Saved Messages');
    } finally {
      setBusyAction(false);
    }
  }

  async function updateConvPreference(convId: string, patch: Record<string, unknown>) {
    setErrorMsg(null);
    setBusyAction(true);
    try {
      await mobileFetch(`/api/v1/conversations/${convId}/preferences`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setMenuConv(null);
      await queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Could not update chat preferences');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleToggleReadState(conv: ConversationDTO) {
    const isUnread = conv.unreadCount > 0 || Boolean(conv.markedUnread);
    setBusyAction(true);
    setMenuConv(null);
    try {
      if (isUnread) {
        await Promise.all([
          mobileFetch(`/api/v1/conversations/${conv.id}/read`, { method: 'POST', body: JSON.stringify({}) }),
          mobileFetch(`/api/v1/conversations/${conv.id}/preferences`, {
            method: 'PATCH',
            body: JSON.stringify({ markedUnread: false }),
          }),
        ]);
      } else {
        await mobileFetch(`/api/v1/conversations/${conv.id}/preferences`, {
          method: 'PATCH',
          body: JSON.stringify({ markedUnread: true }),
        });
      }
      await queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Could not update read state');
    } finally {
      setBusyAction(false);
    }
  }

  function confirmClearOrDelete(conv: ConversationDTO, kind: 'clear' | 'delete') {
    const title = kind === 'clear' ? 'Clear Chat History' : 'Delete Chat';
    const msg =
      kind === 'clear'
        ? `Clear messages in "${labelForConv(conv)}" for your account?`
        : `Remove "${labelForConv(conv)}" from your chat list?`;
    Alert.alert(title, msg, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: kind === 'clear' ? 'Clear' : 'Delete',
        style: 'destructive',
        onPress: () => void runClearOrDelete(conv.id, kind),
      },
    ]);
  }

  async function runClearOrDelete(convId: string, kind: 'clear' | 'delete') {
    setErrorMsg(null);
    setBusyAction(true);
    try {
      if (kind === 'clear') {
        await mobileFetch(`/api/v1/conversations/${convId}/clear`, { method: 'POST', body: JSON.stringify({}) });
      } else {
        await mobileFetch(`/api/v1/conversations/${convId}`, { method: 'DELETE' });
      }
      await clearConversationCache(convId);
      setMenuConv(null);
      await queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
      await queryClient.invalidateQueries({ queryKey: ['mobile-messages', convId] });
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : `Failed to ${kind} conversation`);
    } finally {
      setBusyAction(false);
    }
  }

  async function pickGroupPhoto() {
    setErrorMsg(null);
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      setErrorMsg('Allow photo library permission to choose a group photo.');
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });
    if (picked.canceled || !picked.assets?.[0]) return;
    const asset = picked.assets[0];
    setUploadingGroupPhoto(true);
    try {
      const uploaded = await uploadMobileFile({
        uri: asset.uri,
        fileName: asset.fileName ?? `group-${Date.now()}.jpg`,
        mimeType: asset.mimeType ?? 'image/jpeg',
        ...(typeof asset.fileSize === 'number' && asset.fileSize > 0 ? { sizeBytes: asset.fileSize } : {}),
      });
      setGroupAvatarUrl(uploaded.url);
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Unable to upload group photo');
    } finally {
      setUploadingGroupPhoto(false);
    }
  }

  async function handleLookupPerson() {
    if (!lookupInput.trim() || lookupBusy) return;
    setLookupError(null);
    setLookupResult(null);
    setLookupBusy(true);
    try {
      const res = await mobileFetch<ContactLookupResultDTO>('/api/v1/contacts/lookup', {
        method: 'POST',
        body: JSON.stringify({ identifier: lookupInput.trim() }),
      });
      setLookupResult(res);
    } catch (err) {
      setLookupError(err instanceof MobileApiError ? err.message : 'Unable to look up user');
    } finally {
      setLookupBusy(false);
    }
  }

  async function handleCreateGroup() {
    if (!groupTitle.trim()) return;
    setErrorMsg(null);
    setBusyAction(true);
    try {
      const res = await mobileFetch<{ conversation: ConversationDTO }>('/api/v1/conversations/group', {
        method: 'POST',
        body: JSON.stringify({
          title: groupTitle.trim(),
          avatarUrl: groupAvatarUrl ?? null,
          participantIds: selectedPeers,
        }),
      });
      setGroupTitle('');
      setGroupAvatarUrl(null);
      setSelectedPeers([]);
      setShowNewModal(null);
      await queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
      router.push({
        pathname: '/chat/[id]',
        params: { id: res.conversation.id, title: res.conversation.title ?? 'Group' },
      });
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Unable to create group');
    } finally {
      setBusyAction(false);
    }
  }

  const msgMatches = messageSearchQuery.data?.messages ?? [];

  return (
    <SafeAreaView edges={['top', 'bottom']} style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Branded CampusChat Native Header */}
      <View style={[styles.brandBar, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <CampusChatBrandMark size={30} />
          <View>
            <Text style={{ fontSize: 19, fontWeight: '800', color: colors.text, letterSpacing: -0.3 }}>
              CampusChat
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Pressable
            onPress={() => void openSavedMessages()}
            accessibilityLabel="Saved Messages"
            style={styles.headerAction}
          >
            <Ionicons name="bookmark-outline" size={21} color={colors.text} />
          </Pressable>
          <Pressable
            onPress={() => router.push('/contacts')}
            accessibilityLabel="Contacts"
            style={styles.headerAction}
          >
            <Ionicons name="people-outline" size={22} color={colors.text} />
          </Pressable>
          <Pressable
            onPress={() => {
              setSelectedPeers([]);
              setGroupTitle('');
              setGroupAvatarUrl(null);
              setShowNewModal('group');
            }}
            accessibilityLabel="New Group"
            style={styles.headerAction}
          >
            <Ionicons name="chatbubbles-outline" size={21} color={colors.text} />
          </Pressable>
          <Pressable
            onPress={() => router.push('/(tabs)/profile')}
            accessibilityLabel="Settings"
            style={styles.headerAction}
          >
            <Ionicons name="settings-outline" size={21} color={colors.text} />
          </Pressable>
        </View>
      </View>

      {/* Search Bar */}
      <View style={[styles.searchRow, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
        <View style={[styles.searchBox, { backgroundColor: colors.subtle }]}>
          <Ionicons name="search-outline" size={18} color={colors.muted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search chats & messages..."
            placeholderTextColor={colors.muted}
            style={{ flex: 1, fontSize: 15, color: colors.text, paddingVertical: 8 }}
          />
          {search.length > 0 ? (
            <Pressable onPress={() => setSearch('')} hitSlop={8}>
              <Ionicons name="close-circle" size={18} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          onPress={() => {
            setSelectedPeers([]);
            setGroupTitle('');
            setGroupAvatarUrl(null);
            setShowNewModal('chat');
          }}
          accessibilityLabel="New Chat"
          style={[styles.newBtn, { backgroundColor: colors.primary }]}
        >
          <Ionicons name="create-outline" size={22} color="#FFF" />
        </Pressable>
      </View>

      {/* Filter Pills */}
      <View style={[styles.filterBar, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
        {(['all', 'unread', 'groups'] as const).map((tab) => {
          const active = !showArchived && filter === tab;
          return (
            <Pressable
              key={tab}
              onPress={() => {
                setShowArchived(false);
                setFilter(tab);
              }}
              style={[
                styles.filterPill,
                { backgroundColor: active ? colors.primary : colors.subtle },
              ]}
            >
              <Text style={{ color: active ? '#FFF' : colors.text, fontWeight: '700', fontSize: 13, textTransform: 'capitalize' }}>
                {tab}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          onPress={() => setShowArchived((v) => !v)}
          accessibilityLabel="Toggle Archived Chats"
          style={[
            styles.filterPill,
            {
              marginLeft: 'auto',
              flexDirection: 'row',
              gap: 4,
              backgroundColor: showArchived ? colors.text : colors.subtle,
            },
          ]}
        >
          <Ionicons name="archive-outline" size={15} color={showArchived ? colors.surface : colors.text} />
          <Text style={{ color: showArchived ? colors.surface : colors.text, fontWeight: '700', fontSize: 13 }}>
            Archived
          </Text>
        </Pressable>
      </View>

      {errorMsg && (
        <View style={{ backgroundColor: colors.danger, paddingHorizontal: 14, paddingVertical: 10 }}>
          <Text style={{ color: '#FFF', fontSize: 13, fontWeight: '600' }}>{errorMsg}</Text>
        </View>
      )}

      {conversationsQuery.isError && rawList.length === 0 && (
        <View style={styles.empty}>
          <Text style={{ color: colors.danger, fontSize: 15, marginBottom: 10 }}>
            Unable to load conversations. Check your connection.
          </Text>
          <Pressable
            onPress={() => void conversationsQuery.refetch()}
            style={[styles.filterPill, { backgroundColor: colors.primary, paddingHorizontal: 18, minHeight: 44 }]}
          >
            <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 14 }}>Retry</Text>
          </Pressable>
        </View>
      )}

      {conversationsQuery.isLoading && rawList.length === 0 ? (
        <View style={styles.empty}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={list}
          keyExtractor={(item) => item.id}
          refreshControl={
            <RefreshControl
              refreshing={conversationsQuery.isRefetching}
              onRefresh={() => void conversationsQuery.refetch()}
            />
          }
          ListFooterComponent={
            debouncedSearch.length >= 2 && msgMatches.length > 0 ? (
              <View style={{ padding: 12, gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.muted, letterSpacing: 0.4 }}>
                  MESSAGES MATCHING &ldquo;{debouncedSearch}&rdquo;
                </Text>
                {msgMatches.map((m) => (
                  <Pressable
                    key={m.id}
                    onPress={() =>
                      router.push({
                        pathname: '/chat/[id]',
                        params: { id: m.conversationId, focusMessageId: m.id },
                      })
                    }
                    style={{
                      backgroundColor: colors.surface,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: colors.border,
                      padding: 12,
                      gap: 3,
                    }}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Text style={{ fontWeight: '700', fontSize: 13, color: colors.primary }}>
                        {m.sender.displayName}
                      </Text>
                      <Text style={{ fontSize: 11, color: colors.muted }}>
                        {new Date(m.createdAt).toLocaleDateString()}
                      </Text>
                    </View>
                    <Text numberOfLines={2} style={{ fontSize: 14, color: colors.text }}>
                      {m.body}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="chatbubble-ellipses-outline" size={44} color={colors.muted} style={{ marginBottom: 8 }} />
              <Text style={{ color: colors.muted, fontSize: 15, textAlign: 'center', marginBottom: 14 }}>
                {showArchived
                  ? 'No archived chats.'
                  : filter === 'unread'
                    ? 'No unread conversations.'
                    : filter === 'groups'
                      ? 'No group chats yet.'
                      : 'No conversations yet. Start a chat with a contact or create a group.'}
              </Text>
              {!showArchived && filter === 'all' && (
                <Pressable
                  onPress={() => {
                    setSelectedPeers([]);
                    setGroupTitle('');
                    setShowNewModal('chat');
                  }}
                  style={{ backgroundColor: colors.primary, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 12 }}
                >
                  <Text style={{ color: '#FFF', fontWeight: '700' }}>Start New Chat</Text>
                </Pressable>
              )}
            </View>
          }
          renderItem={({ item }) => {
            const other =
              item.type === 'DIRECT' ? item.participants.find((p) => p.userId !== user?.id)?.user : null;
            const title = labelForConv(item);
            const isOnline = other ? Boolean(onlineUsers[other.id] ?? other.isOnline) : false;
            const typingList = (typingByConv[item.id] ?? []).filter((t) => t.userId !== user?.id);
            const typingLabel =
              typingList.length > 0
                ? typingList.length === 1
                  ? `${typingList[0]!.displayName.split(' ')[0]} is typing...`
                  : `${typingList.map((t) => t.displayName.split(' ')[0]).join(', ')} typing...`
                : '';
            const isMuted =
              Boolean(item.notificationsMuted) ||
              Boolean(item.mutedUntil && new Date(item.mutedUntil) > new Date());
            const sentByMe = item.lastMessage?.sender.id === user?.id;
            const readCount = item.lastMessage?.receipts.readCount ?? 0;
            const deliveredCount = item.lastMessage?.receipts.deliveredCount ?? 0;

            return (
              <Pressable
                onPress={() =>
                  router.push({ pathname: '/chat/[id]', params: { id: item.id, title } })
                }
                onLongPress={() => setMenuConv(item)}
                style={[styles.row, { borderBottomColor: colors.border, backgroundColor: colors.surface }]}
              >
                <UserAvatar
                  name={title}
                  uri={item.type === 'GROUP' ? item.avatarUrl : other?.avatarUrl ?? item.avatarUrl}
                  size={48}
                  isGroup={item.type === 'GROUP'}
                  isSelf={item.type === 'SELF'}
                  online={isOnline}
                />

                <View style={{ flex: 1, gap: 3 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1 }}>
                      {Boolean(item.pinnedAt) && <Ionicons name="pin" size={14} color={colors.primary} />}
                      {isMuted && <Ionicons name="volume-mute" size={14} color={colors.muted} />}
                      <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '700', fontSize: 16, flex: 1 }}>
                        {title}
                      </Text>
                    </View>
                    {item.lastMessageAt && (
                      <Text style={{ color: item.unreadCount > 0 ? colors.primary : colors.muted, fontSize: 12, fontWeight: item.unreadCount > 0 ? '700' : '400' }}>
                        {new Date(item.lastMessageAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </Text>
                    )}
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, gap: 3 }}>
                      {!typingLabel && sentByMe && item.lastMessage && !item.lastMessage.deletedAt && (
                        <Text
                          style={{
                            fontSize: 13,
                            fontWeight: '700',
                            color: readCount > 0 ? colors.primary : colors.muted,
                          }}
                        >
                          {readCount > 0 || deliveredCount > 0 ? '✓✓' : '✓'}
                        </Text>
                      )}
                      <Text
                        numberOfLines={1}
                        style={{
                          color: typingLabel ? colors.primary : item.draftBody ? colors.danger : colors.muted,
                          fontSize: 14,
                          fontWeight: typingLabel ? '600' : '400',
                          flex: 1,
                        }}
                      >
                        {typingLabel || formatMessagePreview(item, user?.id)}
                      </Text>
                    </View>

                    {(item.unreadCount > 0 || item.markedUnread) && (
                      <View style={[styles.badge, { backgroundColor: isMuted ? colors.muted : colors.primary }]}>
                        <Text style={{ color: '#FFF', fontSize: 11, fontWeight: '800' }}>
                          {item.unreadCount > 0 ? item.unreadCount : ''}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>

                <Pressable
                  onPress={() => setMenuConv(item)}
                  accessibilityLabel={`Options for ${title}`}
                  style={{ width: 38, height: 44, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Ionicons name="ellipsis-vertical" size={18} color={colors.muted} />
                </Pressable>
              </Pressable>
            );
          }}
        />
      )}

      {/* Chat Actions Sheet */}
      <Modal visible={Boolean(menuConv)} transparent animationType="slide" onRequestClose={() => setMenuConv(null)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setMenuConv(null)}>
          <View style={[styles.sheetCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 18, marginBottom: 4 }}>
              {menuConv ? labelForConv(menuConv) : ''}
            </Text>

            {menuConv && (
              <>
                <Pressable
                  onPress={() => void updateConvPreference(menuConv.id, { pinned: !menuConv.pinnedAt })}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="pin-outline" size={20} color={colors.text} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                    {menuConv.pinnedAt ? 'Unpin Chat' : 'Pin Chat'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    const isMuted =
                      Boolean(menuConv.notificationsMuted) ||
                      Boolean(menuConv.mutedUntil && new Date(menuConv.mutedUntil) > new Date());
                    if (isMuted) {
                      void updateConvPreference(menuConv.id, { notificationsMuted: false, mutedUntil: null });
                    } else {
                      Alert.alert('Mute Notifications', 'Choose mute duration', [
                        {
                          text: '1 hour',
                          onPress: () =>
                            void updateConvPreference(menuConv.id, {
                              notificationsMuted: true,
                              mutedUntil: new Date(Date.now() + 3600 * 1000).toISOString(),
                            }),
                        },
                        {
                          text: '8 hours',
                          onPress: () =>
                            void updateConvPreference(menuConv.id, {
                              notificationsMuted: true,
                              mutedUntil: new Date(Date.now() + 8 * 3600 * 1000).toISOString(),
                            }),
                        },
                        {
                          text: '7 days',
                          onPress: () =>
                            void updateConvPreference(menuConv.id, {
                              notificationsMuted: true,
                              mutedUntil: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
                            }),
                        },
                        {
                          text: 'Always',
                          onPress: () =>
                            void updateConvPreference(menuConv.id, {
                              notificationsMuted: true,
                              mutedUntil: null,
                            }),
                        },
                        { text: 'Cancel', style: 'cancel' },
                      ]);
                    }
                  }}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="notifications-off-outline" size={20} color={colors.text} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                    {menuConv.notificationsMuted ? 'Unmute Notifications' : 'Mute Notifications'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => void handleToggleReadState(menuConv)}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="mail-unread-outline" size={20} color={colors.text} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                    {menuConv.unreadCount > 0 || menuConv.markedUnread ? 'Mark as Read' : 'Mark as Unread'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => void updateConvPreference(menuConv.id, { archived: !menuConv.archivedAt })}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="archive-outline" size={20} color={colors.text} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                    {menuConv.archivedAt ? 'Unarchive Chat' : 'Archive Chat'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => confirmClearOrDelete(menuConv, 'clear')}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="trash-bin-outline" size={20} color={colors.warning} />
                  <Text style={{ color: colors.warning, fontSize: 15, fontWeight: '600' }}>
                    Clear Chat History (Only Me)
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => confirmClearOrDelete(menuConv, 'delete')}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="trash-outline" size={20} color={colors.danger} />
                  <Text style={{ color: colors.danger, fontSize: 15, fontWeight: '600' }}>
                    Delete Chat (Only Me)
                  </Text>
                </Pressable>
              </>
            )}

            <Pressable onPress={() => setMenuConv(null)} style={{ alignItems: 'center', paddingVertical: 14 }}>
              <Text style={{ color: colors.muted, fontWeight: '700', fontSize: 15 }}>Cancel</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {/* New Chat / Group Modal */}
      <Modal visible={Boolean(showNewModal)} animationType="slide" onRequestClose={() => setShowNewModal(null)}>
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background, padding: 16, gap: 12 }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: 20, fontWeight: '800', color: colors.text }}>
              {showNewModal === 'group' ? 'New Group Chat' : 'New Chat'}
            </Text>
            <Pressable onPress={() => setShowNewModal(null)} style={{ padding: 10 }}>
              <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 15 }}>Close</Text>
            </Pressable>
          </View>

          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable
              onPress={() => setShowNewModal(showNewModal === 'group' ? 'chat' : 'group')}
              style={[styles.quickBtn, { borderColor: colors.border, backgroundColor: colors.surface }]}
            >
              <Ionicons name="people-outline" size={18} color={colors.primary} />
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
                {showNewModal === 'group' ? 'Direct Chat' : 'New Group'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setShowNewModal(null);
                router.push('/contacts');
              }}
              style={[styles.quickBtn, { backgroundColor: colors.primary, borderColor: colors.primary }]}
            >
              <Ionicons name="person-add-outline" size={18} color="#FFF" />
              <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 14 }}>Add / Sync Contacts</Text>
            </Pressable>
          </View>

          {showNewModal === 'group' ? (
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                {groupAvatarUrl ? (
                  <AuthenticatedImage
                    uri={groupAvatarUrl}
                    style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.subtle }}
                  />
                ) : null}
                <Pressable
                  onPress={() => void pickGroupPhoto()}
                  disabled={uploadingGroupPhoto}
                  style={[styles.quickBtn, { borderColor: colors.border, backgroundColor: colors.surface }]}
                >
                  <Ionicons name="camera-outline" size={18} color={colors.primary} />
                  <Text style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>
                    {uploadingGroupPhoto ? 'Uploading...' : groupAvatarUrl ? 'Change Photo' : 'Group Photo (optional)'}
                  </Text>
                </Pressable>
                {groupAvatarUrl && (
                  <Pressable onPress={() => setGroupAvatarUrl(null)} style={{ padding: 8 }}>
                    <Text style={{ color: colors.danger, fontSize: 12, fontWeight: '700' }}>Remove</Text>
                  </Pressable>
                )}
              </View>
              <TextInput
                value={groupTitle}
                onChangeText={setGroupTitle}
                placeholder="Group Name (e.g. Placement Prep)"
                placeholderTextColor={colors.muted}
                style={[styles.modalInput, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]}
              />
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: colors.muted, letterSpacing: 0.4 }}>
                FIND BY PHONE NUMBER OR EMAIL
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  value={lookupInput}
                  onChangeText={setLookupInput}
                  autoCapitalize="none"
                  placeholder="+91 98765 43210 or verified email"
                  placeholderTextColor={colors.muted}
                  style={[styles.modalInput, { flex: 1, color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]}
                />
                <Pressable
                  onPress={() => void handleLookupPerson()}
                  disabled={lookupBusy || !lookupInput.trim()}
                  style={[styles.newBtn, { backgroundColor: colors.primary, width: 72, opacity: lookupBusy || !lookupInput.trim() ? 0.6 : 1 }]}
                >
                  <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 14 }}>
                    {lookupBusy ? '...' : 'Find'}
                  </Text>
                </Pressable>
              </View>
              {lookupError && <Text style={{ color: colors.danger, fontSize: 12 }}>{lookupError}</Text>}
              {lookupResult && lookupResult.status === 'FOUND' && lookupResult.user && (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    padding: 10,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.surface,
                  }}
                >
                  <UserAvatar name={lookupResult.user.displayName} uri={lookupResult.user.avatarUrl} size={40} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>
                      {lookupResult.user.displayName}
                    </Text>
                    <Text style={{ color: colors.muted, fontSize: 12 }}>
                      {lookupResult.savedContactId ? 'Saved contact' : 'Verified account · Not saved'}
                    </Text>
                  </View>
                  {lookupResult.canDirectMessage ? (
                    <Pressable
                      onPress={async () => {
                        const res = await mobileFetch<{ conversation: ConversationDTO }>(
                          '/api/v1/conversations/direct',
                          {
                            method: 'POST',
                            body: JSON.stringify({ targetUserId: lookupResult.user!.id }),
                          },
                        );
                        setShowNewModal(null);
                        setLookupInput('');
                        setLookupResult(null);
                        await queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
                        router.push({
                          pathname: '/chat/[id]',
                          params: { id: res.conversation.id, title: lookupResult.user!.displayName },
                        });
                      }}
                      style={{ backgroundColor: colors.primary, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 }}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>Chat</Text>
                    </Pressable>
                  ) : (
                    <Text style={{ color: colors.muted, fontSize: 12 }}>Restricted</Text>
                  )}
                </View>
              )}
              {lookupResult && lookupResult.status === 'UNAVAILABLE' && (
                <Text style={{ color: colors.muted, fontSize: 12 }}>
                  {lookupResult.reason ?? 'Account unavailable for discovery.'}
                </Text>
              )}
            </View>
          )}

          <TextInput
            value={peopleSearch}
            onChangeText={setPeopleSearch}
            placeholder="Search saved contacts by name or phone..."
            placeholderTextColor={colors.muted}
            style={[styles.modalInput, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]}
          />

          <FlatList
            data={registeredContacts}
            keyExtractor={(c) => c.id}
            ListEmptyComponent={
              <View style={styles.empty}>
                <Text style={{ color: colors.muted, fontSize: 14, textAlign: 'center' }}>
                  No saved CampusChat contacts yet. Tap &ldquo;Add / Sync Contacts&rdquo; to find friends from your phonebook or invite by phone/email.
                </Text>
              </View>
            }
            renderItem={({ item: contact }) => {
              const peer = contact.contactUser!;
              const selected = selectedPeers.includes(peer.id);
              return (
                <Pressable
                  onPress={async () => {
                    if (showNewModal === 'group') {
                      setSelectedPeers((prev) =>
                        prev.includes(peer.id) ? prev.filter((id) => id !== peer.id) : [...prev, peer.id],
                      );
                      return;
                    }
                    const res = await mobileFetch<{ conversation: ConversationDTO }>(
                      '/api/v1/conversations/direct',
                      {
                        method: 'POST',
                        body: JSON.stringify({ targetUserId: peer.id }),
                      },
                    );
                    setShowNewModal(null);
                    await queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
                    router.push({
                      pathname: '/chat/[id]',
                      params: { id: res.conversation.id, title: contact.displayName },
                    });
                  }}
                  style={[styles.row, { borderBottomColor: colors.border, backgroundColor: selected ? colors.primarySoft : colors.surface }]}
                >
                  <UserAvatar name={contact.displayName} uri={peer.avatarUrl} size={42} online={Boolean(peer.isOnline)} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>
                      {contact.displayName}
                    </Text>
                    <Text style={{ color: colors.muted, fontSize: 13 }}>
                      {contact.phoneNumber || contact.email || `@${peer.username}`}
                    </Text>
                  </View>
                  {showNewModal === 'group' && (
                    <Ionicons
                      name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                      size={24}
                      color={selected ? colors.primary : colors.muted}
                    />
                  )}
                </Pressable>
              );
            }}
          />

          {showNewModal === 'group' && (
            <Pressable
              disabled={busyAction || uploadingGroupPhoto || !groupTitle.trim()}
              onPress={() => void handleCreateGroup()}
              style={[styles.createGroupBtn, { backgroundColor: colors.primary, opacity: !groupTitle.trim() ? 0.5 : 1 }]}
            >
              <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 16 }}>
                Create Group ({selectedPeers.length} selected)
              </Text>
            </Pressable>
          )}
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  brandBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  headerAction: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  modalInput: {
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 46,
    fontSize: 15,
    borderWidth: 1,
  },
  newBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  filterPill: {
    paddingHorizontal: 14,
    minHeight: 34,
    borderRadius: 999,
    justifyContent: 'center',
    alignItems: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  badge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(24,24,27,0.55)', justifyContent: 'flex-end' },
  sheetCard: { borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, padding: 16, gap: 4 },
  sheetAction: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, borderBottomWidth: 1 },
  createGroupBtn: { minHeight: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
