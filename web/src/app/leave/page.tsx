'use client';

import React, { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { apiFetch } from '@/lib/api';
import { formatDisplayDate, usePageTitle, useUnsavedChangesWarning } from '@/lib/format';
import { useToast } from '@/lib/toast-context';
import { EmptyState, PageHeader, StatusChip, TableSkeleton } from '@/components/UiPrimitives';

const leaveSchema = z.object({
  leave_type_id: z.string().uuid('Select a leave type'),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Select a start date'),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Select an end date'),
  reason: z.string().min(3, 'Enter a short reason'),
});
type LeaveForm = z.infer<typeof leaveSchema>;

export default function LeavePage() {
  usePageTitle('Time off');
  const { showError, showSuccess } = useToast();
  const qc = useQueryClient();

  const typesQ = useQuery({
    queryKey: ['leave-types'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string; name: string }> }>('/leave/types'),
  });

  const balancesQ = useQuery({
    queryKey: ['leave-balances'],
    queryFn: () =>
      apiFetch<{
        items: Array<{
          id: string;
          leave_type_id: string;
          name: string;
          balance_days: string;
          accrued_total: string;
          used_total: string;
          requires_balance: boolean;
        }>;
      }>('/leave/balances'),
  });

  const requestsQ = useQuery({
    queryKey: ['leave-requests-self'],
    queryFn: () =>
      apiFetch<{
        items: Array<{
          id: string;
          leave_type_name: string;
          start_date: string;
          end_date: string;
          working_days: string;
          status: string;
          reason: string;
        }>;
      }>('/leave/requests?scope=self'),
  });

  const {
    register,
    handleSubmit,
    watch,
    reset,
    setValue,
    setFocus,
    formState: { errors, isDirty },
  } = useForm<LeaveForm>({
    resolver: zodResolver(leaveSchema),
    defaultValues: { leave_type_id: '', start_date: '2026-12-21', end_date: '2026-12-22', reason: '' },
  });

  useUnsavedChangesWarning(isDirty);

  useEffect(() => {
    if (typesQ.data?.items[0] && !watch('leave_type_id')) {
      setValue('leave_type_id', typesQ.data.items[0].id);
    }
  }, [typesQ.data, setValue, watch]);

  const leaveTypeId = watch('leave_type_id');
  const startDate = watch('start_date');
  const endDate = watch('end_date');

  const previewQ = useQuery({
    queryKey: ['leave-preview', leaveTypeId, startDate, endDate],
    enabled: Boolean(leaveTypeId && startDate && endDate && endDate >= startDate),
    queryFn: () =>
      apiFetch<{
        workingDays: number;
        calendarDays: number;
        excludedDates: string[];
        requiresBalance: boolean;
        currentBalance: string;
        remainingBalance: string;
        requiresHr: boolean;
      }>(`/leave/preview?leave_type_id=${leaveTypeId}&start_date=${startDate}&end_date=${endDate}`),
  });

  const submitMut = useMutation({
    mutationFn: (v: LeaveForm) =>
      apiFetch('/leave/requests', {
        method: 'POST',
        idempotencyKey: `leave-web-${v.leave_type_id}-${v.start_date}-${v.end_date}-${Date.now()}`,
        body: JSON.stringify(v),
      }),
    onSuccess: () => {
      showSuccess('Time-off request submitted');
      reset({ leave_type_id: leaveTypeId, start_date: startDate, end_date: endDate, reason: '' });
      qc.invalidateQueries({ queryKey: ['leave-requests-self'] });
      qc.invalidateQueries({ queryKey: ['leave-balances'] });
    },
    onError: (err) => showError(err),
  });

  const cancelMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/leave/requests/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => {
      showSuccess('Time-off request cancelled and days returned to balance');
      qc.invalidateQueries({ queryKey: ['leave-requests-self'] });
      qc.invalidateQueries({ queryKey: ['leave-balances'] });
    },
    onError: (err) => showError(err),
  });

  return (
    <div>
      <PageHeader title="Time off" description="View your available days, preview workdays excluding holidays, and request leave" />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        {(balancesQ.data?.items ?? []).map((b) => (
          <div key={b.id} className="rounded-xl border border-line bg-surface p-5">
            <div className="text-xs font-medium text-muted">{b.name}</div>
            <div className="mt-1 text-2xl font-medium tabular-nums text-ink">
              {b.requires_balance ? `${b.balance_days} days` : 'Unpaid'}
            </div>
            {b.requires_balance && (
              <div className="mt-1 text-xs text-muted tabular-nums">
                {b.accrued_total} accrued · {b.used_total} used
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="text-base font-medium text-ink">Request leave</h2>
          <form
            onSubmit={handleSubmit(
              (v) => submitMut.mutate(v),
              () => {
                if (errors.leave_type_id) setFocus('leave_type_id');
                else if (errors.reason) setFocus('reason');
              }
            )}
            className="mt-4 space-y-4"
            noValidate
          >
            <div>
              <label htmlFor="lv-type" className="block text-sm font-medium text-ink">
                Leave type
              </label>
              <select
                id="lv-type"
                {...register('leave_type_id')}
                className="mt-1 block w-full rounded-lg border border-line bg-surface px-3 py-2 text-base text-ink"
              >
                {(typesQ.data?.items ?? []).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="lv-start" className="block text-sm font-medium text-ink">
                  Start date
                </label>
                <input
                  id="lv-start"
                  type="date"
                  {...register('start_date')}
                  className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-base text-ink"
                />
              </div>
              <div>
                <label htmlFor="lv-end" className="block text-sm font-medium text-ink">
                  End date
                </label>
                <input
                  id="lv-end"
                  type="date"
                  {...register('end_date')}
                  className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-base text-ink"
                />
              </div>
            </div>

            {previewQ.data && (
              <div className="rounded-lg border border-line bg-bg p-3 text-xs text-ink">
                <div className="flex justify-between">
                  <span className="text-muted">Counted workdays</span>
                  <span className="font-medium tabular-nums">{previewQ.data.workingDays} days</span>
                </div>
                {previewQ.data.requiresBalance && (
                  <div className="mt-1 flex justify-between">
                    <span className="text-muted">Balance after request</span>
                    <span className="font-medium tabular-nums">{previewQ.data.remainingBalance} days</span>
                  </div>
                )}
                {previewQ.data.excludedDates.length > 0 && (
                  <div className="mt-1.5 text-muted">
                    Skips weekends/holidays: {previewQ.data.excludedDates.map((d) => formatDisplayDate(d)).join(', ')}
                  </div>
                )}
                {previewQ.data.requiresHr && (
                  <div className="mt-1.5 font-medium text-warn">Long leave also requires HR review after your manager approves.</div>
                )}
              </div>
            )}

            <div>
              <label htmlFor="lv-reason" className="block text-sm font-medium text-ink">
                Reason
              </label>
              <textarea
                id="lv-reason"
                rows={3}
                aria-describedby={errors.reason ? 'lv-reason-err' : undefined}
                {...register('reason')}
                className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-base text-ink"
              />
              {errors.reason && <p id="lv-reason-err" className="mt-1 text-xs text-danger">{errors.reason.message}</p>}
            </div>

            <button
              type="submit"
              disabled={submitMut.isPending}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {submitMut.isPending ? 'Saving...' : 'Request leave'}
            </button>
          </form>
        </section>

        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="mb-3 text-base font-medium text-ink">Request history</h2>
          {requestsQ.isLoading ? (
            <TableSkeleton rows={4} cols={4} />
          ) : (requestsQ.data?.items ?? []).length === 0 ? (
            <EmptyState message="You have not submitted any time-off requests." />
          ) : (
            <div className="divide-y divide-line text-sm">
              {requestsQ.data!.items.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-3 py-3">
                  <div>
                    <div className="font-medium text-ink">
                      {r.leave_type_name} · <span className="tabular-nums">{r.working_days}d</span>
                    </div>
                    <div className="text-xs text-muted tabular-nums">
                      {formatDisplayDate(r.start_date)} to {formatDisplayDate(r.end_date)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusChip status={r.status} />
                    {['PENDING_MANAGER', 'PENDING_HR', 'APPROVED'].includes(r.status) && (
                      <button
                        type="button"
                        disabled={cancelMut.isPending}
                        onClick={() => cancelMut.mutate(r.id)}
                        className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink hover:bg-bg"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
