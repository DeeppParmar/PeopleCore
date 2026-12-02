#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const permsModule = await import(pathToFileURL(path.join(rootDir, 'api', 'dist', 'security', 'permissions.js')).href);
const { ROLES, ROLE_PERMISSIONS, ROUTE_REGISTRY, getPermissionsForRoles, hasAnyPermission } = permsModule;

const lines = [
  '# PeopleCore RBAC & Route Permission Matrix',
  '',
  '> Generated automatically from `api/src/security/permissions.ts` via `scripts/gen-rbac.mjs`. Do not edit by hand.',
  '',
  '## 1. Role Least-Privilege Summary',
  '',
  '| Role | Granted Permissions | Explicit Exclusions |',
  '|---|---|---|',
  `| \`employee\` | ${ROLE_PERMISSIONS.employee.length} permissions (self profile, attendance, leave, own payslips, own review, own docs) | Other employees' data, approvals, payroll runs, admin |`,
  `| \`manager\` | Direct reports' attendance, leave, corrections, reviews; team analytics | **NO salary**, **NO payslips**, **NO HR master edits** |`,
  `| \`hr_officer\` | Employee master data, lifecycle, org, shifts, holidays, HR leave/correction step, reviews, docs | **NO salary**, **NO payslips**, **NO bank export** |`,
  `| \`payroll_specialist\` | Salary structures, rule sets, payroll periods/runs/verify, adjustments, all payslips, bank export | **NO documents**, **NO reviews**, **NO admin config** |`,
  `| \`administrator\` | Users/roles, system config, audit logs, job runs/replay | **NO salary**, **NO payslips**, **NO reviews**, **NO documents** |`,
  '',
  '## 2. Route Registry Matrix',
  '',
  '| Route ID | Method | Path | Scope | Unauth | ' + ROLES.join(' | ') + ' |',
  '|---|---|---|---|---|' + ROLES.map(() => '---').join('|') + '|',
];

for (const route of ROUTE_REGISTRY) {
  const unauth = route.permission === null ? 'ALLOW' : '401';
  const roleCells = ROLES.map((role) => {
    if (route.permission === null) return 'ALLOW';
    const perms = getPermissionsForRoles([role]);
    return hasAnyPermission(perms, route.permission) ? 'ALLOW' : '403';
  });
  lines.push(
    `| \`${route.id}\` | \`${route.method}\` | \`${route.path}\` | \`${route.scope}\` | ${unauth} | ${roleCells.join(' | ')} |`
  );
}

lines.push('');
const outPath = path.join(rootDir, 'docs', 'RBAC.md');
fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
console.log(`Generated ${outPath} (${ROUTE_REGISTRY.length} routes x ${ROLES.length} roles).`);
