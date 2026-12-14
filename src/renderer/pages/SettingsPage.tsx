import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, FolderOpen, Save, ShieldCheck, Upload, XCircle } from 'lucide-react';
import { rpc } from '@renderer/lib/api';
import { useStudio } from '@renderer/lib/store';
import { Badge, Button, Card, FieldLabel, Input, PageHeader, Select } from '@renderer/components/ui';

export const SettingsPage: React.FC = () => {
  const { db, tools, lang, theme, refresh, notify, toggleLang, toggleTheme } = useStudio();
  const isTh = lang === 'th';

  const [backupScope, setBackupScope] = useState<'settings' | 'all'>('all');
  const [ffmpegPath, setFfmpegPath] = useState('');
  const [ffprobePath, setFfprobePath] = useState('');
  const [adbPath, setAdbPath] = useState('');
  const [defaultAspectRatio, setDefaultAspectRatio] = useState<'9:16' | '16:9' | '1:1'>('9:16');
  const [defaultDurationSec, setDefaultDurationSec] = useState(8);

  useEffect(() => {
    if (!db) return;
    setFfmpegPath(db.settings.ffmpegPath || '');
    setFfprobePath(db.settings.ffprobePath || '');
    setAdbPath(db.settings.adbPath || '');
    setDefaultAspectRatio(db.settings.defaultAspectRatio || '9:16');
    setDefaultDurationSec(db.settings.defaultDurationSec || 8);
  }, [db]);

  const handleSave = async () => {
    await rpc('settings.update', {
      ffmpegPath: ffmpegPath.trim(),
      ffprobePath: ffprobePath.trim(),
      adbPath: adbPath.trim(),
      defaultAspectRatio,
      defaultDurationSec,
    });
    await refresh();
    notify(isTh ? 'บันทึกตั้งค่าทั่วไปแล้ว' : 'Settings saved');
  };

  const handleExportBackup = async () => {
    const res = await rpc<{ savedPath: string | null; json: string }>('backup.export', { scope: backupScope });
    if (res.savedPath) {
      notify(`สำรองข้อมูลไว้ที่ ${res.savedPath}`);
    } else {
      const content =
        backupScope === 'settings' && db
          ? JSON.stringify({ scope: 'settings', settings: db.settings }, null, 2)
          : res.json;
      const blob = new Blob([content], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sellclip-backup-${backupScope}-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify(isTh ? 'ดาวน์โหลดไฟล์สำรองข้อมูลแล้ว' : 'Backup downloaded');
    }
  };

  if (!db) return null;

  return (
    <div className="space-y-5">
      <PageHeader
        title={isTh ? 'ตั้งค่าทั่วไป' : 'General Settings'}
        subtitle={
          isTh
            ? 'ที่เก็บข้อมูลของแอป การสำรองข้อมูล การกู้คืน และเครื่องมือ FFmpeg / ADB'
            : 'Local data folder, backup/restore scope, media binaries, language, and theme.'
        }
        actions={
          <Button variant="primary" onClick={() => void handleSave()}>
            <Save className="h-4 w-4" />
            {isTh ? 'บันทึกการตั้งค่า' : 'Save'}
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Data Folder + Backup + Restore (studio workflow*/}
        <div className="space-y-4">
          <Card className="space-y-3 p-5">
            <h2 className="text-base font-bold">📁 {isTh ? 'โฟลเดอร์เก็บข้อมูล' : 'Data Directory'}</h2>
            <div className="rounded-xl bg-[var(--studio-surface-2)] p-3 font-mono text-xs break-all">
              {tools?.dataDir}
            </div>
            <p className="text-xs text-[var(--studio-muted)]">
              การล็อกอินของบัญชี (TikTok, Shopee, Lazada, Meta) แยกเก็บในโปรไฟล์เฉพาะเครื่อง ไม่ถูกส่งออกภายนอก
            </p>
            <Button size="sm" variant="secondary" onClick={() => void rpc('system.revealDataDir')}>
              <FolderOpen className="h-4 w-4" />
              {isTh ? 'เปิดโฟลเดอร์เก็บข้อมูล' : 'Reveal Folder'}
            </Button>
          </Card>

          <Card className="space-y-3.5 p-5">
            <h2 className="text-base font-bold">💾 {isTh ? 'สำรองข้อมูล' : 'Backup Studio Data'}</h2>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={backupScope === 'all' ? 'primary' : 'secondary'}
                onClick={() => setBackupScope('all')}
              >
                ทั้งหมด รวมผลงาน
              </Button>
              <Button
                size="sm"
                variant={backupScope === 'settings' ? 'primary' : 'secondary'}
                onClick={() => setBackupScope('settings')}
              >
                เฉพาะการตั้งค่า
              </Button>
            </div>
            <Button variant="primary" size="sm" onClick={() => void handleExportBackup()}>
              <Download className="h-4 w-4" />
              {isTh ? 'ส่งออกไฟล์สำรอง (.json)' : 'Export Backup'}
            </Button>
          </Card>

          <Card className="space-y-3 p-5">
            <h2 className="text-base font-bold">♻️ {isTh ? 'กู้คืนข้อมูล' : 'Restore Backup'}</h2>
            <p className="text-xs text-[var(--studio-muted)]">
              เลือกไฟล์สำรอง .json เพื่อกู้คืนสินค้า พรีเซนเตอร์ สไตล์ ลายน้ำ และตั้งค่ากลับมา
            </p>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-4 py-2 text-xs font-semibold hover:border-teal-500">
              <Upload className="h-4 w-4" />
              {isTh ? 'เลือกไฟล์สำรองเพื่อกู้คืน' : 'Choose Backup JSON'}
              <input
                type="file"
                accept="application/json"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    await rpc('backup.restore', { json: await file.text() });
                    await refresh();
                    notify('กู้คืนข้อมูลสำรองเรียบร้อย!');
                  } catch (err) {
                    notify(err instanceof Error ? err.message : String(err), 'error');
                  }
                }}
              />
            </label>
          </Card>
        </div>

        {/* Media Engine + Theme/Language + Clean-Room Notice */}
        <div className="space-y-4">
          <Card className="space-y-4 p-5">
            <h2 className="text-base font-bold">{isTh ? 'หน้าตาแอป & ค่าเริ่มต้น' : 'Appearance & Defaults'}</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>ภาษา</FieldLabel>
                <Button variant="secondary" className="w-full" onClick={() => void toggleLang()}>
                  {lang === 'th' ? '🇹🇭 ภาษาไทย' : '🇺🇸 English'}
                </Button>
              </div>
              <div>
                <FieldLabel>ธีมสี</FieldLabel>
                <Button variant="secondary" className="w-full" onClick={() => void toggleTheme()}>
                  {theme === 'dark' ? '🌙 Dark Studio' : '☀️ Light Ivory'}
                </Button>
              </div>
              <div>
                <FieldLabel>สัดส่วนเริ่มต้น</FieldLabel>
                <Select
                  value={defaultAspectRatio}
                  onChange={(e) => setDefaultAspectRatio(e.target.value as typeof defaultAspectRatio)}
                >
                  <option value="9:16">9:16 แนวตั้ง</option>
                  <option value="1:1">1:1 จัตุรัส</option>
                  <option value="16:9">16:9 แนวนอน</option>
                </Select>
              </div>
              <div>
                <FieldLabel>ความยาวเริ่มต้น (วิ)</FieldLabel>
                <Input
                  type="number"
                  min={4}
                  max={24}
                  value={defaultDurationSec}
                  onChange={(e) => setDefaultDurationSec(Number(e.target.value))}
                />
              </div>
            </div>
          </Card>

          <Card className="space-y-3 p-5">
            <h2 className="text-base font-bold">{isTh ? 'เครื่องมือประมวลผลวิดีโอ (FFmpeg / ADB)' : 'Media Engines'}</h2>
            <div className="space-y-2 rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Video Engine</span>
                <Badge tone={tools?.ffmpegAvailable ? 'emerald' : 'amber'}>
                  {tools?.ffmpegAvailable ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                  {tools?.ffmpegPath?.includes('Browser Canvas') ? 'Web Canvas' : tools?.ffmpegAvailable ? 'FFmpeg Ready' : 'Missing'}
                </Badge>
              </div>
              {tools?.ffmpegVersion && <div className="truncate font-mono text-[10px] text-[var(--studio-muted)]">{tools.ffmpegVersion}</div>}
            </div>
            <div>
              <FieldLabel>Custom FFmpeg Path (Desktop)</FieldLabel>
              <Input value={ffmpegPath} onChange={(e) => setFfmpegPath(e.target.value)} placeholder="Auto-detect from PATH" />
            </div>
            <div>
              <FieldLabel>Custom ffprobe / ADB Path</FieldLabel>
              <div className="grid grid-cols-2 gap-2">
                <Input value={ffprobePath} onChange={(e) => setFfprobePath(e.target.value)} placeholder="ffprobe" />
                <Input value={adbPath} onChange={(e) => setAdbPath(e.target.value)} placeholder="adb" />
              </div>
            </div>
          </Card>

          <Card className="flex items-start gap-3 p-4">
            <ShieldCheck className="h-5 w-5 shrink-0 text-teal-500" />
            <div className="text-xs text-[var(--studio-muted)]">
              <div className="font-bold text-[var(--studio-ink)]">SellClip Studio — Clean-Room MIT Open Source</div>
              <p className="mt-1">
                ซอฟต์แวร์พัฒนาใหม่ทั้งหมดภายใต้ MIT License ใช้ฟอนต์ไทย SIL OFL 1.1 และเอนจิน FFmpeg/Canvas โอเพ่นซอร์ส ไม่ติดลิขสิทธิ์
              </p>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
};
