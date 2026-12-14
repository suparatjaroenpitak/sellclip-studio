import React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Circle,
  Clapperboard,
  Film,
  Package,
  Scissors,
  Send,
  Sparkles,
  Stamp,
  TrendingUp,
} from 'lucide-react';
import { useStudio } from '@renderer/lib/store';
import { Badge, Button, Card, PageHeader } from '@renderer/components/ui';

export const DashboardPage: React.FC = () => {
  const { db, tools, mcp, lang } = useStudio();
  const navigate = useNavigate();

  if (!db) return null;

  const isTh = lang === 'th';

  const stats = [
    {
      label: isTh ? 'สินค้าในคลัง' : 'Products',
      value: db.products.length,
      icon: <Package className="h-5 w-5 text-teal-600 dark:text-teal-400" />,
      to: '/products',
    },
    {
      label: isTh ? 'คลิปในคลังวิดีโอ' : 'Library Clips',
      value: db.videos.length,
      icon: <Film className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />,
      to: '/library',
    },
    {
      label: isTh ? 'คิวสร้างวิดีโอ' : 'Generations',
      value: db.generations.length,
      icon: <Clapperboard className="h-5 w-5 text-amber-600 dark:text-amber-400" />,
      to: '/create',
    },
    {
      label: isTh ? 'โพสต์ที่วางคิว/ลงแล้ว' : 'Social Posts',
      value: db.posts.length,
      icon: <Send className="h-5 w-5 text-sky-600 dark:text-sky-400" />,
      to: '/post/tiktok',
    },
  ];

  const hasLlmKey = Boolean(
    db.settings.llm.providers[db.settings.llm.activeProvider]?.apiKey?.trim() ||
      db.settings.llm.activeProvider === 'custom',
  );

  const checklist = [
    {
      done: db.products.length > 0,
      title: isTh ? '1. เพิ่มสินค้าหรือดึงจากตลาดขายดี' : '1. Add a Product or Import from Market',
      to: '/market',
    },
    {
      done: hasLlmKey,
      title: isTh ? '2. ตั้งค่า AI / LLM สำหรับเขียนสคริปต์และแคปชัน' : '2. Configure LLM for Scripts & Captions',
      to: '/llm',
    },
    {
      done: db.watermarks.length > 0,
      title: isTh ? '3. ออกแบบลายน้ำภาษาไทยเคลื่อนไหว' : '3. Customize Animated Watermark',
      to: '/watermarks',
    },
    {
      done: db.videos.length > 0,
      title: isTh ? '4. สร้างคลิปวิดีโอสินค้าแรกของคุณ' : '4. Generate Your First Product Clip',
      to: '/create',
    },
    {
      done: db.posts.length > 0,
      title: isTh ? '5. เตรียมแคปชันและโพสต์ลง TikTok / FB / Shopee' : '5. Queue Posts for TikTok / FB / Shopee',
      to: '/post/tiktok',
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={isTh ? 'ภาพรวมสตูดิโอ SellClip' : 'SellClip Studio Overview'}
        subtitle={
          isTh
            ? 'ผลิตคลิปวิดีโอสินค้า Affiliate ตั้งแต่หาสินค้า เขียนสคริปต์ สร้างคลิป ใส่ลายน้ำ ตัดต่อซับ จนถึงลงหลายแพลตฟอร์ม'
            : 'End-to-end clean-room affiliate video studio: discover products, script with AI, synthesize clips, edit subtitles/SFX, and publish.'
        }
        actions={
          <>
            <Button variant="secondary" onClick={() => navigate('/market')}>
              <TrendingUp className="h-4 w-4" />
              {isTh ? 'หาสินค้าขายดี' : 'Trending Market'}
            </Button>
            <Button variant="primary" onClick={() => navigate('/create')}>
              <Clapperboard className="h-4 w-4" />
              {isTh ? 'เริ่มสร้างวิดีโอเลย' : 'Create Video'}
            </Button>
          </>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((s) => (
          <Card
            key={s.label}
            className="cursor-pointer p-5 transition hover:-translate-y-0.5 hover:border-teal-500/40"
          >
            <div onClick={() => navigate(s.to)} className="flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-[var(--studio-muted)]">
                  {s.label}
                </p>
                <p className="mt-2 text-3xl font-extrabold tracking-tight">{s.value}</p>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--studio-surface-2)]">
                {s.icon}
              </div>
            </div>
          </Card>
        ))}
      </div>

      {/* Main Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Workflow Checklist */}
        <Card className="p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-bold">
              {isTh ? 'ขั้นตอนการผลิตคลิป Affiliate ครบวงจร' : 'Affiliate Video Workflow'}
            </h2>
            <Badge tone="teal">
              {checklist.filter((c) => c.done).length}/{checklist.length}{' '}
              {isTh ? 'เสร็จแล้ว' : 'Complete'}
            </Badge>
          </div>

          <div className="space-y-2.5">
            {checklist.map((item) => (
              <button
                key={item.title}
                onClick={() => navigate(item.to)}
                className="flex w-full items-center justify-between rounded-xl border border-[var(--studio-border)] bg-[var(--studio-bg)]/60 px-4 py-3 text-left transition hover:border-teal-500/40 cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  {item.done ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0" />
                  ) : (
                    <Circle className="h-5 w-5 text-[var(--studio-muted)] shrink-0" />
                  )}
                  <span className="text-sm font-medium">{item.title}</span>
                </div>
                <ArrowRight className="h-4 w-4 text-[var(--studio-muted)]" />
              </button>
            ))}
          </div>

          {/* Quick Shortcuts */}
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { icon: <Sparkles className="h-4 w-4" />, label: isTh ? 'สไตล์วิดีโอ' : 'Styles', to: '/styles' },
              { icon: <Stamp className="h-4 w-4" />, label: isTh ? 'ลายน้ำไทย' : 'Watermarks', to: '/watermarks' },
              { icon: <Scissors className="h-4 w-4" />, label: isTh ? 'ตัดต่อ & ซับ' : 'AI Editor', to: '/editing' },
              { icon: <Bot className="h-4 w-4" />, label: 'MCP Server', to: '/mcp' },
            ].map((q) => (
              <button
                key={q.to}
                onClick={() => navigate(q.to)}
                className="flex items-center justify-center gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] py-2.5 text-xs font-semibold hover:border-teal-500/50 hover:text-teal-600 dark:hover:text-teal-400 cursor-pointer"
              >
                {q.icon}
                {q.label}
              </button>
            ))}
          </div>
        </Card>

        {/* System Health + Recent Activity */}
        <div className="space-y-4">
          <Card className="p-5">
            <h2 className="mb-3 text-base font-bold">
              {isTh ? 'สถานะเครื่องมือในเครื่อง' : 'Local Engine Status'}
            </h2>
            <div className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-[var(--studio-muted)]">FFmpeg Engine</span>
                <Badge tone={tools?.ffmpegAvailable ? 'emerald' : 'amber'}>
                  {tools?.ffmpegAvailable ? 'Ready' : 'Not Found'}
                </Badge>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--studio-muted)]">Active LLM</span>
                <Badge tone="teal">{db.settings.llm.activeProvider.toUpperCase()}</Badge>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--studio-muted)]">MCP Automation</span>
                <Badge tone={mcp?.running ? 'emerald' : 'slate'}>
                  {mcp?.running ? `:${mcp.port}` : 'Stopped'}
                </Badge>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--studio-muted)]">Connected Accounts</span>
                <Badge tone="sky">{db.accounts.length}</Badge>
              </div>
            </div>
          </Card>

          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold">
                {isTh ? 'กิจกรรมล่าสุด' : 'Recent Activity'}
              </h2>
              <button
                onClick={() => navigate('/history')}
                className="text-xs font-semibold text-teal-600 hover:underline cursor-pointer dark:text-teal-400"
              >
                {isTh ? 'ดูทั้งหมด' : 'View all'}
              </button>
            </div>
            <div className="space-y-2.5">
              {db.history.slice(0, 5).map((h) => (
                <div
                  key={h.id}
                  className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-bg)]/50 px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold">{h.title}</span>
                    <Badge tone={h.status === 'error' ? 'rose' : 'emerald'}>{h.kind}</Badge>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[var(--studio-muted)]">
                    {h.detail}
                  </p>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
};
