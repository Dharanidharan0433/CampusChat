import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  Share,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import type { ContactDTO, ConversationDTO, GroupInviteDTO, PublicUserDTO } from '@mca/shared';
import { mobileFetch, uploadMobileFile } from '../lib/api';
import { clearConversationCache } from '../lib/offlineDb';
import { useMobileStore } from '../stores/useMobileStore';
import { UserAvatar } from './BrandHeader';
import { MobileAttachmentCard } from './MobileAttachmentCard';

interface SharedMediaEntry {
  attachment: {
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    url: string;
    durationMs?: number | null;
    isVoiceNote?: boolean;
  };
  messageId: string;
  senderDisplayName: string;
  createdAt: string;
}

interface SharedMediaResponse {
  media: SharedMediaEntry[];
  audio: SharedMediaEntry[];
  files: SharedMediaEntry[];
  links: Array<{ url: string; messageId: string; senderDisplayName: string; createdAt: string }>;
}

function formatLastSeen(user: PublicUserDTO): string {
  if (user.isOnline) return 'Online';
  if (!user.lastSeenAt) return 'Last seen recently';
  const d = new Date(user.lastSeenAt);
  if (Number.isNaN(d.getTime())) return 'Last seen recently';
  return `Last seen ${d.toLocaleDateString()} at ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

export function ConversationInfoSheet({
  visible,
  conversation,
  onClose,
  onConversationDeleted,
  onConversationCleared,
  onOpenSearch,
  onOpenDirectWithUser,
}: {
  visible: boolean;
  conversation: ConversationDTO | null;
  onClose: () => void;
  onConversationDeleted: () => void;
  onConversationCleared: () => void;
  onOpenSearch: () => void;
  onOpenDirectWithUser: (targetUserId: string) => void;
}) {
  const { user, colors } = useMobileStore();
  const queryClient = useQueryClient();

  const [mediaTab, setMediaTab] = useState<'media' | 'audio' | 'files' | 'links'>('media');
  const [editingGroup, setEditingGroup] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [showAddMembers, setShowAddMembers] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [selectedProfileMember, setSelectedProfileMember] = useState<PublicUserDTO | null>(null);

  const convId = conversation?.id ?? '';
  const isGroup = conversation?.type === 'GROUP';
  const isDirect = conversation?.type === 'DIRECT';
  const isSelf =
    isDirect &&
    Boolean(user) &&
    conversation.participants.every((p) => p.user.id === user?.id);
  const otherUser =
    isDirect && !isSelf
      ? conversation.participants.find((p) => p.user.id !== user?.id)?.user ?? null
      : null;
  const effectiveTarget = selectedProfileMember ?? otherUser;

  const myParticipant = conversation?.participants.find((p) => p.user.id === user?.id);
  const effectiveOwnerId = conversation?.ownerId ?? null;
  const isOwner = Boolean(user && isGroup && effectiveOwnerId === user.id);
  const isAdmin = Boolean(isGroup && (isOwner || myParticipant?.role === 'ADMIN'));
  const canInvite =
    isAdmin || Boolean(conversation?.membersCanInvite && myParticipant);

  const sharedMediaQuery = useQuery({
    queryKey: ['shared-media', convId],
    queryFn: () => mobileFetch<SharedMediaResponse>(`/api/v1/conversations/${convId}/shared-media`),
    enabled: visible && Boolean(convId),
  });

  const contactsQuery = useQuery({
    queryKey: ['mobile-contacts'],
    queryFn: () => mobileFetch<{ contacts: ContactDTO[] }>('/api/v1/contacts'),
    enabled: visible && (showAddMembers || isDirect),
  });

  const invitesQuery = useQuery({
    queryKey: ['group-invites', convId],
    queryFn: () => mobileFetch<{ invites: GroupInviteDTO[] }>(`/api/v1/conversations/${convId}/invites`),
    enabled: visible && isGroup && canInvite,
  });

  const blocksQuery = useQuery({
    queryKey: ['safety-blocks'],
    queryFn: () => mobileFetch<{ blocks: Array<{ user: { id: string } }> }>('/api/v1/blocks'),
    enabled: visible && Boolean(effectiveTarget),
  });

  const invalidateConv = () => {
    void queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
    void queryClient.invalidateQueries({ queryKey: ['mobile-messages', convId] });
  };

  const patchGroupMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      mobileFetch<{ conversation: ConversationDTO }>(`/api/v1/conversations/${convId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setEditingGroup(false);
      invalidateConv();
    },
    onError: (err) => Alert.alert('Update failed', err instanceof Error ? err.message : 'Unable to save changes'),
  });

  const prefMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      mobileFetch(`/api/v1/conversations/${convId}/preferences`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: invalidateConv,
    onError: (err) => Alert.alert('Error', err instanceof Error ? err.message : 'Unable to update preferences'),
  });

  const addMemberMutation = useMutation({
    mutationFn: (targetUserId: string) =>
      mobileFetch(`/api/v1/conversations/${convId}/participants`, {
        method: 'POST',
        body: JSON.stringify({ userId: targetUserId }),
      }),
    onSuccess: () => {
      invalidateConv();
      Alert.alert('Member added', 'Member added to the group.');
    },
    onError: (err) => Alert.alert('Cannot add member', err instanceof Error ? err.message : 'Request failed'),
  });

  const memberRoleMutation = useMutation({
    mutationFn: ({ targetId, role }: { targetId: string; role: 'ADMIN' | 'MEMBER' }) =>
      mobileFetch(`/api/v1/conversations/${convId}/participants/${targetId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      }),
    onSuccess: invalidateConv,
    onError: (err) => Alert.alert('Role update failed', err instanceof Error ? err.message : 'Request failed'),
  });

  const removeMemberMutation = useMutation({
    mutationFn: (targetId: string) =>
      mobileFetch(`/api/v1/conversations/${convId}/participants/${targetId}`, { method: 'DELETE' }),
    onSuccess: invalidateConv,
    onError: (err) => Alert.alert('Cannot remove member', err instanceof Error ? err.message : 'Request failed'),
  });

  const transferOwnerMutation = useMutation({
    mutationFn: (newOwnerId: string) =>
      mobileFetch(`/api/v1/conversations/${convId}/transfer-ownership`, {
        method: 'POST',
        body: JSON.stringify({ newOwnerId }),
      }),
    onSuccess: () => {
      invalidateConv();
      Alert.alert('Ownership transferred', 'You are now a regular admin.');
    },
    onError: (err) => Alert.alert('Transfer failed', err instanceof Error ? err.message : 'Request failed'),
  });

  const createInviteMutation = useMutation({
    mutationFn: () =>
      mobileFetch<{ invite: GroupInviteDTO }>(`/api/v1/conversations/${convId}/invites`, {
        method: 'POST',
        body: JSON.stringify({ expiresInHours: 168 }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['group-invites', convId] });
    },
    onError: (err) => Alert.alert('Invite failed', err instanceof Error ? err.message : 'Unable to create invite'),
  });

  const revokeInviteMutation = useMutation({
    mutationFn: (inviteId: string) =>
      mobileFetch(`/api/v1/conversations/${convId}/invites/${inviteId}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['group-invites', convId] }),
  });

  const savedContactForTarget =
    effectiveTarget && contactsQuery.data?.contacts
      ? contactsQuery.data.contacts.find(
          (c) => c.contactUser?.id === effectiveTarget.id || c.contactUserId === effectiveTarget.id,
        ) ?? null
      : null;

  const isTargetBlocked = Boolean(
    effectiveTarget && blocksQuery.data?.blocks.some((b) => b.user.id === effectiveTarget.id),
  );

  const toggleBlockMutation = useMutation({
    mutationFn: async () => {
      if (!effectiveTarget) return;
      if (isTargetBlocked) {
        await mobileFetch(`/api/v1/blocks/${effectiveTarget.id}`, { method: 'DELETE' });
      } else {
        await mobileFetch(`/api/v1/blocks/${effectiveTarget.id}`, { method: 'POST', body: JSON.stringify({}) });
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['safety-blocks'] });
      void queryClient.invalidateQueries({ queryKey: ['mobile-contacts'] });
      invalidateConv();
    },
  });

  const handleGroupPhotoPick = async () => {
    if (!isAdmin || uploadingPhoto) return;
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission needed', 'Allow photo library access to update the group icon.');
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });
    if (picked.canceled || !picked.assets[0]) return;
    const asset = picked.assets[0];
    setUploadingPhoto(true);
    try {
      const uploaded = await uploadMobileFile({
        uri: asset.uri,
        fileName: asset.fileName ?? `group-${Date.now()}.jpg`,
        mimeType: asset.mimeType ?? 'image/jpeg',
        ...(typeof asset.fileSize === 'number' && asset.fileSize > 0 ? { sizeBytes: asset.fileSize } : {}),
      });
      await patchGroupMutation.mutateAsync({ avatarUrl: uploaded.url });
      await queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
    } catch (err) {
      Alert.alert('Photo update failed', err instanceof Error ? err.message : 'Unable to upload photo');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const participantIds = new Set(conversation?.participants.map((p) => p.user.id) ?? []);
  const eligibleContactsToAdd = (contactsQuery.data?.contacts ?? []).filter(
    (c) =>
      c.isRegistered &&
      c.contactUser &&
      !participantIds.has(c.contactUser.id) &&
      (c.displayName.toLowerCase().includes(memberSearch.trim().toLowerCase()) ||
        (c.contactUser.displayName ?? '').toLowerCase().includes(memberSearch.trim().toLowerCase())),
  );

  if (!conversation) return null;

  const isMuted =
    Boolean(conversation.notificationsMuted) ||
    Boolean(conversation.mutedUntil && new Date(conversation.mutedUntil) > new Date());

  const showMuteMenu = () => {
    if (isMuted) {
      Alert.alert('Notification Settings', 'Unmute notifications for this chat?', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unmute',
          onPress: () => prefMutation.mutate({ notificationsMuted: false, mutedUntil: null }),
        },
      ]);
      return;
    }
    Alert.alert('Mute Notifications', 'Choose mute duration', [
      {
        text: '1 hour',
        onPress: () =>
          prefMutation.mutate({
            notificationsMuted: true,
            mutedUntil: new Date(Date.now() + 3600 * 1000).toISOString(),
          }),
      },
      {
        text: '8 hours',
        onPress: () =>
          prefMutation.mutate({
            notificationsMuted: true,
            mutedUntil: new Date(Date.now() + 8 * 3600 * 1000).toISOString(),
          }),
      },
      {
        text: '7 days',
        onPress: () =>
          prefMutation.mutate({
            notificationsMuted: true,
            mutedUntil: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
          }),
      },
      {
        text: 'Always',
        onPress: () => prefMutation.mutate({ notificationsMuted: true, mutedUntil: null }),
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const confirmClearChat = () => {
    Alert.alert(
      'Clear Chat',
      'Remove all messages in this conversation for your account? Other participants keep their copies.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear Chat',
          style: 'destructive',
          onPress: () => {
            void mobileFetch(`/api/v1/conversations/${convId}/clear`, { method: 'POST' }).then(async () => {
              await clearConversationCache(convId);
              invalidateConv();
              onConversationCleared();
              onClose();
            });
          },
        },
      ],
    );
  };

  const confirmDeleteChat = () => {
    Alert.alert('Delete Conversation', 'Remove this conversation from your chat list?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete Chat',
        style: 'destructive',
        onPress: () => {
          void mobileFetch(`/api/v1/conversations/${convId}`, { method: 'DELETE' }).then(async () => {
            await clearConversationCache(convId);
            invalidateConv();
            onClose();
            onConversationDeleted();
          });
        },
      },
    ]);
  };

  const confirmLeaveGroup = () => {
    Alert.alert('Leave Group', `Leave ${conversation.title ?? 'this group'}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: () => {
          void mobileFetch(`/api/v1/conversations/${convId}/leave`, { method: 'POST' })
            .then(async () => {
              await clearConversationCache(convId);
              invalidateConv();
              onClose();
              onConversationDeleted();
            })
            .catch((err) => Alert.alert('Cannot leave', err instanceof Error ? err.message : 'Request failed'));
        },
      },
    ]);
  };

  const confirmDestroyGroup = () => {
    Alert.alert(
      'Delete Group for Everyone',
      'This permanently deletes the group and its message history for all members.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Group',
          style: 'destructive',
          onPress: () => {
            void mobileFetch(`/api/v1/conversations/${convId}/destroy`, { method: 'DELETE' }).then(async () => {
              await clearConversationCache(convId);
              invalidateConv();
              onClose();
              onConversationDeleted();
            });
          },
        },
      ],
    );
  };

  const headerTitle = selectedProfileMember
    ? 'Member Info'
    : isSelf
      ? 'Saved Messages'
      : isGroup
        ? 'Group Info'
        : 'Contact Info';

  const mediaData = sharedMediaQuery.data;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
        {/* Top bar */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 14,
            paddingVertical: 12,
            backgroundColor: colors.surface,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
          }}
        >
          <Pressable
            onPress={() => {
              if (selectedProfileMember) setSelectedProfileMember(null);
              else onClose();
            }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, padding: 4 }}
          >
            <Ionicons name="arrow-back" size={22} color={colors.text} />
            <Text style={{ fontSize: 17, fontWeight: '700', color: colors.text }}>{headerTitle}</Text>
          </Pressable>
          {isGroup && !selectedProfileMember && isAdmin && !editingGroup ? (
            <Pressable
              onPress={() => {
                setEditTitle(conversation.title ?? '');
                setEditDesc(conversation.description ?? '');
                setEditingGroup(true);
              }}
              style={{ paddingHorizontal: 10, paddingVertical: 6 }}
            >
              <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>Edit</Text>
            </Pressable>
          ) : null}
        </View>

        <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}>
          {/* Hero Header Card */}
          <View
            style={{
              backgroundColor: colors.surface,
              borderRadius: 16,
              padding: 18,
              alignItems: 'center',
              borderWidth: 1,
              borderColor: colors.border,
              gap: 10,
            }}
          >
            <Pressable onPress={() => { if (isGroup && isAdmin && !selectedProfileMember) void handleGroupPhotoPick(); }}>
              <UserAvatar
                name={
                  selectedProfileMember?.displayName ??
                  (isSelf ? 'Saved Messages' : isGroup ? conversation.title ?? 'Group' : otherUser?.displayName ?? 'Contact')
                }
                uri={
                  selectedProfileMember
                    ? selectedProfileMember.avatarUrl
                    : isGroup
                      ? conversation.avatarUrl
                      : otherUser?.avatarUrl
                }
                size={84}
                isGroup={isGroup && !selectedProfileMember}
                isSelf={isSelf && !selectedProfileMember}
                online={Boolean(!isGroup && !isSelf && effectiveTarget?.isOnline)}
              />
              {isGroup && isAdmin && !selectedProfileMember ? (
                <View
                  style={{
                    position: 'absolute',
                    right: 0,
                    bottom: 0,
                    width: 28,
                    height: 28,
                    borderRadius: 14,
                    backgroundColor: colors.primary,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderWidth: 2,
                    borderColor: colors.surface,
                  }}
                >
                  {uploadingPhoto ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Ionicons name="camera" size={14} color="#FFFFFF" />
                  )}
                </View>
              ) : null}
            </Pressable>

            {editingGroup && isGroup && !selectedProfileMember ? (
              <View style={{ width: '100%', gap: 10, marginTop: 6 }}>
                <TextInput
                  value={editTitle}
                  onChangeText={setEditTitle}
                  placeholder="Group name"
                  placeholderTextColor={colors.muted}
                  style={{
                    backgroundColor: colors.background,
                    borderWidth: 1,
                    borderColor: colors.border,
                    borderRadius: 10,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    color: colors.text,
                    fontSize: 15,
                    fontWeight: '600',
                  }}
                />
                <TextInput
                  value={editDesc}
                  onChangeText={setEditDesc}
                  placeholder="Group description (optional)"
                  placeholderTextColor={colors.muted}
                  multiline
                  style={{
                    backgroundColor: colors.background,
                    borderWidth: 1,
                    borderColor: colors.border,
                    borderRadius: 10,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    color: colors.text,
                    minHeight: 70,
                  }}
                />
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Pressable
                    onPress={() => setEditingGroup(false)}
                    style={{
                      flex: 1,
                      paddingVertical: 10,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: colors.border,
                      alignItems: 'center',
                    }}
                  >
                    <Text style={{ color: colors.text, fontWeight: '600' }}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    onPress={() =>
                      patchGroupMutation.mutate({
                        title: editTitle.trim(),
                        description: editDesc.trim() || null,
                      })
                    }
                    disabled={!editTitle.trim() || patchGroupMutation.isPending}
                    style={{
                      flex: 1,
                      paddingVertical: 10,
                      borderRadius: 10,
                      backgroundColor: colors.primary,
                      alignItems: 'center',
                    }}
                  >
                    <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>
                      {patchGroupMutation.isPending ? 'Saving...' : 'Save'}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <>
                <Text style={{ fontSize: 20, fontWeight: '800', color: colors.text, textAlign: 'center' }}>
                  {selectedProfileMember?.displayName ??
                    (isSelf
                      ? 'Saved Messages'
                      : isGroup
                        ? conversation.title ?? 'Group Chat'
                        : otherUser?.displayName ?? 'Contact')}
                </Text>
                {selectedProfileMember ? (
                  <Text style={{ color: colors.muted, fontSize: 13 }}>{formatLastSeen(selectedProfileMember)}</Text>
                ) : isGroup ? (
                  <Text style={{ color: colors.muted, fontSize: 13 }}>
                    Group · {conversation.participants.length} {conversation.participants.length === 1 ? 'member' : 'members'}
                  </Text>
                ) : isSelf ? (
                  <Text style={{ color: colors.muted, fontSize: 13, textAlign: 'center' }}>
                    Your private space for notes, links & files across devices.
                  </Text>
                ) : otherUser ? (
                  <Text style={{ color: otherUser.isOnline ? colors.success : colors.muted, fontSize: 13, fontWeight: '600' }}>
                    {formatLastSeen(otherUser)}
                  </Text>
                ) : null}

                {isGroup && !selectedProfileMember && conversation.description ? (
                  <Text style={{ color: colors.text, fontSize: 14, textAlign: 'center', marginTop: 2 }}>
                    {conversation.description}
                  </Text>
                ) : null}

                {effectiveTarget?.bio ? (
                  <Text style={{ color: colors.text, fontSize: 14, textAlign: 'center', marginTop: 2 }}>
                    {effectiveTarget.bio}
                  </Text>
                ) : null}

                {effectiveTarget && (effectiveTarget.phoneNumber || effectiveTarget.email) ? (
                  <View style={{ marginTop: 4, gap: 4, alignItems: 'center' }}>
                    {effectiveTarget.phoneNumber ? (
                      <Text style={{ color: colors.muted, fontSize: 13 }}>{effectiveTarget.phoneNumber}</Text>
                    ) : null}
                    {effectiveTarget.email ? (
                      <Text style={{ color: colors.muted, fontSize: 13 }}>{effectiveTarget.email}</Text>
                    ) : null}
                  </View>
                ) : null}
              </>
            )}

            {/* Quick Action Bar */}
            {!selectedProfileMember ? (
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 8, width: '100%' }}>
                <Pressable
                  onPress={showMuteMenu}
                  style={{
                    flex: 1,
                    backgroundColor: colors.subtle,
                    borderRadius: 12,
                    paddingVertical: 10,
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <Ionicons
                    name={isMuted ? 'notifications-off-outline' : 'notifications-outline'}
                    size={20}
                    color={isMuted ? colors.warning : colors.text}
                  />
                  <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>
                    {isMuted ? 'Muted' : 'Mute'}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    onClose();
                    onOpenSearch();
                  }}
                  style={{
                    flex: 1,
                    backgroundColor: colors.subtle,
                    borderRadius: 12,
                    paddingVertical: 10,
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <Ionicons name="search-outline" size={20} color={colors.text} />
                  <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>Search</Text>
                </Pressable>
                {isGroup && isAdmin ? (
                  <Pressable
                    onPress={() => setShowAddMembers((v) => !v)}
                    style={{
                      flex: 1,
                      backgroundColor: colors.primarySoft,
                      borderRadius: 12,
                      paddingVertical: 10,
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    <Ionicons name="person-add-outline" size={20} color={colors.primary} />
                    <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primary }}>Add Member</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : (
              <Pressable
                onPress={() => {
                  const id = selectedProfileMember.id;
                  setSelectedProfileMember(null);
                  onClose();
                  onOpenDirectWithUser(id);
                }}
                style={{
                  marginTop: 6,
                  backgroundColor: colors.primary,
                  paddingHorizontal: 18,
                  paddingVertical: 10,
                  borderRadius: 12,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <Ionicons name="chatbubble-outline" size={18} color="#FFFFFF" />
                <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>Message {selectedProfileMember.displayName}</Text>
              </Pressable>
            )}
          </View>

          {/* Add Members Panel */}
          {isGroup && !selectedProfileMember && showAddMembers && isAdmin ? (
            <View
              style={{
                backgroundColor: colors.surface,
                borderRadius: 16,
                padding: 14,
                borderWidth: 1,
                borderColor: colors.primary,
                gap: 10,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 15, fontWeight: '700', color: colors.text }}>
                  Add from Saved Contacts
                </Text>
                <Pressable onPress={() => setShowAddMembers(false)}>
                  <Ionicons name="close" size={20} color={colors.muted} />
                </Pressable>
              </View>
              <TextInput
                value={memberSearch}
                onChangeText={setMemberSearch}
                placeholder="Search contacts..."
                placeholderTextColor={colors.muted}
                style={{
                  backgroundColor: colors.background,
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  color: colors.text,
                }}
              />
              {contactsQuery.isLoading ? (
                <ActivityIndicator color={colors.primary} />
              ) : eligibleContactsToAdd.length === 0 ? (
                <Text style={{ color: colors.muted, fontSize: 13 }}>
                  No eligible registered contacts left to add. Share the group invite link below or add contacts first.
                </Text>
              ) : (
                eligibleContactsToAdd.map((c) => (
                  <View
                    key={c.id}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingVertical: 8,
                      borderTopWidth: 1,
                      borderTopColor: colors.border,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                      <UserAvatar name={c.displayName} uri={c.contactUser?.avatarUrl} size={36} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: '600', color: colors.text }} numberOfLines={1}>
                          {c.displayName}
                        </Text>
                        <Text style={{ fontSize: 12, color: colors.muted }} numberOfLines={1}>
                          {c.phoneNumber ?? c.email ?? 'Registered'}
                        </Text>
                      </View>
                    </View>
                    <Pressable
                      onPress={() => c.contactUser && addMemberMutation.mutate(c.contactUser.id)}
                      disabled={addMemberMutation.isPending}
                      style={{
                        backgroundColor: colors.primary,
                        paddingHorizontal: 12,
                        paddingVertical: 6,
                        borderRadius: 8,
                      }}
                    >
                      <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 12 }}>Add</Text>
                    </Pressable>
                  </View>
                ))
              )}
            </View>
          ) : null}

          {/* Contact Actions (Save contact / Block / Clear / Delete) */}
          {effectiveTarget ? (
            <View
              style={{
                backgroundColor: colors.surface,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: colors.border,
                overflow: 'hidden',
              }}
            >
              <Pressable
                onPress={() => {
                  if (savedContactForTarget) {
                    Alert.alert('Remove Contact', `Remove ${effectiveTarget.displayName} from your contacts?`, [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Remove',
                        style: 'destructive',
                        onPress: () => {
                          void mobileFetch(`/api/v1/contacts/${savedContactForTarget.id}`, {
                            method: 'DELETE',
                          }).then(() => void queryClient.invalidateQueries({ queryKey: ['mobile-contacts'] }));
                        },
                      },
                    ]);
                  } else {
                    void mobileFetch('/api/v1/contacts', {
                      method: 'POST',
                      body: JSON.stringify({
                        displayName: effectiveTarget.displayName,
                        contactUserId: effectiveTarget.id,
                        email: effectiveTarget.email ?? undefined,
                        phoneNumber: effectiveTarget.phoneNumber ?? undefined,
                      }),
                    })
                      .then(() => {
                        void queryClient.invalidateQueries({ queryKey: ['mobile-contacts'] });
                        Alert.alert('Saved', `${effectiveTarget.displayName} added to your contacts.`);
                      })
                      .catch((err) => Alert.alert('Unable to add', err instanceof Error ? err.message : 'No identifier available'));
                  }
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 14,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.border,
                }}
              >
                <Ionicons
                  name={savedContactForTarget ? 'person-remove-outline' : 'person-add-outline'}
                  size={20}
                  color={colors.primary}
                />
                <Text style={{ fontWeight: '600', color: colors.text, fontSize: 15 }}>
                  {savedContactForTarget ? 'Remove from Contacts' : 'Add to Contacts'}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  Alert.alert(
                    isTargetBlocked ? 'Unblock User' : 'Block User',
                    isTargetBlocked
                      ? `Allow ${effectiveTarget.displayName} to message and match with you again?`
                      : `Block ${effectiveTarget.displayName}? They will not be able to send you direct messages.`,
                    [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: isTargetBlocked ? 'Unblock' : 'Block',
                        style: isTargetBlocked ? 'default' : 'destructive',
                        onPress: () => toggleBlockMutation.mutate(),
                      },
                    ],
                  );
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 14,
                }}
              >
                <Ionicons
                  name={isTargetBlocked ? 'checkmark-circle-outline' : 'ban-outline'}
                  size={20}
                  color={colors.danger}
                />
                <Text style={{ fontWeight: '600', color: colors.danger, fontSize: 15 }}>
                  {isTargetBlocked ? `Unblock ${effectiveTarget.displayName}` : `Block ${effectiveTarget.displayName}`}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {/* Group Settings / Invite Links / Members */}
          {isGroup && !selectedProfileMember ? (
            <>
              {isAdmin ? (
                <View
                  style={{
                    backgroundColor: colors.surface,
                    borderRadius: 16,
                    padding: 14,
                    borderWidth: 1,
                    borderColor: colors.border,
                    gap: 12,
                  }}
                >
                  <Text style={{ fontSize: 14, fontWeight: '700', color: colors.muted }}>
                    GROUP PERMISSIONS
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <View style={{ flex: 1, paddingRight: 10 }}>
                      <Text style={{ fontWeight: '600', color: colors.text }}>Only admins can send messages</Text>
                      <Text style={{ fontSize: 12, color: colors.muted }}>
                        Turn on to make this group read-only for regular members.
                      </Text>
                    </View>
                    <Switch
                      value={conversation.postingPolicy === 'ADMINS_ONLY'}
                      onValueChange={(val) =>
                        patchGroupMutation.mutate({ postingPolicy: val ? 'ADMINS_ONLY' : 'ALL_MEMBERS' })
                      }
                    />
                  </View>
                  <View style={{ height: 1, backgroundColor: colors.border }} />
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <View style={{ flex: 1, paddingRight: 10 }}>
                      <Text style={{ fontWeight: '600', color: colors.text }}>Members can share invite links</Text>
                      <Text style={{ fontSize: 12, color: colors.muted }}>
                        Allow any group member to generate an invite link.
                      </Text>
                    </View>
                    <Switch
                      value={Boolean(conversation.membersCanInvite)}
                      onValueChange={(val) => patchGroupMutation.mutate({ membersCanInvite: val })}
                    />
                  </View>
                </View>
              ) : null}

              {canInvite ? (
                <View
                  style={{
                    backgroundColor: colors.surface,
                    borderRadius: 16,
                    padding: 14,
                    borderWidth: 1,
                    borderColor: colors.border,
                    gap: 10,
                  }}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: 14, fontWeight: '700', color: colors.muted }}>INVITE LINKS</Text>
                    <Pressable
                      onPress={() => createInviteMutation.mutate()}
                      disabled={createInviteMutation.isPending}
                      style={{
                        backgroundColor: colors.primarySoft,
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 8,
                      }}
                    >
                      <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 12 }}>
                        {createInviteMutation.isPending ? 'Creating...' : '+ New Link'}
                      </Text>
                    </Pressable>
                  </View>
                  {(invitesQuery.data?.invites ?? []).length === 0 ? (
                    <Text style={{ color: colors.muted, fontSize: 13 }}>
                      No active invite links yet. Create one to invite friends quickly.
                    </Text>
                  ) : (
                    (invitesQuery.data?.invites ?? []).map((inv) => (
                      <View
                        key={inv.id}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingVertical: 6,
                          borderTopWidth: 1,
                          borderTopColor: colors.border,
                        }}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontWeight: '700', color: colors.text }}>{inv.code}</Text>
                          <Text style={{ fontSize: 11, color: colors.muted }}>Uses: {inv.useCount}</Text>
                        </View>
                        <View style={{ flexDirection: 'row', gap: 10 }}>
                          <Pressable
                            onPress={() => {
                              void Clipboard.setStringAsync(inv.code);
                              Alert.alert('Copied', `Group invite code ${inv.code} copied.`);
                            }}
                          >
                            <Ionicons name="copy-outline" size={18} color={colors.primary} />
                          </Pressable>
                          <Pressable
                            onPress={() => {
                              void Share.share({
                                message: `Join my CampusChat group "${conversation.title ?? 'Group'}" with invite code: ${inv.code}`,
                              });
                            }}
                          >
                            <Ionicons name="share-social-outline" size={18} color={colors.primary} />
                          </Pressable>
                          {isAdmin ? (
                            <Pressable
                              onPress={() => {
                                Alert.alert('Revoke Invite', `Revoke code ${inv.code}?`, [
                                  { text: 'Cancel', style: 'cancel' },
                                  {
                                    text: 'Revoke',
                                    style: 'destructive',
                                    onPress: () => revokeInviteMutation.mutate(inv.id),
                                  },
                                ]);
                              }}
                            >
                              <Ionicons name="trash-outline" size={18} color={colors.danger} />
                            </Pressable>
                          ) : null}
                        </View>
                      </View>
                    ))
                  )}
                </View>
              ) : null}

              {/* Members List */}
              <View
                style={{
                  backgroundColor: colors.surface,
                  borderRadius: 16,
                  padding: 14,
                  borderWidth: 1,
                  borderColor: colors.border,
                  gap: 10,
                }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 14, fontWeight: '700', color: colors.muted }}>
                    MEMBERS ({conversation.participants.length})
                  </Text>
                  {isAdmin ? (
                    <Pressable onPress={() => setShowAddMembers(true)}>
                      <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>+ Add Members</Text>
                    </Pressable>
                  ) : null}
                </View>

                {conversation.participants.map((p) => {
                  const memberIsOwner = effectiveOwnerId === p.user.id;
                  const memberIsAdmin = p.role === 'ADMIN';
                  const isMe = p.user.id === user?.id;

                  return (
                    <Pressable
                      key={p.user.id}
                      onPress={() => {
                        if (!isMe) setSelectedProfileMember(p.user);
                      }}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        paddingVertical: 8,
                        borderTopWidth: 1,
                        borderTopColor: colors.border,
                        gap: 10,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                        <UserAvatar
                          name={p.user.displayName}
                          uri={p.user.avatarUrl}
                          size={40}
                          online={Boolean(p.user.isOnline)}
                        />
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontWeight: '700', color: colors.text }} numberOfLines={1}>
                            {p.user.displayName} {isMe ? '(You)' : ''}
                          </Text>
                          <Text style={{ fontSize: 12, color: colors.muted }} numberOfLines={1}>
                            {memberIsOwner ? 'Owner' : memberIsAdmin ? 'Group Admin' : 'Member'}
                            {p.user.isOnline ? ' · Online' : ''}
                          </Text>
                        </View>
                      </View>

                      {isAdmin && !isMe && !memberIsOwner ? (
                        <Pressable
                          onPress={() => {
                            const buttons: Array<{
                              text: string;
                              style?: 'default' | 'cancel' | 'destructive';
                              onPress?: () => void;
                            }> = [
                              {
                                text: memberIsAdmin ? 'Dismiss as Admin' : 'Make Group Admin',
                                onPress: () =>
                                  memberRoleMutation.mutate({
                                    targetId: p.user.id,
                                    role: memberIsAdmin ? 'MEMBER' : 'ADMIN',
                                  }),
                              },
                            ];
                            if (isOwner) {
                              buttons.push({
                                text: 'Transfer Ownership',
                                onPress: () =>
                                  Alert.alert(
                                    'Transfer Ownership',
                                    `Make ${p.user.displayName} the owner of this group?`,
                                    [
                                      { text: 'Cancel', style: 'cancel' },
                                      {
                                        text: 'Transfer',
                                        onPress: () => transferOwnerMutation.mutate(p.user.id),
                                      },
                                    ],
                                  ),
                              });
                            }
                            buttons.push({
                              text: 'Remove from Group',
                              style: 'destructive',
                              onPress: () =>
                                Alert.alert('Remove Member', `Remove ${p.user.displayName} from this group?`, [
                                  { text: 'Cancel', style: 'cancel' },
                                  {
                                    text: 'Remove',
                                    style: 'destructive',
                                    onPress: () => removeMemberMutation.mutate(p.user.id),
                                  },
                                ]),
                            });
                            buttons.push({ text: 'Cancel', style: 'cancel' });
                            Alert.alert(p.user.displayName, 'Manage member permissions', buttons);
                          }}
                          hitSlop={8}
                          style={{ padding: 6 }}
                        >
                          <Ionicons name="ellipsis-vertical" size={18} color={colors.muted} />
                        </Pressable>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}

          {/* Shared Media / Audio / Docs / Links */}
          {!selectedProfileMember ? (
            <View
              style={{
                backgroundColor: colors.surface,
                borderRadius: 16,
                padding: 14,
                borderWidth: 1,
                borderColor: colors.border,
                gap: 12,
              }}
            >
              <Text style={{ fontSize: 14, fontWeight: '700', color: colors.muted }}>
                SHARED MEDIA & LINKS
              </Text>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {(
                  [
                    ['media', 'Media', mediaData?.media.length ?? 0],
                    ['audio', 'Audio', mediaData?.audio.length ?? 0],
                    ['files', 'Docs', mediaData?.files.length ?? 0],
                    ['links', 'Links', mediaData?.links.length ?? 0],
                  ] as const
                ).map(([key, label, count]) => {
                  const active = mediaTab === key;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => setMediaTab(key)}
                      style={{
                        flex: 1,
                        paddingVertical: 7,
                        borderRadius: 8,
                        alignItems: 'center',
                        backgroundColor: active ? colors.primary : colors.subtle,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '700',
                          color: active ? '#FFFFFF' : colors.text,
                        }}
                      >
                        {label} ({count})
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {sharedMediaQuery.isLoading ? (
                <ActivityIndicator color={colors.primary} />
              ) : mediaTab === 'links' ? (
                (mediaData?.links ?? []).length === 0 ? (
                  <Text style={{ color: colors.muted, fontSize: 13 }}>No links shared yet.</Text>
                ) : (
                  (mediaData?.links ?? []).slice(0, 20).map((lnk, idx) => (
                    <Pressable
                      key={`${lnk.messageId}-${idx}`}
                      onPress={() => void Linking.openURL(lnk.url).catch(() => undefined)}
                      style={{
                        paddingVertical: 8,
                        borderTopWidth: idx === 0 ? 0 : 1,
                        borderTopColor: colors.border,
                      }}
                    >
                      <Text style={{ color: colors.primary, fontWeight: '600', fontSize: 13 }} numberOfLines={2}>
                        {lnk.url}
                      </Text>
                      <Text style={{ color: colors.muted, fontSize: 11, marginTop: 2 }}>
                        Shared by {lnk.senderDisplayName}
                      </Text>
                    </Pressable>
                  ))
                )
              ) : (
                (() => {
                  const list =
                    mediaTab === 'media'
                      ? mediaData?.media ?? []
                      : mediaTab === 'audio'
                        ? mediaData?.audio ?? []
                        : mediaData?.files ?? [];
                  if (list.length === 0) {
                    return <Text style={{ color: colors.muted, fontSize: 13 }}>Nothing shared in this tab yet.</Text>;
                  }
                  return list.slice(0, 20).map((item) => (
                    <MobileAttachmentCard
                      key={item.attachment.id}
                      attachment={item.attachment}
                      title={item.attachment.originalName}
                    />
                  ));
                })()
              )}
            </View>
          ) : null}

          {/* Destructive Conversation Actions */}
          {!selectedProfileMember ? (
            <View
              style={{
                backgroundColor: colors.surface,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: colors.border,
                overflow: 'hidden',
              }}
            >
              <Pressable
                onPress={confirmClearChat}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 14,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.border,
                }}
              >
                <Ionicons name="trash-bin-outline" size={20} color={colors.warning} />
                <Text style={{ fontWeight: '600', color: colors.text, fontSize: 15 }}>Clear Chat History</Text>
              </Pressable>

              {isGroup ? (
                <>
                  <Pressable
                    onPress={confirmLeaveGroup}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      padding: 14,
                      borderBottomWidth: isOwner ? 1 : 0,
                      borderBottomColor: colors.border,
                    }}
                  >
                    <Ionicons name="exit-outline" size={20} color={colors.danger} />
                    <Text style={{ fontWeight: '700', color: colors.danger, fontSize: 15 }}>Exit Group</Text>
                  </Pressable>
                  {isOwner ? (
                    <Pressable
                      onPress={confirmDestroyGroup}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
                    >
                      <Ionicons name="trash-outline" size={20} color={colors.danger} />
                      <Text style={{ fontWeight: '700', color: colors.danger, fontSize: 15 }}>
                        Delete Group for Everyone
                      </Text>
                    </Pressable>
                  ) : null}
                </>
              ) : (
                <Pressable
                  onPress={confirmDeleteChat}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
                >
                  <Ionicons name="trash-outline" size={20} color={colors.danger} />
                  <Text style={{ fontWeight: '700', color: colors.danger, fontSize: 15 }}>Delete Chat</Text>
                </Pressable>
              )}
            </View>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
