import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Forward, Trash2, X } from 'lucide-react';
import type {
  CommunityCategory,
  CommunityDTO,
  CommunityVisibility,
  ContactDTO,
  ConversationDTO,
  InstitutionDTO,
  PublicUserDTO,
  ReportTargetType,
  SubjectKind,
} from '@mca/shared';
import { apiFetch, ApiError, resolveFileUrl, uploadFileAttachment } from '../lib/api';
import { useAppStore } from '../stores/useAppStore';

export function CreateGroupModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (conversationId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const contactsQuery = useQuery({
    queryKey: ['contacts'],
    queryFn: () => apiFetch<{ contacts: ContactDTO[] }>('/api/v1/contacts'),
  });

  const eligibleContacts = (contactsQuery.data?.contacts ?? []).filter(
    (c): c is ContactDTO & { contactUser: PublicUserDTO } =>
      Boolean(c.isRegistered && c.contactUser),
  );

  const filteredContacts = eligibleContacts.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.displayName.toLowerCase().includes(q) ||
      c.contactUser.displayName.toLowerCase().includes(q) ||
      c.contactUser.username.toLowerCase().includes(q) ||
      (c.phoneNumber ?? '').includes(q) ||
      (c.email ?? '').toLowerCase().includes(q)
    );
  });

  async function handleGroupPhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      setError('Group photo must be JPG, PNG, WebP, or GIF');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Group photo must be 5 MB or smaller');
      return;
    }
    setUploadingAvatar(true);
    try {
      const uploaded = await uploadFileAttachment(file);
      setAvatarUrl(uploaded.url);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to upload group photo');
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    if (title.trim().length < 2) {
      setError('Group name must be at least 2 characters');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ conversation: ConversationDTO }>('/api/v1/conversations/group', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim() || undefined,
          avatarUrl: avatarUrl || null,
          participantIds: selectedIds,
        }),
      });
      queryClient.setQueriesData<{ conversations: ConversationDTO[] }>(
        { queryKey: ['conversations'] },
        (prev) => {
          if (!prev) return prev;
          const exists = prev.conversations.some((c) => c.id === res.conversation.id);
          return exists
            ? prev
            : { ...prev, conversations: [res.conversation, ...prev.conversations] };
        },
      );
      onCreated(res.conversation.id);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create group');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Create group chat">
      <div className="w-full max-w-md surface-panel rounded-2xl p-5 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-bold text-base">New Group Chat</h2>
          <button type="button" onClick={onClose} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        {error && <div className="mb-3 text-xs text-rose-500">{error}</div>}
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="flex items-center gap-3">
            {avatarUrl ? (
              <img
                src={resolveFileUrl(avatarUrl)}
                alt="Group photo preview"
                className="w-12 h-12 rounded-xl object-cover border border-[var(--border-color)]"
              />
            ) : (
              <div className="w-12 h-12 rounded-xl surface-subtle flex items-center justify-center text-[var(--text-muted)]">
                <Camera className="w-5 h-5" />
              </div>
            )}
            <div className="flex items-center gap-2 flex-wrap">
              <label className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-semibold cursor-pointer hover:bg-[var(--bg-subtle)]">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleGroupPhotoChange}
                  className="hidden"
                />
                {uploadingAvatar ? 'Uploading...' : avatarUrl ? 'Change Photo' : 'Group Photo (optional)'}
              </label>
              {avatarUrl && (
                <button
                  type="button"
                  onClick={() => setAvatarUrl(null)}
                  className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove
                </button>
              )}
            </div>
          </div>
          <div>
            <label htmlFor="grp-title" className="block text-xs font-semibold mb-1">Group Name</label>
            <input id="grp-title" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Capstone Team Alpha" className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="grp-desc" className="block text-xs font-semibold mb-1">Description (optional)</label>
            <input id="grp-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Senior design collaboration" className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="grp-search" className="block text-sm font-semibold mb-1">
              Add Saved Contacts ({selectedIds.length} selected · optional)
            </label>
            <input id="grp-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search saved contacts..." className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-base mb-2" />
            <div className="max-h-40 overflow-y-auto space-y-1 border border-[var(--border-color)] rounded-lg p-2">
              {contactsQuery.isLoading ? (
                <div className="text-xs text-[var(--text-muted)] p-2">Loading contacts...</div>
              ) : filteredContacts.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] p-2">
                  No eligible CampusChat contacts yet. You can create the group now and invite people later.
                </div>
              ) : (
                filteredContacts.map((c) => {
                  const u = c.contactUser;
                  const checked = selectedIds.includes(u.id);
                  return (
                    <label key={u.id} className="flex items-center gap-2 text-xs p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedIds((prev) =>
                            checked ? prev.filter((id) => id !== u.id) : [...prev, u.id],
                          )
                        }
                      />
                      <span className="font-medium">{c.displayName}</span>
                      <span className="text-slate-500">@{u.username}</span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-[var(--border-color)]">Cancel</button>
            <button type="submit" disabled={submitting || uploadingAvatar || title.trim().length < 2} className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#2563EB] text-white disabled:opacity-50">
              {submitting ? 'Creating...' : 'Create Group'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function CreateCommunityModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (communityId: string, defaultChannelId?: string) => void;
}) {
  const { user } = useAppStore();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [subjectKind, setSubjectKind] = useState<SubjectKind>('PEER_STUDY');
  const [submitting, setSubmitting] = useState(false);
  const [institutionId, setInstitutionId] = useState('');
  const [subjectCode, setSubjectCode] = useState('');
  const [department, setDepartment] = useState('');
  const [semester, setSemester] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<CommunityCategory>('COURSE');
  const [visibility, setVisibility] = useState<CommunityVisibility>('PRIVATE');
  const [requiresApprovalToJoin, setRequiresApprovalToJoin] = useState(false);
  const [allowStudentResources, setAllowStudentResources] = useState(true);
  const [requireResourceApproval, setRequireResourceApproval] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const institutionsQuery = useQuery({
    queryKey: ['institutions'],
    queryFn: () => apiFetch<{ institutions: InstitutionDTO[] }>('/api/v1/governance/institutions'),
  });

  const authorizedInstitutions = (institutionsQuery.data?.institutions ?? []).filter(
    (inst) =>
      user?.platformRole === 'PLATFORM_ADMIN' ||
      inst.myRole === 'INSTITUTION_ADMIN' ||
      (inst.myRole === 'FACULTY' && Boolean(user?.isVerifiedFaculty)),
  );
  const canCreateOfficial = authorizedInstitutions.length > 0;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    if (name.trim().length < 2) {
      setError('Subject name must be at least 2 characters');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ community: CommunityDTO }>(
        '/api/v1/communities',
        {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            iconUrl: avatarUrl.trim() || undefined,
            subjectKind,
            ...(subjectKind === 'OFFICIAL' ? { institutionId: institutionId || authorizedInstitutions[0]?.id } : {}),
            subjectCode: subjectCode.trim() || undefined,
            department: department.trim() || undefined,
            semester: semester.trim() || undefined,
            description: description.trim() || undefined,
            category,
            visibility: subjectKind === 'PERSONAL' ? 'PRIVATE' : visibility,
            requiresApprovalToJoin,
            allowStudentResources,
            requireResourceApproval,
          }),
        },
      );
      queryClient.setQueryData<{ communities: CommunityDTO[] }>(['communities'], (prev) => {
        if (!prev) return { communities: [res.community] };
        const exists = prev.communities.some((c) => c.id === res.community.id);
        return exists ? prev : { communities: [res.community, ...prev.communities] };
      });
      const general = res.community.channels.find((c) => c.title === 'general') ?? res.community.channels[0];
      onCreated(res.community.id, general?.id);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create subject');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Create subject">
      <div className="w-full max-w-md surface-panel rounded-2xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-bold text-lg">Create Subject</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--bg-subtle)]"><X className="w-5 h-5" /></button>
        </div>
        {error && <div className="mb-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-600 dark:text-rose-400">{error}</div>}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="comm-name" className="block text-sm font-semibold mb-1">Subject Name</label>
            <input
              id="comm-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Organic Chemistry, Math 101"
              className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2.5 text-base"
            />
          </div>
          <div>
            <label htmlFor="comm-avatar" className="block text-sm font-semibold mb-1">Photo URL <span className="text-xs font-normal text-[var(--text-muted)]">(optional)</span></label>
            <input
              id="comm-avatar"
              type="url"
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
              placeholder="https://..."
              className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2.5 text-base"
            />
          </div>
          <div>
            <label htmlFor="comm-desc" className="block text-sm font-semibold mb-1">Description <span className="text-xs font-normal text-[var(--text-muted)]">(optional)</span></label>
            <textarea
              id="comm-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What you study, notes, and schedules"
              className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2.5 text-base"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="text-sm font-semibold text-[#2563EB] hover:underline"
          >
            {showAdvanced ? 'Hide optional settings' : 'Optional settings (privacy & study mode)'}
          </button>

          {showAdvanced && (
            <div className="space-y-3 surface-subtle rounded-xl p-3 text-sm border border-[var(--border-color)]">
              <div className="font-semibold text-xs uppercase tracking-wider text-[var(--text-muted)]">Study Type</div>
              <div className={`grid gap-1.5 ${canCreateOfficial ? 'grid-cols-3' : 'grid-cols-2'}`}>
                <button
                  type="button"
                  onClick={() => {
                    setSubjectKind('PERSONAL');
                    setVisibility('PRIVATE');
                  }}
                  className={`min-h-[40px] py-1.5 px-2 rounded-lg text-xs font-semibold border ${
                    subjectKind === 'PERSONAL'
                      ? 'bg-[#18181B] text-white border-[#18181B]'
                      : 'border-[var(--border-color)]'
                  }`}
                >
                  Solo Study
                </button>
                <button
                  type="button"
                  onClick={() => setSubjectKind('PEER_STUDY')}
                  className={`min-h-[40px] py-1.5 px-2 rounded-lg text-xs font-semibold border ${
                    subjectKind === 'PEER_STUDY'
                      ? 'bg-[#18181B] text-white border-[#18181B]'
                      : 'border-[var(--border-color)]'
                  }`}
                >
                  Study Group
                </button>
                {canCreateOfficial && (
                  <button
                    type="button"
                    onClick={() => {
                      setSubjectKind('OFFICIAL');
                      if (!institutionId && authorizedInstitutions[0]) {
                        setInstitutionId(authorizedInstitutions[0].id);
                      }
                    }}
                    className={`min-h-[40px] py-1.5 px-2 rounded-lg text-xs font-semibold border ${
                      subjectKind === 'OFFICIAL'
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'border-[var(--border-color)]'
                    }`}
                  >
                    Official Course
                  </button>
                )}
              </div>
              {subjectKind === 'OFFICIAL' && canCreateOfficial && (
                <select
                  aria-label="Select institution"
                  value={institutionId || authorizedInstitutions[0]?.id || ''}
                  onChange={(e) => setInstitutionId(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm"
                >
                  {authorizedInstitutions.map((inst) => (
                    <option key={inst.id} value={inst.id}>
                      {inst.name} ({inst.code})
                    </option>
                  ))}
                </select>
              )}
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="comm-code" className="block text-xs font-semibold mb-1">Code</label>
                  <input id="comm-code" value={subjectCode} onChange={(e) => setSubjectCode(e.target.value)} placeholder="CS101" className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-2.5 py-2 text-sm" />
                </div>
                <div>
                  <label htmlFor="comm-dept" className="block text-xs font-semibold mb-1">Department</label>
                  <input id="comm-dept" value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="Science" className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-2.5 py-2 text-sm" />
                </div>
                <div>
                  <label htmlFor="comm-sem" className="block text-xs font-semibold mb-1">Term</label>
                  <input id="comm-sem" value={semester} onChange={(e) => setSemester(e.target.value)} placeholder="Term 1" className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-2.5 py-2 text-sm" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="comm-cat" className="block text-xs font-semibold mb-1">Category</label>
                  <select id="comm-cat" value={category} onChange={(e) => setCategory(e.target.value as CommunityCategory)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm">
                    <option value="COURSE">Course</option>
                    <option value="CLUB">Club</option>
                    <option value="PROJECT">Project Team</option>
                    <option value="DEPARTMENT">Department</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="comm-vis" className="block text-xs font-semibold mb-1">Visibility</label>
                  <select id="comm-vis" value={visibility} onChange={(e) => setVisibility(e.target.value as CommunityVisibility)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm">
                    <option value="PRIVATE">Private (Invite Only)</option>
                    <option value="PUBLIC">Discoverable</option>
                  </select>
                </div>
              </div>
              {subjectKind !== 'PERSONAL' && (
                <div className="space-y-1.5 text-sm pt-1">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={requiresApprovalToJoin}
                      onChange={(e) => setRequiresApprovalToJoin(e.target.checked)}
                    />
                    Approve new members before they join
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowStudentResources}
                      onChange={(e) => setAllowStudentResources(e.target.checked)}
                    />
                    Allow members to upload materials
                  </label>
                  {allowStudentResources && (
                    <label className="flex items-center gap-2 cursor-pointer pl-5">
                      <input
                        type="checkbox"
                        checked={requireResourceApproval}
                        onChange={(e) => setRequireResourceApproval(e.target.checked)}
                      />
                      Review member uploads before publishing
                    </label>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="min-h-[44px] px-4 py-2 rounded-lg text-sm font-semibold border border-[var(--border-color)]">Cancel</button>
            <button type="submit" disabled={submitting} className="min-h-[44px] px-5 py-2 rounded-lg text-sm font-semibold bg-[#2563EB] text-white disabled:opacity-50">{submitting ? 'Creating...' : 'Create Subject'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function CreateChannelModal({
  communityId,
  onClose,
  onCreated,
}: {
  communityId: string;
  onClose: () => void;
  onCreated: (channelId: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [isAnnouncementOnly, setIsAnnouncementOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiFetch<{ channel: { id: string } }>(`/api/v1/communities/${communityId}/channels`, {
        method: 'POST',
        body: JSON.stringify({ title, description, isPrivate, isAnnouncementOnly }),
      });
      onCreated(res.channel.id);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create channel');
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Create channel">
      <div className="w-full max-w-md surface-panel rounded-2xl p-5 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-bold text-base">New Community Channel</h2>
          <button type="button" onClick={onClose} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        {error && <div className="mb-3 text-xs text-rose-500">{error}</div>}
        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label htmlFor="ch-name" className="block text-xs font-semibold mb-1">Channel Name</label>
            <input id="ch-name" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="exam-prep" className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="ch-desc" className="block text-xs font-semibold mb-1">Purpose</label>
            <input id="ch-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Past papers and revision discussions" className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm" />
          </div>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input type="checkbox" checked={isAnnouncementOnly} onChange={(e) => setIsAnnouncementOnly(e.target.checked)} />
            Announcement-only (moderators/faculty post only)
          </label>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
            Private channel (selected/admin members)
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-[var(--border-color)]">Cancel</button>
            <button type="submit" className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#2563EB] text-white">Create Channel</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ForwardModal({
  messageId,
  conversations,
  currentUserId,
  onClose,
}: {
  messageId: string;
  conversations: ConversationDTO[];
  currentUserId: string;
  onClose: () => void;
}) {
  const [targetId, setTargetId] = useState(conversations[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!targetId) return;
    setError(null);
    try {
      await apiFetch(`/api/v1/conversations/messages/${messageId}/forward`, {
        method: 'POST',
        body: JSON.stringify({ targetConversationId: targetId }),
      });
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to forward message');
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Forward message">
      <div className="w-full max-w-sm surface-panel rounded-2xl p-5 shadow-2xl">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-bold text-base flex items-center gap-2"><Forward className="w-4 h-4 text-[#2563EB]" /> Forward Message</h2>
          <button type="button" onClick={onClose} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        {error && <div className="mb-2 text-xs text-rose-500">{error}</div>}
        {sent ? (
          <div className="space-y-3 text-xs">
            <p className="text-emerald-600 dark:text-emerald-400">Message forwarded successfully.</p>
            <button type="button" onClick={onClose} className="w-full py-2 rounded-lg bg-[#2563EB] text-white font-semibold">Done</button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <label htmlFor="fwd-target" className="block text-xs font-semibold">Select destination conversation</label>
            <select
              id="fwd-target"
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
            >
              {conversations.map((c) => {
                const other = c.type === 'DIRECT' ? c.participants.find((p) => p.userId !== currentUserId)?.user : null;
                const label =
                  c.type === 'SELF'
                    ? 'Saved Messages'
                    : c.type === 'DIRECT'
                      ? other?.displayName ?? 'Direct Chat'
                      : c.title ?? 'Conversation';
                return <option key={c.id} value={c.id}>{label}</option>;
              })}
            </select>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="px-3 py-2 rounded-lg text-xs border border-[var(--border-color)]">Cancel</button>
              <button type="submit" disabled={!targetId} className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#2563EB] text-white disabled:opacity-50">Forward</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export function BulkForwardModal({
  messageIds,
  conversations,
  currentUserId,
  onClose,
}: {
  messageIds: string[];
  conversations: ConversationDTO[];
  currentUserId: string;
  onClose: () => void;
}) {
  const [targetId, setTargetId] = useState(conversations[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!targetId) return;
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch('/api/v1/conversations/messages/bulk-forward', {
        method: 'POST',
        body: JSON.stringify({ messageIds, targetConversationId: targetId }),
      });
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to forward selected messages');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Forward selected messages">
      <div className="w-full max-w-sm surface-panel rounded-2xl p-5 shadow-2xl">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-bold text-base">Forward {messageIds.length} Messages</h2>
          <button type="button" onClick={onClose} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        {error && <div className="mb-3 text-xs text-rose-500">{error}</div>}
        {sent ? (
          <div className="space-y-3 text-sm">
            <p className="text-emerald-600 dark:text-emerald-400">Messages forwarded cleanly.</p>
            <button type="button" onClick={onClose} className="w-full min-h-[40px] py-2 rounded-lg bg-[#2563EB] text-white font-semibold">Done</button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <select
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
            >
              {conversations.map((c) => {
                const other = c.type === 'DIRECT' ? c.participants.find((p) => p.userId !== currentUserId)?.user : null;
                const label =
                  c.type === 'SELF'
                    ? 'Saved Messages'
                    : c.type === 'DIRECT'
                      ? other?.displayName ?? 'Direct Chat'
                      : c.title ?? 'Conversation';
                return <option key={c.id} value={c.id}>{label}</option>;
              })}
            </select>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="min-h-[40px] px-3 py-2 rounded-lg text-xs border border-[var(--border-color)]">Cancel</button>
              <button type="submit" disabled={!targetId || submitting} className="min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold bg-[#2563EB] text-white disabled:opacity-50">
                {submitting ? 'Forwarding...' : 'Forward'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export function ReportModal({
  target,
  onClose,
}: {
  target: { type: ReportTargetType; id: string; label: string };
  onClose: () => void;
}) {
  const [reason, setReason] = useState('Harassment or academic misconduct');
  const [details, setDetails] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch('/api/v1/reports', {
        method: 'POST',
        body: JSON.stringify({
          targetType: target.type,
          ...(target.type === 'USER' ? { targetUserId: target.id } : {}),
          ...(target.type === 'MESSAGE' ? { targetMessageId: target.id } : {}),
          ...(target.type === 'COMMUNITY' ? { targetCommunityId: target.id } : {}),
          ...(target.type === 'RESOURCE' ? { targetResourceId: target.id } : {}),
          reason,
          details,
        }),
      });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to submit report');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Submit report">
      <div className="w-full max-w-md surface-panel rounded-2xl p-5 shadow-2xl">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-bold text-base">Report {target.label}</h2>
          <button type="button" onClick={onClose} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        {error && <div className="mb-3 text-xs text-rose-500">{error}</div>}
        {submitted ? (
          <div className="space-y-3 text-sm">
            <p className="text-emerald-600 dark:text-emerald-400">Your report has been logged for moderation review.</p>
            <button type="button" onClick={onClose} className="w-full min-h-[40px] py-2 rounded-lg bg-[#2563EB] text-white font-semibold">Done</button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div>
              <label htmlFor="rep-reason" className="block text-xs font-semibold mb-1">Reason</label>
              <select id="rep-reason" value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm">
                <option>Harassment or academic misconduct</option>
                <option>Spam or unauthorized solicitation</option>
                <option>Inappropriate study material</option>
                <option>Impersonation</option>
              </select>
            </div>
            <div>
              <label htmlFor="rep-details" className="block text-xs font-semibold mb-1">Additional Details</label>
              <textarea id="rep-details" rows={3} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Provide context for moderators..." className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="min-h-[40px] px-3 py-2 rounded-lg text-xs border border-[var(--border-color)]">Cancel</button>
              <button type="submit" disabled={submitting} className="min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 text-white disabled:opacity-50">{submitting ? 'Submitting...' : 'Submit Report'}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
