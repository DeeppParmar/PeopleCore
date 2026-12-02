'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiFetch, clearStoredTokens, getStoredTokens, setStoredTokens } from './api';

export interface MeResponse {
  user: {
    id: string;
    employeeId: string;
    email: string;
    roles: string[];
    permissions: string[];
    directReportCount: number;
  };
  employee: {
    id: string;
    employee_code: string;
    first_name: string;
    last_name: string;
    email: string;
    job_title: string;
    status: string;
    department_name: string | null;
    location_name: string | null;
    location_timezone: string | null;
    hire_date?: string;
  };
}

interface AuthContextValue {
  me: MeResponse | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (perm: string) => boolean;
  refreshMe: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshMe = useCallback(async () => {
    const { accessToken } = getStoredTokens();
    if (!accessToken) {
      setMe(null);
      setLoading(false);
      return;
    }
    try {
      const data = await apiFetch<MeResponse>('/me');
      setMe(data);
    } catch {
      clearStoredTokens();
      queryClient.clear();
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, [queryClient]);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  const login = useCallback(
    async (email: string, password: string) => {
      // Clear any previous user's cached state before signing in
      queryClient.clear();
      setMe(null);
      const data = await apiFetch<{ accessToken: string; refreshToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setStoredTokens(data.accessToken, data.refreshToken);
      await refreshMe();
    },
    [queryClient, refreshMe]
  );

  const logout = useCallback(async () => {
    const { refreshToken } = getStoredTokens();
    try {
      await apiFetch('/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken }) });
    } catch {
      // ignore logout error
    }
    clearStoredTokens();
    queryClient.clear();
    setMe(null);
  }, [queryClient]);

  const hasPermission = useCallback(
    (perm: string) => Boolean(me?.user.permissions.includes(perm)),
    [me]
  );

  return (
    <AuthContext.Provider value={{ me, loading, login, logout, hasPermission, refreshMe }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
