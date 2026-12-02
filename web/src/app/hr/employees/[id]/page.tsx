'use client';

import React, { useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import * as Tabs from '@radix-ui/react-tabs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDisplayDate, usePageTitle } from '@/lib/format';
import { useToast } from '@/lib/toast-context';
import { MaskedValue, PageHeader, StatusChip, TableSkeleton } from '@/components/UiPrimitives';

export default function EmployeeProfilePage() {
  usePageTitle('Person Profile');
  const params = useParams<{ id: string }>();
  const { hasPermission } = useAuth();
  const { showError, showSuccess } = useToast();
  const qc = useQueryClient();
  const [lwd, setLwd] = useState('2026-12-31');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [newJobTitle, setNewJobTitle] = useState('');
  const [newManagerId, setNewManagerId] = useState('');

  const empQ = useQuery({
    queryKey: ['employee-detail', params.id],
    queryFn: () =>
      apiFetch<{
        id: string;
        employee_code: string;
        first_name: string;
        last_name: string;
        email: string;
        job_title: string;
        status: string;
        department_name: string;
        location_name: string;
        manager_id: string | null;
        manager_name: string | null;
        hire_date?: string;
        last_working_day?: string | null;
        private?: {
          dob: unknown;
          personal_phone: unknown;
          address: unknown;
          bank_account_ref: unknown;
        };
      }>(`/employees/${params.id}`),
  });

  const allEmpsQ = useQuery({
    queryKey: ['employees-for-manager-select'],
    enabled: hasPermission('employee:all:write'),
    queryFn: () =>
      apiFetch<{ items: Array<{ id: string; employee_code: string; first_name: string; last_name: string }> }>(
        '/employees?limit=60'
      ),
  });

  const tasksQ = useQuery({
    queryKey: ['employee-onboarding', params.id],
    queryFn: () =>
      apiFetch<{
        items: Array<{ id: string; title: string; task_kind: string; is_mandatory: boolean; status: string }>;
      }>(`/employees/${params.id}/onboarding`),
  });

  const docsQ = useQuery({
    queryKey: ['employee-docs', params.id],
    queryFn: () =>
      apiFetch<{
        items: Array<{ id: string; doc_type: string; original_filename: string; mime_type: string; size_bytes: number; sha256: string }>;
      }>(`/documents?employee_id=${params.id}`),
  });

  const completeTaskMut = useMutation({
    mutationFn: (taskId: string) => apiFetch(`/employees/${params.id}/onboarding/${taskId}/complete`, { method: 'POST' }),
    onSuccess: () => {
      showSuccess('Checklist item marked done');
      qc.invalidateQueries({ queryKey: ['employee-onboarding', params.id] });
    },
    onError: (e) => showError(e),
  });

  const updateEmpMut = useMutation({
    mutationFn: () =>
      apiFetch(`/employees/${params.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          job_title: newJobTitle || undefined,
          manager_id: newManagerId || undefined,
        }),
      }),
    onSuccess: () => {
      showSuccess('Profile updated');
      setNewJobTitle('');
      qc.invalidateQueries({ queryKey: ['employee-detail', params.id] });
    },
    onError: (e) => showError(e),
  });

  const transitionMut = useMutation({
    mutationFn: (target_status: string) =>
      apiFetch(`/employees/${params.id}/transition`, {
        method: 'POST',
        body: JSON.stringify({ target_status, last_working_day: target_status === 'ON_NOTICE' ? lwd : undefined }),
      }),
    onSuccess: () => {
      showSuccess('Employment status updated');
      qc.invalidateQueries({ queryKey: ['employee-detail', params.id] });
      qc.invalidateQueries({ queryKey: ['employee-onboarding', params.id] });
    },
    onError: (e) => showError(e),
  });

  const uploadMut = useMutation({
    mutationFn: async () => {
      if (!selectedFile) throw new Error('Choose a PDF, PNG, or JPG file first');
      const fd = new FormData();
      fd.append('file', selectedFile);
      fd.append('employee_id', params.id);
      fd.append('doc_type', 'SYNTHETIC_HR_DOC');
      return apiFetch('/documents', { method: 'POST', body: fd });
    },
    onSuccess: () => {
      showSuccess('Document saved securely');
      setSelectedFile(null);
      qc.invalidateQueries({ queryKey: ['employee-docs', params.id] });
    },
    onError: (e) => showError(e),
  });

  const downloadDoc = async (docId: string) => {
    try {
      const res = await apiFetch<{ url: string }>(`/documents/${docId}/download-url`);
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (e) {
      showError(e);
    }
  };

  if (empQ.isLoading) return <TableSkeleton rows={6} cols={3} />;
  if (!empQ.data) return <div className="text-sm text-danger">Person record not found.</div>;

  const emp = empQ.data;
  const tasks = tasksQ.data?.items ?? [];
  const doneCount = tasks.filter((t) => t.status === 'COMPLETED').length;

  return (
    <div>
      <PageHeader
        title={`${emp.first_name} ${emp.last_name} (${emp.employee_code})`}
        description={`${emp.job_title} · ${emp.department_name} · ${emp.location_name}`}
        action={
          <div className="flex items-center gap-3">
            <StatusChip status={emp.status} />
            <Link href="/hr" className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-bg">
              Back to directory
            </Link>
          </div>
        }
      />

      <Tabs.Root defaultValue="details">
        <Tabs.List className="mb-6 flex gap-1 border-b border-line">
          {['details', 'org', 'onboarding', 'documents', 'audit'].map((tab) => (
            <Tabs.Trigger
              key={tab}
              value={tab}
              className="border-b-2 border-transparent px-4 py-2 text-sm font-medium capitalize text-muted data-[state=active]:border-accent data-[state=active]:text-ink"
            >
              {tab}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value="details" className="rounded-xl border border-line bg-surface p-6">
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">Work email</dt>
              <dd className="mt-0.5 font-medium text-ink">{emp.email}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Start date</dt>
              <dd className="mt-0.5 tabular-nums font-medium text-ink">{formatDisplayDate(emp.hire_date)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Personal phone</dt>
              <dd className="mt-0.5 font-medium text-ink">
                <MaskedValue value={emp.private?.personal_phone} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Bank account reference</dt>
              <dd className="mt-0.5 font-medium text-ink">
                <MaskedValue value={emp.private?.bank_account_ref} />
              </dd>
            </div>
          </dl>

          {hasPermission('employee:all:write') && (
            <div className="mt-6 border-t border-line pt-5">
              <h2 className="text-sm font-medium text-ink">Employment status</h2>
              <p className="mt-1 text-xs text-muted">
                Activation requires all mandatory checklist items, a reporting manager, a shift, and a salary setup.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                {emp.status === 'ONBOARDING' && (
                  <button
                    type="button"
                    disabled={transitionMut.isPending}
                    onClick={() => transitionMut.mutate('ACTIVE')}
                    className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                  >
                    Activate employee
                  </button>
                )}
                {emp.status === 'ACTIVE' && (
                  <>
                    <input
                      type="date"
                      value={lwd}
                      onChange={(e) => setLwd(e.target.value)}
                      className="rounded-lg border border-line px-3 py-1.5 text-sm"
                    />
                    <button
                      type="button"
                      disabled={transitionMut.isPending}
                      onClick={() => transitionMut.mutate('ON_NOTICE')}
                      className="rounded-lg border border-warn px-4 py-1.5 text-sm font-medium text-warn hover:bg-warn/10"
                    >
                      Begin notice period
                    </button>
                  </>
                )}
                {emp.status === 'ON_NOTICE' && (
                  <button
                    type="button"
                    disabled={transitionMut.isPending}
                    onClick={() => transitionMut.mutate('TERMINATED')}
                    className="rounded-lg border border-danger px-4 py-1.5 text-sm font-medium text-danger hover:bg-danger/10"
                  >
                    Complete offboarding & revoke access
                  </button>
                )}
              </div>
            </div>
          )}
        </Tabs.Content>

        <Tabs.Content value="org" className="rounded-xl border border-line bg-surface p-6 text-sm">
          <dl className="space-y-3">
            <div className="flex justify-between">
              <dt className="text-muted">Department</dt>
              <dd className="font-medium text-ink">{emp.department_name}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Office location</dt>
              <dd className="font-medium text-ink">{emp.location_name}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Reporting manager</dt>
              <dd className="font-medium text-ink">{emp.manager_name ?? 'Top-level executive'}</dd>
            </div>
          </dl>

          {hasPermission('employee:all:write') && (
            <div className="mt-6 space-y-3 border-t border-line pt-4">
              <h2 className="text-sm font-medium text-ink">Update role or reporting line</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  placeholder={`Job title (${emp.job_title})`}
                  value={newJobTitle}
                  onChange={(e) => setNewJobTitle(e.target.value)}
                  className="rounded-lg border border-line px-3 py-2 text-sm"
                />
                <select
                  aria-label="Reporting manager"
                  value={newManagerId}
                  onChange={(e) => setNewManagerId(e.target.value)}
                  className="rounded-lg border border-line bg-surface px-3 py-2 text-sm"
                >
                  <option value="">Keep current manager</option>
                  {(allEmpsQ.data?.items ?? [])
                    .filter((x) => x.id !== emp.id)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.employee_code} — {m.first_name} {m.last_name}
                      </option>
                    ))}
                </select>
              </div>
              <button
                type="button"
                disabled={updateEmpMut.isPending || (!newJobTitle && !newManagerId)}
                onClick={() => updateEmpMut.mutate()}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
              >
                {updateEmpMut.isPending ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          )}
        </Tabs.Content>

        <Tabs.Content value="onboarding" className="rounded-xl border border-line bg-surface p-6">
          <div className="mb-4 flex items-center justify-between text-xs text-muted">
            <span>Checklist progress</span>
            <span className="tabular-nums font-medium text-ink">
              {doneCount} of {tasks.length} completed
            </span>
          </div>
          <div className="mb-5 h-2 w-full overflow-hidden rounded-full bg-bg">
            <div
              className="h-full rounded-full bg-accent"
              style={{ width: `${tasks.length ? Math.round((doneCount / tasks.length) * 100) : 0}%` }}
            />
          </div>
          <div className="divide-y divide-line text-sm">
            {tasks.map((t) => (
              <div key={t.id} className="flex items-center justify-between py-3">
                <div>
                  <div className="font-medium text-ink">
                    {t.title} {t.is_mandatory && <span className="text-xs text-warn">(Required)</span>}
                  </div>
                  <div className="text-xs text-muted">{t.task_kind === 'EXIT' ? 'Exit step' : 'Onboarding step'}</div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusChip status={t.status} />
                  {t.status === 'PENDING' && hasPermission('onboarding:write') && (
                    <button
                      type="button"
                      onClick={() => completeTaskMut.mutate(t.id)}
                      className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium hover:bg-bg"
                    >
                      Mark done
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Tabs.Content>

        <Tabs.Content value="documents" className="rounded-xl border border-line bg-surface p-6">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              className="text-sm"
            />
            <button
              type="button"
              disabled={!selectedFile || uploadMut.isPending}
              onClick={() => uploadMut.mutate()}
              className="rounded-lg bg-accent px-4 py-1.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              {uploadMut.isPending ? 'Saving...' : 'Upload file (max 5 MB)'}
            </button>
          </div>
          <div className="divide-y divide-line text-sm">
            {(docsQ.data?.items ?? []).map((d) => (
              <div key={d.id} className="flex items-center justify-between py-2.5">
                <div>
                  <div className="font-medium text-ink">{d.original_filename}</div>
                  <div className="text-xs text-muted tabular-nums">
                    {d.mime_type} · {(d.size_bytes / 1024).toFixed(1)} KB
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => downloadDoc(d.id)}
                  className="rounded-lg border border-line px-3 py-1 text-xs font-medium hover:bg-bg"
                >
                  Download
                </button>
              </div>
            ))}
          </div>
        </Tabs.Content>

        <Tabs.Content value="audit" className="rounded-xl border border-line bg-surface p-6 text-sm text-muted">
          Every profile edit, manager change, status transition, and document download is recorded automatically in the tamper-evident audit log under Access &amp; system.
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
