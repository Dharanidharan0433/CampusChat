import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, CheckCheck, ExternalLink, Megaphone } from 'lucide-react';
import type {
  AnnouncementCategory,
  CommunityDTO,
  SubjectAnnouncementDTO,
} from '@mca/shared';
import { AttachmentCard } from '../components/AttachmentCard';
import { EmptyState, ErrorBanner, Skeleton } from '../components/ui';
import { apiFetch, ApiError } from '../lib/api';

const UPDATE_CATEGORIES: Array<{ value: '' | AnnouncementCategory; label: string }> = [
  { value: '', label: 'All Types' },
  { value: 'GENERAL', label: 'General' },
  { value: 'ASSIGNMENT', label: 'Assignment' },
  { value: 'TEST', label: 'Test / Quiz' },
  { value: 'EXAM', label: 'Exam' },
  { value: 'CLASS_REMINDER', label: 'Schedule' },
  { value: 'STUDY_UPDATE', label: 'Important' },
];

export function UpdatesPage() {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [subjectId, setSubjectId] = useState<string>('');
  const [category, setCategory] = useState<'' | AnnouncementCategory>('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<string | null>(null);

  const communitiesQuery = useQuery({
    queryKey: ['communities'],
    queryFn: () => apiFetch<{ communities: CommunityDTO[] }>('/api/v1/communities'),
  });

  const updatesQuery = useQuery({
    queryKey: ['updates', { filter, subjectId, category }],
    queryFn: () => {
      const params = new URLSearchParams();
      if (filter === 'unread') params.set('filter', 'unread');
      if (subjectId) params.set('communityId', subjectId);
      if (category) params.set('category', category);
      return apiFetch<{ announcements: SubjectAnnouncementDTO[]; unreadCount: number }>(
        `/api/v1/announcements?${params.toString()}`,
      );
    },
    placeholderData: (prev) => prev,
  });

  const joinedSubjects = (communitiesQuery.data?.communities ?? []).filter((c) => Boolean(c.myRole));
  const announcements = updatesQuery.data?.announcements ?? [];
  const unreadCount = updatesQuery.data?.unreadCount ?? 0;

  async function toggleRead(ann: SubjectAnnouncementDTO) {
    setActionError(null);
    const nextIsRead = !ann.isRead;
    const patchList = (list: SubjectAnnouncementDTO[]) =>
      list.map((item) =>
        item.id === ann.id
          ? {
              ...item,
              isRead: nextIsRead,
              readCount: Math.max(0, item.readCount + (nextIsRead ? 1 : -1)),
            }
          : item,
      );

    queryClient.setQueriesData<{ announcements: SubjectAnnouncementDTO[]; unreadCount?: number }>(
      { queryKey: ['updates'] },
      (prev) => {
        if (!prev) return prev;
        const nextList = patchList(prev.announcements);
        return {
          announcements: filter === 'unread' ? nextList.filter((i) => !i.isRead) : nextList,
          unreadCount: Math.max(0, (prev.unreadCount ?? 0) + (nextIsRead ? -1 : 1)),
        };
      },
    );
    queryClient.setQueryData<{ announcements: SubjectAnnouncementDTO[] }>(
      ['subject-announcements', ann.communityId],
      (prev) => (prev ? { announcements: patchList(prev.announcements) } : prev),
    );

    try {
      await apiFetch(`/api/v1/announcements/${ann.id}/read`, {
        method: nextIsRead ? 'POST' : 'DELETE',
        ...(nextIsRead ? { body: JSON.stringify({}) } : {}),
      });
      void queryClient.invalidateQueries({ queryKey: ['updates'] });
      void queryClient.invalidateQueries({ queryKey: ['subject-announcements', ann.communityId] });
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not update read status');
      void queryClient.invalidateQueries({ queryKey: ['updates'] });
      void queryClient.invalidateQueries({ queryKey: ['subject-announcements', ann.communityId] });
    }
  }

  return (
    <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[26px] font-bold tracking-tight">Updates</h1>
            <p className="text-sm text-[var(--text-muted)]">
              Announcements, assignments, exams, and schedules across all your joined subjects.
            </p>
          </div>
          {unreadCount > 0 && (
            <span className="px-3 py-1 rounded-full bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300 text-xs font-bold">
              {unreadCount} unread
            </span>
          )}
        </div>

        {/* Filter Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-1">
            {(['all', 'unread'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                  filter === tab
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                }`}
              >
                {tab === 'all' ? 'All Updates' : `Unread (${unreadCount})`}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter updates by subject"
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
            className="min-h-[38px] rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold"
          >
            <option value="">All Joined Subjects</option>
            {joinedSubjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter updates by category"
            value={category}
            onChange={(e) => setCategory(e.target.value as '' | AnnouncementCategory)}
            className="min-h-[38px] rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold"
          >
            {UPDATE_CATEGORIES.map((c) => (
              <option key={c.value || 'all'} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>

        {actionError && <ErrorBanner message={actionError} />}

        {updatesQuery.isError ? (
          <ErrorBanner message="Could not load updates right now." onRetry={() => void updatesQuery.refetch()} />
        ) : updatesQuery.isLoading && !updatesQuery.data ? (
          <div className="space-y-3">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
        ) : announcements.length === 0 ? (
          <EmptyState
            icon={<Megaphone className="w-5 h-5" />}
            title={filter === 'unread' ? 'You are all caught up' : 'No subject updates yet'}
            description={
              filter === 'unread'
                ? 'Every update across your subjects has been marked as read.'
                : 'Announcements, exam dates, and reminders from your joined subjects will appear here.'
            }
            action={
              filter === 'unread' ? (
                <button
                  type="button"
                  onClick={() => setFilter('all')}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
                >
                  Show All Updates
                </button>
              ) : (
                <Link
                  to="/subjects"
                  className="min-h-[42px] inline-flex items-center px-4 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
                >
                  Open Subjects
                </Link>
              )
            }
          />
        ) : (
          <div className="space-y-3">
            {announcements.map((ann) => (
              <article
                key={ann.id}
                className={`surface-panel rounded-2xl p-4 sm:p-5 space-y-3 border ${
                  !ann.isRead ? 'border-[#2563EB]/60' : 'border-[var(--border-color)]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold uppercase">
                      {!ann.isRead && (
                        <span className="w-2 h-2 rounded-full bg-[#2563EB] shrink-0" aria-label="Unread update" />
                      )}
                      {ann.communityName && (
                        <span className="px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300">
                          {ann.communityName}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full bg-[#18181B] text-white dark:bg-zinc-200 dark:text-zinc-900">
                        {(ann.announcementType ?? 'GENERAL').replace('_', ' ')}
                      </span>
                      {ann.deadlineAt && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                          <Calendar className="w-3 h-3" /> Due {new Date(ann.deadlineAt).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                    <h2 className="font-bold text-base sm:text-lg">{ann.title}</h2>
                    <div className="text-xs text-[var(--text-muted)]">
                      {ann.author.displayName} · {new Date(ann.publishedAt).toLocaleString()}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void toggleRead(ann)}
                      className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                        ann.isRead
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 text-emerald-700 dark:text-emerald-300'
                          : 'border-[var(--border-color)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      {ann.isRead ? 'Read' : 'Mark Read'}
                    </button>
                    <Link
                      to={`/subjects/${ann.communityId}?tab=updates`}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[var(--border-color)] text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:bg-[var(--bg-subtle)]"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Subject
                    </Link>
                  </div>
                </div>

                <p className="text-sm whitespace-pre-wrap leading-relaxed">{ann.content}</p>

                {ann.attachment && (
                  <AttachmentCard attachment={ann.attachment} onOpen={() => undefined} />
                )}

                {ann.replies.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-[var(--border-color)]">
                    <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                      Replies ({ann.replies.length})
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
                      void queryClient.invalidateQueries({ queryKey: ['updates'] });
                      void queryClient.invalidateQueries({ queryKey: ['subject-announcements', ann.communityId] });
                    }}
                    className="flex gap-2"
                  >
                    <input
                      value={replyDrafts[ann.id] ?? ''}
                      onChange={(e) => setReplyDrafts((p) => ({ ...p, [ann.id]: e.target.value }))}
                      placeholder="Reply to update..."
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
    </main>
  );
}
