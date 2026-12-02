export const ROLES = [
  'employee',
  'manager',
  'hr_officer',
  'payroll_specialist',
  'administrator',
] as const;

export type Role = (typeof ROLES)[number];

export type Permission =
  | 'me:read'
  | 'directory:basic:read'
  | 'directory:team:read'
  | 'directory:all:read'
  | 'employee:self:read'
  | 'employee:direct_report:read'
  | 'employee:all:read'
  | 'employee:all:write'
  | 'employee:self:update_private'
  | 'org:write'
  | 'onboarding:write'
  | 'shift:write'
  | 'holiday:write'
  | 'attendance:self:read'
  | 'attendance:self:punch'
  | 'attendance:self:correct'
  | 'attendance:direct_report:read'
  | 'attendance:direct_report:approve'
  | 'attendance:all:read'
  | 'attendance:hr:approve'
  | 'leave:self:read'
  | 'leave:self:request'
  | 'leave:self:cancel'
  | 'leave:direct_report:read'
  | 'leave:direct_report:approve'
  | 'leave:all:read'
  | 'leave:hr:approve'
  | 'salary:read'
  | 'salary:write'
  | 'payroll:ruleset:manage'
  | 'payroll:period:manage'
  | 'payroll:run:manage'
  | 'payroll:run:calculate'
  | 'payroll:run:approve'
  | 'payroll:run:finalize'
  | 'payroll:adjustment:write'
  | 'payslip:self:read'
  | 'payslip:all:read'
  | 'export:bank:run'
  | 'review:self:read'
  | 'review:self:submit'
  | 'review:direct_report:read'
  | 'review:direct_report:submit'
  | 'review:cycle:manage'
  | 'review:all:read'
  | 'document:self:read'
  | 'document:self:upload'
  | 'document:all:read'
  | 'document:all:write'
  | 'analytics:team:read'
  | 'analytics:org:read'
  | 'admin:users:read'
  | 'admin:users:write'
  | 'admin:config:manage'
  | 'audit:read'
  | 'jobs:read'
  | 'jobs:replay';

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  employee: [
    'me:read',
    'directory:basic:read',
    'employee:self:read',
    'employee:self:update_private',
    'attendance:self:read',
    'attendance:self:punch',
    'attendance:self:correct',
    'leave:self:read',
    'leave:self:request',
    'leave:self:cancel',
    'payslip:self:read',
    'review:self:read',
    'review:self:submit',
    'document:self:read',
    'document:self:upload',
  ],
  manager: [
    'directory:team:read',
    'employee:direct_report:read',
    'attendance:direct_report:read',
    'attendance:direct_report:approve',
    'leave:direct_report:read',
    'leave:direct_report:approve',
    'review:direct_report:read',
    'review:direct_report:submit',
    'analytics:team:read',
  ],
  hr_officer: [
    'directory:all:read',
    'employee:all:read',
    'employee:all:write',
    'org:write',
    'onboarding:write',
    'shift:write',
    'holiday:write',
    'attendance:all:read',
    'attendance:hr:approve',
    'leave:all:read',
    'leave:hr:approve',
    'review:cycle:manage',
    'review:all:read',
    'document:all:read',
    'document:all:write',
    'analytics:org:read',
  ],
  payroll_specialist: [
    'directory:basic:read',
    'salary:read',
    'salary:write',
    'payroll:ruleset:manage',
    'payroll:period:manage',
    'payroll:run:manage',
    'payroll:run:calculate',
    'payroll:run:approve',
    'payroll:run:finalize',
    'payroll:adjustment:write',
    'payslip:all:read',
    'export:bank:run',
    'analytics:org:read',
  ],
  administrator: [
    'directory:basic:read',
    'admin:users:read',
    'admin:users:write',
    'admin:config:manage',
    'audit:read',
    'jobs:read',
    'jobs:replay',
  ],
};

export type RouteScope = 'public' | 'self' | 'direct_report' | 'any';

export interface RouteDef {
  id: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  permission: Permission | Permission[] | null; // null = public
  scope: RouteScope;
  description: string;
}

export const ROUTE_REGISTRY: readonly RouteDef[] = [
  // Auth & Me
  { id: 'auth.login', method: 'POST', path: '/api/v1/auth/login', permission: null, scope: 'public', description: 'Authenticate with email and password' },
  { id: 'auth.refresh', method: 'POST', path: '/api/v1/auth/refresh', permission: null, scope: 'public', description: 'Rotate refresh token' },
  { id: 'auth.logout', method: 'POST', path: '/api/v1/auth/logout', permission: 'me:read', scope: 'self', description: 'Revoke current refresh token family' },
  { id: 'me.get', method: 'GET', path: '/api/v1/me', permission: 'me:read', scope: 'self', description: 'Get current user profile, roles, and allowed UI permissions' },
  { id: 'me.update_private', method: 'PATCH', path: '/api/v1/me/private', permission: 'employee:self:update_private', scope: 'self', description: 'Update own personal contact details' },

  // Directory & Org
  { id: 'employees.list', method: 'GET', path: '/api/v1/employees', permission: 'directory:basic:read', scope: 'any', description: 'List employee directory (DTO masked by role)' },
  { id: 'employees.get', method: 'GET', path: '/api/v1/employees/:id', permission: ['employee:self:read', 'employee:direct_report:read', 'employee:all:read', 'salary:read'], scope: 'direct_report', description: 'Get employee details (resource scoped + DTO masked)' },
  { id: 'employees.create', method: 'POST', path: '/api/v1/employees', permission: 'employee:all:write', scope: 'any', description: 'Create new employee in ONBOARDING status' },
  { id: 'employees.update', method: 'PATCH', path: '/api/v1/employees/:id', permission: 'employee:all:write', scope: 'any', description: 'Update employee master record or manager' },
  { id: 'employees.transition', method: 'POST', path: '/api/v1/employees/:id/transition', permission: 'employee:all:write', scope: 'any', description: 'Transition employee lifecycle status' },
  { id: 'employees.onboarding.list', method: 'GET', path: '/api/v1/employees/:id/onboarding', permission: ['employee:self:read', 'employee:all:read'], scope: 'self', description: 'List onboarding/exit tasks' },
  { id: 'employees.onboarding.complete', method: 'POST', path: '/api/v1/employees/:id/onboarding/:taskId/complete', permission: 'onboarding:write', scope: 'any', description: 'Complete an onboarding or exit task' },
  { id: 'departments.list', method: 'GET', path: '/api/v1/departments', permission: 'directory:basic:read', scope: 'any', description: 'List departments' },
  { id: 'departments.create', method: 'POST', path: '/api/v1/departments', permission: 'org:write', scope: 'any', description: 'Create department' },
  { id: 'departments.update', method: 'PATCH', path: '/api/v1/departments/:id', permission: 'org:write', scope: 'any', description: 'Update department parent/name' },
  { id: 'locations.list', method: 'GET', path: '/api/v1/locations', permission: 'directory:basic:read', scope: 'any', description: 'List office locations' },
  { id: 'locations.create', method: 'POST', path: '/api/v1/locations', permission: 'org:write', scope: 'any', description: 'Create office location' },

  // Shifts & Holidays
  { id: 'shifts.list', method: 'GET', path: '/api/v1/shifts', permission: 'directory:basic:read', scope: 'any', description: 'List shift definitions' },
  { id: 'shifts.create', method: 'POST', path: '/api/v1/shifts', permission: 'shift:write', scope: 'any', description: 'Create shift definition' },
  { id: 'shifts.assign', method: 'POST', path: '/api/v1/shifts/assign', permission: 'shift:write', scope: 'any', description: 'Assign effective-dated shift to employee' },
  { id: 'holidays.list', method: 'GET', path: '/api/v1/holidays', permission: 'directory:basic:read', scope: 'any', description: 'List location holidays' },
  { id: 'holidays.create', method: 'POST', path: '/api/v1/holidays', permission: 'holiday:write', scope: 'any', description: 'Create location holiday' },

  // Attendance
  { id: 'attendance.punch', method: 'POST', path: '/api/v1/attendance/punch', permission: 'attendance:self:punch', scope: 'self', description: 'Server-timed IN/OUT attendance punch' },
  { id: 'attendance.days.list', method: 'GET', path: '/api/v1/attendance/days', permission: ['attendance:self:read', 'attendance:direct_report:read', 'attendance:all:read'], scope: 'direct_report', description: 'List attendance days for self/reports/all' },
  { id: 'attendance.today', method: 'GET', path: '/api/v1/attendance/today', permission: ['attendance:self:read', 'attendance:direct_report:read'], scope: 'self', description: 'Get today status and team presence' },
  { id: 'attendance.corrections.list', method: 'GET', path: '/api/v1/attendance/corrections', permission: ['attendance:self:read', 'attendance:direct_report:read', 'attendance:all:read'], scope: 'direct_report', description: 'List attendance correction requests' },
  { id: 'attendance.corrections.create', method: 'POST', path: '/api/v1/attendance/corrections', permission: 'attendance:self:correct', scope: 'self', description: 'Submit attendance correction request' },
  { id: 'attendance.corrections.decide', method: 'POST', path: '/api/v1/attendance/corrections/:id/decide', permission: ['attendance:direct_report:approve', 'attendance:hr:approve'], scope: 'direct_report', description: 'Approve or reject attendance correction' },

  // Leave
  { id: 'leave.types.list', method: 'GET', path: '/api/v1/leave/types', permission: 'leave:self:read', scope: 'self', description: 'List leave types' },
  { id: 'leave.balances.list', method: 'GET', path: '/api/v1/leave/balances', permission: ['leave:self:read', 'leave:direct_report:read', 'leave:all:read'], scope: 'self', description: 'Get leave balances' },
  { id: 'leave.preview', method: 'GET', path: '/api/v1/leave/preview', permission: 'leave:self:request', scope: 'self', description: 'Preview working days and remaining balance' },
  { id: 'leave.requests.list', method: 'GET', path: '/api/v1/leave/requests', permission: ['leave:self:read', 'leave:direct_report:read', 'leave:all:read'], scope: 'direct_report', description: 'List leave requests' },
  { id: 'leave.requests.create', method: 'POST', path: '/api/v1/leave/requests', permission: 'leave:self:request', scope: 'self', description: 'Submit leave request with balance hold' },
  { id: 'leave.requests.cancel', method: 'POST', path: '/api/v1/leave/requests/:id/cancel', permission: 'leave:self:cancel', scope: 'self', description: 'Cancel own leave request and release hold' },
  { id: 'leave.requests.decide', method: 'POST', path: '/api/v1/leave/requests/:id/decide', permission: ['leave:direct_report:approve', 'leave:hr:approve'], scope: 'direct_report', description: 'Approve or reject leave request step' },

  // Salary & Payroll (strictly payroll_specialist; payslip self also allowed for employee)
  { id: 'salary.components.list', method: 'GET', path: '/api/v1/salary/components', permission: 'salary:read', scope: 'any', description: 'List salary components' },
  { id: 'salary.components.create', method: 'POST', path: '/api/v1/salary/components', permission: 'salary:write', scope: 'any', description: 'Create salary component' },
  { id: 'salary.employee.get', method: 'GET', path: '/api/v1/salary/employees/:employeeId', permission: 'salary:read', scope: 'any', description: 'View employee salary structure (audited)' },
  { id: 'salary.employee.set', method: 'POST', path: '/api/v1/salary/employees/:employeeId', permission: 'salary:write', scope: 'any', description: 'Set effective-dated salary structure' },
  { id: 'payroll.rulesets.list', method: 'GET', path: '/api/v1/payroll/rule-sets', permission: 'payroll:ruleset:manage', scope: 'any', description: 'List payroll rule sets' },
  { id: 'payroll.rulesets.create', method: 'POST', path: '/api/v1/payroll/rule-sets', permission: 'payroll:ruleset:manage', scope: 'any', description: 'Create versioned payroll rule set' },
  { id: 'payroll.periods.list', method: 'GET', path: '/api/v1/payroll/periods', permission: 'payroll:period:manage', scope: 'any', description: 'List payroll periods' },
  { id: 'payroll.periods.create', method: 'POST', path: '/api/v1/payroll/periods', permission: 'payroll:period:manage', scope: 'any', description: 'Create payroll period' },
  { id: 'payroll.periods.lock', method: 'POST', path: '/api/v1/payroll/periods/:id/lock', permission: 'payroll:period:manage', scope: 'any', description: 'Lock payroll period and attendance days' },
  { id: 'payroll.runs.list', method: 'GET', path: '/api/v1/payroll/runs', permission: 'payroll:run:manage', scope: 'any', description: 'List payroll runs' },
  { id: 'payroll.runs.get', method: 'GET', path: '/api/v1/payroll/runs/:id', permission: 'payroll:run:manage', scope: 'any', description: 'Get payroll run summary and entries' },
  { id: 'payroll.runs.create', method: 'POST', path: '/api/v1/payroll/runs', permission: 'payroll:run:manage', scope: 'any', description: 'Idempotently create DRAFT payroll run for locked period' },
  { id: 'payroll.runs.calculate', method: 'POST', path: '/api/v1/payroll/runs/:id/calculate', permission: 'payroll:run:calculate', scope: 'any', description: 'Run two-tx payroll calculation via Python engine' },
  { id: 'payroll.runs.approve', method: 'POST', path: '/api/v1/payroll/runs/:id/approve', permission: 'payroll:run:approve', scope: 'any', description: 'Maker-checker approve payroll run' },
  { id: 'payroll.runs.finalize', method: 'POST', path: '/api/v1/payroll/runs/:id/finalize', permission: 'payroll:run:finalize', scope: 'any', description: 'Finalize payroll run and issue immutable payslips' },
  { id: 'payroll.runs.cancel', method: 'POST', path: '/api/v1/payroll/runs/:id/cancel', permission: 'payroll:run:manage', scope: 'any', description: 'Cancel non-finalized payroll run' },
  { id: 'payroll.runs.verify', method: 'GET', path: '/api/v1/payroll/runs/:id/verify', permission: 'payroll:run:manage', scope: 'any', description: 'Recompute from stored snapshot and verify calc_hash' },
  { id: 'payroll.adjustments.list', method: 'GET', path: '/api/v1/payroll/adjustments', permission: 'payroll:adjustment:write', scope: 'any', description: 'List payroll adjustments' },
  { id: 'payroll.adjustments.create', method: 'POST', path: '/api/v1/payroll/adjustments', permission: 'payroll:adjustment:write', scope: 'any', description: 'Create signed payroll adjustment for next period' },

  // Payslips & Bank Exports
  { id: 'payslips.list', method: 'GET', path: '/api/v1/payslips', permission: ['payslip:self:read', 'payslip:all:read'], scope: 'self', description: 'List payslips (own or all for payroll_specialist)' },
  { id: 'payslips.get', method: 'GET', path: '/api/v1/payslips/:id', permission: ['payslip:self:read', 'payslip:all:read'], scope: 'self', description: 'View immutable payslip (audited)' },
  { id: 'exports.bank.create', method: 'POST', path: '/api/v1/exports/bank/:runId', permission: 'export:bank:run', scope: 'any', description: 'Generate idempotent MOCKBANK v1 export batch' },
  { id: 'exports.bank.download', method: 'GET', path: '/api/v1/exports/bank/:runId/download', permission: 'export:bank:run', scope: 'any', description: 'Get 60s presigned download URL for MOCKBANK v1 CSV (audited)' },

  // Performance Reviews
  { id: 'performance.cycles.list', method: 'GET', path: '/api/v1/performance/cycles', permission: ['review:self:read', 'review:direct_report:read', 'review:all:read'], scope: 'any', description: 'List review cycles' },
  { id: 'performance.cycles.create', method: 'POST', path: '/api/v1/performance/cycles', permission: 'review:cycle:manage', scope: 'any', description: 'Create review cycle' },
  { id: 'performance.cycles.transition', method: 'POST', path: '/api/v1/performance/cycles/:id/transition', permission: 'review:cycle:manage', scope: 'any', description: 'Transition review cycle status' },
  { id: 'performance.reviews.list', method: 'GET', path: '/api/v1/performance/reviews', permission: ['review:self:read', 'review:direct_report:read', 'review:all:read'], scope: 'direct_report', description: 'List reviews scoped by role (audited)' },
  { id: 'performance.reviews.self', method: 'POST', path: '/api/v1/performance/reviews/:id/self', permission: 'review:self:submit', scope: 'self', description: 'Submit self review' },
  { id: 'performance.reviews.manager', method: 'POST', path: '/api/v1/performance/reviews/:id/manager', permission: 'review:direct_report:submit', scope: 'direct_report', description: 'Submit manager review' },
  { id: 'performance.reviews.finalize', method: 'POST', path: '/api/v1/performance/reviews/:id/finalize', permission: ['review:direct_report:submit', 'review:cycle:manage'], scope: 'direct_report', description: 'Finalize review and reveal manager rating' },

  // Documents
  { id: 'documents.list', method: 'GET', path: '/api/v1/documents', permission: ['document:self:read', 'document:all:read'], scope: 'self', description: 'List document metadata' },
  { id: 'documents.upload', method: 'POST', path: '/api/v1/documents', permission: ['document:self:upload', 'document:all:write'], scope: 'self', description: 'Upload synthetic pdf/png/jpg document <= 5MB' },
  { id: 'documents.download_url', method: 'GET', path: '/api/v1/documents/:id/download-url', permission: ['document:self:read', 'document:all:read'], scope: 'self', description: 'Issue 60s presigned URL for document download (audited)' },

  // Analytics
  { id: 'analytics.overview', method: 'GET', path: '/api/v1/analytics/overview', permission: ['analytics:team:read', 'analytics:org:read'], scope: 'direct_report', description: 'Compute workforce analytics via stateless Python service' },

  // Admin, Audit & Jobs
  { id: 'admin.users.list', method: 'GET', path: '/api/v1/admin/users', permission: 'admin:users:read', scope: 'any', description: 'List users and their roles' },
  { id: 'admin.users.roles', method: 'PUT', path: '/api/v1/admin/users/:id/roles', permission: 'admin:users:write', scope: 'any', description: 'Replace user roles and revoke active sessions' },
  { id: 'admin.config.get', method: 'GET', path: '/api/v1/admin/config', permission: 'admin:config:manage', scope: 'any', description: 'Read system configuration' },
  { id: 'admin.config.put', method: 'PUT', path: '/api/v1/admin/config/:key', permission: 'admin:config:manage', scope: 'any', description: 'Update system configuration' },
  { id: 'audit.logs.list', method: 'GET', path: '/api/v1/audit/logs', permission: 'audit:read', scope: 'any', description: 'Query immutable audit_log' },
  { id: 'audit.access.list', method: 'GET', path: '/api/v1/audit/access-logs', permission: 'audit:read', scope: 'any', description: 'Query immutable audit_access_log' },
  { id: 'jobs.runs.list', method: 'GET', path: '/api/v1/jobs/runs', permission: 'jobs:read', scope: 'any', description: 'List scheduled job execution runs' },
  { id: 'jobs.runs.trigger', method: 'POST', path: '/api/v1/jobs/trigger/:jobName', permission: 'jobs:replay', scope: 'any', description: 'Manually trigger an idempotent scheduled job' },
  { id: 'jobs.outbox.dead_letter', method: 'GET', path: '/api/v1/jobs/outbox/dead-letter', permission: 'jobs:read', scope: 'any', description: 'List dead-letter outbox messages' },
  { id: 'jobs.outbox.replay', method: 'POST', path: '/api/v1/jobs/outbox/:id/replay', permission: 'jobs:replay', scope: 'any', description: 'Replay dead-letter outbox message' },
];

export function getPermissionsForRoles(roles: readonly Role[]): Set<Permission> {
  const perms = new Set<Permission>();
  for (const role of roles) {
    const list = ROLE_PERMISSIONS[role];
    if (list) {
      for (const p of list) perms.add(p);
    }
  }
  return perms;
}

export function hasAnyPermission(userPerms: Set<Permission>, required: Permission | Permission[] | null): boolean {
  if (required === null) return true;
  if (Array.isArray(required)) {
    return required.some((p) => userPerms.has(p));
  }
  return userPerms.has(required);
}
