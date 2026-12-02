'use client';

import React, { createContext, useCallback, useContext, useState } from 'react';
import { AlertCircle, Check, Copy, X } from 'lucide-react';
import { ApiError } from './api';

interface ToastItem {
  id: string;
  kind: 'error' | 'success';
  message: string;
  requestId?: string;
}

interface ToastContextValue {
  showError: (err: unknown) => void;
  showSuccess: (message: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showError = useCallback((err: unknown) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    if (err instanceof ApiError) {
      setToasts((prev) => [...prev, { id, kind: 'error', message: err.message, requestId: err.requestId }]);
    } else if (err instanceof Error) {
      setToasts((prev) => [...prev, { id, kind: 'error', message: err.message }]);
    } else {
      setToasts((prev) => [...prev, { id, kind: 'error', message: 'An unexpected error occurred' }]);
    }
  }, []);

  const showSuccess = useCallback((message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, kind: 'success', message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  return (
    <ToastContext.Provider value={{ showError, showSuccess }}>
      {children}
      <div
        aria-live="assertive"
        className="no-print fixed bottom-4 right-4 z-50 flex max-w-md flex-col gap-2"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role="alert"
            className={`flex items-start gap-3 rounded-lg border bg-surface p-3 shadow-md ${
              t.kind === 'error' ? 'border-danger text-ink' : 'border-ok text-ink'
            }`}
          >
            <AlertCircle className={`mt-0.5 h-4 w-4 shrink-0 ${t.kind === 'error' ? 'text-danger' : 'text-ok'}`} />
            <div className="flex-1 text-sm">
              <p className="font-medium">{t.message}</p>
              {t.requestId && (
                <div className="mt-1 flex items-center gap-2 text-xs text-muted tabular-nums">
                  <span>Request ID: {t.requestId}</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(t.requestId || '');
                      setCopiedId(t.id);
                      setTimeout(() => setCopiedId(null), 1500);
                    }}
                    className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-0.5 text-xs hover:bg-bg"
                  >
                    {copiedId === t.id ? <Check className="h-3 w-3 text-ok" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedId === t.id ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => dismiss(t.id)}
              className="rounded p-1 text-muted hover:bg-bg hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
