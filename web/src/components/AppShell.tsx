'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BarChart3,
  Briefcase,
  CalendarDays,
  Clock,
  FileText,
  Home,
  Info,
  Lock,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { canAccessRoute } from '@/lib/route-guard';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  requiredPerm?: string;
  anyPerms?: string[];
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'My workspace',
    items: [
      { href: '/', label: 'Today', icon: Home },
      { href: '/attendance', label: 'Attendance', icon: Clock, requiredPerm: 'attendance:self:read' },
      { href: '/leave', label: 'Time off', icon: CalendarDays, requiredPerm: 'leave:self:read' },
      { href: '/payslips', label: 'Payslips', icon: FileText, requiredPerm: 'payslip:self:read' },
      { href: '/performance', label: 'Reviews', icon: Briefcase, requiredPerm: 'review:self:read' },
    ],
  },
  {
    title: 'Team',
    items: [
      {
        href: '/manager',
        label: 'Approvals & team',
        icon: ShieldCheck,
        anyPerms: ['leave:direct_report:approve', 'attendance:direct_report:approve'],
      },
    ],
  },
  {
    title: 'People & pay',
    items: [
      {
        href: '/hr',
        label: 'People directory',
        icon: Users,
        anyPerms: ['employee:all:write', 'employee:all:read'],
      },
      {
        href: '/payroll',
        label: 'Payroll',
        icon: Wallet,
        anyPerms: ['payroll:run:manage', 'payroll:period:manage'],
      },
      {
        href: '/analytics',
        label: 'Workforce insights',
        icon: BarChart3,
        anyPerms: ['analytics:team:read', 'analytics:org:read'],
      },
    ],
  },
  {
    title: 'Administration',
    items: [
      {
        href: '/admin',
        label: 'Access & system',
        icon: Settings,
        anyPerms: ['admin:users:read', 'audit:read', 'jobs:read'],
      },
    ],
  },
];

const ROLE_SUMMARIES: Record<string, { label: string; scope: string }> = {
  employee: { label: 'Employee', scope: 'Own hours, time off, payslips, and reviews' },
  manager: { label: 'Manager', scope: 'Approve team requests and view team attendance (no salary)' },
  hr_officer: { label: 'HR officer', scope: 'People directory, onboarding, reviews, and documents (no salary)' },
  payroll_specialist: { label: 'Payroll specialist', scope: 'Salary setup, pay runs, payslips, and bank export' },
  administrator: { label: 'Administrator', scope: 'User roles, audit history, and background jobs (no salary)' },
};

function initialsOf(first?: string, last?: string): string {
  return `${first?.[0] ?? 'P'}${last?.[0] ?? 'C'}`.toUpperCase();
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { me, loading, logout, hasPermission } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [roleInfoOpen, setRoleInfoOpen] = useState(false);

  const routeAllowed = me ? canAccessRoute(pathname, me.user.permissions) : false;

  useEffect(() => {
    if (pathname === '/login') return;
    if (!loading && !me) {
      router.replace('/login');
    } else if (!loading && me && !routeAllowed) {
      router.replace('/');
    }
  }, [loading, me, pathname, routeAllowed, router]);

  if (pathname === '/login') {
    return <>{children}</>;
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg text-sm text-muted">
        Loading workspace...
      </div>
    );
  }

  if (!me) {
    return null;
  }

  const isVisible = (item: NavItem) => {
    if (item.requiredPerm) return hasPermission(item.requiredPerm);
    if (item.anyPerms) return item.anyPerms.some((p) => hasPermission(p));
    return true;
  };

  const visibleGroups = NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter(isVisible),
  })).filter((g) => g.items.length > 0);

  const primaryRole =
    me.user.roles.find((r) => r !== 'employee') ?? me.user.roles[0] ?? 'employee';
  const roleSummary = ROLE_SUMMARIES[primaryRole] ?? {
    label: primaryRole.replace(/_/g, ' '),
    scope: 'Standard workspace access',
  };

  const navContent = (
    <div className="flex h-full flex-col justify-between p-4">
      <nav aria-label="Main navigation" className="space-y-6">
        {visibleGroups.map((group) => (
          <div key={group.title}>
            <div className="mb-2 px-2.5 text-xs font-medium text-muted">{group.title}</div>
            <div className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setDrawerOpen(false)}
                    className={`flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium transition-colors duration-100 ${
                      active ? 'bg-accent text-white' : 'text-ink hover:bg-bg'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${active ? 'text-white' : 'text-muted'}`}
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="mt-6 rounded-lg border border-line bg-bg p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-ink">{roleSummary.label}</span>
          <button
            type="button"
            aria-label="Explain my role permissions"
            onClick={() => setRoleInfoOpen((v) => !v)}
            className="rounded p-1 text-muted hover:bg-surface hover:text-ink"
          >
            <Info className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        </div>
        <p className="mt-1 text-xs text-muted">{roleSummary.scope}</p>
        {roleInfoOpen && (
          <p className="mt-2 border-t border-line pt-2 text-xs text-muted">
            Roles held: {me.user.roles.map((r) => ROLE_SUMMARIES[r]?.label ?? r).join(', ')}
          </p>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-bg text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:text-white"
      >
        Skip to content
      </a>

      <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-surface px-4 md:px-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Open navigation menu"
            onClick={() => setDrawerOpen(true)}
            className="rounded-lg border border-line p-2 text-ink hover:bg-bg md:hidden"
          >
            <Menu className="h-4 w-4" strokeWidth={1.5} />
          </button>
          <Link href="/" className="flex items-center gap-2 text-base font-medium tracking-tight text-ink">
            <span className="inline-block h-2 w-2 rounded-full bg-accent" aria-hidden="true" />
            <span>PeopleCore</span>
          </Link>
          <span className="rounded-md border border-line bg-bg px-2 py-0.5 text-xs text-muted">
            SANDBOX - synthetic data
          </span>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden text-right sm:block">
            <div className="text-sm font-medium text-ink">
              {me.employee.first_name} {me.employee.last_name}
            </div>
            <div className="text-xs text-muted">{roleSummary.label}</div>
          </div>
          <div
            aria-hidden="true"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-xs font-medium text-white"
          >
            {initialsOf(me.employee.first_name, me.employee.last_name)}
          </div>
          <button
            type="button"
            onClick={async () => {
              await logout();
              router.replace('/login');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-bg"
          >
            <LogOut className="h-3.5 w-3.5 text-muted" strokeWidth={1.5} aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </header>

      <div className="flex">
        <aside className="no-print hidden w-60 shrink-0 border-r border-line bg-surface md:block md:min-h-[calc(100vh-3.5rem)]">
          {navContent}
        </aside>

        {drawerOpen && (
          <div className="no-print fixed inset-0 z-40 flex md:hidden">
            <div className="fixed inset-0 bg-ink/40" onClick={() => setDrawerOpen(false)} />
            <aside className="relative z-50 w-64 bg-surface shadow-md">
              <div className="flex h-14 items-center justify-between border-b border-line px-4">
                <span className="font-medium text-ink">Navigation</span>
                <button
                  type="button"
                  aria-label="Close navigation menu"
                  onClick={() => setDrawerOpen(false)}
                  className="rounded p-1 hover:bg-bg"
                >
                  <X className="h-4 w-4" strokeWidth={1.5} />
                </button>
              </div>
              {navContent}
            </aside>
          </div>
        )}

        <main id="main-content" className="min-w-0 flex-1 p-4 md:p-8">
          <div className="mx-auto max-w-[1120px]">
            {routeAllowed ? (
              children
            ) : (
              <div className="rounded-xl border border-line bg-surface p-8 text-center">
                <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-bg text-muted">
                  <Lock className="h-5 w-5" strokeWidth={1.5} />
                </div>
                <h1 className="text-lg font-medium text-ink">This page is outside your current role</h1>
                <p className="mt-1 text-sm text-muted">
                  You are signed in as {roleSummary.label}. Taking you back to your workspace home.
                </p>
                <div className="mt-4">
                  <Link
                    href="/"
                    className="inline-block rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
                  >
                    Go to Today
                  </Link>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
