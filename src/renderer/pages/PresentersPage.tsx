import React, { useState } from 'react';
import { ImagePlus, Plus, Star, Trash2, UserCircle2 } from 'lucide-react';
import type { PresenterProfile } from '@shared/types';
import { fileToDataUrl, resolveMediaUrl, rpc } from '@renderer/lib/api';
import { useStudio } from '@renderer/lib/store';
import {
  Badge,
  Button,
  Card,
  FieldLabel,
  Input,
  PageHeader,
  Select,
  Textarea,
} from '@renderer/components/ui';

export const PresentersPage: React.FC = () => {
  const { db, lang, refresh, notify } = useStudio();
  const isTh = lang === 'th';

  const [name, setName] = useState('');
  const [role, setRole] = useState('Lifestyle Reviewer');
  const [gender, setGender] = useState<PresenterProfile['gender']>('female');
  const [ageRange, setAgeRange] = useState('24-30');
  const [tone, setTone] = useState('Friendly, clear, energetic');
  const [wardrobe, setWardrobe] = useState('Clean minimalist casual');
  const [promptDescriptor, setPromptDescriptor] = useState('');
  const [avatarDataUrl, setAvatarDataUrl] = useState<string | null>(null);

  const handleAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarDataUrl(await fileToDataUrl(file));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await rpc('presenters.create', {
      name: name.trim(),
      role: role.trim(),
      gender,
      ageRange,
      tone,
      wardrobe,
      promptDescriptor:
        promptDescriptor.trim() ||
        `Thai ${gender} creator (${ageRange}), ${wardrobe}, ${tone} vibe`,
      avatarUrl: avatarDataUrl,
    });
    setName('');
    setPromptDescriptor('');
    setAvatarDataUrl(null);
    await refresh();
    notify(isTh ? 'เพิ่มพรีเซนเตอร์เรียบร้อยแล้ว' : 'Presenter added');
  };

  if (!db) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={isTh ? 'พรีเซนเตอร์ AI & คาแรคเตอร์ประจำช่อง' : 'AI Presenters & Personas'}
        subtitle={
          isTh
            ? 'สร้างโปรไฟล์พรีเซนเตอร์เพื่อควบคุมบุคลิก เสื้อผ้า และโทนเสียงให้ทุกคลิปของช่องดูเป็นเอกลักษณ์เดียวกัน'
            : 'Define reusable virtual presenter personas, wardrobe, and voice tone for consistent channel identity.'
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="p-5">
          <h2 className="mb-4 text-base font-bold">
            {isTh ? 'สร้างพรีเซนเตอร์ใหม่' : 'New Presenter'}
          </h2>
          <form onSubmit={handleCreate} className="space-y-3">
            <div>
              <FieldLabel>{isTh ? 'ชื่อพรีเซนเตอร์' : 'Name'}</FieldLabel>
              <Input
                placeholder={isTh ? 'เช่น น้องแพร (สายบิวตี้)' : 'e.g. Nong Pear (Beauty)'}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <FieldLabel>{isTh ? 'เพศ' : 'Gender'}</FieldLabel>
                <Select
                  value={gender}
                  onChange={(e) => setGender(e.target.value as PresenterProfile['gender'])}
                >
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="neutral">Faceless / Neutral</option>
                </Select>
              </div>
              <div>
                <FieldLabel>{isTh ? 'ช่วงอายุ' : 'Age Range'}</FieldLabel>
                <Input value={ageRange} onChange={(e) => setAgeRange(e.target.value)} />
              </div>
            </div>
            <div>
              <FieldLabel>{isTh ? 'บทบาท / แนวช่อง' : 'Role'}</FieldLabel>
              <Input value={role} onChange={(e) => setRole(e.target.value)} />
            </div>
            <div>
              <FieldLabel>{isTh ? 'ชุดแต่งกาย' : 'Wardrobe'}</FieldLabel>
              <Input value={wardrobe} onChange={(e) => setWardrobe(e.target.value)} />
            </div>
            <div>
              <FieldLabel>{isTh ? 'โทนน้ำเสียง' : 'Delivery Tone'}</FieldLabel>
              <Input value={tone} onChange={(e) => setTone(e.target.value)} />
            </div>
            <div>
              <FieldLabel>{isTh ? 'รูปอ้างอิง (ไม่บังคับ)' : 'Reference Portrait (Optional)'}</FieldLabel>
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--studio-border)] py-2.5 text-xs font-medium hover:border-teal-500">
                <ImagePlus className="h-4 w-4 text-teal-600" />
                {avatarDataUrl ? 'Portrait ready ✓' : isTh ? 'อัปโหลดรูปหน้าอ้างอิง' : 'Upload portrait'}
                <input type="file" accept="image/*" className="hidden" onChange={(e) => void handleAvatar(e)} />
              </label>
            </div>
            <div>
              <FieldLabel>Prompt Descriptor</FieldLabel>
              <Textarea
                rows={3}
                placeholder="English descriptor appended to AI video prompts..."
                value={promptDescriptor}
                onChange={(e) => setPromptDescriptor(e.target.value)}
              />
            </div>
            <Button type="submit" variant="primary" className="w-full">
              <Plus className="h-4 w-4" />
              {isTh ? 'บันทึกพรีเซนเตอร์' : 'Save Presenter'}
            </Button>
          </form>
        </Card>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-2">
          {db.presenters.map((pr) => (
            <Card key={pr.id} className="flex flex-col justify-between p-4">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    {pr.avatarUrl ? (
                      <img
                        src={resolveMediaUrl(pr.avatarUrl)}
                        alt={pr.name}
                        className="h-14 w-14 rounded-2xl object-cover border border-[var(--studio-border)]"
                      />
                    ) : (
                      <div
                        className="flex h-14 w-14 items-center justify-center rounded-2xl text-white"
                        style={{ backgroundColor: pr.accentColor || '#0d9488' }}
                      >
                        <UserCircle2 className="h-7 w-7" />
                      </div>
                    )}
                    <div>
                      <h3 className="text-sm font-bold">{pr.name}</h3>
                      <p className="text-xs text-[var(--studio-muted)]">{pr.role}</p>
                      <div className="mt-1 flex gap-1.5">
                        <Badge tone="teal">{pr.gender}</Badge>
                        <Badge tone="slate">{pr.ageRange}</Badge>
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      await rpc('presenters.update', { id: pr.id, favorite: !pr.favorite });
                      await refresh();
                    }}
                    className="rounded-lg p-1 hover:bg-[var(--studio-surface-2)] cursor-pointer"
                  >
                    <Star
                      className={`h-4 w-4 ${
                        pr.favorite ? 'fill-amber-400 text-amber-400' : 'text-[var(--studio-muted)]'
                      }`}
                    />
                  </button>
                </div>

                <div className="mt-3 space-y-1 text-xs text-[var(--studio-muted)]">
                  <div>
                    <strong className="text-[var(--studio-ink)]">Tone:</strong> {pr.tone}
                  </div>
                  <div>
                    <strong className="text-[var(--studio-ink)]">Wardrobe:</strong> {pr.wardrobe}
                  </div>
                </div>
                <p className="mt-2.5 rounded-xl bg-[var(--studio-surface-2)] p-2.5 text-[11px] leading-relaxed text-[var(--studio-muted)]">
                  {pr.promptDescriptor}
                </p>
              </div>

              <div className="mt-3 flex justify-end border-t border-[var(--studio-border)] pt-2.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await rpc('presenters.delete', { id: pr.id });
                    await refresh();
                    notify(isTh ? 'ลบพรีเซนเตอร์แล้ว' : 'Presenter deleted', 'info');
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                  {isTh ? 'ลบ' : 'Delete'}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
};
