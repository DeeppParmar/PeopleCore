'use client';

export const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly requestId: string;

  constructor(status: number, code: string, message: string, requestId: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

const TOKEN_KEY = 'peoplecore_access_token';
const REFRESH_KEY = 'peoplecore_refresh_token';

export function getStoredTokens(): { accessToken: string | null; refreshToken: string | null } {
  if (typeof window === 'undefined') return { accessToken: null, refreshToken: null };
  return {
    accessToken: localStorage.getItem(TOKEN_KEY),
    refreshToken: localStorage.getItem(REFRESH_KEY),
  };
}

export function setStoredTokens(accessToken: string, refreshToken: string): void {
  localStorage.setItem(TOKEN_KEY, accessToken);
  localStorage.setItem(REFRESH_KEY, refreshToken);
}

export function clearStoredTokens(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_KEY);
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { idempotencyKey?: string } = {}
): Promise<T> {
  const { accessToken, refreshToken } = getStoredTokens();
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  if (accessToken) {
    headers.set('authorization', `Bearer ${accessToken}`);
  }
  if (options.idempotencyKey) {
    headers.set('idempotency-key', options.idempotencyKey);
  }

  let res = await fetch(`${API_BASE}${path}`, { ...options, headers });

  if (res.status === 401 && refreshToken && !path.startsWith('/auth/')) {
    const refreshRes = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (refreshRes.ok) {
      const refData = (await refreshRes.json()) as { accessToken: string; refreshToken: string };
      setStoredTokens(refData.accessToken, refData.refreshToken);
      headers.set('authorization', `Bearer ${refData.accessToken}`);
      res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    } else {
      clearStoredTokens();
    }
  }

  if (!res.ok) {
    let code = 'HTTP_ERROR';
    let message = `Request failed (${res.status})`;
    let requestId = res.headers.get('x-request-id') || 'unknown';
    try {
      const body = (await res.json()) as { error?: { code?: string; message?: string; requestId?: string } };
      if (body?.error) {
        code = body.error.code || code;
        message = body.error.message || message;
        requestId = body.error.requestId || requestId;
      }
    } catch {
      // ignore non-json
    }
    throw new ApiError(res.status, code, message, requestId);
  }

  return (await res.json()) as T;
}
