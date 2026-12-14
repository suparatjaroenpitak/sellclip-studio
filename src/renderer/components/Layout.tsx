import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  CheckCircle2,
  Clapperboard,
  Droplet,
  Film,
  History,
  LayoutDashboard,
  Megaphone,
  Moon,
  Music2,
  Package,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Scissors,
  Settings,
  ShoppingBag,
  Sparkles,
  Store,
  Sun,
  UserRound,
  UsersRound,
  Zap,
} from 'lucide-react';
import { clsx } from 'clsx';
import { useStudio } from '@renderer/lib/store';
import { BrandLogo } from './BrandLogo';

interface NavGroup {
  groupTh: string;
  groupEn: string;
  items: Array<{
    to: string;
    labelTh: string;
    labelEn: string;
    icon: React.ReactNode;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    groupTh: 'สร้าง',
    groupEn: 'Create',
    items: [
      { to: '/automation', labelTh: 'โหมด Automation', labelEn: 'Automation', icon: <Zap className="h-4 w-4 text-emerald-500" /> },
      { to: '/create', labelTh: 'สร้างวิดีโอ', labelEn: 'Create Video', icon: <Clapperboard className="h-4 w-4" /> },
      { to: '/library', labelTh: 'คลังวิดีโอ', labelEn: 'Video Library', icon: <Film className="h-4 w-4" /> },
      { to: '/history', labelTh: 'ประวัติการสร้าง', labelEn: 'History', icon: <History className="h-4 w-4" /> },
    ],
  },
  {
    groupTh: 'สินค้า',
    groupEn: 'Products',
    items: [
      { to: '/market', labelTh: 'ตลาดสินค้า', labelEn: 'Market', icon: <Store className="h-4 w-4" /> },
      { to: '/products', labelTh: 'คลังสินค้าของฉัน', labelEn: 'My Products', icon: <Package className="h-4 w-4" /> },
    ],
  },
  {
    groupTh: 'ครีเอทีฟ',
    groupEn: 'Creative',
    items: [
      { to: '/presenters', labelTh: 'คลังพรีเซนเตอร์', labelEn: 'Presenters', icon: <UsersRound className="h-4 w-4" /> },
      { to: '/styles', labelTh: 'สไตล์', labelEn: 'Styles', icon: <Palette className="h-4 w-4" /> },
      { to: '/watermarks', labelTh: 'ลายน้ำ', labelEn: 'Watermarks', icon: <Droplet className="h-4 w-4" /> },
      { to: '/editing', labelTh: 'AI ตัดต่อ', labelEn: 'AI Editor', icon: <Scissors className="h-4 w-4" /> },
    ],
  },
  {
    groupTh: 'เผยแพร่',
    groupEn: 'Publish',
    items: [
      { to: '/post/tiktok', labelTh: 'โพสต์ TikTok', labelEn: 'Post TikTok', icon: <Music2 className="h-4 w-4" /> },
      { to: '/post/facebook', labelTh: 'โพสต์ Facebook', labelEn: 'Post Facebook', icon: <Megaphone className="h-4 w-4" /> },
      { to: '/post/shopee', labelTh: 'โพสต์ Shopee', labelEn: 'Post Shopee', icon: <ShoppingBag className="h-4 w-4" /> },
    ],
  },
  {
    groupTh: 'ตั้งค่า',
    groupEn: 'Settings',
    items: [
      { to: '/accounts', labelTh: 'บัญชีของฉัน', labelEn: 'Accounts', icon: <UserRound className="h-4 w-4" /> },
      { to: '/llm', labelTh: 'LLM', labelEn: 'LLM', icon: <Sparkles className="h-4 w-4" /> },
      { to: '/mcp', labelTh: 'เชื่อมต่อ AI (MCP)', labelEn: 'AI Connect (MCP)', icon: <Plug className="h-4 w-4" /> },
      { to: '/settings', labelTh: 'ตั้งค่าทั่วไป', labelEn: 'Settings', icon: <Settings className="h-4 w-4" /> },
    ],
  },
];

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { db, tools, mcp, lang, theme, t, toggleTheme, toggleLang, toasts } = useStudio();
  const [collapsed, setCollapsed] = useState(false);
  const navigate = useNavigate();
  const isTh = lang === 'th';

  const runningGens = db?.generations.filter((g) => g.status === 'running').length ?? 0;

  return (
    <div className="flex h-screen overflow-hidden bg-[var(--studio-bg)] text-[var(--studio-ink)]">
      {/* Studio Sidebar */}
      <aside
        className={clsx(
          'flex shrink-0 flex-col border-r border-[var(--studio-border)] bg-[var(--studio-surface)] transition-all duration-200',
          collapsed ? 'w-[70px]' : 'w-[244px]',
        )}
      >
        {/* Top Brand + Version + Guide Pill */}
        <div className="flex h-14 items-center justify-between border-b border-[var(--studio-border)] px-3">
          <div className="flex items-center gap-2 overflow-hidden">
            <button
              onClick={() => navigate('/')}
              className="flex items-center gap-2 text-left cursor-pointer"
              title="Dashboard"
            >
              <BrandLogo size={28} />
              {!collapsed && (
                <span className="truncate text-sm font-extrabold tracking-tight">SellClip</span>
              )}
            </button>
            {!collapsed && (
              <>
                <span className="rounded-md bg-[var(--studio-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--studio-muted)]">
                  v1.0
                </span>
                <button
                  onClick={() => navigate('/guide')}
                  className="inline-flex items-center gap-1 rounded-full border border-teal-500/35 bg-teal-500/12 px-2 py-0.5 text-[11px] font-semibold text-teal-600 transition hover:bg-teal-500/20 cursor-pointer dark:text-teal-300"
                >
                  <BookOpen className="h-3 w-3" />
                  {isTh ? 'คู่มือ' : 'Guide'}
                </button>
              </>
            )}
          </div>
          <button
            onClick={() => setCollapsed((c) => !c)}
            className="rounded-lg p-1 text-[var(--studio-muted)] hover:bg-[var(--studio-surface-2)] hover:text-[var(--studio-ink)] cursor-pointer"
            title="Toggle Sidebar"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        </div>

        {/* Navigation Groups */}
        <nav className="flex-1 space-y-3.5 overflow-y-auto px-2.5 py-3.5">
          {NAV_GROUPS.map((group) => (
            <div key={group.groupEn}>
              {!collapsed && (
                <div className="mb-1 px-2.5 text-[11px] font-semibold text-[var(--studio-muted)]/80">
                  {isTh ? group.groupTh : group.groupEn}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    title={collapsed ? (isTh ? item.labelTh : item.labelEn) : undefined}
                    className={({ isActive }) =>
                      clsx(
                        'flex items-center justify-between rounded-xl px-2.5 py-2 text-[13px] font-medium transition',
                        collapsed && 'justify-center px-0',
                        isActive
                          ? 'border border-teal-500/30 bg-teal-500/15 text-teal-700 font-semibold dark:text-teal-300'
                          : 'border border-transparent text-[var(--studio-muted)] hover:bg-[var(--studio-surface-2)] hover:text-[var(--studio-ink)]',
                      )
                    }
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      {item.icon}
                      {!collapsed && <span className="truncate">{isTh ? item.labelTh : item.labelEn}</span>}
                    </span>
                    {!collapsed && item.to === '/automation' && db?.settings.automation?.scheduleEnabled && (
                      <span className="rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        AUTO
                      </span>
                    )}
                    {!collapsed && item.to === '/history' && runningGens > 0 && (
                      <span className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-slate-950">
                        {runningGens}
                      </span>
                    )}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>

        {/* Bottom Status Footer */}
        <div className="border-t border-[var(--studio-border)] px-3 py-2.5">
          {!collapsed ? (
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {isTh ? 'MIT ฟรีไม่มีวันหมดอายุ' : 'MIT Open Source'}
              </span>
              <button
                onClick={() => navigate('/')}
                className="text-[var(--studio-muted)] hover:text-[var(--studio-ink)] cursor-pointer"
                title="Overview"
              >
                <LayoutDashboard className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex justify-center">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Top Studio Status Bar */}
        <header className="flex h-13 shrink-0 items-center justify-between border-b border-[var(--studio-border)] bg-[var(--studio-surface)]/85 px-6 backdrop-blur">
          <div className="flex items-center gap-2">
            <button
              onClick={() => navigate('/')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-2.5 py-1 text-xs font-semibold text-[var(--studio-muted)] hover:text-[var(--studio-ink)] cursor-pointer"
            >
              <LayoutDashboard className="h-3.5 w-3.5" />
              {isTh ? 'ภาพรวม' : 'Overview'}
            </button>

            <button
              onClick={() => navigate('/settings')}
              className={clsx(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium cursor-pointer transition',
                tools?.ffmpegAvailable
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300',
              )}
            >
              <span
                className={clsx(
                  'h-1.5 w-1.5 rounded-full',
                  tools?.ffmpegAvailable ? 'bg-emerald-500' : 'bg-amber-500',
                )}
              />
              {tools?.ffmpegPath?.includes('Browser Canvas')
                ? isTh
                  ? 'Web Canvas Engine'
                  : 'Web Canvas Ready'
                : tools?.ffmpegAvailable
                  ? t('ffmpegReady')
                  : t('ffmpegMissing')}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => navigate('/mcp')}
              className={clsx(
                'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-semibold cursor-pointer transition',
                mcp?.running
                  ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-600 dark:text-emerald-300'
                  : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted)] hover:text-[var(--studio-ink)]',
              )}
            >
              <Plug className="h-3.5 w-3.5" />
              MCP
            </button>

            <button
              onClick={() => void toggleLang()}
              className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-2.5 py-1 text-xs font-bold hover:border-teal-500/40 cursor-pointer"
              title="Switch Language"
            >
              {isTh ? 'TH' : 'EN'}
            </button>

            <button
              onClick={() => void toggleTheme()}
              className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-1.5 text-[var(--studio-muted)] hover:text-[var(--studio-ink)] cursor-pointer"
              title="Toggle Theme"
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
        </header>

        {/* Scrollable Workspace */}
        <main className="flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-[1380px]">{children}</div>
        </main>
      </div>

      {/* Toast Stack */}
      <div className="pointer-events-none fixed right-5 bottom-5 z-50 flex flex-col gap-2">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={clsx(
              'pointer-events-auto rounded-xl border px-4 py-2.5 text-sm font-medium shadow-lg backdrop-blur',
              toast.tone === 'error'
                ? 'border-rose-500/40 bg-rose-600 text-white'
                : toast.tone === 'info'
                  ? 'border-sky-500/40 bg-slate-900 text-white'
                  : 'border-teal-500/40 bg-teal-700 text-white',
            )}
          >
            {toast.message}
          </div>
        ))}
      </div>
    </div>
  );
};
