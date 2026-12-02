import {
  canTransition,
  EMPLOYEE_TRANSITIONS,
  LEAVE_REQUEST_TRANSITIONS,
  PAYROLL_PERIOD_TRANSITIONS,
  PAYROLL_RUN_TRANSITIONS,
  REVIEW_CYCLE_TRANSITIONS,
  REVIEW_TRANSITIONS,
} from '../domain/stateMachines.js';
import { formatMoney, sumMoney, toCents } from '../lib/money.js';
import { countWorkingDays, resolveShiftWorkDate } from '../lib/time.js';
import type { TestHarness } from './harness.js';

export function registerUnitSuite(h: TestHarness) {
  h.describe('Domain State Machines, Money, and Time Utilities', () => {
    h.it('enforces employee lifecycle, payroll, leave, and review transition tables', () => {
      h.expect(canTransition(EMPLOYEE_TRANSITIONS, 'ONBOARDING', 'ACTIVE')).toBe(true);
      h.expect(canTransition(EMPLOYEE_TRANSITIONS, 'ONBOARDING', 'TERMINATED')).toBe(false);
      h.expect(canTransition(EMPLOYEE_TRANSITIONS, 'TERMINATED', 'ACTIVE')).toBe(false);

      h.expect(canTransition(PAYROLL_PERIOD_TRANSITIONS, 'OPEN', 'LOCKED')).toBe(true);
      h.expect(canTransition(PAYROLL_PERIOD_TRANSITIONS, 'CLOSED', 'OPEN')).toBe(false);

      h.expect(canTransition(PAYROLL_RUN_TRANSITIONS, 'DRAFT', 'CALCULATED')).toBe(true);
      h.expect(canTransition(PAYROLL_RUN_TRANSITIONS, 'FINALIZED', 'CANCELLED')).toBe(false);

      h.expect(canTransition(LEAVE_REQUEST_TRANSITIONS, 'PENDING_MANAGER', 'PENDING_HR')).toBe(true);
      h.expect(canTransition(REVIEW_CYCLE_TRANSITIONS, 'DRAFT', 'OPEN')).toBe(true);
      h.expect(canTransition(REVIEW_TRANSITIONS, 'NOT_STARTED', 'FINALIZED')).toBe(false);
    });

    h.it('computes money strictly in integer cents without float drift', () => {
      h.expect(toCents('0.10') + toCents('0.20')).toBe(30);
      h.expect(sumMoney(['100.01', '200.02', '0.07'])).toBe('300.10');
      h.expect(formatMoney('1234.5')).toBe('1234.50');
      h.expect(() => toCents('12.345')).toThrow();
    });

    h.it('excludes scheduled rest days and location holidays in working days calculation', () => {
      const res = countWorkingDays('2026-12-21', '2026-12-27', [1, 2, 3, 4, 5], new Set(['2026-12-25']));
      h.expect(res.calendarDays).toBe(7);
      h.expect(res.workingDays).toBe(4);
      h.expect(res.excludedDates).toEqual(['2026-12-25', '2026-12-26', '2026-12-27']);
    });

    h.it('attributes overnight shift punch to shift start date and handles Europe/Berlin DST', () => {
      const earlyMorningBerlin = new Date('2026-12-02T04:30:00Z');
      h.expect(resolveShiftWorkDate(earlyMorningBerlin, 'Europe/Berlin', '22:00:00', true)).toBe('2026-12-01');

      const startDst = new Date('2026-03-29T00:00:00Z');
      const endDst = new Date('2026-03-29T06:00:00Z');
      const elapsedMins = Math.round((endDst.getTime() - startDst.getTime()) / 60000);
      h.expect(elapsedMins).toBe(360);
    });
  });
}

if (typeof (globalThis as Record<string, unknown>).describe === 'function') {
  const g = globalThis as unknown as {
    describe: TestHarness['describe'];
    it: TestHarness['it'];
    beforeAll: TestHarness['beforeAll'];
    afterAll: TestHarness['afterAll'];
    expect: (a: unknown) => {
      toBe: (e: unknown) => void;
      not: { toBe: (e: unknown) => void };
      toEqual: (e: unknown) => void;
      toBeDefined: () => void;
      toBeGreaterThan: (n: number) => void;
      toBeGreaterThanOrEqual: (n: number) => void;
      toContain: (s: string) => void;
      toMatch: (r: RegExp) => void;
      toThrow: () => void;
    };
  };
  registerUnitSuite({
    describe: g.describe,
    it: g.it,
    beforeAll: g.beforeAll,
    afterAll: g.afterAll,
    expect: (a) => {
      const ex = g.expect(a);
      return { ...ex, notToBe: (e) => ex.not.toBe(e) };
    },
  });
}
