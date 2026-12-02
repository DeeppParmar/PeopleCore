import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React from 'react';
import { formatDisplayDate, formatMoneyUsd } from '@/lib/format';
import { canAccessRoute } from '@/lib/route-guard';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:3000' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
});

async function main() {
  const { render, screen } = await import('@testing-library/react');
  const { MaskedValue, StatusChip } = await import('./UiPrimitives');

  render(<StatusChip status="APPROVED" />);
  assert.ok(screen.getByText('Approved'), 'StatusChip renders friendly label text');

  render(<MaskedValue value={{ masked: true, label: 'Restricted' }} />);
  assert.ok(screen.getByText('Restricted'), 'MaskedValue renders Restricted');

  assert.strictEqual(formatDisplayDate('2026-12-02', 'Europe/Berlin'), '02 Dec 2026 (Europe/Berlin)');
  assert.strictEqual(formatMoneyUsd('6560.00'), '$6,560.00');

  const employeePerms = ['attendance:self:read', 'leave:self:read', 'payslip:self:read', 'review:self:read'];
  assert.strictEqual(canAccessRoute('/', employeePerms), true);
  assert.strictEqual(canAccessRoute('/attendance', employeePerms), true);
  assert.strictEqual(canAccessRoute('/admin', employeePerms), false);
  assert.strictEqual(canAccessRoute('/payroll', employeePerms), false);
  assert.strictEqual(canAccessRoute('/hr', employeePerms), false);
  assert.strictEqual(canAccessRoute('/manager', employeePerms), false);
  assert.strictEqual(canAccessRoute('/analytics', employeePerms), false);

  const adminPerms = [...employeePerms, 'admin:users:read', 'audit:read', 'jobs:read'];
  assert.strictEqual(canAccessRoute('/admin', adminPerms), true);
  assert.strictEqual(canAccessRoute('/payroll', adminPerms), false);
  assert.strictEqual(canAccessRoute('/hr', adminPerms), false);

  const hrPerms = [...employeePerms, 'employee:all:read', 'employee:all:write', 'analytics:org:read'];
  assert.strictEqual(canAccessRoute('/hr', hrPerms), true);
  assert.strictEqual(canAccessRoute('/analytics', hrPerms), true);
  assert.strictEqual(canAccessRoute('/payroll', hrPerms), false);
  assert.strictEqual(canAccessRoute('/admin', hrPerms), false);

  console.log('Web UI Component & Route Guard Checks: 7/7 passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
