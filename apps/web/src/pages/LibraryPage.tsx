import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookMarked,
  Bookmark,
  Check,
  CheckSquare,
  Clock,
  ExternalLink,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  Lightbulb,
  MessageSquare,
  NotebookPen,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Square,
  ThumbsUp,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AcademicEventDTO,
  AcademicQuestionDTO,
  CommunityDTO,
  KnowledgeCardDTO,
  MessageBookmarkDTO,
  PersonalFolderDTO,
  PersonalNoteDTO,
  RevisionChecklistDTO,
  StudyResourceDTO,
  SubjectAnnouncementDTO,
} from '@mca/shared';
import { AttachmentCard } from '../components/AttachmentCard';
import { PdfViewerModal } from '../components/PdfViewerModal';
import { EmptyState, ErrorBanner, Skeleton } from '../components/ui';
import { apiFetch, ApiError, uploadFileAttachment } from '../lib/api';
import {
  clearAllDownloadedFiles,
  openDownloadedFile,
  removeDownloadedFile,
  subscribeOfflineFiles,
  verifyAllDownloadedFilesExist,
  type DownloadedFileRecord,
} from '../lib/offlineFiles';
import { useAppStore } from '../stores/useAppStore';

interface CatchUpResponse {
  unreadAnnouncements: SubjectAnnouncementDTO[];
  newResources: StudyResourceDTO[];
  resolvedDoubts: AcademicQuestionDTO[];
  upcomingDeadlines: AcademicEventDTO[];
}

interface LibraryResponse {
  knowledgeCards: KnowledgeCardDTO[];
  bookmarkedResources: StudyResourceDTO[];
  recentResources: StudyResourceDTO[];
  personalResources: StudyResourceDTO[];
  folders: PersonalFolderDTO[];
  checklists: RevisionChecklistDTO[];
  bookmarkedMessages: MessageBookmarkDTO[];
  personalNotes: PersonalNoteDTO[];
}

type LibraryFilter =
  | 'all'
  | 'files'
  | 'notes'
  | 'checklists'
  | 'offline'
  | 'knowledge'
  | 'messages';

export function LibraryPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAppStore();

  const [search, setSearch] = useState('');
  const [communityId, setCommunityId] = useState('');
  const [activeFolderId, setActiveFolderId] = useState<string>('');
  const [section, setSection] = useState<LibraryFilter>('all');
  const [viewerResource, setViewerResource] = useState<StudyResourceDTO | null>(null);

  const [showFolderForm, setShowFolderForm] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [folderParentId, setFolderParentId] = useState('');
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editFolderName, setEditFolderName] = useState('');

  const [showUploadForm, setShowUploadForm] = useState(false);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadAttachmentId, setUploadAttachmentId] = useState<string | null>(null);
  const [uploadFileName, setUploadFileName] = useState<string | null>(null);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [savingResource, setSavingResource] = useState(false);
  const [savingFolder, setSavingFolder] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const uploadAbortRef = useRef<AbortController | null>(null);

  const [editingResourceId, setEditingResourceId] = useState<string | null>(null);
  const [editResourceTitle, setEditResourceTitle] = useState('');
  const [editResourceFolderId, setEditResourceFolderId] = useState('');

  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteCommunityId, setNoteCommunityId] = useState('');
  const [showNoteForm, setShowNoteForm] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editNoteTitle, setEditNoteTitle] = useState('');
  const [editNoteBody, setEditNoteBody] = useState('');

  const [checklistTitle, setChecklistTitle] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [offlineFiles, setOfflineFiles] = useState<DownloadedFileRecord[]>([]);

  async function refreshOfflineFiles() {
    const verified = await verifyAllDownloadedFilesExist();
    setOfflineFiles(verified);
  }

  useEffect(() => {
    let active = true;
    const sync = () => {
      void verifyAllDownloadedFilesExist().then((items) => {
        if (active) setOfflineFiles(items);
      });
    };
    sync();
    const unsub = subscribeOfflineFiles(sync);
    return () => {
      active = false;
      unsub();
    };
  }, [user?.id]);

  const communitiesQuery = useQuery({
    queryKey: ['communities'],
    queryFn: () => apiFetch<{ communities: CommunityDTO[] }>('/api/v1/communities'),
  });

  const catchUpQuery = useQuery({
    queryKey: ['catchup'],
    queryFn: () => apiFetch<CatchUpResponse>('/api/v1/dashboard/catchup'),
  });

  const libraryQuery = useQuery({
    queryKey: ['library', search, communityId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (communityId) params.set('communityId', communityId);
      const qs = params.toString();
      return apiFetch<LibraryResponse>(`/api/v1/library${qs ? `?${qs}` : ''}`);
    },
  });

  const joinedSubjects = (communitiesQuery.data?.communities ?? []).filter((c) => Boolean(c.myRole));
  const data = libraryQuery.data;
  const folders = data?.folders ?? [];

  async function refreshAll() {
    await queryClient.invalidateQueries({ queryKey: ['library'] });
    await queryClient.invalidateQueries({ queryKey: ['resources'] });
  }

  async function handleCreateFolder(e: FormEvent) {
    e.preventDefault();
    if (savingFolder || !folderName.trim()) return;
    setActionError(null);
    setSavingFolder(true);
    try {
      await apiFetch('/api/v1/library/folders', {
        method: 'POST',
        body: JSON.stringify({
          name: folderName.trim(),
          parentId: folderParentId || activeFolderId || null,
        }),
      });
      setFolderName('');
      setFolderParentId('');
      setShowFolderForm(false);
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not create folder');
    } finally {
      setSavingFolder(false);
    }
  }

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setActionError(null);
    setUploadingFile(true);
    setUploadProgress(0);
    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    try {
      const uploaded = await uploadFileAttachment(file, {
        signal: controller.signal,
        onProgress: (pct) => setUploadProgress(pct),
      });
      setUploadAttachmentId(uploaded.id);
      setUploadFileName(uploaded.originalName);
      if (!uploadTitle) setUploadTitle(file.name.replace(/\.[^.]+$/, ''));
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'UPLOAD_CANCELLED')) {
        setActionError(err instanceof Error ? err.message : 'Upload failed');
      }
    } finally {
      uploadAbortRef.current = null;
      setUploadingFile(false);
      e.target.value = '';
    }
  }

  async function handleSavePersonalFile(e: FormEvent) {
    e.preventDefault();
    if (savingResource) return;
    if (!uploadAttachmentId) {
      setActionError('Select a file to upload first.');
      return;
    }
    setActionError(null);
    setSavingResource(true);
    try {
      const created = await apiFetch<{ resource: StudyResourceDTO }>('/api/v1/resources', {
        method: 'POST',
        body: JSON.stringify({
          title: uploadTitle.trim(),
          category: 'NOTES',
          attachmentId: uploadAttachmentId,
          folderId: activeFolderId || null,
        }),
      });
      queryClient.setQueriesData<LibraryResponse>({ queryKey: ['library'] }, (prev) =>
        prev ? { ...prev, personalResources: [created.resource, ...prev.personalResources] } : prev,
      );
      setUploadTitle('');
      setUploadAttachmentId(null);
      setUploadFileName(null);
      setUploadProgress(0);
      setShowUploadForm(false);
      void refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not save file to library');
    } finally {
      setSavingResource(false);
    }
  }

  async function handleCreateNote(e: FormEvent) {
    e.preventDefault();
    if (savingNote || !noteTitle.trim() || !noteBody.trim()) return;
    setActionError(null);
    setSavingNote(true);
    try {
      await apiFetch('/api/v1/notes', {
        method: 'POST',
        body: JSON.stringify({
          title: noteTitle.trim(),
          body: noteBody.trim(),
          communityId: noteCommunityId || null,
          folderId: activeFolderId || null,
        }),
      });
      setNoteTitle('');
      setNoteBody('');
      setNoteCommunityId('');
      setShowNoteForm(false);
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not save study note');
    } finally {
      setSavingNote(false);
    }
  }

  async function handleCreateChecklist(e: FormEvent) {
    e.preventDefault();
    if (!checklistTitle.trim()) return;
    setActionError(null);
    try {
      await apiFetch('/api/v1/library/checklists', {
        method: 'POST',
        body: JSON.stringify({
          title: checklistTitle.trim(),
          folderId: activeFolderId || null,
          communityId: communityId || null,
        }),
      });
      setChecklistTitle('');
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not add checklist item');
    }
  }

  const visibleFolders = folders.filter((f) =>
    activeFolderId ? f.parentId === activeFolderId : !f.parentId,
  );
  const currentFolder = folders.find((f) => f.id === activeFolderId) ?? null;

  const filteredPersonalResources = (data?.personalResources ?? []).filter((r) =>
    activeFolderId ? r.folderId === activeFolderId : true,
  );
  const filteredPersonalNotes = (data?.personalNotes ?? []).filter((n) =>
    activeFolderId ? n.folderId === activeFolderId : true,
  );
  const filteredChecklists = (data?.checklists ?? []).filter((c) =>
    activeFolderId ? c.folderId === activeFolderId : true,
  );

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h1 className="text-[26px] font-bold tracking-tight">Personal Library</h1>
            <p className="text-sm text-[var(--text-muted)] mt-0.5">
              Organize your study PDFs, folders, personal notes, flashcards, checklists, and device downloads.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowUploadForm((s) => !s)}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
            >
              <Upload className="w-4 h-4" /> Upload File
            </button>
            <button
              type="button"
              onClick={() => setShowFolderForm((s) => !s)}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--border-color)] hover:bg-[var(--bg-subtle)] text-sm font-semibold"
            >
              <FolderPlus className="w-4 h-4 text-[#2563EB]" /> New Folder
            </button>
            <button
              type="button"
              onClick={() => setShowNoteForm((s) => !s)}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--border-color)] hover:bg-[var(--bg-subtle)] text-sm font-semibold"
            >
              <Plus className="w-4 h-4 text-[#2563EB]" /> Create Note
            </button>
            {joinedSubjects[0] && (
              <button
                type="button"
                onClick={() => {
                  const sid = joinedSubjects[0]?.id;
                  if (sid) navigate(`/subjects/${sid}?tab=revision`);
                }}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--border-color)] hover:bg-[var(--bg-subtle)] text-sm font-semibold"
              >
                <Sparkles className="w-4 h-4 text-[#2563EB]" /> Flashcards
              </button>
            )}
          </div>
        </div>

        {actionError && <ErrorBanner message={actionError} />}

        {/* Search & Subject Filter Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="relative sm:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search your files, notes, checklists, or saved explanations..."
              aria-label="Search library"
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] pl-9 pr-3 py-2 text-base"
            />
          </div>
          <select
            value={communityId}
            onChange={(e) => setCommunityId(e.target.value)}
            aria-label="Filter by subject"
            className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
          >
            <option value="">All Subjects & Personal</option>
            {joinedSubjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['all', 'All'],
              ['files', 'My Files & PDFs'],
              ['notes', 'Notes'],
              ['checklists', 'Checklists'],
              ['offline', `Downloads (${offlineFiles.length})`],
              ['knowledge', 'Saved Explanations'],
              ['messages', 'Saved Chats'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-full text-sm font-semibold border transition ${
                section === id
                  ? 'bg-[#2563EB] text-white border-[#2563EB]'
                  : 'surface-panel text-[var(--text-muted)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Create Folder Form */}
        {showFolderForm && (
          <form onSubmit={handleCreateFolder} className="surface-panel rounded-2xl p-4 space-y-3">
            <h2 className="font-bold text-base">New Library Folder</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                required
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                placeholder="Folder name (e.g. Exam Prep, Lab Sheets)"
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-base"
              />
              <select
                value={folderParentId || activeFolderId}
                onChange={(e) => setFolderParentId(e.target.value)}
                aria-label="Parent folder"
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              >
                <option value="">Root Library Folder</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    Inside: {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowFolderForm(false)} className="min-h-[40px] px-3.5 py-2 rounded-xl border border-[var(--border-color)] text-sm font-semibold">
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingFolder}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-semibold disabled:opacity-50"
              >
                {savingFolder ? 'Creating...' : 'Create Folder'}
              </button>
            </div>
          </form>
        )}

        {/* Personal File Upload Form */}
        {showUploadForm && (
          <form onSubmit={handleSavePersonalFile} className="surface-panel rounded-2xl p-4 space-y-3">
            <h2 className="font-bold text-base">Upload Personal Study File</h2>
            <input
              required
              value={uploadTitle}
              onChange={(e) => setUploadTitle(e.target.value)}
              placeholder="Document title (e.g. Midterm Formula Sheet)"
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-base"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[var(--border-color)] text-sm font-semibold cursor-pointer hover:bg-[var(--bg-subtle)]">
                <Upload className="w-4 h-4" />
                <span>
                  {uploadingFile
                    ? `Uploading ${uploadProgress}%...`
                    : uploadFileName
                      ? `Uploaded: ${uploadFileName}`
                      : 'Choose PDF, Slide, Image or Doc'}
                </span>
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv,.zip"
                  onChange={handleFileSelect}
                  disabled={uploadingFile}
                  className="hidden"
                />
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    uploadAbortRef.current?.abort();
                    setShowUploadForm(false);
                  }}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-[var(--border-color)] text-sm font-semibold"
                >
                  {uploadingFile ? 'Cancel Upload' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={!uploadAttachmentId || uploadingFile || savingResource}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-semibold disabled:opacity-50"
                >
                  {savingResource ? 'Saving...' : 'Save to Library'}
                </button>
              </div>
            </div>
            {uploadingFile && (
              <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-[#2563EB] transition-all duration-150"
                  style={{ width: `${Math.max(4, uploadProgress)}%` }}
                />
              </div>
            )}
          </form>
        )}

        {/* Personal Note Form */}
        {showNoteForm && (
          <form onSubmit={handleCreateNote} className="surface-panel rounded-2xl p-4 space-y-3">
            <h2 className="font-bold text-base">Create Personal Study Note</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                required
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Note title (e.g. Key Formulas)"
                className="sm:col-span-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-base"
              />
              <select
                value={noteCommunityId}
                onChange={(e) => setNoteCommunityId(e.target.value)}
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              >
                <option value="">General Note</option>
                {joinedSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              required
              rows={3}
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder="Write your concise revision summary..."
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-base"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNoteForm(false)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-[var(--border-color)] text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
              >
                Save Note
              </button>
            </div>
          </form>
        )}

        {/* Folders Strip */}
        {(folders.length > 0 || activeFolderId) && (section === 'all' || section === 'files' || section === 'notes') && (
          <section className="surface-panel rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold">
                <Folder className="w-4 h-4 text-[#2563EB]" />
                <button
                  type="button"
                  onClick={() => setActiveFolderId('')}
                  className="hover:underline text-[#2563EB]"
                >
                  All Folders
                </button>
                {currentFolder && (
                  <>
                    <span className="text-[var(--text-muted)]">/</span>
                    <span>{currentFolder.name}</span>
                  </>
                )}
              </div>
              {currentFolder?.parentId && (
                <button
                  type="button"
                  onClick={() => setActiveFolderId(currentFolder.parentId ?? '')}
                  className="text-xs font-semibold text-[#2563EB] hover:underline"
                >
                  Up one level
                </button>
              )}
            </div>
            {visibleFolders.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No subfolders inside this folder.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {visibleFolders.map((f) => (
                  <div key={f.id} className="surface-subtle rounded-xl p-3 flex items-center justify-between gap-2">
                    {editingFolderId === f.id ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          await apiFetch(`/api/v1/library/folders/${f.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ name: editFolderName.trim() }),
                          });
                          setEditingFolderId(null);
                          await refreshAll();
                        }}
                        className="flex-1 flex gap-1.5"
                      >
                        <input
                          required
                          value={editFolderName}
                          onChange={(e) => setEditFolderName(e.target.value)}
                          className="flex-1 min-w-0 rounded border border-[var(--border-color)] bg-[var(--bg-surface)] px-2 py-1 text-sm"
                        />
                        <button type="submit" className="text-xs font-semibold text-[#2563EB]">Save</button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setActiveFolderId(f.id)}
                        className="flex items-center gap-2 min-w-0 text-left flex-1"
                      >
                        <Folder className="w-4 h-4 text-[#2563EB] shrink-0" />
                        <span className="font-semibold text-sm truncate">{f.name}</span>
                      </button>
                    )}
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingFolderId(f.id);
                          setEditFolderName(f.name);
                        }}
                        aria-label={`Rename folder ${f.name}`}
                        className="p-1 text-[var(--text-muted)] hover:text-[var(--text-main)]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/v1/library/folders/${f.id}`, { method: 'DELETE' });
                          if (activeFolderId === f.id) setActiveFolderId('');
                          await refreshAll();
                        }}
                        aria-label={`Delete folder ${f.name}`}
                        className="p-1 text-rose-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {catchUpQuery.data &&
          (catchUpQuery.data.unreadAnnouncements.length > 0 ||
            catchUpQuery.data.newResources.length > 0 ||
            catchUpQuery.data.upcomingDeadlines.length > 0 ||
            catchUpQuery.data.resolvedDoubts.length > 0) && (
            <section className="surface-panel rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-base">Catch Up</h2>
                <span className="text-xs text-[var(--text-muted)]">
                  {catchUpQuery.data.unreadAnnouncements.length} unread updates ·{' '}
                  {catchUpQuery.data.newResources.length} new materials ·{' '}
                  {catchUpQuery.data.resolvedDoubts.length} solved doubts
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {catchUpQuery.data.unreadAnnouncements.slice(0, 2).map((ann) => (
                  <button
                    key={ann.id}
                    type="button"
                    onClick={() => navigate(`/subjects/${ann.communityId}?tab=announcements`)}
                    className="text-left surface-subtle rounded-xl p-3 hover:border-[#2563EB] transition"
                  >
                    <div className="text-[11px] font-bold uppercase text-[#2563EB]">
                      Unread Update · {ann.communityName}
                    </div>
                    <div className="text-sm font-semibold truncate">{ann.title}</div>
                  </button>
                ))}
                {catchUpQuery.data.upcomingDeadlines.slice(0, 2).map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => navigate('/calendar')}
                    className="text-left surface-subtle rounded-xl p-3 hover:border-[#2563EB] transition"
                  >
                    <div className="text-[11px] font-bold uppercase text-amber-600">
                      Upcoming Deadline · {ev.communityName ?? 'Personal'}
                    </div>
                    <div className="text-sm font-semibold truncate">
                      {ev.title} ({new Date(ev.startsAt).toLocaleDateString()})
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

        {libraryQuery.error ? (
          <ErrorBanner message="Could not load library." onRetry={() => void libraryQuery.refetch()} />
        ) : libraryQuery.isLoading || !data ? (
          <div className="space-y-3">
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : (
          <div className="space-y-6">
            {/* Personal Files & Bookmarked Study PDFs */}
            {(section === 'all' || section === 'files') && (
              <div className="space-y-4">
                <section className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[#2563EB]" />
                    <h2 className="font-bold text-base">Personal Library Files ({filteredPersonalResources.length})</h2>
                  </div>
                  {filteredPersonalResources.length === 0 ? (
                    <EmptyState
                      icon={<FileText className="w-5 h-5" />}
                      title="No personal files uploaded yet"
                      description="Upload PDFs, cheat sheets, or slides directly into your private library folders."
                    />
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {filteredPersonalResources.map((r) => (
                        <div key={r.id} className="surface-panel rounded-2xl p-4 space-y-2.5">
                          {editingResourceId === r.id ? (
                            <form
                              onSubmit={async (e) => {
                                e.preventDefault();
                                await apiFetch(`/api/v1/resources/${r.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({
                                    title: editResourceTitle.trim(),
                                    folderId: editResourceFolderId || null,
                                  }),
                                });
                                setEditingResourceId(null);
                                await refreshAll();
                              }}
                              className="space-y-2"
                            >
                              <input
                                required
                                value={editResourceTitle}
                                onChange={(e) => setEditResourceTitle(e.target.value)}
                                className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm"
                              />
                              <select
                                value={editResourceFolderId}
                                onChange={(e) => setEditResourceFolderId(e.target.value)}
                                className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-sm"
                              >
                                <option value="">Root Library</option>
                                {folders.map((f) => (
                                  <option key={f.id} value={f.id}>{f.name}</option>
                                ))}
                              </select>
                              <div className="flex justify-end gap-2">
                                <button type="button" onClick={() => setEditingResourceId(null)} className="text-xs px-2.5 py-1 rounded border border-[var(--border-color)]">Cancel</button>
                                <button type="submit" className="text-xs px-3 py-1 rounded bg-[#2563EB] text-white font-semibold">Save</button>
                              </div>
                            </form>
                          ) : (
                            <>
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="font-bold text-sm truncate">{r.title}</div>
                                  <div className="text-xs text-[var(--text-muted)]">
                                    Page {r.lastPage ?? 1} · {r.attachment.originalName}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingResourceId(r.id);
                                      setEditResourceTitle(r.title);
                                      setEditResourceFolderId(r.folderId ?? '');
                                    }}
                                    aria-label={`Rename or move ${r.title}`}
                                    className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-main)]"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await apiFetch(`/api/v1/resources/${r.id}`, { method: 'DELETE' });
                                      await refreshAll();
                                    }}
                                    aria-label={`Delete ${r.title}`}
                                    className="p-1.5 text-rose-500"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                              <AttachmentCard
                                attachment={r.attachment}
                                onOpen={() => setViewerResource(r)}
                              />
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <section className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-emerald-500" />
                      <h2 className="font-bold text-base">Recently Studied ({data.recentResources.length})</h2>
                    </div>
                    {data.recentResources.length === 0 ? (
                      <p className="text-sm text-[var(--text-muted)] surface-panel rounded-2xl p-4">
                        Open any PDF to track your reading page and resume quickly here.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {data.recentResources.map((r) => (
                          <div
                            key={r.id}
                            className="surface-panel rounded-2xl p-3.5 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="text-sm font-bold truncate">{r.title}</div>
                              <div className="text-xs text-[var(--text-muted)]">
                                {r.communityName ?? 'Personal Library'} · Page {r.lastPage ?? 1}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setViewerResource(r)}
                              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold shrink-0"
                            >
                              Resume
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <section className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <BookMarked className="w-4 h-4 text-[#2563EB]" />
                      <h2 className="font-bold text-base">Bookmarked Materials ({data.bookmarkedResources.length})</h2>
                    </div>
                    {data.bookmarkedResources.length === 0 ? (
                      <p className="text-sm text-[var(--text-muted)] surface-panel rounded-2xl p-4">
                        Bookmark important syllabus PDFs or notes inside any subject.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {data.bookmarkedResources.map((r) => (
                          <div
                            key={r.id}
                            className="surface-panel rounded-2xl p-3.5 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-sm font-bold truncate">{r.title}</div>
                                <div className="text-xs text-[var(--text-muted)]">{r.category}</div>
                              </div>
                            </div>
                            <AttachmentCard
                              attachment={r.attachment}
                              onOpen={() => setViewerResource(r)}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>
              </div>
            )}

            {/* Revision Checklists */}
            {(section === 'all' || section === 'checklists') && (
              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <CheckSquare className="w-4 h-4 text-[#2563EB]" />
                  <h2 className="font-bold text-base">Revision Checklists ({filteredChecklists.length})</h2>
                </div>
                <form onSubmit={handleCreateChecklist} className="flex gap-2">
                  <input
                    value={checklistTitle}
                    onChange={(e) => setChecklistTitle(e.target.value)}
                    placeholder="Add a revision task (e.g. Solve Chapters 1–3 problems)"
                    className="flex-1 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-base"
                  />
                  <button
                    type="submit"
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
                  >
                    Add Task
                  </button>
                </form>
                {filteredChecklists.length > 0 && (
                  <div className="space-y-1.5">
                    {filteredChecklists.map((item) => (
                      <div key={item.id} className="surface-panel rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/v1/library/checklists/${item.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ completed: !item.completed }),
                            });
                            await refreshAll();
                          }}
                          className="flex items-center gap-2.5 text-left flex-1 min-w-0"
                        >
                          {item.completed ? (
                            <CheckSquare className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                          )}
                          <span className={`text-sm truncate ${item.completed ? 'line-through text-[var(--text-muted)]' : 'font-medium'}`}>
                            {item.title}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/v1/library/checklists/${item.id}`, { method: 'DELETE' });
                            await refreshAll();
                          }}
                          aria-label={`Delete task ${item.title}`}
                          className="p-1.5 text-rose-500"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Downloaded Files (Open + Remove Download strictly) */}
            {(section === 'all' || section === 'offline') && (
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-[#2563EB]" />
                    <h2 className="font-bold text-base">Downloads ({offlineFiles.length})</h2>
                  </div>
                  {offlineFiles.length > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        await clearAllDownloadedFiles();
                        await refreshOfflineFiles();
                      }}
                      className="text-xs font-semibold text-rose-600 hover:underline"
                    >
                      Remove All Downloads
                    </button>
                  )}
                </div>
                {offlineFiles.length === 0 ? (
                  <p className="text-sm text-[var(--text-muted)] surface-panel rounded-2xl p-4">
                    Downloaded attachments and study materials will appear here for offline viewing.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {offlineFiles.map((file) => (
                      <div key={file.id} className="surface-panel rounded-2xl p-3.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold truncate">{file.originalName}</div>
                          <div className="text-xs text-[var(--text-muted)]">
                            {Math.max(1, Math.round(file.sizeBytes / 1024))} KB · Downloaded {new Date(file.downloadedAt).toLocaleDateString()}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void openDownloadedFile(file.id, file.originalName)}
                            className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> Open
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove download ${file.originalName}`}
                            onClick={async () => {
                              await removeDownloadedFile(file.id);
                              await refreshOfflineFiles();
                            }}
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950 rounded-lg border border-[var(--border-color)]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Personal Study Notes */}
            {(section === 'all' || section === 'notes') && (
              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <NotebookPen className="w-4 h-4 text-[#2563EB]" />
                  <h2 className="font-bold text-base">Personal Notes ({filteredPersonalNotes.length})</h2>
                </div>
                {filteredPersonalNotes.length === 0 ? (
                  <p className="text-sm text-[var(--text-muted)] surface-panel rounded-2xl p-4">
                    Keep private formulas, summaries, and personal notes organized in folders.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {filteredPersonalNotes.map((note) => (
                      <div key={note.id} className="surface-panel rounded-2xl p-4 space-y-2">
                        {editingNoteId === note.id ? (
                          <form
                            onSubmit={async (e) => {
                              e.preventDefault();
                              setActionError(null);
                              try {
                                await apiFetch(`/api/v1/notes/${note.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ title: editNoteTitle, body: editNoteBody }),
                                });
                                setEditingNoteId(null);
                                await refreshAll();
                              } catch (err) {
                                setActionError(err instanceof ApiError ? err.message : 'Failed to update note');
                              }
                            }}
                            className="space-y-2"
                          >
                            <input
                              required
                              value={editNoteTitle}
                              onChange={(e) => setEditNoteTitle(e.target.value)}
                              className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-base font-semibold"
                            />
                            <textarea
                              required
                              rows={3}
                              value={editNoteBody}
                              onChange={(e) => setEditNoteBody(e.target.value)}
                              className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingNoteId(null)}
                                className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-semibold"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
                              >
                                <Check className="w-3.5 h-3.5" /> Save
                              </button>
                            </div>
                          </form>
                        ) : (
                          <>
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <h3 className="font-bold text-base">{note.title}</h3>
                                {note.communityName && (
                                  <span className="text-xs font-semibold text-[#2563EB] dark:text-blue-400">
                                    {note.communityName}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingNoteId(note.id);
                                    setEditNoteTitle(note.title);
                                    setEditNoteBody(note.body);
                                  }}
                                  aria-label={`Edit note ${note.title}`}
                                  className="p-1.5 text-slate-500 hover:bg-[var(--bg-subtle)] rounded"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiFetch(`/api/v1/notes/${note.id}`, { method: 'DELETE' });
                                    await refreshAll();
                                  }}
                                  aria-label={`Delete note ${note.title}`}
                                  className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950 rounded"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            <p className="text-sm text-[var(--text-muted)] whitespace-pre-wrap">
                              {note.body}
                            </p>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Knowledge Cards */}
            {(section === 'all' || section === 'knowledge') && (
              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <Lightbulb className="w-4 h-4 text-[#2563EB]" />
                  <h2 className="font-bold text-base">Saved Explanations ({data.knowledgeCards.length})</h2>
                </div>
                {data.knowledgeCards.length === 0 ? (
                  <EmptyState
                    icon={<Lightbulb className="w-5 h-5" />}
                    title="No saved explanations yet"
                    description="Save helpful explanations from any chat message or doubt answer."
                  />
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {data.knowledgeCards.map((card) => (
                      <article key={card.id} className="surface-panel rounded-2xl p-4 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold uppercase mb-1">
                              <span className="px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300">
                                {card.scope}
                              </span>
                              {card.communityName && (
                                <span className="px-2 py-0.5 rounded-full surface-subtle text-[var(--text-muted)]">
                                  {card.communityName}
                                </span>
                              )}
                            </div>
                            <h3 className="font-bold text-base">{card.title}</h3>
                            <div className="text-xs text-[var(--text-muted)]">{card.topic}</div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={async () => {
                                await apiFetch(`/api/v1/knowledge/${card.id}/vote`, { method: 'POST' });
                                await refreshAll();
                              }}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-semibold ${
                                card.hasVoted
                                  ? 'bg-blue-50 dark:bg-blue-950 border-blue-400 text-[#2563EB]'
                                  : 'border-[var(--border-color)] text-[var(--text-muted)]'
                              }`}
                            >
                              <ThumbsUp className="w-3 h-3" /> {card.votesCount}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await apiFetch(`/api/v1/knowledge/${card.id}/bookmark`, { method: 'POST' });
                                await refreshAll();
                              }}
                              aria-label="Toggle knowledge bookmark"
                              className={`p-1 rounded-lg hover:bg-[var(--bg-subtle)] ${
                                card.isBookmarked ? 'text-[#2563EB]' : 'text-slate-400'
                              }`}
                            >
                              <Bookmark className="w-3.5 h-3.5" />
                            </button>
                            {card.author.id === user?.id && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await apiFetch(`/api/v1/knowledge/${card.id}`, { method: 'DELETE' });
                                  await refreshAll();
                                }}
                                aria-label={`Delete ${card.title}`}
                                className="p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950 rounded-lg"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="text-sm text-[var(--text-muted)] whitespace-pre-wrap">
                          {card.explanation}
                        </p>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Bookmarked Chat Messages */}
            {(section === 'all' || section === 'messages') && (
              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-sky-500" />
                  <h2 className="font-bold text-base">Bookmarked Messages ({data.bookmarkedMessages.length})</h2>
                </div>
                {data.bookmarkedMessages.length === 0 ? (
                  <p className="text-sm text-[var(--text-muted)] surface-panel rounded-2xl p-4">
                    No bookmarked chat messages yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {data.bookmarkedMessages.map((bm) => (
                      <div
                        key={bm.id}
                        className="surface-panel rounded-2xl p-3.5 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="text-xs font-semibold text-[var(--text-muted)]">
                            {bm.message.sender.displayName} · {new Date(bm.message.createdAt).toLocaleString()}
                          </div>
                          <p className="text-sm text-[var(--text-main)]">{bm.message.body}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => navigate(`/chats?conversationId=${bm.message.conversationId}`)}
                            className="text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                          >
                            Jump to Chat
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/v1/bookmarks/${bm.message.id}`, { method: 'DELETE' });
                              await refreshAll();
                            }}
                            aria-label="Remove message bookmark"
                            className="p-1 text-rose-500 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </div>

      {viewerResource && (
        <PdfViewerModal resource={viewerResource} onClose={() => setViewerResource(null)} />
      )}
    </div>
  );
}
