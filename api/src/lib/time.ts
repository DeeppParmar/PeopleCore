import { DateTime } from 'luxon';

export function nowUtcIso(): string {
  return DateTime.utc().toISO()!;
}

export function toLocationDate(utcIso: string | Date, timezone: string): string {
  const dt =
    utcIso instanceof Date
      ? DateTime.fromJSDate(utcIso, { zone: 'utc' })
      : DateTime.fromISO(utcIso, { zone: 'utc' });
  return dt.setZone(timezone).toISODate()!;
}

/**
 * Computes attendance work_date in the employee's location timezone.
 * Overnight shifts (e.g. 22:00-06:00) belong to the local calendar date on which the shift STARTED.
 */
export function resolveShiftWorkDate(
  occurredAt: Date,
  timezone: string,
  shiftStartTime: string | null,
  crossesMidnight: boolean
): string {
  const local = DateTime.fromJSDate(occurredAt, { zone: 'utc' }).setZone(timezone);
  if (!crossesMidnight || !shiftStartTime) {
    return local.toISODate()!;
  }
  const [startHour] = shiftStartTime.split(':').map(Number);
  // If event occurs in the early morning before midday on an overnight shift, attribute to previous day's shift start
  if (local.hour < Math.min(startHour, 12)) {
    return local.minus({ days: 1 }).toISODate()!;
  }
  return local.toISODate()!;
}

/**
 * Single authoritative working-days calculator for Leave (used by preview + submit).
 * Excludes non-scheduled weekdays (from shift_assignments.weekdays, ISO 1=Mon..7=Sun) and location holidays.
 */
export function countWorkingDays(
  startDate: string,
  endDate: string,
  scheduledWeekdays: number[],
  holidayDates: Set<string>
): { workingDays: number; calendarDays: number; excludedDates: string[] } {
  const start = DateTime.fromISO(startDate, { zone: 'utc' }).startOf('day');
  const end = DateTime.fromISO(endDate, { zone: 'utc' }).startOf('day');
  if (!start.isValid || !end.isValid || end < start) {
    throw new Error('Invalid date range');
  }
  const weekdaySet = new Set(scheduledWeekdays.length > 0 ? scheduledWeekdays : [1, 2, 3, 4, 5]);
  let workingDays = 0;
  let calendarDays = 0;
  const excludedDates: string[] = [];

  let cursor = start;
  while (cursor <= end) {
    calendarDays++;
    const iso = cursor.toISODate()!;
    const isoWeekday = cursor.weekday; // 1=Mon .. 7=Sun
    if (weekdaySet.has(isoWeekday) && !holidayDates.has(iso)) {
      workingDays++;
    } else {
      excludedDates.push(iso);
    }
    cursor = cursor.plus({ days: 1 });
  }
  return { workingDays, calendarDays, excludedDates };
}
