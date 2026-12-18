import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  CheckSquare,
  Clapperboard,
  KeyRound,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Scissors,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  Wand2,
} from 'lucide-react';
import type { EditSpec, SfxType, SubtitleCue } from '@shared/types';
import { resolveMediaUrl, rpc } from '@renderer/lib/api';
import {
  renderCalloutBadgePng,
  renderCoverOverlayPng,
  renderSubtitleOverlayPng,
} from '@renderer/lib/canvas-render';
import { playPreviewSfx } from '@renderer/lib/sfx-synth';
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

const FONT_GROUPS = [
  { groupTh: 'ให้ AI เลือก / อัตโนมัติ', fonts: [{ id: 'auto', label: 'ให้ AI เลือกอัตโนมัติ' }] },
  {
    groupTh: 'ตัวหนา (Impact)',
    fonts: [
      { id: 'Kanit', label: 'Kanit' },
      { id: 'Prompt', label: 'Prompt' },
      { id: 'Chakra Petch', label: 'Chakra Petch' },
    ],
  },
  {
    groupTh: 'ตัวกลม (Friendly)',
    fonts: [
      { id: 'Mitr', label: 'Mitr' },
      { id: 'Itim', label: 'Itim' },
      { id: 'Mali', label: 'Mali' },
    ],
  },
  {
    groupTh: 'ตัวเขียน / พรีเมียม',
    fonts: [
      { id: 'Sriracha', label: 'Sriracha' },
      { id: 'IBM Plex Sans Thai', label: 'IBM Plex Sans Thai' },
      { id: 'Sarabun', label: 'Sarabun' },
    ],
  },
];

function defaultEditSpec(durationSec: number, font = 'Kanit'): EditSpec {
  const dur = Math.max(4, durationSec || 8);
  const seg = Math.max(1.5, Math.round((dur / 3) * 10) / 10);
  return {
    hookBanner: 'รีวิวใช้จริง! ของมันต้องมี',
    hookDurationSec: Math.min(2.5, dur),
    subtitleFont: font,
    subtitleSize: 42,
    subtitleColor: '#ffffff',
    subtitleAccentColor: '#2dd4bf',
    subtitlePosition: 'bottom',
    subtitles: [
      { id: 'c1', startSec: 0.2, endSec: seg, text: 'ใครยังไม่มีตัวนี้ บอกเลยว่าพลาดมาก!' },
      { id: 'c2', startSec: seg + 0.1, endSec: Math.min(dur - 0.5, seg * 2), text: 'ใช้งานง่าย คุ้มเกินราคาสุดๆ' },
      { id: 'c3', startSec: Math.min(dur - 2, seg * 2 + 0.1), endSec: dur, text: 'กดตะกร้าซ้ายล่างก่อนหมดโปรนะ!' },
    ],
    sfxCues: [
      { id: 's1', timeSec: 0.1, type: 'whoosh', volume: 0.7 },
      { id: 's2', timeSec: Math.min(dur - 1.5, seg), type: 'pop', volume: 0.75 },
      { id: 's3', timeSec: Math.max(0.5, dur - 1.2), type: 'ding', volume: 0.65 },
    ],
    trimStartSec: 0,
    trimEndSec: dur,
    playbackSpeed: 1,
    watermarkId: null,
  };
}

interface AiEditPlanPayload {
  usedOpenRouter: boolean;
  model: string;
  hasSpeech: boolean;
  transcript: string;
  coverTitle: string;
  coverCta: string;
  callouts: Array<{
    id: string;
    startSec: number;
    endSec: number;
    text: string;
    bgColor: string;
    textColor: string;
    position: 'top' | 'upper' | 'lower';
  }>;
  zoomMoments: Array<{ startSec: number; endSec: number; scale: number }>;
  spec: EditSpec;
}

export const EditingPage: React.FC = () => {
  const { db, tools, lang, refresh, notify } = useStudio();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const isTh = lang === 'th';

  const [mode, setMode] = useState<'batch' | 'timeline'>(params.get('videoId') ? 'timeline' : 'batch');
  const [videoId, setVideoId] = useState(params.get('videoId') || '');
  const [globalFont, setGlobalFont] = useState('auto');
  const [orKeyInput, setOrKeyInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);

  // 5 Auto-Edit Feature Toggles studio workflow
  const [featSubtitles, setFeatSubtitles] = useState(true);
  const [featCallout, setFeatCallout] = useState(true);
  const [featZoom, setFeatZoom] = useState(true);
  const [featSfx, setFeatSfx] = useState(true);
  const [featCover, setFeatCover] = useState(true);

  // Batch multi-clip selector
  const [batchFilter, setBatchFilter] = useState<'new' | 'all'>('new');
  const [batchPicked, setBatchPicked] = useState<string[]>([]);
  const [batchRunning, setBatchRunning] = useState(false);

  // Timeline single-clip editor + AI plan state
  const [spec, setSpec] = useState<EditSpec>(() => defaultEditSpec(8, 'Kanit'));
  const [activePlan, setActivePlan] = useState<AiEditPlanPayload | null>(null);
  const [planningAi, setPlanningAi] = useState(false);
  const [rendering, setRendering] = useState(false);

  const selectedVideo = db?.videos.find((v) => v.id === videoId) || db?.videos[0] || null;
  const hasOpenRouterKey = Boolean(db?.settings?.llm?.providers?.openrouter?.apiKey?.trim());

  useEffect(() => {
    if (!selectedVideo) return;
    if (videoId !== selectedVideo.id) setVideoId(selectedVideo.id);
    setActivePlan(null);
    if (selectedVideo.editSpec) {
      setSpec(structuredClone(selectedVideo.editSpec));
    } else {
      setSpec(defaultEditSpec(selectedVideo.durationSec, globalFont === 'auto' ? 'Kanit' : globalFont));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVideo?.id]);

  const handleSaveOpenRouterKey = async () => {
    if (!db || !orKeyInput.trim()) return;
    setSavingKey(true);
    try {
      await rpc('llm.save', {
        llm: {
          ...db.settings.llm,
          providers: {
            ...db.settings.llm.providers,
            openrouter: {
              ...db.settings.llm.providers.openrouter,
              apiKey: orKeyInput.trim(),
            },
          },
        },
      });
      setOrKeyInput('');
      await refresh();
      notify(isTh ? 'บันทึก OpenRouter API Key เรียบร้อย! พร้อมถอดเสียงและวางแผนตัดต่อด้วย AI' : 'Saved OpenRouter API key!');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSavingKey(false);
    }
  };

  const handleAiPlanSingle = async () => {
    if (!selectedVideo) return;
    setPlanningAi(true);
    try {
      const plan = await rpc<AiEditPlanPayload>('videos.aiPlanEdit', {
        videoId: selectedVideo.id,
        preferredFont: globalFont,
      });
      setActivePlan(plan);
      setSpec(plan.spec);
      notify(
        plan.usedOpenRouter
          ? isTh
            ? `AI วิเคราะห์คลิป${plan.hasSpeech ? ' + ถอดเสียงพูดไทย' : ''} และจัดวางซับ/ป้าย/ซูมเรียบร้อย!`
            : 'OpenRouter multimodal AI edit plan ready!'
          : isTh
            ? 'สร้างแผนตัดต่ออัตโนมัติแล้ว (ใส่ OpenRouter API Key เพื่อถอดเสียงพูดจริงจากคลิป)'
            : 'Created auto-edit plan (add OpenRouter key for real speech transcription)',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setPlanningAi(false);
    }
  };

  const renderSingleClip = async (
    targetVid: NonNullable<typeof selectedVideo>,
    activeSpec: EditSpec,
    plan?: AiEditPlanPayload | null,
  ) => {
    const timedOverlays: Array<{ pngDataUrl: string; startSec: number; endSec: number }> = [];
    const fontToUse =
      activeSpec.subtitleFont && activeSpec.subtitleFont !== 'auto'
        ? activeSpec.subtitleFont
        : globalFont === 'auto'
          ? 'Kanit'
          : globalFont;
    const normalizedSpec: EditSpec = { ...activeSpec, subtitleFont: fontToUse };

    if (featCover) {
      const cTitle = plan?.coverTitle || activeSpec.hookBanner.trim() || targetVid.title;
      const cCta = plan?.coverCta || 'กดตะกร้าดูได้เลย';
      timedOverlays.push({
        pngDataUrl: renderCoverOverlayPng(targetVid.width, targetVid.height, fontToUse, cTitle, cCta),
        startSec: 0,
        endSec: 0.45,
      });
    }

    if (featCallout) {
      if (plan?.callouts?.length) {
        for (const co of plan.callouts) {
          timedOverlays.push({
            pngDataUrl: renderCalloutBadgePng(targetVid.width, targetVid.height, fontToUse, co),
            startSec: co.startSec,
            endSec: co.endSec,
          });
        }
      } else if (activeSpec.hookBanner.trim()) {
        timedOverlays.push({
          pngDataUrl: renderSubtitleOverlayPng(targetVid.width, targetVid.height, normalizedSpec, {
            text: activeSpec.hookBanner.trim(),
            isHook: true,
          }),
          startSec: 0.45,
          endSec: Math.max(1.2, activeSpec.hookDurationSec || 2.5),
        });
      }
    }

    if (featSubtitles) {
      for (const cue of activeSpec.subtitles) {
        if (!cue.text.trim()) continue;
        timedOverlays.push({
          pngDataUrl: renderSubtitleOverlayPng(targetVid.width, targetVid.height, normalizedSpec, cue),
          startSec: cue.startSec,
          endSec: cue.endSec,
        });
      }
    }

    const defaultZoom = [{ startSec: Math.min(2, targetVid.durationSec * 0.25), endSec: Math.min(4.2, targetVid.durationSec * 0.55), scale: 1.12 }];

    await rpc('videos.renderEdit', {
      videoId: targetVid.id,
      spec: {
        ...activeSpec,
        subtitleFont: fontToUse,
        sfxCues: featSfx ? activeSpec.sfxCues : [],
      },
      timedOverlays,
      zoomMoments: featZoom ? (plan?.zoomMoments?.length ? plan.zoomMoments : defaultZoom) : [],
    });
  };

  const handleRenderTimeline = async () => {
    if (!selectedVideo) return;
    setRendering(true);
    try {
      const font =
        globalFont === 'auto'
          ? spec.subtitleFont && spec.subtitleFont !== 'auto'
            ? spec.subtitleFont
            : 'Kanit'
          : globalFont;
      await renderSingleClip(selectedVideo, { ...spec, subtitleFont: font }, activePlan);
      await refresh();
      notify(isTh ? 'ตัดต่อและเรนเดอร์คลิปเสร็จแล้ว!' : 'Edited clip rendered!');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setRendering(false);
    }
  };

  const handleRunBatchEdit = async () => {
    if (!db || !batchPicked.length) return;
    setBatchRunning(true);
    let done = 0;
    try {
      for (const id of batchPicked) {
        const v = db.videos.find((x) => x.id === id);
        if (!v) continue;
        const plan = await rpc<AiEditPlanPayload>('videos.aiPlanEdit', {
          videoId: v.id,
          preferredFont: globalFont,
        });
        await renderSingleClip(v, plan.spec, plan);
        done++;
      }
      setBatchPicked([]);
      await refresh();
      notify(isTh ? `AI วิเคราะห์และตัดต่ออัตโนมัติสำเร็จ ${done} คลิป!` : `AI batch edited ${done} clip(s)!`);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBatchRunning(false);
    }
  };

  if (!db) return null;

  const batchList = db.videos.filter((v) =>
    batchFilter === 'all' ? true : !v.editSpec && v.status !== 'edited',
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={isTh ? 'AI ตัดต่อ' : 'AI Video Editor'}
        subtitle={
          isTh
            ? 'ซับไตเติล ป้ายข้อความ เสียงเอฟเฟกต์ ซูมเน้นจังหวะ และภาพปกอัตโนมัติ (โอเพ่นซอร์ส 100% ไม่ติดลิขสิทธิ์ Remotion คลิปต้นฉบับเก็บไว้ย้อนกลับได้เสมอ)'
            : 'Auto Thai subtitles, callout hooks, punch-in zoom, synthesized SFX, and cover thumbnails — 100% open-source Canvas + FFmpeg.'
        }
        actions={
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={mode === 'batch' ? 'primary' : 'secondary'}
              onClick={() => setMode('batch')}
            >
              <Layers className="h-3.5 w-3.5" />
              {isTh ? 'ตัดต่อหลายคลิป (คิว)' : 'Batch Multi-Clip'}
            </Button>
            <Button
              size="sm"
              variant={mode === 'timeline' ? 'primary' : 'secondary'}
              onClick={() => setMode('timeline')}
            >
              <Scissors className="h-3.5 w-3.5" />
              {isTh ? 'ปรับแต่งไทม์ไลน์ละเอียด' : 'Timeline Studio'}
            </Button>
          </div>
        }
      />

      {/* AI Auto-Edit Capabilities + OpenRouter API Key Status Banner (matching reference) */}
      <Card className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-bold">
            ✨ {isTh ? 'ตัดต่อคลิปให้อัตโนมัติด้วย AI (OpenRouter Multimodal + Chromium Canvas + FFmpeg)' : 'Automated AI Video Editing'}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={tools?.ffmpegAvailable ? 'emerald' : 'amber'}>
              {tools?.ffmpegAvailable ? '✓ FFmpeg พร้อมเรนเดอร์ (ไม่ต้องโหลด 148 MB)' : '⚠️ กำลังใช้ Browser Engine'}
            </Badge>
            <Badge tone={hasOpenRouterKey ? 'emerald' : 'amber'}>
              {hasOpenRouterKey ? '✓ OpenRouter API พร้อมถอดเสียง' : '⏳ ยังไม่ได้ใส่ OpenRouter Key'}
            </Badge>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-1.5 text-xs text-[var(--studio-muted)] md:grid-cols-2">
          <div>💬 <b>ซับไตเติล</b> — ถอดเสียงพูดในคลิปเป็นซับภาษาไทยตามจังหวะ</div>
          <div>🏷️ <b>ป้ายข้อความและโมชัน</b> — หัวข้อเปิดคลิป จุดขาย และชวนกดตะกร้า AI เลือกตำแหน่งและเวลา</div>
          <div>🔍 <b>ซูมเน้นจังหวะ</b> — ซูมเข้าช่วงที่น่าสนใจอัตโนมัติ</div>
          <div>🔊 <b>เสียงเอฟเฟกต์</b> — เสียง whoosh, pop, ding, click, riser ผสมกับเสียงพูดต้นฉบับ</div>
          <div>🖼️ <b>ภาพปก</b> — เฟรมเด่นพร้อมหัวข้อตัวหนังสือ เป็นเฟรมแรกของวิดีโอ</div>
          <div>🎨 <b>AI เลือกโทน สี และฟอนต์</b> — ปรับให้เข้ากับสินค้าเอง ไม่ต้องตั้งค่า</div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
          <div className="min-w-0 flex-1 text-amber-800 dark:text-amber-300">
            ℹ️ การตัดต่อด้วย AI ใช้ <b>OpenRouter API key</b> (ประมาณไม่ถึง \$0.01 ต่อคลิปสั้น) เพื่อถอดเสียงพูดภาษาไทยและวิเคราะห์ภาพบางเฟรมของคลิป — หรือใช้งานแบบเทมเพลตฟรีได้ทันทีโดยไม่ต้องใส่ Key
          </div>
          {!hasOpenRouterKey ? (
            <div className="flex items-center gap-2">
              <Input
                type="password"
                className="w-52 bg-[var(--studio-surface)] py-1.5 text-xs"
                placeholder="sk-or-v1-..."
                value={orKeyInput}
                onChange={(e) => setOrKeyInput(e.target.value)}
              />
              <Button size="sm" variant="amber" disabled={savingKey || !orKeyInput.trim()} onClick={() => void handleSaveOpenRouterKey()}>
                <KeyRound className="h-3.5 w-3.5" /> บันทึก Key
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" /> พร้อมใช้งาน
              </span>
              {selectedVideo && mode === 'timeline' && (
                <Button size="sm" variant="primary" disabled={planningAi} onClick={() => void handleAiPlanSingle()}>
                  {planningAi ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                  AI ถอดเสียง & วางแผนคลิปนี้
                </Button>
              )}
            </div>
          )}
        </div>
      </Card>

      {/* Top 5 Auto-Edit Features + Global Font Selector (studio workflow*/}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="p-4 lg:col-span-7">
          <div className="mb-3 text-xs font-bold uppercase tracking-wide text-[var(--studio-muted)]">
            {isTh ? 'สิ่งที่ใส่ให้ตอนตัดต่อ' : 'Auto-Edit Enhancements'}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[
              { label: '💬 ซับไตเติล', val: featSubtitles, set: setFeatSubtitles },
              { label: '🏷️ ป้ายข้อความ', val: featCallout, set: setFeatCallout },
              { label: '🔍 ซูมจังหวะ', val: featZoom, set: setFeatZoom },
              { label: '🔊 เอฟเฟกต์เสียง', val: featSfx, set: setFeatSfx },
              { label: '🖼️ ภาพปก', val: featCover, set: setFeatCover },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => item.set(!item.val)}
                className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition cursor-pointer ${
                  item.val
                    ? 'border-teal-500 bg-teal-500/15 text-teal-700 dark:text-teal-300'
                    : 'border-[var(--studio-border)] bg-[var(--studio-bg)]/60 text-[var(--studio-muted)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </Card>

        <Card className="p-4 lg:col-span-5">
          <div className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--studio-muted)]">
            {isTh ? 'ฟอนต์ของซับ ป้ายข้อความ และภาพปก' : 'Subtitle & Hook Font'}
          </div>
          <Select
            value={globalFont}
            onChange={(e) => {
              const next = e.target.value;
              setGlobalFont(next);
              if (next !== 'auto') {
                setSpec((prev) => ({ ...prev, subtitleFont: next }));
              }
            }}
          >
            {FONT_GROUPS.map((g) => (
              <optgroup key={g.groupTh} label={g.groupTh}>
                {g.fonts.map((f) => (
                  <option key={`${g.groupTh}_${f.id}`} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
          <p className="mt-1.5 text-[11px] text-[var(--studio-muted)]">
            {isTh
              ? 'เลือกฟอนต์ไว้ครั้งเดียว ทุกคลิปที่ตัดต่อจะใช้ฟอนต์นี้เหมือนกันหมด'
              : 'Applied consistently across subtitles, callouts, and cover thumbnails.'}
          </p>
        </Card>
      </div>

      {db.videos.length === 0 ? (
        <EmptyState
          icon={<Scissors className="h-6 w-6" />}
          title={isTh ? 'ยังไม่มีคลิปในคลังวิดีโอ' : 'No Videos Available'}
          description={isTh ? 'สร้างหรือนำเข้าคลิปก่อน แล้วกลับมาตัดต่อที่นี่ได้เลย' : 'Create or import a clip first.'}
          action={
            <Button variant="primary" onClick={() => navigate('/create')}>
              <Clapperboard className="h-4 w-4" />
              {isTh ? 'ไปหน้าสร้างวิดีโอ' : 'Create Video'}
            </Button>
          }
        />
      ) : mode === 'batch' ? (
        /* BATCH MULTI-CLIP QUEUE MODE */
        <Card className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold">{isTh ? 'ตัดต่อหลายคลิปพร้อมกัน' : 'Batch Multi-Clip Queue'}</h2>
              <p className="text-xs text-[var(--studio-muted)]">
                {isTh
                  ? 'เลือกคลิปจากคลังวิดีโอได้หลายคลิป แล้วส่งเข้าคิว ระบบตัดต่อให้ทีละคลิปตามลำดับ'
                  : 'Select multiple clips and run automated subtitles + hooks + SFX in sequence.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                className="w-40 py-1.5 text-xs"
                value={batchFilter}
                onChange={(e) => setBatchFilter(e.target.value as 'new' | 'all')}
              >
                <option value="new">{isTh ? 'ยังไม่ได้ตัดต่อ' : 'Unedited Only'}</option>
                <option value="all">{isTh ? 'ทั้งหมด' : 'All Clips'}</option>
              </Select>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setBatchPicked(
                    batchPicked.length === batchList.length ? [] : batchList.map((v) => v.id),
                  )
                }
              >
                {batchPicked.length === batchList.length ? 'ล้างที่เลือก' : 'เลือกทั้งหมด'}
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={batchPicked.length === 0 || batchRunning}
                onClick={() => void handleRunBatchEdit()}
              >
                {batchRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                {batchRunning
                  ? '...'
                  : isTh
                    ? `ตัดต่อที่เลือก (${batchPicked.length})`
                    : `Auto-Edit (${batchPicked.length})`}
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {batchList.map((v) => {
              const checked = batchPicked.includes(v.id);
              return (
                <div
                  key={v.id}
                  onClick={() =>
                    setBatchPicked((prev) =>
                      prev.includes(v.id) ? prev.filter((x) => x !== v.id) : [...prev, v.id],
                    )
                  }
                  className={`cursor-pointer overflow-hidden rounded-xl border transition ${
                    checked
                      ? 'border-teal-500 ring-2 ring-teal-500/25'
                      : 'border-[var(--studio-border)] hover:border-teal-500/40'
                  }`}
                >
                  <div className="relative h-36 bg-black">
                    {v.posterPath ? (
                      <img src={resolveMediaUrl(v.posterPath)} alt={v.title} className="h-full w-full object-cover" />
                    ) : (
                      <video src={resolveMediaUrl(v.filePath)} className="h-full w-full object-cover" />
                    )}
                    <div className="absolute top-2 left-2 rounded-lg bg-slate-950/75 p-1 text-white">
                      {checked ? <CheckSquare className="h-4 w-4 text-teal-400" /> : <Square className="h-4 w-4" />}
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="truncate text-xs font-bold">{v.title}</div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--studio-muted)]">
                      <span>{v.durationSec}s</span>
                      <Badge tone={v.status === 'edited' ? 'teal' : 'slate'}>{v.status}</Badge>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      ) : (
        /* TIMELINE STUDIO MODE */
        selectedVideo && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Card className="space-y-4 p-4 lg:col-span-4">
              <div className="flex items-center justify-between gap-2">
                <FieldLabel>{isTh ? 'เลือกวิดีโอ' : 'Clip'}</FieldLabel>
                {selectedVideo.originalFilePath && selectedVideo.filePath !== selectedVideo.originalFilePath && (
                  <button
                    onClick={async () => {
                      await rpc('videos.revertEdit', { videoId: selectedVideo.id });
                      await refresh();
                      notify(isTh ? 'คืนต้นฉบับแล้ว' : 'Reverted');
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-500 hover:underline cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" /> {isTh ? 'กลับต้นฉบับ' : 'Revert'}
                  </button>
                )}
              </div>
              <Select value={selectedVideo.id} onChange={(e) => setVideoId(e.target.value)}>
                {db.videos.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title} ({v.durationSec}s)
                  </option>
                ))}
              </Select>

              <div className="overflow-hidden rounded-2xl bg-black">
                <video
                  key={selectedVideo.filePath}
                  src={resolveMediaUrl(selectedVideo.filePath)}
                  controls
                  className="mx-auto max-h-[390px] w-full object-contain"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <FieldLabel>Trim In</FieldLabel>
                  <Input
                    type="number"
                    step="0.5"
                    min={0}
                    value={spec.trimStartSec}
                    onChange={(e) => setSpec({ ...spec, trimStartSec: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <FieldLabel>Trim Out</FieldLabel>
                  <Input
                    type="number"
                    step="0.5"
                    min={1}
                    value={spec.trimEndSec}
                    onChange={(e) => setSpec({ ...spec, trimEndSec: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <FieldLabel>Speed</FieldLabel>
                  <Select
                    value={String(spec.playbackSpeed)}
                    onChange={(e) => setSpec({ ...spec, playbackSpeed: Number(e.target.value) })}
                  >
                    <option value="0.85">0.85x</option>
                    <option value="1">1.0x</option>
                    <option value="1.15">1.15x</option>
                    <option value="1.25">1.25x</option>
                    <option value="1.5">1.5x</option>
                  </Select>
                </div>
              </div>

              <Button
                variant="primary"
                className="w-full py-2.5"
                disabled={rendering}
                onClick={() => void handleRenderTimeline()}
              >
                {rendering ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {rendering ? '...' : isTh ? 'เรนเดอร์คลิปที่ตัดต่อ' : 'Render Edited Clip'}
              </Button>
            </Card>

            <div className="space-y-4 lg:col-span-8">
              <Card className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <FieldLabel>{isTh ? 'ป้ายข้อความ Hook เปิดคลิป' : 'Hook Banner'}</FieldLabel>
                  <Input
                    value={spec.hookBanner}
                    onChange={(e) => setSpec({ ...spec, hookBanner: e.target.value })}
                  />
                </div>
                <div>
                  <FieldLabel>{isTh ? 'ตำแหน่งซับ' : 'Subtitle Position'}</FieldLabel>
                  <Select
                    value={spec.subtitlePosition}
                    onChange={(e) =>
                      setSpec({ ...spec, subtitlePosition: e.target.value as EditSpec['subtitlePosition'] })
                    }
                  >
                    <option value="bottom">ด้านล่าง</option>
                    <option value="center">กลางจอ</option>
                    <option value="top">ด้านบน</option>
                  </Select>
                </div>
              </Card>

              <Card className="p-5">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-[var(--studio-muted)]">
                    {isTh ? 'ไทม์ไลน์ซับไตเติล' : 'Subtitles'} ({spec.subtitles.length})
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const lastEnd = spec.subtitles[spec.subtitles.length - 1]?.endSec ?? 0;
                      const next: SubtitleCue = {
                        id: `sub_${Date.now()}`,
                        startSec: Math.round((lastEnd + 0.1) * 10) / 10,
                        endSec: Math.round((lastEnd + 2.0) * 10) / 10,
                        text: 'ข้อความซับใหม่',
                      };
                      setSpec({ ...spec, subtitles: [...spec.subtitles, next] });
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" /> {isTh ? 'เพิ่มซับ' : 'Add'}
                  </Button>
                </div>
                <div className="space-y-2">
                  {spec.subtitles.map((cue, idx) => (
                    <div key={cue.id} className="grid grid-cols-12 items-center gap-2">
                      <Input
                        className="col-span-2"
                        type="number"
                        step="0.1"
                        value={cue.startSec}
                        onChange={(e) => {
                          const next = [...spec.subtitles];
                          next[idx] = { ...cue, startSec: Number(e.target.value) };
                          setSpec({ ...spec, subtitles: next });
                        }}
                      />
                      <Input
                        className="col-span-2"
                        type="number"
                        step="0.1"
                        value={cue.endSec}
                        onChange={(e) => {
                          const next = [...spec.subtitles];
                          next[idx] = { ...cue, endSec: Number(e.target.value) };
                          setSpec({ ...spec, subtitles: next });
                        }}
                      />
                      <Input
                        className="col-span-7"
                        value={cue.text}
                        onChange={(e) => {
                          const next = [...spec.subtitles];
                          next[idx] = { ...cue, text: e.target.value };
                          setSpec({ ...spec, subtitles: next });
                        }}
                      />
                      <button
                        onClick={() =>
                          setSpec({ ...spec, subtitles: spec.subtitles.filter((x) => x.id !== cue.id) })
                        }
                        className="col-span-1 text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </Card>

              <Card className="p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase text-[var(--studio-muted)]">
                    {isTh ? 'เสียงเอฟเฟกต์สังเคราะห์ (SFX)' : 'Sound Effects (SFX)'}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(['whoosh', 'pop', 'ding', 'click', 'riser'] as SfxType[]).map((s) => (
                      <Button
                        key={s}
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          playPreviewSfx(s, 0.75);
                          setSpec({
                            ...spec,
                            sfxCues: [...spec.sfxCues, { id: `sfx_${Date.now()}`, timeSec: 1, type: s, volume: 0.75 }],
                          });
                        }}
                      >
                        <Volume2 className="h-3.5 w-3.5 text-teal-500" /> + {s}
                      </Button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  {spec.sfxCues.map((cue, idx) => (
                    <div key={cue.id} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] px-3 py-2">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => playPreviewSfx(cue.type, cue.volume)}
                          className="rounded-lg bg-teal-500/15 p-1.5 text-teal-500 cursor-pointer"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                        </button>
                        <Badge tone="teal">{cue.type.toUpperCase()}</Badge>
                        <Input
                          type="number"
                          step="0.1"
                          className="w-20"
                          value={cue.timeSec}
                          onChange={(e) => {
                            const next = [...spec.sfxCues];
                            next[idx] = { ...cue, timeSec: Number(e.target.value) };
                            setSpec({ ...spec, sfxCues: next });
                          }}
                        />
                        <span className="text-xs text-[var(--studio-muted)]">วิ</span>
                      </div>
                      <button
                        onClick={() =>
                          setSpec({ ...spec, sfxCues: spec.sfxCues.filter((x) => x.id !== cue.id) })
                        }
                        className="text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </div>
        )
      )}
    </div>
  );
};
