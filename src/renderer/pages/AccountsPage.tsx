import React, { useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  LogOut,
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
        /* PHONES PANEL (Android ADB Setup + Scanner + Calibration matching PhonesPanel.tsx!) */
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="space-y-4 p-5 lg:col-span-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="h-5 w-5 text-teal-500" />
                <h2 className="text-base font-bold">{isTh ? 'มือถือ Android ที่เชื่อมต่อ (ADB)' : 'Connected Android Devices'}</h2>
              </div>
              <Button
                size="sm"
                variant="primary"
                onClick={async () => setAdbInfo(await rpc<NonNullable<typeof adbInfo>>('phone.devices'))}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {isTh ? 'สแกนมือถือ USB' : 'Scan USB'}
              </Button>
            </div>

            {!adbInfo ? (
              <div className="rounded-xl border border-dashed border-[var(--studio-border)] p-8 text-center text-xs text-[var(--studio-muted)]">
                {isTh ? 'เสียบสาย USB แล้วกด "สแกนมือถือ USB" เพื่อตรวจจับเครื่อง' : 'Connect Android phone via USB and click Scan USB.'}
              </div>
            ) : adbInfo.devices.length === 0 ? (
              <div className="rounded-xl bg-[var(--studio-surface-2)] p-4 text-xs text-[var(--studio-muted)]">
                <div className="font-bold text-[var(--studio-ink)]">{isTh ? 'ยังไม่พบมือถือ' : 'No Devices Detected'}</div>
                <p className="mt-1">{adbInfo.message}</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {adbInfo.devices.map((d) => (
                  <div key={d.serial} className="flex items-center justify-between rounded-xl border border-[var(--studio-border)] p-3.5">
                    <div>
                      <div className="text-sm font-bold">📱 {d.model}</div>
                      <div className="font-mono text-xs text-[var(--studio-muted)]">{d.serial}</div>
                    </div>
                    <Badge tone={d.state === 'device' ? 'emerald' : 'amber'}>
                      {d.state === 'device' ? 'ต่ออยู่' : 'รออนุญาตบนมือถือ'}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="space-y-3 p-5 lg:col-span-6">
            <h2 className="text-base font-bold">
              {isTh ? 'เตรียมมือถือ (ทำครั้งเดียวต่อเครื่อง)' : 'One-Time Android Setup Guide'}
            </h2>
            <ol className="space-y-2.5 text-xs text-[var(--studio-muted)] list-decimal pl-5">
              <li>ตั้งค่า → เกี่ยวกับโทรศัพท์ → แตะ “หมายเลขบิลด์” 7 ครั้งเพื่อเปิดโหมดนักพัฒนา</li>
              <li>ตัวเลือกสำหรับนักพัฒนา → เปิด “การแก้ไขข้อบกพร่อง USB (USB Debugging)”</li>
              <li>สำหรับ Xiaomi / Redmi / POCO / OPPO / vivo: เปิด “การตั้งค่าความปลอดภัย USB” เพิ่มเติม</li>
              <li>เสียบสาย USB เลือกโหมดถ่ายโอนไฟล์ แล้วกด “อนุญาตเสมอ” บนหน้าจอมือถือ</li>
              <li>ติดตั้งแอป Shopee / TikTok และล็อกอินบัญชีที่จะใช้โพสต์ (แนะนำติดตั้ง ADBKeyboard สำหรับพิมพ์ไทย)</li>
            </ol>
          </Card>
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
