'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { formatDisplayDate, formatServerTimestamp, usePageTitle } from '@/lib/format';
import { useToast } from '@/lib/toast-context';
import { EmptyState, PageHeader, StatusChip, TableSkeleton } from '@/components/UiPrimitives';

export default function ManagerPage() {
  usePageTitle('Approvals & team');
  const { showError, showSuccess } = useToast();
  const qc = useQueryClient();
  const [notes, setNotes] = useState<Record<string, string>>({});

  const leaveQ = useQuery({
    queryKey: ['manager-leave-queue'],
    queryFn: () =>
      apiFetch<{
        items: Array<{
          id: string;
          employee_code: string;
          employee_name: string;
          leave_type_name: string;
          start_date: string;
          end_date: string;
          working_days: string;
          reason: string;
          status: string;
        }>;
      }>('/leave/requests?scope=team'),
  });

  const corrQ = useQuery({
    queryKey: ['manager-corr-queue'],
    queryFn: () =>
      apiFetch<{
        items: Array<{
          id: string;
          employee_code: string;
          employee_name: string;
          work_date: string;
          requested_type: string;
          reason: string;
          status: string;
        }>;
      }>('/attendance/corrections?scope=team'),
  });

  const teamTodayQ = useQuery({
    queryKey: ['attendance-today-manager'],
    queryFn: () =>
      apiFetch<{
        timezone: string;
        teamToday: Array<{
          employee_id: string;
          employee_code: string;
          full_name: string;
          status: string | null;
          first_in_at: string | null;
          worked_minutes: number | null;
        }>;
      }>('/attendance/today'),
  });

  const decideLeaveMut = useMutation({
    mutationFn: ({ id, decision, comment }: { id: string; decision: 'APPROVE' | 'REJECT'; comment?: string }) =>
      apiFetch(`/leave/requests/${id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, comment: comment || null }),
      }),
    onSuccess: () => {
      showSuccess('Time-off decision saved');
      qc.invalidateQueries({ queryKey: ['manager-leave-queue'] });
    },
    onError: (e) => showError(e),
  });

  const decideCorrMut = useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: 'APPROVE' | 'REJECT'; note?: string }) =>
      apiFetch(`/attendance/corrections/${id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, note: note || null }),
      }),
    onSuccess: () => {
      showSuccess('Time correction decision saved');
      qc.invalidateQueries({ queryKey: ['manager-corr-queue'] });
    },
    onError: (e) => showError(e),
  });

  const pendingLeave = (leaveQ.data?.items ?? []).filter((r) => r.status.startsWith('PENDING_'));
  const pendingCorr = (corrQ.data?.items ?? []).filter((c) => c.status.startsWith('PENDING_'));
  const teamMembers = teamTodayQ.data?.teamToday ?? [];
  const presentCount = teamMembers.filter((m) => ['PRESENT', 'LATE', 'EARLY_OUT'].includes(m.status ?? '')).length;

  return (
    <div>
      <PageHeader
        title="Approvals and team"
        description="Review direct reports’ time-off requests, missed clock-in corrections, and daily attendance"
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="text-xs font-medium text-muted">Pending leave approvals</div>
          <div className="mt-1 text-2xl font-medium tabular-nums text-ink">{pendingLeave.length}</div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="text-xs font-medium text-muted">Pending time corrections</div>
          <div className="mt-1 text-2xl font-medium tabular-nums text-ink">{pendingCorr.length}</div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="text-xs font-medium text-muted">Direct reports present today</div>
          <div className="mt-1 text-2xl font-medium tabular-nums text-ink">
            {presentCount} of {teamMembers.length}
          </div>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="mb-3 text-base font-medium text-ink">Time-off requests ({pendingLeave.length})</h2>
          {leaveQ.isLoading ? (
            <TableSkeleton rows={3} cols={3} />
          ) : pendingLeave.length === 0 ? (
            <EmptyState message="You are all caught up on time-off approvals." />
          ) : (
            <div className="divide-y divide-line text-sm">
              {pendingLeave.map((lr) => (
                <div key={lr.id} className="py-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-ink">
                      {lr.employee_name} <span className="text-xs text-muted tabular-nums">({lr.employee_code})</span>
                    </span>
                    <StatusChip status={lr.status} />
                  </div>
                  <div className="mt-1 text-xs text-muted tabular-nums">
                    {lr.leave_type_name} · {formatDisplayDate(lr.start_date)} to {formatDisplayDate(lr.end_date)} ({lr.working_days}d)
                  </div>
                  <p className="mt-1.5 text-xs text-ink">{lr.reason}</p>
                  <input
                    type="text"
                    placeholder="Optional note for employee"
                    value={notes[lr.id] ?? ''}
                    onChange={(e) => setNotes((p) => ({ ...p, [lr.id]: e.target.value }))}
                    className="mt-2 w-full rounded-lg border border-line bg-bg px-2.5 py-1.5 text-xs text-ink"
                  />
                  <div className="mt-2.5 flex gap-2">
                    <button
                      type="button"
                      disabled={decideLeaveMut.isPending}
                      onClick={() => decideLeaveMut.mutate({ id: lr.id, decision: 'APPROVE', comment: notes[lr.id] })}
                      className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={decideLeaveMut.isPending}
                      onClick={() => decideLeaveMut.mutate({ id: lr.id, decision: 'REJECT', comment: notes[lr.id] })}
                      className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-danger hover:bg-bg disabled:opacity-60"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="mb-3 text-base font-medium text-ink">Attendance corrections ({pendingCorr.length})</h2>
          {corrQ.isLoading ? (
            <TableSkeleton rows={3} cols={3} />
          ) : pendingCorr.length === 0 ? (
            <EmptyState message="No missed clock-in corrections awaiting review." />
          ) : (
            <div className="divide-y divide-line text-sm">
              {pendingCorr.map((c) => (
                <div key={c.id} className="py-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-ink">
                      {c.employee_name} <span className="text-xs text-muted tabular-nums">({c.employee_code})</span>
                    </span>
                    <StatusChip status={c.status} />
                  </div>
                  <div className="mt-1 text-xs text-muted tabular-nums">
                    {formatDisplayDate(c.work_date)} · {c.requested_type === 'BOTH' ? 'In & out' : c.requested_type}
                  </div>
                  <p className="mt-1.5 text-xs text-ink">{c.reason}</p>
                  <input
                    type="text"
                    placeholder="Optional note"
                    value={notes[c.id] ?? ''}
                    onChange={(e) => setNotes((p) => ({ ...p, [c.id]: e.target.value }))}
                    className="mt-2 w-full rounded-lg border border-line bg-bg px-2.5 py-1.5 text-xs text-ink"
                  />
                  <div className="mt-2.5 flex gap-2">
                    <button
                      type="button"
                      disabled={decideCorrMut.isPending}
                      onClick={() => decideCorrMut.mutate({ id: c.id, decision: 'APPROVE', note: notes[c.id] })}
                      className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={decideCorrMut.isPending}
                      onClick={() => decideCorrMut.mutate({ id: c.id, decision: 'REJECT', note: notes[c.id] })}
                      className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-danger hover:bg-bg disabled:opacity-60"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="mt-8">
        <h2 className="mb-3 text-base font-medium text-ink">Team attendance today</h2>
        {teamTodayQ.isLoading ? (
          <TableSkeleton rows={4} cols={4} />
        ) : teamMembers.length === 0 ? (
          <EmptyState message="No direct reports assigned yet." />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 border-b border-line bg-bg text-xs font-medium text-muted">
                <tr className="h-10">
                  <th className="px-4">Team member</th>
                  <th className="px-4">Status</th>
                  <th className="px-4">Clock-in time</th>
                  <th className="px-4">Hours logged</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {teamMembers.map((m) => (
                  <tr key={m.employee_id} className="h-10">
                    <td className="px-4 font-medium text-ink">
                      {m.full_name} <span className="text-xs text-muted tabular-nums">({m.employee_code})</span>
                    </td>
                    <td className="px-4">
                      <StatusChip status={m.status ?? 'NOT_PUNCHED'} />
                    </td>
                    <td className="px-4 tabular-nums">
                      {m.first_in_at ? formatServerTimestamp(m.first_in_at, teamTodayQ.data?.timezone) : '—'}
                    </td>
                    <td className="px-4 tabular-nums">
                      {m.worked_minutes ? `${Math.floor(m.worked_minutes / 60)}h ${m.worked_minutes % 60}m` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
