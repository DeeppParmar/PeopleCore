export type EmployeeStatus = 'ONBOARDING' | 'ACTIVE' | 'ON_NOTICE' | 'TERMINATED';
export type LeaveStatus = 'PENDING_MANAGER' | 'PENDING_HR' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type PayrollPeriodStatus = 'OPEN' | 'LOCKED' | 'CLOSED';
export type PayrollRunStatus = 'DRAFT' | 'CALCULATED' | 'APPROVED' | 'FINALIZED' | 'EXPORTED' | 'CANCELLED';
export type ReviewCycleStatus = 'DRAFT' | 'OPEN' | 'CLOSED';
export type ReviewStatus = 'NOT_STARTED' | 'SELF_SUBMITTED' | 'MANAGER_SUBMITTED' | 'FINALIZED';

export const EMPLOYEE_TRANSITIONS: Record<EmployeeStatus, readonly EmployeeStatus[]> = {
  ONBOARDING: ['ACTIVE'],
  ACTIVE: ['ON_NOTICE', 'TERMINATED'],
  ON_NOTICE: ['TERMINATED'],
  TERMINATED: [],
};

export const PAYROLL_PERIOD_TRANSITIONS: Record<PayrollPeriodStatus, readonly PayrollPeriodStatus[]> = {
  OPEN: ['LOCKED'],
  LOCKED: ['CLOSED'],
  CLOSED: [],
};

export const PAYROLL_RUN_TRANSITIONS: Record<PayrollRunStatus, readonly PayrollRunStatus[]> = {
  DRAFT: ['CALCULATED', 'CANCELLED'],
  CALCULATED: ['CALCULATED', 'APPROVED', 'CANCELLED'],
  APPROVED: ['FINALIZED', 'CANCELLED'],
  FINALIZED: ['EXPORTED'],
  EXPORTED: [],
  CANCELLED: [],
};

export const LEAVE_REQUEST_TRANSITIONS: Record<LeaveStatus, readonly LeaveStatus[]> = {
  PENDING_MANAGER: ['PENDING_HR', 'APPROVED', 'REJECTED', 'CANCELLED'],
  PENDING_HR: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['CANCELLED'],
  REJECTED: [],
  CANCELLED: [],
};

export const REVIEW_CYCLE_TRANSITIONS: Record<ReviewCycleStatus, readonly ReviewCycleStatus[]> = {
  DRAFT: ['OPEN'],
  OPEN: ['CLOSED'],
  CLOSED: [],
};

export const REVIEW_TRANSITIONS: Record<ReviewStatus, readonly ReviewStatus[]> = {
  NOT_STARTED: ['SELF_SUBMITTED'],
  SELF_SUBMITTED: ['MANAGER_SUBMITTED'],
  MANAGER_SUBMITTED: ['FINALIZED'],
  FINALIZED: [],
};

export function canTransition<T extends string>(table: Record<T, readonly T[]>, from: T, to: T): boolean {
  return (table[from] ?? []).includes(to);
}
