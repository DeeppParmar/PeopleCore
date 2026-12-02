'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { apiFetch } from '@/lib/api';
import { formatDisplayDate, formatServerTimestamp, usePageTitle, useUnsavedChangesWarning } from '@/lib/format';
import { useToast } from '@/lib/toast-context';
import { EmptyState, PageHeader, StatusChip, TableSkeleton } from '@/components/UiPrimitives';

const corrSchema = z.object({
  work_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter YYYY-MM-DD'),
  requested_type: z.enum(['IN', 'OUT', 'BOTH']),
  in_time: z.string().optional(),
  out_time: z.string().optional(),
  reason: z.string().min(5, 'Enter at least 5 characters explaining the missed punch'),
});
type CorrForm = z.infer<typeof corrSchema>;

export default function AttendancePage() {
  usePageTitle('Attendance');
  const { showError, showSuccess } = useToast();
  const qc = useQueryClient();
  const [month, setMonth] = useState('2026-11');
  const [pageSize, setPageSize] = useState<number>(() =>
    typeof window !== 'undefined' ? Number(localStorage.getItem('peoplecore:pageSize') || 25) : 25
  );

  const daysQ = useQuery({
    queryKey: ['attendance-days', month, pageSize],
    queryFn: () =>
      apiFetch<{
        items: Array<{
          id: string;
          work_date: string;
          timezone: string;
          shift_name: string | null;
          first_in_at: string | null;
          last_out_at: string | null;
          worked_minutes: number;
          overtime_minutes: number;
          status: string;
          locked_at: string | null;
        }>;
      }>(`/attendance/days?month=${month}&limit=${pageSize}`),
  });

  const corrQ = useQuery({
    queryKey: ['attendance-corrections-self'],
    queryFn: () =>
      apiFetch<{
        items: Array<{ id: string; work_date: string; requested_type: string; reason: string; status: string }>;
      }>('/attendance/corrections?scope=self'),
  });

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    setFocus,
    formState: { errors, isDirty },
  } = useForm<CorrForm>({
    resolver: zodResolver(corrSchema),
    defaultValues: { work_date: '2026-12-01', requested_type: 'OUT', in_time: '09:00', out_time: '18:00', reason: '' },
  });

  useUnsavedChangesWarning(isDirty);
  const reqType = watch('requested_type');

  const corrMut = useMutation({
    mutationFn: (v: CorrForm) =>
      apiFetch('/attendance/corrections', {
        method: 'POST',
        body: JSON.stringify({
          work_date: v.work_date,
          requested_type: v.requested_type,
          requested_in_at:
            v.requested_type === 'IN' || v.requested_type === 'BOTH' ? `${v.work_date}T${v.in_time || '09:00'}:00Z` : null,
          requested_out_at:
            v.requested_type === 'OUT' || v.requested_type === 'BOTH' ? `${v.work_date}T${v.out_time || '18:00'}:00Z` : null,
          reason: v.reason,
        }),
      }),
    onSuccess: () => {
      showSuccess('Correction request sent to your manager');
      reset();
      qc.invalidateQueries({ queryKey: ['attendance-corrections-self'] });
    },
    onError: (err) => showError(err),
  });

  const days = daysQ.data?.items ?? [];
  const totalWorkedMins = days.reduce((s, d) => s + d.worked_minutes, 0);
  const totalOtMins = days.reduce((s, d) => s + d.overtime_minutes, 0);
  const presentDays = days.filter((d) => ['PRESENT', 'LATE', 'EARLY_OUT'].includes(d.status)).length;

  return (
    <div>
      <PageHeader
        title="Attendance"
        description="Review your daily hours in your local office timezone and request corrections for open pay periods"
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="text-xs font-medium text-muted">Days attended</div>
          <div className="mt-1 text-2xl font-medium tabular-nums text-ink">{presentDays}</div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="text-xs font-medium text-muted">Total hours worked</div>
          <div className="mt-1 text-2xl font-medium tabular-nums text-ink">
            {Math.floor(totalWorkedMins / 60)}h {totalWorkedMins % 60}m
          </div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="text-xs font-medium text-muted">Overtime logged</div>
          <div className="mt-1 text-2xl font-medium tabular-nums text-ink">
            {Math.floor(totalOtMins / 60)}h {totalOtMins % 60}m
          </div>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label htmlFor="att-month" className="text-sm font-medium text-ink">
          Month
        </label>
        <input
          id="att-month"
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink tabular-nums"
        />
        <label htmlFor="att-pagesize" className="ml-auto text-sm text-muted">
          Rows per page
        </label>
        <select
          id="att-pagesize"
          value={pageSize}
          onChange={(e) => {
            const val = Number(e.target.value);
            setPageSize(val);
            localStorage.setItem('peoplecore:pageSize', String(val));
          }}
          className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-ink"
        >
          <option value={15}>15</option>
          <option value={25}>25</option>
          <option value={50}>50</option>
        </select>
      </div>

      {daysQ.isLoading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : days.length === 0 ? (
        <EmptyState message="No attendance records found for the selected month." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 border-b border-line bg-bg text-xs font-medium text-muted">
              <tr className="h-10">
                <th className="px-4">Date</th>
                <th className="px-4">Shift</th>
                <th className="px-4">Check in</th>
                <th className="px-4">Check out</th>
                <th className="px-4">Hours</th>
                <th className="px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {days.map((d) => (
                <tr key={d.id} className="h-10 hover:bg-bg/50">
                  <td className="px-4 tabular-nums">{formatDisplayDate(d.work_date, d.timezone)}</td>
                  <td className="px-4 text-muted">{d.shift_name ?? '—'}</td>
                  <td className="px-4 tabular-nums">
                    {d.first_in_at ? formatServerTimestamp(d.first_in_at, d.timezone) : '—'}
                  </td>
                  <td className="px-4 tabular-nums">
                    {d.last_out_at ? formatServerTimestamp(d.last_out_at, d.timezone) : '—'}
                  </td>
                  <td className="px-4 tabular-nums">
                    {Math.floor(d.worked_minutes / 60)}h {d.worked_minutes % 60}m
                    {d.overtime_minutes > 0 ? ` (+${d.overtime_minutes}m OT)` : ''}
                  </td>
                  <td className="px-4">
                    <StatusChip status={d.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-8 grid gap-6 md:grid-cols-2">
        <section className="rounded-xl border border-line bg-surface p-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-medium text-ink">Request a time correction</h2>
              <p className="mt-1 text-xs text-muted">
                Missed a clock-in or clock-out? Your original record stays intact and the correction goes to your manager.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setValue('in_time', '09:00', { shouldDirty: true });
                setValue('out_time', '18:00', { shouldDirty: true });
              }}
              className="shrink-0 rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink hover:bg-bg"
            >
              Fill 09:00–18:00
            </button>
          </div>
          <form
            onSubmit={handleSubmit(
              (v) => corrMut.mutate(v),
              () => {
                if (errors.work_date) setFocus('work_date');
                else if (errors.reason) setFocus('reason');
              }
            )}
            className="mt-4 space-y-4"
            noValidate
          >
            <div>
              <label htmlFor="corr-date" className="block text-sm font-medium text-ink">
                Work date
              </label>
              <input
                id="corr-date"
                type="date"
                aria-describedby={errors.work_date ? 'corr-date-err' : undefined}
                {...register('work_date')}
                className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-base text-ink"
              />
              {errors.work_date && <p id="corr-date-err" className="mt-1 text-xs text-danger">{errors.work_date.message}</p>}
            </div>

            <div>
              <label htmlFor="corr-type" className="block text-sm font-medium text-ink">
                What needs correcting
              </label>
              <select
                id="corr-type"
                {...register('requested_type')}
                className="mt-1 block w-full rounded-lg border border-line bg-surface px-3 py-2 text-base text-ink"
              >
                <option value="IN">Check-in time</option>
                <option value="OUT">Check-out time</option>
                <option value="BOTH">Both check-in and check-out</option>
              </select>
            </div>

            {(reqType === 'IN' || reqType === 'BOTH') && (
              <div>
                <label htmlFor="corr-in" className="block text-sm font-medium text-ink">
                  Check-in time (UTC)
                </label>
                <input
                  id="corr-in"
                  type="time"
                  {...register('in_time')}
                  className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-base text-ink"
                />
              </div>
            )}

            {(reqType === 'OUT' || reqType === 'BOTH') && (
              <div>
                <label htmlFor="corr-out" className="block text-sm font-medium text-ink">
                  Check-out time (UTC)
                </label>
                <input
                  id="corr-out"
                  type="time"
                  {...register('out_time')}
                  className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-base text-ink"
                />
              </div>
            )}

            <div>
              <label htmlFor="corr-reason" className="block text-sm font-medium text-ink">
                Reason
              </label>
              <textarea
                id="corr-reason"
                rows={3}
                aria-describedby={errors.reason ? 'corr-reason-err' : undefined}
                {...register('reason')}
                className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-base text-ink"
              />
              {errors.reason && <p id="corr-reason-err" className="mt-1 text-xs text-danger">{errors.reason.message}</p>}
            </div>

            <button
              type="submit"
              disabled={corrMut.isPending}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {corrMut.isPending ? 'Saving...' : 'Submit correction'}
            </button>
          </form>
        </section>

        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="mb-3 text-base font-medium text-ink">My correction requests</h2>
          {corrQ.isLoading ? (
            <TableSkeleton rows={3} cols={3} />
          ) : (corrQ.data?.items ?? []).length === 0 ? (
            <EmptyState message="No correction requests submitted yet." />
          ) : (
            <ul className="divide-y divide-line text-sm">
              {corrQ.data!.items.map((c) => (
                <li key={c.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <div className="font-medium tabular-nums text-ink">
                      {formatDisplayDate(c.work_date)} ({c.requested_type === 'BOTH' ? 'In & out' : c.requested_type})
                    </div>
                    <div className="text-xs text-muted">{c.reason}</div>
                  </div>
                  <StatusChip status={c.status} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
