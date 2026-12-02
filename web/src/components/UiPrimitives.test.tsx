import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MaskedValue, StatusChip } from './UiPrimitives';
import { formatDisplayDate, formatMoneyUsd } from '@/lib/format';
import { canAccessRoute } from '@/lib/route-guard';

describe('UI Primitives & Formatting', () => {
  it('renders StatusChip with text alongside icon', () => {
    render(<StatusChip status="APPROVED" />);
    expect(screen.getByText('Approved')).toBeDefined();
  });

  it('renders Restricted badge for masked fields', () => {
    render(<MaskedValue value={{ masked: true, label: 'Restricted' }} />);
    expect(screen.getByText('Restricted')).toBeDefined();
  });

  it('formats dates as DD MMM YYYY with timezone and USD amounts cleanly', () => {
    expect(formatDisplayDate('2026-12-02', 'Europe/Berlin')).toBe('02 Dec 2026 (Europe/Berlin)');
    expect(formatMoneyUsd('6560.00')).toBe('$6,560.00');
  });

  it('enforces least-privilege frontend route guards per role', () => {
    const employeePerms = ['attendance:self:read', 'leave:self:read', 'payslip:self:read', 'review:self:read'];
    expect(canAccessRoute('/', employeePerms)).toBe(true);
    expect(canAccessRoute('/attendance', employeePerms)).toBe(true);
    expect(canAccessRoute('/admin', employeePerms)).toBe(false);
    expect(canAccessRoute('/payroll', employeePerms)).toBe(false);
    expect(canAccessRoute('/hr', employeePerms)).toBe(false);
    expect(canAccessRoute('/manager', employeePerms)).toBe(false);
    expect(canAccessRoute('/analytics', employeePerms)).toBe(false);

    const adminPerms = [...employeePerms, 'admin:users:read', 'audit:read', 'jobs:read'];
    expect(canAccessRoute('/admin', adminPerms)).toBe(true);
    expect(canAccessRoute('/payroll', adminPerms)).toBe(false);
    expect(canAccessRoute('/hr', adminPerms)).toBe(false);

    const hrPerms = [...employeePerms, 'employee:all:read', 'employee:all:write', 'analytics:org:read'];
    expect(canAccessRoute('/hr', hrPerms)).toBe(true);
    expect(canAccessRoute('/analytics', hrPerms)).toBe(true);
    expect(canAccessRoute('/payroll', hrPerms)).toBe(false);
    expect(canAccessRoute('/admin', hrPerms)).toBe(false);
  });
});
