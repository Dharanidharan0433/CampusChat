import { useState, type ChangeEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  Camera,
  Check,
  Copy,
  Crown,
  Flag,
  FolderOpen,
  Link2,
  Pin,
  Plus,
  QrCode,
  RefreshCw,
  Shield,
  Trash2,
  UserMinus,
  UserPlus,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  CommunityDTO,
  CommunityInviteDTO,
  CommunityRole,
  ContactDTO,
  ConversationDTO,
  EnrollmentStatus,
  GroupInviteDTO,
  MessageDTO,
  PublicUserDTO,
} from '@mca/shared';
import { apiFetch, ApiError, resolveFileUrl, uploadFileAttachment } from '../lib/api';
import { AttachmentCard } from './AttachmentCard';
import { useAppStore } from '../stores/useAppStore';
import { Avatar } from './ui';

interface CommunityMemberRow {
  userId: string;
  role: CommunityRole;
  status: EnrollmentStatus;
  mutedUntil: string | null;
  user: PublicUserDTO;
}

export function DetailsDrawer({
  conversation,
  community,
  onBlockUser,
  onReportUser,
  onUpdateMemberRole,
  onMuteMember,
  onKickMember,
  onLeaveCommunity,
}: {
  conversation: ConversationDTO | null;
  community: CommunityDTO | null;
  onBlockUser: (userId: string) => void;
  onReportUser: (user: PublicUserDTO) => void;
  onUpdateMemberRole: (communityId: string, userId: string, role: 'ADMIN' | 'MODERATOR' | 'MEMBER') => void;
  onMuteMember: (communityId: string, userId: string) => void;
  onKickMember: (communityId: string, userId: string) => void;
  onLeaveCommunity: (communityId: string) => void;
}) {
  const queryClient = useQueryClient();
  const { user, isDetailsOpen, setDetailsOpen, onlineUsers } = useAppStore();
  const [tab, setTab] = useState<'info' | 'pins' | 'shared'>('info');
  const [sharedFilter, setSharedFilter] = useState<'media' | 'audio' | 'files' | 'links'>('media');
  const [pendingPolicy, setPendingPolicy] = useState<{ id: string; val: 'ALL_MEMBERS' | 'ADMINS_ONLY' } | null>(null);
  const [pendingInviteSetting, setPendingInviteSetting] = useState<{ id: string; val: boolean } | null>(null);
  const [addSearch, setAddSearch] = useState('');
  const [addingUserId, setAddingUserId] = useState<string | null>(null);
  const [memberActionError, setMemberActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [showQrModal, setShowQrModal] = useState<string | null>(null);
  const [transferTargetId, setTransferTargetId] = useState('');
  const [inviteLabel, setInviteLabel] = useState('');
  const [inviteMaxUses, setInviteMaxUses] = useState('');
  const [editingGroup, setEditingGroup] = useState(false);
  const [groupTitleEdit, setGroupTitleEdit] = useState('');
  const [groupDescEdit, setGroupDescEdit] = useState('');
  const [groupAvatarEdit, setGroupAvatarEdit] = useState('');
  const [uploadingGroupAvatar, setUploadingGroupAvatar] = useState(false);
  const [groupTransferTargetId, setGroupTransferTargetId] = useState('');
  const [confirmDestroyGroup, setConfirmDestroyGroup] = useState(false);
  const [editingSubject, setEditingSubject] = useState(false);
  const [subjectNameEdit, setSubjectNameEdit] = useState('');
  const [subjectDescEdit, setSubjectDescEdit] = useState('');
  const [subjectIconEdit, setSubjectIconEdit] = useState('');
  const [uploadingSubjectIcon, setUploadingSubjectIcon] = useState(false);
  const [subjectMemberSearch, setSubjectMemberSearch] = useState('');

  const membersQuery = useQuery({
    queryKey: ['community', community?.id, 'members'],
    queryFn: () =>
      apiFetch<{ members: CommunityMemberRow[] }>(`/api/v1/communities/${community!.id}/members`),
    enabled: Boolean(isDetailsOpen && community?.id && community?.myRole),
  });

  const invitesQuery = useQuery({
    queryKey: ['community', community?.id, 'invites'],
    queryFn: () =>
      apiFetch<{ primaryInviteCode: string; invites: CommunityInviteDTO[] }>(
        `/api/v1/communities/${community!.id}/invites`,
      ),
    enabled: Boolean(
      isDetailsOpen &&
        community?.id &&
        community.myRole &&
        (['OWNER', 'ADMIN', 'MODERATOR'].includes(community.myRole) || community.membersCanInvite),
    ),
  });

  const pinsQuery = useQuery({
    queryKey: ['pins', conversation?.id],
    queryFn: () =>
      apiFetch<{ messages: MessageDTO[] }>(`/api/v1/conversations/${conversation!.id}/pins`),
    enabled: Boolean(isDetailsOpen && conversation?.id && tab === 'pins'),
  });

  const sharedQuery = useQuery({
    queryKey: ['shared-media', conversation?.id],
    queryFn: () =>
      apiFetch<{
        media: Array<{ attachment: MessageDTO['attachments'][number]; senderDisplayName: string; createdAt: string }>;
        audio: Array<{ attachment: MessageDTO['attachments'][number]; senderDisplayName: string; createdAt: string }>;
        files: Array<{ attachment: MessageDTO['attachments'][number]; senderDisplayName: string; createdAt: string }>;
        links: Array<{ url: string; messageId: string; senderDisplayName: string; createdAt: string }>;
      }>(`/api/v1/conversations/${conversation!.id}/shared-media`),
    enabled: Boolean(isDetailsOpen && conversation?.id && tab === 'shared'),
  });

  const contactsQuery = useQuery({
    queryKey: ['contacts'],
    queryFn: () => apiFetch<{ contacts: ContactDTO[] }>('/api/v1/contacts'),
    enabled: Boolean(
      isDetailsOpen &&
        (conversation?.type === 'DIRECT' ||
          conversation?.type === 'GROUP' ||
          Boolean(community?.id)),
    ),
  });

  const groupInvitesQuery = useQuery({
    queryKey: ['group', conversation?.id, 'invites'],
    queryFn: () =>
      apiFetch<{ invites: GroupInviteDTO[] }>(
        `/api/v1/conversations/${conversation!.id}/invites`,
      ),
    enabled: Boolean(
      isDetailsOpen &&
        conversation?.type === 'GROUP' &&
        conversation.participants.some((p) => p.userId === user?.id && p.role === 'ADMIN'),
    ),
  });

  if (!isDetailsOpen || !conversation) return null;

  const otherUser =
    conversation.type === 'DIRECT'
      ? conversation.participants.find((p) => p.userId !== user?.id)?.user
      : null;

  const isGroupAdmin =
    conversation.type === 'GROUP' &&
    conversation.participants.some((p) => p.userId === user?.id && p.role === 'ADMIN');
  const isGroupOwner =
    conversation.type === 'GROUP' &&
    Boolean(conversation.ownerId && conversation.ownerId === user?.id);

  const canManageCommunity = Boolean(
    community?.myRole && ['OWNER', 'ADMIN', 'MODERATOR'].includes(community.myRole),
  );
  const isOwnerOrAdmin = Boolean(
    community?.myRole && ['OWNER', 'ADMIN'].includes(community.myRole),
  );
  const isOwner = community?.myRole === 'OWNER';

  async function addGroupParticipant(targetUserId: string) {
    if (!conversation) return;
    setMemberActionError(null);
    setAddingUserId(targetUserId);
    try {
      await apiFetch(`/api/v1/conversations/${conversation.id}/participants`, {
        method: 'POST',
        body: JSON.stringify({ userIds: [targetUserId] }),
      });
      setAddSearch('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['conversations'] }),
        queryClient.invalidateQueries({ queryKey: ['conversation', conversation.id] }),
        queryClient.invalidateQueries({ queryKey: ['messages', conversation.id] }),
      ]);
    } catch (err) {
      setMemberActionError(err instanceof ApiError ? err.message : 'Could not add member to group');
    } finally {
      setAddingUserId(null);
    }
  }

  async function removeGroupParticipant(targetUserId: string) {
    if (!conversation) return;
    setMemberActionError(null);
    try {
      await apiFetch(`/api/v1/conversations/${conversation.id}/participants/${targetUserId}`, {
        method: 'DELETE',
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['conversations'] }),
        queryClient.invalidateQueries({ queryKey: ['conversation', conversation.id] }),
        queryClient.invalidateQueries({ queryKey: ['messages', conversation.id] }),
      ]);
    } catch (err) {
      setMemberActionError(err instanceof ApiError ? err.message : 'Could not remove member from group');
    }
  }

  async function toggleGroupParticipantRole(targetUserId: string, nextRole: 'ADMIN' | 'MEMBER') {
    if (!conversation) return;
    setMemberActionError(null);
    try {
      await apiFetch(`/api/v1/conversations/${conversation.id}/participants/${targetUserId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      });
      await queryClient.invalidateQueries({ queryKey: ['conversations'] });
    } catch (err) {
      setMemberActionError(err instanceof ApiError ? err.message : 'Unable to update role');
    }
  }

  const eligibleContactUsers = (contactsQuery.data?.contacts ?? [])
    .filter((c): c is ContactDTO & { contactUser: PublicUserDTO } => Boolean(c.isRegistered && c.contactUser));

  const availableCandidates = eligibleContactUsers
    .filter((c) => !conversation.participants.some((p) => p.userId === c.contactUser.id))
    .filter((c) => {
      const q = addSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        c.displayName.toLowerCase().includes(q) ||
        c.contactUser.displayName.toLowerCase().includes(q) ||
        c.contactUser.username.toLowerCase().includes(q) ||
        (c.email ?? '').toLowerCase().includes(q) ||
        (c.phoneNumber ?? '').includes(q)
      );
    });

  const pendingCommunityMembers = (membersQuery.data?.members ?? []).filter((m) => m.status === 'PENDING');
  const activeCommunityMembers = (membersQuery.data?.members ?? []).filter((m) => m.status === 'ACTIVE');

  const availableSubjectCandidates = eligibleContactUsers
    .filter((c) => !activeCommunityMembers.some((m) => m.userId === c.contactUser.id))
    .filter((c) => {
      const q = subjectMemberSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        c.displayName.toLowerCase().includes(q) ||
        c.contactUser.displayName.toLowerCase().includes(q) ||
        c.contactUser.username.toLowerCase().includes(q) ||
        (c.email ?? '').toLowerCase().includes(q) ||
        (c.phoneNumber ?? '').includes(q)
      );
    });

  async function handleGroupPhotoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setMemberActionError(null);
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setMemberActionError('Group photo must be a JPG, PNG, WebP, or GIF image up to 5 MB.');
      return;
    }
    setUploadingGroupAvatar(true);
    try {
      const uploaded = await uploadFileAttachment(file);
      setGroupAvatarEdit(uploaded.url);
    } catch (err) {
      setMemberActionError(err instanceof ApiError ? err.message : 'Unable to upload group photo');
    } finally {
      setUploadingGroupAvatar(false);
    }
  }

  async function handleSubjectPhotoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setMemberActionError(null);
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setMemberActionError('Subject photo must be a JPG, PNG, WebP, or GIF image up to 5 MB.');
      return;
    }
    setUploadingSubjectIcon(true);
    try {
      const uploaded = await uploadFileAttachment(file);
      setSubjectIconEdit(uploaded.url);
    } catch (err) {
      setMemberActionError(err instanceof ApiError ? err.message : 'Unable to upload subject photo');
    } finally {
      setUploadingSubjectIcon(false);
    }
  }

  return (
    <aside
      aria-label="Conversation details"
      className="fixed md:static inset-y-0 right-0 z-40 w-80 max-w-[85vw] border-l border-[var(--border-color)] bg-[var(--bg-surface)] flex flex-col"
    >
      <div className="px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between">
        <div className="flex gap-3 text-sm font-semibold">
          <button
            type="button"
            onClick={() => setTab('info')}
            className={`min-h-[36px] px-1 ${tab === 'info' ? 'text-[#2563EB] dark:text-blue-400' : 'text-[var(--text-muted)]'}`}
          >
            {community ? 'Subject Info' : 'Details'}
          </button>
          <button
            type="button"
            onClick={() => setTab('pins')}
            className={`min-h-[36px] px-1 inline-flex items-center gap-1 ${
              tab === 'pins' ? 'text-[#2563EB] dark:text-blue-400' : 'text-[var(--text-muted)]'
            }`}
          >
            <Pin className="w-3.5 h-3.5" /> Pinned
          </button>
          <button
            type="button"
            onClick={() => setTab('shared')}
            className={`min-h-[36px] px-1 inline-flex items-center gap-1 ${
              tab === 'shared' ? 'text-[#2563EB] dark:text-blue-400' : 'text-[var(--text-muted)]'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" /> Shared
          </button>
        </div>
        <button type="button" onClick={() => setDetailsOpen(false)} aria-label="Close details" className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-sm">
        {tab === 'pins' ? (
          <div className="space-y-2.5">
            {!pinsQuery.data?.messages.length ? (
              <p className="text-xs text-[var(--text-muted)]">No pinned messages in this conversation.</p>
            ) : (
              pinsQuery.data.messages.map((m) => (
                <div key={m.id} className="surface-subtle rounded-xl p-3 text-xs space-y-1">
                  <div className="font-semibold flex items-center justify-between">
                    <span>{m.sender.displayName}</span>
                    <span className="text-xs text-[var(--text-muted)]">
                      {new Date(m.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap">{m.body || 'Attachment'}</p>
                </div>
              ))
            )}
          </div>
        ) : tab === 'shared' ? (
          <div className="space-y-3">
            <div className="grid grid-cols-4 gap-1 text-[11px] font-semibold">
              {(
                [
                  ['media', `Media (${sharedQuery.data?.media.length ?? 0})`],
                  ['audio', `Audio (${sharedQuery.data?.audio?.length ?? 0})`],
                  ['files', `Docs (${sharedQuery.data?.files.length ?? 0})`],
                  ['links', `Links (${sharedQuery.data?.links.length ?? 0})`],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSharedFilter(k)}
                  className={`py-1.5 px-1 rounded-lg text-center transition ${
                    sharedFilter === k
                      ? 'bg-[#2563EB] text-white'
                      : 'surface-subtle text-[var(--text-muted)] hover:text-[var(--text-main)]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {sharedFilter === 'media' && (
              !sharedQuery.data?.media.length ? (
                <p className="text-xs text-[var(--text-muted)]">No shared photos or videos yet.</p>
              ) : (
                <div className="space-y-2">
                  {sharedQuery.data.media.map((m) =>
                    m.attachment.mimeType.startsWith('image/') ? (
                      <a key={m.attachment.id} href={resolveFileUrl(m.attachment.url)} target="_blank" rel="noreferrer" className="block">
                        <img
                          src={resolveFileUrl(m.attachment.url)}
                          alt={m.attachment.originalName}
                          className="w-full max-h-40 object-cover rounded-lg border border-[var(--border-color)]"
                        />
                      </a>
                    ) : (
                      <AttachmentCard key={m.attachment.id} attachment={m.attachment} subtitle={m.senderDisplayName} />
                    ),
                  )}
                </div>
              )
            )}

            {sharedFilter === 'audio' && (
              !(sharedQuery.data?.audio?.length ?? 0) ? (
                <p className="text-xs text-[var(--text-muted)]">No voice notes or audio shared yet.</p>
              ) : (
                <ul className="space-y-2">
                  {(sharedQuery.data?.audio ?? []).map((item) => (
                    <li key={item.attachment.id}>
                      <AttachmentCard attachment={item.attachment} subtitle={item.senderDisplayName} />
                    </li>
                  ))}
                </ul>
              )
            )}

            {sharedFilter === 'files' && (
              !sharedQuery.data?.files.length ? (
                <p className="text-xs text-[var(--text-muted)]">No shared documents yet.</p>
              ) : (
                <ul className="space-y-2">
                  {sharedQuery.data.files.map((item) => (
                    <li key={item.attachment.id}>
                      <AttachmentCard attachment={item.attachment} subtitle={item.senderDisplayName} />
                    </li>
                  ))}
                </ul>
              )
            )}

            {sharedFilter === 'links' && (
              !sharedQuery.data?.links.length ? (
                <p className="text-xs text-[var(--text-muted)]">No links shared in this chat yet.</p>
              ) : (
                <ul className="space-y-1.5">
                  {sharedQuery.data.links.map((l, i) => (
                    <li key={`${l.messageId}-${i}`} className="surface-subtle rounded-xl p-2.5 text-xs">
                      <a href={l.url} target="_blank" rel="noreferrer" className="text-[#2563EB] dark:text-blue-400 hover:underline flex items-center gap-1.5 break-all">
                        <Link2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{l.url}</span>
                      </a>
                      <div className="text-[var(--text-muted)] mt-0.5">{l.senderDisplayName}</div>
                    </li>
                  ))}
                </ul>
              )
            )}
          </div>
        ) : (
          <>
            {actionSuccess && (
              <div className="text-xs px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300">
                {actionSuccess}
              </div>
            )}
            {memberActionError && (
              <div className="text-xs px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300">
                {memberActionError}
              </div>
            )}

            {otherUser && (
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <Avatar
                    name={otherUser.displayName}
                    src={otherUser.avatarUrl}
                    size="lg"
                    online={onlineUsers[otherUser.id] ?? otherUser.isOnline}
                  />
                  <div>
                    <div className="font-bold text-base">{otherUser.displayName}</div>
                    <div className="text-xs text-[var(--text-muted)]">@{otherUser.username} · {otherUser.academicRole}</div>
                  </div>
                </div>
                {otherUser.institution && <div className="text-xs"><strong>Institution:</strong> {otherUser.institution}</div>}
                {otherUser.department && <div className="text-xs"><strong>Department:</strong> {otherUser.department}</div>}
                {otherUser.bio && <p className="text-xs text-[var(--text-muted)]">{otherUser.bio}</p>}
                {(() => {
                  const savedContact = (contactsQuery.data?.contacts ?? []).find(
                    (c) => c.contactUserId === otherUser.id,
                  );
                  return (
                    <button
                      type="button"
                      onClick={async () => {
                        setMemberActionError(null);
                        setActionSuccess(null);
                        try {
                          if (savedContact) {
                            await apiFetch(`/api/v1/contacts/${savedContact.id}`, { method: 'DELETE' });
                            setActionSuccess(`Removed ${otherUser.displayName} from saved contacts.`);
                          } else {
                            await apiFetch('/api/v1/contacts', {
                              method: 'POST',
                              body: JSON.stringify({
                                displayName: otherUser.displayName,
                                contactUserId: otherUser.id,
                                ...(otherUser.phoneNumber ? { phoneNumber: otherUser.phoneNumber } : {}),
                                ...(otherUser.email ? { email: otherUser.email } : {}),
                              }),
                            });
                            setActionSuccess(`Saved ${otherUser.displayName} to your contacts.`);
                          }
                          await queryClient.invalidateQueries({ queryKey: ['contacts'] });
                        } catch (err) {
                          setMemberActionError(err instanceof Error ? err.message : 'Unable to update contacts');
                        }
                      }}
                      className="flex items-center justify-center gap-2 w-full min-h-[42px] py-2 rounded-lg border border-[var(--border-color)] text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                    >
                      <UserPlus className="w-3.5 h-3.5 text-[#2563EB]" />
                      {savedContact ? 'Remove from Contacts' : 'Save to Contacts'}
                    </button>
                  );
                })()}
                <div className="pt-2 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window === 'undefined' || window.confirm(`Block ${otherUser.displayName}? They will no longer be able to send you direct messages.`)) {
                        onBlockUser(otherUser.id);
                      }
                    }}
                    className="flex items-center justify-center gap-2 w-full min-h-[42px] py-2 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    <Ban className="w-3.5 h-3.5" /> Block User
                  </button>
                  <button
                    type="button"
                    onClick={() => onReportUser(otherUser)}
                    className="flex items-center justify-center gap-2 w-full min-h-[42px] py-2 rounded-lg border border-amber-500/40 text-amber-600 dark:text-amber-400 text-xs font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/30"
                  >
                    <Flag className="w-3.5 h-3.5" /> Report User
                  </button>
                </div>
              </div>
            )}

            {conversation.type === 'GROUP' && (
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar name={conversation.title ?? 'Group'} src={conversation.avatarUrl} size="lg" />
                    <div className="min-w-0">
                      <div className="font-bold text-base truncate">{conversation.title}</div>
                      {conversation.description && <p className="text-xs text-[var(--text-muted)]">{conversation.description}</p>}
                    </div>
                  </div>
                  {isGroupAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setGroupTitleEdit(conversation.title ?? '');
                        setGroupDescEdit(conversation.description ?? '');
                        setGroupAvatarEdit(conversation.avatarUrl ?? '');
                        setEditingGroup((v) => !v);
                      }}
                      className="text-xs font-semibold text-[#2563EB] hover:underline shrink-0"
                    >
                      {editingGroup ? 'Close' : 'Edit'}
                    </button>
                  )}
                </div>

                {isGroupAdmin && editingGroup && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setMemberActionError(null);
                      try {
                        await apiFetch(`/api/v1/conversations/${conversation.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({
                            title: groupTitleEdit.trim(),
                            description: groupDescEdit.trim() || null,
                            avatarUrl: groupAvatarEdit.trim() || null,
                          }),
                        });
                        setEditingGroup(false);
                        setActionSuccess('Group info updated.');
                        await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                      } catch (err) {
                        setMemberActionError(err instanceof ApiError ? err.message : 'Failed to update group info');
                      }
                    }}
                    className="surface-subtle rounded-xl p-3 space-y-2 text-xs"
                  >
                    <input
                      value={groupTitleEdit}
                      onChange={(e) => setGroupTitleEdit(e.target.value)}
                      required
                      placeholder="Group name"
                      aria-label="Group name"
                      className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-sm"
                    />
                    <div className="flex items-center gap-3">
                      <Avatar name={groupTitleEdit || conversation.title || 'Group'} src={groupAvatarEdit || null} size="md" />
                      <label className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] text-xs font-semibold cursor-pointer">
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          onChange={handleGroupPhotoUpload}
                          className="hidden"
                        />
                        <Camera className="w-3.5 h-3.5" />
                        {uploadingGroupAvatar ? 'Uploading...' : groupAvatarEdit ? 'Change Photo' : 'Upload Photo'}
                      </label>
                      {groupAvatarEdit && (
                        <button
                          type="button"
                          onClick={() => setGroupAvatarEdit('')}
                          className="text-xs text-rose-600 hover:underline"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <input
                      value={groupDescEdit}
                      onChange={(e) => setGroupDescEdit(e.target.value)}
                      placeholder="Description (optional)"
                      aria-label="Group description"
                      className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-sm"
                    />
                    <button type="submit" disabled={uploadingGroupAvatar} className="w-full min-h-[36px] rounded-lg bg-[#2563EB] text-white font-semibold disabled:opacity-50">
                      Save Group Info
                    </button>
                  </form>
                )}

                {isGroupAdmin ? (
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-[var(--text-muted)] flex items-center gap-1">
                      <UserPlus className="w-3.5 h-3.5" /> Add from Contacts
                    </div>
                    <input
                      value={addSearch}
                      onChange={(e) => setAddSearch(e.target.value)}
                      placeholder="Search saved contacts to add..."
                      aria-label="Search saved contacts to add to group"
                      className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                    />
                    {contactsQuery.isLoading ? (
                      <div className="text-xs text-[var(--text-muted)] px-1 py-1">Loading contacts...</div>
                    ) : availableCandidates.length > 0 ? (
                      <div className="surface-subtle rounded-lg p-1.5 space-y-1 max-h-36 overflow-y-auto">
                        {availableCandidates.map((c) => {
                          const u = c.contactUser;
                          return (
                            <button
                              key={u.id}
                              type="button"
                              disabled={addingUserId === u.id}
                              onClick={() => void addGroupParticipant(u.id)}
                              className="w-full text-left text-xs px-2.5 py-2 rounded hover:bg-[var(--bg-surface)] disabled:opacity-50 flex items-center justify-between gap-2"
                            >
                              <span className="truncate">
                                {c.displayName}{' '}
                                <span className="text-xs text-[var(--text-muted)]">@{u.username}</span>
                              </span>
                              <span className="text-[#2563EB] font-semibold shrink-0">
                                {addingUserId === u.id ? 'Adding...' : '+ Add'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="text-xs text-[var(--text-muted)] px-1 py-1">
                        {addSearch.trim()
                          ? 'No matching eligible contacts found.'
                          : 'All eligible saved contacts are already in this group. Share an invite code below.'}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-[var(--text-muted)]">
                    Only group admins can add or remove group members.
                  </p>
                )}

                <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Members ({conversation.participants.length})
                </div>
                <ul className="space-y-2">
                  {conversation.participants.map((p) => {
                    const online = onlineUsers[p.userId] ?? p.user.isOnline ?? false;
                    const isParticipantOwner = conversation.ownerId === p.userId;
                    return (
                      <li key={p.userId} className="flex items-center justify-between text-xs gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar name={p.user.displayName} src={p.user.avatarUrl} size="xs" online={online} />
                          <span className="truncate font-medium">
                            {p.user.displayName}
                            {isParticipantOwner ? ' · Owner' : ''}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {isGroupAdmin && p.userId !== user?.id && !isParticipantOwner ? (
                            <select
                              aria-label={`Group role for ${p.user.displayName}`}
                              value={p.role}
                              onChange={(e) => void toggleGroupParticipantRole(p.userId, e.target.value as 'ADMIN' | 'MEMBER')}
                              className="text-xs rounded border border-[var(--border-color)] bg-[var(--bg-surface)] px-1.5 py-1"
                            >
                              <option value="ADMIN">Admin</option>
                              <option value="MEMBER">Member</option>
                            </select>
                          ) : (
                            <span className="text-xs px-1.5 py-0.5 rounded bg-[var(--bg-subtle)]">
                              {isParticipantOwner ? 'OWNER' : p.role}
                            </span>
                          )}
                          {isGroupAdmin && p.userId !== user?.id && !isParticipantOwner && (
                            <button
                              type="button"
                              onClick={() => removeGroupParticipant(p.userId)}
                              aria-label={`Remove ${p.user.displayName}`}
                              className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {isGroupAdmin && (
                  <div className="surface-subtle rounded-xl p-3 space-y-2.5 text-xs">
                    <div className="font-semibold">Group Permissions</div>
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <span>Restrict messaging to admins</span>
                      <input
                        type="checkbox"
                        checked={
                          pendingPolicy?.id === conversation.id
                            ? pendingPolicy.val === 'ADMINS_ONLY'
                            : conversation.postingPolicy === 'ADMINS_ONLY'
                        }
                        onChange={async (e) => {
                          const nextPolicy = e.target.checked ? 'ADMINS_ONLY' : 'ALL_MEMBERS';
                          setPendingPolicy({ id: conversation.id, val: nextPolicy });
                          setMemberActionError(null);
                          try {
                            await apiFetch(`/api/v1/conversations/${conversation.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ postingPolicy: nextPolicy }),
                            });
                            await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                            setActionSuccess('Group posting permission updated.');
                          } catch (err) {
                            setMemberActionError(err instanceof ApiError ? err.message : 'Unable to update permission');
                          } finally {
                            setPendingPolicy(null);
                          }
                        }}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <span>Members can share invite links</span>
                      <input
                        type="checkbox"
                        checked={
                          pendingInviteSetting?.id === conversation.id
                            ? pendingInviteSetting.val
                            : Boolean(conversation.membersCanInvite)
                        }
                        onChange={async (e) => {
                          const nextVal = e.target.checked;
                          setPendingInviteSetting({ id: conversation.id, val: nextVal });
                          setMemberActionError(null);
                          try {
                            await apiFetch(`/api/v1/conversations/${conversation.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ membersCanInvite: nextVal }),
                            });
                            await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                            setActionSuccess('Group invite setting updated.');
                          } catch (err) {
                            setMemberActionError(err instanceof ApiError ? err.message : 'Unable to update setting');
                          } finally {
                            setPendingInviteSetting(null);
                          }
                        }}
                      />
                    </label>
                  </div>
                )}

                {isGroupAdmin && (
                  <div className="surface-subtle rounded-xl p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">Group Invite Links</span>
                      <button
                        type="button"
                        onClick={async () => {
                          setMemberActionError(null);
                          try {
                            await apiFetch(`/api/v1/conversations/${conversation.id}/invites`, {
                              method: 'POST',
                              body: JSON.stringify({}),
                            });
                            await queryClient.invalidateQueries({ queryKey: ['group', conversation.id, 'invites'] });
                            setActionSuccess('Group invite code generated.');
                          } catch (err) {
                            setMemberActionError(err instanceof ApiError ? err.message : 'Unable to create group invite');
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#2563EB] text-white font-semibold"
                      >
                        <Plus className="w-3 h-3" /> New Link
                      </button>
                    </div>
                    {(groupInvitesQuery.data?.invites ?? []).map((inv) => (
                      <div key={inv.id} className="flex items-center justify-between gap-2 bg-[var(--bg-surface)] rounded-lg px-2.5 py-1.5">
                        <div className="min-w-0">
                          <div className="font-mono font-semibold">{inv.code}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{inv.useCount} joins</div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(inv.code);
                              setActionSuccess(`Copied invite code ${inv.code}`);
                            }}
                            aria-label={`Copy group invite ${inv.code}`}
                            className="p-1.5 rounded hover:bg-[var(--bg-subtle)]"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/v1/conversations/${conversation.id}/invites/${inv.id}`, {
                                method: 'DELETE',
                              });
                              await queryClient.invalidateQueries({ queryKey: ['group', conversation.id, 'invites'] });
                            }}
                            aria-label={`Revoke group invite ${inv.code}`}
                            className="p-1.5 rounded text-rose-500 hover:bg-rose-500/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {isGroupOwner && conversation.participants.some((p) => p.userId !== user?.id) && (
                  <div className="surface-subtle rounded-xl p-3 space-y-2 text-xs">
                    <div className="font-semibold flex items-center gap-1.5">
                      <Crown className="w-3.5 h-3.5 text-amber-500" /> Transfer Group Ownership
                    </div>
                    <select
                      aria-label="Select new group owner"
                      value={groupTransferTargetId}
                      onChange={(e) => setGroupTransferTargetId(e.target.value)}
                      className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Choose member...</option>
                      {conversation.participants
                        .filter((p) => p.userId !== user?.id)
                        .map((p) => (
                          <option key={p.userId} value={p.userId}>
                            {p.user.displayName} (@{p.user.username})
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={!groupTransferTargetId}
                      onClick={async () => {
                        if (!groupTransferTargetId) return;
                        setMemberActionError(null);
                        try {
                          await apiFetch(`/api/v1/conversations/${conversation.id}/transfer-ownership`, {
                            method: 'POST',
                            body: JSON.stringify({ newOwnerId: groupTransferTargetId }),
                          });
                          setGroupTransferTargetId('');
                          setActionSuccess('Group ownership transferred.');
                          await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                        } catch (err) {
                          setMemberActionError(err instanceof ApiError ? err.message : 'Unable to transfer ownership');
                        }
                      }}
                      className="w-full min-h-[36px] rounded-lg bg-[#18181B] dark:bg-slate-700 text-white font-semibold disabled:opacity-50"
                    >
                      Transfer Ownership
                    </button>
                  </div>
                )}

                <div className="pt-2 space-y-2">
                  <button
                    type="button"
                    onClick={async () => {
                      if (typeof window !== 'undefined' && !window.confirm(`Leave ${conversation.title ?? 'this group'}?`)) return;
                      setMemberActionError(null);
                      try {
                        await apiFetch(`/api/v1/conversations/${conversation.id}/leave`, {
                          method: 'POST',
                          body: JSON.stringify({}),
                        });
                        setDetailsOpen(false);
                        await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                      } catch (err) {
                        setMemberActionError(err instanceof ApiError ? err.message : 'Unable to leave group');
                      }
                    }}
                    className="w-full min-h-[40px] py-2 rounded-lg border border-rose-500/40 text-rose-600 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    Leave Group
                  </button>
                  {(isGroupOwner || isGroupAdmin) && (
                    !confirmDestroyGroup ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDestroyGroup(true)}
                        className="w-full min-h-[40px] py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
                      >
                        Delete Group
                      </button>
                    ) : (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            setMemberActionError(null);
                            try {
                              await apiFetch(`/api/v1/conversations/${conversation.id}/destroy`, {
                                method: 'DELETE',
                              });
                              setConfirmDestroyGroup(false);
                              setDetailsOpen(false);
                              await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                            } catch (err) {
                              setMemberActionError(err instanceof ApiError ? err.message : 'Unable to delete group');
                            }
                          }}
                          className="flex-1 min-h-[40px] py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDestroyGroup(false)}
                          className="flex-1 min-h-[40px] py-2 rounded-lg border border-[var(--border-color)] text-xs font-semibold"
                        >
                          Cancel
                        </button>
                      </div>
                    )
                  )}
                </div>
              </div>
            )}

            {community && (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar name={community.name} src={community.iconUrl} size="md" />
                    <div className="min-w-0">
                      <div className="font-bold truncate">{community.name}</div>
                      <div className="text-xs text-[var(--text-muted)]">
                        {community.subjectKind === 'OFFICIAL' ? 'Verified Institution Subject' : community.subjectKind === 'PERSONAL' ? 'Personal Study Space' : 'Collaborative Subject'} · {community.visibility}
                      </div>
                      {community.description && (
                        <p className="text-xs text-[var(--text-muted)] mt-1">{community.description}</p>
                      )}
                    </div>
                  </div>
                  {isOwnerOrAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setSubjectNameEdit(community.name);
                        setSubjectDescEdit(community.description ?? '');
                        setSubjectIconEdit(community.iconUrl ?? '');
                        setEditingSubject((v) => !v);
                      }}
                      className="text-xs font-semibold text-[#2563EB] hover:underline shrink-0"
                    >
                      {editingSubject ? 'Close' : 'Edit'}
                    </button>
                  )}
                </div>

                {isOwnerOrAdmin && editingSubject && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setMemberActionError(null);
                      try {
                        await apiFetch(`/api/v1/communities/${community.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({
                            name: subjectNameEdit.trim(),
                            description: subjectDescEdit.trim() || null,
                            iconUrl: subjectIconEdit.trim() || null,
                          }),
                        });
                        setEditingSubject(false);
                        setActionSuccess('Subject info updated.');
                        await queryClient.invalidateQueries({ queryKey: ['communities'] });
                      } catch (err) {
                        setMemberActionError(err instanceof ApiError ? err.message : 'Unable to update subject info');
                      }
                    }}
                    className="surface-subtle rounded-xl p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-center gap-3">
                      <Avatar name={subjectNameEdit || community.name} src={subjectIconEdit || null} size="md" />
                      <label className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] text-xs font-semibold cursor-pointer">
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          onChange={handleSubjectPhotoUpload}
                          className="hidden"
                        />
                        <Camera className="w-3.5 h-3.5" />
                        {uploadingSubjectIcon ? 'Uploading...' : subjectIconEdit ? 'Change Photo' : 'Subject Photo'}
                      </label>
                      {subjectIconEdit && (
                        <button type="button" onClick={() => setSubjectIconEdit('')} className="text-xs text-rose-600 hover:underline">
                          Remove
                        </button>
                      )}
                    </div>
                    <input
                      value={subjectNameEdit}
                      onChange={(e) => setSubjectNameEdit(e.target.value)}
                      required
                      placeholder="Subject name"
                      aria-label="Subject name"
                      className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-sm"
                    />
                    <input
                      value={subjectDescEdit}
                      onChange={(e) => setSubjectDescEdit(e.target.value)}
                      placeholder="Subject description"
                      aria-label="Subject description"
                      className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-sm"
                    />
                    <button type="submit" disabled={uploadingSubjectIcon} className="w-full min-h-[36px] rounded-lg bg-[#2563EB] text-white font-semibold disabled:opacity-50">
                      Save Subject Info
                    </button>
                  </form>
                )}

                {canManageCommunity && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-[var(--text-muted)] flex items-center gap-1">
                      <UserPlus className="w-3.5 h-3.5" /> Add Subject Members
                    </div>
                    <input
                      value={subjectMemberSearch}
                      onChange={(e) => setSubjectMemberSearch(e.target.value)}
                      placeholder="Search saved contacts to add..."
                      aria-label="Search saved contacts to add to subject"
                      className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                    />
                    {availableSubjectCandidates.length > 0 && (
                      <div className="surface-subtle rounded-lg p-1.5 space-y-1 max-h-32 overflow-y-auto">
                        {availableSubjectCandidates.map((c) => (
                          <button
                            key={c.contactUser.id}
                            type="button"
                            onClick={async () => {
                              setMemberActionError(null);
                              try {
                                await apiFetch(`/api/v1/communities/${community.id}/enrollments`, {
                                  method: 'POST',
                                  body: JSON.stringify({ userIds: [c.contactUser.id], role: 'MEMBER' }),
                                });
                                setActionSuccess(`${c.displayName} added to ${community.name}.`);
                                await Promise.all([
                                  queryClient.invalidateQueries({ queryKey: ['community', community.id, 'members'] }),
                                  queryClient.invalidateQueries({ queryKey: ['communities'] }),
                                ]);
                              } catch (err) {
                                setMemberActionError(err instanceof ApiError ? err.message : 'Unable to add member');
                              }
                            }}
                            className="w-full text-left text-xs px-2.5 py-1.5 rounded hover:bg-[var(--bg-surface)] flex items-center justify-between"
                          >
                            <span className="truncate">{c.displayName} (@{c.contactUser.username})</span>
                            <span className="text-[#2563EB] font-semibold">+ Add</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Primary Invite & QR Share */}
                {(invitesQuery.data?.primaryInviteCode || community.inviteCode) && community.subjectKind !== 'PERSONAL' && (
                  <div className="surface-subtle rounded-xl p-3 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs text-[var(--text-muted)]">Invite Code</div>
                        <div className="font-mono font-bold text-sm">
                          {invitesQuery.data?.primaryInviteCode ?? community.inviteCode}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            navigator.clipboard?.writeText(invitesQuery.data?.primaryInviteCode ?? community.inviteCode!)
                          }
                          aria-label="Copy invite code"
                          className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--bg-surface)]"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setShowQrModal(invitesQuery.data?.primaryInviteCode ?? community.inviteCode!)
                          }
                          aria-label="Show QR invite"
                          title="Show QR Invite"
                          className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--bg-surface)]"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                        </button>
                        {isOwnerOrAdmin && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/v1/communities/${community.id}/invite-code/rotate`, {
                                method: 'POST',
                              });
                              await queryClient.invalidateQueries({ queryKey: ['community', community.id, 'invites'] });
                              await queryClient.invalidateQueries({ queryKey: ['communities'] });
                              setActionSuccess('Invite code rotated.');
                            }}
                            aria-label="Reset invite code"
                            title="Reset primary code"
                            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--bg-surface)]"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Expirable & Revocable Invite Links */}
                    {isOwnerOrAdmin && (
                      <div className="pt-2 border-t border-[var(--border-color)] space-y-2">
                        <div className="font-semibold">Managed Invite Links</div>
                        <div className="flex gap-1.5">
                          <input
                            value={inviteLabel}
                            onChange={(e) => setInviteLabel(e.target.value)}
                            placeholder="Label (e.g. Batch B)"
                            className="flex-1 min-w-0 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                          />
                          <input
                            value={inviteMaxUses}
                            onChange={(e) => setInviteMaxUses(e.target.value.replace(/\D/g, ''))}
                            placeholder="Max"
                            className="w-12 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/v1/communities/${community.id}/invites`, {
                                method: 'POST',
                                body: JSON.stringify({
                                  ...(inviteLabel.trim() ? { label: inviteLabel.trim() } : {}),
                                  ...(inviteMaxUses ? { maxUses: Number(inviteMaxUses) } : {}),
                                  expiresInHours: 168,
                                }),
                              });
                              setInviteLabel('');
                              setInviteMaxUses('');
                              await queryClient.invalidateQueries({ queryKey: ['community', community.id, 'invites'] });
                            }}
                            aria-label="Create invite link"
                            className="px-2.5 py-1 rounded-lg bg-[#2563EB] text-white font-semibold"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {(invitesQuery.data?.invites ?? []).map((inv) => (
                          <div key={inv.id} className="flex items-center justify-between gap-2 bg-[var(--bg-surface)] rounded-lg px-2 py-1.5">
                            <div className="min-w-0">
                              <div className="font-mono font-semibold">{inv.code}</div>
                              <div className="text-[var(--text-muted)] truncate">
                                {inv.label || 'Invite'} · {inv.useCount}
                                {inv.maxUses ? `/${inv.maxUses}` : ''} uses
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={async () => {
                                await apiFetch(`/api/v1/communities/${community.id}/invites/${inv.id}`, {
                                  method: 'DELETE',
                                });
                                await queryClient.invalidateQueries({ queryKey: ['community', community.id, 'invites'] });
                              }}
                              aria-label={`Revoke invite ${inv.code}`}
                              className="text-rose-500 p-1 hover:bg-rose-500/10 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Pending Join Approval Queue */}
                {isOwnerOrAdmin && pendingCommunityMembers.length > 0 && (
                  <div className="surface-subtle rounded-xl p-3 space-y-2 text-xs border border-amber-300 dark:border-amber-800">
                    <div className="font-bold text-amber-700 dark:text-amber-300">
                      Pending Requests ({pendingCommunityMembers.length})
                    </div>
                    {pendingCommunityMembers.map((pm) => (
                      <div key={pm.userId} className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">{pm.user.displayName}</span>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/v1/communities/${community.id}/members/${pm.userId}/enrollment`, {
                                method: 'PATCH',
                                body: JSON.stringify({ status: 'ACTIVE' }),
                              });
                              await queryClient.invalidateQueries({ queryKey: ['community', community.id, 'members'] });
                              await queryClient.invalidateQueries({ queryKey: ['communities'] });
                            }}
                            aria-label={`Approve ${pm.user.displayName}`}
                            className="px-2 py-1 rounded bg-emerald-600 text-white font-semibold"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/v1/communities/${community.id}/members/${pm.userId}/enrollment`, {
                                method: 'PATCH',
                                body: JSON.stringify({ status: 'REMOVED' }),
                              });
                              await queryClient.invalidateQueries({ queryKey: ['community', community.id, 'members'] });
                            }}
                            aria-label={`Reject ${pm.user.displayName}`}
                            className="px-2 py-1 rounded bg-rose-600 text-white font-semibold"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Workspace Posting Policy Toggle */}
                {isOwnerOrAdmin && community.subjectKind !== 'PERSONAL' && (
                  <div className="surface-subtle rounded-xl p-3 space-y-2 text-xs">
                    <div className="font-semibold">Workspace Permissions</div>
                    <label className="flex items-center justify-between gap-2">
                      <span>Who can post in chat</span>
                      <select
                        aria-label="Channel posting policy"
                        value={community.postingPolicy ?? 'ALL_MEMBERS'}
                        onChange={async (e) => {
                          await apiFetch(`/api/v1/communities/${community.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ postingPolicy: e.target.value }),
                          });
                          await queryClient.invalidateQueries({ queryKey: ['communities'] });
                        }}
                        className="rounded border border-[var(--border-color)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                      >
                        <option value="ALL_MEMBERS">All members</option>
                        <option value="ADMINS_ONLY">Admins only</option>
                      </select>
                    </label>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span>Chat Notifications</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/v1/conversations/${conversation.id}/preferences`, {
                            method: 'PATCH',
                            body: JSON.stringify({ notificationsMuted: !conversation.notificationsMuted }),
                          });
                          await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                        }}
                        className="px-2.5 py-1 rounded border border-[var(--border-color)] bg-[var(--bg-surface)] font-semibold"
                      >
                        {conversation.notificationsMuted ? 'Unmute' : 'Mute'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Members ({activeCommunityMembers.length || community.memberCount})
                </div>
                <ul className="space-y-2">
                  {activeCommunityMembers.map((m) => (
                    <li key={m.userId} className="surface-subtle rounded-xl p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar name={m.user.displayName} src={m.user.avatarUrl} size="xs" />
                          <div className="min-w-0">
                            <div className="font-medium truncate">{m.user.displayName}</div>
                            {m.user.isVerifiedFaculty && (
                              <div className="text-xs text-emerald-600 dark:text-emerald-400">Verified Faculty</div>
                            )}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950 text-[#2563EB] dark:text-blue-300 text-xs font-semibold">
                          {m.role}
                        </span>
                      </div>
                      {canManageCommunity && m.userId !== user?.id && m.role !== 'OWNER' && (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {isOwnerOrAdmin && (
                            <select
                              aria-label={`Change role for ${m.user.displayName}`}
                              value={m.role}
                              onChange={(e) =>
                                onUpdateMemberRole(
                                  community.id,
                                  m.userId,
                                  e.target.value as 'ADMIN' | 'MODERATOR' | 'MEMBER',
                                )
                              }
                              className="text-xs rounded border border-[var(--border-color)] bg-[var(--bg-surface)] px-2 py-1"
                            >
                              <option value="ADMIN">Admin</option>
                              <option value="MODERATOR">Moderator</option>
                              <option value="MEMBER">Member</option>
                            </select>
                          )}
                          <button
                            type="button"
                            onClick={() => onMuteMember(community.id, m.userId)}
                            title="Mute for 60 minutes"
                            aria-label={`Mute ${m.user.displayName}`}
                            className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded hover:bg-amber-500/15 text-amber-500"
                          >
                            <VolumeX className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onKickMember(community.id, m.userId)}
                            title="Remove from community"
                            aria-label={`Remove ${m.user.displayName}`}
                            className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded hover:bg-rose-500/15 text-rose-500"
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>

                {/* Owner Governance: Transfer Ownership or Delete Workspace */}
                {isOwner && activeCommunityMembers.some((m) => m.userId !== user?.id) && (
                  <div className="surface-subtle rounded-xl p-3 space-y-2 text-xs">
                    <div className="font-semibold flex items-center gap-1.5">
                      <Crown className="w-3.5 h-3.5 text-amber-500" /> Transfer Ownership
                    </div>
                    <select
                      aria-label="Select new workspace owner"
                      value={transferTargetId}
                      onChange={(e) => setTransferTargetId(e.target.value)}
                      className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Choose member...</option>
                      {activeCommunityMembers
                        .filter((m) => m.userId !== user?.id)
                        .map((m) => (
                          <option key={m.userId} value={m.userId}>
                            {m.user.displayName} ({m.role})
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={!transferTargetId}
                      onClick={async () => {
                        try {
                          await apiFetch(`/api/v1/communities/${community.id}/transfer-ownership`, {
                            method: 'POST',
                            body: JSON.stringify({ newOwnerId: transferTargetId }),
                          });
                          setTransferTargetId('');
                          setActionSuccess('Ownership transferred.');
                          await Promise.all([
                            queryClient.invalidateQueries({ queryKey: ['communities'] }),
                            queryClient.invalidateQueries({ queryKey: ['community', community.id, 'members'] }),
                          ]);
                        } catch (err) {
                          setMemberActionError(err instanceof ApiError ? err.message : 'Transfer failed');
                        }
                      }}
                      className="w-full min-h-[38px] rounded-lg bg-[#18181B] dark:bg-slate-700 text-white font-semibold disabled:opacity-50"
                    >
                      Transfer Ownership
                    </button>
                  </div>
                )}

                {isOwner ? (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await apiFetch(`/api/v1/communities/${community.id}`, { method: 'DELETE' });
                        setDetailsOpen(false);
                        await queryClient.invalidateQueries({ queryKey: ['communities'] });
                      } catch (err) {
                        setMemberActionError(err instanceof ApiError ? err.message : 'Delete failed');
                      }
                    }}
                    className="w-full min-h-[42px] py-2 rounded-lg border border-rose-500/40 text-rose-600 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete Workspace
                  </button>
                ) : community.myRole && (
                  <button
                    type="button"
                    onClick={() => onLeaveCommunity(community.id)}
                    className="w-full min-h-[42px] py-2 rounded-lg border border-rose-500/40 text-rose-500 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center gap-1.5"
                  >
                    <Shield className="w-3.5 h-3.5" /> Leave Community
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Invite Share / QR Modal */}
      {showQrModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Workspace QR Invitation">
          <div className="w-full max-w-xs surface-panel rounded-2xl p-5 shadow-2xl text-center space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">Invite Link & Code</h3>
              <button type="button" onClick={() => setShowQrModal(null)} aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            <div className="surface-subtle rounded-xl p-4 space-y-2">
              <QrCode className="w-24 h-24 mx-auto text-[#18181B] dark:text-white" />
              <div className="font-mono text-lg font-bold tracking-widest">{showQrModal}</div>
              <div className="text-xs text-[var(--text-muted)] break-all">
                {`${window.location.origin}/subjects?join=${encodeURIComponent(showQrModal)}`}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(
                  `${window.location.origin}/subjects?join=${encodeURIComponent(showQrModal)}`,
                );
                setShowQrModal(null);
              }}
              className="w-full min-h-[40px] rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
            >
              Copy Invite Link
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
