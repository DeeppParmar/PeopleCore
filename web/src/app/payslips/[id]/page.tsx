'use client';

import React from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatDisplayDate, formatMoneyUsd, usePageTitle } from '@/lib/format';
import { PageHeader, TableSkeleton } from '@/components/UiPrimitives';

interface PayslipDetail {
  id: string;
  payslip_number: string;
  period_code: string;
  issued_at: string;
  snapshot_json: {
    payslip_number: string;
    period_code: string;
    employee_code: string;
    employee_name: string;
    department: string;
    gross_pay: string;
    total_deductions: string;
    net_pay: string;
    footer: string;
    lines: Array<{ code: string; label: string; line_type: string; amount: string }>;
  };
}

export default function PayslipDetailPage() {
  usePageTitle('Payslip Detail');
  const params = useParams<{ id: string }>();
  const q = useQuery({
    queryKey: ['payslip-detail', params.id],
    queryFn: () => apiFetch<PayslipDetail>(`/payslips/${params.id}`),
  });

  if (q.isLoading) return <TableSkeleton rows={6} cols={3} />;
  if (!q.data) return <div className="text-sm text-danger">Payslip not found.</div>;

  const snap = q.data.snapshot_json;

  return (
    <div>
      <div className="no-print">
        <PageHeader
          title={`Payslip ${snap.payslip_number}`}
          description={`Period ${snap.period_code} • Issued ${formatDisplayDate(q.data.issued_at)}`}
          action={
            <div className="flex gap-2">
              <Link href="/payslips" className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-ink hover:bg-bg">
                Back to list
              </Link>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                <span>Print payslip</span>
              </button>
            </div>
          }
        />
      </div>

      <article className="print-sheet rounded-xl border border-line bg-surface p-6">
        <div className="flex flex-wrap items-start justify-between border-b border-line pb-4">
          <div>
            <h2 className="text-lg font-medium text-ink">PeopleCore Sandbox Payslip</h2>
            <p className="text-sm text-muted">
              {snap.employee_name} ({snap.employee_code}) · {snap.department}
            </p>
          </div>
          <div className="text-right text-sm tabular-nums">
            <div className="font-medium text-ink">{snap.payslip_number}</div>
            <div className="text-muted">Period: {snap.period_code}</div>
          </div>
        </div>

        <table className="mt-4 w-full text-left text-sm">
          <thead className="border-b border-line text-xs font-medium text-muted">
            <tr className="h-10">
              <th>Component</th>
              <th>Category</th>
              <th className="text-right">Amount (USD)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {snap.lines.map((ln, i) => (
              <tr key={`${ln.code}-${i}`} className="h-10">
                <td className="font-medium text-ink">{ln.label}</td>
                <td className="text-muted">{ln.line_type}</td>
                <td className="text-right tabular-nums">{formatMoneyUsd(ln.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <dl className="mt-6 grid gap-3 border-t border-line pt-4 sm:grid-cols-3">
          <div className="rounded-lg bg-bg p-3">
            <dt className="text-xs text-muted">Gross pay</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">{formatMoneyUsd(snap.gross_pay)}</dd>
          </div>
          <div className="rounded-lg bg-bg p-3">
            <dt className="text-xs text-muted">Total deductions</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">{formatMoneyUsd(snap.total_deductions)}</dd>
          </div>
          <div className="rounded-lg border border-accent/30 bg-accent/5 p-3">
            <dt className="text-xs text-accent">Net pay</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">{formatMoneyUsd(snap.net_pay)}</dd>
          </div>
        </dl>

        <footer className="mt-6 border-t border-line pt-3 text-xs text-muted">{snap.footer}</footer>
      </article>
    </div>
  );
}
