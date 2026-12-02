'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { usePageTitle } from '@/lib/format';
import { useToast } from '@/lib/toast-context';
import { PageHeader, StatusChip, TableSkeleton } from '@/components/UiPrimitives';

const ROLE_OPTIONS = [
  { key: 'employee', label: 'Employee' },
  { key: 'manager', label: 'Manager' },
  { key: 'hr_officer', label: 'HR officer' },
  { key: 'payroll_specialist', label: 'Payroll specialist' },
  { key: 'administrator', label: 'Administrator' },
] as const;

export default function AdminPage() {
  usePageTitle('Access & system');
  const { showError, showSuccess } = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'users' | 'audit' | 'access' | 'jobs'>('users');
  const [userSearch, setUserSearch] = useState('');

  const usersQ = useQuery({
    queryKey: ['admin-users'],
    enabled: tab === 'users',
    queryFn: () =>
      apiFetch<{
        items: Array<{ id: string; email: string; employee_code: string; full_name: string; roles: string[] }>;
      }>('/admin/users'),
  });

  const auditQ = useQuery({
    queryKey: ['admin-audit'],
    enabled: tab === 'audit',
    queryFn: () =>
      apiFetch<{
        items: Array<{ id: string; action: string; entity_type: string; entity_id: string; created_at: string; request_id: string }>;
      }>('/audit/logs?limit=50'),
  });

  const accessQ = useQuery({
    queryKey: ['admin-access-audit'],
    enabled: tab === 'access',
    queryFn: () =>
      apiFetch<{
        items: Array<{ id: string; resource_type: string; resource_id: string; action: string; created_at: string }>;
      }>('/audit/access-logs?limit=50'),
  });

  const jobsQ = useQuery({
    queryKey: ['admin-jobs'],
    enabled: tab === 'jobs',
    queryFn: () =>
      apiFetch<{
        items: Array<{ id: string; job_name: string; scheduled_for: string; status: string; started_at: string }>;
      }>('/jobs/runs'),
  });

  const dlQ = useQuery({
    queryKey: ['admin-dlq'],
    enabled: tab === 'jobs',
    queryFn: () =>
      apiFetch<{
        items: Array<{ id: string; event_type: string; last_error: string; attempts: number }>;
      }>('/jobs/outbox/dead-letter'),
  });

  const roleMut = useMutation({
    mutationFn: ({ userId, roles }: { userId: string; roles: string[] }) =>
      apiFetch(`/admin/users/${userId}/roles`, { method: 'PUT', body: JSON.stringify({ roles }) }),
    onSuccess: () => {
      showSuccess('Access roles updated and active sessions signed out');
      qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (e) => showError(e),
  });

  const triggerJobMut = useMutation({
    mutationFn: (jobName: string) =>
      apiFetch(`/jobs/trigger/${jobName}`, { method: 'POST', body: JSON.stringify({ force: true }) }),
    onSuccess: () => {
      showSuccess('Background job ran');
      qc.invalidateQueries({ queryKey: ['admin-jobs'] });
    },
    onError: (e) => showError(e),
  });

  const replayMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/jobs/outbox/${id}/replay`, { method: 'POST' }),
    onSuccess: () => {
      showSuccess('Failed notification replayed');
      qc.invalidateQueries({ queryKey: ['admin-dlq'] });
    },
    onError: (e) => showError(e),
  });

  const filteredUsers = (usersQ.data?.items ?? []).filter((u) => {
    if (!userSearch.trim()) return true;
    const q = userSearch.toLowerCase();
    return u.full_name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || u.employee_code.toLowerCase().includes(q);
  });

  return (
    <div>
      <PageHeader
        title="Access and system"
        description="Assign workspace roles, review the audit trail, and monitor scheduled background jobs"
      />

      <div className="mb-6 flex flex-wrap gap-2">
        {[
          { k: 'users', label: 'User roles' },
          { k: 'audit', label: 'Change history' },
          { k: 'access', label: 'Sensitive access log' },
          { k: 'jobs', label: 'Background jobs' },
        ].map((t) => (
          <button
            key={t.k}
            type="button"
            onClick={() => setTab(t.k as typeof tab)}
            className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
              tab === t.k ? 'border-accent bg-accent text-white' : 'border-line bg-surface text-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'users' && (
        <div>
          <div className="mb-4 flex items-center justify-between gap-3">
            <input
              type="search"
              aria-label="Filter users"
              placeholder="Filter by name, email, or code"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              className="w-64 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink"
            />
            <span className="text-xs text-muted">Changing a user’s roles signs out their active sessions right away.</span>
          </div>
          {usersQ.isLoading ? (
            <TableSkeleton rows={6} cols={4} />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line bg-surface">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line bg-bg text-xs font-medium text-muted">
                  <tr className="h-10">
                    <th className="px-4">Person</th>
                    <th className="px-4">Email</th>
                    <th className="px-4">Assigned roles</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredUsers.map((u) => (
                    <tr key={u.id} className="h-10">
                      <td className="px-4 font-medium text-ink">
                        {u.full_name} <span className="text-xs text-muted tabular-nums">({u.employee_code})</span>
                      </td>
                      <td className="px-4 text-muted">{u.email}</td>
                      <td className="px-4 py-2">
                        <div className="flex flex-wrap gap-3">
                          {ROLE_OPTIONS.map((r) => {
                            const checked = u.roles.includes(r.key);
                            return (
                              <label key={r.key} className="inline-flex items-center gap-1.5 text-xs text-ink">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={r.key === 'employee' || roleMut.isPending}
                                  onChange={() => {
                                    const next = checked ? u.roles.filter((x) => x !== r.key) : [...u.roles, r.key];
                                    roleMut.mutate({ userId: u.id, roles: next });
                                  }}
                                />
                                <span>{r.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'audit' &&
        (auditQ.isLoading ? (
          <TableSkeleton rows={6} cols={4} />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-bg text-xs font-medium text-muted">
                <tr className="h-10">
                  <th className="px-4">Entry</th>
                  <th className="px-4">Action</th>
                  <th className="px-4">Record</th>
                  <th className="px-4">Reference ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(auditQ.data?.items ?? []).map((a) => (
                  <tr key={a.id} className="h-10">
                    <td className="px-4 tabular-nums">{a.id}</td>
                    <td className="px-4 font-medium text-ink">{a.action.replace(/_/g, ' ').toLowerCase()}</td>
                    <td className="px-4 text-muted tabular-nums">
                      {a.entity_type} ({a.entity_id.slice(0, 8)})
                    </td>
                    <td className="px-4 text-xs text-muted tabular-nums">{a.request_id ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      {tab === 'access' &&
        (accessQ.isLoading ? (
          <TableSkeleton rows={6} cols={4} />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-bg text-xs font-medium text-muted">
                <tr className="h-10">
                  <th className="px-4">Entry</th>
                  <th className="px-4">Category</th>
                  <th className="px-4">Action</th>
                  <th className="px-4">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(accessQ.data?.items ?? []).map((a) => (
                  <tr key={a.id} className="h-10">
                    <td className="px-4 tabular-nums">{a.id}</td>
                    <td className="px-4">{a.resource_type}</td>
                    <td className="px-4 font-medium text-ink">{a.action.replace(/_/g, ' ').toLowerCase()}</td>
                    <td className="px-4 text-xs text-muted tabular-nums">{a.created_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      {tab === 'jobs' && (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            {[
              { k: 'outbox_dispatcher', label: 'Send queued emails' },
              { k: 'attendance_close', label: 'Close daily attendance' },
              { k: 'offboarding_processor', label: 'Process offboarding' },
              { k: 'leave_accrual', label: 'Run monthly leave accrual' },
              { k: 'housekeeping', label: 'Clean expired keys' },
            ].map((j) => (
              <button
                key={j.k}
                type="button"
                disabled={triggerJobMut.isPending}
                onClick={() => triggerJobMut.mutate(j.k)}
                className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-bg"
              >
                {j.label}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-bg text-xs font-medium text-muted">
                <tr className="h-10">
                  <th className="px-4">Job</th>
                  <th className="px-4">Scheduled date</th>
                  <th className="px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(jobsQ.data?.items ?? []).map((j) => (
                  <tr key={j.id} className="h-10">
                    <td className="px-4 font-medium text-ink">{j.job_name.replace(/_/g, ' ')}</td>
                    <td className="px-4 tabular-nums">{j.scheduled_for}</td>
                    <td className="px-4">
                      <StatusChip status={j.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {(dlQ.data?.items ?? []).length > 0 && (
            <div className="rounded-xl border border-danger/30 bg-surface p-4">
              <h2 className="mb-2 text-sm font-medium text-danger">Failed notifications waiting for retry</h2>
              {dlQ.data!.items.map((d) => (
                <div key={d.id} className="flex items-center justify-between py-2 text-sm">
                  <span>
                    #{d.id} {d.event_type} — {d.last_error}
                  </span>
                  <button
                    type="button"
                    onClick={() => replayMut.mutate(d.id)}
                    className="rounded-lg border border-line px-3 py-1 text-xs font-medium hover:bg-bg"
                  >
                    Retry now
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
