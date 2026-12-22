import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CalendarClock,
  Check,
  CheckCircle2,
  Clapperboard,
  Clock,
  Dices,
  Globe,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Send,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  AutomationConfig,
  AutomationState,
  GenerationEngine,
  ImageGenerationEngine,
  PostPlatform,
} from '@shared/types';
import { BESTSELLER_1K_CATEGORY, isBestseller1k } from '@shared/product-pull';
import { isElectronEnv, rpc, subscribeEvents } from '@renderer/lib/api';
import { useStudio } from '@renderer/lib/store';
import { Badge, Button, Card, FieldLabel, Input, PageHeader, Select, Textarea } from '@renderer/components/ui';

const PLATFORM_CARDS: Array<{
  id: PostPlatform;
  icon: string;
  label: string;
  desc: string;
}> = [
  {
    id: 'shopee',
    icon: '🛍️',
    label: 'Shopee Video (ADB / Browser)',
    desc: 'เลือกได้ว่าจะโพสต์ผ่านมือถือ Android (ADB) อัตโนมัติเต็มรูปแบบ หรือผ่านเบราว์เซอร์ Shopee Seller Centre (ไม่ต้องต่อสาย USB)',
  },
  {
    id: 'tiktok',
    icon: '🎵',
    label: 'TikTok Studio',
    desc: 'เปิดหน้า TikTok Studio ของบัญชี แนบไฟล์วิดีโอและกรอกแคปชั่น+แฮชแท็กอัตโนมัติ',
  },
  {
    id: 'facebook',
    icon: '📢',
    label: 'Facebook Reels',
    desc: 'เปิดหน้า Facebook Reels Composer แนบไฟล์วิดีโอพร้อมแคปชั่น+ลิงก์ Affiliate อัตโนมัติ',
  },
];

const PIPELINE_STEPS: Array<{
  phase: AutomationState['phase'];
  num: string;
  label: string;
  icon: React.ReactNode;
}> = [
  { phase: 'picking', num: '1', label: 'สุ่มสินค้า', icon: <Dices className="h-3.5 w-3.5" /> },
  { phase: 'generating', num: '2', label: 'สร้างวิดีโอ AI', icon: <Clapperboard className="h-3.5 w-3.5" /> },
  { phase: 'queuing', num: '3', label: 'แคปชั่น + ลิงก์', icon: <Sparkles className="h-3.5 w-3.5" /> },
  { phase: 'posting', num: '4', label: 'อัปโหลด & โพสต์', icon: <Send className="h-3.5 w-3.5" /> },
];

function formatNextRunThai(iso: string | null): string {
  if (!iso) return 'ยังไม่ตั้งเวลา';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'ยังไม่ตั้งเวลา';
  const now = new Date();
  const diffMin = Math.max(0, Math.round((dt.getTime() - now.getTime()) / 60_000));
  const sameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  const timeStr = dt.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  const dayLabel = sameDay ? 'วันนี้' : 'พรุ่งนี้';
  if (diffMin < 60) {
    return `${dayLabel} ${timeStr} น. (อีก ${diffMin} นาที)`;
  }
  const hrs = Math.floor(diffMin / 60);
  const rem = diffMin % 60;
  return `${dayLabel} ${timeStr} น. (อีก ${hrs} ชม.${rem > 0 ? ` ${rem} นาที` : ''})`;
}

export const AutomationPage: React.FC = () => {
  const { db, refresh, notify } = useStudio();
  const navigate = useNavigate();

  const [config, setConfig] = useState<AutomationConfig | null>(null);
  const [state, setState] = useState<AutomationState | null>(null);
  const [newTimeInput, setNewTimeInput] = useState('20:00');
  const [saving, setSaving] = useState(false);
  const [savingStyleTpl, setSavingStyleTpl] = useState(false);
  const [tplShowText, setTplShowText] = useState(true);
  const [tplDisplayText, setTplDisplayText] = useState('');
  const [tplImagePrompt, setTplImagePrompt] = useState('');
  const [tplVideoPrompt, setTplVideoPrompt] = useState('');
  const [tplAudioMode, setTplAudioMode] = useState<'talking' | 'voiceover' | 'silent'>('talking');
  const [adbInfo, setAdbInfo] = useState<{
    available: boolean;
    devices: Array<{ serial: string; state: string; model: string }>;
    message: string;
  } | null>(null);

  useEffect(() => {
    void rpc<{ config: AutomationConfig; state: AutomationState }>('automation.getState')
      .then((res) => {
        setConfig(res.config);
        setState(res.state);
      })
      .catch(() => {});

    if (isElectronEnv()) {
      void rpc<NonNullable<typeof adbInfo>>('phone.devices')
        .then((res) => setAdbInfo(res))
        .catch(() => {});
    }

    const unsub = subscribeEvents((evt) => {
      if (evt.type === 'automation-changed' && evt.payload) {
        const p = evt.payload as { config?: AutomationConfig; state?: AutomationState };
        if (p.config) setConfig(p.config);
        if (p.state) setState(p.state);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!state?.running) return;
    const t = window.setInterval(() => {
      void rpc<{ config: AutomationConfig; state: AutomationState }>('automation.getState')
        .then((res) => {
          setConfig(res.config);
          setState(res.state);
        })
        .catch(() => {});
      void refresh();
    }, 2500);
    return () => window.clearInterval(t);
  }, [state?.running, refresh]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let best1k = 0;
    (db?.products || []).forEach((p) => {
      if (p.category) counts.set(p.category, (counts.get(p.category) || 0) + 1);
      if (isBestseller1k(p)) best1k++;
    });
    counts.set(BESTSELLER_1K_CATEGORY, best1k);
    return counts;
  }, [db]);

  const selectedStyle = useMemo(
    () =>
      config?.styleMode === 'pick' && config.styleId
        ? db?.styles.find((st) => st.id === config.styleId) || null
        : null,
    [config?.styleMode, config?.styleId, db?.styles],
  );

  useEffect(() => {
    if (!selectedStyle) return;
    setTplShowText(selectedStyle.showDisplayText !== false);
    setTplDisplayText(selectedStyle.displayTextTemplate || '{{product}} • คุ้มเกินราคา');
    setTplImagePrompt(selectedStyle.imagePromptTemplate || '');
    setTplVideoPrompt(selectedStyle.promptTemplate || '');
    setTplAudioMode(selectedStyle.audioMode || 'talking');
  }, [selectedStyle?.id]);

  const handleSaveStyleTemplate = async () => {
    if (!selectedStyle) return;
    setSavingStyleTpl(true);
    try {
      await rpc('styles.update', {
        id: selectedStyle.id,
        showDisplayText: tplShowText,
        displayTextTemplate: tplDisplayText.trim(),
        imagePromptTemplate: tplImagePrompt.trim(),
        promptTemplate: tplVideoPrompt.trim(),
        audioMode: tplAudioMode,
      });
      await refresh();
      notify(`บันทึก Template Prompt ของสไตล์ "${selectedStyle.nameTh}" แล้ว!`, 'ok');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSavingStyleTpl(false);
    }
  };

  const quickMetaStyleIds = [
    'st-meta-all-features',
    'st-meta-headline-cta',
    'st-meta-3sec-hook-list',
    'st-meta-compare-value',
    'st-meta-gaming-showcase',
  ];

  const categories = useMemo(() => {
    const set = new Set<string>([
      'ALL',
      BESTSELLER_1K_CATEGORY,
      'รถ',
      'อุปกรณ์รถ',
      'รถไฟฟ้า',
      'อุปกรณ์รถไฟฟ้า',
      'จักรยานและจักรยานไฟฟ้า',
      'Game',
      'Accessories',
    ]);
    (db?.products || []).forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set);
  }, [db]);

  const persistPatch = async (patch: Partial<AutomationConfig>, toastMsg?: string) => {
    if (!config) return;
    const next: AutomationConfig = {
      ...config,
      ...patch,
      platformAccountIds: {
        ...(config.platformAccountIds || {}),
        ...(patch.platformAccountIds || {}),
      },
    };
    setConfig(next);
    setSaving(true);
    try {
      const res = await rpc<{ config: AutomationConfig; state: AutomationState }>('automation.saveConfig', {
        config: next,
      });
      setConfig(res.config);
      setState(res.state);
      await refresh();
      if (toastMsg) notify(toastMsg, 'ok');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const togglePlatform = (plat: PostPlatform) => {
    if (!config) return;
    const exists = config.platforms.includes(plat);
    const next = exists ? config.platforms.filter((p) => p !== plat) : [...config.platforms, plat];
    if (next.length === 0) {
      notify('ต้องเลือกอย่างน้อย 1 แพลตฟอร์มครับ', 'error');
      return;
    }
    void persistPatch({ platforms: next });
  };

  const addDailyTime = () => {
    if (!config || !/^\d{2}:\d{2}$/.test(newTimeInput)) return;
    const next = Array.from(new Set([...config.dailyTimes, newTimeInput])).sort();
    void persistPatch({ dailyTimes: next }, `เพิ่มเวลาโพสต์ ${newTimeInput} น. แล้ว`);
  };

  const removeDailyTime = (timeSlot: string) => {
    if (!config) return;
    const next = config.dailyTimes.filter((t) => t !== timeSlot);
    if (next.length === 0) {
      notify('ต้องเหลืออย่างน้อย 1 เวลาครับ', 'error');
      return;
    }
    void persistPatch({ dailyTimes: next });
  };

  const handleRunNow = async () => {
    try {
      const res = await rpc<{ config: AutomationConfig; state: AutomationState }>('automation.runNow');
      setConfig(res.config);
      setState(res.state);
      notify('เริ่มโหมด Automation ครบวงจรแล้ว (สุ่มสินค้า → สร้างคลิป → โพสต์)!', 'ok');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleStop = async () => {
    try {
      const res = await rpc<{ config: AutomationConfig; state: AutomationState }>('automation.stop');
      setConfig(res.config);
      setState(res.state);
      notify('ส่งคำสั่งหยุด Automation แล้ว', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  if (!db || !config || !state) return null;

  const isRunning = state.running;
  const aiAccounts = db.accounts.filter((a) => a.platform === config.videoEngine);
  const eligibleCount = db.products.filter((p) => {
    if (config.categoryFilter === BESTSELLER_1K_CATEGORY) {
      if (!isBestseller1k(p)) return false;
    } else if (config.categoryFilter !== 'ALL' && p.category !== config.categoryFilter) {
      return false;
    }
    if (config.productSource === 'match_platform') {
      if (config.platforms.includes('shopee') && p.sourcePlatform === 'shopee') return true;
      if (config.platforms.includes('tiktok') && p.sourcePlatform === 'tiktok') return true;
      if (config.platforms.includes('facebook')) return true;
      return false;
    }
    if (config.productSource !== 'all' && p.sourcePlatform !== config.productSource) return false;
    return true;
  }).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="⚡ โหมด Automation (Auto-Pilot ครบวงจร)"
        subtitle="แค่เลือกแพลตฟอร์มและตั้งเวลา — ระบบจะสุ่มสินค้าเอง สร้างวิดีโอ AI เอง เขียนแคปชั่น+แฮชแท็ก+ลิงก์ปักตะกร้าเอง และโพสต์ขึ้นแพลตฟอร์มให้อัตโนมัติทุกวันโดยไม่ต้องมากดซ้ำ"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {saving && (
              <span className="inline-flex items-center gap-1 text-xs text-[var(--studio-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> กำลังบันทึก...
              </span>
            )}
            <Badge tone={config.scheduleEnabled ? 'emerald' : 'slate'}>
              {config.scheduleEnabled ? '⏰ ตารางอัตโนมัติ: เปิดอยู่' : '⏸ ตารางอัตโนมัติ: ปิด'}
            </Badge>
            {isRunning ? (
              <Button
                variant="secondary"
                className="border-rose-500/50 text-rose-600 hover:bg-rose-500/10"
                disabled={state.stopRequested}
                onClick={() => void handleStop()}
              >
                <Square className="h-4 w-4 fill-current" />
                {state.stopRequested ? 'กำลังหยุด...' : 'หยุด Automation'}
              </Button>
            ) : (
              <Button variant="primary" onClick={() => void handleRunNow()}>
                <Zap className="h-4 w-4" />
                เข้าโหมด Automation ทันที
              </Button>
            )}
          </div>
        }
      />

      {/* Master Live Status + Auto-Schedule Switch */}
      <Card
        className={`p-5 ${
          isRunning
            ? 'border-sky-500/50 bg-sky-500/5'
            : config.scheduleEnabled
              ? 'border-emerald-500/40 bg-emerald-500/5'
              : ''
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {isRunning ? (
                <Loader2 className="h-5 w-5 animate-spin text-sky-500" />
              ) : config.scheduleEnabled ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-500" />
              ) : (
                <Zap className="h-5 w-5 text-teal-500" />
              )}
              <span className="text-sm font-bold">{state.statusMessage}</span>
              {isRunning && state.totalClips > 0 && (
                <Badge tone="sky">
                  คลิปที่ {Math.max(1, state.currentClipIndex)} / {state.totalClips}
                </Badge>
              )}
            </div>

            {/* 4-Stage Visual Pipeline */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {PIPELINE_STEPS.map((st, idx) => {
                const active = isRunning && state.phase === st.phase;
                return (
                  <React.Fragment key={st.phase}>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-semibold transition ${
                        active
                          ? 'border-sky-500 bg-sky-600 text-white shadow-sm'
                          : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)]'
                      }`}
                    >
                      {active ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : st.icon}
                      {st.num}. {st.label}
                    </span>
                    {idx < PIPELINE_STEPS.length - 1 && (
                      <span className="text-xs text-[var(--studio-muted)]">→</span>
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--studio-muted)]">
              <span>
                ⏰ รอบอัตโนมัติถัดไป:{' '}
                <strong className="text-[var(--studio-ink)]">
                  {config.scheduleEnabled ? formatNextRunThai(state.nextRunAt) : 'ปิดอยู่ (เปิดสวิตช์ด้านขวาเพื่อให้รันเองอัตโนมัติ)'}
                </strong>
              </span>
              {state.lastRunAt && (
                <span>
                  · รันล่าสุด:{' '}
                  {new Date(state.lastRunAt).toLocaleTimeString('th-TH', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}{' '}
                  น.
                </span>
              )}
            </div>
          </div>

          {/* Persistent Auto-Schedule Master Switch */}
          <div className="flex flex-col items-end gap-2">
            <label
              className={`flex cursor-pointer items-center gap-2.5 rounded-2xl border px-4 py-3 text-xs font-bold transition ${
                config.scheduleEnabled
                  ? 'border-emerald-500 bg-emerald-600 text-white shadow-md'
                  : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-ink)]'
              }`}
            >
              <input
                type="checkbox"
                checked={config.scheduleEnabled}
                onChange={(e) =>
                  void persistPatch(
                    { scheduleEnabled: e.target.checked },
                    e.target.checked
                      ? 'เปิดตาราง Automation อัตโนมัติแล้ว — ระบบจะรันเองตามเวลาที่ตั้งไว้ตลอดเวลาที่เปิดโปรแกรม!'
                      : 'ปิดตาราง Automation อัตโนมัติแล้ว',
                  )
                }
                className="h-4 w-4 accent-emerald-300"
              />
              <CalendarClock className="h-4 w-4" />
              <span>
                {config.scheduleEnabled
                  ? 'เปิดรันอัตโนมัติตามเวลาอยู่'
                  : 'เปิดให้รันเองอัตโนมัติตามเวลา'}
              </span>
            </label>
            <span className="text-[11px] text-[var(--studio-muted)]">
              จำการตั้งค่าถาวร — เปิดโปรแกรมครั้งหน้าก็รันต่อเองทันที
            </span>
          </div>
        </div>
      </Card>

      {/* Step 1: Choose Target Platforms */}
      <Card className="p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold">1. เลือกแพลตฟอร์มที่จะโพสต์อัตโนมัติ</h2>
            <p className="text-xs text-[var(--studio-muted)]">
              เลือกได้ 1 แพลตฟอร์มหรือหลายแพลตฟอร์มพร้อมกัน ระบบจะทยอยโพสต์ทีละคลิปไม่แย่งกัน
            </p>
          </div>
          {config.platforms.includes('shopee') && (
            <div className="flex items-center gap-2">
              {(config.shopeePublishMode || 'adb') === 'browser' ? (
                <Badge tone="sky">🌐 Shopee Seller Centre (Browser)</Badge>
              ) : adbInfo && adbInfo.devices.length > 0 ? (
                <Badge tone="emerald">📱 ต่อมือถือ USB แล้ว {adbInfo.devices.length} เครื่อง</Badge>
              ) : (
                <Badge tone="amber">⚠️ ยังไม่พบมือถือ USB สำหรับ Shopee</Badge>
              )}
              {(config.shopeePublishMode || 'adb') === 'adb' && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    const res = await rpc<NonNullable<typeof adbInfo>>('phone.devices');
                    setAdbInfo(res);
                    notify(res.devices.length ? `พบมือถือ ${res.devices.length} เครื่อง` : res.message, res.devices.length ? 'ok' : 'info');
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" /> สแกนมือถือ
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {PLATFORM_CARDS.map((card) => {
            const active = config.platforms.includes(card.id);
            const platAccts = db.accounts.filter((a) => a.platform === card.id);
            return (
              <div
                key={card.id}
                className={`rounded-2xl border p-4 transition ${
                  active
                    ? 'border-teal-500 bg-teal-500/8 shadow-sm'
                    : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)]/40 opacity-80'
                }`}
              >
                <button
                  type="button"
                  onClick={() => togglePlatform(card.id)}
                  className="flex w-full items-start justify-between gap-2 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xl">{card.icon}</span>
                    <span className="text-sm font-bold">{card.label}</span>
                  </div>
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                      active
                        ? 'border-teal-500 bg-teal-600 text-white'
                        : 'border-[var(--studio-border)] bg-[var(--studio-surface)]'
                    }`}
                  >
                    {active && <Check className="h-3.5 w-3.5" />}
                  </span>
                </button>
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--studio-muted)]">{card.desc}</p>

                {active && (
                  <div className="mt-3 space-y-2 border-t border-[var(--studio-border)] pt-2.5">
                    <div>
                      <FieldLabel>บัญชีที่ใช้โพสต์ ({card.id.toUpperCase()})</FieldLabel>
                      <Select
                        className="py-1 text-xs"
                        value={config.platformAccountIds?.[card.id] || ''}
                        onChange={(e) =>
                          void persistPatch({
                            platformAccountIds: { [card.id]: e.target.value },
                          })
                        }
                      >
                        <option value="">
                          {platAccts.length ? '-- ใช้บัญชีแรกอัตโนมัติ --' : 'ยังไม่มีบัญชี (ไปเพิ่มที่ บัญชีของฉัน)'}
                        </option>
                        {platAccts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.label} {a.adbDeviceSerial ? `📱(${a.adbDeviceSerial})` : ''}
                          </option>
                        ))}
                      </Select>
                    </div>
                    {card.id === 'shopee' && (
                      <div className="space-y-2">
                        <FieldLabel>วิธีโพสต์ Shopee Video</FieldLabel>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => void persistPatch({ shopeePublishMode: 'adb' })}
                            className={`inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-bold transition ${
                              (config.shopeePublishMode || 'adb') === 'adb'
                                ? 'border-teal-500 bg-teal-600 text-white'
                                : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)]'
                            }`}
                          >
                            <Smartphone className="h-3 w-3" /> มือถือ ADB
                          </button>
                          <button
                            type="button"
                            onClick={() => void persistPatch({ shopeePublishMode: 'browser' })}
                            className={`inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-bold transition ${
                              config.shopeePublishMode === 'browser'
                                ? 'border-sky-500 bg-sky-600 text-white'
                                : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)]'
                            }`}
                          >
                            <Globe className="h-3 w-3" /> เบราว์เซอร์
                          </button>
                        </div>
                        {config.shopeePublishMode === 'browser' ? (
                          <p className="rounded-lg bg-sky-500/10 px-2.5 py-1.5 text-[10px] leading-relaxed text-sky-700 dark:text-sky-300">
                            เปิด Shopee Seller Centre แนบวิดีโอ+แคปชั่น+ป้าย AI ให้อัตโนมัติ (ต้องเป็นบัญชีที่มีเมนู Live & Video และยืนยันตะกร้าสินค้าก่อนกดโพสต์)
                          </p>
                        ) : (
                          adbInfo &&
                          adbInfo.devices.length > 0 && (
                            <div>
                              <FieldLabel>มือถือ Android (ADB)</FieldLabel>
                              <Select
                                className="py-1 text-xs"
                                value={config.adbDeviceSerial || ''}
                                onChange={(e) =>
                                  void persistPatch({ adbDeviceSerial: e.target.value || null })
                                }
                              >
                                <option value="">ใช้เครื่องที่ผูกกับบัญชีอัตโนมัติ</option>
                                {adbInfo.devices.map((d) => (
                                  <option key={d.serial} value={d.serial}>
                                    {d.model} ({d.serial})
                                  </option>
                                ))}
                              </Select>
                            </div>
                          )
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      {/* Step 2: Schedule Settings */}
      <Card className="p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold">2. ตั้งเวลาให้ Automation รันเองอัตโนมัติ</h2>
            <p className="text-xs text-[var(--studio-muted)]">
              เลือกได้ว่าจะให้โพสต์ตามเวลาประจำทุกวัน หรือวนซ้ำทุกๆ กี่ชั่วโมง (ไม่ต้องมากดปุ่มเองทุกครั้ง)
            </p>
          </div>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => void persistPatch({ scheduleMode: 'fixed_times' })}
              className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                config.scheduleMode === 'fixed_times'
                  ? 'border-teal-500 bg-teal-600 text-white'
                  : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted)]'
              }`}
            >
              🕒 ตามเวลาที่กำหนดทุกวัน
            </button>
            <button
              type="button"
              onClick={() => void persistPatch({ scheduleMode: 'interval' })}
              className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                config.scheduleMode === 'interval'
                  ? 'border-teal-500 bg-teal-600 text-white'
                  : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted)]'
              }`}
            >
              🔁 วนซ้ำทุกๆ X ชั่วโมง
            </button>
          </div>
        </div>

        {config.scheduleMode === 'fixed_times' ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[var(--studio-muted)]">ชุดเวลาแนะนำ:</span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void persistPatch({ dailyTimes: ['10:00', '19:00'] }, 'ตั้งเวลาวันละ 2 รอบแล้ว')}
              >
                วันละ 2 เวลา (10:00, 19:00)
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void persistPatch({ dailyTimes: ['09:00', '13:00', '19:00'] }, 'ตั้งเวลาวันละ 3 รอบแล้ว')}
              >
                วันละ 3 เวลา (09:00, 13:00, 19:00)
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  void persistPatch(
                    { dailyTimes: ['08:00', '11:00', '14:00', '18:00', '21:00'] },
                    'ตั้งเวลาวันละ 5 รอบแล้ว',
                  )
                }
              >
                วันละ 5 เวลา (08:00, 11:00, 14:00, 18:00, 21:00)
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {config.dailyTimes.map((t) => (
                <span
                  key={t}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-teal-500/40 bg-teal-500/10 px-3 py-1.5 text-xs font-bold text-teal-700 dark:text-teal-300"
                >
                  <Clock className="h-3.5 w-3.5" />
                  {t} น.
                  <button
                    type="button"
                    onClick={() => removeDailyTime(t)}
                    className="ml-1 rounded p-0.5 text-rose-500 hover:bg-rose-500/15 cursor-pointer"
                    title="ลบเวลานี้"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </span>
              ))}

              <div className="inline-flex items-center gap-1.5">
                <Input
                  type="time"
                  className="w-32 py-1 text-xs"
                  value={newTimeInput}
                  onChange={(e) => setNewTimeInput(e.target.value)}
                />
                <Button size="sm" variant="primary" onClick={addDailyTime}>
                  <Plus className="h-3.5 w-3.5" /> เพิ่มเวลา
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <FieldLabel>รันรอบใหม่โดยอัตโนมัติทุกๆ:</FieldLabel>
            <Select
              className="w-56 text-xs"
              value={String(config.intervalMinutes)}
              onChange={(e) =>
                void persistPatch(
                  { intervalMinutes: Number(e.target.value) },
                  `ตั้งค่ารันอัตโนมัติทุก ${e.target.value} นาทีแล้ว`,
                )
              }
            >
              <option value="30">ทุก 30 นาที</option>
              <option value="60">ทุก 1 ชั่วโมง</option>
              <option value="120">ทุก 2 ชั่วโมง (แนะนำ)</option>
              <option value="180">ทุก 3 ชั่วโมง</option>
              <option value="240">ทุก 4 ชั่วโมง</option>
              <option value="360">ทุก 6 ชั่วโมง</option>
              <option value="720">ทุก 12 ชั่วโมง</option>
            </Select>
          </div>
        )}
      </Card>

      {/* Step 3: Random Product, AI Video & Posting Config */}
      <Card className="p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold">3. ตั้งค่าการสุ่มสินค้า สร้างคลิป AI และโพสต์</h2>
            <p className="text-xs text-[var(--studio-muted)]">
              คลังพร้อมสุ่มตามเงื่อนไขนี้: <strong className="text-teal-500">{eligibleCount}</strong> สินค้า
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => navigate('/products')}>
            <Smartphone className="h-3.5 w-3.5" /> จัดการคลังสินค้า
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <FieldLabel>จำนวนคลิปต่อ 1 รอบ</FieldLabel>
            <Select
              value={String(config.clipsPerRun)}
              onChange={(e) => void persistPatch({ clipsPerRun: Number(e.target.value) })}
            >
              <option value="1">1 คลิป / รอบ (แนะนำ)</option>
              <option value="2">2 คลิป / รอบ</option>
              <option value="3">3 คลิป / รอบ</option>
              <option value="5">5 คลิป / รอบ</option>
              <option value="10">10 คลิป / รอบ</option>
              <option value="15">15 คลิป / รอบ</option>
              <option value="20">20 คลิป / รอบ</option>
            </Select>
          </div>

          <div>
            <FieldLabel>แหล่งสุ่มสินค้า</FieldLabel>
            <Select
              value={config.productSource}
              onChange={(e) =>
                void persistPatch({
                  productSource: e.target.value as AutomationConfig['productSource'],
                })
              }
            >
              <option value="match_platform">ตรงตามแพลตฟอร์มอัตโนมัติ (แนะนำ)</option>
              <option value="shopee">เฉพาะคลัง Shopee</option>
              <option value="tiktok">เฉพาะคลัง TikTok</option>
              <option value="all">ทุกสินค้าที่มีลิงก์ Affiliate</option>
            </Select>
          </div>

          <div>
            <FieldLabel>หมวดหมู่สินค้า</FieldLabel>
            <Select
              value={config.categoryFilter}
              onChange={(e) => void persistPatch({ categoryFilter: e.target.value })}
            >
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c === 'ALL'
                    ? `ทุกหมวดหมู่ (${db.products.length})`
                    : c === BESTSELLER_1K_CATEGORY
                      ? `🔥 ${c} (${categoryCounts.get(c) || 0})`
                      : `${c} (${categoryCounts.get(c) || 0})`}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <FieldLabel>ตัวสร้างวิดีโอ AI</FieldLabel>
            <Select
              value={config.videoEngine}
              onChange={(e) => {
                const ve = e.target.value as GenerationEngine;
                const ie: ImageGenerationEngine =
                  ve === 'local_motion' ? 'none' : ve === 'google_flow' ? 'google_flow' : 'meta_ai';
                void persistPatch({ videoEngine: ve, imageEngine: ie });
              }}
            >
              <option value="meta_ai">∞ Meta.ai (ฟรี ผ่านเบราว์เซอร์)</option>
              <option value="google_flow">G Google Flow (Veo)</option>
              <option value="local_motion">🎬 Local FFmpeg (เร็ว ไม่ต้องเปิดเว็บ)</option>
            </Select>
          </div>

          {config.videoEngine !== 'local_motion' && (
            <div>
              <FieldLabel>บัญชี {config.videoEngine === 'meta_ai' ? 'Meta.ai' : 'Google Flow'}</FieldLabel>
              <Select
                value={config.videoAccountId || ''}
                onChange={(e) =>
                  void persistPatch({
                    videoAccountId: e.target.value || null,
                    imageAccountId: e.target.value || null,
                  })
                }
              >
                <option value="">-- บัญชีเริ่มต้นอัตโนมัติ --</option>
                {aiAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div>
            <FieldLabel>พรีเซนเตอร์</FieldLabel>
            <Select
              value={config.presenterMode === 'pick' ? `pick:${config.presenterId || ''}` : config.presenterMode}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'random' || v === 'none') {
                  void persistPatch({ presenterMode: v, presenterId: null });
                } else if (v.startsWith('pick:')) {
                  void persistPatch({ presenterMode: 'pick', presenterId: v.slice(5) });
                }
              }}
            >
              <option value="random">🎲 สุ่มพรีเซนเตอร์เองทุกรอบ</option>
              <option value="none">ไม่ใช้พรีเซนเตอร์ (สินค้าล้วน)</option>
              {db.presenters.map((pr) => (
                <option key={pr.id} value={`pick:${pr.id}`}>
                  เจาะจง: {pr.name}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <FieldLabel>สไตล์คลิป</FieldLabel>
            <Select
              value={config.styleMode === 'pick' ? `pick:${config.styleId || ''}` : 'random'}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'random') {
                  void persistPatch({ styleMode: 'random', styleId: null });
                } else if (v.startsWith('pick:')) {
                  void persistPatch({ styleMode: 'pick', styleId: v.slice(5) });
                }
              }}
            >
              <option value="random">🎲 สุ่มสไตล์เองทุกรอบ</option>
              {db.styles.map((st) => (
                <option key={st.id} value={`pick:${st.id}`}>
                  เจาะจง: {st.emoji} {st.nameTh}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <FieldLabel>ความยาว & ต่อคลิปต่อเนื่อง</FieldLabel>
            <Select
              value={`${config.sceneCount ?? 2}x${config.sceneDurationSec ?? 10}`}
              onChange={(e) => {
                const [sc, sd] = e.target.value.split('x').map(Number);
                void persistPatch({
                  sceneCount: sc || 2,
                  sceneDurationSec: sd || 10,
                  durationSec: (sc || 2) * (sd || 10),
                });
              }}
            >
              <option value="2x10">🎬 2 คลิปต่อเนื่อง × 10 วิ (รวม ~20 วิ • แนะนำ)</option>
              <option value="1x10">1 คลิปเดี่ยว × 10 วิ</option>
              <option value="2x8">2 คลิปต่อเนื่อง × 8 วิ (รวม ~16 วิ)</option>
              <option value="3x10">3 คลิปต่อเนื่อง × 10 วิ (รวม ~30 วิ)</option>
            </Select>
          </div>

          <div>
            <FieldLabel>พักระหว่างคลิป (วินาที)</FieldLabel>
            <Select
              value={String(config.delayBetweenPostsSec)}
              onChange={(e) => void persistPatch({ delayBetweenPostsSec: Number(e.target.value) })}
            >
              <option value="20">20 วินาที</option>
              <option value="40">40 วินาที (แนะนำ)</option>
              <option value="60">60 วินาที</option>
              <option value="120">2 นาที</option>
            </Select>
          </div>
        </div>

        {/* Style Prompt Template Panel for Meta.ai */}
        <div className="mt-4 rounded-2xl border border-teal-500/30 bg-[var(--studio-surface-2)]/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold">
                📝 Template Prompt สำหรับสร้างวิดีโอพร้อม Meta.ai{' '}
                {selectedStyle ? (
                  <span className="text-teal-600 dark:text-teal-400">
                    — {selectedStyle.emoji} {selectedStyle.nameTh}
                  </span>
                ) : (
                  <span className="text-[var(--studio-muted)]">
                    — โหมดสุ่มอัตโนมัติ ({db.styles.filter((s) => s.showDisplayText !== false).length}/{db.styles.length} สไตล์มีข้อความหัวข้อ)
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--studio-muted)]">
                เลือกเทมเพลตพร้อมข้อความ + ป้ายจุดขาย + โครงสร้างฉาก + เสียงพูด ให้ Meta.ai เจนมาในภาพและวิดีโอโดยตรง (ไม่ใช้ FFmpeg ซ้อนข้อความ)
              </p>
            </div>
            <Button size="sm" variant="secondary" onClick={() => navigate('/styles')}>
              จัดการสไตล์ทั้งหมด
            </Button>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {quickMetaStyleIds
              .map((sid) => db.styles.find((st) => st.id === sid))
              .filter((st): st is NonNullable<typeof st> => Boolean(st))
              .map((st) => {
                const isActive = config.styleMode === 'pick' && config.styleId === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => void persistPatch({ styleMode: 'pick', styleId: st.id })}
                    className={`rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                      isActive
                        ? 'border-teal-500 bg-teal-500/15 text-teal-700 dark:text-teal-300'
                        : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:border-teal-500/50'
                    }`}
                  >
                    {st.emoji} {st.nameTh}
                  </button>
                );
              })}
            <button
              type="button"
              onClick={() => void persistPatch({ styleMode: 'random', styleId: null })}
              className={`rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                config.styleMode === 'random'
                  ? 'border-teal-500 bg-teal-500/15 text-teal-700 dark:text-teal-300'
                  : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:border-teal-500/50'
              }`}
            >
              🎲 สุ่มสไตล์เอง
            </button>
          </div>

          {selectedStyle && (
            <div className="mt-3 space-y-3 border-t border-[var(--studio-border)] pt-3">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                <div className="md:col-span-6">
                  <FieldLabel>ข้อความหัวข้อบนคลิป (Display Text Template)</FieldLabel>
                  <Input
                    value={tplDisplayText}
                    onChange={(e) => setTplDisplayText(e.target.value)}
                    placeholder="เช่น {{product}} • คุ้มเกินราคา"
                    className="text-xs"
                  />
                </div>
                <div className="md:col-span-3">
                  <FieldLabel>รูปแบบเสียงพูด (Meta.ai)</FieldLabel>
                  <Select
                    value={tplAudioMode}
                    onChange={(e) => setTplAudioMode(e.target.value as 'talking' | 'voiceover' | 'silent')}
                    className="text-xs"
                  >
                    <option value="talking">🗣️ ให้ Meta.ai พูดไทยเอง</option>
                    <option value="voiceover">🎙️ เสียงพากย์อัตโนมัติ</option>
                    <option value="silent">🤫 ไร้เสียงพูด (ASMR)</option>
                  </Select>
                </div>
                <div className="flex items-end md:col-span-3">
                  <label className="inline-flex h-9 cursor-pointer items-center gap-2 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={tplShowText}
                      onChange={(e) => setTplShowText(e.target.checked)}
                      className="accent-teal-600"
                    />
                    <span>ให้ Meta.ai ใส่ข้อความหัวข้อ + ป้ายจุดขาย</span>
                  </label>
                </div>
              </div>

              <div>
                <FieldLabel>Prompt Template สร้างภาพ (Image Prompt)</FieldLabel>
                <Textarea
                  rows={2}
                  value={tplImagePrompt}
                  onChange={(e) => setTplImagePrompt(e.target.value)}
                  placeholder="ใช้ตัวแปร {{product}}, {{scene_scale}}, {{presenter}}, {{aspect_ratio}}"
                  className="font-mono text-[11px]"
                />
              </div>

              <div>
                <FieldLabel>Prompt Template สร้างวิดีโอ (Video Prompt สำหรับ Meta.ai)</FieldLabel>
                <Textarea
                  rows={3}
                  value={tplVideoPrompt}
                  onChange={(e) => setTplVideoPrompt(e.target.value)}
                  placeholder="ใช้ตัวแปร {{product}}, {{topic}}, {{selling_point}}, {{display_text}}, {{product_action}}, {{speech_cue}}, {{camera_motion}}, {{duration}}, {{aspect_ratio}}"
                  className="font-mono text-[11px]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[10px] text-[var(--studio-muted)]">
                  ตัวแปรที่ใช้ได้: <code>{'{{product}}'}</code> <code>{'{{topic}}'}</code>{' '}
                  <code>{'{{selling_point}}'}</code> <code>{'{{all_selling_points}}'}</code>{' '}
                  <code>{'{{display_text}}'}</code> <code>{'{{presenter}}'}</code>{' '}
                  <code>{'{{scene_scale}}'}</code>{' '}
                  <code>{'{{product_action}}'}</code> <code>{'{{speech_cue}}'}</code>{' '}
                  <code>{'{{camera_motion}}'}</code> <code>{'{{duration}}'}</code>{' '}
                  <code>{'{{aspect_ratio}}'}</code>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={savingStyleTpl}
                  onClick={() => void handleSaveStyleTemplate()}
                >
                  {savingStyleTpl ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  บันทึก Template ลงสไตล์นี้
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-[var(--studio-border)] pt-3 text-xs">
          <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
            <input
              type="checkbox"
              checked={config.avoidRecentlyPosted}
              onChange={(e) => void persistPatch({ avoidRecentlyPosted: e.target.checked })}
              className="accent-teal-600"
            />
            <span>🎲 หลีกเลี่ยงสินค้าที่เพิ่งโพสต์ไปแล้ว (ไม่สุ่มซ้ำติดกัน)</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
            <input
              type="checkbox"
              checked={config.noLaugh}
              onChange={(e) => void persistPatch({ noLaugh: e.target.checked })}
              className="accent-teal-600"
            />
            <span>😐 ห้ามตัวละครหัวเราะ</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
            <input
              type="checkbox"
              checked={config.aiLabel}
              onChange={(e) => void persistPatch({ aiLabel: e.target.checked })}
              className="accent-teal-600"
            />
            <span>🤖 เปิดป้ายกำกับ AI บน Shopee</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
            <input
              type="checkbox"
              checked={config.disableWhatsappShare}
              onChange={(e) => void persistPatch({ disableWhatsappShare: e.target.checked })}
              className="accent-teal-600"
            />
            <span>🔕 ปิดปุ่มแชร์ไปยัง WhatsApp อัตโนมัติ</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
            <input
              type="checkbox"
              checked={config.autoSubmit}
              onChange={(e) => void persistPatch({ autoSubmit: e.target.checked })}
              className="accent-teal-600"
            />
            <span>🚀 กดปุ่ม "โพสต์" อัตโนมัติทันที</span>
          </label>
        </div>
      </Card>

      {/* Step 4: Live Activity Log & Run History */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-bold">📡 บันทึกการทำงานสด (Live Automation Log)</h3>
            {isRunning && <Badge tone="sky">กำลังทำงาน...</Badge>}
          </div>
          {state.logs.length === 0 ? (
            <div className="rounded-xl bg-[var(--studio-surface-2)] p-4 text-center text-xs text-[var(--studio-muted)]">
              กด "เข้าโหมด Automation ทันที" หรือเปิดตารางอัตโนมัติเพื่อดูบันทึกการทำงานแบบเรียลไทม์
            </div>
          ) : (
            <div className="max-h-60 space-y-1 overflow-y-auto rounded-xl bg-[var(--studio-surface-2)] p-3 font-mono text-[11px] leading-relaxed">
              {state.logs.map((line, i) => (
                <div key={i} className="text-[var(--studio-ink)]">
                  {line}
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-bold">📊 ประวัติรอบ Automation ล่าสุด</h3>
            <span className="text-[11px] text-[var(--studio-muted)]">{state.recentRuns.length} รอบ</span>
          </div>
          {state.recentRuns.length === 0 ? (
            <div className="rounded-xl bg-[var(--studio-surface-2)] p-4 text-center text-xs text-[var(--studio-muted)]">
              ยังไม่มีประวัติรอบ Automation ในเซสชันนี้
            </div>
          ) : (
            <div className="max-h-60 space-y-2 overflow-y-auto">
              {state.recentRuns.map((run) => (
                <div
                  key={run.id}
                  className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)]/60 p-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1 font-bold">
                    <span>
                      {run.trigger === 'scheduled' ? '⏰ ตามเวลา' : '⚡ กดรันเอง'} ·{' '}
                      {run.platforms.map((p) => p.toUpperCase()).join(' + ')}
                    </span>
                    <Badge tone={run.clipsPosted > 0 ? 'emerald' : 'rose'}>
                      สำเร็จ {run.clipsPosted}/{run.clipsAttempted}
                    </Badge>
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--studio-muted)]">
                    {run.summary} ·{' '}
                    {new Date(run.finishedAt).toLocaleTimeString('th-TH', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}{' '}
                    น.
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};
