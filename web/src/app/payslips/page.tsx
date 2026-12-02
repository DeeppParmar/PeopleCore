'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { formatDisplayDate, formatMoneyUsd, usePageTitle } from '@/lib/format';
import { EmptyState, PageHeader, TableSkeleton } from '@/components/UiPrimitives';

export default function PayslipsPage() {
  usePageTitle('Payslips');
  const q = useQuery({
    queryKey: ['payslips-list'],
    queryFn: () =>
      apiFetch<{
        items: Array<{
          id: string;
          payslip_number: string;
          period_code: string;
          employee_code: string;
          employee_name: string;
          gross_pay: string;
          total_deductions: string;
          net_pay: string;
          issued_at: string;
        }>;
      }>('/payslips?limit=50'),
  });

  return (
    <div>
      <PageHeader title="Payslips" description="View and print your finalized monthly pay statements" />

      {q.isLoading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : (q.data?.items ?? []).length === 0 ? (
        <EmptyState message="No payslips are available for your account yet." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 border-b border-line bg-bg text-xs font-medium text-muted">
              <tr className="h-10">
                <th className="px-4">Statement</th>
                <th className="px-4">Pay period</th>
                <th className="px-4">Person</th>
                <th className="px-4 text-right">Gross pay</th>
                <th className="px-4 text-right">Deductions</th>
                <th className="px-4 text-right">Take-home pay</th>
                <th className="px-4">Issued</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {q.data!.items.map((ps) => (
                <tr key={ps.id} className="h-10 hover:bg-bg/50">
                  <td className="px-4 font-medium tabular-nums">
                    <Link href={`/payslips/${ps.id}`} className="text-accent hover:underline">
                      {ps.payslip_number}
                    </Link>
                  </td>
                  <td className="px-4 tabular-nums">{ps.period_code}</td>
                  <td className="px-4">
                    {ps.employee_name} <span className="text-xs text-muted tabular-nums">({ps.employee_code})</span>
                  </td>
                  <td className="px-4 text-right tabular-nums">{formatMoneyUsd(ps.gross_pay)}</td>
                  <td className="px-4 text-right tabular-nums">{formatMoneyUsd(ps.total_deductions)}</td>
                  <td className="px-4 text-right font-medium tabular-nums">{formatMoneyUsd(ps.net_pay)}</td>
                  <td className="px-4 tabular-nums">{formatDisplayDate(ps.issued_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
