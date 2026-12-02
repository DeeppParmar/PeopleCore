import type { AuthActor } from './policy.js';

export interface RawEmployeeRow {
  id: string;
  user_id: string;
  employee_code: string;
  first_name: string;
  last_name: string;
  email: string;
  job_title: string;
  status: string;
  manager_id: string | null;
  manager_name?: string | null;
  department_id: string;
  department_name?: string | null;
  location_id: string;
  location_name?: string | null;
  location_timezone?: string | null;
  hire_date: string;
  last_working_day: string | null;
  dob?: string | null;
  personal_phone?: string | null;
  address?: string | null;
  bank_account_ref?: string | null;
}

export interface MaskedField {
  masked: true;
  label: 'Restricted';
}

export const RESTRICTED_FIELD: MaskedField = { masked: true, label: 'Restricted' };

/**
 * Response-serializer DTO whitelist by role & relationship.
 * Field masking happens ONLY here, never in the UI.
 * Note: Salary values are NEVER attached to employee directory/profile DTOs; they live only on /salary/* and /payroll/* endpoints.
 */
export function serializeDirectoryEmployee(row: RawEmployeeRow, actor: AuthActor): Record<string, unknown> {
  const isSelf = row.id === actor.employeeId;
  const isHr = actor.permissions.has('employee:all:read');
  const isPayroll = actor.permissions.has('salary:read');
  const isAdmin = actor.permissions.has('admin:users:read');

  // Basic directory fields visible to all authenticated users
  const base: Record<string, unknown> = {
    id: row.id,
    employee_code: row.employee_code,
    first_name: row.first_name,
    last_name: row.last_name,
    email: row.email,
    job_title: row.job_title,
    status: row.status,
    department_id: row.department_id,
    department_name: row.department_name ?? null,
    location_id: row.location_id,
    location_name: row.location_name ?? null,
    location_timezone: row.location_timezone ?? null,
  };

  if (isSelf || isHr || row.manager_id === actor.employeeId) {
    base.manager_id = row.manager_id;
    base.manager_name = row.manager_name ?? null;
    base.hire_date = row.hire_date;
    base.last_working_day = row.last_working_day;
  }

  // Personal private details: self or HR only (never payroll/admin/other managers)
  if (isSelf || isHr) {
    base.private = {
      dob: row.dob ?? null,
      personal_phone: row.personal_phone ?? null,
      address: row.address ?? null,
      // bank_account_ref is ONLY exposed to self or payroll_specialist, never HR or admin
      bank_account_ref: isSelf || isPayroll ? (row.bank_account_ref ?? null) : RESTRICTED_FIELD,
    };
  } else if (isPayroll) {
    base.private = {
      dob: RESTRICTED_FIELD,
      personal_phone: RESTRICTED_FIELD,
      address: RESTRICTED_FIELD,
      bank_account_ref: row.bank_account_ref ?? null,
    };
  } else if (isAdmin) {
    base.private = {
      dob: RESTRICTED_FIELD,
      personal_phone: RESTRICTED_FIELD,
      address: RESTRICTED_FIELD,
      bank_account_ref: RESTRICTED_FIELD,
    };
  }

  return base;
}

export interface RawReviewRow {
  id: string;
  cycle_id: string;
  cycle_name?: string;
  employee_id: string;
  employee_name?: string;
  reviewer_id: string | null;
  reviewer_name?: string | null;
  status: string;
  self_summary: string | null;
  self_rating: number | null;
  manager_summary: string | null;
  manager_rating: number | null;
  self_submitted_at: string | null;
  manager_submitted_at: string | null;
  finalized_at: string | null;
}

/**
 * Manager rating and summary remain hidden from the employee until status === 'FINALIZED'.
 */
export function serializeReview(row: RawReviewRow, actor: AuthActor): Record<string, unknown> {
  const isSelf = row.employee_id === actor.employeeId;
  const isHr = actor.permissions.has('review:all:read');
  const isReviewer = row.reviewer_id === actor.employeeId && actor.permissions.has('review:direct_report:read');
  const hideManagerFeedback = isSelf && !isHr && !isReviewer && row.status !== 'FINALIZED';

  return {
    id: row.id,
    cycle_id: row.cycle_id,
    cycle_name: row.cycle_name ?? null,
    employee_id: row.employee_id,
    employee_name: row.employee_name ?? null,
    reviewer_id: row.reviewer_id,
    reviewer_name: row.reviewer_name ?? null,
    status: row.status,
    self_summary: row.self_summary,
    self_rating: row.self_rating,
    manager_summary: hideManagerFeedback ? RESTRICTED_FIELD : row.manager_summary,
    manager_rating: hideManagerFeedback ? RESTRICTED_FIELD : row.manager_rating,
    self_submitted_at: row.self_submitted_at,
    manager_submitted_at: row.manager_submitted_at,
    finalized_at: row.finalized_at,
  };
}
