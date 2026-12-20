import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Calendar, Clock, MapPin, Plus, Trash2, X } from 'lucide-react';
import type { AcademicEventDTO, AcademicEventType, CommunityDTO } from '@mca/shared';
import { EmptyState, ErrorBanner, Skeleton } from '../components/ui';
import { apiFetch, ApiError } from '../lib/api';
import { useAppStore } from '../stores/useAppStore';

const EVENT_TYPES: AcademicEventType[] = ['DEADLINE', 'EXAM', 'LECTURE', 'MILESTONE', 'CLUB_EVENT'];

export function CalendarPage() {
  const queryClient = useQueryClient();
  const { user } = useAppStore();
  const [filterType, setFilterType] = useState<'' | AcademicEventType>('');
  const [showCreate, setShowCreate] = useState(false);

  const [title, setTitle] = useState('');
  const [eventType, setEventType] = useState<AcademicEventType>('DEADLINE');
  const [startsAt, setStartsAt] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [communityId, setCommunityId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [reminderSaved, setReminderSaved] = useState<Record<string, boolean>>({});
  const [renderNow] = useState(() => Date.now());

  const eventsQuery = useQuery({
    queryKey: ['events', filterType],
    queryFn: () =>
      apiFetch<{ events: AcademicEventDTO[] }>(
        `/api/v1/events${filterType ? `?type=${filterType}` : ''}`,
      ),
  });

  const communitiesQuery = useQuery({
    queryKey: ['communities'],
    queryFn: () => apiFetch<{ communities: CommunityDTO[] }>('/api/v1/communities'),
  });

  const manageableCommunities = (communitiesQuery.data?.communities ?? []).filter(
    (c) => c.myRole && ['OWNER', 'ADMIN', 'MODERATOR'].includes(c.myRole),
  );

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ event: AcademicEventDTO }>('/api/v1/events', {
        method: 'POST',
        body: JSON.stringify({
          title,
          eventType,
          startsAt: new Date(startsAt).toISOString(),
          location: location || undefined,
          description: description || undefined,
          communityId: communityId || null,
        }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['events'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setTitle('');
      setLocation('');
      setDescription('');
      setShowCreate(false);
    },
    onError: (err) => {
      setError(err instanceof ApiError ? err.message : 'Failed to create event');
    },
  });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    await createMutation.mutateAsync();
  }

  async function handleDelete(id: string) {
    await apiFetch(`/api/v1/events/${id}`, { method: 'DELETE' });
    await queryClient.invalidateQueries({ queryKey: ['events'] });
    await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  }

  return (
    <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Academic Calendar &amp; Deadlines</h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Course assignments, exam dates, project milestones, and campus club events.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold"
          >
            <Plus className="w-4 h-4" /> Add Deadline / Event
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setFilterType('')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
              filterType === ''
                ? 'bg-[#2563EB] text-white border-[#2563EB]'
                : 'border-[var(--border-color)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            All Events
          </button>
          {EVENT_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setFilterType(t)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                filterType === t
                  ? 'bg-[#2563EB] text-white border-[#2563EB]'
                  : 'border-[var(--border-color)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              {t.replace('_', ' ')}
            </button>
          ))}
        </div>

        {eventsQuery.isError && (
          <ErrorBanner message="Failed to load academic calendar." onRetry={() => void eventsQuery.refetch()} />
        )}

        {eventsQuery.isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
          </div>
        ) : !eventsQuery.data?.events.length ? (
          <EmptyState
            icon={<Calendar className="w-5 h-5" />}
            title="No scheduled deadlines or events"
            description="Add a personal study milestone or publish a course deadline for your community."
            action={
              <button type="button" onClick={() => setShowCreate(true)} className="px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold">
                Create Event
              </button>
            }
          />
        ) : (
          <div className="space-y-3">
            {eventsQuery.data.events.map((ev) => {
              const dt = new Date(ev.startsAt);
              const isPast = dt.getTime() < renderNow;
              return (
                <div key={ev.id} className="surface-panel rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-4">
                    <div className="w-14 shrink-0 rounded-xl surface-subtle py-2 text-center">
                      <div className="text-[10px] font-bold uppercase text-[#2563EB] dark:text-blue-400">
                        {dt.toLocaleDateString(undefined, { month: 'short' })}
                      </div>
                      <div className="text-lg font-extrabold leading-tight">{dt.getDate()}</div>
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-300 text-[10px] font-bold">
                          {ev.eventType.replace('_', ' ')}
                        </span>
                        {ev.communityName && (
                          <span className="text-xs font-medium text-slate-500">{ev.communityName}</span>
                        )}
                        {isPast && <span className="text-[10px] text-slate-400">(Past)</span>}
                      </div>
                      <h2 className="font-bold text-sm">{ev.title}</h2>
                      {ev.description && (
                        <p className="text-xs text-slate-600 dark:text-slate-400">{ev.description}</p>
                      )}
                      <div className="flex items-center gap-4 text-[11px] text-slate-500 pt-0.5">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" /> {dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                        {ev.location && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3 h-3" /> {ev.location}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 self-end sm:self-center">
                    {!isPast && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/v1/events/${ev.id}/reminders`, {
                            method: 'POST',
                            body: JSON.stringify({ minutesBefore: 30 }),
                          });
                          setReminderSaved((p) => ({ ...p, [ev.id]: true }));
                        }}
                        className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                          reminderSaved[ev.id]
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 text-emerald-700 dark:text-emerald-300'
                            : 'border-[var(--border-color)] hover:bg-[var(--bg-subtle)]'
                        }`}
                      >
                        <Bell className="w-3.5 h-3.5" />
                        {reminderSaved[ev.id] ? 'Reminder Set' : 'Remind Me (30m)'}
                      </button>
                    )}
                    {ev.createdBy.id === user?.id && (
                      <button
                        type="button"
                        onClick={() => handleDelete(ev.id)}
                        aria-label={`Delete ${ev.title}`}
                        className="p-2 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Schedule academic event">
          <div className="w-full max-w-md surface-panel rounded-2xl p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-bold text-base">Schedule Academic Event</h2>
              <button type="button" onClick={() => setShowCreate(false)} aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            {error && <div className="mb-3"><ErrorBanner message={error} /></div>}
            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label htmlFor="ev-title" className="block text-xs font-semibold mb-1">Title</label>
                <input id="ev-title" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="CS-301 Midterm Exam" className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ev-type" className="block text-xs font-semibold mb-1">Type</label>
                  <select id="ev-type" value={eventType} onChange={(e) => setEventType(e.target.value as AcademicEventType)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm">
                    {EVENT_TYPES.map((t) => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="ev-date" className="block text-xs font-semibold mb-1">Date &amp; Time</label>
                  <input id="ev-date" type="datetime-local" required value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm" />
                </div>
              </div>
              <div>
                <label htmlFor="ev-comm" className="block text-xs font-semibold mb-1">Scope</label>
                <select id="ev-comm" value={communityId} onChange={(e) => setCommunityId(e.target.value)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm">
                  <option value="">Personal Deadline</option>
                  {manageableCommunities.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} (Notify Members)</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="ev-loc" className="block text-xs font-semibold mb-1">Location / Link (optional)</label>
                <input id="ev-loc" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Hall B / Submission Portal" className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm" />
              </div>
              <div>
                <label htmlFor="ev-desc" className="block text-xs font-semibold mb-1">Notes</label>
                <textarea id="ev-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCreate(false)} className="px-3.5 py-2 rounded-lg border border-[var(--border-color)] text-xs font-semibold">Cancel</button>
                <button type="submit" disabled={createMutation.isPending} className="px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold">
                  {createMutation.isPending ? 'Saving...' : 'Save Event'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
