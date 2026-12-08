import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, FileText, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import type { CommunityDTO, ResourceCategory, StudyResourceDTO } from '@mca/shared';
import { AttachmentCard } from '../components/AttachmentCard';
import { Avatar, EmptyState, ErrorBanner, Skeleton } from '../components/ui';
import { apiFetch, ApiError, uploadFileAttachment } from '../lib/api';
import { useAppStore } from '../stores/useAppStore';

const CATEGORIES: Array<{ value: '' | ResourceCategory; label: string }> = [
  { value: '', label: 'All Categories' },
  { value: 'NOTES', label: 'Lecture Notes' },
  { value: 'SLIDES', label: 'Slides' },
  { value: 'ASSIGNMENT', label: 'Assignments' },
  { value: 'PAPER', label: 'Papers' },
  { value: 'CODE', label: 'Code & Labs' },
  { value: 'OTHER', label: 'Other' },
];

export function ResourcesPage() {
  const queryClient = useQueryClient();
  const { user } = useAppStore();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'' | ResourceCategory>('');
  const [communityId, setCommunityId] = useState('');
  const [showUpload, setShowUpload] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [resCategory, setResCategory] = useState<ResourceCategory>('NOTES');
  const [courseCode, setCourseCode] = useState('');
  const [resCommunityId, setResCommunityId] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  const resourcesQuery = useQuery({
    queryKey: ['resources', search, category, communityId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (category) params.set('category', category);
      if (communityId) params.set('communityId', communityId);
      return apiFetch<{ resources: StudyResourceDTO[] }>(`/api/v1/resources?${params.toString()}`);
    },
  });

  const communitiesQuery = useQuery({
    queryKey: ['communities'],
    queryFn: () => apiFetch<{ communities: CommunityDTO[] }>('/api/v1/communities'),
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      if (!selectedFile) throw new Error('Please choose a study file to upload');
      const att = await uploadFileAttachment(selectedFile);
      return apiFetch<{ resource: StudyResourceDTO }>('/api/v1/resources', {
        method: 'POST',
        body: JSON.stringify({
          title,
          description: description || undefined,
          category: resCategory,
          courseCode: courseCode || undefined,
          communityId: resCommunityId || null,
          attachmentId: att.id,
        }),
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['resources'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setTitle('');
      setDescription('');
      setCourseCode('');
      setSelectedFile(null);
      setShowUpload(false);
    },
    onError: (err) => {
      setError(err instanceof ApiError || err instanceof Error ? err.message : 'Upload failed');
    },
  });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    await createMutation.mutateAsync();
  }

  async function handleDelete(id: string) {
    await apiFetch(`/api/v1/resources/${id}`, { method: 'DELETE' });
    await queryClient.invalidateQueries({ queryKey: ['resources'] });
  }

  const joinedCommunities = (communitiesQuery.data?.communities ?? []).filter((c) => Boolean(c.myRole));

  return (
    <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
      <div className="max-w-7xl mx-auto space-y-5">
        {error && !showUpload && <ErrorBanner message={error} />}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-bold tracking-tight">Study Materials Vault</h1>
            <p className="text-sm text-[var(--text-muted)]">
              Shared notes, slides, papers, and study templates across your subjects.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowUpload(true)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold shadow-sm"
          >
            <Plus className="w-4 h-4" /> Upload Study Material
          </button>
        </div>

        {/* Filters */}
        <div className="surface-panel rounded-xl p-3 flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by title, course code (e.g. CS-301), or topic..."
              aria-label="Search study resources"
              className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as '' | ResourceCategory)}
            aria-label="Filter by resource category"
            className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
          >
            {CATEGORIES.map((c) => (
              <option key={c.label} value={c.value}>{c.label}</option>
            ))}
          </select>
          <select
            value={communityId}
            onChange={(e) => setCommunityId(e.target.value)}
            aria-label="Filter by community"
            className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
          >
            <option value="">All Accessible Communities</option>
            {joinedCommunities.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>

        {resourcesQuery.isError && (
          <ErrorBanner message="Could not load study resources." onRetry={() => void resourcesQuery.refetch()} />
        )}

        {resourcesQuery.isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-40" />)}
          </div>
        ) : !resourcesQuery.data?.resources.length ? (
          <EmptyState
            icon={<BookOpen className="w-5 h-5" />}
            title="No study materials match your filters"
            description="Upload lecture slides, study guides, or lab notes for your courses."
            action={
              <button type="button" onClick={() => setShowUpload(true)} className="px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold">
                Upload First Resource
              </button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {resourcesQuery.data.resources.map((res) => (
              <article key={res.id} className="surface-panel rounded-xl p-4 flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-300 text-[11px] font-semibold">
                      {res.category}
                    </span>
                    {res.courseCode && (
                      <span className="font-mono text-[11px] text-slate-500">{res.courseCode}</span>
                    )}
                  </div>
                  <h2 className="font-bold text-sm line-clamp-1">{res.title}</h2>
                  {res.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">{res.description}</p>
                  )}
                  <div className="flex items-center gap-2 text-xs text-slate-500 pt-1">
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{res.attachment.originalName}</span>
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--border-color)] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar name={res.uploader.displayName} src={res.uploader.avatarUrl} size="xs" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{res.uploader.displayName}</div>
                        <div className="text-xs text-[var(--text-muted)] truncate">{res.communityName ?? 'Personal'}</div>
                      </div>
                    </div>
                    {res.uploader.id === user?.id && (
                      <button
                        type="button"
                        onClick={() => handleDelete(res.id)}
                        aria-label={`Delete ${res.title}`}
                        className="p-2 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <AttachmentCard attachment={res.attachment} />
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {showUpload && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Upload study material">
          <div className="w-full max-w-md surface-panel rounded-2xl p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-bold text-base">Share Study Material</h2>
              <button type="button" onClick={() => setShowUpload(false)} aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            {error && <div className="mb-3"><ErrorBanner message={error} /></div>}
            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label htmlFor="res-title" className="block text-xs font-semibold mb-1">Resource Title</label>
                <input id="res-title" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Week 5 Dynamic Programming Notes" className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="res-cat" className="block text-xs font-semibold mb-1">Category</label>
                  <select id="res-cat" value={resCategory} onChange={(e) => setResCategory(e.target.value as ResourceCategory)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm">
                    {CATEGORIES.filter((c) => c.value).map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="res-code" className="block text-xs font-semibold mb-1">Course Code</label>
                  <input id="res-code" value={courseCode} onChange={(e) => setCourseCode(e.target.value)} placeholder="CS-301" className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm" />
                </div>
              </div>
              <div>
                <label htmlFor="res-comm" className="block text-xs font-semibold mb-1">Community (optional)</label>
                <select id="res-comm" value={resCommunityId} onChange={(e) => setResCommunityId(e.target.value)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm">
                  <option value="">Campus-wide (All authenticated users)</option>
                  {joinedCommunities.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="res-desc" className="block text-xs font-semibold mb-1">Description</label>
                <textarea id="res-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm" />
              </div>
              <div>
                <label htmlFor="res-file" className="block text-xs font-semibold mb-1">File (PDF, Office, TXT, CSV, ZIP, Image — max 15 MB)</label>
                <input
                  id="res-file"
                  type="file"
                  required
                  accept="image/*,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv,.zip"
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setSelectedFile(e.target.files?.[0] ?? null)}
                  className="w-full text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowUpload(false)} className="px-3.5 py-2 rounded-lg border border-[var(--border-color)] text-xs font-semibold">Cancel</button>
                <button type="submit" disabled={createMutation.isPending} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold disabled:opacity-60">
                  <Upload className="w-3.5 h-3.5" /> {createMutation.isPending ? 'Uploading...' : 'Publish Resource'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
