'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDisplayDate, usePageTitle } from '@/lib/format';
import { useToast } from '@/lib/toast-context';
import { EmptyState, MaskedValue, PageHeader, StatusChip, TableSkeleton } from '@/components/UiPrimitives';

interface ReviewItem {
  id: string;
  cycle_name: string;
  employee_name: string;
  reviewer_name: string | null;
  status: string;
  self_summary: string | null;
  self_rating: number | null;
  manager_summary: unknown;
  manager_rating: unknown;
}

export default function PerformancePage() {
  usePageTitle('Reviews');
  const { hasPermission } = useAuth();
  const { showError, showSuccess } = useToast();
  const qc = useQueryClient();

  const [scope, setScope] = useState<'self' | 'team' | 'all'>('self');
  const [selfSummary, setSelfSummary] = useState('');
  const [selfRating, setSelfRating] = useState(4);
  const [mgrSummary, setMgrSummary] = useState('');
  const [mgrRating, setMgrRating] = useState(4);
  const [cycleName, setCycleName] = useState('');

  const cyclesQ = useQuery({
    queryKey: ['perf-cycles'],
    queryFn: () =>
      apiFetch<{ items: Array<{ id: string; name: string; period_start: string; period_end: string; status: string }> }>(
        '/performance/cycles'
      ),
  });

  const reviewsQ = useQuery({
    queryKey: ['perf-reviews', scope],
    queryFn: () => apiFetch<{ items: ReviewItem[] }>(`/performance/reviews?scope=${scope}`),
  });

  const selfMut = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/performance/reviews/${id}/self`, {
        method: 'POST',
        body: JSON.stringify({ self_summary: selfSummary, self_rating: selfRating }),
      }),
    onSuccess: () => {
      showSuccess('Self review sent');
      setSelfSummary('');
      qc.invalidateQueries({ queryKey: ['perf-reviews'] });
    },
    onError: (e) => showError(e),
  });

  const mgrMut = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/performance/reviews/${id}/manager`, {
        method: 'POST',
        body: JSON.stringify({ manager_summary: mgrSummary, manager_rating: mgrRating }),
      }),
    onSuccess: () => {
      showSuccess('Manager review saved');
      setMgrSummary('');
      qc.invalidateQueries({ queryKey: ['perf-reviews'] });
    },
    onError: (e) => showError(e),
  });

  const finalizeMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/performance/reviews/${id}/finalize`, { method: 'POST' }),
    onSuccess: () => {
      showSuccess('Review finalized and shared with employee');
      qc.invalidateQueries({ queryKey: ['perf-reviews'] });
    },
    onError: (e) => showError(e),
  });

  const createCycleMut = useMutation({
    mutationFn: () =>
      apiFetch('/performance/cycles', {
        method: 'POST',
        body: JSON.stringify({ name: cycleName, period_start: '2027-01-01', period_end: '2027-06-30' }),
      }),
    onSuccess: () => {
      showSuccess('Review cycle created');
      setCycleName('');
      qc.invalidateQueries({ queryKey: ['perf-cycles'] });
    },
    onError: (e) => showError(e),
  });

  const transCycleMut = useMutation({
    mutationFn: ({ id, target_status }: { id: string; target_status: string }) =>
      apiFetch(`/performance/cycles/${id}/transition`, {
        method: 'POST',
        body: JSON.stringify({ target_status }),
      }),
    onSuccess: () => {
      showSuccess('Review cycle updated');
      qc.invalidateQueries({ queryKey: ['perf-cycles'] });
    },
    onError: (e) => showError(e),
  });

  return (
    <div>
      <PageHeader
        title="Performance reviews"
        description="Complete self-reflections, write direct-report evaluations, and manage review cycles"
      />

      <div className="mb-6 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setScope('self')}
          className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
            scope === 'self' ? 'border-accent bg-accent text-white' : 'border-line bg-surface text-ink'
          }`}
        >
          My reviews
        </button>
        {hasPermission('review:direct_report:read') && (
          <button
            type="button"
            onClick={() => setScope('team')}
            className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
              scope === 'team' ? 'border-accent bg-accent text-white' : 'border-line bg-surface text-ink'
            }`}
          >
            Direct reports
          </button>
        )}
        {hasPermission('review:all:read') && (
          <button
            type="button"
            onClick={() => setScope('all')}
            className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
              scope === 'all' ? 'border-accent bg-accent text-white' : 'border-line bg-surface text-ink'
            }`}
          >
            All employees
          </button>
        )}
      </div>

      {reviewsQ.isLoading ? (
        <TableSkeleton rows={4} cols={5} />
      ) : (reviewsQ.data?.items ?? []).length === 0 ? (
        <EmptyState message="No performance reviews found for this view." />
      ) : (
        <div className="space-y-4">
          {reviewsQ.data!.items.map((rev) => (
            <div key={rev.id} className="rounded-xl border border-line bg-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-medium text-ink">
                    {rev.employee_name} — {rev.cycle_name}
                  </h2>
                  <p className="text-xs text-muted">Reviewer: {rev.reviewer_name ?? 'Unassigned'}</p>
                </div>
                <StatusChip status={rev.status} />
              </div>

              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <div className="rounded-lg bg-bg p-3.5 text-sm">
                  <div className="text-xs font-medium text-muted">Self reflection</div>
                  <p className="mt-1 text-ink">{rev.self_summary ?? 'Not submitted yet'}</p>
                  {rev.self_rating && <p className="mt-1 text-xs text-muted tabular-nums">Rating: {rev.self_rating} of 5</p>}
                </div>
                <div className="rounded-lg bg-bg p-3.5 text-sm">
                  <div className="text-xs font-medium text-muted">Manager feedback</div>
                  <div className="mt-1 text-ink">
                    <MaskedValue value={rev.manager_summary} />
                  </div>
                  <div className="mt-1 text-xs text-muted tabular-nums">
                    Rating: <MaskedValue value={rev.manager_rating} />
                  </div>
                </div>
              </div>

              {scope === 'self' && rev.status === 'NOT_STARTED' && (
                <div className="mt-4 space-y-3 border-t border-line pt-4">
                  <label className="block text-sm font-medium text-ink">
                    Your summary
                    <textarea
                      rows={2}
                      value={selfSummary}
                      onChange={(e) => setSelfSummary(e.target.value)}
                      className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-base text-ink"
                    />
                  </label>
                  <div className="flex items-center gap-3">
                    <label className="text-sm font-medium text-ink">
                      Rating
                      <select
                        value={selfRating}
                        onChange={(e) => setSelfRating(Number(e.target.value))}
                        className="ml-2 rounded-lg border border-line bg-surface px-2 py-1 text-sm"
                      >
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      disabled={selfMut.isPending}
                      onClick={() => selfMut.mutate(rev.id)}
                      className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                    >
                      {selfMut.isPending ? 'Saving...' : 'Submit self review'}
                    </button>
                  </div>
                </div>
              )}

              {scope !== 'self' && rev.status === 'SELF_SUBMITTED' && hasPermission('review:direct_report:submit') && (
                <div className="mt-4 space-y-3 border-t border-line pt-4">
                  <label className="block text-sm font-medium text-ink">
                    Manager feedback
                    <textarea
                      rows={2}
                      value={mgrSummary}
                      onChange={(e) => setMgrSummary(e.target.value)}
                      className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-base text-ink"
                    />
                  </label>
                  <div className="flex items-center gap-3">
                    <label className="text-sm font-medium text-ink">
                      Rating
                      <select
                        value={mgrRating}
                        onChange={(e) => setMgrRating(Number(e.target.value))}
                        className="ml-2 rounded-lg border border-line bg-surface px-2 py-1 text-sm"
                      >
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      disabled={mgrMut.isPending}
                      onClick={() => mgrMut.mutate(rev.id)}
                      className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                    >
                      {mgrMut.isPending ? 'Saving...' : 'Submit manager review'}
                    </button>
                  </div>
                </div>
              )}

              {rev.status === 'MANAGER_SUBMITTED' &&
                (hasPermission('review:direct_report:submit') || hasPermission('review:cycle:manage')) && (
                  <div className="mt-4 border-t border-line pt-3">
                    <button
                      type="button"
                      disabled={finalizeMut.isPending}
                      onClick={() => finalizeMut.mutate(rev.id)}
                      className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                    >
                      {finalizeMut.isPending ? 'Saving...' : 'Share & finalize review'}
                    </button>
                  </div>
                )}
            </div>
          ))}
        </div>
      )}

      {hasPermission('review:cycle:manage') && (
        <section className="mt-8 rounded-xl border border-line bg-surface p-5">
          <h2 className="text-base font-medium text-ink">Review cycles (HR)</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              type="text"
              placeholder="Cycle name (e.g. FY2027 H1)"
              value={cycleName}
              onChange={(e) => setCycleName(e.target.value)}
              className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink"
            />
            <button
              type="button"
              disabled={createCycleMut.isPending || cycleName.length < 3}
              onClick={() => createCycleMut.mutate()}
              className="rounded-lg bg-accent px-4 py-1.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              Create cycle
            </button>
          </div>
          <div className="mt-4 divide-y divide-line text-sm">
            {(cyclesQ.data?.items ?? []).map((c) => (
              <div key={c.id} className="flex items-center justify-between py-2.5">
                <div>
                  <span className="font-medium text-ink">{c.name}</span>{' '}
                  <span className="text-xs text-muted tabular-nums">
                    ({formatDisplayDate(c.period_start)} – {formatDisplayDate(c.period_end)})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <StatusChip status={c.status} />
                  {c.status === 'DRAFT' && (
                    <button
                      type="button"
                      onClick={() => transCycleMut.mutate({ id: c.id, target_status: 'OPEN' })}
                      className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium hover:bg-bg"
                    >
                      Open cycle
                    </button>
                  )}
                  {c.status === 'OPEN' && (
                    <button
                      type="button"
                      onClick={() => transCycleMut.mutate({ id: c.id, target_status: 'CLOSED' })}
                      className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium hover:bg-bg"
                    >
                      Close cycle
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
