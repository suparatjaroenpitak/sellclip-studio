import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  BookmarkCheck,
  Check,
  Clapperboard,
  Copy,
  Droplet,
  Film,
  History,
  Loader2,
  Package,
  Scissors,
  Shuffle,
  Sparkles,
  UserRound,
  Wand2,
} from 'lucide-react';
import type { GenerationEngine, ProductSourcePlatform } from '@shared/types';
import { resolveMediaUrl, rpc } from '@renderer/lib/api';
import {
  renderShowcaseOverlayPng,
  renderWatermarkToPngDataUrl,
} from '@renderer/lib/canvas-render';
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

const DEFAULTS_KEY = 'sellclip_create_defaults_v1';

export const CreatePage: React.FC = () => {
  const { db, tools, lang, refresh, notify } = useStudio();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const isTh = lang === 'th';

  // Product picker filters
  const [prodTab, setProdTab] = useState<'all' | ProductSourcePlatform>('all');
  const [prodSort, setProdSort] = useState<'newest' | 'oldest' | 'name'>('newest');
  const [randomProduct, setRandomProduct] = useState(false);
  const [productId, setProductId] = useState(params.get('productId') || '');

  // Presenter picker
  const [presenterMode, setPresenterMode] = useState<'none' | 'random' | 'pick'>('pick');
  const [presenterId, setPresenterId] = useState('');

  // Style picker
  const [speechFilter, setSpeechFilter] = useState<'all' | 'talking' | 'voiceover' | 'silent'>('all');
  const [styleId, setStyleId] = useState(params.get('styleId') || '');

  // Provider, Video & Extras
  const [engine, setEngine] = useState<GenerationEngine>('local_motion');
  const [accountId, setAccountId] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9' | '1:1'>('9:16');
  const [sceneDurationSec, setSceneDurationSec] = useState(8);
  const [sceneCount, setSceneCount] = useState(1);
  const [count, setCount] = useState(1);
  const [noLaugh, setNoLaugh] = useState(true);
  const [enableWatermark, setEnableWatermark] = useState(true);
  const [watermarkId, setWatermarkId] = useState('');
  const [autoEdit, setAutoEdit] = useState(false);

  // Prompts & Script
  const [hookText, setHookText] = useState('');
  const [imagePrompt, setImagePrompt] = useState('');
  const [prompt, setPrompt] = useState('');
  const [script, setScript] = useState('');

  const [drafting, setDrafting] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [hasSavedDefaults, setHasSavedDefaults] = useState(() => Boolean(localStorage.getItem(DEFAULTS_KEY)));

  useEffect(() => {
    if (!db) return;
    if (!productId && db.products[0]) setProductId(db.products[0].id);
    if (!presenterId && db.presenters[0]) setPresenterId(db.presenters[0].id);
    if (!styleId && db.styles[0]) setStyleId(db.styles[0].id);
    if (!watermarkId && db.watermarks[0]) setWatermarkId(db.watermarks[0].id);
  }, [db, productId, presenterId, styleId, watermarkId]);

  const filteredProducts = useMemo(() => {
    if (!db) return [];
    const list = db.products.filter((p) => prodTab === 'all' || p.sourcePlatform === prodTab);
    return [...list].sort((a, b) => {
      if (prodSort === 'name') return a.shortName.localeCompare(b.shortName, 'th');
      if (prodSort === 'oldest') return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [db, prodTab, prodSort]);

  const filteredStyles = useMemo(() => {
    if (!db) return [];
    return db.styles.filter((s) => speechFilter === 'all' || s.audioMode === speechFilter);
  }, [db, speechFilter]);

  const selectedProduct = db?.products.find((p) => p.id === productId) || null;
  const selectedPresenter =
    presenterMode === 'pick' ? db?.presenters.find((p) => p.id === presenterId) || null : null;
  const selectedStyle = db?.styles.find((s) => s.id === styleId) || null;
  const selectedWatermark = enableWatermark
    ? db?.watermarks.find((w) => w.id === watermarkId) || null
    : null;

  const totalDurationSec = Math.min(24, sceneDurationSec * sceneCount);

  const saveDefaults = () => {
    localStorage.setItem(
      DEFAULTS_KEY,
      JSON.stringify({
        presenterMode,
        presenterId,
        styleId,
        engine,
        aspectRatio,
        sceneDurationSec,
        sceneCount,
        noLaugh,
        enableWatermark,
        watermarkId,
        autoEdit,
      }),
    );
    setHasSavedDefaults(true);
    notify(isTh ? 'บันทึกค่าเริ่มต้นเรียบร้อย!' : 'Saved current selections as defaults!');
  };

  const applyDefaults = () => {
    const raw = localStorage.getItem(DEFAULTS_KEY);
    if (!raw) return;
    try {
      const d = JSON.parse(raw) as Record<string, unknown>;
      if (d.presenterMode) setPresenterMode(d.presenterMode as typeof presenterMode);
      if (typeof d.presenterId === 'string') setPresenterId(d.presenterId);
      if (typeof d.styleId === 'string') setStyleId(d.styleId);
      if (d.engine) setEngine(d.engine as GenerationEngine);
      if (d.aspectRatio) setAspectRatio(d.aspectRatio as typeof aspectRatio);
      if (typeof d.sceneDurationSec === 'number') setSceneDurationSec(d.sceneDurationSec);
      if (typeof d.sceneCount === 'number') setSceneCount(d.sceneCount);
      if (typeof d.noLaugh === 'boolean') setNoLaugh(d.noLaugh);
      if (typeof d.enableWatermark === 'boolean') setEnableWatermark(d.enableWatermark);
      if (typeof d.watermarkId === 'string') setWatermarkId(d.watermarkId);
      if (typeof d.autoEdit === 'boolean') setAutoEdit(d.autoEdit);
      notify(isTh ? 'โหลดค่าเริ่มต้นที่บันทึกไว้แล้ว' : 'Applied saved defaults');
    } catch {
      // ignore
    }
  };

  const clearDefaults = () => {
    localStorage.removeItem(DEFAULTS_KEY);
    setHasSavedDefaults(false);
    notify(isTh ? 'ล้างค่าเริ่มต้นแล้ว' : 'Cleared defaults', 'info');
  };

  const handleGeneratePrompt = async () => {
    setDrafting(true);
    try {
      const res = await rpc<{ prompt: string; script: string; hookText: string; usedLlm: boolean }>(
        'styles.suggestPrompt',
        {
          productId: selectedProduct?.id,
          presenterId: selectedPresenter?.id,
          styleId: selectedStyle?.id,
        },
      );
      const calmSuffix = noLaugh
        ? ' Natural composed expression, calm confident demeanor, no laughing or exaggerated grinning.'
        : '';
      setHookText(res.hookText);
      setImagePrompt(
        selectedStyle?.imagePromptTemplate
          ? selectedStyle.imagePromptTemplate.replaceAll('{{product}}', selectedProduct?.shortName || 'Product')
          : `Photorealistic vertical 9:16 hero still frame of ${selectedProduct?.shortName || 'product'}, crisp commercial lighting, clean composition.`,
      );
      setPrompt(res.prompt + calmSuffix);
      setScript(res.script);
      notify(
        res.usedLlm
          ? isTh
            ? 'AI เขียน Prompt ภาพ + วิดีโอ + สคริปต์เรียบร้อย!'
            : 'LLM generated prompts & script!'
          : isTh
            ? 'สร้าง Prompt & สคริปต์จากเทมเพลตเรียบร้อย!'
            : 'Generated prompts & script from template!',
      );
    } finally {
      setDrafting(false);
    }
  };

  const handleGenerateVideo = async () => {
    if (!db) return;
    setGenerating(true);
    try {
      const chosenProduct =
        randomProduct && filteredProducts.length > 0
          ? filteredProducts[Math.floor(Math.random() * filteredProducts.length)]
          : selectedProduct;

      const chosenPresenter =
        presenterMode === 'random' && db.presenters.length > 0
          ? db.presenters[Math.floor(Math.random() * db.presenters.length)]
          : selectedPresenter;

      let overlayPngDataUrl: string | undefined;
      let watermarkPngDataUrl: string | undefined;

      if (engine === 'local_motion') {
        overlayPngDataUrl = renderShowcaseOverlayPng({
          aspectRatio,
          hookText: hookText.trim() || chosenProduct?.shortName || 'สินค้าขายดีประจำสัปดาห์',
          priceText: chosenProduct?.price ? `฿${chosenProduct.price.toLocaleString()}` : undefined,
          badgeText: chosenProduct?.commissionRate
            ? `${chosenProduct.sourcePlatform.toUpperCase()} • คอม ${chosenProduct.commissionRate}%`
            : 'SellClip Studio',
          ctaText: chosenProduct?.sellingPoints?.[0] || 'กดตะกร้าซ้ายล่างก่อนหมดโปร!',
        });
        if (selectedWatermark) {
          watermarkPngDataUrl = await renderWatermarkToPngDataUrl(selectedWatermark);
        }
      }

      const finalPrompt =
        (prompt.trim() || selectedStyle?.promptTemplate || '') +
        (noLaugh ? ' Keep presenter expression natural and calm without laughing.' : '');

      if (engine !== 'local_motion' && finalPrompt) {
        try {
          await navigator.clipboard.writeText(finalPrompt);
        } catch {
          // ignore
        }
      }

      await rpc('generations.create', {
        productId: chosenProduct?.id || null,
        presenterId: chosenPresenter?.id || null,
        styleId: selectedStyle?.id || null,
        watermarkId: selectedWatermark?.id || null,
        accountId: accountId || null,
        engine,
        aspectRatio,
        durationSec: totalDurationSec,
        sceneDurationSec,
        sceneCount,
        noLaugh,
        autoEdit,
        count,
        hookText: hookText.trim() || chosenProduct?.shortName || 'Studio Clip',
        imagePrompt,
        prompt: finalPrompt,
        script,
        overlayPngDataUrl,
        watermarkPngDataUrl,
      });

      await refresh();
      notify(
        engine === 'local_motion'
          ? isTh
            ? `สร้างวิดีโอสำเร็จ (${count} คลิป) เก็บเข้าคลังวิดีโอแล้ว!`
            : `Rendered ${count} clip(s) into Video Library!`
          : isTh
            ? 'คัดลอก Prompt และเปิดหน้าต่าง AI Studio แล้ว!'
            : 'Copied prompt & opened AI Studio!',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setGenerating(false);
    }
  };

  if (!db) return null;

  const providerAccounts = db.accounts.filter(
    (a) => a.platform === 'google_flow' || a.platform === 'meta_ai',
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={isTh ? 'สร้างวิดีโอ' : 'Create Video'}
        subtitle={
          isTh
            ? 'เลือกสินค้า พรีเซนเตอร์ และสไตล์ แล้วให้ AI สร้างภาพและวิดีโอขายของให้คุณ'
            : 'Pick a product, presenter, and style to synthesize vertical affiliate product videos.'
        }
        actions={
          <>
            <Button size="sm" variant="secondary" onClick={saveDefaults}>
              <BookmarkCheck className="h-3.5 w-3.5 text-teal-600" />
              {isTh ? 'ตั้งที่เลือกเป็นค่าเริ่มต้น' : 'Save Defaults'}
            </Button>
            {hasSavedDefaults && (
              <>
                <Button size="sm" variant="secondary" onClick={applyDefaults}>
                  {isTh ? 'ใช้ค่าเริ่มต้น' : 'Load Defaults'}
                </Button>
                <Button size="sm" variant="ghost" onClick={clearDefaults}>
                  {isTh ? 'ล้างค่าเริ่มต้น' : 'Clear'}
                </Button>
              </>
            )}
            <Button size="sm" variant="secondary" onClick={() => navigate('/library')}>
              <Film className="h-3.5 w-3.5" />
              {isTh ? 'ดูในคลังวิดีโอ' : 'Library'}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => navigate('/history')}>
              <History className="h-3.5 w-3.5" />
              {isTh ? 'ประวัติการสร้าง' : 'History'}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Workflow Steps (8 cols) */}
        <div className="space-y-5 lg:col-span-8">
          {/* STEP 1: Visual Product Picker */}
          <Card className="p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Package className="h-4 w-4 text-teal-500" />
                <h2 className="text-sm font-bold">{isTh ? '1. เลือกสินค้า' : '1. Choose Product'}</h2>
                <Badge tone="teal">{filteredProducts.length}</Badge>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-2.5 py-1 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={randomProduct}
                    onChange={(e) => setRandomProduct(e.target.checked)}
                    className="accent-teal-600"
                  />
                  <Shuffle className="h-3 w-3 text-teal-500" />
                  {isTh ? 'สุ่มจากสินค้าที่ตัวกรองแสดงอยู่' : 'Randomize from filter'}
                </label>
                <Select
                  className="w-32 py-1 text-xs"
                  value={prodSort}
                  onChange={(e) => setProdSort(e.target.value as typeof prodSort)}
                >
                  <option value="newest">{isTh ? 'เพิ่มล่าสุด' : 'Newest'}</option>
                  <option value="oldest">{isTh ? 'เพิ่มเก่าสุด' : 'Oldest'}</option>
                  <option value="name">{isTh ? 'ชื่อ ก-ฮ' : 'Name'}</option>
                </Select>
              </div>
            </div>

            {/* Warehouse filter pills */}
            <div className="mb-3 flex flex-wrap gap-1.5">
              {(['all', 'tiktok', 'shopee', 'lazada', 'facebook', 'manual'] as const).map((pl) => (
                <button
                  key={pl}
                  onClick={() => setProdTab(pl)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                    prodTab === pl
                      ? 'bg-teal-600 text-white'
                      : 'bg-[var(--studio-surface-2)] text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                  }`}
                >
                  {pl === 'all' ? (isTh ? 'ทุกคลัง' : 'All') : pl.toUpperCase()}
                </button>
              ))}
            </div>

            {filteredProducts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--studio-border)] p-6 text-center text-xs text-[var(--studio-muted)]">
                {isTh ? 'ยังไม่มีสินค้าในคลังนี้' : 'No products in this warehouse'} —{' '}
                <button
                  onClick={() => navigate('/products')}
                  className="font-bold text-teal-500 underline cursor-pointer"
                >
                  {isTh ? 'ไปหน้าคลังสินค้าของฉัน' : 'Go to My Products'}
                </button>
              </div>
            ) : (
              <div className="grid max-h-60 grid-cols-2 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-4">
                {filteredProducts.map((p) => {
                  const active = !randomProduct && productId === p.id;
                  const img = p.images[p.mainImageIndex] || p.images[0];
                  return (
                    <button
                      key={p.id}
                      onClick={() => {
                        setRandomProduct(false);
                        setProductId(p.id);
                      }}
                      className={`relative rounded-xl border p-2 text-left transition cursor-pointer ${
                        active
                          ? 'border-teal-500 bg-teal-500/10 ring-2 ring-teal-500/25'
                          : 'border-[var(--studio-border)] bg-[var(--studio-bg)]/60 hover:border-teal-500/40'
                      }`}
                    >
                      <div className="mb-1.5 h-16 w-full overflow-hidden rounded-lg bg-[var(--studio-surface-2)]">
                        {img ? (
                          <img src={resolveMediaUrl(img)} alt={p.shortName} className="h-full w-full object-cover" />
                        ) : (
                          <div className="flex h-full items-center justify-center text-[var(--studio-muted)]">
                            <Package className="h-5 w-5 opacity-50" />
                          </div>
                        )}
                      </div>
                      <div className="line-clamp-1 text-xs font-bold">{p.shortName}</div>
                      <div className="mt-0.5 flex items-center justify-between text-[10px] text-[var(--studio-muted)]">
                        <span>฿{p.price}</span>
                        <span className="text-emerald-500 font-bold">คอม {p.commissionRate}%</span>
                      </div>
                      {active && (
                        <span className="absolute top-1.5 right-1.5 rounded-full bg-teal-600 p-0.5 text-white">
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {/* STEP 2: Visual Presenter Picker */}
          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserRound className="h-4 w-4 text-teal-500" />
                <h2 className="text-sm font-bold">{isTh ? '2. เลือกพรีเซนเตอร์' : '2. Choose Presenter'}</h2>
              </div>
              <button
                onClick={() => navigate('/presenters')}
                className="text-xs font-semibold text-teal-500 hover:underline cursor-pointer"
              >
                {isTh ? 'จัดการคลังพรีเซนเตอร์ →' : 'Manage Presenters →'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <button
                onClick={() => setPresenterMode('none')}
                className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                  presenterMode === 'none'
                    ? 'border-teal-500 bg-teal-500/12 ring-2 ring-teal-500/20'
                    : 'border-[var(--studio-border)] bg-[var(--studio-bg)]/60 hover:border-teal-500/40'
                }`}
              >
                <div className="text-xs font-bold">{isTh ? 'ไม่มีคน · เสียงบรรยาย' : 'No Presenter'}</div>
                <p className="mt-0.5 text-[11px] text-[var(--studio-muted)]">
                  {isTh ? 'โชว์สินค้าอย่างเดียว' : 'Product-only showcase'}
                </p>
              </button>

              <button
                onClick={() => setPresenterMode('random')}
                className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                  presenterMode === 'random'
                    ? 'border-teal-500 bg-teal-500/12 ring-2 ring-teal-500/20'
                    : 'border-[var(--studio-border)] bg-[var(--studio-bg)]/60 hover:border-teal-500/40'
                }`}
              >
                <div className="text-xs font-bold">{isTh ? 'สุ่มคนตามสไตล์' : 'Random Presenter'}</div>
                <p className="mt-0.5 text-[11px] text-[var(--studio-muted)]">
                  {isTh ? 'สลับพรีเซนเตอร์อัตโนมัติ' : 'Auto pick per clip'}
                </p>
              </button>

              {db.presenters.map((pr) => {
                const active = presenterMode === 'pick' && presenterId === pr.id;
                return (
                  <button
                    key={pr.id}
                    onClick={() => {
                      setPresenterMode('pick');
                      setPresenterId(pr.id);
                    }}
                    className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                      active
                        ? 'border-teal-500 bg-teal-500/12 ring-2 ring-teal-500/20'
                        : 'border-[var(--studio-border)] bg-[var(--studio-bg)]/60 hover:border-teal-500/40'
                    }`}
                  >
                    <div className="truncate text-xs font-bold">{pr.name}</div>
                    <p className="mt-0.5 truncate text-[11px] text-[var(--studio-muted)]">{pr.role}</p>
                  </button>
                );
              })}
            </div>
          </Card>

          {/* STEP 3: Visual Style Picker */}
          <Card className="p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-teal-500" />
                <h2 className="text-sm font-bold">{isTh ? '3. เลือกสไตล์วิดีโอ' : '3. Choose Video Style'}</h2>
              </div>
              <div className="flex gap-1.5">
                {(['all', 'talking', 'voiceover', 'silent'] as const).map((mode) => (
                  <button
                    key={mode}
                    onClick={() => setSpeechFilter(mode)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                      speechFilter === mode
                        ? 'bg-teal-600 text-white'
                        : 'bg-[var(--studio-surface-2)] text-[var(--studio-muted)]'
                    }`}
                  >
                    {mode === 'all'
                      ? isTh
                        ? 'ทุกแบบเสียง'
                        : 'All'
                      : mode === 'talking'
                        ? isTh
                          ? 'คนพูด'
                          : 'Talking'
                        : mode === 'voiceover'
                          ? isTh
                            ? 'เสียงบรรยาย'
                            : 'Voiceover'
                          : isTh
                            ? 'ไร้เสียงพูด'
                            : 'Silent'}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid max-h-56 grid-cols-2 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-4">
              {filteredStyles.map((st) => {
                const active = styleId === st.id;
                return (
                  <button
                    key={st.id}
                    onClick={() => setStyleId(st.id)}
                    className={`overflow-hidden rounded-xl border text-left transition cursor-pointer ${
                      active
                        ? 'border-teal-500 ring-2 ring-teal-500/30'
                        : 'border-[var(--studio-border)] hover:border-teal-500/40'
                    }`}
                  >
                    <div
                      className="flex h-12 items-center justify-between px-3 text-white"
                      style={{ background: `linear-gradient(135deg, ${st.gradient[0]}, ${st.gradient[1]})` }}
                    >
                      <span className="text-[10px] font-bold uppercase bg-black/25 px-1.5 py-0.5 rounded">
                        {st.badge}
                      </span>
                      {active && <Check className="h-4 w-4" />}
                    </div>
                    <div className="bg-[var(--studio-surface)] p-2.5">
                      <div className="line-clamp-1 text-xs font-bold">{isTh ? st.nameTh : st.name}</div>
                      <div className="text-[10px] text-[var(--studio-muted)]">{st.audioMode}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>

          {/* STEP 4: Engine, Scenes, Watermark, AI Edit & Prompts */}
          <Card className="space-y-4 p-5">
            <h2 className="text-sm font-bold">
              {isTh ? '4. ตั้งค่า Provider, ความยาวฉาก, ลายน้ำ & Prompt' : '4. Engine, Scenes, Watermark & Prompts'}
            </h2>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4">
              <div className="sm:col-span-2">
                <FieldLabel>Provider / Video Engine</FieldLabel>
                <Select value={engine} onChange={(e) => setEngine(e.target.value as GenerationEngine)}>
                  <option value="local_motion">
                    ⚡ Local Motion Studio ({tools?.ffmpegAvailable ? 'Ready' : 'Web Canvas'})
                  </option>
                  <option value="google_flow">🌐 Google Flow (Veo)</option>
                  <option value="meta_ai">🌐 Meta AI (ต่อฉากอัตโนมัติ)</option>
                </Select>
              </div>
              <div>
                <FieldLabel>{isTh ? 'บัญชีที่ใช้' : 'Account'}</FieldLabel>
                <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                  <option value="">{isTh ? 'อัตโนมัติ / ไม่ระบุ' : 'Auto'}</option>
                  {providerAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label} ({a.platform})
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>{isTh ? 'อัตราส่วน' : 'Aspect Ratio'}</FieldLabel>
                <Select
                  value={aspectRatio}
                  onChange={(e) => setAspectRatio(e.target.value as typeof aspectRatio)}
                >
                  <option value="9:16">9:16 แนวตั้ง</option>
                  <option value="16:9">16:9 แนวนอน</option>
                  <option value="1:1">1:1 จัตุรัส</option>
                </Select>
              </div>

              <div>
                <FieldLabel>{isTh ? 'ความยาวต่อฉาก (วิ)' : 'Sec / Scene'}</FieldLabel>
                <Select
                  value={String(sceneDurationSec)}
                  onChange={(e) => setSceneDurationSec(Number(e.target.value))}
                >
                  <option value="5">5 วิ</option>
                  <option value="8">8 วิ</option>
                  <option value="10">10 วิ</option>
                </Select>
              </div>
              <div>
                <FieldLabel>{isTh ? 'จำนวนฉาก' : 'Scenes'}</FieldLabel>
                <Select
                  value={String(sceneCount)}
                  onChange={(e) => setSceneCount(Number(e.target.value))}
                >
                  <option value="1">1 ฉาก ({sceneDurationSec} วิ)</option>
                  <option value="2">2 ฉาก ({Math.min(24, sceneDurationSec * 2)} วิ)</option>
                  <option value="3">3 ฉาก ({Math.min(24, sceneDurationSec * 3)} วิ)</option>
                </Select>
              </div>
              <div>
                <FieldLabel>{isTh ? 'จำนวนคลิปที่สร้าง' : 'Batch Clips'}</FieldLabel>
                <Input
                  type="number"
                  min={1}
                  max={4}
                  value={count}
                  onChange={(e) => setCount(Math.max(1, Math.min(4, Number(e.target.value) || 1)))}
                />
              </div>
              <div>
                <FieldLabel>{isTh ? 'ลายน้ำที่ใช้' : 'Watermark'}</FieldLabel>
                <Select
                  disabled={!enableWatermark}
                  value={watermarkId}
                  onChange={(e) => setWatermarkId(e.target.value)}
                >
                  {db.watermarks.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            {/* Creator Toggles (studio workflow*/}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-bg)]/50 p-3">
                <input
                  type="checkbox"
                  checked={noLaugh}
                  onChange={(e) => setNoLaugh(e.target.checked)}
                  className="mt-0.5 accent-teal-600"
                />
                <div>
                  <div className="text-xs font-bold">{isTh ? '🙅 ห้ามคนในวิดีโอหัวเราะ' : 'No Laughing'}</div>
                  <div className="text-[11px] text-[var(--studio-muted)]">
                    {isTh ? 'สีหน้าเป็นธรรมชาติและสงบ' : 'Keep natural calm expression'}
                  </div>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-bg)]/50 p-3">
                <input
                  type="checkbox"
                  checked={enableWatermark}
                  onChange={(e) => setEnableWatermark(e.target.checked)}
                  className="mt-0.5 accent-teal-600"
                />
                <div>
                  <div className="flex items-center gap-1 text-xs font-bold">
                    <Droplet className="h-3.5 w-3.5 text-teal-500" />
                    {isTh ? 'ใส่ลายน้ำอัตโนมัติ' : 'Auto Watermark'}
                  </div>
                  <div className="text-[11px] text-[var(--studio-muted)]">
                    {isTh ? 'ฝังลายน้ำพร้อมเก็บไฟล์ต้นฉบับ' : 'Burn watermark, keep original'}
                  </div>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-bg)]/50 p-3">
                <input
                  type="checkbox"
                  checked={autoEdit}
                  onChange={(e) => setAutoEdit(e.target.checked)}
                  className="mt-0.5 accent-teal-600"
                />
                <div>
                  <div className="flex items-center gap-1 text-xs font-bold">
                    <Scissors className="h-3.5 w-3.5 text-amber-500" />
                    {isTh ? 'ตัดต่ออัตโนมัติด้วย AI' : 'Auto AI Edit'}
                  </div>
                  <div className="text-[11px] text-[var(--studio-muted)]">
                    {isTh ? 'ใส่ซับ ป้าย Hook และเสียง SFX' : 'Subtitles, Hook & SFX'}
                  </div>
                </div>
              </label>
            </div>

            {/* Prompts & Script */}
            <div className="flex items-center justify-between pt-1">
              <span className="text-xs font-bold uppercase text-[var(--studio-muted)]">
                {isTh ? 'Hook, Prompt สร้างภาพ / วิดีโอ และสคริปต์' : 'Hook, Prompts & Script'}
              </span>
              <Button size="sm" variant="amber" onClick={() => void handleGeneratePrompt()} disabled={drafting}>
                <Wand2 className="h-3.5 w-3.5" />
                {drafting ? '...' : isTh ? 'ให้ AI เขียน Prompt & สคริปต์' : 'AI Draft Prompts'}
              </Button>
            </div>

            <Input
              placeholder={isTh ? 'ข้อความ Hook เปิดคลิป...' : 'Opening hook text...'}
              value={hookText}
              onChange={(e) => setHookText(e.target.value)}
            />

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <FieldLabel>{isTh ? 'Prompt สร้างวิดีโอ' : 'Video Prompt'}</FieldLabel>
                  {prompt && (
                    <button
                      onClick={() => {
                        void navigator.clipboard.writeText(prompt);
                        notify('Copied prompt');
                      }}
                      className="text-[11px] font-semibold text-teal-500 hover:underline cursor-pointer"
                    >
                      <Copy className="inline h-3 w-3" /> Copy
                    </button>
                  )}
                </div>
                <Textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="AI cinematic video prompt..." />
              </div>
              <div>
                <FieldLabel>{isTh ? 'สคริปต์พูด / แคปชั่น' : 'Script / Caption'}</FieldLabel>
                <Textarea rows={3} value={script} onChange={(e) => setScript(e.target.value)} placeholder="[0-2วิ Hook]..." />
              </div>
            </div>
          </Card>
        </div>

        {/* Right Sticky Summary Panel (4 cols) */}
        <div className="space-y-4 lg:col-span-4">
          <Card className="sticky top-6 space-y-4 p-5">
            <h2 className="text-base font-bold">{isTh ? 'สรุปก่อนสร้าง' : 'Pre-Render Summary'}</h2>

            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between border-b border-[var(--studio-border)] pb-2">
                <span className="text-[var(--studio-muted)]">📦 {isTh ? 'สินค้า' : 'Product'}</span>
                <span className="max-w-[190px] truncate font-bold">
                  {randomProduct
                    ? isTh
                      ? 'สุ่มจากตัวกรอง'
                      : 'Random'
                    : selectedProduct?.shortName || '-'}
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-[var(--studio-border)] pb-2">
                <span className="text-[var(--studio-muted)]">🎤 {isTh ? 'พรีเซนเตอร์' : 'Presenter'}</span>
                <span className="max-w-[190px] truncate font-bold">
                  {presenterMode === 'none'
                    ? isTh
                      ? 'ไม่มีคน'
                      : 'None'
                    : presenterMode === 'random'
                      ? isTh
                        ? 'สุ่มตามสไตล์'
                        : 'Random'
                      : selectedPresenter?.name || '-'}
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-[var(--studio-border)] pb-2">
                <span className="text-[var(--studio-muted)]">🎨 {isTh ? 'สไตล์' : 'Style'}</span>
                <span className="max-w-[190px] truncate font-bold">
                  {selectedStyle ? (isTh ? selectedStyle.nameTh : selectedStyle.name) : '-'}
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-[var(--studio-border)] pb-2">
                <span className="text-[var(--studio-muted)]">🎥 {isTh ? 'ความยาว / จำนวน' : 'Spec'}</span>
                <span className="font-bold">
                  {aspectRatio} • {totalDurationSec}s × {count}
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-[var(--studio-border)] pb-2">
                <span className="text-[var(--studio-muted)]">💧 {isTh ? 'ลายน้ำ' : 'Watermark'}</span>
                <span className="max-w-[190px] truncate font-bold">
                  {selectedWatermark ? selectedWatermark.name : isTh ? 'ไม่ใส่' : 'Off'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--studio-muted)]">✂️ {isTh ? 'AI ตัดต่อ' : 'AI Edit'}</span>
                <Badge tone={autoEdit ? 'emerald' : 'slate'}>{autoEdit ? 'ON' : 'OFF'}</Badge>
              </div>
            </div>

            <Button
              variant="primary"
              className="w-full py-3 text-sm font-bold"
              disabled={generating}
              onClick={() => void handleGenerateVideo()}
            >
              {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clapperboard className="h-4 w-4" />}
              {generating
                ? isTh
                  ? 'กำลังสร้างวิดีโอ...'
                  : 'Rendering...'
                : isTh
                  ? `เริ่มสร้างวิดีโอ (${count} คลิป)`
                  : `Generate Video (${count})`}
            </Button>

            {/* Recent mini queue */}
            {db.generations.length > 0 && (
              <div className="space-y-2 border-t border-[var(--studio-border)] pt-3">
                <div className="text-[11px] font-bold uppercase text-[var(--studio-muted)]">
                  {isTh ? 'ความคืบหน้าล่าสุด' : 'Recent Jobs'}
                </div>
                {db.generations.slice(0, 3).map((g) => (
                  <div
                    key={g.id}
                    className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-bg)]/60 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-bold">{g.hookText}</span>
                      <Badge tone={g.status === 'completed' ? 'emerald' : g.status === 'failed' ? 'rose' : 'amber'}>
                        {g.status}
                      </Badge>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-[var(--studio-muted)]">{g.stageMessage}</p>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
};
