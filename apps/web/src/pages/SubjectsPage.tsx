import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  Calendar,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Info,
  Megaphone,
  MessageSquare,
  Paperclip,
  Pencil,
  Plus,
  Search,
  ThumbsUp,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  AnnouncementAudience,
  AnnouncementCategory,
  CommunityDTO,
  ContactDTO,
  PersonalFolderDTO,
  PublicUserDTO,
  ResourceCategory,
  StudyResourceDTO,
  SubjectAnnouncementDTO,
  SubjectUnitDTO,
} from '@mca/shared';
import { AttachmentCard } from '../components/AttachmentCard';
import { CreateCommunityModal } from '../components/CommunityModals';
import { PdfViewerModal } from '../components/PdfViewerModal';
import { Avatar, EmptyState, ErrorBanner, Skeleton } from '../components/ui';
import { apiFetch, ApiError, uploadFileAttachment } from '../lib/api';
import { useAppStore } from '../stores/useAppStore';
import { MessagesWorkspace } from './MessagesWorkspace';

type SubjectTab = 'chat' | 'resources' | 'updates';

const RESOURCE_CATEGORIES: Array<{ value: ResourceCategory; label: string }> = [
  { value: 'NOTES', label: 'Notes' },
  { value: 'PYQ', label: 'Previous Year Qs' },
  { value: 'IMPORTANT_QUESTIONS', label: 'Important Qs' },
  { value: 'SLIDES', label: 'Slides' },
  { value: 'LAB', label: 'Lab Manual' },
  { value: 'ASSIGNMENT', label: 'Assignment' },
  { value: 'PAPER', label: 'Paper / Syllabus' },
  { value: 'CODE', label: 'Code / Kit' },
  { value: 'OTHER', label: 'Other' },
];

export function SubjectsPage() {
  const { subjectId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const rawTab = searchParams.get('tab');
  const activeTab: SubjectTab =
    rawTab === 'resources'
      ? 'resources'
      : rawTab === 'updates' || rawTab === 'announcements'
        ? 'updates'
        : 'chat';

  const communitiesQuery = useQuery({
    queryKey: ['communities'],
    queryFn: () => apiFetch<{ communities: CommunityDTO[] }>('/api/v1/communities'),
  });

  if (!subjectId) {
    return (
      <SubjectDirectory
        communities={communitiesQuery.data?.communities ?? []}
        isLoading={communitiesQuery.isLoading}
        error={communitiesQuery.error}
        onRetry={() => void communitiesQuery.refetch()}
        onOpenSubject={(id) => navigate(`/subjects/${id}`)}
      />
    );
  }

  const subject = communitiesQuery.data?.communities.find((c) => c.id === subjectId);

  if (communitiesQuery.isLoading) {
    return (
      <div className="p-4 sm:p-6 max-w-6xl mx-auto w-full space-y-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (!subject) {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <EmptyState
          icon={<BookOpen className="w-6 h-6" />}
          title="Subject not found"
          description="This subject workspace may not exist or you may need to join it first."
          action={
            <Link
              to="/subjects"
              className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold"
            >
              Back to Subjects
            </Link>
          }
        />
      </div>
    );
  }

  if (!subject.myRole) {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <div className="surface-panel rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB] dark:text-blue-400">
            <span>{subject.subjectCode ?? subject.category}</span>
            {subject.department && <span>· {subject.department}</span>}
            {subject.semester && <span>· {subject.semester}</span>}
          </div>
          <h1 className="text-xl font-bold">{subject.name}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {subject.description || 'Join this subject workspace to access chat, notes, doubts, and revision checklists.'}
          </p>
          {subject.myStatus === 'PENDING' ? (
            <div className="surface-subtle rounded-xl p-3 text-xs font-semibold text-amber-600 dark:text-amber-400">
              Enrollment request submitted. You will be notified when faculty or a subject administrator approves your membership.
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={async () => {
                  await apiFetch(`/api/v1/communities/${subject.id}/join`, {
                    method: 'POST',
                    body: JSON.stringify({}),
                  });
                  await queryClient.invalidateQueries({ queryKey: ['communities'] });
                }}
                className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
              >
                {subject.requiresApprovalToJoin ? 'Request Enrollment' : 'Join Subject Workspace'}
              </button>
              <Link
                to="/subjects"
                className="px-4 py-2 rounded-xl border border-[var(--border-color)] text-sm font-semibold"
              >
                Back
              </Link>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <SubjectWorkspace
      subject={subject}
      activeTab={activeTab}
      onSelectTab={(tab) => setSearchParams({ tab })}
    />
  );
}

function SubjectDirectory({
  communities,
  isLoading,
  error,
  onRetry,
  onOpenSubject,
}: {
  communities: CommunityDTO[];
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  onOpenSubject: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const deepJoinCode = searchParams.get('join') ?? '';

  const filtered = communities.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      (c.subjectCode ?? '').toLowerCase().includes(q) ||
      (c.department ?? '').toLowerCase().includes(q)
    );
  });

  const mySubjects = filtered.filter((c) => Boolean(c.myRole));
  const discoverSubjects = filtered.filter((c) => !c.myRole);

  async function handleJoinLink(code: string) {
    setJoinError(null);
    try {
      const res = await apiFetch<{ community: CommunityDTO }>('/api/v1/communities/join-by-code', {
        method: 'POST',
        body: JSON.stringify({ inviteCode: code.trim() }),
      });
      await queryClient.invalidateQueries({ queryKey: ['communities'] });
      onOpenSubject(res.community.id);
    } catch (err) {
      setJoinError(err instanceof ApiError ? err.message : 'Unable to accept invite');
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight">Subjects</h1>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Subject spaces with real-time chat, organized material folders, and updates.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-semibold shrink-0"
          >
            <Plus className="w-4 h-4" /> Create Subject
          </button>
        </div>

        {deepJoinCode && (
          <div className="surface-panel rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 border-[#2563EB]/40">
            <div className="text-sm">
              You have a subject invite ready to accept.
            </div>
            <button
              type="button"
              onClick={() => void handleJoinLink(deepJoinCode)}
              className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold"
            >
              Accept Invite
            </button>
          </div>
        )}

        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search subjects..."
            aria-label="Search subjects"
            className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] pl-9 pr-3 py-2.5 text-sm"
          />
        </div>
        {joinError && <ErrorBanner message={joinError} />}

        {error ? (
          <ErrorBanner message="Could not load subjects." onRetry={onRetry} />
        ) : isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Skeleton className="h-36" />
            <Skeleton className="h-36" />
          </div>
        ) : (
          <>
            <section className="space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                My Enrolled Subjects ({mySubjects.length})
              </h2>
              {mySubjects.length === 0 ? (
                <EmptyState
                  icon={<BookOpen className="w-6 h-6" />}
                  title="No subjects joined yet"
                  description="Join a subject below, accept an invite link, or create your own subject."
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {mySubjects.map((comm) => (
                    <button
                      key={comm.id}
                      type="button"
                      onClick={() => onOpenSubject(comm.id)}
                      className="text-left surface-panel rounded-2xl p-4 hover:border-[#2563EB] transition flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300">
                              {comm.subjectCode ?? comm.category}
                            </span>
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                comm.subjectKind === 'OFFICIAL'
                                  ? 'bg-[#18181B] text-white dark:bg-zinc-200 dark:text-zinc-900'
                                  : 'surface-subtle text-[#71717A]'
                              }`}
                            >
                              {comm.subjectKind === 'OFFICIAL' ? 'Official Subject' : 'Study Group'}
                            </span>
                          </div>
                          <span className="text-[11px] text-slate-500">
                            {comm.units?.length ?? 0} units · {comm.memberCount} members
                          </span>
                        </div>
                        <div className="font-bold text-base truncate">{comm.name}</div>
                        <p className="text-xs text-slate-500 line-clamp-2">
                          {comm.description || 'Collaborative notes, channels, doubts, and exam revision.'}
                        </p>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 pt-2 border-t border-[var(--border-color)]">
                        <span>
                          {[comm.department, comm.semester].filter(Boolean).join(' · ') || 'Campus Workspace'}
                        </span>
                        <span className="font-semibold text-[#2563EB] dark:text-blue-400">
                          Open Workspace →
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {discoverSubjects.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Discover Public Subjects ({discoverSubjects.length})
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {discoverSubjects.map((comm) => (
                    <div
                      key={comm.id}
                      className="surface-panel rounded-2xl p-4 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <span className="text-[11px] font-bold text-slate-500">
                          {comm.subjectCode ?? comm.category}
                        </span>
                        <div className="font-bold text-sm truncate">{comm.name}</div>
                        <p className="text-xs text-slate-500 line-clamp-2">{comm.description}</p>
                      </div>
                      <button
                        type="button"
                        disabled={joiningId === comm.id}
                        onClick={async () => {
                          setJoinError(null);
                          setJoiningId(comm.id);
                          try {
                            await apiFetch(`/api/v1/communities/${comm.id}/join`, {
                              method: 'POST',
                              body: JSON.stringify({}),
                            });
                            await queryClient.invalidateQueries({ queryKey: ['communities'] });
                            onOpenSubject(comm.id);
                          } catch (err) {
                            setJoinError(err instanceof ApiError ? err.message : 'Unable to join subject');
                          } finally {
                            setJoiningId(null);
                          }
                        }}
                        className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#2563EB] text-white text-xs font-semibold shrink-0 disabled:opacity-50"
                      >
                        {joiningId === comm.id ? 'Joining...' : 'Join'}
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>

      {showCreate && (
        <CreateCommunityModal
          onClose={() => setShowCreate(false)}
          onCreated={(commId) => {
            onOpenSubject(commId);
            void queryClient.invalidateQueries({ queryKey: ['communities'] });
          }}
        />
      )}
    </div>
  );
}

function SubjectWorkspace({
  subject,
  activeTab,
  onSelectTab,
}: {
  subject: CommunityDTO;
  activeTab: SubjectTab;
  onSelectTab: (tab: SubjectTab) => void;
}) {
  const queryClient = useQueryClient();
  const { user, setDetailsOpen } = useAppStore();
  const isManager = Boolean(subject.myRole && ['OWNER', 'ADMIN', 'MODERATOR'].includes(subject.myRole));

  const [viewerResource, setViewerResource] = useState<StudyResourceDTO | null>(null);
  const [showAddMembersModal, setShowAddMembersModal] = useState(false);
  const [memberPickerSearch, setMemberPickerSearch] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [memberEnrollRole, setMemberEnrollRole] = useState<'MEMBER' | 'MODERATOR' | 'ADMIN'>('MEMBER');
  const [addingMembers, setAddingMembers] = useState(false);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [memberSuccess, setMemberSuccess] = useState<string | null>(null);

  const contactsPickerQuery = useQuery({
    queryKey: ['contacts'],
    queryFn: () => apiFetch<{ contacts: ContactDTO[] }>('/api/v1/contacts'),
    enabled: showAddMembersModal,
  });

  const existingMembersQuery = useQuery({
    queryKey: ['community', subject.id, 'members'],
    queryFn: () =>
      apiFetch<{ members: Array<{ userId: string; status: string }> }>(
        `/api/v1/communities/${subject.id}/members`,
      ),
    enabled: showAddMembersModal,
  });

  const existingActiveMemberIds = new Set(
    (existingMembersQuery.data?.members ?? [])
      .filter((m) => m.status === 'ACTIVE')
      .map((m) => m.userId),
  );

  const eligibleContactsToAdd = (contactsPickerQuery.data?.contacts ?? [])
    .filter(
      (c): c is ContactDTO & { contactUser: PublicUserDTO } =>
        Boolean(c.isRegistered && c.contactUser && !existingActiveMemberIds.has(c.contactUser.id)),
    )
    .filter((c) => {
      const q = memberPickerSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        c.displayName.toLowerCase().includes(q) ||
        c.contactUser.displayName.toLowerCase().includes(q) ||
        c.contactUser.username.toLowerCase().includes(q)
      );
    });

  const units = subject.units ?? [];

  const resourcesQuery = useQuery({
    queryKey: ['resources', subject.id],
    queryFn: () =>
      apiFetch<{ resources: StudyResourceDTO[]; folders?: PersonalFolderDTO[] }>(
        `/api/v1/resources?communityId=${encodeURIComponent(subject.id)}`,
      ),
    enabled: activeTab === 'resources',
  });

  const announcementsQuery = useQuery({
    queryKey: ['subject-announcements', subject.id],
    queryFn: () =>
      apiFetch<{ announcements: SubjectAnnouncementDTO[] }>(
        `/api/v1/announcements?communityId=${encodeURIComponent(subject.id)}`,
      ),
    enabled: activeTab === 'updates',
  });

  const tabs: Array<{ id: SubjectTab; label: string; icon: ReactNode }> = [
    { id: 'chat', label: 'Chat', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'resources', label: 'Materials', icon: <FileText className="w-4 h-4" /> },
    { id: 'updates', label: 'Updates', icon: <Megaphone className="w-4 h-4" /> },
  ];

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Compact Subject Header */}
      <header className="px-3 sm:px-5 pt-3 pb-2 border-b border-[var(--border-color)] bg-[var(--bg-surface)] shrink-0 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Link
              to="/subjects"
              aria-label="Back to subjects"
              className="p-2 rounded-lg hover:bg-[var(--bg-subtle)] shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <button
              type="button"
              onClick={() => {
                if (activeTab !== 'chat') onSelectTab('chat');
                setDetailsOpen(true);
              }}
              className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-85 transition"
              title="Open Subject Info"
            >
              <Avatar name={subject.name} src={subject.iconUrl} size="sm" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h1 className="font-bold text-base sm:text-lg truncate">{subject.name}</h1>
                  {subject.subjectCode && (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300 shrink-0">
                      {subject.subjectCode}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[var(--text-muted)] truncate">
                  {[subject.department, subject.semester, `${subject.memberCount} members`]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isManager && (
              <button
                type="button"
                onClick={() => {
                  setMemberError(null);
                  setMemberSuccess(null);
                  setSelectedMemberIds([]);
                  setMemberPickerSearch('');
                  setShowAddMembersModal(true);
                }}
                aria-label="Add members"
                title="Add Members"
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Add Members</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (activeTab !== 'chat') onSelectTab('chat');
                setDetailsOpen(true);
              }}
              aria-label="Subject info"
              title="Subject Info"
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-semibold hover:bg-[var(--bg-subtle)]"
            >
              <Info className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Subject Info</span>
            </button>
          </div>
        </div>

        {/* 3 Primary Subject Tabs */}
        <div className="grid grid-cols-3 gap-1 bg-[var(--bg-subtle)] p-1 rounded-xl max-w-xl" role="tablist">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectTab(tab.id)}
                className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-sm font-semibold transition ${
                  active
                    ? 'bg-[var(--bg-surface)] text-[#2563EB] dark:text-blue-400 shadow-sm'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Tab Content */}
      {activeTab === 'chat' && (
        <MessagesWorkspace mode="communities" embeddedCommunityId={subject.id} />
      )}

      {activeTab === 'resources' && (
        <SubjectResourcesTab
          subject={subject}
          units={units}
          isManager={isManager}
          currentUserId={user?.id}
          resources={resourcesQuery.data?.resources ?? []}
          folders={resourcesQuery.data?.folders ?? []}
          isLoading={resourcesQuery.isLoading}
          onOpenViewer={(res) => setViewerResource(res)}
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: ['resources', subject.id] });
            void queryClient.invalidateQueries({ queryKey: ['communities'] });
          }}
        />
      )}

      {activeTab === 'updates' && (
        <SubjectAnnouncementsTab
          subject={subject}
          isManager={isManager}
          currentUserId={user?.id}
          announcements={announcementsQuery.data?.announcements ?? []}
          isLoading={announcementsQuery.isLoading}
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: ['subject-announcements', subject.id] });
            void queryClient.invalidateQueries({ queryKey: ['updates'] });
            void queryClient.invalidateQueries({ queryKey: ['catchup'] });
          }}
        />
      )}

      {viewerResource && (
        <PdfViewerModal
          resource={viewerResource}
          onClose={() => setViewerResource(null)}
        />
      )}

      {showAddMembersModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add members to subject"
        >
          <div className="w-full max-w-md surface-panel rounded-2xl p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Add Members to {subject.name}</h3>
              <button type="button" onClick={() => setShowAddMembersModal(false)} aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            {memberError && <div className="text-xs text-rose-500">{memberError}</div>}
            {memberSuccess && <div className="text-xs text-emerald-600">{memberSuccess}</div>}
            <input
              value={memberPickerSearch}
              onChange={(e) => setMemberPickerSearch(e.target.value)}
              placeholder="Search saved contacts..."
              aria-label="Search saved contacts"
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
            />
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="subject-enroll-role" className="font-semibold">Role in this subject</label>
              <select
                id="subject-enroll-role"
                value={memberEnrollRole}
                onChange={(e) => setMemberEnrollRole(e.target.value as 'MEMBER' | 'MODERATOR' | 'ADMIN')}
                className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs"
              >
                <option value="MEMBER">Member</option>
                <option value="MODERATOR">Moderator</option>
                <option value="ADMIN">Admin</option>
              </select>
            </div>
            <div className="max-h-56 overflow-y-auto space-y-1 border border-[var(--border-color)] rounded-xl p-2">
              {contactsPickerQuery.isLoading ? (
                <div className="text-xs text-[var(--text-muted)] p-2">Loading contacts...</div>
              ) : eligibleContactsToAdd.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] p-2">
                  No eligible un-enrolled contacts found. Save them under Contacts or share the invite link.
                </div>
              ) : (
                eligibleContactsToAdd.map((c) => {
                  const u = c.contactUser;
                  const checked = selectedMemberIds.includes(u.id);
                  return (
                    <label
                      key={u.id}
                      className="flex items-center gap-2 text-xs p-2 rounded-lg hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedMemberIds((prev) =>
                            checked ? prev.filter((id) => id !== u.id) : [...prev, u.id],
                          )
                        }
                      />
                      <span className="font-semibold">{c.displayName}</span>
                      <span className="text-[var(--text-muted)]">@{u.username}</span>
                    </label>
                  );
                })
              )}
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddMembersModal(false)}
                className="px-3.5 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold"
              >
                Close
              </button>
              <button
                type="button"
                disabled={addingMembers || selectedMemberIds.length === 0}
                onClick={async () => {
                  setMemberError(null);
                  setMemberSuccess(null);
                  setAddingMembers(true);
                  try {
                    await apiFetch(`/api/v1/communities/${subject.id}/enrollments`, {
                      method: 'POST',
                      body: JSON.stringify({
                        userIds: selectedMemberIds,
                        role: memberEnrollRole,
                      }),
                    });
                    setMemberSuccess(`Added ${selectedMemberIds.length} member(s) to ${subject.name}.`);
                    setSelectedMemberIds([]);
                    await Promise.all([
                      queryClient.invalidateQueries({ queryKey: ['communities'] }),
                      queryClient.invalidateQueries({ queryKey: ['community', subject.id, 'members'] }),
                      queryClient.invalidateQueries({ queryKey: ['conversations'] }),
                    ]);
                  } catch (err) {
                    setMemberError(err instanceof ApiError ? err.message : 'Unable to add members');
                  } finally {
                    setAddingMembers(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold disabled:opacity-50"
              >
                {addingMembers ? 'Adding...' : `Add (${selectedMemberIds.length})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SubjectResourcesTab({
  subject,
  units,
  isManager,
  currentUserId,
  resources,
  folders,
  isLoading,
  onOpenViewer,
  onChanged,
}: {
  subject: CommunityDTO;
  units: SubjectUnitDTO[];
  isManager: boolean;
  currentUserId?: string;
  resources: StudyResourceDTO[];
  folders: PersonalFolderDTO[];
  isLoading: boolean;
  onOpenViewer: (r: StudyResourceDTO) => void;
  onChanged: () => void;
}) {
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');
  const [selectedCat, setSelectedCat] = useState<string>('ALL');
  const [showUpload, setShowUpload] = useState(false);

  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editFolderName, setEditFolderName] = useState('');

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<ResourceCategory>('NOTES');
  const [unitId, setUnitId] = useState<string>('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [publishingResource, setPublishingResource] = useState(false);
  const [attachmentId, setAttachmentId] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [dupNotice, setDupNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingResId, setEditingResId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editFolderId, setEditFolderId] = useState<string>('');

  const folderById = new Map(folders.map((f) => [f.id, f]));
  const breadcrumbs: PersonalFolderDTO[] = [];
  let cursor: string | null = activeFolderId;
  while (cursor) {
    const f = folderById.get(cursor);
    if (!f) break;
    breadcrumbs.unshift(f);
    cursor = f.parentId ?? null;
  }

  const q = searchText.trim().toLowerCase();
  const visibleFolders = folders.filter((f) => {
    if (q) return f.name.toLowerCase().includes(q);
    return (f.parentId ?? null) === activeFolderId;
  });

  const filtered = resources.filter((r) => {
    if (!q && (r.folderId ?? null) !== activeFolderId) return false;
    if (selectedCat !== 'ALL' && r.category !== selectedCat) return false;
    if (q) {
      return (
        r.title.toLowerCase().includes(q) ||
        r.attachment.originalName.toLowerCase().includes(q) ||
        (r.description ?? '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  function formatBytes(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    setUploadProgress(0);
    try {
      const uploaded = await uploadFileAttachment(file, {
        onProgress: (pct) => setUploadProgress(pct),
      });
      setAttachmentId(uploaded.id);
      setFileName(uploaded.originalName);
      if (!title) setTitle(file.name.replace(/\.[^.]+$/, ''));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  async function handleCreateFolder(e: FormEvent) {
    e.preventDefault();
    if (!newFolderName.trim() || creatingFolder) return;
    setError(null);
    setCreatingFolder(true);
    try {
      await apiFetch('/api/v1/resources/folders', {
        method: 'POST',
        body: JSON.stringify({
          name: newFolderName.trim(),
          communityId: subject.id,
          parentId: activeFolderId,
        }),
      });
      setNewFolderName('');
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create folder');
    } finally {
      setCreatingFolder(false);
    }
  }

  async function handleCreateResource(e: FormEvent) {
    e.preventDefault();
    if (publishingResource) return;
    if (!attachmentId) {
      setError('Please select and upload a file first.');
      return;
    }
    setError(null);
    setDupNotice(null);
    setPublishingResource(true);
    try {
      const res = await apiFetch<{
        resource: StudyResourceDTO;
        duplicateWarning?: { existingResourceId: string; existingTitle: string };
      }>('/api/v1/resources', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim() || undefined,
          category,
          communityId: subject.id,
          unitId: unitId || null,
          folderId: activeFolderId,
          attachmentId,
        }),
      });
      if (res.duplicateWarning) {
        setDupNotice(
          `Duplicate file detected: identical content to "${res.duplicateWarning.existingTitle}".`,
        );
      }
      setTitle('');
      setDescription('');
      setAttachmentId(null);
      setFileName(null);
      setUploadProgress(0);
      setShowUpload(false);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not upload study material');
    } finally {
      setPublishingResource(false);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-base">Materials &amp; Folders</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Organize lecture notes, slides, and question papers inside folders.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowUpload((s) => !s)}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold"
          >
            <Upload className="w-3.5 h-3.5" /> {showUpload ? 'Close Upload' : 'Upload File'}
          </button>
        </div>

        {/* Breadcrumb Navigation */}
        <nav aria-label="Folder breadcrumbs" className="flex flex-wrap items-center gap-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setActiveFolderId(null)}
            className={`px-2 py-1 rounded-lg transition ${
              activeFolderId === null
                ? 'bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300'
                : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            Materials Root
          </button>
          {breadcrumbs.map((crumb, idx) => (
            <div key={crumb.id} className="inline-flex items-center gap-1">
              <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              <button
                type="button"
                onClick={() => setActiveFolderId(crumb.id)}
                className={`px-2 py-1 rounded-lg transition ${
                  idx === breadcrumbs.length - 1
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                {crumb.name}
              </button>
            </div>
          ))}
          {activeFolderId && (
            <button
              type="button"
              onClick={() => setActiveFolderId(folderById.get(activeFolderId)?.parentId ?? null)}
              className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-subtle)]"
            >
              <ArrowLeft className="w-3 h-3" /> Back
            </button>
          )}
        </nav>

        {/* Search + Create Folder */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search folders or files..."
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] pl-9 pr-3 py-2 text-xs"
            />
          </div>
          <form onSubmit={handleCreateFolder} className="flex gap-2">
            <input
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder={activeFolderId ? 'New subfolder name...' : 'New folder name (e.g. Unit 1 Notes)'}
              aria-label="New folder name"
              className="flex-1 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={!newFolderName.trim() || creatingFolder}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              {creatingFolder ? 'Adding...' : 'New Folder'}
            </button>
          </form>
        </div>

        {/* Category Filter Strip */}
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCat('ALL')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
              selectedCat === 'ALL'
                ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                : 'surface-subtle text-slate-500'
            }`}
          >
            All Types
          </button>
          {RESOURCE_CATEGORIES.map((c) => (
            <button
              key={c.value}
              type="button"
              onClick={() => setSelectedCat(c.value)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                selectedCat === c.value
                  ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                  : 'surface-subtle text-slate-500'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {error && <ErrorBanner message={error} />}

        {showUpload && (
          <form onSubmit={handleCreateResource} className="surface-panel rounded-2xl p-4 space-y-3">
            <h3 className="font-bold text-base">
              Upload Material{activeFolderId ? ` into "${folderById.get(activeFolderId)?.name ?? 'Folder'}"` : ''}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Material title (e.g. Lecture 3 Slides)"
                className="sm:col-span-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ResourceCategory)}
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              >
                {RESOURCE_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {units.length > 0 && (
                <select
                  value={unitId}
                  onChange={(e) => setUnitId(e.target.value)}
                  className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                >
                  <option value="">No syllabus unit</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.title}
                    </option>
                  ))}
                </select>
              )}
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional note or topic"
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold cursor-pointer hover:bg-[var(--bg-subtle)]">
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {uploading
                    ? `Uploading ${uploadProgress}%...`
                    : fileName
                      ? `Uploaded: ${fileName}`
                      : 'Select PDF / Slides / Doc'}
                </span>
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv,.zip"
                  onChange={handleFileSelect}
                  disabled={uploading}
                  className="hidden"
                />
              </label>
              <button
                type="submit"
                disabled={!attachmentId || uploading || publishingResource}
                className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold disabled:opacity-50"
              >
                {publishingResource ? 'Saving...' : 'Save Material'}
              </button>
            </div>
            {uploading && (
              <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-[#2563EB] transition-all duration-150"
                  style={{ width: `${Math.max(4, uploadProgress)}%` }}
                />
              </div>
            )}
          </form>
        )}

        {dupNotice && (
          <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
            {dupNotice}
          </div>
        )}

        {/* Folders Grid */}
        {visibleFolders.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {visibleFolders.map((folder) => (
              <div
                key={folder.id}
                className="surface-panel rounded-xl p-3 flex items-center justify-between gap-2 hover:border-[#2563EB] transition"
              >
                {editingFolderId === folder.id ? (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!editFolderName.trim()) return;
                      await apiFetch(`/api/v1/resources/folders/${folder.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ name: editFolderName.trim() }),
                      });
                      setEditingFolderId(null);
                      onChanged();
                    }}
                    className="flex-1 flex items-center gap-1.5"
                  >
                    <input
                      value={editFolderName}
                      onChange={(e) => setEditFolderName(e.target.value)}
                      aria-label="Folder name"
                      className="flex-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-2 py-1 text-xs"
                    />
                    <button type="submit" className="px-2 py-1 rounded-lg bg-[#2563EB] text-white text-xs font-semibold">
                      Save
                    </button>
                    <button type="button" onClick={() => setEditingFolderId(null)} className="px-2 py-1 text-xs">
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchText('');
                        setActiveFolderId(folder.id);
                      }}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                    >
                      <Folder className="w-5 h-5 text-[#2563EB] shrink-0" />
                      <div className="min-w-0">
                        <div className="font-semibold text-sm truncate">{folder.name}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {folder.itemCount ?? 0} item(s)
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingFolderId(folder.id);
                          setEditFolderName(folder.name);
                        }}
                        aria-label={`Rename folder ${folder.name}`}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!window.confirm(`Delete folder "${folder.name}"? Files inside move safely to parent.`)) return;
                          await apiFetch(`/api/v1/resources/folders/${folder.id}`, { method: 'DELETE' });
                          if (activeFolderId === folder.id) setActiveFolderId(folder.parentId ?? null);
                          onChanged();
                        }}
                        aria-label={`Delete folder ${folder.name}`}
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        )}

        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : filtered.length === 0 && visibleFolders.length === 0 ? (
          <EmptyState
            icon={<FolderOpen className="w-6 h-6" />}
            title={activeFolderId ? 'This folder is empty' : 'No study materials yet'}
            description="Create folders to organize units or upload PDFs, slides, and notes here."
          />
        ) : filtered.length === 0 ? null : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {filtered.map((res) => (
              <div key={res.id} className="surface-panel rounded-2xl p-4 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300">
                        {res.category.replace('_', ' ')}
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full surface-subtle text-[var(--text-muted)]">
                        {formatBytes(res.attachment.sizeBytes)} · {new Date(res.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/v1/resources/${res.id}/bookmark`, {
                          method: res.isBookmarked ? 'DELETE' : 'POST',
                        });
                        onChanged();
                      }}
                      aria-label={res.isBookmarked ? 'Remove bookmark' : 'Bookmark resource'}
                      className={`p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] ${
                        res.isBookmarked ? 'text-[#2563EB] dark:text-blue-400' : 'text-slate-400'
                      }`}
                    >
                      <Bookmark className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="font-bold text-sm">{res.title}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Uploaded by {res.uploader.displayName}
                  </div>
                  {res.description && (
                    <p className="text-xs text-[var(--text-muted)] line-clamp-2">{res.description}</p>
                  )}
                </div>

                <div className="space-y-3 pt-2 border-t border-[var(--border-color)] text-xs">
                  {editingResId === res.id ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setError(null);
                        try {
                          await apiFetch(`/api/v1/resources/${res.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({
                              title: editTitle.trim(),
                              folderId: editFolderId || null,
                            }),
                          });
                          setEditingResId(null);
                          onChanged();
                        } catch (err) {
                          setError(err instanceof ApiError ? err.message : 'Failed to update material');
                        }
                      }}
                      className="flex flex-wrap gap-2 items-center"
                    >
                      <input
                        required
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        aria-label="Material title"
                        className="flex-1 min-w-[140px] rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm"
                      />
                      <select
                        value={editFolderId}
                        onChange={(e) => setEditFolderId(e.target.value)}
                        aria-label="Move to folder"
                        className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs"
                      >
                        <option value="">Materials Root</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                      <button type="submit" className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold">
                        Save
                      </button>
                      <button type="button" onClick={() => setEditingResId(null)} className="px-2 py-1.5 rounded-lg border border-[var(--border-color)]">
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <AttachmentCard
                      attachment={res.attachment}
                      onOpen={() => onOpenViewer(res)}
                    />
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/v1/resources/${res.id}/feedback`, {
                          method: 'POST',
                          body: JSON.stringify({ isHelpful: true }),
                        });
                        onChanged();
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold ${
                        res.hasMarkedHelpful
                          ? 'bg-blue-50 dark:bg-blue-950 border-blue-400 text-[#2563EB]'
                          : 'border-[var(--border-color)] text-[#71717A]'
                      }`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" /> {res.helpfulCount} Helpful
                    </button>

                    {(res.uploader.id === currentUserId || isManager) && (
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingResId(res.id);
                            setEditTitle(res.title);
                            setEditFolderId(res.folderId ?? '');
                          }}
                          className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text-main)] font-semibold"
                        >
                          <Pencil className="w-3.5 h-3.5" /> Rename / Move
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.confirm(`Delete "${res.title}"?`)) return;
                            await apiFetch(`/api/v1/resources/${res.id}`, { method: 'DELETE' });
                            onChanged();
                          }}
                          aria-label={`Delete ${res.title}`}
                          className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function SubjectAnnouncementsTab({
  subject,
  isManager,
  currentUserId,
  announcements,
  isLoading,
  onChanged,
}: {
  subject: CommunityDTO;
  isManager: boolean;
  currentUserId?: string;
  announcements: SubjectAnnouncementDTO[];
  isLoading: boolean;
  onChanged: () => void;
}) {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [announcementType, setAnnouncementType] = useState<AnnouncementCategory>('GENERAL');
  const [targetAudience, setTargetAudience] = useState<AnnouncementAudience>('ALL_MEMBERS');
  const [deadlineAt, setDeadlineAt] = useState('');
  const [addToCalendar, setAddToCalendar] = useState(true);
  const [isPinned, setIsPinned] = useState(false);
  const [allowReplies, setAllowReplies] = useState(true);
  const [attachmentId, setAttachmentId] = useState<string | null>(null);
  const [attachmentName, setAttachmentName] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  function resetForm() {
    setEditingId(null);
    setTitle('');
    setContent('');
    setDeadlineAt('');
    setAnnouncementType('GENERAL');
    setTargetAudience('ALL_MEMBERS');
    setIsPinned(false);
    setAllowReplies(true);
    setAttachmentId(null);
    setAttachmentName(null);
  }

  async function handlePublish(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const payload = {
        title: title.trim(),
        content: content.trim(),
        announcementType,
        targetAudience,
        attachmentId,
        deadlineAt: deadlineAt ? new Date(deadlineAt).toISOString() : null,
        addToCalendar: Boolean(deadlineAt && addToCalendar),
        isPinned,
        isImportant: announcementType !== 'GENERAL',
        allowReplies,
      };
      if (editingId) {
        await apiFetch(`/api/v1/announcements/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch(`/api/v1/announcements/subjects/${subject.id}`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      resetForm();
      setShowForm(false);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save update');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-lg">Subject Updates</h2>
            <p className="text-sm text-[var(--text-muted)]">
              Announcements, assignments, exams, and schedule updates synced with your Updates feed.
            </p>
          </div>
          {isManager && (
            <button
              type="button"
              onClick={() => {
                if (showForm) resetForm();
                setShowForm((s) => !s);
              }}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
            >
              <Plus className="w-4 h-4" /> {showForm ? 'Close' : 'Post Update'}
            </button>
          )}
        </div>

        {error && <ErrorBanner message={error} />}

        {showForm && isManager && (
          <form onSubmit={handlePublish} className="surface-panel rounded-2xl p-4 space-y-3">
            <h3 className="font-bold text-base">{editingId ? 'Edit Subject Update' : 'New Subject Update'}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Update headline"
                className="sm:col-span-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-base"
              />
              <select
                value={announcementType}
                onChange={(e) => setAnnouncementType(e.target.value as AnnouncementCategory)}
                aria-label="Update category"
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              >
                <option value="GENERAL">General</option>
                <option value="ASSIGNMENT">Assignment</option>
                <option value="TEST">Test / Quiz</option>
                <option value="EXAM">Exam</option>
                <option value="CLASS_REMINDER">Schedule</option>
                <option value="STUDY_UPDATE">Important</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={targetAudience}
                onChange={(e) => setTargetAudience(e.target.value as AnnouncementAudience)}
                aria-label="Audience"
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              >
                <option value="ALL_MEMBERS">All Subject Members</option>
                <option value="STUDENTS_ONLY">Students Only</option>
                <option value="FACULTY_MODS">Moderators Only</option>
              </select>
              <input
                type="datetime-local"
                value={deadlineAt}
                onChange={(e) => setDeadlineAt(e.target.value)}
                aria-label="Optional deadline"
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
            </div>
            <textarea
              required
              rows={3}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Write exam, assignment, or schedule details..."
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-base"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-semibold cursor-pointer hover:bg-[var(--bg-subtle)]">
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>{uploading ? 'Uploading...' : attachmentName ? attachmentName : 'Attach File'}</span>
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.ppt,.pptx,.txt"
                    disabled={uploading}
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setError(null);
                      setUploading(true);
                      try {
                        const up = await uploadFileAttachment(f);
                        setAttachmentId(up.id);
                        setAttachmentName(up.originalName);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Attachment upload failed');
                      } finally {
                        setUploading(false);
                        e.target.value = '';
                      }
                    }}
                  />
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={isPinned} onChange={(e) => setIsPinned(e.target.checked)} />
                  Pin to top
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={allowReplies} onChange={(e) => setAllowReplies(e.target.checked)} />
                  Allow replies
                </label>
                {deadlineAt && (
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={addToCalendar} onChange={(e) => setAddToCalendar(e.target.checked)} />
                    Add to Calendar
                  </label>
                )}
              </div>
              <button
                type="submit"
                disabled={submitting || uploading}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#2563EB] text-white font-semibold disabled:opacity-50"
              >
                {submitting ? 'Saving...' : editingId ? 'Save Changes' : 'Publish Update'}
              </button>
            </div>
          </form>
        )}

        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : announcements.length === 0 ? (
          <EmptyState
            icon={<Megaphone className="w-6 h-6" />}
            title="No updates yet"
            description="Subject moderators and owners can post announcements, assignments, exams, and schedules here."
          />
        ) : (
          <div className="space-y-4">
            {announcements.map((ann) => {
              const canEdit =
                ann.author.id === currentUserId ||
                subject.myRole === 'OWNER' ||
                subject.myRole === 'ADMIN';
              return (
                <article key={ann.id} className="surface-panel rounded-2xl p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold uppercase">
                        <span className="px-2 py-0.5 rounded-full bg-[#18181B] text-white dark:bg-zinc-200 dark:text-zinc-900">
                          {(ann.announcementType ?? 'GENERAL').replace('_', ' ')}
                        </span>
                        {ann.deadlineAt && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                            <Calendar className="w-3 h-3" /> Due {new Date(ann.deadlineAt).toLocaleDateString()}
                          </span>
                        )}
                        {ann.isPinned && (
                          <span className="px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950 text-[#2563EB]">
                            Pinned
                          </span>
                        )}
                        <span className="text-[#71717A]">{ann.readCount} read</span>
                      </div>
                      <h3 className="font-bold text-sm sm:text-base">{ann.title}</h3>
                      <div className="text-[11px] text-[#71717A]">
                        {ann.author.displayName} · {new Date(ann.publishedAt).toLocaleString()}
                        {ann.editedAt ? ' (edited)' : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/v1/announcements/${ann.id}/read`, {
                            method: ann.isRead ? 'DELETE' : 'POST',
                            ...(ann.isRead ? {} : { body: JSON.stringify({}) }),
                          });
                          onChanged();
                        }}
                        className={`px-3 py-1 rounded-xl text-xs font-semibold border ${
                          ann.isRead
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 text-emerald-700 dark:text-emerald-300'
                            : 'border-[var(--border-color)] hover:bg-[var(--bg-subtle)]'
                        }`}
                      >
                        {ann.isRead ? 'Read' : 'Mark Read'}
                      </button>
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            aria-label={`Edit ${ann.title}`}
                            onClick={() => {
                              setEditingId(ann.id);
                              setTitle(ann.title);
                              setContent(ann.content);
                              setAnnouncementType(ann.announcementType ?? 'GENERAL');
                              setTargetAudience(ann.targetAudience ?? 'ALL_MEMBERS');
                              setDeadlineAt(
                                ann.deadlineAt ? new Date(ann.deadlineAt).toISOString().slice(0, 16) : '',
                              );
                              setIsPinned(ann.isPinned);
                              setAllowReplies(ann.allowReplies);
                              setAttachmentId(ann.attachment?.id ?? null);
                              setAttachmentName(ann.attachment?.originalName ?? null);
                              setShowForm(true);
                            }}
                            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${ann.title}`}
                            onClick={async () => {
                              if (!window.confirm(`Delete update "${ann.title}"?`)) return;
                              await apiFetch(`/api/v1/announcements/${ann.id}`, { method: 'DELETE' });
                              onChanged();
                            }}
                            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <p className="text-sm whitespace-pre-wrap leading-relaxed">{ann.content}</p>

                  {ann.attachment && (
                    <AttachmentCard attachment={ann.attachment} onOpen={() => undefined} />
                  )}

                  {ann.replies.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-[var(--border-color)]">
                      <div className="text-[11px] font-semibold text-[#71717A]">
                        Discussion Replies ({ann.replies.length})
                      </div>
                      {ann.replies.map((rep) => (
                        <div key={rep.id} className="surface-subtle rounded-xl p-2.5 text-xs">
                          <span className="font-semibold">{rep.author.displayName}: </span>
                          <span>{rep.body}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {ann.allowReplies && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const body = (replyDrafts[ann.id] ?? '').trim();
                        if (!body) return;
                        await apiFetch(`/api/v1/announcements/${ann.id}/replies`, {
                          method: 'POST',
                          body: JSON.stringify({ body }),
                        });
                        setReplyDrafts((p) => ({ ...p, [ann.id]: '' }));
                        onChanged();
                      }}
                      className="flex gap-2"
                    >
                      <input
                        value={replyDrafts[ann.id] ?? ''}
                        onChange={(e) => setReplyDrafts((p) => ({ ...p, [ann.id]: e.target.value }))}
                        placeholder="Write a reply..."
                        className="flex-1 rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs"
                      />
                      <button
                        type="submit"
                        className="px-3.5 py-1.5 rounded-xl bg-[#18181B] dark:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold"
                      >
                        Reply
                      </button>
                    </form>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
