'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { formatMoneyUsd, usePageTitle } from '@/lib/format';
import { useToast } from '@/lib/toast-context';
import { ConfirmDialog, EmptyState, PageHeader, StatusChip, TableSkeleton } from '@/components/UiPrimitives';

interface PayrollRunRow {
  id: string;
  period_id: string;
  period_code: string;
  status: string;
  employee_count: number;
  total_gross: string;
  total_deductions: string;
  total_net: string;
  calc_hash: string | null;
}

const STEP_LABELS: Record<string, string> = {
  DRAFT: '1. Draft',
  CALCULATED: '2. Calculated',
  APPROVED: '3. Approved',
  FINALIZED: '4. Payslips issued',
  EXPORTED: '5. Bank exported',
};

export default function PayrollPage() {
  usePageTitle('Payroll');
  const { showError, showSuccess } = useToast();
  const qc = useQueryClient();

  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [adjEmpId, setAdjEmpId] = useState('');
  const [adjPeriodId, setAdjPeriodId] = useState('');
  const [adjAmount, setAdjAmount] = useState('150.00');
  const [adjReason, setAdjReason] = useState('');
  const [salEmpId, setSalEmpId] = useState('');
  const [salBase, setSalBase] = useState('6500.00');
  const [confirmAction, setConfirmAction] = useState<null | {
    type: 'LOCK' | 'APPROVE' | 'FINALIZE' | 'EXPORT';
    targetId: string;
    title: string;
    desc: string;
    items: Array<{ label: string; value: string }>;
  }>(null);

  const periodsQ = useQuery({
    queryKey: ['payroll-periods'],
    queryFn: () =>
      apiFetch<{ items: Array<{ id: string; code: string; period_start: string; period_end: string; status: string }> }>(
        '/payroll/periods'
      ),
  });

  const runsQ = useQuery({
    queryKey: ['payroll-runs'],
    queryFn: () => apiFetch<{ items: PayrollRunRow[] }>('/payroll/runs'),
  });

  const empsQ = useQuery({
    queryKey: ['payroll-employees-basic'],
    queryFn: () =>
      apiFetch<{ items: Array<{ id: string; employee_code: string; first_name: string; last_name: string }> }>(
        '/employees?limit=100'
      ),
  });

  const activeSalEmpId = salEmpId || empsQ.data?.items[0]?.id || '';
  const currentSalQ = useQuery({
    queryKey: ['employee-salary-current', activeSalEmpId],
    enabled: Boolean(activeSalEmpId),
    queryFn: () =>
      apiFetch<{ structures: Array<{ base_salary: string; effective_from: string }> }>(
        `/salary/employees/${activeSalEmpId}`
      ),
  });

  const adjustmentsQ = useQuery({
    queryKey: ['payroll-adjustments'],
    queryFn: () =>
      apiFetch<{
        items: Array<{ id: string; employee_code: string; employee_name: string; target_period_code: string; amount: string; reason: string }>;
      }>('/payroll/adjustments'),
  });

  const activeRunId = selectedRunId ?? runsQ.data?.items[0]?.id ?? null;

  const runDetailQ = useQuery({
    queryKey: ['payroll-run-detail', activeRunId],
    enabled: Boolean(activeRunId),
    queryFn: () =>
      apiFetch<{
        run: PayrollRunRow;
        entries: Array<{
          id: string;
          employee_code: string;
          employee_name: string;
          gross_pay: string;
          overtime_pay: string;
          unpaid_leave_deduction: string;
          tax_deduction: string;
          net_pay: string;
          variance_pct: string | null;
          variance_flag: boolean;
        }>;
        bankExport: { id: string; format: string; record_count: number; total_amount: string; control_hash: string } | null;
      }>(`/payroll/runs/${activeRunId}`),
  });

  const lockPeriodMut = useMutation({
    mutationFn: (periodId: string) => apiFetch(`/payroll/periods/${periodId}/lock`, { method: 'POST' }),
    onSuccess: () => {
      showSuccess('Pay period locked');
      setConfirmAction(null);
      qc.invalidateQueries({ queryKey: ['payroll-periods'] });
    },
    onError: (e) => showError(e),
  });

  const createRunMut = useMutation({
    mutationFn: (periodId: string) =>
      apiFetch<PayrollRunRow>('/payroll/runs', {
        method: 'POST',
        idempotencyKey: `ui-create-${periodId}`,
        body: JSON.stringify({ period_id: periodId }),
      }),
    onSuccess: (run) => {
      showSuccess('Payroll run ready');
      setSelectedRunId(run.id);
      qc.invalidateQueries({ queryKey: ['payroll-runs'] });
    },
    onError: (e) => showError(e),
  });

  const calcMut = useMutation({
    mutationFn: (runId: string) => apiFetch(`/payroll/runs/${runId}/calculate`, { method: 'POST' }),
    onSuccess: () => {
      showSuccess('Pay run calculated');
      qc.invalidateQueries({ queryKey: ['payroll-runs'] });
      qc.invalidateQueries({ queryKey: ['payroll-run-detail'] });
    },
    onError: (e) => showError(e),
  });

  const approveMut = useMutation({
    mutationFn: (runId: string) => apiFetch(`/payroll/runs/${runId}/approve`, { method: 'POST' }),
    onSuccess: () => {
      showSuccess('Pay run approved');
      setConfirmAction(null);
      qc.invalidateQueries({ queryKey: ['payroll-runs'] });
      qc.invalidateQueries({ queryKey: ['payroll-run-detail'] });
    },
    onError: (e) => showError(e),
  });

  const finalizeMut = useMutation({
    mutationFn: (runId: string) =>
      apiFetch(`/payroll/runs/${runId}/finalize`, {
        method: 'POST',
        idempotencyKey: `ui-finalize-${runId}`,
      }),
    onSuccess: () => {
      showSuccess('Payslips issued and period closed');
      setConfirmAction(null);
      qc.invalidateQueries({ queryKey: ['payroll-runs'] });
      qc.invalidateQueries({ queryKey: ['payroll-run-detail'] });
    },
    onError: (e) => showError(e),
  });

  const exportMut = useMutation({
    mutationFn: (runId: string) =>
      apiFetch(`/exports/bank/${runId}`, {
        method: 'POST',
        idempotencyKey: `ui-export-${runId}`,
      }),
    onSuccess: () => {
      showSuccess('Sandbox bank file created');
      setConfirmAction(null);
      qc.invalidateQueries({ queryKey: ['payroll-runs'] });
      qc.invalidateQueries({ queryKey: ['payroll-run-detail'] });
    },
    onError: (e) => showError(e),
  });

  const adjMut = useMutation({
    mutationFn: () =>
      apiFetch('/payroll/adjustments', {
        method: 'POST',
        body: JSON.stringify({
          employee_id: adjEmpId || empsQ.data?.items[0]?.id,
          target_period_id: adjPeriodId || periodsQ.data?.items.find((p) => p.status !== 'CLOSED')?.id,
          amount: adjAmount,
          reason: adjReason,
        }),
      }),
    onSuccess: () => {
      showSuccess('Adjustment added for next pay period');
      setAdjReason('');
      qc.invalidateQueries({ queryKey: ['payroll-adjustments'] });
    },
    onError: (e) => showError(e),
  });

  const salMut = useMutation({
    mutationFn: () =>
      apiFetch(`/salary/employees/${activeSalEmpId}`, {
        method: 'POST',
        body: JSON.stringify({
          effective_from: '2026-12-01',
          base_salary: salBase,
          reason: 'Payroll specialist update',
          components: [],
        }),
      }),
    onSuccess: () => {
      showSuccess('Salary structure updated');
      qc.invalidateQueries({ queryKey: ['employee-salary-current', activeSalEmpId] });
    },
    onError: (e) => showError(e),
  });

  const verifyRun = async (runId: string) => {
    try {
      const res = await apiFetch<{ verified: boolean }>(`/payroll/runs/${runId}/verify`);
      if (res.verified) showSuccess('Verification passed: snapshot totals match 100%');
      else showError(new Error('Verification mismatch detected'));
    } catch (e) {
      showError(e);
    }
  };

  const downloadBank = async (runId: string) => {
    try {
      const res = await apiFetch<{ url: string }>(`/exports/bank/${runId}/download`);
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (e) {
      showError(e);
    }
  };

  const detail = runDetailQ.data;
  const steps = ['DRAFT', 'CALCULATED', 'APPROVED', 'FINALIZED', 'EXPORTED'];
  const visibleEntries = detail
    ? flaggedOnly
      ? detail.entries.filter((e) => e.variance_flag)
      : detail.entries
    : [];

  return (
    <div>
      <PageHeader
        title="Payroll"
        description="Lock pay periods, calculate totals, get second-person approval, issue payslips, and export bank files"
      />

      <section className="mb-6 rounded-xl border border-line bg-surface p-5">
        <h2 className="mb-3 text-base font-medium text-ink">Pay periods</h2>
        <div className="divide-y divide-line text-sm">
          {(periodsQ.data?.items ?? []).map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div>
                <span className="font-medium tabular-nums text-ink">{p.code}</span>{' '}
                <span className="text-xs text-muted tabular-nums">
                  ({p.period_start.slice(0, 10)} to {p.period_end.slice(0, 10)})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <StatusChip status={p.status} />
                {p.status === 'OPEN' && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({
                        type: 'LOCK',
                        targetId: p.id,
                        title: `Lock pay period ${p.code}`,
                        desc: 'Locking freezes attendance entries for this period so payroll numbers stay consistent.',
                        items: [
                          { label: 'Period', value: p.code },
                          { label: 'From', value: p.period_start.slice(0, 10) },
                          { label: 'To', value: p.period_end.slice(0, 10) },
                        ],
                      })
                    }
                    className="rounded-lg border border-line px-3 py-1 text-xs font-medium hover:bg-bg"
                  >
                    Lock period
                  </button>
                )}
                {p.status === 'LOCKED' && (
                  <button
                    type="button"
                    disabled={createRunMut.isPending}
                    onClick={() => createRunMut.mutate(p.id)}
                    className="rounded-lg bg-accent px-3 py-1 text-xs font-medium text-white hover:bg-accent-hover"
                  >
                    Prepare pay run
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="mb-4 flex flex-wrap gap-2">
        {(runsQ.data?.items ?? []).map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => setSelectedRunId(r.id)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium tabular-nums ${
              activeRunId === r.id ? 'border-accent bg-accent text-white' : 'border-line bg-surface text-ink'
            }`}
          >
            {r.period_code} ({STEP_LABELS[r.status] ?? r.status})
          </button>
        ))}
      </div>

      {runDetailQ.isLoading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : !detail ? (
        <EmptyState message="Select or prepare a pay run above to review numbers." />
      ) : (
        <div className="space-y-6">
          <section className="rounded-xl border border-line bg-surface p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-medium text-ink">Period {detail.run.period_code} progress</h2>
                <div className="mt-2 flex flex-wrap gap-2">
                  {steps.map((s) => (
                    <span
                      key={s}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                        detail.run.status === s ? 'bg-accent text-white' : 'bg-bg text-muted'
                      }`}
                    >
                      {STEP_LABELS[s]}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {['DRAFT', 'CALCULATED'].includes(detail.run.status) && (
                  <button
                    type="button"
                    disabled={calcMut.isPending}
                    onClick={() => calcMut.mutate(detail.run.id)}
                    className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                  >
                    {calcMut.isPending ? 'Calculating...' : 'Calculate pay'}
                  </button>
                )}
                {detail.run.status === 'CALCULATED' && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({
                        type: 'APPROVE',
                        targetId: detail.run.id,
                        title: `Approve pay run ${detail.run.period_code}`,
                        desc: 'A different payroll specialist than the person who calculated must approve.',
                        items: [
                          { label: 'People paid', value: String(detail.run.employee_count) },
                          { label: 'Total gross', value: formatMoneyUsd(detail.run.total_gross) },
                          { label: 'Total net', value: formatMoneyUsd(detail.run.total_net) },
                        ],
                      })
                    }
                    className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
                  >
                    Approve run
                  </button>
                )}
                {detail.run.status === 'APPROVED' && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({
                        type: 'FINALIZE',
                        targetId: detail.run.id,
                        title: `Issue payslips for ${detail.run.period_code}`,
                        desc: 'Locks payslips permanently and closes the pay period.',
                        items: [
                          { label: 'Payslips to issue', value: String(detail.run.employee_count) },
                          { label: 'Total net', value: formatMoneyUsd(detail.run.total_net) },
                        ],
                      })
                    }
                    className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
                  >
                    Issue payslips
                  </button>
                )}
                {detail.run.status === 'FINALIZED' && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({
                        type: 'EXPORT',
                        targetId: detail.run.id,
                        title: 'Generate sandbox bank file',
                        desc: 'Creates a practice payment CSV file for review only — no real bank transfers are made.',
                        items: [
                          { label: 'Payments', value: String(detail.run.employee_count) },
                          { label: 'Total amount', value: formatMoneyUsd(detail.run.total_net) },
                        ],
                      })
                    }
                    className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
                  >
                    Export bank file
                  </button>
                )}
                {detail.bankExport && (
                  <button
                    type="button"
                    onClick={() => downloadBank(detail.run.id)}
                    className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-ink hover:bg-bg"
                  >
                    Download bank CSV
                  </button>
                )}
                {detail.run.calc_hash && (
                  <button
                    type="button"
                    onClick={() => verifyRun(detail.run.id)}
                    className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-ink hover:bg-bg"
                  >
                    Verify totals
                  </button>
                )}
              </div>
            </div>

            <dl className="mt-5 grid gap-4 sm:grid-cols-4">
              <div className="rounded-lg bg-bg p-3.5">
                <dt className="text-xs text-muted">People paid</dt>
                <dd className="mt-1 text-lg font-medium tabular-nums text-ink">{detail.run.employee_count}</dd>
              </div>
              <div className="rounded-lg bg-bg p-3.5">
                <dt className="text-xs text-muted">Total gross</dt>
                <dd className="mt-1 text-lg font-medium tabular-nums text-ink">{formatMoneyUsd(detail.run.total_gross)}</dd>
              </div>
              <div className="rounded-lg bg-bg p-3.5">
                <dt className="text-xs text-muted">Total deductions</dt>
                <dd className="mt-1 text-lg font-medium tabular-nums text-ink">
                  {formatMoneyUsd(detail.run.total_deductions)}
                </dd>
              </div>
              <div className="rounded-lg bg-bg p-3.5">
                <dt className="text-xs text-muted">Total net pay</dt>
                <dd className="mt-1 text-lg font-medium tabular-nums text-ink">{formatMoneyUsd(detail.run.total_net)}</dd>
              </div>
            </dl>
          </section>

          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="text-sm font-medium text-ink">Employee breakdown ({visibleEntries.length})</span>
              <label className="inline-flex items-center gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={flaggedOnly}
                  onChange={(e) => setFlaggedOnly(e.target.checked)}
                />
                <span>Show 10%+ pay changes only</span>
              </label>
            </div>
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 border-b border-line bg-bg text-xs font-medium text-muted">
                <tr className="h-10">
                  <th className="px-4">Employee</th>
                  <th className="px-4 text-right">Gross</th>
                  <th className="px-4 text-right">Overtime</th>
                  <th className="px-4 text-right">Tax</th>
                  <th className="px-4 text-right">Net pay</th>
                  <th className="px-4">Change vs last month</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {visibleEntries.map((e) => (
                  <tr key={e.id} className="h-10 hover:bg-bg/50">
                    <td className="px-4 font-medium text-ink">
                      {e.employee_name} <span className="text-xs text-muted tabular-nums">({e.employee_code})</span>
                    </td>
                    <td className="px-4 text-right tabular-nums">{formatMoneyUsd(e.gross_pay)}</td>
                    <td className="px-4 text-right tabular-nums">{formatMoneyUsd(e.overtime_pay)}</td>
                    <td className="px-4 text-right tabular-nums">{formatMoneyUsd(e.tax_deduction)}</td>
                    <td className="px-4 text-right font-medium tabular-nums">{formatMoneyUsd(e.net_pay)}</td>
                    <td className="px-4 tabular-nums">
                      {e.variance_flag ? (
                        <StatusChip status={`VARIANCE_${e.variance_pct}%`} />
                      ) : e.variance_pct ? (
                        <span className="text-xs text-muted">{e.variance_pct}%</span>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmAction)}
        onOpenChange={(o) => !o && setConfirmAction(null)}
        title={confirmAction?.title ?? ''}
        description={confirmAction?.desc ?? ''}
        summaryItems={confirmAction?.items ?? []}
        confirmLabel="Confirm"
        pending={lockPeriodMut.isPending || approveMut.isPending || finalizeMut.isPending || exportMut.isPending}
        onConfirm={() => {
          if (!confirmAction) return;
          if (confirmAction.type === 'LOCK') lockPeriodMut.mutate(confirmAction.targetId);
          else if (confirmAction.type === 'APPROVE') approveMut.mutate(confirmAction.targetId);
          else if (confirmAction.type === 'FINALIZE') finalizeMut.mutate(confirmAction.targetId);
          else if (confirmAction.type === 'EXPORT') exportMut.mutate(confirmAction.targetId);
        }}
      />

      <div className="mt-8 grid gap-6 md:grid-cols-2">
        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="text-base font-medium text-ink">Pay adjustments</h2>
          <p className="mt-1 text-xs text-muted">
            Add one-time corrections (bonuses or deductions) to an upcoming open or locked pay period.
          </p>
          <div className="mt-4 space-y-3">
            <select
              aria-label="Adjustment employee"
              value={adjEmpId}
              onChange={(e) => setAdjEmpId(e.target.value)}
              className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm"
            >
              {(empsQ.data?.items ?? []).map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.employee_code} — {emp.first_name} {emp.last_name}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Target period"
                value={adjPeriodId}
                onChange={(e) => setAdjPeriodId(e.target.value)}
                className="rounded-lg border border-line bg-surface px-3 py-2 text-sm"
              >
                {(periodsQ.data?.items ?? [])
                  .filter((p) => p.status !== 'CLOSED')
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} ({p.status})
                    </option>
                  ))}
              </select>
              <input
                type="text"
                aria-label="Adjustment amount"
                value={adjAmount}
                onChange={(e) => setAdjAmount(e.target.value)}
                placeholder="Amount (e.g. 150.00)"
                className="rounded-lg border border-line px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <input
              type="text"
              aria-label="Adjustment reason"
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="Reason for adjustment"
              className="w-full rounded-lg border border-line px-3 py-2 text-sm"
            />
            <button
              type="button"
              disabled={adjMut.isPending || adjReason.length < 3}
              onClick={() => adjMut.mutate()}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              {adjMut.isPending ? 'Saving...' : 'Add adjustment'}
            </button>
          </div>
          {(adjustmentsQ.data?.items ?? []).length > 0 && (
            <ul className="mt-4 divide-y divide-line text-xs">
              {adjustmentsQ.data!.items.slice(0, 5).map((a) => (
                <li key={a.id} className="flex justify-between py-2">
                  <span>
                    {a.employee_code} ({a.target_period_code}): {a.reason}
                  </span>
                  <span className="font-medium tabular-nums">{formatMoneyUsd(a.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="text-base font-medium text-ink">Base salary setup</h2>
          <p className="mt-1 text-xs text-muted">
            View or update an employee’s active base pay. Dollar amounts stay hidden from general activity logs.
          </p>
          <div className="mt-4 space-y-3">
            <select
              aria-label="Salary employee"
              value={activeSalEmpId}
              onChange={(e) => setSalEmpId(e.target.value)}
              className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm"
            >
              {(empsQ.data?.items ?? []).map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.employee_code} — {emp.first_name} {emp.last_name}
                </option>
              ))}
            </select>
            {currentSalQ.data?.structures[0] && (
              <div className="rounded-lg bg-bg px-3 py-2 text-xs text-muted">
                Current base salary:{' '}
                <strong className="font-medium tabular-nums text-ink">
                  {formatMoneyUsd(currentSalQ.data.structures[0].base_salary)}
                </strong>{' '}
                (since {currentSalQ.data.structures[0].effective_from})
              </div>
            )}
            <input
              type="text"
              aria-label="Base salary USD"
              value={salBase}
              onChange={(e) => setSalBase(e.target.value)}
              placeholder="New base salary (USD)"
              className="w-full rounded-lg border border-line px-3 py-2 text-sm tabular-nums"
            />
            <button
              type="button"
              disabled={salMut.isPending}
              onClick={() => salMut.mutate()}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              {salMut.isPending ? 'Saving...' : 'Update base salary'}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
