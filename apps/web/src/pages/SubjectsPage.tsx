import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  Calendar,
  CheckCircle2,
  Circle,
  Copy,
  FileText,
  GraduationCap,
  HelpCircle,
  Layers,
  Lightbulb,
  Megaphone,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Sparkles,
  ThumbsUp,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  AcademicEventDTO,
  AcademicQuestionDTO,
  AnnouncementAudience,
  AnnouncementCategory,
  CommunityDTO,
  ContactDTO,
  FlashcardDTO,
  KnowledgeCardDTO,
  PublicUserDTO,
  ResourceCategory,
  StudyResourceDTO,
  SubjectAnnouncementDTO,
  SubjectUnitDTO,
} from '@mca/shared';
import { AttachmentCard } from '../components/AttachmentCard';
import { CreateCommunityModal } from '../components/CommunityModals';
import { PdfViewerModal } from '../components/PdfViewerModal';
import { EmptyState, ErrorBanner, Skeleton } from '../components/ui';
import { apiFetch, ApiError, uploadFileAttachment } from '../lib/api';
import { useAppStore } from '../stores/useAppStore';
import { MessagesWorkspace } from './MessagesWorkspace';

type SubjectTab = 'chat' | 'resources' | 'announcements' | 'doubts' | 'revision';

interface RevisionResponse {
  units: SubjectUnitDTO[];
  progressSummary: {
    completedUnits: number;
    totalUnits: number;
    percentComplete: number;
  };
  knowledgeCards: KnowledgeCardDTO[];
  examResources: StudyResourceDTO[];
  unresolvedDoubts: AcademicQuestionDTO[];
  flashcards: FlashcardDTO[];
  deadlines: AcademicEventDTO[];
}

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

  const activeTab = (searchParams.get('tab') as SubjectTab | null) ?? 'chat';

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
  const [inviteCode, setInviteCode] = useState(searchParams.get('join') ?? '');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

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

  async function handleJoinByCode(e: FormEvent) {
    e.preventDefault();
    setInviteError(null);
    if (!inviteCode.trim()) return;
    try {
      const res = await apiFetch<{ community: CommunityDTO }>('/api/v1/communities/join-by-code', {
        method: 'POST',
        body: JSON.stringify({ inviteCode: inviteCode.trim() }),
      });
      setInviteCode('');
      await queryClient.invalidateQueries({ queryKey: ['communities'] });
      onOpenSubject(res.community.id);
    } catch (err) {
      setInviteError(err instanceof ApiError ? err.message : 'Invalid invite code');
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight">Subjects & Workspaces</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Each subject combines unit-wise resources, structured doubts, live discussion, and exam revision.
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

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search subjects by name, code, or department..."
              aria-label="Search subjects"
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] pl-9 pr-3 py-2 text-sm"
            />
          </div>

          <form onSubmit={handleJoinByCode} className="flex gap-2">
            <input
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              placeholder="Join with invite code (e.g. CS301FALL)"
              aria-label="Subject invite code"
              className="flex-1 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-slate-800 dark:bg-slate-700 text-white text-xs font-semibold"
            >
              Join
            </button>
          </form>
        </div>
        {inviteError && <ErrorBanner message={inviteError} />}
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
                  description="Join a public subject below, enter an invite code, or create your own subject hub."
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
  const [doubtPrefill, setDoubtPrefill] = useState<{
    resourceId?: string;
    unitId?: string;
    pageNumber?: number;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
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
      apiFetch<{ resources: StudyResourceDTO[] }>(
        `/api/v1/resources?communityId=${encodeURIComponent(subject.id)}`,
      ),
    enabled: activeTab === 'resources' || activeTab === 'doubts',
  });

  const doubtsQuery = useQuery({
    queryKey: ['doubts', subject.id],
    queryFn: () =>
      apiFetch<{ questions: AcademicQuestionDTO[] }>(
        `/api/v1/doubts?communityId=${encodeURIComponent(subject.id)}`,
      ),
    enabled: activeTab === 'doubts',
  });

  const announcementsQuery = useQuery({
    queryKey: ['subject-announcements', subject.id],
    queryFn: () =>
      apiFetch<{ announcements: SubjectAnnouncementDTO[] }>(
        `/api/v1/announcements?communityId=${encodeURIComponent(subject.id)}`,
      ),
    enabled: activeTab === 'announcements',
  });

  const revisionQuery = useQuery({
    queryKey: ['revision', subject.id],
    queryFn: () => apiFetch<RevisionResponse>(`/api/v1/communities/${subject.id}/revision`),
    enabled: activeTab === 'revision',
  });

  const tabs: Array<{ id: Exclude<SubjectTab, 'revision'>; label: string; icon: ReactNode }> = [
    { id: 'chat', label: 'Chat', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'resources', label: 'Materials', icon: <FileText className="w-4 h-4" /> },
    { id: 'announcements', label: 'Updates', icon: <Megaphone className="w-4 h-4" /> },
    { id: 'doubts', label: 'Doubts', icon: <HelpCircle className="w-4 h-4" /> },
  ];

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Compact Mobile-First Subject Header */}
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
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onSelectTab(activeTab === 'revision' ? 'chat' : 'revision')}
              className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition ${
                activeTab === 'revision'
                  ? 'bg-[#2563EB] text-white border-[#2563EB]'
                  : 'border-[var(--border-color)] hover:bg-[var(--bg-subtle)]'
              }`}
              title="Open Revision & Flashcards"
            >
              <Layers className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Study / Flashcards</span>
            </button>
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
                <span>Add Members</span>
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
              <Users className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Subject Info</span>
            </button>
            {subject.inviteCode && (
              <button
                type="button"
                onClick={() => {
                  const inviteLink = `${window.location.origin}/subjects?join=${encodeURIComponent(subject.inviteCode!)}`;
                  void navigator.clipboard?.writeText(inviteLink);
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 1800);
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-semibold hover:bg-[var(--bg-subtle)] shrink-0"
                title={`Copy invite link (${subject.inviteCode})`}
              >
                <Copy className="w-3 h-3" />
                {copiedCode ? 'Copied Link!' : 'Invite Link'}
              </button>
            )}
          </div>
        </div>

        {/* 4 Primary Subject Tabs */}
        <div className="grid grid-cols-4 gap-1 bg-[var(--bg-subtle)] p-1 rounded-xl max-w-2xl" role="tablist">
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
          isLoading={resourcesQuery.isLoading}
          onOpenViewer={(res) => setViewerResource(res)}
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: ['resources', subject.id] });
            void queryClient.invalidateQueries({ queryKey: ['communities'] });
          }}
        />
      )}

      {activeTab === 'announcements' && (
        <SubjectAnnouncementsTab
          subject={subject}
          isManager={isManager}
          announcements={announcementsQuery.data?.announcements ?? []}
          isLoading={announcementsQuery.isLoading}
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: ['subject-announcements', subject.id] });
            void queryClient.invalidateQueries({ queryKey: ['catchup'] });
          }}
        />
      )}

      {activeTab === 'doubts' && (
        <SubjectDoubtsTab
          key={doubtPrefill ? `${doubtPrefill.resourceId ?? ''}-${doubtPrefill.pageNumber ?? ''}` : 'default'}
          subject={subject}
          units={units}
          resources={resourcesQuery.data?.resources ?? []}
          questions={doubtsQuery.data?.questions ?? []}
          isLoading={doubtsQuery.isLoading}
          isManager={isManager}
          currentUserId={user?.id}
          prefill={doubtPrefill}
          onClearPrefill={() => setDoubtPrefill(null)}
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: ['doubts', subject.id] });
            void queryClient.invalidateQueries({ queryKey: ['revision', subject.id] });
            void queryClient.invalidateQueries({ queryKey: ['library'] });
          }}
        />
      )}

      {activeTab === 'revision' && (
        <SubjectRevisionTab
          subject={subject}
          revision={revisionQuery.data}
          isLoading={revisionQuery.isLoading}
          currentUserId={user?.id}
          isManager={isManager}
          onOpenViewer={(res) => setViewerResource(res)}
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: ['revision', subject.id] });
            void queryClient.invalidateQueries({ queryKey: ['communities'] });
          }}
        />
      )}

      {viewerResource && (
        <PdfViewerModal
          resource={viewerResource}
          onClose={() => setViewerResource(null)}
          onAskDoubtAtPage={(resource, page) => {
            setViewerResource(null);
            setDoubtPrefill({
              resourceId: resource.id,
              unitId: resource.unitId ?? undefined,
              pageNumber: page,
            });
            onSelectTab('doubts');
          }}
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
  isLoading,
  onOpenViewer,
  onChanged,
}: {
  subject: CommunityDTO;
  units: SubjectUnitDTO[];
  isManager: boolean;
  currentUserId?: string;
  resources: StudyResourceDTO[];
  isLoading: boolean;
  onOpenViewer: (r: StudyResourceDTO) => void;
  onChanged: () => void;
}) {
  const [selectedUnit, setSelectedUnit] = useState<string>('ALL');
  const [selectedCat, setSelectedCat] = useState<string>('ALL');
  const [newUnitTitle, setNewUnitTitle] = useState('');
  const [showUpload, setShowUpload] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<ResourceCategory>('NOTES');
  const [unitId, setUnitId] = useState<string>(units[0]?.id ?? '');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [publishingResource, setPublishingResource] = useState(false);
  const [attachmentId, setAttachmentId] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [dupNotice, setDupNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingResId, setEditingResId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editUnitId, setEditUnitId] = useState('');

  const filtered = resources.filter((r) => {
    if (selectedUnit !== 'ALL' && r.unitId !== selectedUnit) return false;
    if (selectedCat !== 'ALL' && r.category !== selectedCat) return false;
    return true;
  });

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

  async function handleCreateResource(e: FormEvent) {
    e.preventDefault();
    if (publishingResource) return;
    if (!attachmentId) {
      setError('Please upload a file first.');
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
          title,
          description: description.trim() || undefined,
          category,
          communityId: subject.id,
          unitId: unitId || null,
          attachmentId,
        }),
      });
      if (res.duplicateWarning) {
        setDupNotice(
          `Duplicate file detected: identical content to "${res.duplicateWarning.existingTitle}". Consider using "New Version" on existing materials instead.`,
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
      setError(err instanceof ApiError ? err.message : 'Could not publish study material');
    } finally {
      setPublishingResource(false);
    }
  }

  async function handleAddUnit(e: FormEvent) {
    e.preventDefault();
    if (!newUnitTitle.trim()) return;
    await apiFetch(`/api/v1/communities/${subject.id}/units`, {
      method: 'POST',
      body: JSON.stringify({ title: newUnitTitle.trim(), orderIndex: units.length + 1 }),
    });
    setNewUnitTitle('');
    onChanged();
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-base">Unit-wise Study Materials</h2>
            <p className="text-xs text-slate-500">
              Open PDFs directly in the reader to track resume page and ask page-linked doubts.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowUpload((s) => !s)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold"
          >
            <Upload className="w-3.5 h-3.5" /> {showUpload ? 'Close Upload' : 'Upload Material'}
          </button>
        </div>

        {/* Unit Filter Strip */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedUnit('ALL')}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold border ${
              selectedUnit === 'ALL'
                ? 'bg-[#2563EB] text-white border-[#2563EB]'
                : 'surface-panel text-slate-600 dark:text-slate-300'
            }`}
          >
            All Units ({resources.length})
          </button>
          {units.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => setSelectedUnit(u.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border ${
                selectedUnit === u.id
                  ? 'bg-[#2563EB] text-white border-[#2563EB]'
                  : 'surface-panel text-slate-600 dark:text-slate-300'
              }`}
            >
              {u.title}
            </button>
          ))}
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

        {isManager && (
          <form onSubmit={handleAddUnit} className="flex gap-2 max-w-md">
            <input
              value={newUnitTitle}
              onChange={(e) => setNewUnitTitle(e.target.value)}
              placeholder="Add syllabus unit (e.g. Unit 2: Graph Algorithms)"
              className="flex-1 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs"
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-xl border border-[var(--border-color)] text-xs font-semibold hover:bg-[var(--bg-subtle)]"
            >
              + Unit
            </button>
          </form>
        )}

        {error && <ErrorBanner message={error} />}

        {showUpload && (
          <form onSubmit={handleCreateResource} className="surface-panel rounded-2xl p-4 space-y-3">
            <h3 className="font-bold text-base">Publish Study Material</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Material title (e.g. Unit 2 Handwritten Notes)"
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
              <select
                value={unitId}
                onChange={(e) => setUnitId(e.target.value)}
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              >
                <option value="">General / No specific unit</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.title}
                  </option>
                ))}
              </select>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short description or topic summary"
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
                {publishingResource ? 'Publishing...' : 'Publish Resource'}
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

        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<FileText className="w-6 h-6" />}
            title="No study materials matching filter"
            description="Upload lecture notes, syllabus PDFs, PYQs, or lab manuals for your classmates."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {filtered.map((res) => (
              <div key={res.id} className="surface-panel rounded-2xl p-4 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300">
                        {res.category.replace('_', ' ')}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                          res.isOfficial
                            ? 'bg-[#18181B] text-white dark:bg-zinc-200 dark:text-zinc-900'
                            : 'surface-subtle text-[#71717A]'
                        }`}
                      >
                        {res.isOfficial ? 'Official' : 'Student Upload'} · v{res.versionNumber}
                      </span>
                      {res.isOutdated && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                          Outdated
                        </span>
                      )}
                      {res.moderationStatus !== 'APPROVED' && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-300">
                          {res.moderationStatus}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      {res.lastPage && res.lastPage > 1 && (
                        <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                          Resume p.{res.lastPage}
                        </span>
                      )}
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
                  </div>
                  <div className="font-bold text-sm">{res.title}</div>
                  {res.unitTitle && (
                    <div className="text-[11px] font-medium text-slate-500">{res.unitTitle}</div>
                  )}
                  {res.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">{res.description}</p>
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
                              unitId: editUnitId || null,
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
                        value={editUnitId}
                        onChange={(e) => setEditUnitId(e.target.value)}
                        aria-label="Move to unit"
                        className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs"
                      >
                        <option value="">General</option>
                        {units.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.title}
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

                    <div className="flex items-center gap-2.5 flex-wrap">
                      {isManager && res.moderationStatus === 'PENDING' && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/v1/resources/${res.id}/moderate`, {
                                method: 'PATCH',
                                body: JSON.stringify({ moderationStatus: 'APPROVED' }),
                              });
                              onChanged();
                            }}
                            className="text-emerald-600 font-semibold hover:underline"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/v1/resources/${res.id}/moderate`, {
                                method: 'PATCH',
                                body: JSON.stringify({ moderationStatus: 'REJECTED' }),
                              });
                              onChanged();
                            }}
                            className="text-rose-500 font-semibold hover:underline"
                          >
                            Reject
                          </button>
                        </>
                      )}
                      {(res.uploader.id === currentUserId || isManager) && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingResId(res.id);
                              setEditTitle(res.title);
                              setEditUnitId(res.unitId ?? '');
                            }}
                            className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text-main)] font-semibold"
                          >
                            <Pencil className="w-3.5 h-3.5" /> Rename / Move
                          </button>
                          <label className="text-[#2563EB] font-semibold hover:underline cursor-pointer">
                            New Version
                            <input
                              type="file"
                              accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.png,.jpg,.jpeg,.webp,.txt,.csv,.zip"
                              className="hidden"
                              onChange={async (e) => {
                                const f = e.target.files?.[0];
                                if (!f) return;
                                setError(null);
                                try {
                                  const up = await uploadFileAttachment(f);
                                  await apiFetch(`/api/v1/resources/${res.id}/versions`, {
                                    method: 'POST',
                                    body: JSON.stringify({ attachmentId: up.id }),
                                  });
                                  onChanged();
                                } catch (err) {
                                  setError(err instanceof Error ? err.message : 'Could not publish new version');
                                } finally {
                                  e.target.value = '';
                                }
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/v1/resources/${res.id}`, { method: 'DELETE' });
                              onChanged();
                            }}
                            aria-label={`Delete ${res.title}`}
                            className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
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

function SubjectDoubtsTab({
  subject,
  units,
  resources,
  questions,
  isLoading,
  isManager,
  currentUserId,
  prefill,
  onClearPrefill,
  onChanged,
}: {
  subject: CommunityDTO;
  units: SubjectUnitDTO[];
  resources: StudyResourceDTO[];
  questions: AcademicQuestionDTO[];
  isLoading: boolean;
  isManager: boolean;
  currentUserId?: string;
  prefill: { resourceId?: string; unitId?: string; pageNumber?: number } | null;
  onClearPrefill: () => void;
  onChanged: () => void;
}) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'RESOLVED'>('ALL');
  const [search, setSearch] = useState('');
  const [showAsk, setShowAsk] = useState(Boolean(prefill));
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState('');
  const [body, setBody] = useState('');
  const [unitId, setUnitId] = useState(prefill?.unitId ?? units[0]?.id ?? '');
  const [resourceId, setResourceId] = useState(prefill?.resourceId ?? '');
  const [pageNumber, setPageNumber] = useState<string>(prefill?.pageNumber ? String(prefill.pageNumber) : '');
  const [replyByQ, setReplyByQ] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const visible = questions.filter((q) => {
    if (statusFilter !== 'ALL' && q.status !== statusFilter) return false;
    if (search.trim()) {
      const needle = search.trim().toLowerCase();
      return (
        q.title.toLowerCase().includes(needle) ||
        q.topic.toLowerCase().includes(needle) ||
        q.body.toLowerCase().includes(needle)
      );
    }
    return true;
  });

  async function handleCreateDoubt(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/v1/doubts', {
        method: 'POST',
        body: JSON.stringify({
          communityId: subject.id,
          unitId: unitId || null,
          resourceId: resourceId || null,
          pdfPage: pageNumber ? Number(pageNumber) : null,
          title,
          topic: topic || 'General Concept',
          body,
        }),
      });
      setTitle('');
      setTopic('');
      setBody('');
      setResourceId('');
      setPageNumber('');
      onClearPrefill();
      setShowAsk(false);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to post doubt');
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-base">Structured Doubts & Q&A</h2>
            <p className="text-xs text-slate-500">
              Ask topic-tagged or PDF page-linked questions, accept solutions, and promote answers into Knowledge Cards.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAsk((s) => !s)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" /> Ask Doubt
          </button>
        </div>

        {(showAsk || prefill) && (
          <form onSubmit={handleCreateDoubt} className="surface-panel rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">Post Academic Doubt</h3>
              {prefill?.pageNumber && (
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                  Linked to Page {prefill.pageNumber}
                </span>
              )}
            </div>
            {error && <ErrorBanner message={error} />}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Question title (e.g. Why is Dijkstra invalid with negative weights?)"
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <input
                required
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Topic (e.g. Shortest Paths)"
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select
                value={unitId}
                onChange={(e) => setUnitId(e.target.value)}
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
              >
                <option value="">All / General Unit</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.title}
                  </option>
                ))}
              </select>
              <select
                value={resourceId}
                onChange={(e) => setResourceId(e.target.value)}
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
              >
                <option value="">Optional linked PDF / resource</option>
                {resources.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                value={pageNumber}
                onChange={(e) => setPageNumber(e.target.value)}
                placeholder="PDF Page #"
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
              />
            </div>
            <textarea
              required
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Describe what you tried and where you got stuck..."
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  onClearPrefill();
                  setShowAsk(false);
                }}
                className="px-3.5 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold"
              >
                Post Question
              </button>
            </div>
          </form>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search doubts..."
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] pl-8 pr-3 py-1.5 text-xs"
            />
          </div>
          {(['ALL', 'OPEN', 'RESOLVED'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                statusFilter === s
                  ? 'bg-[#2563EB] text-white border-[#2563EB]'
                  : 'surface-panel text-slate-600 dark:text-slate-300'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        {isLoading ? (
          <Skeleton className="h-44 w-full" />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<HelpCircle className="w-6 h-6" />}
            title="No doubts recorded yet"
            description="Ask your first concept or PDF page-linked question."
          />
        ) : (
          <div className="space-y-4">
            {visible.map((q) => (
              <article key={q.id} className="surface-panel rounded-2xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span
                        className={`font-bold px-2 py-0.5 rounded-full ${
                          q.status === 'RESOLVED'
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {q.status}
                      </span>
                      <span className="px-2 py-0.5 rounded-full surface-subtle font-semibold">
                        {q.topic}
                      </span>
                      {q.resourceTitle && (
                        <span className="px-2 py-0.5 rounded-full surface-subtle text-[#2563EB] dark:text-blue-400 font-medium">
                          {q.resourceTitle}
                          {q.pdfPage ? ` · p.${q.pdfPage}` : ''}
                        </span>
                      )}
                    </div>
                    <h3 className="font-bold text-sm sm:text-base">{q.title}</h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap">{q.body}</p>
                    <div className="text-[11px] text-slate-500">
                      Asked by {q.author.displayName} · {new Date(q.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/v1/doubts/${q.id}/vote`, { method: 'POST' });
                      onChanged();
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-semibold shrink-0 ${
                      q.hasVoted
                        ? 'bg-blue-50 dark:bg-blue-950 border-blue-400 text-[#2563EB] dark:text-blue-300'
                        : 'border-[var(--border-color)] text-slate-500'
                    }`}
                  >
                    <ThumbsUp className="w-3.5 h-3.5" /> {q.votesCount}
                  </button>
                </div>

                {/* Answers */}
                {q.answers.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-[var(--border-color)]">
                    {q.answers.map((ans) => {
                      const accepted = q.acceptedAnswerId === ans.id;
                      const canAccept = (q.author.id === currentUserId || isManager) && !accepted;
                      return (
                        <div
                          key={ans.id}
                          className={`rounded-xl p-3 text-xs space-y-1.5 ${
                            accepted
                              ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800'
                              : 'surface-subtle'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold">{ans.author.displayName}</span>
                              {ans.isFacultyReviewed && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#2563EB] text-white text-[10px] font-bold">
                                  <GraduationCap className="w-3 h-3" /> Faculty Verified
                                </span>
                              )}
                              {accepted && (
                                <span className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-300 font-bold">
                                  <CheckCircle2 className="w-3.5 h-3.5" /> Accepted Solution
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              {canAccept && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiFetch(`/api/v1/doubts/${q.id}/accept/${ans.id}`, {
                                      method: 'POST',
                                    });
                                    onChanged();
                                  }}
                                  className="text-emerald-600 dark:text-emerald-400 font-semibold hover:underline"
                                >
                                  Accept Answer
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={async () => {
                                  await apiFetch(`/api/v1/doubts/answers/${ans.id}/to-knowledge`, {
                                    method: 'POST',
                                  });
                                  onChanged();
                                }}
                                className="inline-flex items-center gap-1 text-[#2563EB] dark:text-blue-400 font-semibold hover:underline"
                              >
                                <Lightbulb className="w-3 h-3" /> Save to Library
                              </button>
                            </div>
                          </div>
                          <p className="whitespace-pre-wrap text-[var(--text-main)]">{ans.body}</p>
                        </div>
                      );
                    })}
                  </div>
                )}

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const text = (replyByQ[q.id] ?? '').trim();
                    if (!text) return;
                    await apiFetch(`/api/v1/doubts/${q.id}/answers`, {
                      method: 'POST',
                      body: JSON.stringify({ body: text }),
                    });
                    setReplyByQ((prev) => ({ ...prev, [q.id]: '' }));
                    onChanged();
                  }}
                  className="flex gap-2"
                >
                  <input
                    value={replyByQ[q.id] ?? ''}
                    onChange={(e) => setReplyByQ((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    placeholder="Write an answer or explanation..."
                    className="flex-1 rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 rounded-xl bg-slate-800 dark:bg-slate-700 text-white text-xs font-semibold"
                  >
                    Reply
                  </button>
                </form>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function SubjectRevisionTab({
  subject,
  revision,
  isLoading,
  currentUserId,
  isManager,
  onOpenViewer,
  onChanged,
}: {
  subject: CommunityDTO;
  revision?: RevisionResponse;
  isLoading: boolean;
  currentUserId?: string;
  isManager: boolean;
  onOpenViewer: (r: StudyResourceDTO) => void;
  onChanged: () => void;
}) {
  const [flippedIds, setFlippedIds] = useState<Record<string, boolean>>({});
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [unitId, setUnitId] = useState('');

  if (isLoading || !revision) {
    return (
      <div className="p-6 max-w-4xl mx-auto w-full space-y-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Real Syllabus Progress */}
        <section className="surface-panel rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-bold text-base">Revision Progress</h2>
              <p className="text-xs text-slate-500">
                {revision.progressSummary.completedUnits} of {revision.progressSummary.totalUnits} units revised
              </p>
            </div>
            <span className="text-lg font-extrabold text-[#2563EB] dark:text-blue-400">
              {revision.progressSummary.percentComplete}%
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
            <div
              className="h-full bg-[#2563EB] transition-all"
              style={{ width: `${revision.progressSummary.percentComplete}%` }}
            />
          </div>

          <ul className="divide-y divide-[var(--border-color)]">
            {revision.units.map((u) => (
              <li key={u.id} className="py-2.5 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch(`/api/v1/communities/${subject.id}/units/${u.id}/revision`, {
                      method: 'PUT',
                      body: JSON.stringify({ completed: !u.completed }),
                    });
                    onChanged();
                  }}
                  className="flex items-center gap-2.5 text-left text-sm font-medium"
                >
                  {u.completed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : (
                    <Circle className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                  <span className={u.completed ? 'line-through text-slate-500' : ''}>{u.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        {/* Flashcards */}
        <section className="surface-panel rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#2563EB]" />
              <h3 className="font-bold text-sm">Revision Flashcards ({revision.flashcards.length})</h3>
            </div>
            {revision.flashcards.length > 0 && (
              <span className="text-xs text-[var(--text-muted)]">
                Mastered: {revision.flashcards.filter((f) => f.myRating === 'EASY' || f.myRating === 'OKAY').length} / {revision.flashcards.length}
              </span>
            )}
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiFetch(`/api/v1/communities/${subject.id}/flashcards`, {
                method: 'POST',
                body: JSON.stringify({
                  front,
                  back,
                  unitId: unitId || null,
                }),
              });
              setFront('');
              setBack('');
              onChanged();
            }}
            className="grid grid-cols-1 sm:grid-cols-3 gap-2"
          >
            <input
              required
              value={front}
              onChange={(e) => setFront(e.target.value)}
              placeholder="Prompt / Term"
              className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
            />
            <input
              required
              value={back}
              onChange={(e) => setBack(e.target.value)}
              placeholder="Concise answer / formula"
              className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
            />
            <div className="flex gap-2">
              <select
                value={unitId}
                onChange={(e) => setUnitId(e.target.value)}
                className="flex-1 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-2 py-2 text-xs"
              >
                <option value="">Any Unit</option>
                {revision.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.title}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="px-3 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold"
              >
                Add
              </button>
            </div>
          </form>

          {revision.flashcards.length === 0 ? (
            <p className="text-xs text-slate-500">Add quick-recall flashcards for key definitions or formulas.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {revision.flashcards.map((fc) => {
                const flipped = Boolean(flippedIds[fc.id]);
                return (
                  <div
                    key={fc.id}
                    className="surface-subtle rounded-xl p-3.5 flex flex-col justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => setFlippedIds((p) => ({ ...p, [fc.id]: !p[fc.id] }))}
                      className="text-left space-y-1"
                    >
                      <div className="text-xs font-bold uppercase tracking-wider text-[#2563EB] dark:text-blue-400 flex items-center justify-between gap-2">
                        <span>{flipped ? 'Answer (tap to flip)' : 'Question (tap to reveal)'}</span>
                        {fc.myRating && fc.myRating !== 'NEW' && (
                          <span className="px-2 py-0.5 rounded bg-[var(--bg-surface)] text-[var(--text-muted)]">{fc.myRating}</span>
                        )}
                      </div>
                      <div className="text-xs font-semibold leading-relaxed">
                        {flipped ? fc.back : fc.front}
                      </div>
                    </button>
                    {flipped && (
                      <div className="grid grid-cols-4 gap-1 pt-1">
                        {(['REPEAT', 'HARD', 'OKAY', 'EASY'] as const).map((rating) => (
                          <button
                            key={rating}
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/v1/communities/${subject.id}/flashcards/${fc.id}/rate`, {
                                method: 'POST',
                                body: JSON.stringify({ rating }),
                              });
                              onChanged();
                            }}
                            className={`min-h-[30px] rounded-lg border text-xs font-semibold ${
                              fc.myRating === rating
                                ? 'bg-[#2563EB] text-white border-[#2563EB]'
                                : 'border-[var(--border-color)] hover:bg-[var(--bg-surface)]'
                            }`}
                          >
                            {rating[0] + rating.slice(1).toLowerCase()}
                          </button>
                        ))}
                      </div>
                    )}
                    {(fc.authorId === currentUserId || isManager) && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/v1/communities/${subject.id}/flashcards/${fc.id}`, {
                              method: 'DELETE',
                            });
                            onChanged();
                          }}
                          className="text-[11px] text-rose-500 hover:underline"
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Pinned Knowledge Cards & Exam Resources */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <section className="surface-panel rounded-2xl p-4 space-y-2.5">
            <h3 className="font-bold text-sm">Saved Study Notes ({revision.knowledgeCards.length})</h3>
            {revision.knowledgeCards.length === 0 ? (
              <p className="text-xs text-[#71717A]">Save helpful explanations from chat or doubts to revise here.</p>
            ) : (
              <ul className="space-y-2">
                {revision.knowledgeCards.map((c) => (
                  <li key={c.id} className="surface-subtle rounded-xl p-2.5">
                    <div className="text-xs font-bold">{c.title}</div>
                    <div className="text-[11px] text-[#71717A]">{c.topic}</div>
                    <p className="text-xs mt-1 line-clamp-3">{c.explanation}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="surface-panel rounded-2xl p-4 space-y-2.5">
            <h3 className="font-bold text-sm">Exam Materials & Upcoming Deadlines</h3>
            {revision.examResources.map((r) => (
              <div key={r.id} className="surface-subtle rounded-xl p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{r.title}</div>
                  <div className="text-[10px] text-[#71717A]">{r.category}</div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenViewer(r)}
                  className="px-2.5 py-1 rounded-lg bg-[#2563EB] text-white text-[11px] font-semibold shrink-0"
                >
                  Open
                </button>
              </div>
            ))}
            {revision.deadlines.map((ev) => (
              <div key={ev.id} className="surface-subtle rounded-xl p-2.5 flex items-center gap-2 text-xs">
                <Calendar className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                <div className="min-w-0">
                  <div className="font-semibold truncate">{ev.title}</div>
                  <div className="text-[10px] text-[#71717A]">
                    {new Date(ev.startsAt).toLocaleString()}
                  </div>
                </div>
              </div>
            ))}
            {revision.examResources.length === 0 && revision.deadlines.length === 0 && (
              <p className="text-xs text-[#71717A]">No PYQs or upcoming deadlines posted yet.</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function SubjectAnnouncementsTab({
  subject,
  isManager,
  announcements,
  isLoading,
  onChanged,
}: {
  subject: CommunityDTO;
  isManager: boolean;
  announcements: SubjectAnnouncementDTO[];
  isLoading: boolean;
  onChanged: () => void;
}) {
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [announcementType, setAnnouncementType] = useState<AnnouncementCategory>('GENERAL');
  const [targetAudience, setTargetAudience] = useState<AnnouncementAudience>('ALL_MEMBERS');
  const [deadlineAt, setDeadlineAt] = useState('');
  const [addToCalendar, setAddToCalendar] = useState(true);
  const [isPinned, setIsPinned] = useState(false);
  const [allowReplies, setAllowReplies] = useState(true);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function handlePublish(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/v1/announcements/subjects/${subject.id}`, {
        method: 'POST',
        body: JSON.stringify({
          title,
          content,
          announcementType,
          targetAudience,
          deadlineAt: deadlineAt ? new Date(deadlineAt).toISOString() : null,
          addToCalendar: Boolean(deadlineAt && addToCalendar),
          isPinned,
          isImportant: true,
          allowReplies,
        }),
      });
      setTitle('');
      setContent('');
      setDeadlineAt('');
      setAnnouncementType('GENERAL');
      setIsPinned(false);
      setShowForm(false);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to publish update');
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-lg">Subject Updates</h2>
            <p className="text-sm text-[var(--text-muted)]">
              Important announcements, assignments, tests, and reminders with acknowledgement status.
            </p>
          </div>
          {isManager && (
            <button
              type="button"
              onClick={() => setShowForm((s) => !s)}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
            >
              <Plus className="w-4 h-4" /> Post Update
            </button>
          )}
        </div>

        {error && <ErrorBanner message={error} />}

        {showForm && isManager && (
          <form onSubmit={handlePublish} className="surface-panel rounded-2xl p-4 space-y-3">
            <h3 className="font-bold text-base">New Subject Update</h3>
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
                <option value="GENERAL">General Notice</option>
                <option value="ASSIGNMENT">Assignment</option>
                <option value="TEST">Test / Quiz</option>
                <option value="EXAM">Exam</option>
                <option value="CLASS_REMINDER">Class Reminder</option>
                <option value="STUDY_UPDATE">Study Update</option>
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
              <button type="submit" className="min-h-[42px] px-4 py-2 rounded-xl bg-[#2563EB] text-white font-semibold">
                Publish Update
              </button>
            </div>
          </form>
        )}

        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : announcements.length === 0 ? (
          <EmptyState
            icon={<Megaphone className="w-6 h-6" />}
            title="No official updates yet"
            description="Verified faculty and class moderators can publish official exam notices and updates here."
          />
        ) : (
          <div className="space-y-4">
            {announcements.map((ann) => (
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
                      {ann.linkedEventId && (
                        <Link to="/calendar" className="text-[#2563EB] hover:underline">
                          View on Calendar
                        </Link>
                      )}
                      {ann.isPinned && (
                        <span className="px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950 text-[#2563EB]">
                          Pinned
                        </span>
                      )}
                      <span className="text-[#71717A]">{ann.readCount} acknowledged</span>
                    </div>
                    <h3 className="font-bold text-sm sm:text-base">{ann.title}</h3>
                    <div className="text-[11px] text-[#71717A]">
                      {ann.author.displayName} · {new Date(ann.publishedAt).toLocaleString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/v1/announcements/${ann.id}/read`, { method: 'POST' });
                      onChanged();
                    }}
                    className={`px-3 py-1 rounded-xl text-xs font-semibold border shrink-0 ${
                      ann.isRead
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 text-emerald-700 dark:text-emerald-300'
                        : 'border-[var(--border-color)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    {ann.isRead ? 'Acknowledged' : 'Mark Read'}
                  </button>
                </div>

                <p className="text-sm whitespace-pre-wrap leading-relaxed">{ann.content}</p>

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
                      placeholder="Ask a follow-up question on this announcement..."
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
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
