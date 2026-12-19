import { createInitialDatabase, migrateStudioDatabase } from '@shared/defaults';
import { cleanDisplayTextForVideo, resolveStylePrompts, sanitizeForAiMediaPrompt } from '@shared/prompt-templates';
import { computeWatermarkFrame } from '@shared/watermark-math';
import {
  formatSoldLabel,
  inferThaiCategory,
  parseImportedCatalogText,
} from '@shared/product-pull';
import type {
  AutomationConfig,
  EditSpec,
  GenerationEngine,
  GenerationJob,
  LlmConfig,
  LlmProviderId,
  McpStatus,
  PlatformId,
  PostItem,
  PostPlatform,
  PostStatus,
  PresenterProfile,
  ProductItem,
  ProductSourcePlatform,
  StudioAccount,
  StudioDatabase,
  StudioSettings,
  StylePreset,
  SystemToolsStatus,
  VideoItem,
  VideoStatus,
  WatermarkPreset,
} from '@shared/types';
import {
  deleteWebBlob,
  getWebBlob,
  hydrateAllWebBlobs,
  resolveIdbUrl,
  saveWebBlob,
  triggerWebDownload,
} from './web-media-db';

const DEFAULT_AUTOMATION_CONFIG: AutomationConfig = {
  scheduleEnabled: false,
  scheduleMode: 'fixed_times',
  dailyTimes: ['09:00', '13:00', '19:00'],
  intervalMinutes: 120,
  platforms: ['shopee'],
  clipsPerRun: 1,
  productSource: 'match_platform',
  categoryFilter: 'ALL',
  avoidRecentlyPosted: true,
  imageEngine: 'meta_ai',
  videoEngine: 'meta_ai',
  imageAccountId: null,
  videoAccountId: null,
  presenterMode: 'random',
  presenterId: null,
  styleMode: 'random',
  styleId: null,
  watermarkId: null,
  aspectRatio: '9:16',
  durationSec: 20,
  sceneCount: 2,
  sceneDurationSec: 10,
  noLaugh: true,
  timeoutMinutes: 8,
  delayBetweenPostsSec: 40,
  aiLabel: true,
  disableWhatsappShare: true,
  autoSubmit: true,
  adbDeviceSerial: null,
  platformAccountIds: {},
};

const STORAGE_KEY = 'sellclip_studio_web_db_v1';

const WEB_MCP_TOOLS = [
  { name: 'studio_overview', description: 'Return SellClip Studio KPIs, counts, and active settings summary.' },
  { name: 'list_products', description: 'List products in the local catalog.' },
  { name: 'get_product', description: 'Get one product by id.' },
  { name: 'create_product', description: 'Create a new affiliate product entry.' },
  { name: 'list_market_products', description: 'Browse trending affiliate market products.' },
  { name: 'add_market_product', description: 'Import a market product into the catalog.' },
  { name: 'list_styles', description: 'List creative video style presets.' },
  { name: 'list_presenters', description: 'List AI virtual presenter profiles.' },
  { name: 'list_watermarks', description: 'List animated watermark presets.' },
  { name: 'list_accounts', description: 'List connected platform accounts.' },
  { name: 'list_llm_providers', description: 'List configured LLM providers (redacting keys).' },
  { name: 'list_generations', description: 'List AI video generation jobs.' },
  { name: 'get_generation', description: 'Get one generation job by id.' },
  { name: 'create_generation', description: 'Create and run a showcase video generation job.' },
  { name: 'cancel_generation', description: 'Cancel a queued/running generation job.' },
  { name: 'list_videos', description: 'List videos in the library.' },
  { name: 'set_video_status', description: 'Update a video status (draft|ready|edited|posted).' },
  { name: 'list_posts', description: 'List scheduled/published social posts.' },
  { name: 'write_captions', description: 'Generate affiliate caption, hashtags, and first comment.' },
  { name: 'create_post', description: 'Create a social post draft in the publishing queue.' },
  { name: 'publish_post', description: 'Mark a queued post as published or open its creator studio.' },
  { name: 'list_history', description: 'List recent studio activity log entries.' },
];

const PLATFORM_URLS: Record<PlatformId, { login: string; studio: string; showcase: string }> = {
  google_flow: { login: 'https://labs.google/fx/tools/flow', studio: 'https://labs.google/fx/tools/flow', showcase: 'https://labs.google/fx/tools/flow' },
  meta_ai: { login: 'https://www.meta.ai/', studio: 'https://www.meta.ai/', showcase: 'https://www.meta.ai/' },
  tiktok: { login: 'https://www.tiktok.com/login', studio: 'https://www.tiktok.com/tiktokstudio/upload', showcase: 'https://affiliate.tiktok.com/product/manage' },
  facebook: { login: 'https://www.facebook.com/login', studio: 'https://business.facebook.com/latest/reels_composer', showcase: 'https://business.facebook.com/commerce' },
  shopee: { login: 'https://affiliate.shopee.co.th/', studio: 'https://affiliate.shopee.co.th/', showcase: 'https://affiliate.shopee.co.th/offer/product_offer' },
  lazada: { login: 'https://adsense.lazada.co.th/', studio: 'https://adsense.lazada.co.th/', showcase: 'https://adsense.lazada.co.th/index.htm#/product-offer' },
};

function randomId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function randomToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return `sc_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

let cachedDb: StudioDatabase | null = null;
let hydrated = false;

function loadDb(): StudioDatabase {
  if (cachedDb) return cachedDb;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StudioDatabase>;
      cachedDb = migrateStudioDatabase(parsed, randomToken());
      saveDb(cachedDb);
      return cachedDb;
    }
  } catch {
    // start fresh
  }
  cachedDb = createInitialDatabase(randomToken());
  saveDb(cachedDb);
  return cachedDb;
}

function saveDb(db: StudioDatabase): void {
  cachedDb = db;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // ignore storage quota errors
  }
}

function logHistory(
  db: StudioDatabase,
  kind: 'generation' | 'edit' | 'watermark' | 'post' | 'system',
  title: string,
  detail: string,
  status: 'ok' | 'running' | 'error' = 'ok',
): void {
  db.history.unshift({
    id: randomId('hist'),
    kind,
    title,
    detail,
    status,
    createdAt: new Date().toISOString(),
  });
  if (db.history.length > 200) db.history = db.history.slice(0, 200);
}

async function callServerlessLlm(
  llm: LlmConfig,
  systemPrompt: string,
  userPrompt: string,
): Promise<string | null> {
  const provider = llm.activeProvider;
  const entry = llm.providers[provider];
  if (!entry) return null;
  if (provider !== 'custom' && !entry.apiKey.trim()) return null;

  const res = await fetch('/api/llm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider,
      apiKey: entry.apiKey,
      baseUrl: entry.baseUrl,
      model: entry.model,
      systemPrompt,
      userPrompt,
    }),
  });
  const data = (await res.json()) as { ok?: boolean; text?: string; error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `LLM API HTTP ${res.status}`);
  }
  return data.text || null;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function pickRecorderMime(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const m of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) {
      return m;
    }
  }
  return 'video/webm';
}

async function synthesizeBrowserShowcaseVideo(options: {
  aspectRatio: '9:16' | '16:9' | '1:1';
  durationSec: number;
  productImageRef?: string | null;
  overlayPngDataUrl?: string | null;
  watermark?: WatermarkPreset | null;
  watermarkPngDataUrl?: string | null;
}): Promise<{ blob: Blob; posterDataUrl: string; width: number; height: number; durationSec: number }> {
  const dims =
    options.aspectRatio === '16:9'
      ? { w: 960, h: 540 }
      : options.aspectRatio === '1:1'
        ? { w: 720, h: 720 }
        : { w: 540, h: 960 };

  const canvas = document.createElement('canvas');
  canvas.width = dims.w;
  canvas.height = dims.h;
  const ctx = canvas.getContext('2d')!;

  const productImg = options.productImageRef
    ? await loadImage(resolveIdbUrl(options.productImageRef)).catch(() => null)
    : null;
  const overlayImg = options.overlayPngDataUrl
    ? await loadImage(options.overlayPngDataUrl).catch(() => null)
    : null;
  const wmImg = options.watermarkPngDataUrl
    ? await loadImage(options.watermarkPngDataUrl).catch(() => null)
    : null;

  const dur = Math.max(3, Math.min(12, options.durationSec || 6));
  const stream = canvas.captureStream(30);

  // Add subtle synthesized intro chime via Web Audio API into MediaRecorder
  let audioCtx: AudioContext | null = null;
  try {
    audioCtx = new AudioContext();
    const dest = audioCtx.createMediaStreamDestination();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1046.5, audioCtx.currentTime + 0.35);
    gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.6);
    osc.connect(gain);
    gain.connect(dest);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.65);
    const audioTrack = dest.stream.getAudioTracks()[0];
    if (audioTrack) stream.addTrack(audioTrack);
  } catch {
    // proceed video-only if audio context restricted
  }

  const recorder = new MediaRecorder(stream, {
    mimeType: pickRecorderMime(),
    videoBitsPerSecond: 2_200_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  let posterDataUrl = '';
  const start = performance.now();

  const blob = await new Promise<Blob>((resolve, reject) => {
    recorder.onerror = () => reject(new Error('Browser MediaRecorder failed'));
    recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    recorder.start(250);

    const drawFrame = (now: number) => {
      const tSec = (now - start) / 1000;
      const progress = Math.min(1, tSec / dur);

      if (productImg) {
        // Smooth Ken Burns cover zoom
        const zoom = 1 + 0.16 * progress;
        const scale = Math.max(dims.w / productImg.width, dims.h / productImg.height) * zoom;
        const dw = productImg.width * scale;
        const dh = productImg.height * scale;
        ctx.drawImage(productImg, (dims.w - dw) / 2, (dims.h - dh) / 2, dw, dh);
      } else {
        const g = ctx.createLinearGradient(0, 0, dims.w, dims.h);
        g.addColorStop(0, '#0b1721');
        g.addColorStop(0.5, '#0f766e');
        g.addColorStop(1, '#111827');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, dims.w, dims.h);

        const orbX = dims.w * (0.25 + 0.5 * Math.sin(tSec * 1.1) * 0.5 + 0.25);
        const orbY = dims.h * (0.35 + 0.15 * Math.cos(tSec * 0.9));
        const rad = ctx.createRadialGradient(orbX, orbY, 20, orbX, orbY, dims.w * 0.65);
        rad.addColorStop(0, 'rgba(45, 212, 191, 0.42)');
        rad.addColorStop(1, 'rgba(45, 212, 191, 0)');
        ctx.fillStyle = rad;
        ctx.fillRect(0, 0, dims.w, dims.h);
      }

      if (overlayImg) {
        ctx.drawImage(overlayImg, 0, 0, dims.w, dims.h);
      }

      if (options.watermark && wmImg) {
        const wmScale = (dims.w / 720) * (options.watermark.scale || 1);
        const ow = Math.max(32, wmImg.width * wmScale);
        const oh = Math.max(20, wmImg.height * wmScale);
        const frame = computeWatermarkFrame(options.watermark, dims.w, dims.h, ow, oh, tSec);
        if (frame.visible && frame.alpha > 0.01) {
          ctx.save();
          ctx.globalAlpha = frame.alpha;
          ctx.drawImage(wmImg, frame.x, frame.y, ow, oh);
          ctx.restore();
        }
      }

      if (!posterDataUrl && tSec >= 0.35) {
        posterDataUrl = canvas.toDataURL('image/jpeg', 0.82);
      }

      if (tSec < dur) {
        requestAnimationFrame(drawFrame);
      } else {
        if (!posterDataUrl) posterDataUrl = canvas.toDataURL('image/jpeg', 0.82);
        recorder.stop();
        stream.getTracks().forEach((tr) => tr.stop());
        void audioCtx?.close();
      }
    };

    requestAnimationFrame(drawFrame);
  });

  return { blob, posterDataUrl, width: dims.w, height: dims.h, durationSec: dur };
}

async function processBrowserVideoWithOverlays(options: {
  sourceRef: string;
  watermark?: WatermarkPreset | null;
  watermarkPngDataUrl?: string | null;
  spec?: EditSpec | null;
  timedOverlays?: Array<{ pngDataUrl: string; startSec: number; endSec: number }>;
}): Promise<{ blob: Blob; posterDataUrl: string; width: number; height: number; durationSec: number }> {
  const srcBlob = await getWebBlob(options.sourceRef);
  const videoUrl = srcBlob ? URL.createObjectURL(srcBlob) : resolveIdbUrl(options.sourceRef);
  if (!videoUrl) throw new Error('Video source blob not found in browser storage.');

  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;

  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error('Failed to load source video in browser'));
  });

  const w = video.videoWidth || 540;
  const h = video.videoHeight || 960;
  const totalDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 6;
  const trimStart = Math.max(0, options.spec?.trimStartSec || 0);
  const trimEnd =
    options.spec && options.spec.trimEndSec > trimStart
      ? Math.min(totalDur, options.spec.trimEndSec)
      : totalDur;
  const speed = Math.max(0.5, Math.min(2, options.spec?.playbackSpeed || 1));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const wmImg = options.watermarkPngDataUrl
    ? await loadImage(options.watermarkPngDataUrl).catch(() => null)
    : null;
  const loadedOverlays = await Promise.all(
    (options.timedOverlays || []).map(async (o) => ({
      img: await loadImage(o.pngDataUrl).catch(() => null),
      startSec: o.startSec,
      endSec: o.endSec,
    })),
  );

  video.currentTime = trimStart;
  video.playbackRate = speed;

  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, {
    mimeType: pickRecorderMime(),
    videoBitsPerSecond: 2_400_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  let posterDataUrl = '';
  await video.play();
  const recStart = performance.now();

  const blob = await new Promise<Blob>((resolve, reject) => {
    recorder.onerror = () => reject(new Error('Browser video re-encode failed'));
    recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    recorder.start(250);

    const step = (now: number) => {
      const elapsed = (now - recStart) / 1000;
      ctx.drawImage(video, 0, 0, w, h);

      if (options.watermark && wmImg) {
        const wmScale = (w / 720) * (options.watermark.scale || 1);
        const ow = Math.max(32, wmImg.width * wmScale);
        const oh = Math.max(20, wmImg.height * wmScale);
        const frame = computeWatermarkFrame(options.watermark, w, h, ow, oh, elapsed);
        if (frame.visible && frame.alpha > 0.01) {
          ctx.save();
          ctx.globalAlpha = frame.alpha;
          ctx.drawImage(wmImg, frame.x, frame.y, ow, oh);
          ctx.restore();
        }
      }

      for (const ov of loadedOverlays) {
        if (ov.img && elapsed >= ov.startSec && elapsed <= ov.endSec) {
          ctx.drawImage(ov.img, 0, 0, w, h);
        }
      }

      if (!posterDataUrl && elapsed >= 0.25) {
        posterDataUrl = canvas.toDataURL('image/jpeg', 0.82);
      }

      if (!video.ended && video.currentTime < trimEnd && elapsed < 30) {
        requestAnimationFrame(step);
      } else {
        if (!posterDataUrl) posterDataUrl = canvas.toDataURL('image/jpeg', 0.82);
        video.pause();
        recorder.stop();
        stream.getTracks().forEach((tr) => tr.stop());
      }
    };

    requestAnimationFrame(step);
  });

  if (srcBlob) URL.revokeObjectURL(videoUrl);
  const outDur = Math.max(1, Math.round(((trimEnd - trimStart) / speed) * 10) / 10);
  return { blob, posterDataUrl, width: w, height: h, durationSec: outDur };
}

function openBrowserVideoPicker(): Promise<File[]> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      resolve(files);
    };
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'video/mp4,video/webm,video/quicktime';
    input.multiple = true;
    input.onchange = () => finish(Array.from(input.files || []));
    input.oncancel = () => finish([]);
    input.click();
  });
}

async function probeBrowserVideoFile(file: File): Promise<{
  durationSec: number;
  width: number;
  height: number;
  posterDataUrl: string | null;
}> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.src = url;
    video.muted = true;
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error('Could not read video file'));
    });
    const width = video.videoWidth || 720;
    const height = video.videoHeight || 1280;
    const durationSec = Math.round((video.duration || 8) * 10) / 10;
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(480, width);
    canvas.height = Math.round((canvas.width / width) * height);
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    return { durationSec, width, height, posterDataUrl: canvas.toDataURL('image/jpeg', 0.8) };
  } catch {
    return { durationSec: 8, width: 720, height: 1280, posterDataUrl: null };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function dispatchWebRpc(method: string, rawParams: unknown = {}): Promise<unknown> {
  if (!hydrated) {
    await hydrateAllWebBlobs();
    hydrated = true;
  }

  const db = loadDb();
  const p = (rawParams && typeof rawParams === 'object' ? rawParams : {}) as Record<string, unknown>;

  const webTools: SystemToolsStatus = {
    ffmpegAvailable: true,
    ffmpegPath: 'Browser Canvas + MediaRecorder (Web Mode)',
    ffmpegVersion: 'Web Canvas 30fps + WebAudio SFX (Vercel Hosted)',
    ffprobeAvailable: true,
    ffprobePath: 'HTML5 Video Metadata API',
    adbAvailable: false,
    adbPath: null,
    dataDir: 'Browser LocalStorage + IndexedDB (Private to this browser)',
  };

  const webMcp: McpStatus = {
    enabled: db.settings.mcpEnabled,
    running: false,
    port: db.settings.mcpPort || 47821,
    endpoint: `http://127.0.0.1:${db.settings.mcpPort || 47821}/mcp`,
    token: db.settings.mcpToken,
    requestCount: 0,
    toolCount: WEB_MCP_TOOLS.length,
  };

  switch (method) {
    case 'studio.getState':
      return { db, tools: webTools, mcp: webMcp, mcpTools: WEB_MCP_TOOLS };

    case 'system.status':
      return webTools;

    case 'system.revealDataDir':
      return false;

    case 'system.revealPath': {
      const target = String(p.path || '');
      const vid = db.videos.find((v) => v.filePath === target);
      const safeName = `${(vid?.title || 'sellclip-video').replace(/[^\w\u0E00-\u0E7F-]+/g, '_')}.webm`;
      return triggerWebDownload(target, safeName);
    }

    case 'settings.get':
      return db.settings;

    case 'settings.update': {
      const patch = p as Partial<StudioSettings>;
      db.settings = {
        ...db.settings,
        ...patch,
        llm: patch.llm
          ? {
              ...db.settings.llm,
              ...patch.llm,
              providers: {
                ...db.settings.llm.providers,
                ...(patch.llm.providers || {}),
              },
            }
          : db.settings.llm,
      };
      saveDb(db);
      return db.settings;
    }

    case 'backup.export': {
      const scope = p.scope === 'settings' ? 'settings' : 'full';
      const payload =
        scope === 'settings'
          ? { exportedAt: new Date().toISOString(), app: 'SellClip Studio (Web)', version: db.version, scope: 'settings', settings: db.settings }
          : { exportedAt: new Date().toISOString(), app: 'SellClip Studio (Web)', version: db.version, scope: 'full', database: db };
      const json = JSON.stringify(payload, null, 2);
      return { savedPath: null, json };
    }

    case 'backup.restore': {
      const parsed = JSON.parse(String(p.json || '{}')) as
        | { scope?: string; settings?: Partial<StudioSettings>; database?: StudioDatabase }
        | StudioDatabase;
      if ('scope' in parsed && parsed.scope === 'settings' && parsed.settings) {
        const incomingSettings = parsed.settings;
        db.settings = {
          ...db.settings,
          ...incomingSettings,
          llm: incomingSettings.llm
            ? {
                ...db.settings.llm,
                ...incomingSettings.llm,
                providers: {
                  ...db.settings.llm.providers,
                  ...(incomingSettings.llm.providers || {}),
                },
              }
            : db.settings.llm,
        };
        saveDb(db);
        return { ok: true };
      }
      const incoming = 'database' in parsed && parsed.database ? parsed.database : (parsed as StudioDatabase);
      if (!incoming?.products || !incoming?.settings) throw new Error('Invalid SellClip backup JSON.');
      const migrated = migrateStudioDatabase(incoming, randomToken());
      saveDb(migrated);
      return { ok: true };
    }

    // ---------- ACCOUNTS ----------
    case 'accounts.list':
      return db.accounts;

    case 'accounts.create': {
      const acct: StudioAccount = {
        id: randomId('acct'),
        platform: (p.platform as PlatformId) || 'tiktok',
        label: String(p.label || 'New Account'),
        handle: String(p.handle || ''),
        status: 'needs_login',
        lastCheckedAt: null,
        notes: String(p.notes || ''),
        accessToken: typeof p.accessToken === 'string' && p.accessToken.trim() ? p.accessToken.trim() : undefined,
        createdAt: new Date().toISOString(),
      };
      db.accounts.unshift(acct);
      logHistory(db, 'system', `Added ${acct.platform} account`, acct.label);
      saveDb(db);
      return acct;
    }

    case 'accounts.delete':
      db.accounts = db.accounts.filter((a) => a.id !== p.id);
      saveDb(db);
      return { ok: true };

    case 'accounts.openSession': {
      const acct = db.accounts.find((a) => a.id === p.id);
      if (!acct) throw new Error('Account not found');
      const mode = (p.mode as 'login' | 'studio') || 'login';
      const url = PLATFORM_URLS[acct.platform][mode];
      acct.status = 'connected';
      acct.lastCheckedAt = new Date().toISOString();
      saveDb(db);
      return { opened: false, url };
    }

    case 'accounts.logout': {
      const acct = db.accounts.find((a) => a.id === p.id);
      if (acct) acct.status = 'disconnected';
      saveDb(db);
      return { cleared: true };
    }

    // ---------- LLM ----------
    case 'llm.save':
      db.settings.llm = p.llm as LlmConfig;
      saveDb(db);
      return { ok: true };

    case 'llm.test': {
      const cfg = (p.llm as LlmConfig) || db.settings.llm;
      const provider: LlmProviderId = cfg.activeProvider;
      const start = Date.now();
      try {
        const reply = await callServerlessLlm(cfg, 'Reply briefly with "OK".', 'Ping from SellClip Studio');
        return {
          ok: Boolean(reply),
          provider,
          model: cfg.providers[provider].model,
          latencyMs: Date.now() - start,
          message: reply ? `Connected: "${reply.slice(0, 60)}"` : 'Empty response',
        };
      } catch (err) {
        return {
          ok: false,
          provider,
          model: cfg.providers[provider].model,
          latencyMs: Date.now() - start,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    }

    // ---------- MARKET ----------
    case 'market.list':
      return db.market;

    case 'market.toggleFavorite': {
      const item = db.market.find((m) => m.id === p.id);
      if (item) item.favorite = !item.favorite;
      saveDb(db);
      return item || null;
    }

    case 'market.addToProducts': {
      const mk = db.market.find((m) => m.id === p.id);
      if (!mk) throw new Error('Market item not found');
      const now = new Date().toISOString();
      const prod: ProductItem = {
        id: randomId('prod'),
        externalProductId: mk.externalProductId,
        name: mk.title,
        shortName: mk.title.slice(0, 42),
        category: mk.category,
        price: mk.price,
        commissionRate: mk.commissionRate,
        monthlySales: mk.monthlySales,
        soldLabel: mk.soldLabel,
        affiliateUrl: mk.productUrl,
        sourcePlatform: mk.source,
        description: mk.description || mk.highlights.join(' • '),
        sellingPoints: [...mk.highlights],
        images: mk.imageUrl ? [mk.imageUrl] : [],
        mainImageIndex: 0,
        favorite: false,
        aiCategorized: true,
        aiRenamed: false,
        createdAt: now,
        updatedAt: now,
      };
      db.products.unshift(prod);
      mk.addedProductId = prod.id;
      logHistory(db, 'system', 'Imported Market Product', prod.shortName);
      saveDb(db);
      return prod;
    }

    case 'products.pullFromPlatform': {
      const platform = (p.platform as ProductSourcePlatform | 'all') || 'shopee';
      const accountId = typeof p.accountId === 'string' && p.accountId ? p.accountId : null;
      const keyword = typeof p.keyword === 'string' ? p.keyword.trim().toLowerCase() : '';
      const sortMode = typeof p.sort === 'string' ? p.sort : 'sales';
      const limit = Math.max(1, Math.min(50, Number(p.limit || 20)));
      const now = new Date().toISOString();

      let matching = db.market.filter((m) => platform === 'all' || m.source === platform);
      if (keyword) {
        matching = matching.filter((m) =>
          `${m.title || ''} ${m.description || ''} ${m.category || ''} ${m.externalProductId || ''}`
            .toLowerCase()
            .includes(keyword),
        );
      }
      matching = [...matching]
        .sort((a, b) =>
          sortMode === 'commission'
            ? b.commissionRate - a.commissionRate
            : (b.monthlySales || 0) - (a.monthlySales || 0),
        )
        .slice(0, limit);

      let addedCount = 0;
      let updatedCount = 0;

      for (const mk of matching) {
        const exists = db.products.find(
          (x) => x.externalProductId === mk.externalProductId || x.name === mk.title,
        );
        if (exists) {
          exists.price = mk.price;
          exists.commissionRate = mk.commissionRate;
          exists.monthlySales = mk.monthlySales;
          exists.soldLabel = mk.soldLabel;
          if (!exists.affiliateUrl && mk.productUrl) exists.affiliateUrl = mk.productUrl;
          if ((!exists.images || exists.images.length === 0) && mk.imageUrl) exists.images = [mk.imageUrl];
          exists.updatedAt = now;
          updatedCount++;
        } else {
          const created: ProductItem = {
            id: randomId('prod'),
            externalProductId: mk.externalProductId,
            name: mk.title,
            shortName: mk.title.slice(0, 42),
            category: mk.category,
            price: mk.price,
            commissionRate: mk.commissionRate,
            monthlySales: mk.monthlySales,
            soldLabel: mk.soldLabel,
            affiliateUrl: mk.productUrl,
            sourcePlatform: mk.source,
            accountId,
            description: mk.description,
            sellingPoints: [...(mk.highlights || [])],
            images: mk.imageUrl ? [mk.imageUrl] : [],
            mainImageIndex: 0,
            favorite: false,
            aiCategorized: true,
            aiRenamed: false,
            createdAt: now,
            updatedAt: now,
          };
          db.products.unshift(created);
          mk.addedProductId = created.id;
          addedCount++;
        }
      }
      logHistory(
        db,
        'system',
        `Pulled ${platform.toUpperCase()} catalog${keyword ? ` ("${keyword}")` : ''}`,
        `Added ${addedCount}, updated ${updatedCount}`,
      );
      saveDb(db);
      return { addedCount, updatedCount, sessionOpened: false, sessionUrl: '' };
    }

    case 'products.importBulk': {
      const platform = (p.platform as ProductSourcePlatform) || 'shopee';
      const rawText = String(p.rawText || '').trim();
      const fetchMeta = p.fetchMeta !== false;
      const now = new Date().toISOString();

      let rows = parseImportedCatalogText(rawText, platform);
      const nonEmptyLines = rawText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const looksLikeTabular =
        nonEmptyLines.length > 0 &&
        (nonEmptyLines[0].includes('\t') ||
          (nonEmptyLines[0].includes(',') && !/^https?:\/\//i.test(nonEmptyLines[0])) ||
          /^(product|item|id|name|title|ชื่อสินค้า|รหัสสินค้า)/i.test(nonEmptyLines[0]));
      const looksLikeUrlsOnly =
        fetchMeta &&
        !rawText.startsWith('[') &&
        !rawText.startsWith('{') &&
        !looksLikeTabular &&
        nonEmptyLines.length > 0 &&
        nonEmptyLines.every((line) =>
          line
            .split(/\s+/)
            .filter(Boolean)
            .every((tok) => /^https?:\/\//i.test(tok) || /^[A-Za-z0-9_-]{5,}$/.test(tok)),
        ) &&
        nonEmptyLines.some((l) => /https?:\/\//i.test(l));

      if (looksLikeUrlsOnly) {
        try {
          const resp = await fetch('/api/pull-products', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ platform, rawText }),
          });
          const data = (await resp.json()) as { ok?: boolean; items?: typeof rows };
          if (resp.ok && data.ok && Array.isArray(data.items) && data.items.length > 0) {
            rows = data.items;
          }
        } catch {
          // fallback to client parser
        }
      }

      let addedCount = 0;
      for (const row of rows) {
        const exists = db.products.find(
          (x) =>
            (row.externalProductId && x.externalProductId === row.externalProductId) ||
            (row.affiliateUrl && x.affiliateUrl === row.affiliateUrl && x.name === row.name),
        );
        if (exists) continue;
        db.products.unshift({
          id: randomId('prod'),
          externalProductId: row.externalProductId,
          name: row.name,
          shortName: row.shortName,
          category: row.category,
          price: row.price,
          commissionRate: row.commissionRate,
          monthlySales: row.monthlySales,
          soldLabel: row.soldLabel || formatSoldLabel(row.monthlySales),
          affiliateUrl: row.affiliateUrl,
          sourcePlatform: row.sourcePlatform,
          description: row.description,
          sellingPoints: row.sellingPoints,
          images: row.images,
          mainImageIndex: 0,
          favorite: false,
          aiCategorized: false,
          aiRenamed: false,
          createdAt: now,
          updatedAt: now,
        });
        addedCount++;
      }
      logHistory(db, 'system', `Bulk imported ${addedCount} products`, platform.toUpperCase());
      saveDb(db);
      return { addedCount, parsedCount: rows.length };
    }

    case 'products.refreshFromMarket': {
      const now = new Date().toISOString();
      let updated = 0;
      for (const prod of db.products) {
        const mk = db.market.find(
          (m) => m.externalProductId === prod.externalProductId || m.title === prod.name,
        );
        if (mk) {
          prod.price = mk.price;
          prod.commissionRate = mk.commissionRate;
          prod.monthlySales = mk.monthlySales;
          prod.soldLabel = mk.soldLabel;
          prod.updatedAt = now;
          updated++;
        }
      }
      saveDb(db);
      return { updated };
    }

    case 'products.batchCategorize': {
      const ids = Array.isArray(p.ids) ? (p.ids as string[]) : null;
      const targets = db.products.filter((x) => (ids ? ids.includes(x.id) : !x.aiCategorized));
      let count = 0;
      for (const item of targets) {
        item.category = inferThaiCategory(`${item.name} ${item.description}`);
        item.aiCategorized = true;
        item.updatedAt = new Date().toISOString();
        count++;
      }
      saveDb(db);
      return { count };
    }

    case 'products.batchRename': {
      const ids = Array.isArray(p.ids) ? (p.ids as string[]) : null;
      const targets = db.products.filter((x) => (ids ? ids.includes(x.id) : !x.aiRenamed));
      let count = 0;
      for (const item of targets) {
        let renamed = false;
        try {
          const raw = await callServerlessLlm(
            db.settings.llm,
            'Return strictly JSON: {"shortName": "concise Thai hook <= 34 chars"}',
            `Product: ${item.name}`,
          );
          const m = raw?.match(/\{[\s\S]*\}/);
          if (m) {
            const parsed = JSON.parse(m[0]) as { shortName?: string };
            if (parsed.shortName) {
              item.shortName = parsed.shortName;
              renamed = true;
            }
          }
        } catch {
          // fallback
        }
        if (!renamed) {
          item.shortName = item.name.replace(/\[[^\]]+\]/g, '').trim().slice(0, 36);
        }
        item.aiRenamed = true;
        item.updatedAt = new Date().toISOString();
        count++;
      }
      saveDb(db);
      return { count };
    }

    case 'products.deleteMany': {
      const ids = new Set(Array.isArray(p.ids) ? (p.ids as string[]) : []);
      db.products = db.products.filter((x) => !ids.has(x.id));
      saveDb(db);
      return { deleted: ids.size };
    }

    case 'market.importUrl': {
      const url = String(p.url || '').trim();
      const source: 'shopee' | 'tiktok' | 'manual' = url.includes('shopee')
        ? 'shopee'
        : url.includes('tiktok')
          ? 'tiktok'
          : 'manual';
      let title = String(p.title || '').trim();
      let description = '';
      if (!title) {
        try {
          const r = await fetch('/api/url-meta', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url }),
          });
          const meta = (await r.json()) as { title?: string; description?: string };
          if (meta.title) title = meta.title;
          if (meta.description) description = meta.description;
        } catch {
          // fallback
        }
      }
      if (!title) title = `${source.toUpperCase()} Product`;
      const now = new Date().toISOString();
      const prod: ProductItem = {
        id: randomId('prod'),
        name: title,
        shortName: title.slice(0, 36),
        category: 'Gadgets',
        price: Number(p.price || 199),
        commissionRate: Number(p.commissionRate || 12),
        affiliateUrl: url,
        sourcePlatform: source,
        description: description || 'Imported from affiliate URL.',
        sellingPoints: ['สินค้าคัดสรรพร้อมลิงก์ป้ายยา', 'เหมาะสำหรับทำคลิปสั้นรีวิว'],
        images: [],
        mainImageIndex: 0,
        favorite: false,
        createdAt: now,
        updatedAt: now,
      };
      db.products.unshift(prod);
      saveDb(db);
      return prod;
    }

    // ---------- PRODUCTS ----------
    case 'products.list':
      return db.products;

    case 'products.create': {
      const now = new Date().toISOString();
      const prod: ProductItem = {
        id: randomId('prod'),
        externalProductId:
          typeof p.externalProductId === 'string' && p.externalProductId.trim()
            ? p.externalProductId.trim()
            : undefined,
        name: String(p.name || 'Untitled Product'),
        shortName: String(p.shortName || String(p.name || 'Untitled').slice(0, 36)),
        category: String(p.category || 'General'),
        price: Number(p.price || 0),
        commissionRate: Number(p.commissionRate || 10),
        affiliateUrl: String(p.affiliateUrl || ''),
        sourcePlatform: (p.sourcePlatform as ProductItem['sourcePlatform']) || 'manual',
        description: String(p.description || ''),
        sellingPoints: Array.isArray(p.sellingPoints) ? p.sellingPoints.map(String).filter(Boolean) : [],
        images: Array.isArray(p.images) ? p.images.map(String) : [],
        mainImageIndex: 0,
        favorite: Boolean(p.favorite),
        createdAt: now,
        updatedAt: now,
      };
      db.products.unshift(prod);
      saveDb(db);
      return prod;
    }

    case 'products.update': {
      const item = db.products.find((x) => x.id === p.id);
      if (item) {
        Object.assign(item, p, { updatedAt: new Date().toISOString() });
        saveDb(db);
      }
      return item || null;
    }

    case 'products.delete':
      db.products = db.products.filter((x) => x.id !== p.id);
      saveDb(db);
      return { ok: true };

    case 'products.aiEnhance': {
      const item = db.products.find((x) => x.id === p.id);
      if (!item) throw new Error('Product not found');
      let usedLlm = false;
      try {
        const raw = await callServerlessLlm(
          db.settings.llm,
          'Return strictly JSON: {"shortName": "concise Thai product hook <= 32 chars", "category": "Gadgets|Beauty|Home & Living|Fashion|Creator Gear", "sellingPoints": ["point 1", "point 2", "point 3"]}.',
          `Product: ${item.name}\nPrice: ${item.price} THB\nDescription: ${item.description}`,
        );
        const match = raw?.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]) as { shortName?: string; category?: string; sellingPoints?: string[] };
          if (parsed.shortName) item.shortName = parsed.shortName;
          if (parsed.category) item.category = parsed.category;
          if (parsed.sellingPoints?.length) item.sellingPoints = parsed.sellingPoints;
          usedLlm = true;
        }
      } catch {
        // fallback
      }
      if (!usedLlm) {
        item.shortName = item.name.slice(0, 34);
        if (!item.sellingPoints.length) {
          item.sellingPoints = [
            'ดีไซน์ใช้งานง่าย ตอบโจทย์ชีวิตประจำวัน',
            'วัสดุแข็งแรง คุ้มค่าเมื่อเทียบกับราคา',
            'เหมาะสำหรับทำคลิปสั้นรีวิวปิดการขายไว',
          ];
        }
      }
      item.updatedAt = new Date().toISOString();
      saveDb(db);
      return { usedLlm };
    }

    // ---------- PRESENTERS ----------
    case 'presenters.list':
      return db.presenters;

    case 'presenters.create': {
      const pr: PresenterProfile = {
        id: randomId('pr'),
        name: String(p.name || 'New Presenter'),
        role: String(p.role || 'Affiliate Creator'),
        gender: (p.gender as PresenterProfile['gender']) || 'female',
        ageRange: String(p.ageRange || '24-30'),
        tone: String(p.tone || 'Friendly, energetic'),
        wardrobe: String(p.wardrobe || 'Minimalist casual'),
        promptDescriptor: String(p.promptDescriptor || ''),
        avatarUrl: typeof p.avatarUrl === 'string' ? p.avatarUrl : null,
        accentColor: String(p.accentColor || '#0d9488'),
        favorite: Boolean(p.favorite),
        createdAt: new Date().toISOString(),
      };
      db.presenters.unshift(pr);
      saveDb(db);
      return pr;
    }

    case 'presenters.update': {
      const pr = db.presenters.find((x) => x.id === p.id);
      if (pr) {
        Object.assign(pr, p);
        saveDb(db);
      }
      return pr || null;
    }

    case 'presenters.delete':
      db.presenters = db.presenters.filter((x) => x.id !== p.id);
      saveDb(db);
      return { ok: true };

    // ---------- STYLES ----------
    case 'styles.list':
      return db.styles;

    case 'styles.create': {
      const st: StylePreset = {
        id: randomId('st'),
        emoji: typeof p.emoji === 'string' ? p.emoji : '🎬',
        name: String(p.name || 'Custom Style'),
        nameTh: String(p.nameTh || p.name || 'สไตล์ใหม่'),
        category: (p.category as StylePreset['category']) || 'ugc',
        audioMode: (p.audioMode as StylePreset['audioMode']) || 'talking',
        aspectRatio: (p.aspectRatio as StylePreset['aspectRatio']) || '9:16',
        durationSec: Number(p.durationSec || 8),
        description: String(p.description || ''),
        imagePromptTemplate: typeof p.imagePromptTemplate === 'string' ? p.imagePromptTemplate : undefined,
        promptTemplate: String(p.promptTemplate || ''),
        displayTextTemplate: typeof p.displayTextTemplate === 'string' ? p.displayTextTemplate : undefined,
        showDisplayText: p.showDisplayText !== false,
        gradient: ['#0f766e', '#14b8a6'],
        badge: 'Custom',
        favorite: false,
        builtIn: false,
      };
      db.styles.unshift(st);
      saveDb(db);
      return st;
    }

    case 'styles.update': {
      const st = db.styles.find((x) => x.id === p.id);
      if (st) {
        if (typeof p.name === 'string' && p.name.trim()) st.name = p.name.trim();
        if (typeof p.nameTh === 'string' && p.nameTh.trim()) st.nameTh = p.nameTh.trim();
        if (typeof p.description === 'string') st.description = p.description;
        if (typeof p.displayTextTemplate === 'string') st.displayTextTemplate = p.displayTextTemplate;
        if (p.showDisplayText !== undefined) st.showDisplayText = Boolean(p.showDisplayText);
        if (typeof p.imagePromptTemplate === 'string') st.imagePromptTemplate = p.imagePromptTemplate;
        if (typeof p.promptTemplate === 'string') st.promptTemplate = p.promptTemplate;
        if (p.audioMode === 'talking' || p.audioMode === 'voiceover' || p.audioMode === 'silent') {
          st.audioMode = p.audioMode;
        }
        saveDb(db);
      }
      return st || null;
    }

    case 'styles.toggleFavorite': {
      const st = db.styles.find((x) => x.id === p.id);
      if (st) st.favorite = !st.favorite;
      saveDb(db);
      return st || null;
    }

    case 'styles.delete':
      db.styles = db.styles.filter((x) => x.id !== p.id);
      saveDb(db);
      return { ok: true };

    case 'styles.suggestPrompt': {
      const product = db.products.find((x) => x.id === p.productId) || null;
      const presenter = db.presenters.find((x) => x.id === p.presenterId) || null;
      const style = db.styles.find((x) => x.id === p.styleId) || null;
      const customDisplayText = typeof p.displayText === 'string' ? p.displayText : undefined;
      const resolved = resolveStylePrompts({
        style,
        product,
        presenter,
        customDisplayText,
        language: db.settings.language,
      });
      const fallbackHook = resolved.displayText || (
        db.settings.language === 'th'
          ? `ของมันต้องมี! ${resolved.productName.slice(0, 28)}`
          : `Must-Have Find: ${resolved.productName.slice(0, 28)}`
      );
      const fallbackScript =
        db.settings.language === 'th'
          ? `[0-2วิ Hook] ${fallbackHook}\n[2-5วิ จุดเด่น] ${resolved.sellingPoint}\n[5-8วิ CTA] ราคาแค่ ${product?.price ? `${product.price} บาท` : 'หลักร้อย'} กดดูรายละเอียดเพิ่มเติมที่ตะกร้าซ้ายล่าง!`
          : `[0-2s Hook] ${fallbackHook}\n[2-5s Value] ${resolved.sellingPoint}\n[5-8s CTA] Tap below for full details!`;

      try {
        const raw = await callServerlessLlm(
          db.settings.llm,
          'Return strictly valid JSON: {"hookText": "clean short on-screen headline (NO affiliate/commission words)", "imagePrompt": "photorealistic 9:16 still prompt with upper typography safe zone", "prompt": "modern 2026 English video prompt with clean minimal display text overlay", "script": "short timed script"}',
          `Product: ${resolved.productName}\nHighlights: ${resolved.sellingPoint}\nDisplay Text: ${fallbackHook}\nStyle: ${style?.name || 'UGC'}\nPresenter: ${presenter?.promptDescriptor || 'Thai creator'}\nLang: ${db.settings.language}`,
        );
        const m = raw?.match(/\{[\s\S]*\}/);
        if (m) {
          const parsed = JSON.parse(m[0]) as { hookText?: string; imagePrompt?: string; prompt?: string; script?: string };
          if (parsed.prompt && parsed.script) {
            const cleanHook = cleanDisplayTextForVideo(parsed.hookText || fallbackHook, fallbackHook);
            return {
              hookText: cleanHook,
              displayText: cleanHook,
              imagePrompt: parsed.imagePrompt ? sanitizeForAiMediaPrompt(parsed.imagePrompt) : resolved.imagePrompt,
              prompt: sanitizeForAiMediaPrompt(parsed.prompt),
              script: parsed.script,
              usedLlm: true,
            };
          }
        }
      } catch {
        // fallback
      }
      return {
        prompt: resolved.videoPrompt,
        imagePrompt: resolved.imagePrompt,
        displayText: resolved.displayText,
        script: fallbackScript,
        hookText: fallbackHook,
        usedLlm: false,
      };
    }

    // ---------- WATERMARKS ----------
    case 'watermarks.list':
      return db.watermarks;

    case 'watermarks.save': {
      const incoming = p as Partial<WatermarkPreset>;
      if (incoming.id) {
        const existing = db.watermarks.find((w) => w.id === incoming.id);
        if (existing) {
          Object.assign(existing, incoming);
          saveDb(db);
          return existing;
        }
      }
      const created: WatermarkPreset = {
        id: randomId('wm'),
        name: incoming.name || 'New Watermark',
        accountId: incoming.accountId ?? null,
        kind: incoming.kind || 'text',
        text: incoming.text || '@SellClip',
        imagePath: incoming.imagePath ?? null,
        fontFamily: incoming.fontFamily || 'IBM Plex Sans Thai',
        fontSize: incoming.fontSize || 34,
        fontWeight: incoming.fontWeight || 700,
        color: incoming.color || '#ffffff',
        strokeColor: incoming.strokeColor || '#0f172a',
        strokeWidth: incoming.strokeWidth ?? 4,
        shadowEnabled: incoming.shadowEnabled,
        boxEnabled: incoming.boxEnabled ?? true,
        boxColor: incoming.boxColor || '#0f172a',
        boxOpacity: incoming.boxOpacity ?? 0.45,
        padding: incoming.padding,
        opacity: incoming.opacity ?? 0.9,
        positionX: incoming.positionX ?? 50,
        positionY: incoming.positionY ?? 84,
        animation: incoming.animation || 'bounce',
        direction: incoming.direction || 'rtl',
        speed: incoming.speed ?? 3,
        scale: incoming.scale ?? 1,
        showSec: incoming.showSec,
        hideSec: incoming.hideSec,
        delaySec: incoming.delaySec,
        fadeInSec: incoming.fadeInSec,
        fadeOutSec: incoming.fadeOutSec,
        randomIntervalSec: incoming.randomIntervalSec,
        randomTransition: incoming.randomTransition,
        randomSeed: incoming.randomSeed,
        loop: incoming.loop,
        createdAt: new Date().toISOString(),
      };
      db.watermarks.unshift(created);
      saveDb(db);
      return created;
    }

    case 'watermarks.delete':
      db.watermarks = db.watermarks.filter((w) => w.id !== p.id);
      saveDb(db);
      return { ok: true };

    // ---------- GENERATIONS (Real Browser Canvas + MediaRecorder!) ----------
    case 'generations.list':
      return db.generations;

    case 'generations.create': {
      const now = new Date().toISOString();
      const product = db.products.find((x) => x.id === p.productId) || null;
      const watermark = db.watermarks.find((x) => x.id === p.watermarkId) || null;
      const engine = (p.engine as GenerationEngine) || 'local_motion';
      const aspectRatio = (p.aspectRatio as GenerationJob['aspectRatio']) || '9:16';
      const durationSec = Number(p.durationSec || 6);
      const count = Math.max(1, Math.min(3, Number(p.count || 1)));

      const job: GenerationJob = {
        id: randomId('gen'),
        productId: product?.id ?? null,
        presenterId: typeof p.presenterId === 'string' ? p.presenterId : null,
        styleId: typeof p.styleId === 'string' ? p.styleId : null,
        watermarkId: watermark?.id ?? null,
        accountId: null,
        engine,
        aspectRatio,
        durationSec,
        sceneDurationSec: Number(p.sceneDurationSec || 8),
        sceneCount: Number(p.sceneCount || 1),
        noLaugh: Boolean(p.noLaugh),
        autoEdit: Boolean(p.autoEdit),
        count,
        imagePrompt: typeof p.imagePrompt === 'string' ? p.imagePrompt : undefined,
        prompt: String(p.prompt || ''),
        script: String(p.script || ''),
        hookText: String(p.hookText || product?.shortName || 'SellClip Promo'),
        status: 'running',
        progress: 20,
        stageMessage: 'Synthesizing video in browser Canvas engine...',
        outputVideoIds: [],
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
      };
      db.generations.unshift(job);
      saveDb(db);

      if (engine === 'google_flow' || engine === 'meta_ai') {
        const url = PLATFORM_URLS[engine].studio;
        window.open(url, '_blank');
        job.status = 'completed';
        job.progress = 100;
        job.stageMessage = `Opened ${engine === 'google_flow' ? 'Google Flow' : 'Meta AI'} in a new tab (prompt copied).`;
        job.updatedAt = new Date().toISOString();
        logHistory(db, 'generation', `Opened ${engine}`, job.hookText);
        saveDb(db);
        return job;
      }

      try {
        const primaryImg = product?.images?.[product.mainImageIndex] || product?.images?.[0] || null;
        for (let i = 0; i < count; i++) {
          const vidId = randomId('vid');
          const res = await synthesizeBrowserShowcaseVideo({
            aspectRatio,
            durationSec,
            productImageRef: primaryImg,
            overlayPngDataUrl: typeof p.overlayPngDataUrl === 'string' ? p.overlayPngDataUrl : null,
            watermark,
            watermarkPngDataUrl: typeof p.watermarkPngDataUrl === 'string' ? p.watermarkPngDataUrl : null,
          });
          const fileRef = await saveWebBlob(vidId, res.blob);
          const videoItem: VideoItem = {
            id: vidId,
            title: count > 1 ? `${product?.shortName || job.hookText} #${i + 1}` : product?.shortName || job.hookText,
            productId: product?.id ?? null,
            generationId: job.id,
            filePath: fileRef,
            originalFilePath: fileRef,
            posterPath: res.posterDataUrl,
            durationSec: res.durationSec,
            width: res.width,
            height: res.height,
            fileSizeBytes: res.blob.size,
            status: 'ready',
            watermarkAppliedId: watermark?.id ?? null,
            editSpec: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          db.videos.unshift(videoItem);
          job.outputVideoIds.push(vidId);
        }
        job.status = 'completed';
        job.progress = 100;
        job.stageMessage = `Synthesized ${job.outputVideoIds.length} WebM clip(s) directly in your browser.`;
        job.updatedAt = new Date().toISOString();
        logHistory(db, 'generation', `Rendered ${job.outputVideoIds.length} clip(s)`, job.hookText);
      } catch (err) {
        job.status = 'failed';
        job.errorMessage = err instanceof Error ? err.message : String(err);
        job.stageMessage = 'Browser synthesis failed';
        logHistory(db, 'generation', 'Render failed', job.errorMessage, 'error');
      }
      saveDb(db);
      return job;
    }

    case 'generations.cancel': {
      const g = db.generations.find((x) => x.id === p.id);
      if (g && (g.status === 'running' || g.status === 'queued')) {
        g.status = 'cancelled';
        g.updatedAt = new Date().toISOString();
        saveDb(db);
      }
      return { ok: true };
    }

    case 'generations.delete':
      db.generations = db.generations.filter((g) => g.id !== p.id);
      saveDb(db);
      return { ok: true };

    // ---------- VIDEOS ----------
    case 'videos.list':
      return db.videos;

    case 'videos.importFromPicker': {
      const files = await openBrowserVideoPicker();
      const added: VideoItem[] = [];
      for (const file of files) {
        const id = randomId('vid');
        const ref = await saveWebBlob(id, file);
        const meta = await probeBrowserVideoFile(file);
        const item: VideoItem = {
          id,
          title: file.name.replace(/\.[^.]+$/, ''),
          productId: null,
          generationId: null,
          filePath: ref,
          originalFilePath: ref,
          posterPath: meta.posterDataUrl,
          durationSec: meta.durationSec,
          width: meta.width,
          height: meta.height,
          fileSizeBytes: file.size,
          status: 'ready',
          watermarkAppliedId: null,
          editSpec: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        db.videos.unshift(item);
        added.push(item);
      }
      if (added.length) {
        logHistory(db, 'system', `Imported ${added.length} video(s)`, added.map((v) => v.title).join(', '));
        saveDb(db);
      }
      return added;
    }

    case 'videos.setStatus': {
      const v = db.videos.find((x) => x.id === p.id);
      if (v) {
        v.status = p.status as VideoStatus;
        v.updatedAt = new Date().toISOString();
        saveDb(db);
      }
      return v || null;
    }

    case 'videos.delete': {
      const target = db.videos.find((x) => x.id === p.id);
      if (target) {
        void deleteWebBlob(target.filePath);
        if (target.originalFilePath && target.originalFilePath !== target.filePath) {
          void deleteWebBlob(target.originalFilePath);
        }
      }
      db.videos = db.videos.filter((x) => x.id !== p.id);
      saveDb(db);
      return { ok: true };
    }

    case 'videos.applyWatermark': {
      const v = db.videos.find((x) => x.id === p.videoId);
      const wm = db.watermarks.find((w) => w.id === p.watermarkId);
      if (!v || !wm) throw new Error('Video or watermark not found');
      const res = await processBrowserVideoWithOverlays({
        sourceRef: v.originalFilePath || v.filePath,
        watermark: wm,
        watermarkPngDataUrl: String(p.watermarkPngDataUrl || ''),
      });
      const newRef = await saveWebBlob(`${v.id}_wm_${Date.now()}`, res.blob);
      v.filePath = newRef;
      v.posterPath = res.posterDataUrl;
      v.fileSizeBytes = res.blob.size;
      v.watermarkAppliedId = wm.id;
      v.status = 'edited';
      v.updatedAt = new Date().toISOString();
      logHistory(db, 'watermark', `Applied watermark "${wm.name}"`, v.title);
      saveDb(db);
      return v;
    }

    case 'videos.aiPlanEdit': {
      const v = db.videos.find((x) => x.id === p.videoId);
      if (!v) throw new Error('Video not found');
      const prod = db.products.find((x) => x.id === v.productId) || null;
      const dur = Math.max(4, v.durationSec || 8);
      const seg = Math.max(1.4, Number((dur / 3).toFixed(1)));
      const font = typeof p.preferredFont === 'string' && p.preferredFont !== 'auto' ? p.preferredFont : 'Kanit';
      const titleShort = (prod?.shortName || v.title || 'สินค้าแนะนำ').slice(0, 26);
      const pt1 = (prod?.sellingPoints?.[0] || 'ใช้งานง่าย คุ้มเกินราคา').slice(0, 26);
      const pt2 = (prod?.sellingPoints?.[1] || 'ของดีบอกต่อ ส่งไว').slice(0, 26);
      return {
        usedOpenRouter: false,
        model: 'web-template',
        hasSpeech: false,
        transcript: '',
        coverTitle: titleShort,
        coverCta: 'กดตะกร้าดูได้เลย',
        callouts: [
          { id: 'co1', startSec: 0.5, endSec: Math.min(dur, 3), text: pt1, bgColor: '#06b6d4', textColor: '#ffffff', position: 'upper' },
          { id: 'co2', startSec: Number((dur * 0.42).toFixed(1)), endSec: Number((dur * 0.72).toFixed(1)), text: pt2, bgColor: '#fef3c7', textColor: '#1e293b', position: 'top' },
          { id: 'co3', startSec: Math.max(3, Number((dur - 2.2).toFixed(1))), endSec: dur, text: 'กดตะกร้าดูได้เลย 🛒', bgColor: '#ea580c', textColor: '#ffffff', position: 'lower' },
        ],
        zoomMoments: [{ startSec: Number((dur * 0.25).toFixed(1)), endSec: Number((dur * 0.5).toFixed(1)), scale: 1.12 }],
        spec: {
          hookBanner: titleShort,
          hookDurationSec: Math.min(2.4, dur),
          subtitleFont: font,
          subtitleSize: 40,
          subtitleColor: '#ffffff',
          subtitleAccentColor: '#2dd4bf',
          subtitlePosition: 'bottom',
          subtitles: [
            { id: 'c1', startSec: 0.4, endSec: seg, text: `${titleShort} ตัวนี้ดีจริง!` },
            { id: 'c2', startSec: Number((seg + 0.1).toFixed(1)), endSec: Number(Math.min(dur - 0.6, seg * 2).toFixed(1)), text: pt1 },
            { id: 'c3', startSec: Number(Math.min(dur - 2, seg * 2 + 0.1).toFixed(1)), endSec: dur, text: 'กดตะกร้าซ้ายล่างก่อนหมดโปรนะ!' },
          ],
          sfxCues: [
            { id: 's1', timeSec: 0.1, type: 'whoosh', volume: 0.65 },
            { id: 's2', timeSec: 1.0, type: 'pop', volume: 0.7 },
            { id: 's3', timeSec: Math.max(0.8, dur - 1.5), type: 'ding', volume: 0.65 },
          ],
          trimStartSec: 0,
          trimEndSec: dur,
          playbackSpeed: 1,
          watermarkId: null,
        },
      };
    }

    case 'videos.renderEdit': {
      const v = db.videos.find((x) => x.id === p.videoId);
      if (!v) throw new Error('Video not found');
      const spec = p.spec as EditSpec;
      const timedOverlays =
        (p.timedOverlays as Array<{ pngDataUrl: string; startSec: number; endSec: number }>) || [];
      const res = await processBrowserVideoWithOverlays({
        sourceRef: v.originalFilePath || v.filePath,
        spec,
        timedOverlays,
      });
      const newRef = await saveWebBlob(`${v.id}_edit_${Date.now()}`, res.blob);
      v.filePath = newRef;
      v.posterPath = res.posterDataUrl;
      v.durationSec = res.durationSec;
      v.fileSizeBytes = res.blob.size;
      v.editSpec = spec;
      v.status = 'edited';
      v.updatedAt = new Date().toISOString();
      logHistory(db, 'edit', 'Rendered edited video', `${v.title} (${spec.subtitles.length} subtitles)`);
      saveDb(db);
      return v;
    }

    case 'videos.revertEdit': {
      const v = db.videos.find((x) => x.id === p.videoId);
      if (v && v.originalFilePath) {
        v.filePath = v.originalFilePath;
        v.editSpec = null;
        v.watermarkAppliedId = null;
        v.status = 'ready';
        v.updatedAt = new Date().toISOString();
        saveDb(db);
      }
      return v || null;
    }

    // ---------- POSTS ----------
    case 'posts.list':
      return db.posts;

    case 'posts.generateCaption': {
      const platform = (p.platform as PostPlatform) || 'tiktok';
      const product = db.products.find((x) => x.id === p.productId) || null;
      const video = db.videos.find((x) => x.id === p.videoId) || null;
      const name = product?.shortName || product?.name || video?.title || 'สินค้าแนะนำ';
      const priceText = product?.price ? `${product.price} บาท` : 'ราคาคุ้มมาก';
      const pt = product?.sellingPoints?.[0] || 'ใช้ดีจริงจนต้องบอกต่อ';

      const tags: Record<PostPlatform, string[]> = {
        tiktok: ['#ป้ายยาTikTok', '#รีวิวของดี', '#ของมันต้องมี', '#ปักตะกร้า', '#TikTokShopTH'],
        facebook: ['#รีวิวใช้จริง', '#ป้ายยาของดี', '#โปรเด็ด', '#ReelsTH', '#ช้อปคุ้ม'],
        shopee: ['#ShopeeVideo', '#ป้ายยาShopee', '#ของดีบอกต่อ', '#รีวิวช้อปปี้', '#ส่งฟรี'],
      };
      const fallbackCaption =
        platform === 'tiktok'
          ? `ป้ายยาแรงมาก! ${name} แค่ ${priceText} ✨ ${pt} กดตะกร้าเหลืองซ้ายล่างได้เลยก่อนของหมด!`
          : platform === 'shopee'
            ? `ใช้จริงแล้วชอบมาก ${name} (${priceText}) 🔥 ${pt} กดส้มด้านล่างเก็บโค้ดส่งฟรีได้เลย!`
            : `รีวิวตรงไปตรงมา ${name} ราคา ${priceText} 💡 ${pt} แปะพิกัดไว้ในคอมเมนต์แรกนะครับ`;
      const fallbackComment = product?.affiliateUrl
        ? `พิกัดสินค้า 👉 ${product.affiliateUrl}`
        : 'ดูพิกัดและโปรล่าสุดที่ลิงก์หน้าโปรไฟล์ครับ';

      try {
        const raw = await callServerlessLlm(
          db.settings.llm,
          `You are a Thai affiliate copywriter for ${platform}. Return strictly JSON: {"caption": "...", "hashtags": ["#..."], "firstComment": "..."}`,
          `Product: ${name}\nPrice: ${priceText}\nHighlight: ${pt}\nAffiliate URL: ${product?.affiliateUrl || 'N/A'}`,
        );
        const m = raw?.match(/\{[\s\S]*\}/);
        if (m) {
          const parsed = JSON.parse(m[0]) as { caption?: string; hashtags?: string[]; firstComment?: string };
          if (parsed.caption) {
            return {
              caption: parsed.caption,
              hashtags: parsed.hashtags?.length ? parsed.hashtags : tags[platform],
              firstComment: parsed.firstComment || fallbackComment,
              usedLlm: true,
            };
          }
        }
      } catch {
        // fallback
      }
      return { caption: fallbackCaption, hashtags: tags[platform], firstComment: fallbackComment, usedLlm: false };
    }

    case 'posts.create': {
      const now = new Date().toISOString();
      const post: PostItem = {
        id: randomId('post'),
        platform: (p.platform as PostPlatform) || 'tiktok',
        accountId: typeof p.accountId === 'string' ? p.accountId : null,
        videoId: typeof p.videoId === 'string' ? p.videoId : null,
        productId: typeof p.productId === 'string' ? p.productId : null,
        title: String(p.title || 'Affiliate Post'),
        caption: String(p.caption || ''),
        hashtags: Array.isArray(p.hashtags) ? p.hashtags.map(String) : [],
        affiliateLink: String(p.affiliateLink || ''),
        firstComment: String(p.firstComment || ''),
        pinBasket: p.pinBasket !== undefined ? Boolean(p.pinBasket) : undefined,
        autoSound: p.autoSound !== undefined ? Boolean(p.autoSound) : undefined,
        linkPlacement: (p.linkPlacement as PostItem['linkPlacement']) || undefined,
        scheduledAt: typeof p.scheduledAt === 'string' && p.scheduledAt ? p.scheduledAt : null,
        status: (p.status as PostStatus) || (p.scheduledAt ? 'scheduled' : 'draft'),
        resultNote: null,
        createdAt: now,
        updatedAt: now,
      };
      db.posts.unshift(post);
      logHistory(db, 'post', `Queued ${post.platform} post`, post.title);
      saveDb(db);
      return post;
    }

    case 'posts.createBatch': {
      const platform = (p.platform as PostPlatform) || 'shopee';
      const accountId = typeof p.accountId === 'string' && p.accountId ? p.accountId : null;
      const rawItems = Array.isArray(p.items) ? (p.items as Array<Record<string, unknown>>) : [];
      const created: PostItem[] = [];
      const tagMap: Record<PostPlatform, string[]> = {
        tiktok: ['#ป้ายยาTikTok', '#รีวิวของดี', '#ของมันต้องมี', '#ปักตะกร้า'],
        facebook: ['#รีวิวใช้จริง', '#ป้ายยาของดี', '#ReelsTH', '#ช้อปคุ้ม'],
        shopee: ['#ShopeeVideo', '#ป้ายยาShopee', '#ของดีบอกต่อ', '#ส่งฟรี'],
      };
      for (const raw of rawItems) {
        const videoId = typeof raw.videoId === 'string' && raw.videoId ? raw.videoId : null;
        const vid = videoId ? db.videos.find((v) => v.id === videoId) || null : null;
        if (!vid) continue;
        const resolvedProductId =
          (typeof raw.productId === 'string' && raw.productId) || vid.productId || null;
        const prod = resolvedProductId
          ? db.products.find((pr) => pr.id === resolvedProductId) || null
          : null;
        const name = prod?.shortName || prod?.name || vid.title;
        const priceText = prod?.price ? `${prod.price}฿` : 'ราคาคุ้มมาก';
        const caption =
          String(raw.caption || '').trim() ||
          `ใช้จริงชอบมาก! ${name.slice(0, 34)} แค่ ${priceText} 🔥 กดตะกร้าด้านล่างเก็บโค้ดส่งฟรีได้เลย!`;
        const hashtags =
          Array.isArray(raw.hashtags) && raw.hashtags.length
            ? raw.hashtags.map((h) => (String(h).startsWith('#') ? String(h) : `#${String(h)}`))
            : tagMap[platform];
        const link = String(raw.affiliateLink || '').trim() || prod?.affiliateUrl || '';
        const now = new Date().toISOString();
        created.push({
          id: randomId('post'),
          platform,
          accountId: (typeof raw.accountId === 'string' && raw.accountId) || accountId,
          videoId: vid.id,
          productId: resolvedProductId,
          title: String(raw.title || prod?.name || vid.title),
          caption,
          hashtags,
          affiliateLink: link,
          firstComment: link ? `พิกัดสินค้า 👉 ${link}` : '',
          aiLabel: raw.aiLabel !== undefined ? Boolean(raw.aiLabel) : true,
          status: 'draft',
          scheduledAt: null,
          resultNote: null,
          createdAt: now,
          updatedAt: now,
        });
      }
      if (created.length) {
        db.posts = [...created, ...db.posts];
        saveDb(db);
      }
      return { ok: true, count: created.length, posts: created };
    }

    case 'posts.update': {
      const target = db.posts.find((x) => x.id === p.id);
      if (!target) return null;
      if (p.productId !== undefined) {
        target.productId = p.productId ? String(p.productId) : null;
        const prod = target.productId ? db.products.find((pr) => pr.id === target.productId) : null;
        if (prod) {
          target.title = prod.shortName || prod.name;
        }
      }
      if (p.caption !== undefined) target.caption = String(p.caption);
      if (p.hashtags !== undefined && Array.isArray(p.hashtags)) {
        target.hashtags = p.hashtags.map((h) => (String(h).startsWith('#') ? String(h) : `#${String(h)}`));
      }
      if (p.affiliateLink !== undefined) target.affiliateLink = String(p.affiliateLink).trim();
      if (p.aiLabel !== undefined) target.aiLabel = Boolean(p.aiLabel);
      target.updatedAt = new Date().toISOString();
      saveDb(db);
      return target;
    }

    case 'posts.queueStatus':
    case 'posts.stopQueue':
      return {
        running: false,
        cancelRequested: false,
        platform: null,
        adbDeviceSerial: null,
        total: 0,
        completed: 0,
        failed: 0,
        currentPostId: null,
        currentPostTitle: null,
        pendingPostIds: [],
        delayBetweenSec: 30,
        cooldownRemainingSec: 0,
        statusMessage: '',
      };

    case 'posts.startQueue': {
      const platform = (p.platform as PostPlatform) || 'shopee';
      const ids = Array.isArray(p.postIds) ? p.postIds.map(String) : [];
      const targets = db.posts.filter(
        (x) => x.platform === platform && (ids.length ? ids.includes(x.id) : x.status !== 'published'),
      );
      for (const item of targets) {
        item.status = 'published';
        item.resultNote = 'Queued in Web Demo (ใช้แอป Desktop Electron เพื่อโพสต์ผ่าน ADB อัตโนมัติ)';
        item.updatedAt = new Date().toISOString();
      }
      saveDb(db);
      return {
        running: false,
        cancelRequested: false,
        platform,
        adbDeviceSerial: null,
        total: targets.length,
        completed: targets.length,
        failed: 0,
        currentPostId: null,
        currentPostTitle: null,
        pendingPostIds: [],
        delayBetweenSec: Number(p.delayBetweenSec ?? 30),
        cooldownRemainingSec: 0,
        statusMessage: `ดำเนินการครบ ${targets.length} คลิป (Web Demo)`,
      };
    }

    case 'posts.publish': {
      const post = db.posts.find((x) => x.id === p.id);
      if (!post) throw new Error('Post not found');
      const studioUrl = PLATFORM_URLS[post.platform].studio;
      window.open(studioUrl, '_blank');
      post.status = 'published';
      post.resultNote = `Opened ${post.platform} studio in new tab (${studioUrl}).`;
      post.updatedAt = new Date().toISOString();
      const vid = db.videos.find((v) => v.id === post.videoId);
      if (vid) vid.status = 'posted';
      logHistory(db, 'post', `Published to ${post.platform}`, post.title);
      saveDb(db);
      return post;
    }

    case 'posts.delete':
      db.posts = db.posts.filter((x) => x.id !== p.id);
      saveDb(db);
      return { ok: true };

    case 'posts.deleteMany': {
      const ids = Array.isArray(p.ids) ? new Set(p.ids.map(String)) : new Set<string>();
      db.posts = db.posts.filter((x) => !ids.has(x.id));
      saveDb(db);
      return { ok: true, deleted: ids.size };
    }

    case 'links.refreshStatus':
      return {
        enabled: db.settings.autoRefreshLinksEnabled !== false,
        intervalMin: Number(db.settings.autoRefreshLinksIntervalMin || 20),
        running: false,
        lastRunAt: null,
        nextRunAt: null,
        updatedProducts: 0,
        syncedPosts: 0,
        checkedLinks: db.products.filter((x) => Boolean(x.affiliateUrl)).length,
        expiredLinks: 0,
        message: 'ซิงก์ลิงก์ปักตะกร้าพร้อมใช้งาน (อัปเดตลิงก์อัตโนมัติแบบเบื้องหลังทำงานเต็มรูปแบบในแอป Desktop)',
      };

    case 'links.updateConfig': {
      const enabled = p.enabled !== undefined ? Boolean(p.enabled) : db.settings.autoRefreshLinksEnabled !== false;
      const intervalMin = Math.max(5, Math.min(240, Number(p.intervalMin ?? db.settings.autoRefreshLinksIntervalMin ?? 20)));
      db.settings.autoRefreshLinksEnabled = enabled;
      db.settings.autoRefreshLinksIntervalMin = intervalMin;
      saveDb(db);
      return {
        enabled,
        intervalMin,
        running: false,
        lastRunAt: null,
        nextRunAt: null,
        updatedProducts: 0,
        syncedPosts: 0,
        checkedLinks: db.products.filter((x) => Boolean(x.affiliateUrl)).length,
        expiredLinks: 0,
        message: enabled ? `เปิดอัปเดตลิงก์อัตโนมัติทุก ${intervalMin} นาทีแล้ว` : 'ปิดการอัปเดตลิงก์อัตโนมัติแล้ว',
      };
    }

    case 'links.refreshNow': {
      const now = new Date().toISOString();
      let syncedPosts = 0;
      for (const post of db.posts) {
        if (post.status === 'published') continue;
        const vid = db.videos.find((v) => v.id === post.videoId);
        const pid = post.productId || vid?.productId;
        const prod = pid ? db.products.find((pr) => pr.id === pid) : null;
        if (prod?.affiliateUrl && post.affiliateLink !== prod.affiliateUrl) {
          post.affiliateLink = prod.affiliateUrl;
          post.updatedAt = now;
          syncedPosts++;
        }
      }
      saveDb(db);
      return {
        enabled: db.settings.autoRefreshLinksEnabled !== false,
        intervalMin: Number(db.settings.autoRefreshLinksIntervalMin || 20),
        running: false,
        lastRunAt: now,
        nextRunAt: null,
        updatedProducts: 0,
        syncedPosts,
        checkedLinks: db.products.filter((x) => Boolean(x.affiliateUrl)).length,
        expiredLinks: 0,
        message: `ซิงก์ลิงก์ปักตะกร้าล่าสุดเข้าคิวโพสต์แล้ว (${syncedPosts} รายการ)`,
      };
    }

    case 'automation.getState': {
      const cfg: AutomationConfig = {
        ...DEFAULT_AUTOMATION_CONFIG,
        ...(db.settings.automation || {}),
      };
      return {
        config: cfg,
        state: {
          running: false,
          stopRequested: false,
          trigger: null,
          phase: 'idle',
          currentClipIndex: 0,
          totalClips: 0,
          currentProductName: null,
          currentPlatform: null,
          statusMessage: 'โหมด Automation ครบวงจรทำงานเต็มรูปแบบในแอป Desktop (Electron)',
          logs: [],
          lastRunAt: null,
          nextRunAt: null,
          lastTriggeredSlotKey: null,
          recentRuns: [],
        },
      };
    }

    case 'automation.saveConfig': {
      const incoming = (p.config || p) as Partial<AutomationConfig>;
      const merged: AutomationConfig = {
        ...DEFAULT_AUTOMATION_CONFIG,
        ...(db.settings.automation || {}),
        ...incoming,
      };
      const sc = Math.max(1, Math.min(4, Number(merged.sceneCount ?? 2)));
      const sd = Math.max(5, Math.min(15, Number(merged.sceneDurationSec ?? 10)));
      merged.sceneCount = sc;
      merged.sceneDurationSec = sd;
      merged.durationSec = sc * sd;
      db.settings.automation = merged;
      saveDb(db);
      return dispatchWebRpc('automation.getState');
    }

    case 'automation.runNow':
    case 'automation.stop':
      return dispatchWebRpc('automation.getState');

    case 'phone.devices':
      return {
        available: false,
        devices: [],
        message: 'USB Android ADB detection requires the Electron desktop app (`npm start`).',
      };

    case 'phone.bindAccount': {
      const acctId = typeof p.accountId === 'string' ? p.accountId : null;
      const serial = typeof p.serial === 'string' ? p.serial : null;
      if (serial) {
        for (const a of db.accounts) {
          if (a.adbDeviceSerial === serial) a.adbDeviceSerial = null;
        }
      }
      if (acctId) {
        const t = db.accounts.find((a) => a.id === acctId);
        if (t) t.adbDeviceSerial = serial;
      }
      saveDb(db);
      return { ok: true };
    }

    case 'phone.test':
      return {
        ok: false,
        serial: String(p.serial || ''),
        androidVersion: '',
        resolution: '',
        shopeeInstalled: false,
        tiktokInstalled: false,
        adbKeyboardInstalled: false,
        message: 'การทดสอบมือถือ USB (ADB) ต้องรันผ่านแอป Desktop (Electron)',
      };

    case 'phone.screenshot':
      return {
        ok: false,
        error: 'การดูหน้าจอมือถือ USB (ADB) ต้องรันผ่านแอป Desktop (Electron)',
      };

    case 'phone.toolsStatus':
      return {
        toolsDir: '',
        adbPath: null,
        scrcpyPath: null,
        adbKeyboardApkPath: null,
        ready: false,
      };

    case 'phone.installTools':
      throw new Error('การดาวน์โหลด scrcpy + ADB + ADBKeyboard ใช้ได้ในแอป Desktop (Electron) ครับ');

    case 'phone.installKeyboard':
    case 'phone.mirror':
      return {
        ok: false,
        message: 'ฟีเจอร์เชื่อมมือถือ USB (scrcpy / ADBKeyboard) ต้องรันผ่านแอป Desktop (Electron)',
      };

    // ---------- MCP ----------
    case 'mcp.status':
      return webMcp;

    case 'mcp.setEnabled':
      db.settings.mcpEnabled = Boolean(p.enabled);
      saveDb(db);
      return {
        ...webMcp,
        enabled: db.settings.mcpEnabled,
      };

    case 'mcp.rotateToken':
      db.settings.mcpToken = randomToken();
      saveDb(db);
      return { ...webMcp, token: db.settings.mcpToken };

    case 'history.clear':
      db.history = [];
      saveDb(db);
      return { ok: true };

    default:
      throw new Error(`Unsupported Web RPC method: ${method}`);
  }
}
