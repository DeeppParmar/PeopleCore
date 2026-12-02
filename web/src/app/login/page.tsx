'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useAuth } from '@/lib/auth-context';
import { usePageTitle } from '@/lib/format';
import { useToast } from '@/lib/toast-context';

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});
type LoginForm = z.infer<typeof loginSchema>;

const DEMO_ACCOUNTS = [
  { role: 'Employee', name: 'Hannah Mueller', email: 'employee@peoplecore.local', desc: 'Hours, leave, own payslips' },
  { role: 'Manager', name: 'Rohan Sharma', email: 'manager@peoplecore.local', desc: 'Approve team leave & hours' },
  { role: 'HR officer', name: 'Ananya Kulkarni', email: 'hr@peoplecore.local', desc: 'Staff directory, onboarding, reviews' },
  { role: 'Payroll maker', name: 'Vikram Nair', email: 'payroll1@peoplecore.local', desc: 'Prepare & calculate pay runs' },
  { role: 'Payroll approver', name: 'Clara Fischer', email: 'payroll2@peoplecore.local', desc: 'Second-person pay approval' },
  { role: 'Administrator', name: 'Tobias Weber', email: 'admin@peoplecore.local', desc: 'Roles, audit logs, system jobs' },
];

export default function LoginPage() {
  usePageTitle('Sign in');
  const { login } = useAuth();
  const { showError } = useToast();
  const router = useRouter();
  const [pending, setPending] = useState(false);

  const {
    register,
    handleSubmit,
    setValue,
    setFocus,
    formState: { errors },
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: 'employee@peoplecore.local', password: 'PeopleCore!2026' },
  });

  const onSubmit = async (values: LoginForm) => {
    setPending(true);
    try {
      await login(values.email, values.password);
      router.replace('/');
    } catch (err) {
      showError(err);
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg p-4">
      <div className="grid w-full max-w-3xl gap-6 md:grid-cols-12">
        <section className="rounded-xl border border-line bg-surface p-6 md:col-span-6">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h1 className="text-xl font-medium text-ink">Sign in to PeopleCore</h1>
            <span className="rounded-md border border-line bg-bg px-2 py-0.5 text-xs text-muted">
              SANDBOX - synthetic data
            </span>
          </div>
          <p className="mb-6 text-sm text-muted">
            Sign in with a sandbox account to check attendance, request time off, approve requests, or run payroll.
          </p>

          <form
            onSubmit={handleSubmit(onSubmit, () => {
              if (errors.email) setFocus('email');
              else if (errors.password) setFocus('password');
            })}
            className="space-y-4"
            noValidate
          >
            <div>
              <label htmlFor="login-email" className="block text-sm font-medium text-ink">
                Email address
              </label>
              <input
                id="login-email"
                type="email"
                aria-describedby={errors.email ? 'login-email-err' : undefined}
                {...register('email')}
                className="mt-1 block w-full rounded-lg border border-line bg-surface px-3 py-2 text-base text-ink"
              />
              {errors.email && (
                <p id="login-email-err" className="mt-1 text-xs text-danger">
                  {errors.email.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="login-password" className="block text-sm font-medium text-ink">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                aria-describedby={errors.password ? 'login-password-err' : undefined}
                {...register('password')}
                className="mt-1 block w-full rounded-lg border border-line bg-surface px-3 py-2 text-base text-ink"
              />
              {errors.password && (
                <p id="login-password-err" className="mt-1 text-xs text-danger">
                  {errors.password.message}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={pending}
              className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {pending ? 'Signing in...' : 'Sign in'}
            </button>
          </form>
        </section>

        <section className="rounded-xl border border-line bg-surface p-6 md:col-span-6">
          <h2 className="text-base font-medium text-ink">Choose a demo role</h2>
          <p className="mt-1 text-xs text-muted">
            Click any person below to fill their email (password: PeopleCore!2026)
          </p>
          <div className="mt-4 space-y-2">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                onClick={() => {
                  setValue('email', acc.email);
                  setValue('password', 'PeopleCore!2026');
                }}
                className="flex w-full items-center justify-between rounded-lg border border-line bg-bg px-3 py-2 text-left transition-colors hover:border-accent"
              >
                <div>
                  <div className="text-sm font-medium text-ink">{acc.role}</div>
                  <div className="text-xs text-muted">{acc.desc}</div>
                </div>
                <span className="text-xs text-muted">{acc.name}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
