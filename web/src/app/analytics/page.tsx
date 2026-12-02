'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch } from '@/lib/api';
import { formatDisplayDate, usePageTitle } from '@/lib/format';
import { PageHeader, TableSkeleton } from '@/components/UiPrimitives';

interface Metric {
  value: number;
  unit: string;
  formula: string;
  numerator: number;
  denominator: number;
}

interface BucketCount {
  key: string;
  label: string;
  count: number;
}

interface AnalyticsData {
  as_of: string;
  scope: string;
  headcount_active: Metric;
  attendance_rate: Metric;
  leave_utilization: Metric;
  trailing_12m_attrition: Metric;
  by_department: BucketCount[];
  by_location: BucketCount[];
  monthly_series: Array<{
    month: string;
    headcount: number;
    hires: number;
    leavers: number;
    attrition_rate_pct: number;
    attendance_rate_pct: number;
    leave_utilization_pct: number;
  }>;
}

function shortMonth(ym: string): string {
  const [y, m] = ym.split('-');
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[Number(m) - 1] ?? m} '${y.slice(2)}`;
}

const tooltipStyle = {
  backgroundColor: '#FFFFFF',
  border: '1px solid rgba(21, 25, 30, 0.12)',
  borderRadius: '8px',
  fontSize: '12px',
  color: '#15191E',
};

export default function AnalyticsPage() {
  usePageTitle('Workforce insights');
  const [asOf, setAsOf] = useState('2026-12-02');
  const [showFormulas, setShowFormulas] = useState(false);
  const [tableView, setTableView] = useState<Record<string, boolean>>({});

  const q = useQuery({
    queryKey: ['analytics-overview', asOf],
    queryFn: () => apiFetch<AnalyticsData>(`/analytics/overview?as_of=${asOf}`),
  });

  if (q.isLoading) return <TableSkeleton rows={6} cols={4} />;
  if (!q.data) return <div className="text-sm text-danger">Unable to load workforce insights right now.</div>;

  const d = q.data;
  const series = d.monthly_series.map((pt) => ({ ...pt, label: shortMonth(pt.month) }));
  const maxDeptCount = Math.max(...d.by_department.map((b) => b.count), 1);

  const cards = [
    {
      label: 'Active team',
      figure: `${d.headcount_active.value}`,
      sub: `${d.headcount_active.numerator} active of ${d.headcount_active.denominator} records`,
      m: d.headcount_active,
    },
    {
      label: 'Attendance rate',
      figure: `${d.attendance_rate.value}%`,
      sub: `${d.attendance_rate.numerator} attended of ${d.attendance_rate.denominator} workdays`,
      m: d.attendance_rate,
    },
    {
      label: 'Leave used',
      figure: `${d.leave_utilization.value}%`,
      sub: `${d.leave_utilization.numerator} used of ${d.leave_utilization.denominator} accrued days`,
      m: d.leave_utilization,
    },
    {
      label: '12-month turnover',
      figure: `${d.trailing_12m_attrition.value}%`,
      sub: `${d.trailing_12m_attrition.numerator} leavers vs ${d.trailing_12m_attrition.denominator} avg team`,
      m: d.trailing_12m_attrition,
    },
  ];

  const toggle = (key: string) => setTableView((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <div>
      <PageHeader
        title="Workforce insights"
        description={`${d.scope === 'org' ? 'Company-wide' : 'Direct team'} headcount, attendance, and time-off trends as of ${formatDisplayDate(d.as_of)}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="analytics-asof" className="text-xs text-muted">
              As of
            </label>
            <input
              id="analytics-asof"
              type="date"
              value={asOf}
              onChange={(e) => setAsOf(e.target.value)}
              className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-ink tabular-nums"
            />
            <button
              type="button"
              onClick={() => setShowFormulas((v) => !v)}
              className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-bg"
            >
              {showFormulas ? 'Hide formulas' : 'Show formulas'}
            </button>
          </div>
        }
      />

      {/* Row 1: 4 clean stat cards */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="rounded-xl border border-line bg-surface p-5">
            <div className="text-xs font-medium text-muted">{c.label}</div>
            <div className="mt-2 text-2xl font-medium tabular-nums text-ink">{c.figure}</div>
            <div className="mt-1 text-xs text-muted tabular-nums">{c.sub}</div>
            {showFormulas && (
              <div className="mt-2 border-t border-line pt-2 text-[11px] text-muted">{c.m.formula}</div>
            )}
          </div>
        ))}
      </div>

      {/* Row 2: Primary wide trend chart (8 cols) + ranked department breakdown (4 cols) */}
      <div className="mb-6 grid gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-line bg-surface p-6 lg:col-span-8">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-medium text-ink">Headcount and monthly hiring</h2>
              <p className="text-xs text-muted">Trailing 12 months active staff (line) and new hires (bars)</p>
            </div>
            <button
              type="button"
              onClick={() => toggle('hc')}
              className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink hover:bg-bg"
            >
              {tableView.hc ? 'View as chart' : 'View as table'}
            </button>
          </div>

          {tableView.hc ? (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-muted">
                <tr className="h-9">
                  <th>Month</th>
                  <th className="text-right">Headcount</th>
                  <th className="text-right">New hires</th>
                  <th className="text-right">Leavers</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {series.map((row) => (
                  <tr key={row.month} className="h-9">
                    <td className="tabular-nums">{row.label}</td>
                    <td className="text-right font-medium tabular-nums">{row.headcount}</td>
                    <td className="text-right tabular-nums">{row.hires}</td>
                    <td className="text-right tabular-nums">{row.leavers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={series} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="rgba(21,25,30,0.08)" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#596270' }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="left" tick={{ fontSize: 11, fill: '#596270' }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: '#596270' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar yAxisId="right" dataKey="hires" name="New hires" fill="#CBD3DE" radius={[4, 4, 0, 0]} maxBarSize={24} />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="headcount"
                    name="Headcount"
                    stroke="#27476E"
                    strokeWidth={2.25}
                    dot={{ r: 2.5, fill: '#27476E' }}
                    activeDot={{ r: 4 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="flex flex-col justify-between rounded-xl border border-line bg-surface p-6 lg:col-span-4">
          <div>
            <h2 className="text-base font-medium text-ink">Team by department</h2>
            <p className="text-xs text-muted">Active headcount distribution</p>
            <div className="mt-5 space-y-3">
              {[...d.by_department]
                .sort((a, b) => b.count - a.count)
                .map((dept, idx) => {
                  const pct = Math.round((dept.count / maxDeptCount) * 100);
                  return (
                    <div key={dept.key}>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <span className="font-medium text-ink">{dept.label}</span>
                        <span className="tabular-nums text-muted">{dept.count}</span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-bg">
                        <div
                          className={`h-full rounded-full ${idx === 0 ? 'bg-accent' : 'bg-[#94A0B2]'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>

          <div className="mt-6 border-t border-line pt-4">
            <h3 className="text-xs font-medium text-muted">Offices</h3>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {d.by_location.map((loc) => (
                <div key={loc.key} className="rounded-lg bg-bg px-3 py-2">
                  <div className="text-xs text-muted">{loc.label}</div>
                  <div className="text-base font-medium tabular-nums text-ink">{loc.count}</div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Row 3: Attendance vs Leave (7 cols) + Monthly Turnover (5 cols) */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-line bg-surface p-6 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-medium text-ink">Attendance and leave utilization</h2>
              <p className="text-xs text-muted">Monthly attendance rate vs percentage of accrued leave used</p>
            </div>
            <button
              type="button"
              onClick={() => toggle('attlv')}
              className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink hover:bg-bg"
            >
              {tableView.attlv ? 'View as chart' : 'View as table'}
            </button>
          </div>

          {tableView.attlv ? (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-muted">
                <tr className="h-9">
                  <th>Month</th>
                  <th className="text-right">Attendance %</th>
                  <th className="text-right">Leave used %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {series.map((row) => (
                  <tr key={row.month} className="h-9">
                    <td className="tabular-nums">{row.label}</td>
                    <td className="text-right tabular-nums">{row.attendance_rate_pct}%</td>
                    <td className="text-right tabular-nums">{row.leave_utilization_pct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={series} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="rgba(21,25,30,0.08)" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#596270' }} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#596270' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="attendance_rate_pct" name="Attendance %" fill="#27476E" radius={[4, 4, 0, 0]} maxBarSize={18} />
                  <Bar dataKey="leave_utilization_pct" name="Leave used %" fill="#94A0B2" radius={[4, 4, 0, 0]} maxBarSize={18} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-line bg-surface p-6 lg:col-span-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-medium text-ink">Monthly turnover</h2>
              <p className="text-xs text-muted">Share of staff departing each month (%)</p>
            </div>
            <button
              type="button"
              onClick={() => toggle('attr')}
              className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink hover:bg-bg"
            >
              {tableView.attr ? 'View as chart' : 'View as table'}
            </button>
          </div>

          {tableView.attr ? (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-muted">
                <tr className="h-9">
                  <th>Month</th>
                  <th className="text-right">Turnover %</th>
                  <th className="text-right">Departures</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {series.map((row) => (
                  <tr key={row.month} className="h-9">
                    <td className="tabular-nums">{row.label}</td>
                    <td className="text-right tabular-nums">{row.attrition_rate_pct}%</td>
                    <td className="text-right tabular-nums">{row.leavers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={series} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="rgba(21,25,30,0.08)" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#596270' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#596270' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Line
                    type="monotone"
                    dataKey="attrition_rate_pct"
                    name="Turnover %"
                    stroke="#B42318"
                    strokeWidth={2}
                    dot={{ r: 2, fill: '#B42318' }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
