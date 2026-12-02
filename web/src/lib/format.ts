import { useEffect } from 'react';

export function formatDisplayDate(isoOrDate: string | null | undefined, tzLabel?: string | null): string {
  if (!isoOrDate) return '—';
  const datePart = String(isoOrDate).slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  if (!match) return String(isoOrDate);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const day = match[3];
  const formatted = `${day} ${months[monthIdx] ?? match[2]} ${year}`;
  return tzLabel ? `${formatted} (${tzLabel})` : formatted;
}

export function formatServerTimestamp(iso: string | null | undefined, timezone?: string | null): string {
  if (!iso) return '—';
  try {
    const dt = new Date(iso);
    const fmt = new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: timezone || 'UTC',
    });
    return `${fmt.format(dt)} ${timezone || 'UTC'}`;
  } catch {
    return iso;
  }
}

export function formatMoneyUsd(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '$0.00';
  const num = Number(value);
  if (Number.isNaN(num)) return String(value);
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function useUnsavedChangesWarning(isDirty: boolean): void {
  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);
}

export function usePageTitle(title: string): void {
  useEffect(() => {
    document.title = `${title} — PeopleCore`;
  }, [title]);
}
