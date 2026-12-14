import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { McpStatus, StudioDatabase, SystemToolsStatus } from '@shared/types';
import { tr, type Lang } from '@shared/i18n';
import { rpc, subscribeEvents } from './api';

export interface McpToolSummary {
  name: string;
  description: string;
}

export interface ToastItem {
  id: string;
  message: string;
  tone: 'ok' | 'info' | 'error';
}

interface StudioContextValue {
  db: StudioDatabase | null;
  tools: SystemToolsStatus | null;
  mcp: McpStatus | null;
  mcpTools: McpToolSummary[];
  loading: boolean;
  error: string | null;
  lang: Lang;
  theme: 'light' | 'dark';
  t: (key: string) => string;
  refresh: () => Promise<void>;
  notify: (message: string, tone?: ToastItem['tone']) => void;
  toggleTheme: () => Promise<void>;
  toggleLang: () => Promise<void>;
  toasts: ToastItem[];
}

const StudioContext = createContext<StudioContextValue | null>(null);

export const StudioProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [db, setDb] = useState<StudioDatabase | null>(null);
  const [tools, setTools] = useState<SystemToolsStatus | null>(null);
  const [mcp, setMcp] = useState<McpStatus | null>(null);
  const [mcpTools, setMcpTools] = useState<McpToolSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, tone: ToastItem['tone'] = 'ok') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3400);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const payload = await rpc<{
        db: StudioDatabase;
        tools: SystemToolsStatus;
        mcp: McpStatus;
        mcpTools: McpToolSummary[];
      }>('studio.getState');
      setDb(payload.db);
      setTools(payload.tools);
      setMcp(payload.mcp);
      setMcpTools(payload.mcpTools || []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const unsub = subscribeEvents((evt) => {
      if (evt.type === 'db-changed') {
        void refresh();
      } else if (evt.type === 'mcp-changed') {
        setMcp(evt.payload as McpStatus);
      } else if (evt.type === 'toast') {
        const p = evt.payload as { message?: string; tone?: ToastItem['tone'] } | null;
        if (p?.message) {
          notify(p.message, p.tone || 'ok');
        }
      }
    });
    return unsub;
  }, [refresh, notify]);

  const theme = db?.settings.theme ?? 'light';
  const lang: Lang = db?.settings.language ?? 'th';

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const toggleTheme = useCallback(async () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    await rpc('settings.update', { theme: next });
    await refresh();
  }, [theme, refresh]);

  const toggleLang = useCallback(async () => {
    const next = lang === 'th' ? 'en' : 'th';
    await rpc('settings.update', { language: next });
    await refresh();
  }, [lang, refresh]);

  const t = useCallback((key: string) => tr(lang, key), [lang]);

  return (
    <StudioContext.Provider
      value={{
        db,
        tools,
        mcp,
        mcpTools,
        loading,
        error,
        lang,
        theme,
        t,
        refresh,
        notify,
        toggleTheme,
        toggleLang,
        toasts,
      }}
    >
      {children}
    </StudioContext.Provider>
  );
};

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) {
    throw new Error('useStudio must be used inside StudioProvider');
  }
  return ctx;
}
