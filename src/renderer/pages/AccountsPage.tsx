import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
  Keyboard,
  Loader2,
  LogOut,
  MonitorPlay,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
} from 'lucide-react';
import type { PlatformId } from '@shared/types';
import { rpc } from '@renderer/lib/api';
import { useStudio } from '@renderer/lib/store';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FieldLabel,
  Input,
  PageHeader,
  Select,
} from '@renderer/components/ui';

type AccountTab = 'tiktok' | 'shopee' | 'lazada' | 'facebook' | 'provider' | 'phones';

const TABS: Array<{ id: AccountTab; label: string }> = [
  { id: 'tiktok', label: '🎵 TikTok' },
  { id: 'shopee', label: '🛍️ Shopee' },
  { id: 'lazada', label: '🛒 Lazada' },
  { id: 'facebook', label: '📘 Facebook' },
  { id: 'provider', label: '✨ Provider (Flow / Meta)' },
  { id: 'phones', label: '📱 มือถือ (Android ADB)' },
];

export const AccountsPage: React.FC = () => {
  const { db, lang, refresh, notify } = useStudio();
  const isTh = lang === 'th';

  const [tab, setTab] = useState<AccountTab>('tiktok');
  const [providerKind, setProviderKind] = useState<'google_flow' | 'meta_ai'>('google_flow');
  const [label, setLabel] = useState('');
  const [handle, setHandle] = useState('');
  const [fbToken, setFbToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [adbInfo, setAdbInfo] = useState<{
    available: boolean;
    devices: Array<{ serial: string; state: string; model: string }>;
    message: string;
  } | null>(null);
  const [diagBySerial, setDiagBySerial] = useState<
    Record<
      string,
      {
        ok: boolean;
        androidVersion: string;
        resolution: string;
        shopeeInstalled: boolean;
        adbKeyboardInstalled: boolean;
        message: string;
      }
    >
  >({});
  const [screenPreview, setScreenPreview] = useState<{ serial: string; dataUrl: string } | null>(null);
  const [testingSerial, setTestingSerial] = useState<string | null>(null);
  const [phoneTools, setPhoneTools] = useState<{
    adbPath: string | null;
    scrcpyPath: string | null;
    adbKeyboardApkPath: string | null;
    ready: boolean;
  } | null>(null);
  const [installingTools, setInstallingTools] = useState(false);
  const [installingKbSerial, setInstallingKbSerial] = useState<string | null>(null);

  useEffect(() => {
    if (tab === 'phones') {
      void rpc<NonNullable<typeof phoneTools>>('phone.toolsStatus')
        .then((res) => setPhoneTools(res))
        .catch(() => {});
    }
  }, [tab]);

  const resolvedPlatform: PlatformId =
    tab === 'provider' ? providerKind : tab === 'phones' ? 'shopee' : tab;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    setBusy(true);
    try {
      await rpc('accounts.create', {
        platform: resolvedPlatform,
        label: label.trim(),
        handle: handle.trim(),
        notes: tab === 'facebook' && fbToken.trim() ? 'Page Access Token connected' : '',
        accessToken: tab === 'facebook' && fbToken.trim() ? fbToken.trim() : undefined,
      });
      setLabel('');
      setHandle('');
      setFbToken('');
      await refresh();
      notify(isTh ? 'เพิ่มบัญชีเรียบร้อย!' : 'Account added');
    } finally {
      setBusy(false);
    }
  };

  const openSession = async (id: string, mode: 'login' | 'studio') => {
    const res = await rpc<{ opened: boolean; url: string }>('accounts.openSession', { id, mode });
    await refresh();
    if (!res.opened) {
      window.open(res.url, '_blank');
      notify(isTh ? 'เปิดหน้าล็อกอินในแท็บใหม่แล้ว' : 'Opened login in new tab', 'info');
    } else {
      notify(isTh ? 'เปิดหน้าต่างเบราว์เซอร์แยก Session แล้ว' : 'Opened isolated session window');
    }
  };

  if (!db) return null;

  const shownAccounts = db.accounts.filter((a) => {
    if (tab === 'provider') return a.platform === 'google_flow' || a.platform === 'meta_ai';
    if (tab === 'phones') return false;
    return a.platform === tab;
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={isTh ? 'บัญชีของฉัน' : 'My Accounts'}
        subtitle={
          isTh
            ? 'จัดการบัญชี TikTok, Shopee, Lazada, Facebook, AI Video Provider และมือถือ Android แยก Session อิสระต่อบัญชี'
            : 'Manage isolated sessions for TikTok, Shopee, Lazada, Facebook Pages, AI video providers, and Android USB devices.'
        }
      />

      {/* Exact Tabbed Category Navigation */}
      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
              tab === t.id
                ? 'border-teal-500 bg-teal-600 text-white shadow-xs'
                : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)] hover:border-teal-500/40'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'phones' ? (
        /* PHONES PANEL (1-Click scrcpy + ADB + ADBKeyboard Installer + Scanner + Account Binding) */
        <div className="space-y-4">
          {/* 1-Click Phone Tools Installer Bar (Genymobile/scrcpy + adb.exe + ADBKeyboard.apk) */}
          <Card className="flex flex-wrap items-center justify-between gap-4 p-4">
            <div className="space-y-1">
              <div className="text-sm font-bold">
                🔌 {isTh ? 'ชุดเครื่องมือเชื่อมมือถือ Android (Genymobile scrcpy + ADB + ADBKeyboard)' : 'Android USB Automation Suite (scrcpy + ADB + ADBKeyboard)'}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <Badge tone={phoneTools?.adbPath ? 'emerald' : 'amber'}>
                  {phoneTools?.adbPath ? '✓ ADB พร้อมใช้งาน' : '⏳ ยังไม่ได้ติดตั้ง ADB'}
                </Badge>
                <Badge tone={phoneTools?.scrcpyPath ? 'emerald' : 'slate'}>
                  {phoneTools?.scrcpyPath ? '✓ scrcpy จอสดพร้อม' : 'scrcpy ยังไม่ได้โหลด'}
                </Badge>
                <Badge tone={phoneTools?.adbKeyboardApkPath ? 'emerald' : 'slate'}>
                  {phoneTools?.adbKeyboardApkPath ? '✓ ADBKeyboard.apk พร้อม' : 'ADBKeyboard ยังไม่ได้โหลด'}
                </Badge>
              </div>
            </div>
            <Button
              variant={phoneTools?.scrcpyPath ? 'secondary' : 'primary'}
              disabled={installingTools}
              onClick={async () => {
                setInstallingTools(true);
                try {
                  const res = await rpc<NonNullable<typeof phoneTools> & { tag?: string }>('phone.installTools');
                  setPhoneTools(res);
                  await refresh();
                  notify(
                    isTh
                      ? `ดาวน์โหลดชุดเชื่อมมือถือ scrcpy ${res.tag || ''} + ADB + ADBKeyboard เรียบร้อย!`
                      : 'Downloaded scrcpy + ADB + ADBKeyboard!',
                  );
                } catch (err) {
                  notify(err instanceof Error ? err.message : String(err), 'error');
                } finally {
                  setInstallingTools(false);
                }
              }}
            >
              {installingTools ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              {installingTools
                ? isTh
                  ? 'กำลังดาวน์โหลด (~12 MB)...'
                  : 'Downloading...'
                : phoneTools?.scrcpyPath
                  ? isTh
                    ? 'อัปเดตชุดเชื่อมมือถือ'
                    : 'Re-download Phone Tools'
                  : isTh
                    ? 'ดาวน์โหลดชุดเชื่อมมือถือ (ADB + scrcpy + คีย์บอร์ดไทย)'
                    : 'Download Phone Tools (ADB + scrcpy)'}
            </Button>
          </Card>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="space-y-4 p-5 lg:col-span-7">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="h-5 w-5 text-teal-500" />
                <h2 className="text-base font-bold">
                  {isTh ? 'มือถือ Android ที่เชื่อมต่อ (ADB)' : 'Connected Android Devices'}
                </h2>
              </div>
              <Button
                size="sm"
                variant="primary"
                onClick={async () => {
                  const res = await rpc<NonNullable<typeof adbInfo>>('phone.devices');
                  setAdbInfo(res);
                  notify(res.devices.length ? `พบมือถือ ${res.devices.length} เครื่อง` : res.message, res.devices.length ? 'ok' : 'info');
                }}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {isTh ? 'สแกนมือถือ USB' : 'Scan USB'}
              </Button>
            </div>

            {!adbInfo ? (
              <div className="rounded-xl border border-dashed border-[var(--studio-border)] p-8 text-center text-xs text-[var(--studio-muted)]">
                {isTh
                  ? 'เสียบสาย USB เปิด USB Debugging แล้วกด "สแกนมือถือ USB" เพื่อผูกเครื่องกับบัญชี Shopee / TikTok'
                  : 'Connect Android phone via USB and click Scan USB to bind to a Shopee/TikTok account.'}
              </div>
            ) : adbInfo.devices.length === 0 ? (
              <div className="rounded-xl bg-[var(--studio-surface-2)] p-4 text-xs text-[var(--studio-muted)]">
                <div className="font-bold text-[var(--studio-ink)]">{isTh ? 'ยังไม่พบมือถือ' : 'No Devices Detected'}</div>
                <p className="mt-1">{adbInfo.message}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {adbInfo.devices.map((d) => {
                  const boundAccounts = db.accounts.filter((a) => a.adbDeviceSerial === d.serial);
                  const diag = diagBySerial[d.serial];
                  const bindableAccounts = db.accounts.filter(
                    (a) => a.platform === 'shopee' || a.platform === 'tiktok',
                  );
                  return (
                    <div
                      key={d.serial}
                      className="space-y-3 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)]/40 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold">📱 {d.model}</div>
                          <div className="font-mono text-xs text-[var(--studio-muted)]">{d.serial}</div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Badge tone={d.state === 'device' ? 'emerald' : 'amber'}>
                            {d.state === 'device' ? 'ต่ออยู่' : 'รออนุญาตบนมือถือ'}
                          </Badge>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={testingSerial === d.serial}
                            onClick={async () => {
                              setTestingSerial(d.serial);
                              try {
                                const res = await rpc<typeof diag>('phone.test', { serial: d.serial });
                                if (res) {
                                  setDiagBySerial((prev) => ({ ...prev, [d.serial]: res }));
                                  notify(res.message, res.ok ? 'ok' : 'error');
                                }
                              } finally {
                                setTestingSerial(null);
                              }
                            }}
                          >
                            {testingSerial === d.serial ? '...' : 'ทดสอบเครื่อง'}
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={async () => {
                              const res = await rpc<{ ok: boolean; message: string }>('phone.mirror', {
                                serial: d.serial,
                              });
                              notify(res.message, res.ok ? 'ok' : 'error');
                            }}
                          >
                            <MonitorPlay className="h-3.5 w-3.5 text-teal-500" /> จอสด
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={installingKbSerial === d.serial}
                            onClick={async () => {
                              setInstallingKbSerial(d.serial);
                              try {
                                const res = await rpc<{ ok: boolean; message: string }>(
                                  'phone.installKeyboard',
                                  { serial: d.serial },
                                );
                                notify(res.message, res.ok ? 'ok' : 'error');
                              } finally {
                                setInstallingKbSerial(null);
                              }
                            }}
                          >
                            <Keyboard className="h-3.5 w-3.5 text-amber-500" />
                            {installingKbSerial === d.serial ? '...' : 'ลงคีย์บอร์ดไทย'}
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={async () => {
                              const shot = await rpc<{ ok: boolean; dataUrl?: string; error?: string }>(
                                'phone.screenshot',
                                { serial: d.serial },
                              );
                              if (shot.ok && shot.dataUrl) {
                                setScreenPreview({ serial: d.serial, dataUrl: shot.dataUrl });
                              } else {
                                notify(shot.error || 'ดึงภาพหน้าจอไม่สำเร็จ', 'error');
                              }
                            }}
                          >
                            แคปจอ
                          </Button>
                        </div>
                      </div>

                      {diag && (
                        <div className="flex flex-wrap gap-1.5 text-[11px]">
                          <Badge tone="slate">Android {diag.androidVersion || '-'}</Badge>
                          <Badge tone="slate">{diag.resolution || '-'}</Badge>
                          <Badge tone={diag.shopeeInstalled ? 'emerald' : 'rose'}>
                            {diag.shopeeInstalled ? '✓ มีแอป Shopee' : '✗ ไม่พบ Shopee'}
                          </Badge>
                          <Badge tone={diag.adbKeyboardInstalled ? 'emerald' : 'amber'}>
                            {diag.adbKeyboardInstalled ? '✓ ADBKeyboard พร้อม' : 'ใช้ Clipboard พิมพ์ไทย'}
                          </Badge>
                        </div>
                      )}

                      {/* Bind device to Shopee / TikTok account */}
                      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--studio-border)] pt-2.5">
                        <span className="text-xs font-semibold text-[var(--studio-muted)]">
                          {isTh ? 'ผูกกับบัญชี:' : 'Bind to account:'}
                        </span>
                        <Select
                          className="min-w-[200px] flex-1 py-1.5 text-xs"
                          value={boundAccounts[0]?.id || ''}
                          onChange={async (e) => {
                            const acctId = e.target.value;
                            await rpc('phone.bindAccount', {
                              accountId: acctId || null,
                              serial: d.serial,
                            });
                            await refresh();
                            notify(
                              acctId
                                ? isTh
                                  ? `ผูกมือถือ ${d.model} กับบัญชีเรียบร้อย!`
                                  : 'Bound device to account!'
                                : isTh
                                  ? 'ยกเลิกการผูกมือถือแล้ว'
                                  : 'Unbound device',
                            );
                          }}
                        >
                          <option value="">-- ยังไม่ผูกบัญชี --</option>
                          {bindableAccounts.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.label} ({a.platform.toUpperCase()})
                            </option>
                          ))}
                        </Select>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Bound Accounts Overview */}
            {db.accounts.some((a) => a.adbDeviceSerial) && (
              <div className="space-y-2 border-t border-[var(--studio-border)] pt-3">
                <div className="text-xs font-bold uppercase text-[var(--studio-muted)]">
                  {isTh ? 'บัญชีที่ผูกมือถือไว้แล้ว' : 'Bound Accounts'}
                </div>
                {db.accounts
                  .filter((a) => a.adbDeviceSerial)
                  .map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between rounded-lg bg-[var(--studio-surface-2)] px-3 py-2 text-xs"
                    >
                      <span>
                        <b>{a.label}</b> ({a.platform.toUpperCase()}) → <code>{a.adbDeviceSerial}</code>
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await rpc('phone.bindAccount', { accountId: a.id, serial: null });
                          await refresh();
                        }}
                        className="text-rose-500 hover:underline cursor-pointer"
                      >
                        ยกเลิกผูก
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </Card>

          <Card className="space-y-3 p-5 lg:col-span-5">
            <h2 className="text-base font-bold">
              {isTh ? 'เตรียมมือถือ (ทำครั้งเดียวต่อเครื่อง)' : 'One-Time Android Setup Guide'}
            </h2>
            <ol className="list-decimal space-y-2.5 pl-5 text-xs text-[var(--studio-muted)]">
              <li>ตั้งค่า → เกี่ยวกับโทรศัพท์ → แตะ “หมายเลขบิลด์” 7 ครั้งเพื่อเปิดโหมดนักพัฒนา</li>
              <li>ตัวเลือกสำหรับนักพัฒนา → เปิด “การแก้ไขข้อบกพร่อง USB (USB Debugging)”</li>
              <li>สำหรับ Xiaomi / Redmi / POCO / OPPO / vivo: เปิด “การตั้งค่าความปลอดภัย USB” เพิ่มเติม</li>
              <li>เสียบสาย USB เลือกโหมดถ่ายโอนไฟล์ แล้วกด “อนุญาตเสมอ” บนหน้าจอมือถือ</li>
              <li>ติดตั้งแอป Shopee และล็อกอินบัญชีที่จะใช้โพสต์ จากนั้นเลือกผูกบัญชีทางซ้ายมือ (แนะนำติดตั้ง ADBKeyboard สำหรับพิมพ์ไทย)</li>
            </ol>

            {screenPreview && (
              <div className="mt-4 space-y-2 border-t border-[var(--studio-border)] pt-3">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span>หน้าจอมือถือ ({screenPreview.serial})</span>
                  <button
                    type="button"
                    onClick={() => setScreenPreview(null)}
                    className="text-[var(--studio-muted)] hover:underline cursor-pointer"
                  >
                    ปิด
                  </button>
                </div>
                <img
                  src={screenPreview.dataUrl}
                  alt="Phone screen"
                  className="mx-auto max-h-96 rounded-xl border border-[var(--studio-border)] object-contain"
                />
              </div>
            )}
          </Card>
        </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Add Account Form */}
          <Card className="p-5">
            <h2 className="mb-4 text-base font-bold">
              {tab === 'facebook'
                ? isTh
                  ? 'เชื่อมเพจ Facebook'
                  : 'Connect Facebook Page'
                : isTh
                  ? `เพิ่มบัญชี ${tab.toUpperCase()}`
                  : `Add ${tab.toUpperCase()} Account`}
            </h2>
            <form onSubmit={handleAdd} className="space-y-3">
              {tab === 'provider' && (
                <div>
                  <FieldLabel>AI Video Provider</FieldLabel>
                  <Select
                    value={providerKind}
                    onChange={(e) => setProviderKind(e.target.value as 'google_flow' | 'meta_ai')}
                  >
                    <option value="google_flow">Google Flow (Veo)</option>
                    <option value="meta_ai">Meta AI Studio</option>
                  </Select>
                </div>
              )}

              <div>
                <FieldLabel>{isTh ? 'ชื่อที่ใช้เรียก' : 'Account Label'}</FieldLabel>
                <Input
                  placeholder={isTh ? 'เช่น ช่องหลัก / ร้านของใช้บ้าน' : 'e.g. Main Channel'}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  required
                />
              </div>

              <div>
                <FieldLabel>Handle / Page ID</FieldLabel>
                <Input placeholder="@channel" value={handle} onChange={(e) => setHandle(e.target.value)} />
              </div>

              {tab === 'facebook' && (
                <div className="space-y-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-3">
                  <FieldLabel>
                    <KeyRound className="mr-1 inline h-3 w-3" /> Page Access Token (ไม่บังคับ)
                  </FieldLabel>
                  <Input
                    type="password"
                    placeholder="EAA..."
                    value={fbToken}
                    onChange={(e) => setFbToken(e.target.value)}
                  />
                  <div className="flex flex-wrap gap-1 pt-1">
                    {['pages_manage_posts', 'pages_read_engagement', 'pages_manage_engagement'].map((sc) => (
                      <code key={sc} className="rounded bg-[var(--studio-surface)] px-1.5 py-0.5 text-[10px]">
                        {sc}
                      </code>
                    ))}
                  </div>
                </div>
              )}

              <Button type="submit" variant="primary" disabled={busy} className="w-full">
                <Plus className="h-4 w-4" />
                {isTh ? 'บันทึกบัญชี' : 'Add Account'}
              </Button>
            </form>

            <div className="mt-4 rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs text-[var(--studio-muted)]">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--studio-ink)]">
                <ShieldCheck className="h-4 w-4 text-teal-500" />
                {isTh ? 'แยก Session Partition อิสระ' : 'Isolated Session Storage'}
              </div>
              <p className="mt-1">
                {isTh
                  ? 'คุกกี้ของแต่ละบัญชีเก็บแยกเฉพาะในเครื่องของคุณ ล็อกอินหลายช่องได้ไม่ชนกัน'
                  : 'Each account uses an isolated browser partition on your machine.'}
              </p>
            </div>
          </Card>

          {/* Accounts List */}
          <div className="space-y-3 lg:col-span-2">
            {shownAccounts.length === 0 ? (
              <EmptyState
                icon={<Users className="h-6 w-6" />}
                title={isTh ? `ยังไม่มีบัญชีในแท็บ ${tab.toUpperCase()}` : `No ${tab} accounts yet`}
                description={isTh ? 'เพิ่มบัญชีทางด้านซ้ายแล้วกด "เข้าสู่ระบบ" เพื่อเปิดหน้าต่างล็อกอินแยก Session' : 'Add an account on the left to start.'}
              />
            ) : (
              shownAccounts.map((acct) => (
                <Card key={acct.id} className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-bold">{acct.label}</h3>
                        <Badge tone={acct.status === 'connected' ? 'emerald' : 'amber'}>
                          {acct.status === 'connected' && <CheckCircle2 className="h-3 w-3" />}
                          {acct.status === 'connected' ? 'เข้าสู่ระบบแล้ว' : 'ยังไม่ได้เข้าสู่ระบบ'}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--studio-muted)]">
                        {acct.platform.toUpperCase()} {acct.handle ? `• ${acct.handle}` : ''} {acct.notes ? `• ${acct.notes}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="primary" onClick={() => void openSession(acct.id, 'login')}>
                        <ExternalLink className="h-3.5 w-3.5" />
                        {isTh ? 'เข้าสู่ระบบ' : 'Login'}
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => void openSession(acct.id, 'studio')}>
                        Studio
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        title="ออกจากระบบ"
                        onClick={async () => {
                          await rpc('accounts.logout', { id: acct.id });
                          await refresh();
                          notify('ล้างคุกกี้ Session แล้ว', 'info');
                        }}
                      >
                        <LogOut className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          await rpc('accounts.delete', { id: acct.id });
                          await refresh();
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                      </Button>
                    </div>
                  </div>
                </Card>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
