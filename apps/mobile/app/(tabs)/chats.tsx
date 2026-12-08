import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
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
import * as DocumentPicker from 'expo-document-picker';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import type { ContactDTO, ConversationDTO } from '@mca/shared';
import { mobileFetch, MobileApiError, resolveMobileFileUrl, uploadMobileFile } from '../../src/lib/api';
import { loadCachedConversations, saveCachedConversations } from '../../src/lib/offlineDb';
import { getMobileSocket } from '../../src/lib/socket';
import { useMobileStore } from '../../src/stores/useMobileStore';

export default function ChatsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, colors, onlineUsers } = useMobileStore();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'unread' | 'groups'>('all');
  const [showArchived, setShowArchived] = useState(false);
  const [cached, setCached] = useState<ConversationDTO[]>([]);
  const [showNewModal, setShowNewModal] = useState<'chat' | 'group' | null>(null);
  const [peopleSearch, setPeopleSearch] = useState('');
  const [groupTitle, setGroupTitle] = useState('');
  const [groupAvatarUrl, setGroupAvatarUrl] = useState<string | null>(null);
  const [uploadingGroupPhoto, setUploadingGroupPhoto] = useState(false);
  const [joinGroupCode, setJoinGroupCode] = useState('');
  const [selectedPeers, setSelectedPeers] = useState<string[]>([]);
  const [menuConv, setMenuConv] = useState<ConversationDTO | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    void loadCachedConversations().then(setCached).catch(() => undefined);
  }, []);

  const conversationsQuery = useQuery({
    queryKey: ['mobile-conversations', showArchived],
    queryFn: async () => {
      const res = await mobileFetch<{ conversations: ConversationDTO[] }>(
        `/api/v1/conversations${showArchived ? '?includeArchived=true' : ''}`,
      );
      if (!showArchived) {
        void saveCachedConversations(res.conversations).catch(() => undefined);
      }
      return res;
    },
  });

  const contactsQuery = useQuery({
    queryKey: ['mobile-contacts'],
    queryFn: () => mobileFetch<{ contacts: ContactDTO[] }>('/api/v1/contacts'),
    enabled: Boolean(showNewModal),
  });

  useEffect(() => {
    const socket = getMobileSocket();
    if (!socket) return;
    const refresh = () => void queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
    socket.on('message:new', refresh);
    socket.on('conversation:updated', refresh);
    socket.on('conversation:cleared', refresh);
    socket.on('conversation:deleted', refresh);
    return () => {
      socket.off('message:new', refresh);
      socket.off('conversation:updated', refresh);
      socket.off('conversation:cleared', refresh);
      socket.off('conversation:deleted', refresh);
    };
  }, [queryClient]);

  function labelForConv(c: ConversationDTO) {
    if (c.type === 'SELF') return 'Saved Messages';
    if (c.type === 'DIRECT') {
      const other = c.participants.find((p) => p.userId !== user?.id)?.user;
      return other?.displayName ?? 'Direct Chat';
    }
    return c.title ?? 'Conversation';
  }

  const rawList = conversationsQuery.data?.conversations ?? cached;
  const list = rawList
    .filter((c) => {
      if (showArchived && !c.archivedAt) return false;
      if (!showArchived && c.archivedAt) return false;
      if (filter === 'unread') return c.unreadCount > 0 || Boolean(c.markedUnread);
      if (filter === 'groups') return c.type === 'GROUP';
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
    });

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

  async function handleClearOrDelete(convId: string, kind: 'clear' | 'delete') {
    setErrorMsg(null);
    setBusyAction(true);
    try {
      if (kind === 'clear') {
        await mobileFetch(`/api/v1/conversations/${convId}/clear`, { method: 'POST', body: JSON.stringify({}) });
      } else {
        await mobileFetch(`/api/v1/conversations/${convId}`, { method: 'DELETE' });
      }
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
    const picked = await DocumentPicker.getDocumentAsync({
      type: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
      copyToCacheDirectory: true,
    });
    if (picked.canceled || !picked.assets?.[0]) return;
    const asset = picked.assets[0];
    setUploadingGroupPhoto(true);
    try {
      const uploaded = await uploadMobileFile({
        uri: asset.uri,
        fileName: asset.name ?? 'group.jpg',
        mimeType: asset.mimeType ?? 'image/jpeg',
        sizeBytes: asset.size ?? 1024,
      });
      setGroupAvatarUrl(uploaded.url);
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Unable to upload group photo');
    } finally {
      setUploadingGroupPhoto(false);
    }
  }

  async function handleJoinGroupByCode() {
    if (!joinGroupCode.trim()) return;
    setErrorMsg(null);
    setBusyAction(true);
    try {
      const res = await mobileFetch<{ conversation: ConversationDTO }>('/api/v1/conversations/join-by-code', {
        method: 'POST',
        body: JSON.stringify({ code: joinGroupCode.trim() }),
      });
      setJoinGroupCode('');
      setShowNewModal(null);
      await queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
      router.push({ pathname: '/chat/[id]', params: { id: res.conversation.id, title: res.conversation.title ?? 'Group' } });
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Unable to join group invite');
    } finally {
      setBusyAction(false);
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
      setShowNewModal(null);
      setGroupTitle('');
      setGroupAvatarUrl(null);
      setSelectedPeers([]);
      await queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
      router.push({ pathname: '/chat/[id]', params: { id: res.conversation.id, title: res.conversation.title ?? 'Group' } });
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Failed to create group');
    } finally {
      setBusyAction(false);
    }
  }

  return (
    <SafeAreaView edges={['bottom']} style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.searchRow, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search chats..."
          placeholderTextColor={colors.muted}
          style={[styles.searchInput, { color: colors.text, backgroundColor: colors.subtle }]}
        />
        <Pressable
          onPress={() => void openSavedMessages()}
          disabled={busyAction}
          accessibilityLabel="Open Saved Messages"
          style={[styles.iconBtn, { backgroundColor: colors.subtle, borderColor: colors.border, borderWidth: 1 }]}
        >
          <Ionicons name="bookmark-outline" size={22} color={colors.primary} />
        </Pressable>
        <Pressable
          onPress={() => router.push('/contacts')}
          accessibilityLabel="Contacts"
          style={[styles.iconBtn, { backgroundColor: colors.subtle, borderColor: colors.border, borderWidth: 1 }]}
        >
          <Ionicons name="people-outline" size={22} color={colors.text} />
        </Pressable>
        <Pressable
          onPress={() => {
            setSelectedPeers([]);
            setGroupTitle('');
            setShowNewModal('chat');
          }}
          accessibilityLabel="New Chat"
          style={[styles.newBtn, { backgroundColor: colors.primary }]}
        >
          <Ionicons name="add" size={24} color="#FFF" />
        </Pressable>
      </View>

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
                {
                  backgroundColor: active ? colors.primary : colors.subtle,
                },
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
          <Ionicons name="archive-outline" size={16} color={showArchived ? colors.surface : colors.text} />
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
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={{ color: colors.muted, fontSize: 15, textAlign: 'center' }}>
                {showArchived
                  ? 'No archived chats.'
                  : filter === 'unread'
                    ? 'No unread conversations.'
                    : filter === 'groups'
                      ? 'No group chats yet.'
                      : 'No conversations yet. Tap + to start a new chat from Contacts.'}
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const other =
              item.type === 'DIRECT' ? item.participants.find((p) => p.userId !== user?.id)?.user : null;
            const title = labelForConv(item);
            const isOnline = other ? Boolean(onlineUsers[other.id] ?? other.isOnline) : false;

            return (
              <Pressable
                onPress={() => router.push({ pathname: '/chat/[id]', params: { id: item.id, title } })}
                onLongPress={() => setMenuConv(item)}
                style={[styles.row, { borderBottomColor: colors.border, backgroundColor: colors.surface }]}
              >
                <View style={[styles.avatar, { backgroundColor: colors.primarySoft }]}>
                  {item.type === 'SELF' ? (
                    <Ionicons name="bookmark" size={22} color={colors.primary} />
                  ) : (
                    <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 16 }}>
                      {title.slice(0, 2).toUpperCase()}
                    </Text>
                  )}
                  {isOnline && <View style={[styles.onlineDot, { borderColor: colors.surface }]} />}
                </View>

                <View style={{ flex: 1, gap: 3 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1 }}>
                      {Boolean(item.pinnedAt) && <Ionicons name="pin" size={14} color={colors.primary} />}
                      {item.notificationsMuted && <Ionicons name="volume-mute" size={14} color={colors.muted} />}
                      <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '700', fontSize: 16, flex: 1 }}>
                        {title}
                      </Text>
                    </View>
                    {item.lastMessageAt && (
                      <Text style={{ color: colors.muted, fontSize: 12 }}>
                        {new Date(item.lastMessageAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </Text>
                    )}
                    {(item.unreadCount > 0 || item.markedUnread) && (
                      <View style={[styles.badge, { backgroundColor: colors.primary }]}>
                        <Text style={{ color: '#FFF', fontSize: 12, fontWeight: '700' }}>
                          {item.unreadCount > 0 ? item.unreadCount : '•'}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 14 }}>
                    {item.draftBody
                      ? `Draft: ${item.draftBody}`
                      : item.lastMessage?.body || (item.type === 'GROUP' ? 'Group conversation' : 'Start chatting')}
                  </Text>
                </View>

                <Pressable
                  onPress={() => setMenuConv(item)}
                  accessibilityLabel={`Options for ${title}`}
                  style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Ionicons name="ellipsis-vertical" size={20} color={colors.muted} />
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
                  onPress={() =>
                    void updateConvPreference(menuConv.id, {
                      mutedUntil: menuConv.notificationsMuted
                        ? null
                        : new Date(Date.now() + 8 * 3600 * 1000).toISOString(),
                    })
                  }
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="notifications-off-outline" size={20} color={colors.text} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                    {menuConv.notificationsMuted ? 'Unmute Notifications' : 'Mute Notifications (8 hours)'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => void updateConvPreference(menuConv.id, { markedUnread: !menuConv.markedUnread })}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="mail-unread-outline" size={20} color={colors.text} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                    {menuConv.markedUnread ? 'Mark as Read' : 'Mark as Unread'}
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
                  onPress={() => void handleClearOrDelete(menuConv.id, 'clear')}
                  style={[styles.sheetAction, { borderColor: colors.border }]}
                >
                  <Ionicons name="brush-outline" size={20} color={colors.warning} />
                  <Text style={{ color: colors.warning, fontSize: 15, fontWeight: '600' }}>
                    Clear Chat History (Only Me)
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => void handleClearOrDelete(menuConv.id, 'delete')}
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

      {/* New Chat / Group Modal (Private Contacts) */}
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
              onPress={() => {
                setShowNewModal(showNewModal === 'group' ? 'chat' : 'group');
              }}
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
                  <Image
                    source={{ uri: resolveMobileFileUrl(groupAvatarUrl) }}
                    style={{ width: 48, height: 48, borderRadius: 12 }}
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
                placeholder="Group Name (e.g. Study Group)"
                placeholderTextColor={colors.muted}
                style={[styles.searchInput, { flex: 0, minHeight: 48, color: colors.text, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }]}
              />
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                value={joinGroupCode}
                onChangeText={setJoinGroupCode}
                autoCapitalize="characters"
                placeholder="Join group with invite code..."
                placeholderTextColor={colors.muted}
                style={[styles.searchInput, { color: colors.text, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }]}
              />
              <Pressable
                onPress={() => void handleJoinGroupByCode()}
                disabled={busyAction || !joinGroupCode.trim()}
                style={[styles.newBtn, { backgroundColor: colors.subtle, borderWidth: 1, borderColor: colors.border, width: 72 }]}
              >
                <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>Join</Text>
              </Pressable>
            </View>
          )}

          <TextInput
            value={peopleSearch}
            onChangeText={setPeopleSearch}
            placeholder="Filter saved contacts..."
            placeholderTextColor={colors.muted}
            style={[styles.searchInput, { flex: 0, minHeight: 48, color: colors.text, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }]}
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
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  searchInput: {
    flex: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 48,
    fontSize: 16,
  },
  iconBtn: {
    width: 48,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newBtn: {
    width: 48,
    height: 48,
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
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  filterPill: {
    paddingHorizontal: 14,
    minHeight: 38,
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
    minHeight: 72,
    borderBottomWidth: 1,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  onlineDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#16A34A',
    borderWidth: 2,
  },
  badge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginLeft: 4,
  },
  empty: { padding: 32, alignItems: 'center', justifyContent: 'center' },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(24,24,27,0.55)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    padding: 18,
    gap: 8,
  },
  sheetAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    borderBottomWidth: 1,
    paddingHorizontal: 4,
  },
  createGroupBtn: {
    borderRadius: 12,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
