import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookmarkCheck,
  Check,
  CheckCircle2,
  Circle,
  Clapperboard,
  Cpu,
  Dices,
  Droplet,
  Film,
  Heart,
  Image as ImageIcon,
  ImageOff,
  LayoutGrid,
  List,
  Loader2,
  Mic,
  Package,
  Scissors,
  Search,
  Sparkles,
  UserRound,
  Users,
  Wand2,
  XCircle,
} from 'lucide-react';
import { BESTSELLER_1K_CATEGORY, isBestseller1k } from '@shared/product-pull';
import type {
  GenerationEngine,
  ImageGenerationEngine,
  ProductItem,
  ProductSourcePlatform,
} from '@shared/types';
import { isElectronEnv, resolveMediaUrl, rpc } from '@renderer/lib/api';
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

type WizardStep = 1 | 2 | 3 | 4 | 5;

const DEFAULTS_KEY = 'sellclip_create_wizard_defaults_v2';

const STEPS: Array<{ id: WizardStep; labelTh: string; labelEn: string; icon: string }> = [
  { id: 1, labelTh: 'สินค้า', labelEn: 'Products', icon: '📦' },
  { id: 2, labelTh: 'พรีเซนเตอร์', labelEn: 'Presenter', icon: '👤' },
  { id: 3, labelTh: 'สไตล์', labelEn: 'Style', icon: '🎨' },
  { id: 4, labelTh: 'Provider', labelEn: 'Provider', icon: '⚙️' },
  { id: 5, labelTh: 'ตรวจสอบ', labelEn: 'Review', icon: '✅' },
];

export const CreatePage: React.FC = () => {
  const { db, lang, refresh, notify } = useStudio();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const isTh = lang === 'th';

  const [step, setStep] = useState<WizardStep>(1);
  const [trackingJobIds, setTrackingJobIds] = useState<string[]>([]);

  // Step 1: Products (multi-select)
  const [prodQuery, setProdQuery] = useState('');
  const [prodTab, setProdTab] = useState<'all' | ProductSourcePlatform>('all');
  const [prodCategory, setProdCategory] = useState('ALL');
  const [prodSort, setProdSort] = useState<'newest' | 'oldest' | 'commission' | 'price'>('newest');
  const [prodFavOnly, setProdFavOnly] = useState(false);
  const [prodView, setProdView] = useState<'grid' | 'list'>('grid');
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>(() => {
    const p = params.get('productId');
    return p ? [p] : [];
  });
  const [randomCount, setRandomCount] = useState(3);

  // Step 2: Presenter
  const [presenterMode, setPresenterMode] = useState<'none' | 'random' | 'pick'>('pick');
  const [presenterId, setPresenterId] = useState('');
  const [presQuery, setPresQuery] = useState('');
  const [presGender, setPresGender] = useState<'all' | 'female' | 'male' | 'neutral'>('all');
  const [presFavOnly, setPresFavOnly] = useState(false);

  // Step 3: Style
  const [speechFilter, setSpeechFilter] = useState<'all' | 'talking' | 'voiceover' | 'silent'>('all');
  const [styleId, setStyleId] = useState(params.get('styleId') || '');

  // Step 4: Provider (Image & Video split like Meta.ai / Google Flow / Local FFmpeg)
  const [imageEngine, setImageEngine] = useState<ImageGenerationEngine>(() =>
    isElectronEnv() ? 'meta_ai' : 'none',
  );
  const [videoEngine, setVideoEngine] = useState<GenerationEngine>(() =>
    isElectronEnv() ? 'meta_ai' : 'local_motion',
  );
  const [imageAccountId, setImageAccountId] = useState('');
  const [videoAccountId, setVideoAccountId] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9' | '1:1'>('9:16');
  const [durationMode, setDurationMode] = useState<'style' | '5' | '8' | '10'>('10');
  const [sceneCount, setSceneCount] = useState<number>(2);
  const [timeoutMinutes, setTimeoutMinutes] = useState(10);
  const [noLaugh, setNoLaugh] = useState(true);
  const [enableWatermark, setEnableWatermark] = useState(false);
  const [watermarkId, setWatermarkId] = useState('');
  const [autoEdit, setAutoEdit] = useState(false);

  // Optional Custom Prompt Editor
  const [showCustomPrompts, setShowCustomPrompts] = useState(false);
  const [hookText, setHookText] = useState('');
  const [imagePrompt, setImagePrompt] = useState('');
  const [prompt, setPrompt] = useState('');
  const [script, setScript] = useState('');

  const [drafting, setDrafting] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [hasSavedDefaults, setHasSavedDefaults] = useState(() => Boolean(localStorage.getItem(DEFAULTS_KEY)));
  const didAutoSelectProductRef = useRef(false);

  // Auto-init defaults from DB
  useEffect(() => {
    if (!db) return;
    if (!didAutoSelectProductRef.current && db.products[0]) {
      didAutoSelectProductRef.current = true;
      if (selectedProductIds.length === 0) {
        setSelectedProductIds([db.products[0].id]);
      }
    }
    if (!presenterId && db.presenters[0]) setPresenterId(db.presenters[0].id);
    if (!styleId && db.styles[0]) setStyleId(db.styles[0].id);
    if (!watermarkId && db.watermarks[0]) setWatermarkId(db.watermarks[0].id);

    const metaAccts = db.accounts.filter((a) => a.platform === 'meta_ai');
    const flowAccts = db.accounts.filter((a) => a.platform === 'google_flow');

    if (!imageAccountId) {
      if (imageEngine === 'meta_ai' && metaAccts[0]) setImageAccountId(metaAccts[0].id);
      else if (imageEngine === 'google_flow' && flowAccts[0]) setImageAccountId(flowAccts[0].id);
    }
    if (!videoAccountId) {
      if (videoEngine === 'meta_ai' && metaAccts[0]) setVideoAccountId(metaAccts[0].id);
      else if (videoEngine === 'google_flow' && flowAccts[0]) setVideoAccountId(flowAccts[0].id);
    }
  }, [db, presenterId, styleId, watermarkId, imageEngine, videoEngine, imageAccountId, videoAccountId]);

  // Switch selected account when provider button toggles
  const handleSelectImageEngine = (eng: ImageGenerationEngine) => {
    setImageEngine(eng);
    if (db && eng !== 'none') {
      const match = db.accounts.find((a) => a.platform === eng);
      setImageAccountId(match?.id || '');
    }
  };

  const handleSelectVideoEngine = (eng: GenerationEngine) => {
    setVideoEngine(eng);
    if (db && eng !== 'local_motion') {
      const match = db.accounts.find((a) => a.platform === eng);
      setVideoAccountId(match?.id || '');
    }
  };

  const products = db?.products ?? [];
  const presenters = db?.presenters ?? [];
  const styles = db?.styles ?? [];
  const accounts = db?.accounts ?? [];

  const productCategories = useMemo(() => {
    const set = new Set<string>(['ALL', BESTSELLER_1K_CATEGORY]);
    products.forEach((p) => {
      if (p?.category) set.add(p.category);
    });
    return Array.from(set);
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = prodQuery.trim().toLowerCase();
    return [...products]
      .filter((p) => {
        if (!p) return false;
        if (prodTab !== 'all' && p.sourcePlatform !== prodTab) return false;
        if (prodCategory === BESTSELLER_1K_CATEGORY) {
          if (!isBestseller1k(p)) return false;
        } else if (prodCategory !== 'ALL' && p.category !== prodCategory) {
          return false;
        }
        if (prodFavOnly && !p.favorite) return false;
        if (q) {
          const hay = `${p.name || ''} ${p.shortName || ''} ${p.externalProductId || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (prodSort === 'oldest') return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        if (prodSort === 'commission') return (b.commissionRate || 0) - (a.commissionRate || 0);
        if (prodSort === 'price') return (b.price || 0) - (a.price || 0);
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [products, prodQuery, prodTab, prodCategory, prodFavOnly, prodSort]);

  const filteredPresenters = useMemo(() => {
    const q = presQuery.trim().toLowerCase();
    return presenters.filter((pr) => {
      if (presGender !== 'all' && pr.gender !== presGender) return false;
      if (presFavOnly && !pr.favorite) return false;
      if (q && !`${pr.name} ${pr.role} ${pr.tone}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [presenters, presQuery, presGender, presFavOnly]);

  const filteredStyles = useMemo(
    () => styles.filter((s) => speechFilter === 'all' || s.audioMode === speechFilter),
    [styles, speechFilter],
  );

  const selectedProducts = useMemo(
    () => products.filter((p) => selectedProductIds.includes(p.id)),
    [products, selectedProductIds],
  );

  // Clear custom prompt fields whenever product selection changes so an old product's prompt NEVER leaks into another product!
  const selectedKey = selectedProductIds.join(',');
  useEffect(() => {
    setImagePrompt('');
    setPrompt('');
    setScript('');
    setHookText('');
  }, [selectedKey]);
  const selectedPresenter = presenterMode === 'pick' ? presenters.find((p) => p.id === presenterId) || null : null;
  const selectedStyle = styles.find((s) => s.id === styleId) || styles[0] || null;
  const selectedWatermark = enableWatermark ? db?.watermarks.find((w) => w.id === watermarkId) || null : null;

  const resolvedDurationSec =
    durationMode === 'style' ? selectedStyle?.durationSec || 10 : Number(durationMode) || 10;
  const totalMergedDurationSec = resolvedDurationSec * sceneCount;

  const imageProviderAccounts = accounts.filter((a) => a.platform === imageEngine);
  const videoProviderAccounts = accounts.filter((a) => a.platform === videoEngine);

  const toggleProductSelect = (id: string) => {
    setSelectedProductIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handlePickRandomProducts = () => {
    if (filteredProducts.length === 0) return;
    const pool = [...filteredProducts].sort(() => Math.random() - 0.5);
    const picked = pool.slice(0, Math.max(1, Math.min(randomCount, pool.length))).map((p) => p.id);
    setSelectedProductIds(picked);
    notify(isTh ? `สุ่มเลือก ${picked.length} สินค้าแล้ว` : `Randomly picked ${picked.length} product(s)`);
  };

  const saveDefaults = () => {
    localStorage.setItem(
      DEFAULTS_KEY,
      JSON.stringify({
        presenterMode,
        presenterId,
        styleId,
        imageEngine,
        videoEngine,
        imageAccountId,
        videoAccountId,
        aspectRatio,
        durationMode,
        sceneCount,
        timeoutMinutes,
        noLaugh,
        enableWatermark,
        watermarkId,
        autoEdit,
      }),
    );
    setHasSavedDefaults(true);
    notify(isTh ? 'ตั้งค่าปัจจุบันเป็นค่าเริ่มต้นเรียบร้อย!' : 'Saved current selections as defaults!');
  };

  const applyDefaults = () => {
    try {
      const raw = localStorage.getItem(DEFAULTS_KEY);
      if (!raw) return;
      const d = JSON.parse(raw) as Record<string, unknown>;
      if (d.presenterMode) setPresenterMode(d.presenterMode as typeof presenterMode);
      if (typeof d.presenterId === 'string') setPresenterId(d.presenterId);
      if (typeof d.styleId === 'string') setStyleId(d.styleId);
      if (d.imageEngine) setImageEngine(d.imageEngine as ImageGenerationEngine);
      if (d.videoEngine) setVideoEngine(d.videoEngine as GenerationEngine);
      if (typeof d.imageAccountId === 'string') setImageAccountId(d.imageAccountId);
      if (typeof d.videoAccountId === 'string') setVideoAccountId(d.videoAccountId);
      if (d.aspectRatio) setAspectRatio(d.aspectRatio as typeof aspectRatio);
      if (d.durationMode) setDurationMode(d.durationMode as typeof durationMode);
      if (typeof d.sceneCount === 'number') setSceneCount(Math.max(1, Math.min(4, d.sceneCount)));
      if (typeof d.timeoutMinutes === 'number') setTimeoutMinutes(d.timeoutMinutes);
      if (typeof d.noLaugh === 'boolean') setNoLaugh(d.noLaugh);
      if (typeof d.enableWatermark === 'boolean') setEnableWatermark(d.enableWatermark);
      if (typeof d.watermarkId === 'string') setWatermarkId(d.watermarkId);
      if (typeof d.autoEdit === 'boolean') setAutoEdit(d.autoEdit);
      notify(isTh ? 'โหลดค่าเริ่มต้นเรียบร้อย' : 'Loaded defaults');
    } catch {
      // ignore
    }
  };

  const handleDraftPrompt = async () => {
    const firstProd = selectedProducts[0];
    if (!firstProd) return;
    setDrafting(true);
    try {
      const res = await rpc<{
        prompt: string;
        imagePrompt?: string;
        displayText?: string;
        script: string;
        hookText: string;
        usedLlm: boolean;
      }>('styles.suggestPrompt', {
        productId: firstProd.id,
        presenterId: selectedPresenter?.id,
        styleId: selectedStyle?.id,
        displayText: hookText.trim() || undefined,
      });
      const isMulti = selectedProducts.length > 1;
      setHookText(
        isMulti
          ? selectedStyle?.displayTextTemplate || 'รีวิวใช้จริง • {{product}}'
          : res.displayText || res.hookText,
      );
      setImagePrompt(
        isMulti
          ? selectedStyle?.imagePromptTemplate ||
              'Photorealistic vertical {{aspect_ratio}} lifestyle frame featuring {{product}} with exact original shape, label and colors, {{presenter}}, soft natural daylight, crisp depth of field, clean upper safe zone reading "{{display_text}}", no watermark.'
          : res.imagePrompt ||
              (selectedStyle?.imagePromptTemplate
                ? selectedStyle.imagePromptTemplate
                    .replaceAll('{{product}}', firstProd.name)
                    .replaceAll('{{display_text}}', res.displayText || res.hookText)
                : `Photorealistic vertical 9:16 lifestyle frame featuring ${firstProd.name} with exact original shape, label and colors, studio natural daylight, clean upper safe zone reading "${res.displayText || res.hookText}", no watermark.`),
      );
      setPrompt(
        isMulti
          ? selectedStyle?.promptTemplate ||
              res.prompt.replaceAll(firstProd.name, '{{product}}').replaceAll(firstProd.shortName, '{{product}}')
          : res.prompt,
      );
      setScript(isMulti ? '' : res.script);
      setShowCustomPrompts(true);
      notify(
        isMulti
          ? 'สร้างเทมเพลต Prompt + ข้อความแสดงแล้ว — ระบบจะแทนชื่อและรูปของสินค้าแต่ละชิ้นแยกกันอัตโนมัติ!'
          : res.usedLlm
            ? 'AI เขียน Prompt ภาพ + วิดีโอ + ข้อความแสดงให้แล้ว!'
            : 'สร้าง Prompt ทันสมัยพร้อมข้อความแสดงเรียบร้อย!',
      );
    } finally {
      setDrafting(false);
    }
  };

  const handleStartGeneration = async () => {
    if (!db || selectedProducts.length === 0) {
      notify(isTh ? 'กรุณาเลือกสินค้าอย่างน้อย 1 รายการ' : 'Select at least 1 product', 'error');
      setStep(1);
      return;
    }

    if (videoEngine !== 'local_motion' && !isElectronEnv()) {
      notify(
        isTh
          ? 'การเปิดเบราว์เซอร์อัตโนมัติ Meta.ai / Google Flow ใช้ได้บนแอป Desktop (Electron) — บนเว็บแนะนำเลือก Local FFmpeg ครับ'
          : 'Meta.ai / Google Flow browser automation runs in the Desktop Electron app. Use Local FFmpeg on web.',
        'info',
      );
    }

    setLaunching(true);
    try {
      const createdJobIds: string[] = [];
      let watermarkPngDataUrl: string | undefined;
      if (selectedWatermark) {
        watermarkPngDataUrl = await renderWatermarkToPngDataUrl(selectedWatermark);
      }

      const isMultiProduct = selectedProducts.length > 1;
      const firstProdName = selectedProducts[0]?.name || '';
      const firstProdShort = selectedProducts[0]?.shortName || '';
      const resolvePerProductText = (raw: string, prod: ProductItem): string | undefined => {
        const trimmed = raw.trim();
        if (!trimmed) return undefined;
        if (trimmed.includes('{{product}}')) {
          return trimmed.replaceAll('{{product}}', prod.name);
        }
        // In multi-product batches, NEVER reuse product #1's hardcoded prompt for products #2..#N!
        if (isMultiProduct && prod.id !== selectedProducts[0]?.id) {
          if (
            (firstProdName && trimmed.includes(firstProdName)) ||
            (firstProdShort && firstProdShort.length >= 6 && trimmed.includes(firstProdShort))
          ) {
            return undefined;
          }
          // Let backend generate a fresh product-specific prompt for each distinct product
          return undefined;
        }
        return trimmed;
      };

      for (const prod of selectedProducts) {
        const chosenPresenter =
          presenterMode === 'none'
            ? null
            : presenterMode === 'random' && presenters.length > 0
              ? presenters[Math.floor(Math.random() * presenters.length)]
              : selectedPresenter;

        const resolvedHookForProd =
          resolvePerProductText(hookText, prod) ||
          (selectedStyle?.displayTextTemplate
            ? selectedStyle.displayTextTemplate.replaceAll('{{product}}', prod.shortName || prod.name.slice(0, 28))
            : undefined) ||
          prod.shortName ||
          'สินค้าแนะนำ';

        let overlayPngDataUrl: string | undefined;
        if (videoEngine === 'local_motion') {
          overlayPngDataUrl = renderShowcaseOverlayPng({
            aspectRatio,
            hookText: resolvedHookForProd,
            priceText: prod.price ? `฿${prod.price.toLocaleString()}` : undefined,
            badgeText: prod.commissionRate
              ? `${prod.sourcePlatform.toUpperCase()} • คอม ${prod.commissionRate}%`
              : 'SellClip Studio',
            ctaText: prod.sellingPoints?.[0] || 'กดตะกร้าซ้ายล่างก่อนหมดโปร!',
          });
        }

        const job = await rpc<{ id: string }>('generations.create', {
          productId: prod.id,
          presenterId: chosenPresenter?.id || null,
          styleId: selectedStyle?.id || null,
          watermarkId: selectedWatermark?.id || null,
          accountId: videoAccountId || imageAccountId || null,
          imageEngine: videoEngine === 'local_motion' ? 'none' : imageEngine,
          imageAccountId: imageAccountId || videoAccountId || null,
          videoAccountId: videoAccountId || imageAccountId || null,
          engine: videoEngine,
          aspectRatio,
          durationSec: totalMergedDurationSec,
          sceneCount,
          sceneDurationSec: resolvedDurationSec,
          timeoutMinutes,
          noLaugh,
          autoEdit,
          count: 1,
          hookText: resolvedHookForProd,
          imagePrompt: resolvePerProductText(imagePrompt, prod),
          prompt: resolvePerProductText(prompt, prod),
          script: resolvePerProductText(script, prod),
          overlayPngDataUrl,
          watermarkPngDataUrl,
        });

        if (job?.id) createdJobIds.push(job.id);
      }

      setTrackingJobIds((prev) => [...createdJobIds, ...prev]);
      await refresh();
      notify(
        isTh
          ? `เริ่มคิวสร้างวิดีโอ ${createdJobIds.length} รายการแล้ว!`
          : `Started ${createdJobIds.length} generation job(s)!`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setLaunching(false);
    }
  };

  if (!db) return null;

  const trackedJobs = db.generations.filter((g) => trackingJobIds.includes(g.id));
  const showProgressTracker = trackedJobs.length > 0;

  const providerName = (eng: GenerationEngine | ImageGenerationEngine) => {
    if (eng === 'meta_ai') return 'Meta.ai';
    if (eng === 'google_flow') return 'Google Flow (Veo)';
    if (eng === 'none') return isTh ? 'ไม่สร้างภาพ' : 'Skip image';
    return 'Local FFmpeg';
  };

  const accountLabel = (id: string) => {
    const a = accounts.find((x) => x.id === id);
    return a ? a.label : isTh ? 'บัญชีเริ่มต้น' : 'Default';
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={isTh ? 'สร้างวิดีโอ' : 'Create Video'}
        subtitle={
          isTh
            ? 'เลือกสินค้า พรีเซนเตอร์ และสไตล์ แล้วให้ AI สร้างภาพและวิดีโอขายของให้คุณ'
            : 'Choose products, presenter, style, and AI provider (Meta.ai / Google Flow / Local FFmpeg).'
        }
        actions={
          <>
            <Button size="sm" variant="secondary" onClick={() => navigate('/library')}>
              <Film className="h-3.5 w-3.5" />
              {isTh ? 'คลังวิดีโอ' : 'Library'}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => navigate('/mcp')}>
              <Sparkles className="h-3.5 w-3.5 text-teal-500" />
              MCP
            </Button>
          </>
        }
      />

      {/* LIVE 4-STEP GENERATION PROGRESS TRACKER (Image 11) */}
      {showProgressTracker ? (
        <div className="space-y-4">
          {trackedJobs.map((job) => {
            const prod = products.find((p) => p.id === job.productId);
            const pres = presenters.find((p) => p.id === job.presenterId);
            const st = styles.find((s) => s.id === job.styleId);
            const curStep = job.currentStep || (job.status === 'completed' ? 4 : job.progress >= 88 ? 4 : job.progress >= 55 ? 3 : job.progress >= 24 ? 2 : 1);

            const jobSceneCount = Math.max(1, job.sceneCount || 1);
            const jobSceneDur = Math.max(5, job.sceneDurationSec || 10);
            const stageRows = [
              { num: 1, label: isTh ? 'วิเคราะห์สินค้าและเขียน prompt' : 'Analyze product & compose prompt' },
              { num: 2, label: isTh ? 'สร้างภาพ' : 'Generate hero image' },
              {
                num: 3,
                label:
                  jobSceneCount >= 2
                    ? isTh
                      ? `สร้างวิดีโอต่อเนื่อง ${jobSceneCount} คลิป (คลิปละ ${jobSceneDur} วิ)`
                      : `Generate ${jobSceneCount} continuous clips (${jobSceneDur}s each)`
                    : isTh
                      ? 'สร้างวิดีโอจากภาพ'
                      : 'Generate video from image',
              },
              {
                num: 4,
                label:
                  jobSceneCount >= 2
                    ? isTh
                      ? `รวม ${jobSceneCount} คลิปเป็นวิดีโอเดียว & บันทึกลงคลัง`
                      : `Stitch ${jobSceneCount} clips & save to Library`
                    : isTh
                      ? 'บันทึกลงคลัง'
                      : 'Save to Video Library',
              },
            ];

            return (
              <Card key={job.id} className="space-y-4 p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-base font-bold">
                      {prod?.name || job.hookText}
                    </h2>
                    <div className="mt-0.5 text-xs text-[var(--studio-muted)]">
                      {pres ? pres.name : isTh ? 'ไม่มีคน · เสียงบรรยาย' : 'Faceless'} ·{' '}
                      {st?.nameTh || st?.name || 'Custom'} · {providerName(job.engine)}
                    </div>
                  </div>
                  <Badge
                    tone={
                      job.status === 'completed'
                        ? 'emerald'
                        : job.status === 'failed' || job.status === 'cancelled'
                          ? 'rose'
                          : job.status === 'queued'
                            ? 'sky'
                            : 'amber'
                    }
                  >
                    {job.status === 'queued'
                      ? isTh
                        ? 'รอคิว'
                        : 'Queued'
                      : job.status === 'running'
                        ? isTh
                          ? 'กำลังสร้าง'
                          : 'Running'
                        : job.status === 'completed'
                          ? isTh
                            ? 'เสร็จสมบูรณ์'
                            : 'Completed'
                          : job.status === 'cancelled'
                            ? isTh
                              ? 'ยกเลิกแล้ว'
                              : 'Cancelled'
                            : isTh
                              ? 'ล้มเหลว'
                              : 'Failed'}
                  </Badge>
                </div>

                {/* Progress Bar */}
                <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--studio-surface-2)]">
                  <div
                    className={`h-full transition-all duration-500 ${
                      job.status === 'failed'
                        ? 'bg-rose-500'
                        : job.status === 'completed'
                          ? 'bg-emerald-500'
                          : 'bg-teal-500'
                    }`}
                    style={{ width: `${Math.max(8, job.progress || 10)}%` }}
                  />
                </div>

                {/* 4 Live Steps */}
                <div className="space-y-2.5 pt-1">
                  {stageRows.map((row) => {
                    const done = job.status === 'completed' || curStep > row.num;
                    const active = job.status === 'running' && curStep === row.num;
                    const skipped = row.num === 2 && job.imageEngine === 'none';
                    return (
                      <div key={row.num} className="flex items-center gap-3 text-sm">
                        {done ? (
                          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" />
                        ) : active ? (
                          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-teal-500" />
                        ) : (
                          <Circle className="h-5 w-5 shrink-0 text-[var(--studio-muted)]/40" />
                        )}
                        <span
                          className={
                            active
                              ? 'font-bold text-[var(--studio-ink)]'
                              : done
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-[var(--studio-muted)]'
                          }
                        >
                          {row.label}
                          {skipped && (
                            <span className="ml-2 text-xs opacity-70">(ข้ามตามที่ตั้งค่า)</span>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {job.stageMessage && (
                  <div className="rounded-xl bg-[var(--studio-surface-2)] px-3.5 py-2.5 text-xs text-[var(--studio-muted)]">
                    {job.stageMessage}
                  </div>
                )}

                {job.errorMessage && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-500">
                    {job.errorMessage}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 border-t border-[var(--studio-border)] pt-4">
                  {(job.status === 'running' || job.status === 'queued') && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-500 hover:bg-rose-500/10"
                      onClick={async () => {
                        await rpc('generations.cancel', { id: job.id });
                        await refresh();
                        notify(isTh ? 'ยกเลิกคิวสร้างวิดีโอแล้ว' : 'Cancelled job', 'info');
                      }}
                    >
                      <XCircle className="h-4 w-4" />
                      {isTh ? 'ยกเลิก' : 'Cancel'}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setTrackingJobIds([]);
                      setStep(1);
                    }}
                  >
                    {isTh ? 'สร้างอีกคลิประหว่างรอ' : 'Create Another Clip'}
                  </Button>
                  {job.status === 'completed' && (
                    <Button size="sm" variant="primary" onClick={() => navigate('/library')}>
                      <Film className="h-4 w-4" />
                      {isTh ? 'เปิดดูในคลังวิดีโอ' : 'Open Video Library'}
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <>
          {/* 5-STEP HORIZONTAL STEPPER + BACK / NEXT (Images 5-10) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface)] px-4 py-3">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {STEPS.map((st, idx) => {
                const isActive = step === st.id;
                const isDone = step > st.id;
                return (
                  <React.Fragment key={st.id}>
                    <button
                      type="button"
                      onClick={() => setStep(st.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition cursor-pointer ${
                        isActive
                          ? 'border-teal-500 bg-teal-500/15 text-teal-600 dark:text-teal-300'
                          : isDone
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : 'border-[var(--studio-border)] text-[var(--studio-muted)] hover:border-teal-500/40'
                      }`}
                    >
                      <span>{st.icon}</span>
                      <span>{isTh ? st.labelTh : st.labelEn}</span>
                    </button>
                    {idx < STEPS.length - 1 && (
                      <div className="hidden h-px w-4 bg-[var(--studio-border)] sm:block" />
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                disabled={step === 1}
                onClick={() => setStep((s) => Math.max(1, s - 1) as WizardStep)}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {isTh ? 'ย้อนกลับ' : 'Back'}
              </Button>
              {step < 5 ? (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => setStep((s) => Math.min(5, s + 1) as WizardStep)}
                >
                  {isTh ? 'ถัดไป' : 'Next'}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={launching || selectedProducts.length === 0}
                  onClick={() => void handleStartGeneration()}
                >
                  {launching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Clapperboard className="h-3.5 w-3.5" />
                  )}
                  {isTh ? 'สร้างวิดีโอ' : 'Create Video'}
                </Button>
              )}
            </div>
          </div>

          {/* Defaults Sub-bar */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--studio-muted)]">
            <span>
              ☆{' '}
              {hasSavedDefaults
                ? isTh
                  ? 'บันทึกค่าเริ่มต้นไว้แล้ว สามารถกดโหลดหรืออัปเดตได้'
                  : 'Defaults saved — click Load Defaults anytime.'
                : isTh
                  ? 'ยังไม่มีค่าเริ่มต้นของขั้นนี้ ตั้งไว้แล้วครั้งหน้ากด "ถัดไป" ได้เลย'
                  : 'Save your selections as defaults for faster creation next time.'}
            </span>
            <Button size="sm" variant="secondary" onClick={saveDefaults}>
              <BookmarkCheck className="h-3.5 w-3.5 text-teal-500" />
              {isTh ? 'ตั้งที่เลือกเป็นค่าเริ่มต้น' : 'Save Defaults'}
            </Button>
            {hasSavedDefaults && (
              <Button size="sm" variant="ghost" onClick={applyDefaults}>
                {isTh ? 'โหลดค่าเริ่มต้น' : 'Load Defaults'}
              </Button>
            )}
          </div>

          {/* ============================================================== */}
          {/* STEP 1: PRODUCT MULTI-SELECT (Image 5)                         */}
          {/* ============================================================== */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative min-w-[220px] flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--studio-muted)]" />
                  <Input
                    className="pl-9"
                    placeholder={isTh ? 'ค้นหาชื่อ หรือ Product ID' : 'Search name or Product ID'}
                    value={prodQuery}
                    onChange={(e) => setProdQuery(e.target.value)}
                  />
                </div>
                <Select
                  className="w-36"
                  value={prodTab}
                  onChange={(e) => setProdTab(e.target.value as typeof prodTab)}
                >
                  <option value="all">{isTh ? 'ทุกคลัง' : 'All Warehouses'}</option>
                  <option value="shopee">คลัง Shopee</option>
                  <option value="tiktok">คลัง TikTok</option>
                  <option value="lazada">คลัง Lazada</option>
                  <option value="facebook">คลัง Facebook</option>
                  <option value="manual">อื่นๆ</option>
                </Select>
                <Select
                  className="w-44"
                  value={prodCategory}
                  onChange={(e) => setProdCategory(e.target.value)}
                >
                  {productCategories.map((c) => (
                    <option key={c} value={c}>
                      {c === 'ALL' ? (isTh ? 'ทุกหมวดหมู่' : 'All Categories') : c}
                    </option>
                  ))}
                </Select>
                <Select
                  className="w-40"
                  value={prodSort}
                  onChange={(e) => setProdSort(e.target.value as typeof prodSort)}
                >
                  <option value="newest">{isTh ? 'เรียง: เพิ่มล่าสุด' : 'Sort: Newest'}</option>
                  <option value="oldest">{isTh ? 'เรียง: เก่าสุด' : 'Sort: Oldest'}</option>
                  <option value="commission">{isTh ? 'เรียง: ค่าคอมสูงสุด' : 'Sort: Commission'}</option>
                  <option value="price">{isTh ? 'เรียง: ราคาสูงสุด' : 'Sort: Price'}</option>
                </Select>
                <Button
                  size="sm"
                  variant={prodFavOnly ? 'primary' : 'secondary'}
                  onClick={() => setProdFavOnly((v) => !v)}
                >
                  <Heart className={`h-3.5 w-3.5 ${prodFavOnly ? 'fill-current' : ''}`} />
                  {isTh ? 'ที่ถูกใจ' : 'Favorites'}
                </Button>
                <div className="flex rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setProdView('grid')}
                    className={`rounded-lg p-1.5 cursor-pointer ${prodView === 'grid' ? 'bg-teal-600 text-white' : 'text-[var(--studio-muted)]'}`}
                  >
                    <LayoutGrid className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setProdView('list')}
                    className={`rounded-lg p-1.5 cursor-pointer ${prodView === 'list' ? 'bg-teal-600 text-white' : 'text-[var(--studio-muted)]'}`}
                  >
                    <List className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Random Pick Bar */}
              <Card className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="text-xs text-[var(--studio-muted)]">
                  {isTh
                    ? `กดเลือกสินค้าได้หลายรายการ (เลือกอยู่ ${selectedProductIds.length} รายการ) แล้วกด "ถัดไป" ด้านบน`
                    : `Select one or more products (${selectedProductIds.length} selected) then click Next`}
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span>{isTh ? 'สุ่ม' : 'Pick'}</span>
                  <Input
                    type="number"
                    min={1}
                    max={10}
                    className="w-16 text-center"
                    value={randomCount}
                    onChange={(e) => setRandomCount(Math.max(1, Number(e.target.value)))}
                  />
                  <span>{isTh ? 'รายการ' : 'items'}</span>
                  <Button size="sm" variant="secondary" onClick={handlePickRandomProducts}>
                    <Dices className="h-3.5 w-3.5" />
                    {isTh ? 'สุ่มสินค้า' : 'Random'}
                  </Button>
                </div>
              </Card>

              <div className="text-xs font-semibold text-[var(--studio-muted)]">
                1–{filteredProducts.length} {isTh ? 'จาก' : 'of'} {products.length}{' '}
                {isTh ? 'รายการ' : 'items'}
              </div>

              {prodView === 'grid' ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {filteredProducts.map((prod) => {
                    const img = prod.images?.[prod.mainImageIndex] || prod.images?.[0];
                    const selected = selectedProductIds.includes(prod.id);
                    return (
                      <button
                        key={prod.id}
                        type="button"
                        onClick={() => toggleProductSelect(prod.id)}
                        className={`group overflow-hidden rounded-2xl border text-left transition cursor-pointer ${
                          selected
                            ? 'border-teal-500 bg-teal-500/5 ring-2 ring-teal-500/40'
                            : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:border-teal-500/50'
                        }`}
                      >
                        <div className="relative aspect-[4/3] w-full overflow-hidden bg-[var(--studio-surface-2)]">
                          {img ? (
                            <img
                              src={resolveMediaUrl(img)}
                              alt={prod.shortName}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover transition group-hover:scale-105"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-[var(--studio-muted)]">
                              <Package className="h-10 w-10 opacity-40" />
                            </div>
                          )}
                          {selected && (
                            <div className="absolute top-2.5 right-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-teal-500 text-white shadow">
                              <Check className="h-4 w-4" />
                            </div>
                          )}
                          <span className="absolute top-2.5 left-2.5 rounded-full bg-slate-950/75 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                            {prod.sourcePlatform}
                          </span>
                        </div>
                        <div className="p-3.5">
                          <div className="line-clamp-2 min-h-[2.4rem] text-xs font-bold leading-snug">
                            {prod.name || prod.shortName}
                          </div>
                          <div className="mt-1 font-mono text-[11px] text-[var(--studio-muted)]">
                            {prod.externalProductId || prod.id}
                          </div>
                          <div className="mt-1.5 flex items-center justify-between">
                            <span className="text-sm font-extrabold">
                              ฿{(prod.price || 0).toLocaleString()}
                            </span>
                            <Badge tone="emerald">คอม {prod.commissionRate}%</Badge>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredProducts.map((prod) => {
                    const img = prod.images?.[prod.mainImageIndex] || prod.images?.[0];
                    const selected = selectedProductIds.includes(prod.id);
                    return (
                      <button
                        key={prod.id}
                        type="button"
                        onClick={() => toggleProductSelect(prod.id)}
                        className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition cursor-pointer ${
                          selected
                            ? 'border-teal-500 bg-teal-500/10'
                            : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:border-teal-500/40'
                        }`}
                      >
                        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-[var(--studio-surface-2)]">
                          {img ? (
                            <img
                              src={resolveMediaUrl(img)}
                              alt={prod.shortName}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center">
                              <Package className="h-5 w-5 opacity-40" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-bold">{prod.name}</div>
                          <div className="text-xs text-[var(--studio-muted)]">
                            {prod.sourcePlatform.toUpperCase()} · ID {prod.externalProductId || prod.id} · คอม{' '}
                            {prod.commissionRate}%
                          </div>
                        </div>
                        <div className="text-sm font-bold">฿{(prod.price || 0).toLocaleString()}</div>
                        {selected && <CheckCircle2 className="h-5 w-5 text-teal-500" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ============================================================== */}
          {/* STEP 2: PRESENTER SELECTION (Image 6)                          */}
          {/* ============================================================== */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setPresenterMode('none')}
                  className={`flex items-center gap-3.5 rounded-2xl border p-4 text-left transition cursor-pointer ${
                    presenterMode === 'none'
                      ? 'border-teal-500 bg-teal-500/10 ring-1 ring-teal-500/40'
                      : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:border-teal-500/40'
                  }`}
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--studio-surface-2)]">
                    <Mic className="h-5 w-5 text-teal-500" />
                  </div>
                  <div>
                    <div className="text-sm font-bold">
                      {isTh ? 'ไม่มีคน · เสียงบรรยาย' : 'Faceless · Voiceover'}
                    </div>
                    <div className="text-xs text-[var(--studio-muted)]">
                      {isTh
                        ? 'คลิปโฆษณาโชว์สินค้าล้วน มีแค่เสียงพากย์ไทย'
                        : 'Product-focused clip without an on-camera presenter.'}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setPresenterMode('random')}
                  className={`flex items-center gap-3.5 rounded-2xl border p-4 text-left transition cursor-pointer ${
                    presenterMode === 'random'
                      ? 'border-teal-500 bg-teal-500/10 ring-1 ring-teal-500/40'
                      : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:border-teal-500/40'
                  }`}
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--studio-surface-2)]">
                    <Dices className="h-5 w-5 text-amber-500" />
                  </div>
                  <div>
                    <div className="text-sm font-bold">
                      {isTh ? 'สุ่มคนตามสไตล์' : 'Random Presenter'}
                    </div>
                    <div className="text-xs text-[var(--studio-muted)]">
                      {isTh
                        ? 'สไตล์ที่มีคนรีวิว AI สุ่มคนมาให้เอง สไตล์ไม่มีคนก็ไม่มีคน'
                        : 'Automatically pick a presenter matching the chosen style.'}
                    </div>
                  </div>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative min-w-[200px] flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--studio-muted)]" />
                  <Input
                    className="pl-9"
                    placeholder={isTh ? 'ค้นหาชื่อ หรือแท็ก' : 'Search presenter...'}
                    value={presQuery}
                    onChange={(e) => setPresQuery(e.target.value)}
                  />
                </div>
                <Select
                  className="w-36"
                  value={presGender}
                  onChange={(e) => setPresGender(e.target.value as typeof presGender)}
                >
                  <option value="all">{isTh ? 'ทุกเพศ' : 'All Genders'}</option>
                  <option value="female">{isTh ? 'หญิง' : 'Female'}</option>
                  <option value="male">{isTh ? 'ชาย' : 'Male'}</option>
                  <option value="neutral">{isTh ? 'ไม่ระบุ' : 'Neutral'}</option>
                </Select>
                <Button
                  size="sm"
                  variant={presFavOnly ? 'primary' : 'secondary'}
                  onClick={() => setPresFavOnly((v) => !v)}
                >
                  <Heart className={`h-3.5 w-3.5 ${presFavOnly ? 'fill-current' : ''}`} />
                  {isTh ? 'ที่ถูกใจ' : 'Favorites'}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => navigate('/presenters')}>
                  <UserRound className="h-3.5 w-3.5" />
                  {isTh ? 'จัดการคลังพรีเซนเตอร์' : 'Manage Presenters'}
                </Button>
              </div>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                {filteredPresenters.map((pr) => {
                  const selected = presenterMode === 'pick' && presenterId === pr.id;
                  return (
                    <button
                      key={pr.id}
                      type="button"
                      onClick={() => {
                        setPresenterMode('pick');
                        setPresenterId(pr.id);
                      }}
                      className={`overflow-hidden rounded-2xl border text-left transition cursor-pointer ${
                        selected
                          ? 'border-teal-500 ring-2 ring-teal-500/40'
                          : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:border-teal-500/40'
                      }`}
                    >
                      <div
                        className="relative aspect-[3/4] w-full overflow-hidden"
                        style={{
                          background: `linear-gradient(135deg, ${pr.accentColor || '#0d9488'}, #0f172a)`,
                        }}
                      >
                        {pr.avatarUrl ? (
                          <img
                            src={resolveMediaUrl(pr.avatarUrl)}
                            alt={pr.name}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-white/80">
                            <UserRound className="h-12 w-12" />
                          </div>
                        )}
                        {selected && (
                          <div className="absolute top-2.5 right-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-teal-500 text-white shadow">
                            <Check className="h-4 w-4" />
                          </div>
                        )}
                      </div>
                      <div className="p-3">
                        <div className="truncate text-sm font-bold">{pr.name}</div>
                        <div className="truncate text-[11px] text-[var(--studio-muted)]">{pr.role}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* STEP 3: STYLE SELECTION (Image 7)                              */}
          {/* ============================================================== */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {(['all', 'talking', 'voiceover', 'silent'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSpeechFilter(m)}
                    className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                      speechFilter === m
                        ? 'border-teal-500 bg-teal-600 text-white'
                        : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)]'
                    }`}
                  >
                    {m === 'all'
                      ? isTh
                        ? 'ทั้งหมด'
                        : 'All'
                      : m === 'talking'
                        ? isTh
                          ? '🗣️ พูดรีวิว'
                          : 'Talking'
                        : m === 'voiceover'
                          ? isTh
                            ? '🎙️ เสียงบรรยาย'
                            : 'Voiceover'
                          : isTh
                            ? '🔇 ASMR / เงียบ'
                            : 'Silent / ASMR'}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {filteredStyles.map((st) => {
                  const selected = styleId === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setStyleId(st.id)}
                      className={`group flex flex-col overflow-hidden rounded-2xl border text-left transition cursor-pointer ${
                        selected
                          ? 'border-teal-500 ring-2 ring-teal-500/40'
                          : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:border-teal-500/40'
                      }`}
                    >
                      <div
                        className="relative flex aspect-[4/3] w-full flex-col justify-between p-4 text-white"
                        style={{
                          background: `linear-gradient(135deg, ${st.gradient[0]}, ${st.gradient[1]})`,
                        }}
                      >
                        <div className="flex items-center justify-between">
                          <span className="rounded-full bg-black/35 px-2.5 py-0.5 text-[10px] font-bold backdrop-blur">
                            {st.badge}
                          </span>
                          {selected && (
                            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-teal-500 text-white shadow">
                              <Check className="h-4 w-4" />
                            </span>
                          )}
                        </div>
                        <div className="text-3xl">{st.emoji || '🎬'}</div>
                      </div>
                      <div className="flex flex-1 flex-col justify-between p-4">
                        <div>
                          <div className="text-sm font-bold">{st.nameTh || st.name}</div>
                          <p className="mt-1 line-clamp-2 text-xs text-[var(--studio-muted)]">
                            {st.description}
                          </p>
                        </div>
                        <div className="mt-3 text-[11px] font-semibold text-[var(--studio-muted)]">
                          {st.aspectRatio} · {st.durationSec || 8} {isTh ? 'วินาที' : 'sec'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* STEP 4: PROVIDER (Meta.ai / Google Flow / Local FFmpeg)        */}
          {/* ============================================================== */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* LEFT: IMAGE PROVIDER CARD (Images 8-9) */}
                <Card className="space-y-4 p-5">
                  <div className="flex items-center gap-2 text-sm font-bold">
                    <ImageIcon className="h-4 w-4 text-teal-500" />
                    {isTh ? 'สร้างภาพ' : 'Image Generation'}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleSelectImageEngine('meta_ai')}
                      className={`flex items-center gap-2.5 rounded-xl border p-3 text-left transition cursor-pointer ${
                        imageEngine === 'meta_ai'
                          ? 'border-teal-500 bg-teal-500/10 ring-1 ring-teal-500/40'
                          : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)]/50 hover:border-teal-500/40'
                      }`}
                    >
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-xs font-black text-white">
                        ∞
                      </span>
                      <div>
                        <div className="text-xs font-bold">Meta.ai</div>
                        <div className="text-[10px] text-[var(--studio-muted)]">Browser Auto</div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSelectImageEngine('google_flow')}
                      className={`flex items-center gap-2.5 rounded-xl border p-3 text-left transition cursor-pointer ${
                        imageEngine === 'google_flow'
                          ? 'border-teal-500 bg-teal-500/10 ring-1 ring-teal-500/40'
                          : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)]/50 hover:border-teal-500/40'
                      }`}
                    >
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800 text-xs font-black text-white">
                        G
                      </span>
                      <div>
                        <div className="text-xs font-bold">Google Flow</div>
                        <div className="text-[10px] text-[var(--studio-muted)]">Imagen / Veo</div>
                      </div>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleSelectImageEngine('none')}
                    className={`flex w-full items-center gap-2.5 rounded-xl border p-3 text-left transition cursor-pointer ${
                      imageEngine === 'none'
                        ? 'border-teal-500 bg-teal-500/10 ring-1 ring-teal-500/40'
                        : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)]/40 hover:border-teal-500/40'
                    }`}
                  >
                    <ImageOff className="h-4 w-4 shrink-0 text-[var(--studio-muted)]" />
                    <div>
                      <div className="text-xs font-bold">
                        {isTh ? 'ไม่สร้างภาพ' : 'Skip Image Generation'}
                      </div>
                      <div className="text-[11px] text-[var(--studio-muted)]">
                        {isTh
                          ? 'ทำวิดีโอจากรูปพรีเซนเตอร์และสินค้าเลย'
                          : 'Go straight to video using product & presenter photos'}
                      </div>
                    </div>
                  </button>

                  {imageEngine !== 'none' && (
                    <div className="space-y-2 pt-1">
                      <FieldLabel>{isTh ? 'บัญชีที่ใช้' : 'Browser Account'}</FieldLabel>
                      <Select
                        value={imageAccountId}
                        onChange={(e) => setImageAccountId(e.target.value)}
                      >
                        <option value="">
                          {imageProviderAccounts.length
                            ? isTh
                              ? '-- เลือกบัญชี --'
                              : '-- Choose account --'
                            : isTh
                              ? 'ใช้ Session เริ่มต้น (เพิ่มบัญชีได้ที่หน้า บัญชีของฉัน)'
                              : 'Default session (add in My Accounts)'}
                        </option>
                        {imageProviderAccounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.label} ({isTh ? 'เบราว์เซอร์' : 'Browser'})
                          </option>
                        ))}
                      </Select>
                      <p className="text-[11px] text-[var(--studio-muted)]">
                        {isTh
                          ? 'แอปเปิดหน้าต่างเบราว์เซอร์ของบัญชีนี้แล้วสร้างให้เอง เปิดจอไว้ระหว่างทำงาน'
                          : 'Opens this account browser window and generates automatically.'}
                      </p>
                      <Button size="sm" variant="secondary" onClick={() => navigate('/accounts')}>
                        <Users className="h-3.5 w-3.5" />
                        {isTh ? 'บัญชีของฉัน' : 'My Accounts'}
                      </Button>
                    </div>
                  )}
                </Card>

                {/* RIGHT: VIDEO PROVIDER CARD (Images 8-9) */}
                <Card className="space-y-4 p-5">
                  <div className="flex items-center gap-2 text-sm font-bold">
                    <Clapperboard className="h-4 w-4 text-teal-500" />
                    {isTh ? 'สร้างวิดีโอจากภาพ' : 'Image-to-Video Generation'}
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handleSelectVideoEngine('meta_ai')}
                      className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition cursor-pointer ${
                        videoEngine === 'meta_ai'
                          ? 'border-teal-500 bg-teal-500/10 ring-1 ring-teal-500/40'
                          : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)]/50 hover:border-teal-500/40'
                      }`}
                    >
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 text-xs font-black text-white">
                        ∞
                      </span>
                      <div className="text-xs font-bold">Meta.ai</div>
                      <div className="text-[10px] text-[var(--studio-muted)]">Animate AI</div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSelectVideoEngine('google_flow')}
                      className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition cursor-pointer ${
                        videoEngine === 'google_flow'
                          ? 'border-teal-500 bg-teal-500/10 ring-1 ring-teal-500/40'
                          : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)]/50 hover:border-teal-500/40'
                      }`}
                    >
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-800 text-xs font-black text-white">
                        G
                      </span>
                      <div className="text-xs font-bold">Google Flow</div>
                      <div className="text-[10px] text-[var(--studio-muted)]">Veo</div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSelectVideoEngine('local_motion')}
                      className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition cursor-pointer ${
                        videoEngine === 'local_motion'
                          ? 'border-teal-500 bg-teal-500/10 ring-1 ring-teal-500/40'
                          : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)]/50 hover:border-teal-500/40'
                      }`}
                    >
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-600 text-white">
                        <Cpu className="h-3.5 w-3.5" />
                      </span>
                      <div className="text-xs font-bold">Local FFmpeg</div>
                      <div className="text-[10px] text-[var(--studio-muted)]">
                        {isTh ? 'เรนเดอร์ทันที' : 'Instant'}
                      </div>
                    </button>
                  </div>

                  {videoEngine !== 'local_motion' && (
                    <div className="space-y-2">
                      <FieldLabel>{isTh ? 'บัญชีที่ใช้' : 'Browser Account'}</FieldLabel>
                      <Select
                        value={videoAccountId}
                        onChange={(e) => setVideoAccountId(e.target.value)}
                      >
                        <option value="">
                          {videoProviderAccounts.length
                            ? isTh
                              ? '-- เลือกบัญชี --'
                              : '-- Choose account --'
                            : isTh
                              ? 'ใช้ Session เริ่มต้น (เพิ่มบัญชีได้ที่หน้า บัญชีของฉัน)'
                              : 'Default session'}
                        </option>
                        {videoProviderAccounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.label} ({isTh ? 'เบราว์เซอร์' : 'Browser'})
                          </option>
                        ))}
                      </Select>
                      <p className="text-[11px] text-[var(--studio-muted)]">
                        {isTh
                          ? 'แอปเปิดหน้าต่างเบราว์เซอร์ของบัญชีนี้แล้วสร้างให้เอง เปิดจอไว้ระหว่างทำงาน'
                          : 'Opens this account browser window and downloads the finished MP4 automatically.'}
                      </p>
                      <Button size="sm" variant="secondary" onClick={() => navigate('/accounts')}>
                        <Users className="h-3.5 w-3.5" />
                        {isTh ? 'บัญชีของฉัน' : 'My Accounts'}
                      </Button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-3">
                    <div>
                      <FieldLabel>{isTh ? 'จำนวนคลิปต่อเนื่อง' : 'Continuous Clips'}</FieldLabel>
                      <Select
                        value={String(sceneCount)}
                        onChange={(e) => setSceneCount(Number(e.target.value))}
                      >
                        <option value="2">
                          {isTh ? `2 คลิปต่อรวมกัน (~${resolvedDurationSec * 2} วิ • แนะนำ)` : `2 stitched (~${resolvedDurationSec * 2}s)`}
                        </option>
                        <option value="1">
                          {isTh ? `1 คลิปเดี่ยว (${resolvedDurationSec} วิ)` : `1 single clip (${resolvedDurationSec}s)`}
                        </option>
                        <option value="3">
                          {isTh ? `3 คลิปต่อรวมกัน (~${resolvedDurationSec * 3} วิ)` : `3 stitched (~${resolvedDurationSec * 3}s)`}
                        </option>
                      </Select>
                    </div>
                    <div>
                      <FieldLabel>{isTh ? 'ความยาวต่อคลิป' : 'Per-Clip Duration'}</FieldLabel>
                      <Select
                        value={durationMode}
                        onChange={(e) => setDurationMode(e.target.value as typeof durationMode)}
                      >
                        <option value="10">10 {isTh ? 'วินาที / คลิป (แนะนำ)' : 'sec / clip'}</option>
                        <option value="8">8 {isTh ? 'วินาที / คลิป' : 'sec / clip'}</option>
                        <option value="5">5 {isTh ? 'วินาที / คลิป' : 'sec / clip'}</option>
                        <option value="style">
                          {isTh
                            ? `ตามสไตล์ (${selectedStyle?.durationSec || 10} วิ)`
                            : `By Style (${selectedStyle?.durationSec || 10}s)`}
                        </option>
                      </Select>
                    </div>
                    <div>
                      <FieldLabel>{isTh ? 'รอสูงสุดต่อคลิป' : 'Max Wait / Clip'}</FieldLabel>
                      <Select
                        value={String(timeoutMinutes)}
                        onChange={(e) => setTimeoutMinutes(Number(e.target.value))}
                      >
                        <option value="5">5 {isTh ? 'นาที' : 'min'}</option>
                        <option value="10">10 {isTh ? 'นาที' : 'min'}</option>
                        <option value="15">15 {isTh ? 'นาที' : 'min'}</option>
                      </Select>
                    </div>
                  </div>
                  {sceneCount >= 2 && (
                    <div className="rounded-xl border border-teal-500/25 bg-teal-500/8 px-3 py-2 text-[11px] text-teal-700 dark:text-teal-300">
                      {isTh
                        ? `🎬 โหมดคลิปต่อเนื่อง: สร้าง ${sceneCount} คลิปต่อเนื่อง (คลิปละ ${resolvedDurationSec} วิ โดยดึงเฟรมท้ายคลิปก่อนหน้ามาต่อคลิปถัดไป) แล้วรวมด้วย FFmpeg เป็นวิดีโอเดียว (~${totalMergedDurationSec} วิ) เข้าคลังอัตโนมัติ`
                        : `🎬 Continuous stitch mode: generates ${sceneCount} × ${resolvedDurationSec}s clips using last-frame bridging and merges into 1 (~${totalMergedDurationSec}s) video in Library.`}
                    </div>
                  )}

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)]/50 p-3">
                    <input
                      type="checkbox"
                      checked={noLaugh}
                      onChange={(e) => setNoLaugh(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-teal-600"
                    />
                    <div>
                      <div className="text-xs font-bold">
                        🙅 {isTh ? 'ห้ามคนในวิดีโอหัวเราะ' : 'No Laughing / Calm Expression'}
                      </div>
                      <div className="text-[11px] text-[var(--studio-muted)]">
                        {isTh
                          ? 'ต่อท้ายทุก prompt วิดีโอที่ส่งให้ Meta ว่าห้ามหัวเราะ ให้สีหน้าเป็นธรรมชาติและสงบ'
                          : 'Appends a calm, natural facial expression rule to every video prompt.'}
                      </div>
                    </div>
                  </label>
                </Card>
              </div>

              {/* Bottom 2 Extras Cards: Watermark & Auto-Edit (Image 9) */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Card className="space-y-3 p-4">
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={enableWatermark}
                      onChange={(e) => setEnableWatermark(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-teal-600"
                    />
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-bold">
                        <Droplet className="h-4 w-4 text-sky-500" />
                        {isTh ? 'ใส่ลายน้ำ' : 'Burn Watermark'}
                      </div>
                      <p className="text-xs text-[var(--studio-muted)]">
                        {isTh
                          ? 'ใส่ลายน้ำของบัญชีที่เลือกลงในวิดีโอหลังสร้างเสร็จ คลิปต้นฉบับยังเก็บไว้'
                          : 'Burns your watermark preset onto the finished clip while preserving the original.'}
                      </p>
                    </div>
                  </label>
                  {enableWatermark && (
                    <Select value={watermarkId} onChange={(e) => setWatermarkId(e.target.value)}>
                      {db.watermarks.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.animation})
                        </option>
                      ))}
                    </Select>
                  )}
                </Card>

                <Card className="space-y-3 p-4">
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={autoEdit}
                      onChange={(e) => setAutoEdit(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-teal-600"
                    />
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-bold">
                        <Scissors className="h-4 w-4 text-amber-500" />
                        {isTh ? 'ตัดต่ออัตโนมัติด้วย AI' : 'AI Auto-Edit'}
                      </div>
                      <p className="text-xs text-[var(--studio-muted)]">
                        {isTh
                          ? 'ซับไตเติล ป้ายข้อความ เสียงเอฟเฟกต์ และภาพปก หลังสร้างวิดีโอเสร็จ'
                          : 'Auto-add subtitles, hook card, SFX, and cover frame after video generation.'}
                      </p>
                    </div>
                  </label>
                </Card>
              </div>

              {/* Optional Prompt Customization */}
              <Card className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCustomPrompts((v) => !v)}
                    className="text-xs font-bold text-teal-600 hover:underline dark:text-teal-400 cursor-pointer"
                  >
                    {showCustomPrompts
                      ? isTh
                        ? '▾ ซ่อนการแก้ไข Prompt เอง'
                        : '▾ Hide Custom Prompts'
                      : isTh
                        ? '▸ ปรับแต่ง Prompt ภาพ & วิดีโอเอง (ไม่บังคับ — ระบบจะเขียนให้อัตโนมัติตอนสร้าง)'
                        : '▸ Customize Image & Video Prompts (optional — auto-generated on start)'}
                  </button>
                  <Button
                    size="sm"
                    variant="amber"
                    disabled={drafting || selectedProducts.length === 0}
                    onClick={() => void handleDraftPrompt()}
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    {drafting ? '...' : isTh ? 'AI เขียน Prompt ล่วงหน้า' : 'Pre-draft Prompt'}
                  </Button>
                </div>

                {showCustomPrompts && (
                  <div className="mt-3 space-y-3">
                    <div>
                      <FieldLabel>
                        {isTh
                          ? '💬 ข้อความแสดงบนคลิป (Display Text / Hook — รองรับ {{product}})'
                          : '💬 On-Screen Display Text / Hook (supports {{product}})'}
                      </FieldLabel>
                      <Input
                        value={hookText}
                        onChange={(e) => setHookText(e.target.value)}
                        placeholder={selectedStyle?.displayTextTemplate || 'เช่น รีวิวใช้จริง • {{product}}'}
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div>
                        <FieldLabel>Image Prompt ({isTh ? 'รองรับ {{product}}, {{display_text}}, {{presenter}}' : 'Image'})</FieldLabel>
                        <Textarea
                          rows={3}
                          value={imagePrompt}
                          onChange={(e) => setImagePrompt(e.target.value)}
                          placeholder="Prompt สำหรับสร้างภาพนิ่ง 9:16 พร้อมโซนข้อความแสดงด้านบน..."
                        />
                      </div>
                      <div>
                        <FieldLabel>Video Prompt ({isTh ? 'รองรับ {{selling_point}}, {{display_text}}, {{duration}}' : 'Video'})</FieldLabel>
                        <Textarea
                          rows={3}
                          value={prompt}
                          onChange={(e) => setPrompt(e.target.value)}
                          placeholder="Prompt สำหรับสร้างวิดีโอเคลื่อนไหวพร้อมข้อความแสดง..."
                        />
                      </div>
                    </div>
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* ============================================================== */}
          {/* STEP 5: REVIEW SUMMARY (Image 10)                              */}
          {/* ============================================================== */}
          {step === 5 && (
            <Card className="space-y-4 p-6">
              <h2 className="text-base font-bold">
                {isTh ? 'สรุปก่อนสร้าง' : 'Summary Before Creating'}
              </h2>

              <div className="divide-y divide-[var(--studio-border)] text-sm">
                <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-4">
                  <div className="text-xs font-semibold text-[var(--studio-muted)]">📦 สินค้า</div>
                  <div className="font-bold sm:col-span-3">
                    {selectedProducts.length === 0
                      ? '-'
                      : selectedProducts.length === 1
                        ? selectedProducts[0].name
                        : `${selectedProducts[0].name} (+${selectedProducts.length - 1} รายการ)`}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-4">
                  <div className="text-xs font-semibold text-[var(--studio-muted)]">👤 พรีเซนเตอร์</div>
                  <div className="font-semibold sm:col-span-3">
                    {presenterMode === 'none'
                      ? isTh
                        ? 'ไม่มีคน · เสียงบรรยาย'
                        : 'Faceless'
                      : presenterMode === 'random'
                        ? isTh
                          ? 'สุ่มคนตามสไตล์'
                          : 'Random'
                        : selectedPresenter?.name || '-'}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-4">
                  <div className="text-xs font-semibold text-[var(--studio-muted)]">🎨 สไตล์</div>
                  <div className="font-semibold sm:col-span-3">
                    {selectedStyle?.emoji || '🎬'} {selectedStyle?.nameTh || selectedStyle?.name} ·{' '}
                    {aspectRatio} ·{' '}
                    {sceneCount >= 2
                      ? isTh
                        ? `${sceneCount} คลิปต่อเนื่อง × ${resolvedDurationSec} วิ (รวม ~${totalMergedDurationSec} วิ)`
                        : `${sceneCount} × ${resolvedDurationSec}s stitched (~${totalMergedDurationSec}s)`
                      : `${resolvedDurationSec} ${isTh ? 'วินาที' : 'sec'}`}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-4">
                  <div className="text-xs font-semibold text-[var(--studio-muted)]">🖼️ สร้างภาพ</div>
                  <div className="font-semibold sm:col-span-3">
                    {videoEngine === 'local_motion'
                      ? isTh
                        ? 'ใช้รูปสินค้าโดยตรง (Local FFmpeg)'
                        : 'Direct product photo'
                      : imageEngine === 'none'
                        ? isTh
                          ? 'ไม่สร้างภาพ'
                          : 'Skip'
                        : `${providerName(imageEngine)} · ${accountLabel(imageAccountId)}`}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-4">
                  <div className="text-xs font-semibold text-[var(--studio-muted)]">🎬 สร้างวิดีโอ</div>
                  <div className="font-semibold sm:col-span-3">
                    {videoEngine === 'local_motion'
                      ? 'Local FFmpeg'
                      : `${providerName(videoEngine)} · ${accountLabel(videoAccountId)} · รอนานสุด ${timeoutMinutes} นาที`}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-4">
                  <div className="text-xs font-semibold text-[var(--studio-muted)]">💧 ลายน้ำ</div>
                  <div className="font-semibold sm:col-span-3">
                    {selectedWatermark ? selectedWatermark.name : isTh ? 'ไม่ใส่' : 'None'}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-4">
                  <div className="text-xs font-semibold text-[var(--studio-muted)]">✂️ ตัดต่อ</div>
                  <div className="font-semibold sm:col-span-3">
                    {autoEdit
                      ? isTh
                        ? 'ตัดต่ออัตโนมัติด้วย AI'
                        : 'AI Auto-Edit'
                      : isTh
                        ? 'ไม่ตัดต่อ'
                        : 'None'}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-4 py-3 text-xs text-[var(--studio-muted)]">
                {isTh
                  ? `ขั้นตอน: วิเคราะห์สินค้า → ${
                      videoEngine !== 'local_motion' && imageEngine !== 'none' ? 'สร้างภาพ → ' : ''
                    }${
                      sceneCount >= 2
                        ? `สร้างวิดีโอต่อเนื่อง ${sceneCount} คลิป (คลิปละ ${resolvedDurationSec} วิ) → รวมเป็นวิดีโอเดียว (~${totalMergedDurationSec} วิ)`
                        : 'สร้างวิดีโอจากภาพ'
                    } → บันทึกลงคลังวิดีโอ`
                  : `Pipeline: Analyze product → Generate image → ${sceneCount >= 2 ? `Generate ${sceneCount}×${resolvedDurationSec}s continuous clips → Stitch into 1 video` : 'Generate video'} → Save to Library`}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" onClick={() => setStep(4)}>
                  <ArrowLeft className="h-4 w-4" />
                  {isTh ? 'ย้อนกลับ' : 'Back'}
                </Button>
                <Button
                  variant="primary"
                  disabled={launching || selectedProducts.length === 0}
                  onClick={() => void handleStartGeneration()}
                >
                  {launching ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Clapperboard className="h-4 w-4" />
                  )}
                  {isTh
                    ? `สร้างวิดีโอ (${selectedProducts.length} คลิป)`
                    : `Create Video (${selectedProducts.length})`}
                </Button>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
};
