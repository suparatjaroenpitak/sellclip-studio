import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clapperboard, Eye, Plus, Sparkles, Star, Trash2, Wand2, X } from 'lucide-react';
import type { StylePreset } from '@shared/types';
import { rpc } from '@renderer/lib/api';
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

export const StylesPage: React.FC = () => {
  const { db, lang, refresh, notify } = useStudio();
  const navigate = useNavigate();
  const isTh = lang === 'th';

  const [filterCat, setFilterCat] = useState('all');
  const [speechFilter, setSpeechFilter] = useState('all');
  const [showCreate, setShowCreate] = useState(false);
  const [previewStyle, setPreviewStyle] = useState<StylePreset | null>(null);

  const [emoji, setEmoji] = useState('🎬');
  const [name, setName] = useState('');
  const [nameTh, setNameTh] = useState('');
  const [category, setCategory] = useState<StylePreset['category']>('ugc');
  const [audioMode, setAudioMode] = useState<StylePreset['audioMode']>('talking');
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9' | '1:1'>('9:16');
  const [durationSec, setDurationSec] = useState(8);
  const [description, setDescription] = useState('');
  const [displayTextTemplate, setDisplayTextTemplate] = useState('รีวิวใช้จริง • {{product}}');
  const [showDisplayText, setShowDisplayText] = useState(true);
  const [imagePromptTemplate, setImagePromptTemplate] = useState(
    'Photorealistic vertical {{aspect_ratio}} lifestyle frame featuring {{product}} with exact original shape, label and colors, {{presenter}}, soft natural daylight, crisp focus, clean upper safe zone with minimal title reading "{{display_text}}", no watermark.',
  );
  const [promptTemplate, setPromptTemplate] = useState(
    'Vertical {{aspect_ratio}} modern authentic lifestyle video ({{duration}}s) of {{product}} highlighting {{selling_point}}. {{presenter}}, smooth handheld camera glide, bright natural daylight, clean minimal floating title overlay reading "{{display_text}}" in upper safe zone.',
  );
  const [suggesting, setSuggesting] = useState(false);

  const styles = useMemo(() => {
    if (!db) return [];
    return db.styles.filter(
      (s) =>
        (filterCat === 'all' || s.category === filterCat) &&
        (speechFilter === 'all' || s.audioMode === speechFilter),
    );
  }, [db, filterCat, speechFilter]);

  const handleSuggestPrompts = async () => {
    setSuggesting(true);
    try {
      const res = await rpc<{ prompt: string; imagePrompt?: string; displayText?: string; hookText?: string }>('styles.suggestPrompt', {
        productId: db?.products[0]?.id,
        displayText: displayTextTemplate || undefined,
      });
      setPromptTemplate(res.prompt);
      setImagePromptTemplate(
        res.imagePrompt ||
          `Photorealistic ${aspectRatio} lifestyle still photography matching style "${nameTh || name || 'Modern Showcase'}" for {{product}}, {{presenter}}, crisp natural daylight, clean upper safe zone reading "{{display_text}}", no watermark.`,
      );
      if (res.displayText || res.hookText) {
        setDisplayTextTemplate(res.displayText || res.hookText || 'รีวิวใช้จริง • {{product}}');
      }
      notify(isTh ? 'AI ช่วยเขียน Prompt ภาพ + วิดีโอ + ข้อความแสดงแล้ว!' : 'AI suggested image, video & display-text prompts!');
    } finally {
      setSuggesting(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() && !nameTh.trim()) return;
    await rpc('styles.create', {
      emoji,
      name: name.trim() || nameTh.trim(),
      nameTh: nameTh.trim() || name.trim(),
      category,
      audioMode,
      aspectRatio,
      durationSec,
      description,
      displayTextTemplate,
      showDisplayText,
      imagePromptTemplate,
      promptTemplate,
    });
    setName('');
    setNameTh('');
    setDescription('');
    setShowCreate(false);
    await refresh();
    notify(isTh ? 'สร้างสไตล์วิดีโอใหม่แล้ว' : 'Style created');
  };

  if (!db) return null;

  return (
    <div className="space-y-5">
      <PageHeader
        title={isTh ? 'สไตล์' : 'Video Styles'}
        subtitle={
          isTh
            ? 'แนวภาพและการเคลื่อนไหวของวิดีโอ กำหนดด้วย Prompt สร้างภาพ + Prompt สร้างวิดีโอ และแบบเสียงในคลิป'
            : 'Define cinematography, speech mode, image prompt, and video prompt templates for consistent affiliate clips.'
        }
        actions={
          <Button variant="primary" onClick={() => setShowCreate(true)}>
            <Plus className="h-4 w-4" />
            {isTh ? 'สร้างสไตล์ใหม่' : 'New Style'}
          </Button>
        }
      />

      {/* Category & Speech Mode Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {['all', 'ugc', 'product', 'promo', 'fashion', 'silent'].map((cat) => (
            <button
              key={cat}
              onClick={() => setFilterCat(cat)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold uppercase cursor-pointer ${
                filterCat === cat
                  ? 'bg-teal-600 text-white'
                  : 'border border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <Select
          className="w-44 py-1.5 text-xs"
          value={speechFilter}
          onChange={(e) => setSpeechFilter(e.target.value)}
        >
          <option value="all">{isTh ? 'แบบเสียงของสไตล์: ทั้งหมด' : 'All Audio Modes'}</option>
          <option value="talking">{isTh ? 'คนพูด (Talking)' : 'Talking'}</option>
          <option value="voiceover">{isTh ? 'เสียงบรรยาย (Voiceover)' : 'Voiceover'}</option>
          <option value="silent">{isTh ? 'ไร้เสียงพูด (Silent)' : 'Silent'}</option>
        </Select>
      </div>

      {/* Style Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {styles.map((st) => (
          <Card key={st.id} className="flex flex-col justify-between overflow-hidden">
            <div>
              <div
                className="flex h-28 flex-col justify-between p-4 text-white"
                style={{ background: `linear-gradient(135deg, ${st.gradient[0]}, ${st.gradient[1]})` }}
              >
                <div className="flex items-center justify-between">
                  <span className="rounded-full bg-black/25 px-2.5 py-0.5 text-[11px] font-bold backdrop-blur">
                    {st.emoji || '🎬'} {st.badge} • {st.audioMode}
                  </span>
                  <button
                    onClick={async () => {
                      await rpc('styles.toggleFavorite', { id: st.id });
                      await refresh();
                    }}
                    className="rounded-full bg-black/25 p-1.5 hover:bg-black/45 cursor-pointer"
                  >
                    <Star className={`h-4 w-4 ${st.favorite ? 'fill-amber-300 text-amber-300' : 'text-white'}`} />
                  </button>
                </div>
                <div>
                  <div className="text-sm font-extrabold">{isTh ? st.nameTh : st.name}</div>
                  <div className="text-[11px] text-white/80">
                    {st.aspectRatio} • {st.durationSec || 8}s
                  </div>
                </div>
              </div>

              <div className="p-4">
                <p className="text-xs leading-relaxed text-[var(--studio-muted)]">{st.description}</p>
                {st.displayTextTemplate && (
                  <div className="mt-2.5 inline-flex max-w-full items-center gap-1 rounded-lg bg-teal-500/10 px-2 py-1 text-[11px] font-semibold text-teal-700 dark:text-teal-300">
                    <span>💬</span>
                    <span className="truncate">{st.displayTextTemplate}</span>
                  </div>
                )}
                <div className="mt-2.5 rounded-xl bg-[var(--studio-surface-2)] p-2.5 text-[11px] text-[var(--studio-muted)] line-clamp-3">
                  <Sparkles className="mr-1 inline h-3 w-3 text-teal-500" />
                  {st.promptTemplate}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-[var(--studio-border)] px-4 py-3">
              <div className="flex gap-1.5">
                <Button size="sm" variant="primary" onClick={() => navigate(`/create?styleId=${st.id}`)}>
                  <Clapperboard className="h-3.5 w-3.5" />
                  {isTh ? 'ใช้สไตล์นี้' : 'Use'}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setPreviewStyle(st)}>
                  <Eye className="h-3.5 w-3.5" />
                </Button>
              </div>
              {!st.builtIn ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await rpc('styles.delete', { id: st.id });
                    await refresh();
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                </Button>
              ) : (
                <Badge tone="slate">{isTh ? 'ค่าเริ่มต้น' : 'Default'}</Badge>
              )}
            </div>
          </Card>
        ))}
      </div>

      {/* Create Style Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
          <Card className="max-h-[90vh] w-full max-w-2xl overflow-y-auto p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold">{isTh ? 'สร้างสไตล์วิดีโอใหม่' : 'New Video Style'}</h2>
              <button onClick={() => setShowCreate(false)} className="rounded-lg p-1 hover:bg-[var(--studio-surface-2)] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3.5">
              <div className="grid grid-cols-12 gap-3">
                <div className="col-span-2">
                  <FieldLabel>{isTh ? 'อีโมจิ' : 'Emoji'}</FieldLabel>
                  <Input value={emoji} onChange={(e) => setEmoji(e.target.value)} />
                </div>
                <div className="col-span-5">
                  <FieldLabel>{isTh ? 'ชื่อสไตล์ (ไทย)' : 'Name (TH)'}</FieldLabel>
                  <Input value={nameTh} onChange={(e) => setNameTh(e.target.value)} required placeholder="เช่น รีวิวโต๊ะทำงานคลีนๆ" />
                </div>
                <div className="col-span-5">
                  <FieldLabel>Name (EN)</FieldLabel>
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Minimal Desk Review" />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <FieldLabel>{isTh ? 'หมวด' : 'Category'}</FieldLabel>
                  <Select value={category} onChange={(e) => setCategory(e.target.value as StylePreset['category'])}>
                    <option value="ugc">UGC</option>
                    <option value="product">Product</option>
                    <option value="promo">Promo</option>
                    <option value="fashion">Fashion</option>
                    <option value="silent">Silent</option>
                  </Select>
                </div>
                <div>
                  <FieldLabel>{isTh ? 'เสียงในคลิป' : 'Audio Mode'}</FieldLabel>
                  <Select value={audioMode} onChange={(e) => setAudioMode(e.target.value as StylePreset['audioMode'])}>
                    <option value="talking">คนพูด</option>
                    <option value="voiceover">เสียงบรรยาย</option>
                    <option value="silent">ไร้เสียงพูด</option>
                  </Select>
                </div>
                <div>
                  <FieldLabel>{isTh ? 'อัตราส่วน' : 'Aspect'}</FieldLabel>
                  <Select value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value as typeof aspectRatio)}>
                    <option value="9:16">9:16 แนวตั้ง</option>
                    <option value="16:9">16:9 แนวนอน</option>
                    <option value="1:1">1:1 จัตุรัส</option>
                  </Select>
                </div>
                <div>
                  <FieldLabel>{isTh ? 'ความยาว (วิ)' : 'Duration'}</FieldLabel>
                  <Input type="number" min={4} max={20} value={durationSec} onChange={(e) => setDurationSec(Number(e.target.value))} />
                </div>
              </div>

              <div>
                <FieldLabel>{isTh ? 'คำอธิบาย' : 'Description'}</FieldLabel>
                <Input value={description} onChange={(e) => setDescription(e.target.value)} />
              </div>

              <div className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <FieldLabel>{isTh ? '💬 ข้อความแสดงบนคลิป (Display Text Template)' : '💬 On-Screen Display Text Template'}</FieldLabel>
                  <label className="flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showDisplayText}
                      onChange={(e) => setShowDisplayText(e.target.checked)}
                      className="h-3.5 w-3.5 accent-teal-600"
                    />
                    {isTh ? 'ใส่ข้อความแสดงใน Prompt' : 'Include display text'}
                  </label>
                </div>
                <Input
                  value={displayTextTemplate}
                  onChange={(e) => setDisplayTextTemplate(e.target.value)}
                  placeholder="เช่น รีวิวใช้จริง • {{product}}"
                />
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--studio-muted)]">
                  <span>{isTh ? 'ตัวแปรที่ใช้ได้:' : 'Variables:'}</span>
                  {['{{product}}', '{{selling_point}}', '{{display_text}}', '{{presenter}}', '{{aspect_ratio}}', '{{duration}}'].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setPromptTemplate((prev) => `${prev} ${v}`.trim())}
                      className="rounded-md bg-[var(--studio-surface)] px-1.5 py-0.5 font-mono text-[10px] border border-[var(--studio-border)] hover:border-teal-500 cursor-pointer"
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex justify-end">
                <Button type="button" size="sm" variant="amber" disabled={suggesting} onClick={() => void handleSuggestPrompts()}>
                  <Wand2 className="h-3.5 w-3.5" />
                  {suggesting ? '...' : isTh ? 'ให้ AI ช่วยเขียน Prompt ภาพ + วิดีโอ' : 'AI Suggest Prompts'}
                </Button>
              </div>

              <div>
                <FieldLabel>{isTh ? 'Prompt สร้างภาพ' : 'Image Prompt Template'}</FieldLabel>
                <Textarea rows={2} value={imagePromptTemplate} onChange={(e) => setImagePromptTemplate(e.target.value)} />
              </div>

              <div>
                <FieldLabel>{isTh ? 'Prompt สร้างวิดีโอ' : 'Video Prompt Template'}</FieldLabel>
                <Textarea rows={3} value={promptTemplate} onChange={(e) => setPromptTemplate(e.target.value)} />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="secondary" onClick={() => setShowCreate(false)}>
                  {isTh ? 'ยกเลิก' : 'Cancel'}
                </Button>
                <Button type="submit" variant="primary">
                  {isTh ? 'บันทึก' : 'Save'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* Style Preview Modal */}
      {previewStyle && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
          <Card className="w-full max-w-lg space-y-4 p-6">
            <div className="flex items-start justify-between">
              <div>
                <Badge tone="teal">{previewStyle.badge} • {previewStyle.audioMode}</Badge>
                <h2 className="mt-2 text-base font-bold">{isTh ? previewStyle.nameTh : previewStyle.name}</h2>
              </div>
              <button onClick={() => setPreviewStyle(null)} className="rounded-lg p-1 hover:bg-[var(--studio-surface-2)] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-[var(--studio-muted)]">{previewStyle.description}</p>
            {previewStyle.displayTextTemplate && (
              <div>
                <div className="mb-1 text-[11px] font-bold uppercase text-[var(--studio-muted)]">
                  💬 {isTh ? 'ข้อความแสดงบนคลิป (Display Text)' : 'On-Screen Display Text'}
                </div>
                <div className="rounded-xl bg-teal-500/10 px-3 py-2 text-xs font-semibold text-teal-700 dark:text-teal-300">
                  {previewStyle.displayTextTemplate}
                </div>
              </div>
            )}
            {previewStyle.imagePromptTemplate && (
              <div>
                <div className="mb-1 text-[11px] font-bold uppercase text-[var(--studio-muted)]">
                  🖼️ {isTh ? 'Image Prompt Template (ภาพนิ่ง)' : 'Image Prompt Template'}
                </div>
                <pre className="whitespace-pre-wrap rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
                  {previewStyle.imagePromptTemplate}
                </pre>
              </div>
            )}
            <div>
              <div className="mb-1 text-[11px] font-bold uppercase text-[var(--studio-muted)]">
                🎬 {isTh ? 'Video Prompt Template (วิดีโอ)' : 'Video Prompt Template'}
              </div>
              <pre className="whitespace-pre-wrap rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
                {previewStyle.promptTemplate}
              </pre>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setPreviewStyle(null)}>{isTh ? 'ปิด' : 'Close'}</Button>
              <Button variant="primary" onClick={() => navigate(`/create?styleId=${previewStyle.id}`)}>
                {isTh ? 'ใช้สไตล์นี้สร้างวิดีโอ' : 'Use in Create'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};
