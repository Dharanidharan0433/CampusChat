import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CheckCircle2, ShieldAlert, UserCheck, XCircle } from 'lucide-react';
import type { InstitutionDTO, PublicUserDTO } from '@mca/shared';
import { EmptyState, ErrorBanner, Skeleton } from '../components/ui';
import { apiFetch, ApiError } from '../lib/api';
import { useAppStore } from '../stores/useAppStore';

interface FacultyReqRow {
  id: string;
  employeeId: string | null;
  note: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: string;
  user: PublicUserDTO;
}

interface AuditLogRow {
  id: string;
  action: string;
  targetType: string;
  targetId: string;
  justification: string | null;
  createdAt: string;
  actor: { id: string; username: string; displayName: string };
}

interface ReportRow {
  id: string;
  reason: string;
  details: string | null;
  status: 'OPEN' | 'RESOLVED' | 'DISMISSED';
  targetCommunityId: string | null;
  targetResourceId: string | null;
  targetMessageId: string | null;
  createdAt: string;
  reporter: { id: string; displayName: string; username: string };
  targetUser: { id: string; displayName: string; username: string } | null;
}

export function AdminPage() {
  const { user } = useAppStore();
  const queryClient = useQueryClient();

  const [instName, setInstName] = useState('');
  const [instCode, setInstCode] = useState('');
  const [instDomain, setInstDomain] = useState('');
  const [selectedInstId, setSelectedInstId] = useState('');
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [adminUserId, setAdminUserId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const institutionsQuery = useQuery({
    queryKey: ['institutions'],
    queryFn: () => apiFetch<{ institutions: InstitutionDTO[] }>('/api/v1/governance/institutions'),
  });

  const institutions = institutionsQuery.data?.institutions ?? [];
  const managedInstitutions = institutions.filter(
    (i) => user?.platformRole === 'PLATFORM_ADMIN' || i.myRole === 'INSTITUTION_ADMIN',
  );
  const activeInstId = selectedInstId || managedInstitutions[0]?.id || '';

  const requestsQuery = useQuery({
    queryKey: ['faculty-requests', activeInstId],
    queryFn: () =>
      apiFetch<{ requests: FacultyReqRow[] }>(
        `/api/v1/governance/faculty-requests?institutionId=${encodeURIComponent(activeInstId)}`,
      ),
    enabled: Boolean(activeInstId),
  });

  const auditQuery = useQuery({
    queryKey: ['audit-logs', activeInstId],
    queryFn: () =>
      apiFetch<{ logs: AuditLogRow[] }>(
        `/api/v1/governance/audit-logs?institutionId=${encodeURIComponent(activeInstId)}`,
      ),
    enabled: Boolean(activeInstId),
  });

  const reportsQuery = useQuery({
    queryKey: ['reports'],
    queryFn: () => apiFetch<{ reports: ReportRow[] }>('/api/v1/reports'),
  });

  if (user?.platformRole !== 'PLATFORM_ADMIN' && managedInstitutions.length === 0) {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <EmptyState
          icon={<ShieldAlert className="w-6 h-6" />}
          title="Administrator Access Required"
          description="Institution and platform administration tools are restricted to authorized administrators."
          action={
            <Link to="/profile" className="px-4 py-2 rounded-xl bg-[#18181B] text-white text-xs font-semibold">
              Back to Profile
            </Link>
          }
        />
      </div>
    );
  }

  async function handleCreateInstitution(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    try {
      const res = await apiFetch<{ institution: InstitutionDTO }>('/api/v1/governance/institutions', {
        method: 'POST',
        body: JSON.stringify({ name: instName, code: instCode, domain: instDomain || undefined }),
      });
      setInstName('');
      setInstCode('');
      setInstDomain('');
      setSelectedInstId(res.institution.id);
      setInfo(`Created institution ${res.institution.name}.`);
      await queryClient.invalidateQueries({ queryKey: ['institutions'] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create institution');
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold tracking-tight">Institution Administration</h1>
            <p className="text-xs text-[#71717A] mt-0.5">
              Manage academic structure, verify faculty applicants, and review security audit trails.
            </p>
          </div>
          <Link
            to="/profile"
            className="px-3.5 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold hover:bg-[var(--bg-subtle)]"
          >
            Back to Profile
          </Link>
        </div>

        {error && <ErrorBanner message={error} />}
        {info && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
            {info}
          </div>
        )}

        {user?.platformRole === 'PLATFORM_ADMIN' && (
          <section className="surface-panel rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#2563EB]" />
              <h2 className="font-bold text-sm">Platform Administrator · Provision Institution</h2>
            </div>
            <form onSubmit={handleCreateInstitution} className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
              <input
                required
                value={instName}
                onChange={(e) => setInstName(e.target.value)}
                placeholder="University Name"
                className="sm:col-span-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
              />
              <input
                required
                value={instCode}
                onChange={(e) => setInstCode(e.target.value)}
                placeholder="Code (e.g. MIT01)"
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
              />
              <input
                value={instDomain}
                onChange={(e) => setInstDomain(e.target.value)}
                placeholder="Domain (mit.edu)"
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold"
              >
                Create Institution
              </button>
            </form>
          </section>
        )}

        {managedInstitutions.length > 0 && (
          <section className="surface-panel rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-sm">Managed Institution Workspace</h2>
              <select
                value={activeInstId}
                onChange={(e) => setSelectedInstId(e.target.value)}
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold"
              >
                {managedInstitutions.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.code})
                  </option>
                ))}
              </select>
            </div>

            {/* Add Department */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                setInfo(null);
                try {
                  await apiFetch(`/api/v1/governance/institutions/${activeInstId}/departments`, {
                    method: 'POST',
                    body: JSON.stringify({ name: deptName, code: deptCode }),
                  });
                  setDeptName('');
                  setDeptCode('');
                  setInfo('Department added.');
                } catch (err) {
                  setError(err instanceof ApiError ? err.message : 'Failed to add department');
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2"
            >
              <input
                required
                value={deptName}
                onChange={(e) => setDeptName(e.target.value)}
                placeholder="Department Name (e.g. Computer Science)"
                className="sm:col-span-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
              />
              <input
                required
                value={deptCode}
                onChange={(e) => setDeptCode(e.target.value)}
                placeholder="Dept Code (CSE)"
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
              />
              <button
                type="submit"
                className="px-3.5 py-2 rounded-xl bg-[#18181B] dark:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold"
              >
                Add Department
              </button>
            </form>

            {user?.platformRole === 'PLATFORM_ADMIN' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  setInfo(null);
                  try {
                    await apiFetch(`/api/v1/governance/institutions/${activeInstId}/admins`, {
                      method: 'POST',
                      body: JSON.stringify({ userId: adminUserId.trim() }),
                    });
                    setAdminUserId('');
                    setInfo('Assigned Institution Administrator.');
                    await queryClient.invalidateQueries({ queryKey: ['audit-logs', activeInstId] });
                  } catch (err) {
                    setError(err instanceof ApiError ? err.message : 'Failed to assign administrator');
                  }
                }}
                className="flex gap-2"
              >
                <input
                  required
                  value={adminUserId}
                  onChange={(e) => setAdminUserId(e.target.value)}
                  placeholder="Promote User UUID to Institution Admin..."
                  className="flex-1 rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                >
                  Assign Admin
                </button>
              </form>
            )}
          </section>
        )}

        {/* Pending Faculty Verification Requests */}
        <section className="surface-panel rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-[#2563EB]" />
            <h2 className="font-bold text-sm">Faculty Verification Requests</h2>
          </div>
          {requestsQuery.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : (requestsQuery.data?.requests ?? []).length === 0 ? (
            <p className="text-xs text-[#71717A]">No faculty verification applications in this institution.</p>
          ) : (
            <ul className="space-y-2">
              {requestsQuery.data?.requests.map((reqRow) => (
                <li
                  key={reqRow.id}
                  className="surface-subtle rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-bold">
                      {reqRow.user.displayName} (@{reqRow.user.username})
                    </div>
                    <div className="text-[#71717A]">
                      Status: <strong>{reqRow.status}</strong>
                      {reqRow.employeeId ? ` · ID: ${reqRow.employeeId}` : ''}
                      {reqRow.note ? ` · "${reqRow.note}"` : ''}
                    </div>
                  </div>
                  {reqRow.status === 'PENDING' && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/v1/governance/faculty-requests/${reqRow.id}/review`, {
                            method: 'POST',
                            body: JSON.stringify({ status: 'APPROVED' }),
                          });
                          await queryClient.invalidateQueries({ queryKey: ['faculty-requests'] });
                          await queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/v1/governance/faculty-requests/${reqRow.id}/review`, {
                            method: 'POST',
                            body: JSON.stringify({ status: 'REJECTED' }),
                          });
                          await queryClient.invalidateQueries({ queryKey: ['faculty-requests'] });
                          await queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-400 text-rose-600 font-semibold"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Reject
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Content Safety & Reports Queue */}
        <section className="surface-panel rounded-2xl p-5 space-y-3">
          <h2 className="font-bold text-sm">Content Safety &amp; Reports Queue</h2>
          {reportsQuery.isLoading ? (
            <Skeleton className="h-20 w-full" />
          ) : (reportsQuery.data?.reports ?? []).length === 0 ? (
            <p className="text-xs text-[#71717A]">No community reports pending moderation.</p>
          ) : (
            <ul className="space-y-2">
              {reportsQuery.data?.reports.map((rep) => (
                <li key={rep.id} className="surface-subtle rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold">
                      {rep.reason} · <span className="uppercase">{rep.status}</span>
                    </div>
                    <div className="text-[#71717A]">
                      Reported by @{rep.reporter.username}
                      {rep.targetUser ? ` against @${rep.targetUser.username}` : ''}
                      {rep.details ? ` — "${rep.details}"` : ''}
                    </div>
                  </div>
                  {rep.status === 'OPEN' && rep.targetCommunityId && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          setError(null);
                          try {
                            await apiFetch(`/api/v1/reports/${rep.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ status: 'RESOLVED' }),
                            });
                            await queryClient.invalidateQueries({ queryKey: ['reports'] });
                          } catch (err) {
                            setError(err instanceof ApiError ? err.message : 'Unable to resolve report');
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold"
                      >
                        Resolve
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setError(null);
                          try {
                            await apiFetch(`/api/v1/reports/${rep.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ status: 'DISMISSED' }),
                            });
                            await queryClient.invalidateQueries({ queryKey: ['reports'] });
                          } catch (err) {
                            setError(err instanceof ApiError ? err.message : 'Unable to dismiss report');
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] font-semibold"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Immutable Audit Logs */}
        <section className="surface-panel rounded-2xl p-5 space-y-3">
          <h2 className="font-bold text-sm">Security & Academic Audit Trail</h2>
          {(auditQuery.data?.logs ?? []).length === 0 ? (
            <p className="text-xs text-[#71717A]">No administrative audit events logged yet.</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {auditQuery.data?.logs.map((log) => (
                <li key={log.id} className="surface-subtle rounded-lg px-3 py-2 flex justify-between gap-2">
                  <span>
                    <strong>{log.action}</strong> by @{log.actor.username} ({log.targetType})
                  </span>
                  <span className="text-[#71717A] shrink-0">
                    {new Date(log.createdAt).toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
