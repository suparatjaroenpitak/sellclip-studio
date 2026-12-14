import React, { useMemo, useState } from 'react';
import { Droplet, ImagePlus, Plus, Save, Trash2 } from 'lucide-react';
import { THAI_FONT_CATALOG } from '@shared/defaults';
import { buildFfmpegWatermarkFilter } from '@shared/watermark-math';
import type {
  WatermarkAnimationMode,
  WatermarkDirection,
  WatermarkPreset,
} from '@shared/types';
import { fileToDataUrl, rpc } from '@renderer/lib/api';
import { useStudio } from '@renderer/lib/store';
import { WatermarkCanvas } from '@renderer/components/WatermarkCanvas';
import {
  Badge,
  Button,
  Card,
  FieldLabel,
  Input,
  PageHeader,
  Select,
} from '@renderer/components/ui';

function blankPreset(): WatermarkPreset {
  return {
    id: '',
    accountId: null,
    name: 'ลายน้ำใหม่ของบัญชี',
    kind: 'text',
    text: '@MyAffiliateShop • กดตะกร้า',
    imagePath: null,
    fontFamily: 'IBM Plex Sans Thai',
    fontSize: 34,
    fontWeight: 700,
    shadowEnabled: true,
    color: '#ffffff',
    strokeColor: '#0f172a',
    strokeWidth: 4,
    boxEnabled: true,
    boxColor: '#0f172a',
    boxOpacity: 0.45,
    padding: 16,
    opacity: 0.9,
    positionX: 50,
    positionY: 84,
    animation: 'bounce',
    direction: 'rtl',
    speed: 3,
    scale: 1,
    showSec: 1.5,
    hideSec: 0.8,
    delaySec: 0,
    fadeInSec: 1.2,
    fadeOutSec: 1.2,
    randomIntervalSec: 2,
    randomTransition: 'cut',
    randomSeed: 42,
    loop: true,
    createdAt: new Date().toISOString(),
  };
}

export const WatermarksPage: React.FC = () => {
  const { db, lang, refresh, notify } = useStudio();
  const isTh = lang === 'th';

  const [editing, setEditing] = useState<WatermarkPreset>(() =>
    db?.watermarks[0] ? { ...blankPreset(), ...db.watermarks[0] } : blankPreset(),
  );
  const [saving, setSaving] = useState(false);

  const ffmpegExpr = useMemo(() => buildFfmpegWatermarkFilter(editing), [editing]);

  const handleUploadLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = await fileToDataUrl(file);
    setEditing((prev) => ({ ...prev, kind: 'image', imagePath: url }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await rpc<WatermarkPreset>('watermarks.save', {
        ...editing,
        id: editing.id || undefined,
      });
      setEditing({ ...blankPreset(), ...saved });
      await refresh();
      notify(isTh ? 'บันทึกลายน้ำเรียบร้อย!' : 'Watermark preset saved!');
    } finally {
      setSaving(false);
    }
  };

  if (!db) return null;

  return (
    <div className="space-y-5">
      <PageHeader
        title={isTh ? 'ลายน้ำของบัญชี' : 'Account Watermarks'}
        subtitle={
          isTh
            ? 'ออกแบบลายน้ำข้อความฟอนต์ไทย (OFL) หรือรูปโลโก้ PNG ลากวางบนภาพตัวอย่างได้ทันที รองรับครบทุกโหมดเคลื่อนไหว'
            : 'Design animated Thai text or PNG logo watermarks, drag directly on the 9:16 preview, and bind presets per account.'
        }
        actions={
          <>
            <Button variant="secondary" onClick={() => setEditing(blankPreset())}>
              <Plus className="h-4 w-4" />
              {isTh ? 'สร้างลายน้ำใหม่' : 'New Watermark'}
            </Button>
            <Button variant="primary" onClick={() => void handleSave()} disabled={saving}>
              <Save className="h-4 w-4" />
              {saving ? '...' : isTh ? 'บันทึกลายน้ำ' : 'Save Watermark'}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Saved Presets Column */}
        <div className="space-y-2.5 lg:col-span-3">
          <div className="text-xs font-bold uppercase tracking-wider text-[var(--studio-muted)]">
            {isTh ? 'รายการลายน้ำ' : 'Watermarks'} ({db.watermarks.length})
          </div>
          {db.watermarks.map((wm) => {
            const active = editing.id === wm.id;
            const boundAcct = db.accounts.find((a) => a.id === wm.accountId);
            return (
              <Card
                key={wm.id}
                className={`cursor-pointer p-3.5 transition ${
                  active ? 'border-teal-500 ring-2 ring-teal-500/25' : 'hover:border-teal-500/40'
                }`}
              >
                <div
                  onClick={() => setEditing({ ...blankPreset(), ...wm })}
                  className="flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold">{wm.name}</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <Badge tone="teal">{wm.animation}</Badge>
                      <Badge tone="slate">{wm.kind}</Badge>
                      {boundAcct && <Badge tone="amber">{boundAcct.label}</Badge>}
                    </div>
                  </div>
                  <button
                    onClick={async (e) => {
                      e.stopPropagation();
                      await rpc('watermarks.delete', { id: wm.id });
                      await refresh();
                      notify(isTh ? 'ลบลายน้ำแล้ว' : 'Deleted', 'info');
                    }}
                    className="rounded-lg p-1 hover:bg-[var(--studio-surface-2)] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                  </button>
                </div>
              </Card>
            );
          })}
        </div>

        {/* Fine-Grained Controls */}
        <Card className="space-y-4 p-5 lg:col-span-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <FieldLabel>{isTh ? 'ชื่อลายน้ำ' : 'Preset Name'}</FieldLabel>
              <Input
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel>{isTh ? 'ผูกกับบัญชี (ไม่บังคับ)' : 'Account Binding'}</FieldLabel>
              <Select
                value={editing.accountId || ''}
                onChange={(e) => setEditing({ ...editing, accountId: e.target.value || null })}
              >
                <option value="">{isTh ? 'ใช้ร่วมกันทุกบัญชี' : 'Shared across accounts'}</option>
                {db.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label} ({a.platform})
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="flex gap-2">
            <Button
              size="sm"
              variant={editing.kind === 'text' ? 'primary' : 'secondary'}
              onClick={() => setEditing({ ...editing, kind: 'text' })}
            >
              {isTh ? 'พิมพ์ข้อความ' : 'Text'}
            </Button>
            <Button
              size="sm"
              variant={editing.kind === 'image' ? 'primary' : 'secondary'}
              onClick={() => setEditing({ ...editing, kind: 'image' })}
            >
              {isTh ? 'รูปโลโก้ PNG' : 'Image Logo'}
            </Button>
          </div>

          {editing.kind === 'text' ? (
            <>
              <div>
                <FieldLabel>{isTh ? 'พิมพ์ข้อความ' : 'Watermark Text'}</FieldLabel>
                <Input
                  value={editing.text}
                  onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <FieldLabel>{isTh ? 'ฟอนต์ในแอป (เหมือนกันทุกเครื่อง)' : 'Bundled Thai Font (OFL)'}</FieldLabel>
                  <Select
                    value={editing.fontFamily}
                    onChange={(e) => setEditing({ ...editing, fontFamily: e.target.value })}
                  >
                    {THAI_FONT_CATALOG.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <FieldLabel>
                    {isTh ? 'ขนาดตัวอักษร' : 'Font Size'}: {editing.fontSize}px
                  </FieldLabel>
                  <input
                    type="range"
                    min={18}
                    max={72}
                    value={editing.fontSize}
                    onChange={(e) => setEditing({ ...editing, fontSize: Number(e.target.value) })}
                    className="w-full accent-teal-600"
                  />
                </div>
              </div>

              {/* Bold, Shadow, Background, Stroke */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <FieldLabel>{isTh ? 'สีข้อความ' : 'Color'}</FieldLabel>
                  <Input
                    type="color"
                    className="h-9 p-1"
                    value={editing.color}
                    onChange={(e) => setEditing({ ...editing, color: e.target.value })}
                  />
                </div>
                <div>
                  <FieldLabel>{isTh ? 'เส้นขอบ' : 'Stroke'}</FieldLabel>
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="color"
                      className="h-9 w-12 p-1"
                      value={editing.strokeColor}
                      onChange={(e) => setEditing({ ...editing, strokeColor: e.target.value })}
                    />
                    <Input
                      type="number"
                      min={0}
                      max={10}
                      value={editing.strokeWidth}
                      onChange={(e) => setEditing({ ...editing, strokeWidth: Number(e.target.value) })}
                    />
                  </div>
                </div>
                <div>
                  <FieldLabel>{isTh ? 'พื้นหลัง' : 'Background'}</FieldLabel>
                  <div className="flex items-center gap-1.5 pt-1">
                    <input
                      type="checkbox"
                      checked={editing.boxEnabled}
                      onChange={(e) => setEditing({ ...editing, boxEnabled: e.target.checked })}
                      className="h-4 w-4 accent-teal-600"
                    />
                    <input
                      type="color"
                      value={editing.boxColor}
                      onChange={(e) => setEditing({ ...editing, boxColor: e.target.value })}
                      className="h-7 w-10 rounded border border-[var(--studio-border)]"
                    />
                  </div>
                </div>
                <div>
                  <FieldLabel>{isTh ? 'ตัวหนา / เงา' : 'Bold / Shadow'}</FieldLabel>
                  <div className="flex items-center gap-2 pt-1.5 text-xs">
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editing.fontWeight >= 700}
                        onChange={(e) =>
                          setEditing({ ...editing, fontWeight: e.target.checked ? 700 : 400 })
                        }
                        className="accent-teal-600"
                      />
                      B
                    </label>
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editing.shadowEnabled !== false}
                        onChange={(e) => setEditing({ ...editing, shadowEnabled: e.target.checked })}
                        className="accent-teal-600"
                      />
                      {isTh ? 'เงา' : 'S'}
                    </label>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div>
              <FieldLabel>{isTh ? 'เปลี่ยนรูปโลโก้ PNG โปร่งแสง' : 'Upload Logo PNG'}</FieldLabel>
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--studio-border)] py-5 text-sm font-medium hover:border-teal-500">
                <ImagePlus className="h-5 w-5 text-teal-600" />
                {editing.imagePath ? 'Logo ready — Click to change' : 'Choose PNG / WebP'}
                <input type="file" accept="image/*" className="hidden" onChange={(e) => void handleUploadLogo(e)} />
              </label>
            </div>
          )}

          {/* Animation Mode Selector + Per-Mode Params */}
          <div className="space-y-3 border-t border-[var(--studio-border)] pt-3">
            <div>
              <FieldLabel>{isTh ? 'โหมดการเคลื่อนไหว' : 'Animation Mode'}</FieldLabel>
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                {(
                  [
                    { id: 'static', label: 'นิ่ง' },
                    { id: 'blink', label: 'กะพริบ' },
                    { id: 'move', label: 'เคลื่อนที่' },
                    { id: 'bounce', label: 'เด้ง' },
                    { id: 'fade', label: 'เฟด' },
                    { id: 'random', label: 'สุ่ม' },
                  ] as Array<{ id: WatermarkAnimationMode; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setEditing({ ...editing, animation: m.id })}
                    className={`rounded-xl py-1.5 text-xs font-semibold cursor-pointer transition ${
                      editing.animation === m.id
                        ? 'bg-teal-600 text-white'
                        : 'border border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted)]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {editing.animation === 'blink' && (
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <FieldLabel>{isTh ? 'แสดง (วิ)' : 'Show (s)'}</FieldLabel>
                  <Input
                    type="number"
                    step="0.1"
                    value={editing.showSec ?? 1.5}
                    onChange={(e) => setEditing({ ...editing, showSec: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <FieldLabel>{isTh ? 'ซ่อน (วิ)' : 'Hide (s)'}</FieldLabel>
                  <Input
                    type="number"
                    step="0.1"
                    value={editing.hideSec ?? 0.8}
                    onChange={(e) => setEditing({ ...editing, hideSec: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <FieldLabel>{isTh ? 'เริ่มหลัง (วิ)' : 'Delay (s)'}</FieldLabel>
                  <Input
                    type="number"
                    step="0.1"
                    value={editing.delaySec ?? 0}
                    onChange={(e) => setEditing({ ...editing, delaySec: Number(e.target.value) })}
                  />
                </div>
              </div>
            )}

            {editing.animation === 'move' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldLabel>{isTh ? 'ทิศทาง' : 'Direction'}</FieldLabel>
                  <Select
                    value={editing.direction}
                    onChange={(e) => setEditing({ ...editing, direction: e.target.value as WatermarkDirection })}
                  >
                    <option value="rtl">ขวา → ซ้าย (RTL)</option>
                    <option value="ltr">ซ้าย → ขวา (LTR)</option>
                    <option value="btt">ล่าง → บน (BTT)</option>
                    <option value="ttb">บน → ล่าง (TTB)</option>
                  </Select>
                </div>
                <div>
                  <FieldLabel>{isTh ? 'ความเร็ว' : 'Speed'}</FieldLabel>
                  <Select
                    value={editing.speed <= 2 ? 'slow' : editing.speed <= 5 ? 'normal' : 'fast'}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        speed: e.target.value === 'slow' ? 2 : e.target.value === 'normal' ? 4 : 8,
                      })
                    }
                  >
                    <option value="slow">{isTh ? 'ช้า' : 'Slow'}</option>
                    <option value="normal">{isTh ? 'ปกติ' : 'Normal'}</option>
                    <option value="fast">{isTh ? 'เร็ว' : 'Fast'}</option>
                  </Select>
                </div>
              </div>
            )}

            {editing.animation === 'fade' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldLabel>{isTh ? 'เฟดเข้า (วิ)' : 'Fade In (s)'}</FieldLabel>
                  <Input
                    type="number"
                    step="0.1"
                    value={editing.fadeInSec ?? 1.2}
                    onChange={(e) => setEditing({ ...editing, fadeInSec: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <FieldLabel>{isTh ? 'เฟดออก (วิ)' : 'Fade Out (s)'}</FieldLabel>
                  <Input
                    type="number"
                    step="0.1"
                    value={editing.fadeOutSec ?? 1.2}
                    onChange={(e) => setEditing({ ...editing, fadeOutSec: Number(e.target.value) })}
                  />
                </div>
              </div>
            )}

            {editing.animation === 'random' && (
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <FieldLabel>{isTh ? 'เปลี่ยนทุก (วิ)' : 'Every (s)'}</FieldLabel>
                  <Input
                    type="number"
                    step="0.5"
                    value={editing.randomIntervalSec ?? 2}
                    onChange={(e) => setEditing({ ...editing, randomIntervalSec: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <FieldLabel>{isTh ? 'การเปลี่ยน' : 'Transition'}</FieldLabel>
                  <Select
                    value={editing.randomTransition || 'cut'}
                    onChange={(e) =>
                      setEditing({ ...editing, randomTransition: e.target.value as 'cut' | 'slide' })
                    }
                  >
                    <option value="cut">{isTh ? 'ตัด' : 'Cut'}</option>
                    <option value="slide">{isTh ? 'เลื่อน' : 'Slide'}</option>
                  </Select>
                </div>
                <div>
                  <FieldLabel>{isTh ? 'ค่าสุ่ม (Seed)' : 'Seed'}</FieldLabel>
                  <Input
                    type="number"
                    value={editing.randomSeed ?? 42}
                    onChange={(e) => setEditing({ ...editing, randomSeed: Number(e.target.value) })}
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel>{isTh ? 'ความทึบ' : 'Opacity'}: {Math.round(editing.opacity * 100)}%</FieldLabel>
                <input
                  type="range"
                  min={15}
                  max={100}
                  value={Math.round(editing.opacity * 100)}
                  onChange={(e) => setEditing({ ...editing, opacity: Number(e.target.value) / 100 })}
                  className="w-full accent-teal-600"
                />
              </div>
              <div>
                <FieldLabel>X: {editing.positionX}%</FieldLabel>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={editing.positionX}
                  onChange={(e) => setEditing({ ...editing, positionX: Number(e.target.value) })}
                  className="w-full accent-teal-600"
                />
              </div>
              <div>
                <FieldLabel>Y: {editing.positionY}%</FieldLabel>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={editing.positionY}
                  onChange={(e) => setEditing({ ...editing, positionY: Number(e.target.value) })}
                  className="w-full accent-teal-600"
                />
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[var(--studio-surface-2)] p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-[var(--studio-muted)]">
              <Droplet className="h-3.5 w-3.5 text-teal-500" />
              FFmpeg Overlay Expression
            </div>
            <code className="mt-1 block break-all font-mono text-[11px] text-teal-600 dark:text-teal-300">
              {ffmpegExpr}
            </code>
          </div>
        </Card>

        {/* Interactive Drag-to-Position 9:16 Live Preview */}
        <Card className="flex flex-col items-center justify-center p-5 lg:col-span-4">
          <div className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--studio-muted)]">
            {isTh ? 'ภาพตัวอย่างสด (คลิกลากเพื่อย้ายตำแหน่ง)' : 'Interactive 9:16 Preview (Drag to Position)'}
          </div>
          <WatermarkCanvas
            preset={editing}
            width={256}
            height={455}
            onDragPosition={(x, y) => setEditing((prev) => ({ ...prev, positionX: x, positionY: y }))}
          />
          <p className="mt-3 text-center text-[11px] text-[var(--studio-muted)]">
            {editing.animation === 'static' || editing.animation === 'blink' || editing.animation === 'fade'
              ? isTh
                ? 'คลิกหรือลากบนกรอบด้านบนเพื่อจัดตำแหน่ง X / Y'
                : 'Drag anywhere on canvas to place watermark'
              : isTh
                ? 'โหมดนี้คำนวณตำแหน่งเคลื่อนไหวอัตโนมัติ เปลี่ยนเป็น "นิ่ง" เพื่อฟิกซ์ตำแหน่ง'
                : 'This mode animates position automatically.'}
          </p>
        </Card>
      </div>
    </div>
  );
};
