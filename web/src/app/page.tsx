'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Clock } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDisplayDate, formatMoneyUsd, formatServerTimestamp, usePageTitle } from '@/lib/format';
import { useToast } from '@/lib/toast-context';
import { EmptyState, PageHeader, StatusChip, TableSkeleton } from '@/components/UiPrimitives';

interface TodayData {
  todayDate: string;
  timezone: string;
  shift: { code: string; name: string; start_time: string; end_time: string } | null;
  day: { status: string; first_in_at: string | null; last_out_at: string | null; worked_minutes: number } | null;
  lastEvent: { id: string; event_type: 'IN' | 'OUT'; occurred_at: string } | null;
}

export default function HomePage() {
  usePageTitle('Today');
  const { me } = useAuth();
  const { showError, showSuccess } = useToast();
  const qc = useQueryClient();
  const resultRef = useRef<HTMLDivElement>(null);
  const [lastPunchResult, setLastPunchResult] = useState<{ event_type: string; occurred_at: string; timezone: string } | null>(
    null
  );

  const todayQ = useQuery({
    queryKey: ['attendance-today'],
    queryFn: () => apiFetch<TodayData>('/attendance/today'),
  });

  const balancesQ = useQuery({
    queryKey: ['leave-balances'],
    queryFn: () =>
      apiFetch<{ items: Array<{ id: string; code: string; name: string; balance_days: string; requires_balance: boolean }> }>(
        '/leave/balances'
      ),
  });

  const payslipsQ = useQuery({
    queryKey: ['my-payslips-home'],
    queryFn: () =>
      apiFetch<{ items: Array<{ id: string; payslip_number: string; period_code: string; net_pay: string }> }>(
        '/payslips?limit=3'
      ),
  });

  const leaveReqQ = useQuery({
    queryKey: ['my-leave-requests-home'],
    queryFn: () =>
      apiFetch<{ items: Array<{ id: string; leave_type_name: string; start_date: string; end_date: string; status: string }> }>(
        '/leave/requests?scope=self&limit=5'
      ),
  });

  const nextPunchType: 'IN' | 'OUT' = todayQ.data?.lastEvent?.event_type === 'IN' ? 'OUT' : 'IN';

  const punchMutation = useMutation({
    mutationFn: async (type: 'IN' | 'OUT') => {
      const clientEventId = `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      return apiFetch<{ event: { event_type: string; occurred_at: string }; timezone: string }>('/attendance/punch', {
        method: 'POST',
        body: JSON.stringify({ event_type: type, client_event_id: clientEventId }),
      });
    },
    onSuccess: (res) => {
      setLastPunchResult({
        event_type: res.event.event_type,
        occurred_at: res.event.occurred_at,
        timezone: res.timezone,
      });
      showSuccess(res.event.event_type === 'IN' ? 'Clocked in at server time' : 'Clocked out at server time');
      qc.invalidateQueries({ queryKey: ['attendance-today'] });
      setTimeout(() => resultRef.current?.focus(), 50);
    },
    onError: (err) => showError(err),
  });

  const shiftTiming = todayQ.data?.shift
    ? `${todayQ.data.shift.name} (${todayQ.data.shift.start_time.slice(0, 5)}–${todayQ.data.shift.end_time.slice(0, 5)})`
    : 'Not assigned yet';

  return (
    <div>
      <PageHeader
        title={`Today, ${formatDisplayDate(todayQ.data?.todayDate ?? '2026-12-02')}`}
        description={`${me?.employee.first_name ?? ''} ${me?.employee.last_name ?? ''} • ${me?.employee.job_title ?? ''} • ${me?.employee.location_name ?? ''}`}
        action={
          <button
            type="button"
            disabled={punchMutation.isPending || todayQ.isLoading}
            onClick={() => punchMutation.mutate(nextPunchType)}
            className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            <Clock className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>{punchMutation.isPending ? 'Saving...' : nextPunchType === 'IN' ? 'Check in' : 'Check out'}</span>
          </button>
        }
      />

      {lastPunchResult && (
        <div
          ref={resultRef}
          tabIndex={-1}
          className="mb-6 rounded-xl border border-ok/30 bg-ok/10 p-4 text-sm text-ink"
        >
          Recorded <strong>{lastPunchResult.event_type === 'IN' ? 'Check-in' : 'Check-out'}</strong> at{' '}
          <span className="tabular-nums font-medium">
            {formatServerTimestamp(lastPunchResult.occurred_at, lastPunchResult.timezone)}
          </span>
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-12">
        <section className="rounded-xl border border-line bg-surface p-5 md:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-medium text-ink">Your shift today</h2>
            {todayQ.data?.day?.status && <StatusChip status={todayQ.data.day.status} />}
          </div>
          {todayQ.isLoading ? (
            <div className="mt-4 h-16 rounded bg-bg" />
          ) : (
            <dl className="mt-4 divide-y divide-line text-sm">
              <div className="flex justify-between py-2.5">
                <dt className="text-muted">Work date</dt>
                <dd className="tabular-nums font-medium text-ink">
                  {formatDisplayDate(todayQ.data?.todayDate, todayQ.data?.timezone)}
                </dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-muted">Schedule</dt>
                <dd className="font-medium text-ink">{shiftTiming}</dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-muted">Latest activity</dt>
                <dd className="tabular-nums text-ink">
                  {todayQ.data?.lastEvent
                    ? `${todayQ.data.lastEvent.event_type === 'IN' ? 'Clocked in' : 'Clocked out'} at ${formatServerTimestamp(
                        todayQ.data.lastEvent.occurred_at,
                        todayQ.data?.timezone
                      )}`
                    : 'No clock-ins recorded today'}
                </dd>
              </div>
            </dl>
          )}
          <div className="mt-4 flex flex-wrap gap-3 border-t border-line pt-3 text-xs">
            <Link href="/attendance" className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
              <span>View monthly attendance</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
            </Link>
          </div>
        </section>

        <section className="rounded-xl border border-line bg-surface p-5 md:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-medium text-ink">Time off balances</h2>
            <Link href="/leave" className="text-xs font-medium text-accent hover:underline">
              Request leave
            </Link>
          </div>
          {balancesQ.isLoading ? (
            <div className="mt-4 h-16 rounded bg-bg" />
          ) : (
            <dl className="mt-4 divide-y divide-line text-sm">
              {(balancesQ.data?.items ?? []).map((b) => (
                <div key={b.id} className="flex items-center justify-between py-2.5">
                  <dt className="text-ink">{b.name}</dt>
                  <dd className="tabular-nums font-medium text-ink">
                    {b.requires_balance ? `${b.balance_days} days` : 'As approved'}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section className="rounded-xl border border-line bg-surface p-5 md:col-span-6">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-medium text-ink">Recent payslips</h2>
            <Link href="/payslips" className="text-xs font-medium text-accent hover:underline">
              See all
            </Link>
          </div>
          {payslipsQ.isLoading ? (
            <TableSkeleton rows={3} cols={3} />
          ) : (payslipsQ.data?.items ?? []).length === 0 ? (
            <EmptyState message="No payslips have been issued yet." />
          ) : (
            <ul className="divide-y divide-line text-sm">
              {payslipsQ.data!.items.map((ps) => (
                <li key={ps.id} className="flex h-10 items-center justify-between">
                  <Link href={`/payslips/${ps.id}`} className="font-medium text-accent hover:underline tabular-nums">
                    {ps.period_code} ({ps.payslip_number})
                  </Link>
                  <span className="tabular-nums font-medium text-ink">{formatMoneyUsd(ps.net_pay)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-line bg-surface p-5 md:col-span-6">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-medium text-ink">My time-off requests</h2>
            <Link href="/leave" className="text-xs font-medium text-accent hover:underline">
              Manage
            </Link>
          </div>
          {leaveReqQ.isLoading ? (
            <TableSkeleton rows={3} cols={3} />
          ) : (leaveReqQ.data?.items ?? []).length === 0 ? (
            <EmptyState message="You have no recent time-off requests." />
          ) : (
            <ul className="divide-y divide-line text-sm">
              {leaveReqQ.data!.items.map((lr) => (
                <li key={lr.id} className="flex h-10 items-center justify-between gap-2">
                  <span className="truncate text-ink">
                    {lr.leave_type_name} · {formatDisplayDate(lr.start_date)}
                  </span>
                  <StatusChip status={lr.status} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
