'use client';

import React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  MinusCircle,
  XCircle,
} from 'lucide-react';

const STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Active',
  ONBOARDING: 'Onboarding',
  ON_NOTICE: 'Notice period',
  TERMINATED: 'Offboarded',
  PRESENT: 'Present',
  LATE: 'Arrived late',
  EARLY_OUT: 'Left early',
  MISSING_OUT: 'Missing clock-out',
  ABSENT: 'Absent',
  HOLIDAY: 'Public holiday',
  REST_DAY: 'Rest day',
  ON_LEAVE: 'On leave',
  NOT_PUNCHED: 'Not clocked in',
  PENDING_MANAGER: 'Waiting for manager',
  PENDING_HR: 'Waiting for HR',
  APPROVED: 'Approved',
  REJECTED: 'Declined',
  CANCELLED: 'Cancelled',
  OPEN: 'Open',
  LOCKED: 'Locked',
  CLOSED: 'Closed',
  DRAFT: 'Draft',
  CALCULATED: 'Ready for review',
  FINALIZED: 'Payslips issued',
  EXPORTED: 'Bank file exported',
  NOT_STARTED: 'Not started',
  SELF_SUBMITTED: 'Self review sent',
  MANAGER_SUBMITTED: 'Manager reviewed',
  PENDING: 'To do',
  COMPLETED: 'Done',
  SUCCEEDED: 'Completed',
  FAILED: 'Failed',
  DEAD_LETTER: 'Needs retry',
};

export function formatFriendlyStatus(status: string): string {
  const s = status.toUpperCase();
  if (STATUS_LABELS[s]) return STATUS_LABELS[s];
  if (s.startsWith('VARIANCE_')) {
    return `Pay changed ${s.replace('VARIANCE_', '')}`;
  }
  const clean = s.replace(/_/g, ' ').toLowerCase();
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export function StatusChip({ status }: { status: string }) {
  const s = status.toUpperCase();
  let cls = 'border-line bg-bg text-ink';
  let Icon = Clock;

  if (['ACTIVE', 'PRESENT', 'APPROVED', 'FINALIZED', 'EXPORTED', 'SUCCEEDED', 'COMPLETED'].includes(s)) {
    cls = 'border-ok/25 bg-ok/10 text-ok';
    Icon = CheckCircle2;
  } else if (
    [
      'LATE',
      'EARLY_OUT',
      'ON_NOTICE',
      'PENDING_MANAGER',
      'PENDING_HR',
      'CALCULATED',
      'LOCKED',
      'OPEN',
      'SELF_SUBMITTED',
      'MANAGER_SUBMITTED',
    ].includes(s) ||
    s.startsWith('VARIANCE_')
  ) {
    cls = 'border-warn/25 bg-warn/10 text-warn';
    Icon = AlertTriangle;
  } else if (['ABSENT', 'MISSING_OUT', 'REJECTED', 'TERMINATED', 'CANCELLED', 'FAILED', 'DEAD_LETTER'].includes(s)) {
    cls = 'border-danger/25 bg-danger/10 text-danger';
    Icon = XCircle;
  } else if (['DRAFT', 'ONBOARDING', 'NOT_STARTED', 'CLOSED', 'REST_DAY', 'HOLIDAY', 'NOT_PUNCHED', 'PENDING'].includes(s)) {
    cls = 'border-line bg-bg text-muted';
    Icon = MinusCircle;
  }

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium ${cls}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <span>{formatFriendlyStatus(status)}</span>
    </span>
  );
}

export function MaskedValue({ value }: { value: unknown }) {
  if (value && typeof value === 'object' && 'masked' in value) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-muted">
        <Lock className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
        <span>Restricted</span>
      </span>
    );
  }
  return <span>{value === null || value === undefined || value === '' ? '—' : String(value)}</span>;
}

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
      <div>
        <h1 className="text-2xl font-medium tracking-tight text-ink">{title}</h1>
        <p className="mt-1 text-sm text-muted">{description}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function TableSkeleton({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface" aria-busy="true">
      <div className="divide-y divide-line">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex h-10 items-center gap-4 px-4">
            {Array.from({ length: cols }).map((__, c) => (
              <div key={c} className="h-3 flex-1 rounded bg-line" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function EmptyState({
  message,
  action,
}: {
  message: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-line bg-surface p-8 text-center">
      <p className="text-sm text-muted">{message}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  summaryItems,
  confirmLabel,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  summaryItems: Array<{ label: string; value: string }>;
  confirmLabel: string;
  pending?: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-line bg-surface p-6 shadow-md">
          <Dialog.Title className="text-lg font-medium text-ink">{title}</Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-muted">{description}</Dialog.Description>
          <dl className="mt-4 divide-y divide-line rounded-lg border border-line bg-bg px-4">
            {summaryItems.map((item) => (
              <div key={item.label} className="flex items-center justify-between py-2 text-sm">
                <dt className="text-muted">{item.label}</dt>
                <dd className="font-medium text-ink tabular-nums">{item.value}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-6 flex justify-end gap-2">
            <Dialog.Close asChild>
              <button
                type="button"
                disabled={pending}
                className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-bg"
              >
                Cancel
              </button>
            </Dialog.Close>
            <button
              type="button"
              disabled={pending}
              onClick={onConfirm}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {pending ? 'Saving...' : confirmLabel}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
