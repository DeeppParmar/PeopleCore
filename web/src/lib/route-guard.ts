export function canAccessRoute(pathname: string, permissions: readonly string[]): boolean {
  const perms = new Set(permissions);
  const hasAny = (list: string[]) => list.some((p) => perms.has(p));

  if (pathname === '/' || pathname === '/login') return true;
  if (pathname.startsWith('/attendance')) return perms.has('attendance:self:read');
  if (pathname.startsWith('/leave')) return perms.has('leave:self:read');
  if (pathname.startsWith('/payslips')) return hasAny(['payslip:self:read', 'payslip:all:read']);
  if (pathname.startsWith('/performance')) {
    return hasAny(['review:self:read', 'review:direct_report:read', 'review:all:read']);
  }
  if (pathname.startsWith('/manager')) {
    return hasAny(['leave:direct_report:approve', 'attendance:direct_report:approve']);
  }
  if (pathname.startsWith('/hr')) {
    return hasAny(['employee:all:write', 'employee:all:read']);
  }
  if (pathname.startsWith('/payroll')) {
    return hasAny(['payroll:run:manage', 'payroll:period:manage']);
  }
  if (pathname.startsWith('/analytics')) {
    return hasAny(['analytics:team:read', 'analytics:org:read']);
  }
  if (pathname.startsWith('/admin')) {
    return hasAny(['admin:users:read', 'audit:read', 'jobs:read']);
  }
  return true;
}
