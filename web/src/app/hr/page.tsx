'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import * as Dialog from '@radix-ui/react-dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDisplayDate, usePageTitle } from '@/lib/format';
import { useToast } from '@/lib/toast-context';
import { EmptyState, PageHeader, StatusChip, TableSkeleton } from '@/components/UiPrimitives';

export default function HrPage() {
  usePageTitle('People directory');
  const { hasPermission } = useAuth();
  const { showError, showSuccess } = useToast();
  const qc = useQueryClient();

  const [qText, setQText] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const [empCode, setEmpCode] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [deptId, setDeptId] = useState('');
  const [locId, setLocId] = useState('');

  // Quick shift assignment form
  const [assignEmpId, setAssignEmpId] = useState('');
  const [assignShiftId, setAssignShiftId] = useState('');

  const empsQ = useQuery({
    queryKey: ['hr-employees', qText, statusFilter, deptFilter],
    queryFn: () => {
      const params = new URLSearchParams({ limit: '60' });
      if (qText) params.set('q', qText);
      if (statusFilter) params.set('status', statusFilter);
      if (deptFilter) params.set('department_id', deptFilter);
      return apiFetch<{
        items: Array<{
          id: string;
          employee_code: string;
          first_name: string;
          last_name: string;
          email: string;
          job_title: string;
          status: string;
          department_name: string;
          location_name: string;
        }>;
      }>(`/employees?${params.toString()}`);
    },
  });

  const deptsQ = useQuery({
    queryKey: ['departments'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string; name: string; headcount: number }> }>('/departments'),
  });

  const locsQ = useQuery({
    queryKey: ['locations'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string; name: string }> }>('/locations'),
  });

  const shiftsQ = useQuery({
    queryKey: ['shifts'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string; name: string; start_time: string; end_time: string }> }>('/shifts'),
  });

  const holidaysQ = useQuery({
    queryKey: ['holidays'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; holiday_date: string; name: string; location_code: string }> }>('/holidays'),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch('/employees', {
        method: 'POST',
        body: JSON.stringify({
          employee_code: empCode,
          first_name: firstName,
          last_name: lastName,
          email,
          job_title: jobTitle,
          department_id: deptId || deptsQ.data?.items[0]?.id,
          location_id: locId || locsQ.data?.items[0]?.id,
          hire_date: '2026-12-02',
        }),
      }),
    onSuccess: () => {
      showSuccess('New person added in onboarding status');
      setCreateOpen(false);
      setEmpCode('');
      setFirstName('');
      setLastName('');
      setEmail('');
      setJobTitle('');
      qc.invalidateQueries({ queryKey: ['hr-employees'] });
    },
    onError: (e) => showError(e),
  });

  const assignShiftMut = useMutation({
    mutationFn: () =>
      apiFetch('/shifts/assign', {
        method: 'POST',
        body: JSON.stringify({
          employee_id: assignEmpId || empsQ.data?.items[0]?.id,
          shift_id: assignShiftId || shiftsQ.data?.items[0]?.id,
          effective_from: '2027-01-01',
          weekdays: [1, 2, 3, 4, 5],
        }),
      }),
    onSuccess: () => showSuccess('Shift schedule assigned'),
    onError: (e) => showError(e),
  });

  return (
    <div>
      <PageHeader
        title="People directory"
        description="Find team members, manage onboarding checklists, assign shifts, and update employment status"
        action={
          hasPermission('employee:all:write') ? (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
            >
              <Plus className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              <span>Add person</span>
            </button>
          ) : undefined
        }
      />

      <div className="mb-4 flex flex-wrap gap-3">
        <input
          type="search"
          aria-label="Search people"
          placeholder="Search name, email, or code"
          value={qText}
          onChange={(e) => setQText(e.target.value)}
          className="w-64 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink"
        />
        <select
          aria-label="Filter by department"
          value={deptFilter}
          onChange={(e) => setDeptFilter(e.target.value)}
          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink"
        >
          <option value="">All departments</option>
          {(deptsQ.data?.items ?? []).map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink"
        >
          <option value="">All statuses</option>
          <option value="ONBOARDING">Onboarding</option>
          <option value="ACTIVE">Active</option>
          <option value="ON_NOTICE">Notice period</option>
          <option value="TERMINATED">Offboarded</option>
        </select>
      </div>

      {empsQ.isLoading ? (
        <TableSkeleton rows={8} cols={6} />
      ) : (empsQ.data?.items ?? []).length === 0 ? (
        <EmptyState message="No team members match your filters." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 border-b border-line bg-bg text-xs font-medium text-muted">
              <tr className="h-10">
                <th className="px-4">ID</th>
                <th className="px-4">Name</th>
                <th className="px-4">Role</th>
                <th className="px-4">Department</th>
                <th className="px-4">Office</th>
                <th className="px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {empsQ.data!.items.map((emp) => (
                <tr key={emp.id} className="h-10 hover:bg-bg/50">
                  <td className="px-4 font-medium tabular-nums">
                    <Link href={`/hr/employees/${emp.id}`} className="text-accent hover:underline">
                      {emp.employee_code}
                    </Link>
                  </td>
                  <td className="px-4 font-medium text-ink">
                    <Link href={`/hr/employees/${emp.id}`} className="hover:underline">
                      {emp.first_name} {emp.last_name}
                    </Link>
                  </td>
                  <td className="px-4 text-muted">{emp.job_title}</td>
                  <td className="px-4">{emp.department_name}</td>
                  <td className="px-4">{emp.location_name}</td>
                  <td className="px-4">
                    <StatusChip status={emp.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-8 grid gap-6 md:grid-cols-3">
        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="mb-3 text-sm font-medium text-ink">Departments</h2>
          <ul className="divide-y divide-line text-xs">
            {(deptsQ.data?.items ?? []).map((d) => (
              <li key={d.id} className="flex justify-between py-2">
                <span className="font-medium text-ink">{d.name}</span>
                <span className="tabular-nums text-muted">{d.headcount ?? 0} people</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="mb-3 text-sm font-medium text-ink">Shift schedules</h2>
          <ul className="divide-y divide-line text-xs">
            {(shiftsQ.data?.items ?? []).map((s) => (
              <li key={s.id} className="flex justify-between py-2">
                <span className="font-medium text-ink">{s.name}</span>
                <span className="tabular-nums text-muted">
                  {s.start_time.slice(0, 5)}–{s.end_time.slice(0, 5)}
                </span>
              </li>
            ))}
          </ul>
          {hasPermission('shift:write') && (
            <div className="mt-4 space-y-2 border-t border-line pt-3">
              <div className="text-xs font-medium text-muted">Assign shift (effective 01 Jan 2027)</div>
              <select
                aria-label="Person for shift"
                value={assignEmpId}
                onChange={(e) => setAssignEmpId(e.target.value)}
                className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs"
              >
                {(empsQ.data?.items ?? []).map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.employee_code} — {emp.first_name} {emp.last_name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Shift to assign"
                value={assignShiftId}
                onChange={(e) => setAssignShiftId(e.target.value)}
                className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs"
              >
                {(shiftsQ.data?.items ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={assignShiftMut.isPending}
                onClick={() => assignShiftMut.mutate()}
                className="w-full rounded-lg border border-line bg-bg px-3 py-1.5 text-xs font-medium text-ink hover:border-accent"
              >
                {assignShiftMut.isPending ? 'Saving...' : 'Assign shift'}
              </button>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="mb-3 text-sm font-medium text-ink">Upcoming holidays</h2>
          <ul className="divide-y divide-line text-xs">
            {(holidaysQ.data?.items ?? []).slice(0, 8).map((h) => (
              <li key={h.id} className="flex justify-between py-2">
                <span className="font-medium text-ink">
                  {h.name} ({h.location_code})
                </span>
                <span className="tabular-nums text-muted">{formatDisplayDate(h.holiday_date)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <Dialog.Root open={createOpen} onOpenChange={setCreateOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-line bg-surface p-6 shadow-md">
            <Dialog.Title className="text-lg font-medium text-ink">Add new person</Dialog.Title>
            <Dialog.Description className="mt-1 text-xs text-muted">
              Starts in onboarding with mandatory checklist tasks assigned.
            </Dialog.Description>
            <div className="mt-4 space-y-3">
              <input
                type="text"
                placeholder="Employee code (e.g. EMP900)"
                value={empCode}
                onChange={(e) => setEmpCode(e.target.value)}
                className="w-full rounded-lg border border-line px-3 py-2 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="First name"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Last name"
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm"
                />
              </div>
              <input
                type="email"
                placeholder="Work email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-line px-3 py-2 text-sm"
              />
              <input
                type="text"
                placeholder="Job title"
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                className="w-full rounded-lg border border-line px-3 py-2 text-sm"
              />
              <select
                value={deptId}
                onChange={(e) => setDeptId(e.target.value)}
                className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm"
              >
                {(deptsQ.data?.items ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <select
                value={locId}
                onChange={(e) => setLocId(e.target.value)}
                className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm"
              >
                {(locsQ.data?.items ?? []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Dialog.Close asChild>
                <button type="button" className="rounded-lg border border-line px-4 py-2 text-sm">
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="button"
                disabled={createMut.isPending}
                onClick={() => createMut.mutate()}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
              >
                {createMut.isPending ? 'Saving...' : 'Create person'}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
