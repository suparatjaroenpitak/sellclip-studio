import fs from 'node:fs';
import path from 'node:path';
import {
  BESTSELLER_1K_CATEGORY,
  formatSoldLabel,
  getEffectiveSalesCount,
  inferThaiCategory,
  isBestseller1k,
  parseImportedCatalogText,
  resolveImportedCategory,
} from '@shared/product-pull';
import {
  classifyProductDomain,
  inferRealSellingPointsFromProduct,
  resolveStylePrompts,
  trimAtWordBoundary,
} from '@shared/prompt-templates';
import type {
  AutomationConfig,
  AutomationRunSummary,
  AutomationState,
  EditSpec,
  GenerationEngine,
  GenerationJob,
  ImageGenerationEngine,
  LinkRefreshState,
  LlmConfig,
  LlmProviderId,
  PlatformId,
  PostItem,
  PostPlatform,
  PostQueueState,
  PostStatus,
  PresenterProfile,
  ProductItem,
  ProductSourcePlatform,
  ShopeePublishMode,
  StudioAccount,
  StudioEvent,
  StudioSettings,
  StylePreset,
  VideoItem,
  VideoStatus,
  WatermarkPreset,
} from '@shared/types';
import {
  generateCreativePromptAndScript,
  generatePlatformCaption,
  getSuggestedModels,
  normalizeHashtags,
  sanitizeForAiMediaPrompt,
  suggestProductImprovements,
  testLlmConnection,
} from './llm';
import {
  burnWatermarkOnVideo,
  concatVideoClips,
  extractPosterFrame,
  inspectSystemTools,
  probeVideo,
  renderEditedVideo,
  synthesizeLocalShowcaseVideo,
} from './media';
import { listAdbDevices, type SessionLauncher, type ShopeeAutoPullOptions } from './sessions';
import { abortAiBrowserJob, runAiBrowserGeneration } from './ai-browser-gen';
import {
  captureAdbScreenshot,
  inspectAdbDevice,
  publishShopeeVideoViaAdb,
  publishVideoViaBrowserSession,
} from './adb-poster';
import {
  getPhoneToolsStatus,
  installAdbKeyboardOnDevice,
  installPhoneTools,
  launchScrcpyMirror,
} from './adb-tools';
import { planAiVideoEdit } from './ai-editor';
import {
  addBlockedProductKeys,
  backfillMissingShopeeImages,
  createAutomationStockVerifier,
  healSingleShopeeAffiliateLink,
  isProductBlocked,
  refreshAffiliateLinks,
} from './link-refresher';
import { STUDIO_MCP_TOOLS, StudioMcpServer } from './mcp-server';
import { newId, StudioStore } from './store';

export interface HostHooks {
  pickFiles?: (kind: 'images' | 'videos' | 'backup', multiple: boolean) => Promise<string[]>;
  saveBackupFile?: (content: string) => Promise<string | null>;
  revealPath?: (targetPath: string) => Promise<boolean>;
  emitEvent?: (event: StudioEvent) => void;
}

export class StudioRpcRouter {
  public mcp: StudioMcpServer;
  private cancelledJobs = new Set<string>();
  private browserGenChain: Promise<void> = Promise.resolve();
  private activeAdbSerials = new Set<string>();
  private postQueue: PostQueueState = {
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

  private emitQueue(): void {
    this.emit({
      type: 'queue-changed',
      payload: { ...this.postQueue, pendingPostIds: [...this.postQueue.pendingPostIds] },
    });
  }

  private linkRefreshState: LinkRefreshState = {
    enabled: true,
    intervalMin: 20,
    running: false,
    lastRunAt: null,
    nextRunAt: null,
    updatedProducts: 0,
    syncedPosts: 0,
    checkedLinks: 0,
    expiredLinks: 0,
    removedOutOfStock: 0,
    removedProductNames: [],
    message: 'พร้อมตรวจสต็อก & ลบสินค้าหมดสต็อกอัตโนมัติขณะเปิดโปรแกรม',
  };
  private linkRefreshBootTimer: ReturnType<typeof setTimeout> | null = null;
  private linkRefreshIntervalTimer: ReturnType<typeof setInterval> | null = null;
  private automationTicker: ReturnType<typeof setInterval> | null = null;
  private activeAutomationJobId: string | null = null;
  private automationState: AutomationState = {
    running: false,
    stopRequested: false,
    trigger: null,
    phase: 'idle',
    currentClipIndex: 0,
    totalClips: 0,
    currentProductName: null,
    currentPlatform: null,
    statusMessage: 'พร้อมเริ่มโหมด Automation อัตโนมัติครบวงจร',
    logs: [],
    lastRunAt: null,
    nextRunAt: null,
    lastTriggeredSlotKey: null,
    recentRuns: [],
  };

  private getAutomationConfig(): AutomationConfig {
    const saved = this.store.getState().settings.automation;
    const defaults: AutomationConfig = {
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
      shopeePublishMode: 'adb',
      platformAccountIds: {},
    };
    const mergedSceneCount = Math.max(1, Math.min(4, Number(saved?.sceneCount ?? defaults.sceneCount ?? 2)));
    const mergedSceneDur = Math.max(5, Math.min(15, Number(saved?.sceneDurationSec ?? defaults.sceneDurationSec ?? 10)));
    const merged: AutomationConfig = {
      ...defaults,
      ...(saved || {}),
      sceneCount: mergedSceneCount,
      sceneDurationSec: mergedSceneDur,
      durationSec: mergedSceneCount * mergedSceneDur,
      dailyTimes:
        Array.isArray(saved?.dailyTimes) && saved.dailyTimes.length > 0
          ? saved.dailyTimes.filter((t) => /^\d{2}:\d{2}$/.test(t)).sort()
          : defaults.dailyTimes,
      platforms:
        Array.isArray(saved?.platforms) && saved.platforms.length > 0
          ? saved.platforms
          : defaults.platforms,
      platformAccountIds: { ...(saved?.platformAccountIds || {}) },
    };
    return merged;
  }

  private computeNextAutomationRun(cfg: AutomationConfig): string | null {
    if (!cfg.scheduleEnabled) return null;
    const now = new Date();
    if (cfg.scheduleMode === 'interval') {
      const intervalMs = Math.max(15, Math.min(1440, cfg.intervalMinutes || 120)) * 60_000;
      const baseMs = this.automationState.lastRunAt
        ? new Date(this.automationState.lastRunAt).getTime()
        : now.getTime();
      const target = baseMs + intervalMs;
      return new Date(target > now.getTime() ? target : now.getTime() + intervalMs).toISOString();
    }

    const slots = [...cfg.dailyTimes].filter((t) => /^\d{2}:\d{2}$/.test(t)).sort();
    if (slots.length === 0) return null;
    const pad = (n: number) => String(n).padStart(2, '0');
    const todayPrefix = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    for (const slot of slots) {
      const [hh, mm] = slot.split(':').map(Number);
      const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0, 0);
      const slotKey = `${todayPrefix} ${slot}`;
      if (candidate.getTime() > now.getTime() && slotKey !== this.automationState.lastTriggeredSlotKey) {
        return candidate.toISOString();
      }
    }
    // Next day's first slot
    const [hh, mm] = slots[0].split(':').map(Number);
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, hh, mm, 0, 0);
    return tomorrow.toISOString();
  }

  private emitAutomation(): void {
    const config = this.getAutomationConfig();
    this.emit({
      type: 'automation-changed',
      payload: {
        config,
        state: {
          ...this.automationState,
          logs: [...this.automationState.logs],
          recentRuns: [...this.automationState.recentRuns],
        },
      },
    });
  }

  private pushAutomationLog(msg: string): void {
    const t = new Date().toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    this.automationState.statusMessage = msg;
    this.automationState.logs = [`[${t}] ${msg}`, ...this.automationState.logs].slice(0, 60);
    this.emitAutomation();
  }

  private startAutomationScheduler(): void {
    if (this.automationTicker) {
      clearInterval(this.automationTicker);
      this.automationTicker = null;
    }
    const cfg = this.getAutomationConfig();
    this.automationState.nextRunAt = this.computeNextAutomationRun(cfg);

    // Check every 20 seconds for scheduled daily times or interval triggers while SellClip Studio is open
    this.automationTicker = setInterval(() => {
      const curCfg = this.getAutomationConfig();
      if (!curCfg.scheduleEnabled) {
        if (this.automationState.nextRunAt !== null) {
          this.automationState.nextRunAt = null;
          this.emitAutomation();
        }
        return;
      }
      if (this.automationState.running || this.postQueue.running) return;

      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const hhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
      const slotKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${hhmm}`;

      if (curCfg.scheduleMode === 'fixed_times') {
        if (curCfg.dailyTimes.includes(hhmm) && this.automationState.lastTriggeredSlotKey !== slotKey) {
          this.automationState.lastTriggeredSlotKey = slotKey;
          void this.runAutomationCycle('scheduled');
        } else if (!this.automationState.nextRunAt || new Date(this.automationState.nextRunAt).getTime() < now.getTime()) {
          this.automationState.nextRunAt = this.computeNextAutomationRun(curCfg);
          this.emitAutomation();
        }
      } else {
        if (!this.automationState.nextRunAt) {
          this.automationState.nextRunAt = this.computeNextAutomationRun(curCfg);
          this.emitAutomation();
        } else if (now.getTime() >= new Date(this.automationState.nextRunAt).getTime()) {
          void this.runAutomationCycle('scheduled');
        }
      }
    }, 20_000);
    this.automationTicker.unref?.();
  }

  private emitLinkRefresh(): void {
    this.emit({
      type: 'links-refreshed',
      payload: { ...this.linkRefreshState },
    });
  }

  private scheduleLinkAutoRefresh(): void {
    if (this.linkRefreshBootTimer) {
      clearTimeout(this.linkRefreshBootTimer);
      this.linkRefreshBootTimer = null;
    }
    if (this.linkRefreshIntervalTimer) {
      clearInterval(this.linkRefreshIntervalTimer);
      this.linkRefreshIntervalTimer = null;
    }

    const s = this.store.getState().settings;
    const enabled = s.autoRefreshLinksEnabled !== false;
    const intervalMin = Math.max(5, Math.min(240, Number(s.autoRefreshLinksIntervalMin || 20)));
    this.linkRefreshState.enabled = enabled;
    this.linkRefreshState.intervalMin = intervalMin;

    if (!enabled) {
      this.linkRefreshState.nextRunAt = null;
      this.linkRefreshState.message = 'ปิดการอัปเดตลิงก์ปักตะกร้าอัตโนมัติอยู่';
      this.emitLinkRefresh();
      return;
    }

    const intervalMs = intervalMin * 60_000;
    // Gentle initial run 35s after app launch, then strictly every `intervalMin` minutes while open
    if (!this.linkRefreshState.lastRunAt) {
      this.linkRefreshState.nextRunAt = new Date(Date.now() + 35_000).toISOString();
      this.linkRefreshBootTimer = setTimeout(() => {
        this.linkRefreshBootTimer = null;
        void this.runLinkRefreshNow(true);
      }, 35_000);
      this.linkRefreshBootTimer.unref?.();
    } else {
      this.linkRefreshState.nextRunAt = new Date(Date.now() + intervalMs).toISOString();
    }

    this.linkRefreshIntervalTimer = setInterval(() => {
      void this.runLinkRefreshNow(true);
    }, intervalMs);
    this.linkRefreshIntervalTimer.unref?.();
    this.emitLinkRefresh();
  }

  private async runLinkRefreshNow(isScheduled: boolean): Promise<LinkRefreshState> {
    if (this.linkRefreshState.running) {
      return { ...this.linkRefreshState };
    }
    // Polite yield when scheduled run overlaps with active Automation or ADB post (retry in 2m)
    if (isScheduled && (this.activeAdbSerials.size > 0 || this.automationState.running)) {
      this.linkRefreshState.nextRunAt = new Date(Date.now() + 120_000).toISOString();
      this.emitLinkRefresh();
      return { ...this.linkRefreshState };
    }

    this.linkRefreshState.running = true;
    this.linkRefreshState.message = '🔄 กำลังตรวจสต็อกสินค้า (ลบของหมดอัตโนมัติ) และอัปเดตลิงก์ปักตะกร้า...';
    this.emitLinkRefresh();

    try {
      const res = await refreshAffiliateLinks(this.store);
      this.linkRefreshState.lastRunAt = new Date().toISOString();
      this.linkRefreshState.updatedProducts = res.updatedProducts;
      this.linkRefreshState.syncedPosts = res.syncedPosts;
      this.linkRefreshState.checkedLinks = res.checkedLinks;
      this.linkRefreshState.expiredLinks = res.expiredLinks;
      this.linkRefreshState.removedOutOfStock = res.removedOutOfStock;
      this.linkRefreshState.removedProductNames = res.removedProductNames;
      this.linkRefreshState.message = res.message;
      if (res.removedOutOfStock > 0) {
        this.emit({
          type: 'toast',
          payload: {
            message: `🗑️ ลบสินค้าหมดสต็อกออกจากคลังอัตโนมัติ ${res.removedOutOfStock} ชิ้น: ${res.removedProductNames.slice(0, 2).join(', ')}`,
            tone: 'info',
          },
        });
      }
    } catch (err) {
      this.linkRefreshState.message = `ตรวจสต็อก/อัปเดตลิงก์ไม่สำเร็จ: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      this.linkRefreshState.running = false;
      this.linkRefreshState.nextRunAt = this.linkRefreshState.enabled
        ? new Date(Date.now() + this.linkRefreshState.intervalMin * 60_000).toISOString()
        : null;
      this.emitLinkRefresh();
    }
    return { ...this.linkRefreshState };
  }

  /**
   * Immediately removes a verified out-of-stock / unavailable product from the Product Library,
   * records it in History, and notifies the UI via toast so the warehouse stays 100% live & clean.
   */
  private removeOutOfStockProduct(productId: string | null | undefined, reason: string): string | null {
    if (!productId) return null;
    const prod = this.store.getState().products.find((x) => x.id === productId);
    if (!prod) return null;
    const label = prod.shortName || prod.name.slice(0, 42);
    this.store.update((d) => {
      addBlockedProductKeys(d, prod.sourcePlatform, prod.externalProductId, prod.affiliateUrl);
      d.products = d.products.filter((x) => x.id !== productId);
    });
    this.store.logHistory(
      'system',
      `ลบสินค้าหมดสต็อกออกจากคลังอัตโนมัติ: ${label}`,
      reason,
      'ok',
    );
    this.emit({
      type: 'toast',
      payload: {
        message: `🗑️ ลบสินค้าหมดสต็อกออกจากคลังแล้ว: ${label}`,
        tone: 'info',
      },
    });
    return label;
  }

  constructor(
    public store: StudioStore,
    private sessions: SessionLauncher,
    private hooks: HostHooks = {},
  ) {
    this.mcp = new StudioMcpServer(
      store,
      (name, args) => this.handleMcpTool(name, args),
      (status) => this.emit({ type: 'mcp-changed', payload: status }),
    );
    store.subscribe(() => {
      this.emit({ type: 'db-changed', payload: { at: Date.now() } });
    });
    // Recover any stale in-flight posts/generations left over from an earlier abrupt app exit
    // AND auto-heal any broken Shopee portal URLs (affiliate.shopee.co.th/offer/product_offer/<id>?trace=...) into canonical shopee.co.th/product/0/<id>
    store.update((d) => {
      for (const po of d.posts) {
        if (po.status === 'publishing') {
          po.status = 'failed';
          po.resultNote = 'หยุดค้างจากการปิดโปรแกรมรอบก่อน — สามารถกดโพสต์ใหม่ได้';
        }
        if (po.status !== 'published' && po.affiliateLink) {
          const m = po.affiliateLink.match(/affiliate\.shopee\.co\.th\/(?:universal-link\/)?offer\/product_offer\/(\d{7,19})/i);
          if (m) {
            po.affiliateLink = `https://shopee.co.th/product/0/${m[1]}`;
          }
        }
      }
      for (const g of d.generations) {
        if (g.status === 'running' || g.status === 'queued') {
          g.status = 'failed';
          g.errorMessage = 'หยุดค้างจากการปิดโปรแกรมรอบก่อน';
        }
      }
      for (const pr of d.products) {
        if (pr.sourcePlatform === 'shopee' && pr.affiliateUrl) {
          const m = pr.affiliateUrl.match(/affiliate\.shopee\.co\.th\/(?:universal-link\/)?offer\/product_offer\/(\d{7,19})/i);
          if (m) {
            pr.affiliateUrl = `https://shopee.co.th/product/0/${m[1]}`;
            pr.externalProductId = m[1];
            pr.linkStatus = 'unknown';
          }
        }
      }
      // Deduplicate any legacy duplicate products sharing the exact same (sourcePlatform, externalProductId)
      const seenByKey = new Map<string, ProductItem>();
      const dedupedProducts: ProductItem[] = [];
      for (const pr of d.products) {
        const ext = (pr.externalProductId || '').trim();
        if (!ext) {
          dedupedProducts.push(pr);
          continue;
        }
        const key = `${pr.sourcePlatform}:${ext}`;
        const existing = seenByKey.get(key);
        if (!existing) {
          seenByKey.set(key, pr);
          dedupedProducts.push(pr);
        } else {
          // Preserve best image & short link onto the kept record
          if ((!existing.images || !existing.images[0]) && pr.images?.[0]) {
            existing.images = [...pr.images];
            existing.mainImageIndex = pr.mainImageIndex || 0;
          }
          if (!/s\.shopee\.co\.th/i.test(existing.affiliateUrl || '') && /s\.shopee\.co\.th/i.test(pr.affiliateUrl || '')) {
            existing.affiliateUrl = pr.affiliateUrl;
          }
          if (!existing.price && pr.price > 0) existing.price = pr.price;
        }
      }
      if (dedupedProducts.length < d.products.length) {
        d.products = dedupedProducts;
      }
      // Seed persistent blacklist from any historical [UNAVAILABLE_ON_SHOPEE] post failures & purge matching products
      const purgedBlocked: string[] = [];
      for (const po of d.posts) {
        if (!/\[UNAVAILABLE_ON_SHOPEE\]/.test(po.resultNote || '')) continue;
        const noteUrlMatch = (po.resultNote || '').match(
          /https?:\/\/(?:www\.)?shopee\.co\.th\/(?:product|opaanlp)\/\d+\/(\d{7,19})/i,
        );
        if (noteUrlMatch) {
          addBlockedProductKeys(d, 'shopee', noteUrlMatch[1], noteUrlMatch[0]);
        }
        if (po.affiliateLink) {
          addBlockedProductKeys(d, po.platform === 'tiktok' ? 'tiktok' : 'shopee', undefined, po.affiliateLink);
        }
        if (po.productId) {
          const matchedProd = d.products.find((pr) => pr.id === po.productId);
          if (matchedProd) {
            addBlockedProductKeys(d, matchedProd.sourcePlatform, matchedProd.externalProductId, matchedProd.affiliateUrl);
          }
        }
      }
      if (Array.isArray(d.blockedProductIds) && d.blockedProductIds.length > 0) {
        d.products = d.products.filter((pr) => {
          if (isProductBlocked(d.blockedProductIds, pr.sourcePlatform, pr.externalProductId, pr.affiliateUrl)) {
            purgedBlocked.push(pr.shortName || pr.name.slice(0, 36));
            return false;
          }
          return true;
        });
      }
      if (purgedBlocked.length > 0) {
        d.history.unshift({
          id: newId('hist'),
          kind: 'system',
          title: `ล้างสินค้าที่เคยนำเข้า Shopee ไม่สำเร็จออกจากคลัง (${purgedBlocked.length} รายการ)`,
          detail: purgedBlocked.slice(0, 8).join(' • '),
          status: 'ok',
          createdAt: new Date().toISOString(),
        });
      }
      if (d.settings?.automation) {
        const sc = Math.max(1, Math.min(4, Number(d.settings.automation.sceneCount ?? 2)));
        const sd = Math.max(5, Math.min(15, Number(d.settings.automation.sceneDurationSec ?? 10)));
        d.settings.automation.durationSec = sc * sd;
      }
    });
    const persistedRuns = this.store.getState().automationRuns;
    if (Array.isArray(persistedRuns) && persistedRuns.length > 0) {
      this.automationState.recentRuns = persistedRuns.slice(0, 20);
      this.automationState.lastRunAt = persistedRuns[0]?.finishedAt || null;
    }
    this.scheduleLinkAutoRefresh();
    this.startAutomationScheduler();
  }

  private emit(event: StudioEvent): void {
    this.hooks.emitEvent?.(event);
  }

  public async init(): Promise<void> {
    try {
      await this.mcp.syncWithSettings();
    } catch (err) {
      console.error('[SellClip] Failed to auto-start MCP server:', err);
    }
  }

  public async shutdown(): Promise<void> {
    if (this.linkRefreshBootTimer) {
      clearTimeout(this.linkRefreshBootTimer);
      this.linkRefreshBootTimer = null;
    }
    if (this.linkRefreshIntervalTimer) {
      clearInterval(this.linkRefreshIntervalTimer);
      this.linkRefreshIntervalTimer = null;
    }
    if (this.automationTicker) {
      clearInterval(this.automationTicker);
      this.automationTicker = null;
    }
    await this.mcp.stop();
  }

  public async dispatch(method: string, rawParams: unknown = {}): Promise<unknown> {
    const p = (rawParams && typeof rawParams === 'object' ? rawParams : {}) as Record<string, unknown>;
    const state = this.store.getState();

    switch (method) {
      // ---------- STATE & OVERVIEW ----------
      case 'studio.getState':
        return {
          db: state,
          tools: await inspectSystemTools(this.store),
          mcp: this.mcp.getStatus(),
          mcpTools: STUDIO_MCP_TOOLS,
        };

      case 'system.status':
        return inspectSystemTools(this.store);

      case 'system.revealDataDir':
        return this.hooks.revealPath ? this.hooks.revealPath(this.store.dataDir) : false;

      case 'system.revealPath':
        return this.hooks.revealPath && typeof p.path === 'string'
          ? this.hooks.revealPath(p.path)
          : false;

      // ---------- SETTINGS & BACKUP ----------
      case 'settings.get':
        return state.settings;

      case 'settings.update': {
        const patch = p as Partial<StudioSettings>;
        const prevMcpEnabled = state.settings.mcpEnabled;
        const prevMcpPort = state.settings.mcpPort;
        const updated = this.store.update((draft) => {
          draft.settings = {
            ...draft.settings,
            ...patch,
            llm: patch.llm
              ? {
                  ...draft.settings.llm,
                  ...patch.llm,
                  providers: {
                    ...draft.settings.llm.providers,
                    ...(patch.llm.providers || {}),
                  },
                }
              : draft.settings.llm,
          };
        });
        if (
          updated.settings.mcpEnabled !== prevMcpEnabled ||
          updated.settings.mcpPort !== prevMcpPort
        ) {
          await this.mcp.syncWithSettings().catch(() => {});
        }
        return updated.settings;
      }

      case 'backup.export': {
        const scope = p.scope === 'settings' ? 'settings' : 'full';
        const json = this.store.exportBackup(scope);
        if (this.hooks.saveBackupFile) {
          const savedPath = await this.hooks.saveBackupFile(json);
          return { savedPath, json };
        }
        return { savedPath: null, json };
      }

      case 'backup.restore': {
        if (typeof p.json === 'string') {
          const restored = this.store.restoreBackup(p.json);
          return { ok: true, counts: { products: restored.products.length, videos: restored.videos.length } };
        }
        if (this.hooks.pickFiles) {
          const files = await this.hooks.pickFiles('backup', false);
          if (!files.length) return { ok: false, cancelled: true };
          const text = fs.readFileSync(files[0], 'utf-8');
          const restored = this.store.restoreBackup(text);
          return { ok: true, counts: { products: restored.products.length, videos: restored.videos.length } };
        }
        throw new Error('No backup content provided.');
      }

      // ---------- ACCOUNTS & ISOLATED SESSIONS ----------
      case 'accounts.list':
        return state.accounts;

      case 'accounts.create': {
        const acct: StudioAccount = {
          id: newId('acct'),
          platform: (p.platform as PlatformId) || 'tiktok',
          label: String(p.label || 'New Account'),
          handle: String(p.handle || ''),
          status: 'needs_login',
          lastCheckedAt: null,
          notes: String(p.notes || ''),
          accessToken: typeof p.accessToken === 'string' && p.accessToken.trim() ? p.accessToken.trim() : undefined,
          createdAt: new Date().toISOString(),
        };
        this.store.update((d) => {
          d.accounts.unshift(acct);
        });
        this.store.logHistory('system', `Added ${acct.platform} account`, acct.label);
        return acct;
      }

      case 'accounts.update': {
        const id = String(p.id);
        let found: StudioAccount | null = null;
        this.store.update((d) => {
          const item = d.accounts.find((a) => a.id === id);
          if (item) {
            if (p.label !== undefined) item.label = String(p.label);
            if (p.handle !== undefined) item.handle = String(p.handle);
            if (p.notes !== undefined) item.notes = String(p.notes);
            if (p.accessToken !== undefined) {
              item.accessToken = typeof p.accessToken === 'string' && p.accessToken.trim() ? p.accessToken.trim() : undefined;
            }
            if (p.status !== undefined) item.status = p.status as StudioAccount['status'];
            item.lastCheckedAt = new Date().toISOString();
            found = item;
          }
        });
        return found;
      }

      case 'accounts.delete': {
        const id = String(p.id);
        await this.sessions.clearAccountSession(id);
        this.store.update((d) => {
          d.accounts = d.accounts.filter((a) => a.id !== id);
        });
        return { ok: true };
      }

      case 'accounts.openSession': {
        const id = String(p.id);
        const mode = (p.mode as 'login' | 'studio') || 'login';
        const acct = state.accounts.find((a) => a.id === id);
        if (!acct) throw new Error('Account not found');
        const res = await this.sessions.openAccountWindow(acct.id, acct.platform, mode);
        this.store.update((d) => {
          const target = d.accounts.find((a) => a.id === id);
          if (target) {
            target.status = 'connected';
            target.lastCheckedAt = new Date().toISOString();
          }
        });
        return res;
      }

      case 'accounts.logout': {
        const id = String(p.id);
        const res = await this.sessions.clearAccountSession(id);
        this.store.update((d) => {
          const target = d.accounts.find((a) => a.id === id);
          if (target) {
            target.status = 'disconnected';
            target.lastCheckedAt = new Date().toISOString();
          }
        });
        return res;
      }

      // ---------- LLM ----------
      case 'llm.models': {
        const provider = (p.provider as LlmProviderId) || state.settings.llm.activeProvider;
        return { provider, models: getSuggestedModels(provider) };
      }

      case 'llm.save': {
        const llm = p.llm as LlmConfig;
        this.store.update((d) => {
          d.settings.llm = llm;
        });
        return { ok: true, llm };
      }

      case 'llm.test': {
        const cfg = (p.llm as LlmConfig) || state.settings.llm;
        return testLlmConnection(cfg);
      }

      // ---------- MARKET ----------
      case 'market.list':
        return state.market;

      case 'market.toggleFavorite': {
        const id = String(p.id);
        this.store.update((d) => {
          const m = d.market.find((x) => x.id === id);
          if (m) m.favorite = !m.favorite;
        });
        return state.market.find((x) => x.id === id) || null;
      }

      case 'market.addToProducts': {
        const id = String(p.id);
        const mk = state.market.find((x) => x.id === id);
        if (!mk) throw new Error('Market item not found');
        const now = new Date().toISOString();
        const created: ProductItem = {
          id: newId('prod'),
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
        this.store.update((d) => {
          d.products.unshift(created);
          const item = d.market.find((x) => x.id === id);
          if (item) item.addedProductId = created.id;
        });
        this.store.logHistory('system', 'Imported Market Product', created.shortName);
        return created;
      }

      case 'products.pullFromPlatform': {
        const platform = (p.platform as ProductSourcePlatform | 'all') || 'shopee';
        const accountId = typeof p.accountId === 'string' && p.accountId ? p.accountId : null;
        const mode = (p.mode as 'session' | 'market_sync') || 'session';
        const now = new Date().toISOString();
        let addedCount = 0;
        let updatedCount = 0;
        let sessionOpened = false;
        let sessionUrl = '';
        let interactiveAutoImport = false;

        // 1. Live Electron isolated BrowserWindow pull when an account session is chosen
        if (mode === 'session' && platform !== 'all' && platform !== 'manual') {
          const acct =
            state.accounts.find((a) => a.id === accountId) ||
            state.accounts.find((a) => a.platform === platform);
          if (acct) {
            const pulled = await this.sessions.pullShowcaseFromSession(acct.id, platform, {
              onAutoImport: async ({ platform: srcPlat, accountId: acctId, items, source }) => {
                const stamp = new Date().toISOString();
                let incAdded = 0;
                let incUpdated = 0;
                this.store.update((d) => {
                  for (const raw of items) {
                    if (isProductBlocked(d.blockedProductIds, srcPlat, raw.externalProductId, raw.affiliateUrl)) {
                      continue;
                    }
                    const normRawName = (raw.name || '').replace(/\s+/g, ' ').trim();
                    const rawExt = (raw.externalProductId || '').trim();
                    const exists = d.products.find(
                      (x) =>
                        (rawExt && (x.externalProductId || '').trim() === rawExt) ||
                        (normRawName && (x.name || '').replace(/\s+/g, ' ').trim() === normRawName),
                    );
                    if (exists) {
                      if (raw.price > 0) exists.price = raw.price;
                      if (raw.commissionRate > 0) exists.commissionRate = raw.commissionRate;
                      const effSales = getEffectiveSalesCount(raw);
                      if (effSales > (exists.monthlySales || 0)) exists.monthlySales = effSales;
                      if (raw.soldLabel && raw.soldLabel !== 'สินค้าใหม่') exists.soldLabel = raw.soldLabel;
                      else if (effSales >= 1000 && (!exists.soldLabel || exists.soldLabel === 'สินค้าใหม่')) {
                        exists.soldLabel = formatSoldLabel(effSales);
                      }
                      if (raw.affiliateUrl) {
                        const rank = (u: string) =>
                          /^https?:\/\/(?:s\.shopee\.co\.th|shp\.ee|vt\.tiktok\.com)\//i.test(u)
                            ? 3
                            : /shopee\.co\.th\/(?:product|opaanlp)\/[1-9]\d{3,14}\//i.test(u) || /-i\.[1-9]\d{3,14}\.\d+/i.test(u)
                              ? 2
                              : /shopee\.co\.th\/(?:product|opaanlp)\/0\//i.test(u)
                                ? 1
                                : /affiliate\.shopee\.co\.th\/(?:universal-link\/)?offer\//i.test(u)
                                  ? 0
                                  : /^https?:\/\//i.test(u)
                                    ? 2
                                    : 0;
                        if (rank(raw.affiliateUrl) >= rank(exists.affiliateUrl || '')) {
                          exists.affiliateUrl = raw.affiliateUrl;
                        }
                      }
                      if (raw.image && (!exists.images || exists.images.length === 0 || source === 'csv_intercept')) {
                        exists.images = [raw.image, ...(exists.images || []).filter((img) => img !== raw.image)];
                        exists.mainImageIndex = 0;
                      }
                      const resolvedCat = resolveImportedCategory(raw.name || exists.name, raw.category);
                      if (
                        !exists.aiCategorized &&
                        (!exists.category ||
                          exists.category === 'อุปกรณ์เครื่องใช้ภายในบ้าน' ||
                          exists.category === 'ยานยนต์และอุปกรณ์รถ') &&
                        resolvedCat !== exists.category
                      ) {
                        exists.category = resolvedCat;
                      }
                      exists.updatedAt = stamp;
                      incUpdated++;
                    } else {
                      const inferredCat = resolveImportedCategory(raw.name, raw.category);
                      const realPoints = inferRealSellingPointsFromProduct(raw.name, inferredCat).slice(0, 2);
                      d.products.unshift({
                        id: newId('prod'),
                        externalProductId: raw.externalProductId,
                        name: raw.name,
                        shortName: trimAtWordBoundary(raw.name, 46),
                        category: inferredCat,
                        price: raw.price || 199,
                        commissionRate: raw.commissionRate || 8,
                        monthlySales: getEffectiveSalesCount(raw),
                        soldLabel: raw.soldLabel || formatSoldLabel(getEffectiveSalesCount(raw)),
                        affiliateUrl: raw.affiliateUrl,
                        sourcePlatform: srcPlat,
                        accountId: acctId,
                        description: realPoints[0] || '',
                        sellingPoints: realPoints,
                        images: raw.image ? [raw.image] : [],
                        mainImageIndex: 0,
                        favorite: false,
                        aiCategorized: false,
                        aiRenamed: false,
                        createdAt: stamp,
                        updatedAt: stamp,
                      });
                      incAdded++;
                    }
                  }
                });
                this.store.logHistory(
                  'system',
                  `Auto-imported ${srcPlat.toUpperCase()} (${source})`,
                  `Added ${incAdded}, updated ${incUpdated}`,
                );
                return { addedCount: incAdded, updatedCount: incUpdated };
              },
              onStatusMessage: (message, tone) => {
                this.emit({ type: 'toast', payload: { message, tone: tone || 'ok' } });
              },
              autoPull: (p.autoPull as ShopeeAutoPullOptions | undefined) || undefined,
            });
            sessionOpened = pulled.opened;
            sessionUrl = pulled.url;
            interactiveAutoImport = Boolean(pulled.interactiveAutoImport);
            if (pulled.items.length > 0) {
              this.store.update((d) => {
                for (const raw of pulled.items) {
                  if (isProductBlocked(d.blockedProductIds, platform, raw.externalProductId, raw.affiliateUrl)) {
                    continue;
                  }
                  const exists = d.products.find(
                    (x) =>
                      (raw.externalProductId && x.externalProductId === raw.externalProductId) ||
                      x.name === raw.name,
                  );
                  if (exists) {
                    if (raw.price > 0) exists.price = raw.price;
                    if (raw.commissionRate > 0) exists.commissionRate = raw.commissionRate;
                    const effSales = getEffectiveSalesCount(raw);
                    if (effSales > (exists.monthlySales || 0)) exists.monthlySales = effSales;
                    if (raw.soldLabel && raw.soldLabel !== 'สินค้าใหม่') exists.soldLabel = raw.soldLabel;
                    else if (effSales >= 1000 && (!exists.soldLabel || exists.soldLabel === 'สินค้าใหม่')) {
                      exists.soldLabel = formatSoldLabel(effSales);
                    }
                    if (raw.affiliateUrl) {
                      const rank = (u: string) =>
                        /^https?:\/\/(?:s\.shopee\.co\.th|shp\.ee|vt\.tiktok\.com)\//i.test(u)
                          ? 3
                          : /shopee\.co\.th\/(?:product|opaanlp)\/[1-9]\d{3,14}\//i.test(u) || /-i\.[1-9]\d{3,14}\.\d+/i.test(u)
                            ? 2
                            : /shopee\.co\.th\/(?:product|opaanlp)\/0\//i.test(u)
                              ? 1
                              : /affiliate\.shopee\.co\.th\/(?:universal-link\/)?offer\//i.test(u)
                                ? 0
                                : /^https?:\/\//i.test(u)
                                  ? 2
                                  : 0;
                      if (rank(raw.affiliateUrl) >= rank(exists.affiliateUrl || '')) {
                        exists.affiliateUrl = raw.affiliateUrl;
                      }
                    }
                    if (raw.image && (!exists.images || exists.images.length === 0)) {
                      exists.images = [raw.image];
                      exists.mainImageIndex = 0;
                    }
                    const resolvedCat = resolveImportedCategory(raw.name || exists.name, raw.category);
                    if (
                      !exists.aiCategorized &&
                      (!exists.category ||
                        exists.category === 'อุปกรณ์เครื่องใช้ภายในบ้าน' ||
                        exists.category === 'ยานยนต์และอุปกรณ์รถ') &&
                      resolvedCat !== exists.category
                    ) {
                      exists.category = resolvedCat;
                    }
                    exists.updatedAt = now;
                    updatedCount++;
                  } else {
                    d.products.unshift({
                      id: newId('prod'),
                      externalProductId: raw.externalProductId,
                      name: raw.name,
                      shortName: raw.name.slice(0, 48),
                      category: resolveImportedCategory(raw.name, raw.category),
                      price: raw.price || 199,
                      commissionRate: raw.commissionRate || 8,
                      monthlySales: getEffectiveSalesCount(raw),
                      soldLabel: raw.soldLabel || (getEffectiveSalesCount(raw) > 0 ? formatSoldLabel(getEffectiveSalesCount(raw)) : 'ดึงจากคลังบัญชี'),
                      affiliateUrl: raw.affiliateUrl,
                      sourcePlatform: platform,
                      accountId: acct.id,
                      description: `ดึงอัตโนมัติจากบัญชี ${acct.label} (${platform.toUpperCase()})`,
                      sellingPoints: [`สินค้าจากคลัง ${platform.toUpperCase()} พร้อมป้ายยา`],
                      images: raw.image ? [raw.image] : [],
                      mainImageIndex: 0,
                      favorite: false,
                      aiCategorized: false,
                      aiRenamed: false,
                      createdAt: now,
                      updatedAt: now,
                    });
                    addedCount++;
                  }
                }
              });
            }
          }
        }

        // 2. Sync platform catalog items from Market hub (with optional keyword & sort)
        if (addedCount === 0 && (mode === 'market_sync' || platform === 'all' || !sessionOpened)) {
          const keyword = typeof p.keyword === 'string' ? p.keyword.trim().toLowerCase() : '';
          const sortMode = typeof p.sort === 'string' ? p.sort : 'sales';
          const limit = Math.max(1, Math.min(50, Number(p.limit || 20)));
          let matching = state.market.filter((m) => platform === 'all' || m.source === platform);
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

          this.store.update((d) => {
            for (const mk of matching) {
              if (isProductBlocked(d.blockedProductIds, mk.source, mk.externalProductId, mk.productUrl)) {
                continue;
              }
              const exists = d.products.find(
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
                const newProd: ProductItem = {
                  id: newId('prod'),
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
                d.products.unshift(newProd);
                const mTarget = d.market.find((x) => x.id === mk.id);
                if (mTarget) mTarget.addedProductId = newProd.id;
                addedCount++;
              }
            }
          });
        }

        this.store.logHistory(
          'system',
          `Pulled ${platform.toUpperCase()} catalog`,
          `Added ${addedCount}, updated ${updatedCount}`,
        );
        return { addedCount, updatedCount, sessionOpened, sessionUrl, interactiveAutoImport };
      }

      case 'products.importBulk': {
        const platform = (p.platform as ProductSourcePlatform) || 'shopee';
        const rawText = String(p.rawText || '');
        const parsed = parseImportedCatalogText(rawText, platform);
        const now = new Date().toISOString();
        let addedCount = 0;

        this.store.update((d) => {
          for (const row of parsed) {
            if (isProductBlocked(d.blockedProductIds, row.sourcePlatform, row.externalProductId, row.affiliateUrl)) {
              continue;
            }
            const exists = d.products.find(
              (x) =>
                (row.externalProductId && x.externalProductId === row.externalProductId) ||
                (row.affiliateUrl && x.affiliateUrl === row.affiliateUrl && x.name === row.name),
            );
            if (exists) continue;
            d.products.unshift({
              id: newId('prod'),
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
        });
        this.store.logHistory('system', `Bulk imported ${addedCount} products`, platform.toUpperCase());
        return { addedCount, parsedCount: parsed.length };
      }

      case 'products.refreshFromMarket': {
        const now = new Date().toISOString();
        let updated = 0;
        this.store.update((d) => {
          for (const prod of d.products) {
            const mk = d.market.find(
              (m) => m.externalProductId === prod.externalProductId || m.title === prod.name,
            );
            if (mk) {
              prod.price = mk.price;
              prod.commissionRate = mk.commissionRate;
              prod.monthlySales = mk.monthlySales;
              prod.soldLabel = mk.soldLabel;
              if ((!prod.images || prod.images.length === 0 || !prod.images[0]) && mk.imageUrl) {
                prod.images = [mk.imageUrl];
              }
              prod.updatedAt = now;
              updated++;
            }
          }
        });
        // Also backfill real Shopee product photos for any CSV-imported products missing images!
        const filledImgs = await backfillMissingShopeeImages(this.store).catch(() => 0);
        return { updated: updated + filledImgs, filledImages: filledImgs };
      }

      case 'products.batchCategorize': {
        const ids = Array.isArray(p.ids) ? (p.ids as string[]) : null;
        let count = 0;
        const targets = state.products.filter((x) => (ids ? ids.includes(x.id) : !x.aiCategorized));
        for (const prod of targets) {
          const res = await suggestProductImprovements(state.settings.llm, prod);
          this.store.update((d) => {
            const item = d.products.find((x) => x.id === prod.id);
            if (item) {
              item.category = res.category || inferThaiCategory(item.name);
              item.aiCategorized = true;
              item.updatedAt = new Date().toISOString();
            }
          });
          count++;
        }
        return { count };
      }

      case 'products.batchRename': {
        const ids = Array.isArray(p.ids) ? (p.ids as string[]) : null;
        let count = 0;
        const targets = state.products.filter((x) => (ids ? ids.includes(x.id) : !x.aiRenamed));
        for (const prod of targets) {
          const res = await suggestProductImprovements(state.settings.llm, prod);
          this.store.update((d) => {
            const item = d.products.find((x) => x.id === prod.id);
            if (item) {
              item.shortName = res.shortName;
              item.sellingPoints = res.sellingPoints;
              item.aiRenamed = true;
              item.updatedAt = new Date().toISOString();
            }
          });
          count++;
        }
        return { count };
      }

      case 'products.deleteMany': {
        const ids = new Set(Array.isArray(p.ids) ? (p.ids as string[]) : []);
        this.store.update((d) => {
          d.products = d.products.filter((x) => !ids.has(x.id));
        });
        return { deleted: ids.size };
      }

      case 'market.importUrl': {
        const url = String(p.url || '').trim();
        if (!url) throw new Error('URL is required');
        const source: 'shopee' | 'tiktok' | 'manual' = url.includes('shopee')
          ? 'shopee'
          : url.includes('tiktok')
            ? 'tiktok'
            : 'manual';
        let title = String(p.title || '').trim();
        let description = '';
        try {
          const resp = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 SellClipStudio/1.0' },
            signal: AbortSignal.timeout(8000),
          });
          if (resp.ok) {
            const html = await resp.text();
            const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1];
            const htmlTitle = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1];
            const ogDesc = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1];
            if (!title) title = (ogTitle || htmlTitle || '').trim();
            if (ogDesc) description = ogDesc.trim();
          }
        } catch {
          // Graceful offline fallback if platform blocks direct fetch
        }
        if (!title) {
          let host = 'link';
          try {
            host = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname || 'link';
          } catch {
            host = 'link';
          }
          title = `${source.toUpperCase()} Product (${host})`;
        }
        const now = new Date().toISOString();
        const inferredCat = inferThaiCategory(title);
        const inferredPoints = inferRealSellingPointsFromProduct(title, inferredCat).slice(0, 2);
        const prod: ProductItem = {
          id: newId('prod'),
          name: title,
          shortName: trimAtWordBoundary(title, 36),
          category: inferredCat,
          price: Number(p.price || 199),
          commissionRate: Number(p.commissionRate || 12),
          affiliateUrl: url,
          sourcePlatform: source,
          description: description || inferredPoints[0] || '',
          sellingPoints: inferredPoints,
          images: [],
          mainImageIndex: 0,
          favorite: false,
          createdAt: now,
          updatedAt: now,
        };
        this.store.update((d) => {
          d.products.unshift(prod);
        });
        return prod;
      }

      // ---------- PRODUCTS ----------
      case 'products.list':
        return state.products;

      case 'products.create': {
        const now = new Date().toISOString();
        const images = this.normalizeIncomingImages(p.images);
        const prod: ProductItem = {
          id: newId('prod'),
          externalProductId:
            typeof p.externalProductId === 'string' && p.externalProductId.trim()
              ? p.externalProductId.trim()
              : undefined,
          name: String(p.name || 'Untitled Product'),
          shortName: String(p.shortName || String(p.name || 'Untitled').slice(0, 36)),
          category: (() => {
            const rawCat = String(p.category || '').trim();
            return !rawCat || rawCat === 'General' ? inferThaiCategory(String(p.name || '')) : rawCat;
          })(),
          price: Number(p.price || 0),
          commissionRate: Number(p.commissionRate || 10),
          affiliateUrl: String(p.affiliateUrl || ''),
          sourcePlatform: (p.sourcePlatform as ProductItem['sourcePlatform']) || 'manual',
          description: String(p.description || ''),
          sellingPoints: Array.isArray(p.sellingPoints)
            ? p.sellingPoints.map(String).filter(Boolean)
            : [],
          images,
          mainImageIndex: 0,
          favorite: Boolean(p.favorite),
          createdAt: now,
          updatedAt: now,
        };
        this.store.update((d) => {
          d.products.unshift(prod);
        });
        return prod;
      }

      case 'products.update': {
        const id = String(p.id);
        let updatedItem: ProductItem | null = null;
        this.store.update((d) => {
          const item = d.products.find((x) => x.id === id);
          if (!item) return;
          if (p.name !== undefined) item.name = String(p.name);
          if (p.externalProductId !== undefined) {
            const cleanExt = String(p.externalProductId || '').trim();
            item.externalProductId = cleanExt || undefined;
          }
          if (p.shortName !== undefined) item.shortName = String(p.shortName);
          if (p.category !== undefined) item.category = String(p.category);
          if (p.price !== undefined) item.price = Number(p.price);
          if (p.commissionRate !== undefined) item.commissionRate = Number(p.commissionRate);
          if (p.affiliateUrl !== undefined) item.affiliateUrl = String(p.affiliateUrl);
          if (p.sourcePlatform !== undefined)
            item.sourcePlatform = p.sourcePlatform as ProductItem['sourcePlatform'];
          if (p.description !== undefined) item.description = String(p.description);
          if (Array.isArray(p.sellingPoints))
            item.sellingPoints = p.sellingPoints.map(String).filter(Boolean);
          if (p.images !== undefined) item.images = this.normalizeIncomingImages(p.images);
          if (p.mainImageIndex !== undefined) item.mainImageIndex = Number(p.mainImageIndex);
          if (p.favorite !== undefined) item.favorite = Boolean(p.favorite);
          item.updatedAt = new Date().toISOString();
          updatedItem = item;
        });
        return updatedItem;
      }

      case 'products.delete': {
        const id = String(p.id);
        this.store.update((d) => {
          d.products = d.products.filter((x) => x.id !== id);
        });
        return { ok: true };
      }

      case 'products.aiEnhance': {
        const id = String(p.id);
        const item = state.products.find((x) => x.id === id);
        if (!item) throw new Error('Product not found');
        const suggestion = await suggestProductImprovements(state.settings.llm, item);
        this.store.update((d) => {
          const target = d.products.find((x) => x.id === id);
          if (target) {
            target.shortName = suggestion.shortName;
            target.category = suggestion.category;
            target.sellingPoints = suggestion.sellingPoints;
            target.updatedAt = new Date().toISOString();
          }
        });
        return suggestion;
      }

      case 'products.pickImages': {
        if (!this.hooks.pickFiles) return [];
        const picked = await this.hooks.pickFiles('images', true);
        return picked.map((filePath) => this.store.copyFileToMedia(filePath, 'images', 'prod'));
      }

      // ---------- PRESENTERS ----------
      case 'presenters.list':
        return state.presenters;

      case 'presenters.create': {
        const avatarRaw = typeof p.avatarUrl === 'string' ? p.avatarUrl : null;
        const avatarUrl =
          avatarRaw && avatarRaw.startsWith('data:image/')
            ? this.store.saveDataUrlToMedia(avatarRaw, 'images', 'presenter')
            : avatarRaw;
        const item: PresenterProfile = {
          id: newId('pr'),
          name: String(p.name || 'New Presenter'),
          role: String(p.role || 'Affiliate Creator'),
          gender: (p.gender as PresenterProfile['gender']) || 'female',
          ageRange: String(p.ageRange || '25-30'),
          tone: String(p.tone || 'Friendly, natural'),
          wardrobe: String(p.wardrobe || 'Casual clean'),
          promptDescriptor: String(p.promptDescriptor || ''),
          avatarUrl,
          accentColor: String(p.accentColor || '#0d9488'),
          favorite: Boolean(p.favorite),
          createdAt: new Date().toISOString(),
        };
        this.store.update((d) => {
          d.presenters.unshift(item);
        });
        return item;
      }

      case 'presenters.update': {
        const id = String(p.id);
        let updated: PresenterProfile | null = null;
        this.store.update((d) => {
          const item = d.presenters.find((x) => x.id === id);
          if (!item) return;
          if (p.name !== undefined) item.name = String(p.name);
          if (p.role !== undefined) item.role = String(p.role);
          if (p.gender !== undefined) item.gender = p.gender as PresenterProfile['gender'];
          if (p.ageRange !== undefined) item.ageRange = String(p.ageRange);
          if (p.tone !== undefined) item.tone = String(p.tone);
          if (p.wardrobe !== undefined) item.wardrobe = String(p.wardrobe);
          if (p.promptDescriptor !== undefined) item.promptDescriptor = String(p.promptDescriptor);
          if (p.accentColor !== undefined) item.accentColor = String(p.accentColor);
          if (p.favorite !== undefined) item.favorite = Boolean(p.favorite);
          if (p.avatarUrl !== undefined) {
            const raw = p.avatarUrl ? String(p.avatarUrl) : null;
            item.avatarUrl =
              raw && raw.startsWith('data:image/')
                ? this.store.saveDataUrlToMedia(raw, 'images', 'presenter')
                : raw;
          }
          updated = item;
        });
        return updated;
      }

      case 'presenters.delete': {
        const id = String(p.id);
        this.store.update((d) => {
          d.presenters = d.presenters.filter((x) => x.id !== id);
        });
        return { ok: true };
      }

      // ---------- STYLES ----------
      case 'styles.list':
        return state.styles;

      case 'styles.create': {
        const st: StylePreset = {
          id: newId('st'),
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
          gradient: Array.isArray(p.gradient) && p.gradient.length === 2
            ? [String(p.gradient[0]), String(p.gradient[1])]
            : ['#0f766e', '#14b8a6'],
          badge: String(p.badge || 'Custom'),
          favorite: Boolean(p.favorite),
          builtIn: false,
        };
        this.store.update((d) => {
          d.styles.unshift(st);
        });
        return st;
      }

      case 'styles.update': {
        const id = String(p.id || '');
        let updated: StylePreset | null = null;
        this.store.update((d) => {
          const st = d.styles.find((x) => x.id === id);
          if (!st) return;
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
          updated = st;
        });
        return updated;
      }

      case 'styles.toggleFavorite': {
        const id = String(p.id);
        this.store.update((d) => {
          const st = d.styles.find((x) => x.id === id);
          if (st) st.favorite = !st.favorite;
        });
        return state.styles.find((x) => x.id === id) || null;
      }

      case 'styles.delete': {
        const id = String(p.id);
        this.store.update((d) => {
          d.styles = d.styles.filter((x) => x.id !== id);
        });
        return { ok: true };
      }

      case 'styles.suggestPrompt': {
        const product = state.products.find((x) => x.id === p.productId) || null;
        const presenter = state.presenters.find((x) => x.id === p.presenterId) || null;
        const style = state.styles.find((x) => x.id === p.styleId) || null;
        const customDisplayText = typeof p.displayText === 'string' ? p.displayText : undefined;
        return generateCreativePromptAndScript(
          state.settings.llm,
          product,
          presenter,
          style,
          state.settings.language,
          customDisplayText,
        );
      }

      // ---------- WATERMARKS ----------
      case 'watermarks.list':
        return state.watermarks;

      case 'watermarks.save': {
        const incoming = p as Partial<WatermarkPreset>;
        const imageRaw = incoming.imagePath;
        const resolvedImg =
          imageRaw && imageRaw.startsWith('data:image/')
            ? this.store.saveDataUrlToMedia(imageRaw, 'watermarks', 'wmlogo')
            : imageRaw ?? null;

        if (incoming.id) {
          let updated: WatermarkPreset | null = null;
          this.store.update((d) => {
            const existing = d.watermarks.find((w) => w.id === incoming.id);
            if (existing) {
              Object.assign(existing, incoming, { imagePath: resolvedImg });
              updated = existing;
            }
          });
          if (updated) return updated;
        }

        const created: WatermarkPreset = {
          id: newId('wm'),
          accountId: incoming.accountId ?? null,
          name: incoming.name || 'New Watermark',
          kind: incoming.kind || 'text',
          text: incoming.text || '@MyChannel',
          imagePath: resolvedImg,
          fontFamily: incoming.fontFamily || 'IBM Plex Sans Thai',
          fontSize: incoming.fontSize || 34,
          fontWeight: incoming.fontWeight || 700,
          color: incoming.color || '#ffffff',
          strokeColor: incoming.strokeColor || '#0f172a',
          strokeWidth: incoming.strokeWidth ?? 4,
          shadowEnabled: incoming.shadowEnabled ?? true,
          boxEnabled: incoming.boxEnabled ?? true,
          boxColor: incoming.boxColor || '#0f172a',
          boxOpacity: incoming.boxOpacity ?? 0.45,
          padding: incoming.padding ?? 12,
          opacity: incoming.opacity ?? 0.9,
          positionX: incoming.positionX ?? 50,
          positionY: incoming.positionY ?? 85,
          animation: incoming.animation || 'static',
          direction: incoming.direction || 'ltr',
          speed: incoming.speed ?? 3,
          scale: incoming.scale ?? 1,
          showSec: incoming.showSec ?? 3,
          hideSec: incoming.hideSec ?? 2,
          delaySec: incoming.delaySec ?? 0,
          fadeInSec: incoming.fadeInSec ?? 0.5,
          fadeOutSec: incoming.fadeOutSec ?? 0.5,
          randomIntervalSec: incoming.randomIntervalSec ?? 3,
          randomTransition: incoming.randomTransition || 'cut',
          randomSeed: incoming.randomSeed ?? 42,
          loop: incoming.loop ?? true,
          createdAt: new Date().toISOString(),
        };
        this.store.update((d) => {
          d.watermarks.unshift(created);
        });
        return created;
      }

      case 'watermarks.delete': {
        const id = String(p.id);
        this.store.update((d) => {
          d.watermarks = d.watermarks.filter((w) => w.id !== id);
        });
        return { ok: true };
      }

      // ---------- GENERATIONS ----------
      case 'generations.list':
        return state.generations;

      case 'generations.create': {
        const now = new Date().toISOString();
        const product = state.products.find((x) => x.id === p.productId) || null;
        const presenter = state.presenters.find((x) => x.id === p.presenterId) || null;
        const style = state.styles.find((x) => x.id === p.styleId) || null;
        const watermark = state.watermarks.find((x) => x.id === p.watermarkId) || null;

        const engine = (p.engine as GenerationEngine) || 'local_motion';
        const imageEngine: ImageGenerationEngine =
          engine === 'local_motion'
            ? 'none'
            : ((p.imageEngine as ImageGenerationEngine) || (engine === 'google_flow' ? 'google_flow' : 'meta_ai'));
        const imageAccountId =
          typeof p.imageAccountId === 'string' && p.imageAccountId
            ? p.imageAccountId
            : typeof p.accountId === 'string' && p.accountId
              ? p.accountId
              : null;
        const videoAccountId =
          typeof p.videoAccountId === 'string' && p.videoAccountId
            ? p.videoAccountId
            : typeof p.accountId === 'string' && p.accountId
              ? p.accountId
              : null;
        const timeoutMinutes = Math.max(2, Math.min(20, Number(p.timeoutMinutes || 10)));

        const sceneCount = Math.max(1, Math.min(4, Math.round(Number(p.sceneCount ?? 2))));
        const sceneDurationSec = Math.max(
          5,
          Math.min(
            15,
            Math.round(
              Number(
                p.sceneDurationSec ??
                  (p.durationSec && Number(p.durationSec) <= 15 ? p.durationSec : 10),
              ),
            ),
          ),
        );
        const totalDurationSec = sceneCount * sceneDurationSec;

        const explicitHookText = typeof p.hookText === 'string' && p.hookText.trim() ? p.hookText.trim() : '';
        const job: GenerationJob = {
          id: newId('gen'),
          productId: product?.id ?? null,
          presenterId: presenter?.id ?? null,
          styleId: style?.id ?? null,
          watermarkId: watermark?.id ?? null,
          accountId: videoAccountId || imageAccountId,
          imageEngine,
          imageAccountId,
          videoAccountId,
          timeoutMinutes,
          currentStep: 1,
          generatedImagePath: null,
          engine,
          aspectRatio: (p.aspectRatio as GenerationJob['aspectRatio']) || state.settings.defaultAspectRatio,
          durationSec: totalDurationSec,
          sceneDurationSec,
          sceneCount,
          noLaugh: Boolean(p.noLaugh),
          autoEdit: Boolean(p.autoEdit),
          count: Math.max(1, Math.min(4, Number(p.count || 1))),
          imagePrompt: typeof p.imagePrompt === 'string' ? p.imagePrompt : undefined,
          prompt: String(p.prompt || ''),
          script: String(p.script || ''),
          hookText: explicitHookText || (product?.shortName ? trimAtWordBoundary(product.shortName, 36) : 'SellClip Studio'),
          status: 'running',
          progress: 10,
          stageMessage: 'กำลังวิเคราะห์สินค้าและเขียน Prompt...',
          outputVideoIds: [],
          errorMessage: null,
          createdAt: now,
          updatedAt: now,
        };

        this.store.update((d) => {
          d.generations.unshift(job);
        });

        const overlayPngPath =
          typeof p.overlayPngDataUrl === 'string' && p.overlayPngDataUrl.startsWith('data:image/')
            ? this.store.saveDataUrlToMedia(p.overlayPngDataUrl, 'temp', 'card')
            : null;
        const watermarkPngPath =
          typeof p.watermarkPngDataUrl === 'string' && p.watermarkPngDataUrl.startsWith('data:image/')
            ? this.store.saveDataUrlToMedia(p.watermarkPngDataUrl, 'temp', 'wm')
            : null;

        // Real 4-stage Meta.ai / Google Flow (Veo) Electron Browser Automation
        // Serialized through browserGenChain so multi-product batches NEVER clash over the same browser window or clipboard!
        if (job.engine === 'google_flow' || job.engine === 'meta_ai') {
          const browserEngine = job.engine;
          const updateJob = (patch: Partial<GenerationJob>) => {
            this.store.update((d) => {
              const g = d.generations.find((x) => x.id === job.id);
              if (g) {
                Object.assign(g, patch, { updatedAt: new Date().toISOString() });
              }
            });
          };

          updateJob({
            status: 'queued',
            progress: 5,
            stageMessage: 'อยู่ในคิวสร้างวิดีโอ (รันทีละคลิปเพื่อไม่ให้หน้าต่าง Meta.ai/Flow ชนกัน)...',
          });

          this.browserGenChain = this.browserGenChain.then(async () => {
            if (this.cancelledJobs.has(job.id)) {
              updateJob({ status: 'cancelled', stageMessage: 'ผู้ใช้ยกเลิกงานแล้ว' });
              this.cancelledJobs.delete(job.id);
              return;
            }
            updateJob({
              status: 'running',
              currentStep: 1,
              progress: 14,
              stageMessage: 'ขั้นตอน 1/4: กำลังวิเคราะห์สินค้าและเขียน Prompt ภาพ + วิดีโอ...',
            });
            try {
              let imgPrompt = job.imagePrompt || '';
              let vidPrompt = job.prompt || '';

              // Safety guard: if a prompt accidentally references a DIFFERENT product in the catalog
              // instead of THIS job's product, discard it so Shopee NEVER flags a video/product mismatch!
              if (product && (imgPrompt || vidPrompt)) {
                const otherProd = this.store
                  .getState()
                  .products.find(
                    (other) =>
                      other.id !== product.id &&
                      other.name.length >= 12 &&
                      (imgPrompt.includes(other.name) || vidPrompt.includes(other.name)),
                  );
                if (otherProd && !imgPrompt.includes(product.name)) {
                  imgPrompt = '';
                  vidPrompt = '';
                }
              }

              const resolvedBundle = resolveStylePrompts({
                style,
                product,
                presenter,
                aspectRatio: job.aspectRatio,
                durationSec: job.durationSec,
                customDisplayText: explicitHookText || undefined,
                language: this.store.getState().settings.language,
              });
              let finalDisplayText = resolvedBundle.displayText;

              // Expand any {{product}} / {{selling_point}} / {{display_text}} / {{presenter}} placeholders in custom prompts too!
              const interpolateCustom = (raw: string): string =>
                sanitizeForAiMediaPrompt(
                  raw
                    .replaceAll('{{product}}', resolvedBundle.productName)
                    .replaceAll('{{selling_point}}', resolvedBundle.sellingPoint)
                    .replaceAll('{{display_text}}', resolvedBundle.displayText || trimAtWordBoundary(resolvedBundle.productName, 24))
                    .replaceAll('{{presenter}}', presenter ? `${presenter.name} (${presenter.promptDescriptor})` : 'clean tabletop composition')
                    .replaceAll('{{aspect_ratio}}', job.aspectRatio)
                    .replaceAll('{{duration}}', String(job.durationSec)),
                );

              if (imgPrompt) imgPrompt = interpolateCustom(imgPrompt);
              if (vidPrompt) vidPrompt = interpolateCustom(vidPrompt);

              if (!imgPrompt || !vidPrompt) {
                const drafted = await generateCreativePromptAndScript(
                  this.store.getState().settings.llm,
                  product,
                  presenter,
                  style,
                  this.store.getState().settings.language,
                  explicitHookText || undefined,
                );
                if (!vidPrompt) vidPrompt = drafted.prompt;
                if (!imgPrompt) imgPrompt = drafted.imagePrompt || resolvedBundle.imagePrompt;
                if (drafted.displayText) finalDisplayText = drafted.displayText;
                updateJob({
                  imagePrompt: imgPrompt,
                  prompt: vidPrompt,
                  script: drafted.script,
                  hookText: explicitHookText || drafted.hookText,
                });
              }

              if (this.cancelledJobs.has(job.id)) {
                updateJob({ status: 'cancelled', stageMessage: 'ผู้ใช้ยกเลิกงานแล้ว' });
                return;
              }

              const productImg =
                product && product.images.length
                  ? product.images[product.mainImageIndex] || product.images[0]
                  : null;
              const presenterImg = presenter?.avatarUrl || null;

              // Stages 2 & 3: Browser Automation (Meta.ai / Google Flow) guarded by a hard outer watchdog
              // scaled by `sceneCount` so continuous 2x10s stitched jobs NEVER get prematurely killed!
              const clipSegs = Math.max(1, job.sceneCount || 2);
              const perClipSec = Math.max(5, job.sceneDurationSec || 10);
              const watchdogMins = Math.max(2, Math.min(20, timeoutMinutes)) * clipSegs + 4;
              const hardWatchdogMs = watchdogMins * 60_000;
              const result = await new Promise<Awaited<ReturnType<typeof runAiBrowserGeneration>>>((resolve, reject) => {
                let settled = false;
                const finishJob = (fn: () => void) => {
                  if (settled) return;
                  settled = true;
                  clearTimeout(hardTimer);
                  clearInterval(cancelPoller);
                  fn();
                };
                const hardTimer = setTimeout(() => {
                  abortAiBrowserJob(job.id);
                  finishJob(() =>
                    reject(new Error(`งานสร้างวิดีโอค้างเกินกำหนด (${watchdogMins} นาที) — ระบบรีเซ็ตคิวให้อัตโนมัติแล้ว`)),
                  );
                }, hardWatchdogMs);
                const cancelPoller = setInterval(() => {
                  if (this.cancelledJobs.has(job.id)) {
                    abortAiBrowserJob(job.id);
                    finishJob(() => reject(new Error('ยกเลิกการสร้างวิดีโอ')));
                  }
                }, 1500);

                runAiBrowserGeneration(this.store, {
                  jobId: job.id,
                  productId: job.productId,
                  imageEngine,
                  videoEngine: browserEngine,
                  imageAccountId,
                  videoAccountId,
                  aspectRatio: job.aspectRatio,
                  durationSec: perClipSec,
                  sceneCount: clipSegs,
                  sceneDurationSec: perClipSec,
                  timeoutMinutes,
                  noLaugh: Boolean(job.noLaugh),
                  imagePrompt: imgPrompt,
                  videoPrompt: vidPrompt,
                  displayText: resolvedBundle.hasDisplayText ? finalDisplayText : undefined,
                  allowAiTextOverlay: resolvedBundle.hasDisplayText,
                  presenterImageRef: presenterImg,
                  productImageRef: productImg,
                  isCancelled: () => this.cancelledJobs.has(job.id),
                  onProgress: (curStep, progress, stageMessage, genImgPath) => {
                    updateJob({
                      currentStep: curStep,
                      progress,
                      stageMessage,
                      ...(genImgPath ? { generatedImagePath: genImgPath } : {}),
                    });
                  },
                }).then(
                  (res) => finishJob(() => resolve(res)),
                  (err) => finishJob(() => reject(err)),
                );
              });

              if (this.cancelledJobs.has(job.id)) {
                updateJob({ status: 'cancelled', stageMessage: 'ผู้ใช้ยกเลิกงานแล้ว' });
                return;
              }

              // Stage 4: Optional Watermark burn + Probe + Save to Video Library
              updateJob({
                currentStep: 4,
                progress: 94,
                stageMessage: 'ขั้นตอน 4/4: กำลังตรวจสอบไฟล์และบันทึกลงคลังวิดีโอ...',
                generatedImagePath: result.generatedImagePath,
              });

              const vidId = newId('vid');
              let finalPath = result.videoFilePath;
              const originalPath = result.videoFilePath;
              let appliedWmId: string | null = null;

              // Headline text & feature callout badges are now generated natively by Meta.ai (never burned via FFmpeg).
              if (watermark && watermarkPngPath) {
                try {
                  const burned = await burnWatermarkOnVideo(
                    this.store,
                    finalPath,
                    watermark,
                    watermarkPngPath,
                    vidId,
                  );
                  finalPath = burned.filePath;
                  appliedWmId = watermark.id;
                } catch {
                  // keep current clip if FFmpeg watermark fails
                }
              }

              const info = await probeVideo(this.store, finalPath);
              const posterPath =
                (await extractPosterFrame(this.store, finalPath, vidId)) || result.generatedImagePath;

              const videoItem: VideoItem = {
                id: vidId,
                title: product?.name || product?.shortName || job.hookText || 'AI Studio Clip',
                productId: product?.id ?? null,
                generationId: job.id,
                accountId: videoAccountId || imageAccountId || null,
                provider: browserEngine,
                filePath: finalPath,
                originalFilePath: originalPath,
                posterPath,
                durationSec: info.durationSec || job.durationSec,
                width: info.width || 720,
                height: info.height || 1280,
                fileSizeBytes: info.fileSizeBytes,
                status: 'ready',
                watermarkAppliedId: appliedWmId,
                editSpec: null,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              };

              if (job.autoEdit) {
                try {
                  const planned = await planAiVideoEdit(this.store, {
                    video: videoItem,
                    product,
                    preferredFont: 'auto',
                  });
                  if (planned?.spec) {
                    videoItem.editSpec = planned.spec;
                  }
                } catch {
                  // non-fatal: keep video ready even if AI auto-edit planning fails
                }
              }

              this.store.update((d) => {
                d.videos.unshift(videoItem);
              });

              const mergedLabel =
                (result.mergedClipCount || 1) >= 2
                  ? `รวม ${result.mergedClipCount} คลิปต่อเนื่องเป็นวิดีโอเดียว (${Math.round(videoItem.durationSec)} วิ)`
                  : `สร้างวิดีโอด้วย ${browserEngine === 'meta_ai' ? 'Meta.ai' : 'Google Flow'}`;

              updateJob({
                status: 'completed',
                currentStep: 4,
                progress: 100,
                outputVideoIds: [vidId],
                stageMessage: `${mergedLabel} และบันทึกลงคลังเรียบร้อย!`,
              });
              this.store.logHistory(
                'generation',
                `Generated AI video (${browserEngine === 'meta_ai' ? 'Meta.ai' : 'Google Flow'}${(result.mergedClipCount || 1) >= 2 ? ` • ${result.mergedClipCount}x${job.sceneDurationSec || 10}s merged` : ''})`,
                videoItem.title,
                'ok',
              );
              this.emit({
                type: 'toast',
                payload: {
                  message: `✅ ${mergedLabel} "${videoItem.title.slice(0, 34)}" เก็บลงคลังแล้ว!`,
                  tone: 'ok',
                },
              });
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              const cancelled =
                this.cancelledJobs.has(job.id) ||
                /ยกเลิกการสร้างวิดีโอ|Object has been destroyed|WebContents was destroyed/i.test(msg);
              updateJob({
                status: cancelled ? 'cancelled' : 'failed',
                errorMessage: cancelled ? null : msg,
                stageMessage: cancelled ? 'ยกเลิกแล้ว' : `ล้มเหลว: ${msg}`,
              });
              this.store.logHistory(
                'generation',
                cancelled ? 'Cancelled AI generation' : 'AI browser generation failed',
                msg,
                cancelled ? 'ok' : 'error',
              );
              if (!cancelled) {
                this.emit({ type: 'toast', payload: { message: `⚠️ ${msg}`, tone: 'error' } });
              }
            } finally {
              this.cancelledJobs.delete(job.id);
              for (const tmpPath of [overlayPngPath, watermarkPngPath]) {
                try {
                  if (tmpPath && fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
                } catch {
                  // ignore
                }
              }
            }
          });

          return this.store.getState().generations.find((g) => g.id === job.id);
        }

        // Real Local FFmpeg Motion Showcase Video Synthesis (supports multi-clip continuous stitching too!)
        try {
          const producedIds: string[] = [];
          const prodImgs = product?.images?.length ? product.images : [];
          const primaryImage = prodImgs.length ? prodImgs[product?.mainImageIndex || 0] || prodImgs[0] : null;
          const localSceneCount = Math.max(1, Math.min(4, job.sceneCount || 2));
          const localSceneDur = Math.max(5, Math.min(15, job.sceneDurationSec || 10));

          for (let idx = 0; idx < job.count; idx++) {
            const vidId = newId('vid');
            let finalFilePath = '';
            let finalPosterPath: string | null = null;
            let finalInfo = { durationSec: job.durationSec, width: 720, height: 1280, fileSizeBytes: 0 };

            if (localSceneCount >= 2) {
              const partPaths: string[] = [];
              try {
                for (let sIdx = 0; sIdx < localSceneCount; sIdx++) {
                  this.emit({
                    type: 'job-progress',
                    payload: {
                      id: job.id,
                      progress: Math.round(((sIdx + 0.4) / (localSceneCount + 0.5)) * 88),
                      stageMessage: `กำลังเรนเดอร์คลิปต่อเนื่อง ${sIdx + 1}/${localSceneCount} (${localSceneDur} วิ) ด้วย FFmpeg...`,
                    },
                  });
                  const sceneImg = prodImgs.length > 0 ? prodImgs[( (product?.mainImageIndex || 0) + sIdx ) % prodImgs.length] : primaryImage;
                  const partRender = await synthesizeLocalShowcaseVideo(this.store, {
                    outputId: `${vidId}_part${sIdx + 1}`,
                    aspectRatio: job.aspectRatio,
                    durationSec: localSceneDur,
                    imagePath: sceneImg,
                    overlayPngPath: sIdx === 0 ? overlayPngPath : null,
                    watermark: null,
                    watermarkPngPath: null,
                  });
                  partPaths.push(partRender.filePath);
                }

                this.emit({
                  type: 'job-progress',
                  payload: {
                    id: job.id,
                    progress: 92,
                    stageMessage: `กำลังรวม ${localSceneCount} คลิปต่อเนื่องเข้าเป็นวิดีโอเดียวด้วย FFmpeg...`,
                  },
                });
                const merged = await concatVideoClips(this.store, partPaths, vidId);
                finalFilePath = merged.filePath;
                finalInfo = merged.info;

                if (watermark && watermarkPngPath) {
                  try {
                    const burned = await burnWatermarkOnVideo(this.store, finalFilePath, watermark, watermarkPngPath, vidId);
                    finalFilePath = burned.filePath;
                    finalInfo = burned.info;
                  } catch {
                    // keep merged clip if watermark burn fails
                  }
                }
                finalPosterPath = await extractPosterFrame(this.store, finalFilePath, vidId);
              } finally {
                for (const pFile of partPaths) {
                  try {
                    if (pFile && pFile !== finalFilePath && fs.existsSync(pFile)) fs.unlinkSync(pFile);
                  } catch {
                    // ignore
                  }
                }
              }
            } else {
              this.emit({
                type: 'job-progress',
                payload: {
                  id: job.id,
                  progress: Math.round(((idx + 0.3) / job.count) * 90),
                  stageMessage: `Rendering clip ${idx + 1}/${job.count} with FFmpeg...`,
                },
              });
              const rendered = await synthesizeLocalShowcaseVideo(this.store, {
                outputId: vidId,
                aspectRatio: job.aspectRatio,
                durationSec: localSceneDur,
                imagePath: primaryImage,
                overlayPngPath,
                watermark,
                watermarkPngPath,
              });
              finalFilePath = rendered.filePath;
              finalPosterPath = rendered.posterPath;
              finalInfo = rendered.info;
            }

            const videoItem: VideoItem = {
              id: vidId,
              title:
                job.count > 1
                  ? `${product?.shortName || job.hookText || 'Studio Clip'} #${idx + 1}`
                  : `${product?.shortName || job.hookText || 'Studio Clip'}`,
              productId: product?.id ?? null,
              generationId: job.id,
              accountId: videoAccountId || null,
              provider: 'local_motion',
              filePath: finalFilePath,
              originalFilePath: finalFilePath,
              posterPath: finalPosterPath,
              durationSec: finalInfo.durationSec,
              width: finalInfo.width,
              height: finalInfo.height,
              fileSizeBytes: finalInfo.fileSizeBytes,
              status: 'ready',
              watermarkAppliedId: watermark?.id ?? null,
              editSpec: null,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };

            producedIds.push(vidId);
            this.store.update((d) => {
              d.videos.unshift(videoItem);
            });
          }

          this.store.update((d) => {
            const g = d.generations.find((x) => x.id === job.id);
            if (g) {
              g.status = 'completed';
              g.currentStep = 4;
              g.progress = 100;
              g.outputVideoIds = producedIds;
              g.stageMessage = `Generated ${producedIds.length} MP4 clip(s) into Video Library.`;
              g.updatedAt = new Date().toISOString();
            }
          });
          this.store.logHistory(
            'generation',
            `Rendered ${producedIds.length} showcase clip(s)`,
            product?.shortName || job.hookText,
            'ok',
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.store.update((d) => {
            const g = d.generations.find((x) => x.id === job.id);
            if (g) {
              g.status = 'failed';
              g.errorMessage = msg;
              g.stageMessage = 'Render failed';
              g.updatedAt = new Date().toISOString();
            }
          });
          this.store.logHistory('generation', 'Video synthesis failed', msg, 'error');
        }
        return this.store.getState().generations.find((g) => g.id === job.id);
      }

      case 'generations.cancel': {
        const id = String(p.id);
        this.cancelledJobs.add(id);
        abortAiBrowserJob(id);
        this.store.update((d) => {
          const g = d.generations.find((x) => x.id === id);
          if (g && (g.status === 'queued' || g.status === 'running')) {
            g.status = 'cancelled';
            g.stageMessage = 'ยกเลิกแล้ว';
            g.updatedAt = new Date().toISOString();
          }
        });
        return { ok: true };
      }

      case 'generations.delete': {
        const id = String(p.id);
        this.store.update((d) => {
          d.generations = d.generations.filter((x) => x.id !== id);
        });
        return { ok: true };
      }

      // ---------- VIDEOS & WATERMARK BURN / AI EDIT ----------
      case 'videos.list':
        return state.videos;

      case 'videos.importFromPicker': {
        if (!this.hooks.pickFiles) return [];
        const picked = await this.hooks.pickFiles('videos', true);
        const imported: VideoItem[] = [];
        for (const src of picked) {
          const dest = this.store.copyFileToMedia(src, 'videos', 'imp');
          const id = newId('vid');
          const info = await probeVideo(this.store, dest);
          const posterPath = await extractPosterFrame(this.store, dest, id);
          const item: VideoItem = {
            id,
            title: path.basename(src, path.extname(src)),
            productId: typeof p.productId === 'string' ? p.productId : null,
            generationId: null,
            filePath: dest,
            originalFilePath: dest,
            posterPath,
            durationSec: info.durationSec,
            width: info.width,
            height: info.height,
            fileSizeBytes: info.fileSizeBytes,
            status: 'ready',
            watermarkAppliedId: null,
            editSpec: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          imported.push(item);
          this.store.update((d) => {
            d.videos.unshift(item);
          });
        }
        if (imported.length) {
          this.store.logHistory('system', `Imported ${imported.length} video(s)`, imported.map((v) => v.title).join(', '));
        }
        return imported;
      }

      case 'videos.setStatus': {
        const id = String(p.id);
        const status = p.status as VideoStatus;
        this.store.update((d) => {
          const v = d.videos.find((x) => x.id === id);
          if (v) {
            v.status = status;
            v.updatedAt = new Date().toISOString();
          }
        });
        return state.videos.find((x) => x.id === id) || null;
      }

      case 'videos.delete': {
        const id = String(p.id);
        this.store.update((d) => {
          d.videos = d.videos.filter((x) => x.id !== id);
        });
        return { ok: true };
      }

      case 'videos.applyWatermark': {
        const videoId = String(p.videoId);
        const watermarkId = String(p.watermarkId);
        const wmPngDataUrl = String(p.watermarkPngDataUrl || '');
        const video = state.videos.find((v) => v.id === videoId);
        const wm = state.watermarks.find((w) => w.id === watermarkId);
        if (!video || !wm) throw new Error('Video or watermark preset not found');
        if (!wmPngDataUrl.startsWith('data:image/')) {
          throw new Error('Watermark overlay PNG data is required');
        }
        const wmPngPath = this.store.saveDataUrlToMedia(wmPngDataUrl, 'temp', 'wm');
        const source = video.originalFilePath && fs.existsSync(video.originalFilePath)
          ? video.originalFilePath
          : video.filePath;
        let result;
        try {
          result = await burnWatermarkOnVideo(this.store, source, wm, wmPngPath, video.id);
        } finally {
          try {
            if (fs.existsSync(wmPngPath)) fs.unlinkSync(wmPngPath);
          } catch {
            // ignore
          }
        }
        this.store.update((d) => {
          const target = d.videos.find((x) => x.id === videoId);
          if (target) {
            if (!target.originalFilePath) target.originalFilePath = target.filePath;
            target.filePath = result.filePath;
            target.posterPath = result.posterPath || target.posterPath;
            target.fileSizeBytes = result.info.fileSizeBytes;
            target.watermarkAppliedId = wm.id;
            target.status = 'edited';
            target.updatedAt = new Date().toISOString();
          }
        });
        this.store.logHistory('watermark', `Applied watermark "${wm.name}"`, video.title);
        return this.store.getState().videos.find((x) => x.id === videoId);
      }

      case 'videos.aiPlanEdit': {
        const videoId = String(p.videoId);
        const video = state.videos.find((v) => v.id === videoId);
        if (!video) throw new Error('Video not found');
        const product = state.products.find((x) => x.id === video.productId) || null;
        return planAiVideoEdit(this.store, {
          video,
          product,
          preferredFont: typeof p.preferredFont === 'string' ? p.preferredFont : 'auto',
          openRouterApiKey: typeof p.openRouterApiKey === 'string' ? p.openRouterApiKey : undefined,
        });
      }

      case 'videos.renderEdit': {
        const videoId = String(p.videoId);
        const spec = p.spec as EditSpec;
        const rawOverlays = (p.timedOverlays as Array<{ pngDataUrl: string; startSec: number; endSec: number }>) || [];
        const zoomMoments =
          (p.zoomMoments as Array<{ startSec: number; endSec: number; scale?: number }>) || [];
        const video = state.videos.find((v) => v.id === videoId);
        if (!video) throw new Error('Video not found');

        const source = video.originalFilePath && fs.existsSync(video.originalFilePath)
          ? video.originalFilePath
          : video.filePath;

        const savedOverlays = rawOverlays
          .filter((o) => o.pngDataUrl?.startsWith('data:image/'))
          .map((o, idx) => ({
            pngPath: this.store.saveDataUrlToMedia(o.pngDataUrl, 'temp', `sub_${idx}`),
            startSec: o.startSec,
            endSec: o.endSec,
          }));

        let result;
        try {
          result = await renderEditedVideo(
            this.store,
            source,
            video.id,
            spec,
            savedOverlays,
            zoomMoments,
          );
        } finally {
          for (const ov of savedOverlays) {
            try {
              if (ov.pngPath && fs.existsSync(ov.pngPath)) fs.unlinkSync(ov.pngPath);
            } catch {
              // ignore
            }
          }
        }
        this.store.update((d) => {
          const target = d.videos.find((x) => x.id === videoId);
          if (target) {
            if (!target.originalFilePath) target.originalFilePath = target.filePath;
            target.filePath = result.filePath;
            target.posterPath = result.posterPath || target.posterPath;
            target.durationSec = result.info.durationSec;
            target.fileSizeBytes = result.info.fileSizeBytes;
            target.editSpec = spec;
            target.status = 'edited';
            target.updatedAt = new Date().toISOString();
          }
        });
        this.store.logHistory(
          'edit',
          `Rendered edited video`,
          `${video.title} (${spec.subtitles.length} subtitles, ${spec.sfxCues.length} SFX)`,
        );
        return this.store.getState().videos.find((x) => x.id === videoId);
      }

      case 'videos.revertEdit': {
        const videoId = String(p.videoId);
        this.store.update((d) => {
          const v = d.videos.find((x) => x.id === videoId);
          if (v && v.originalFilePath && fs.existsSync(v.originalFilePath)) {
            v.filePath = v.originalFilePath;
            v.editSpec = null;
            v.watermarkAppliedId = null;
            v.status = 'ready';
            v.updatedAt = new Date().toISOString();
          }
        });
        this.store.logHistory('edit', 'Reverted video to original', videoId);
        return this.store.getState().videos.find((x) => x.id === videoId);
      }

      // ---------- POSTING & PHONE ADB ----------
      case 'posts.list':
        return state.posts;

      case 'posts.generateCaption': {
        const platform = (p.platform as PostPlatform) || 'tiktok';
        const product = state.products.find((x) => x.id === p.productId) || null;
        const video = state.videos.find((x) => x.id === p.videoId) || null;
        return generatePlatformCaption(
          state.settings.llm,
          platform,
          product,
          String(p.videoTitle || video?.title || 'Product Clip'),
        );
      }

      case 'posts.create': {
        const now = new Date().toISOString();
        const platform = (p.platform as PostPlatform) || 'tiktok';
        const videoId = typeof p.videoId === 'string' && p.videoId ? p.videoId : null;
        const vid = videoId ? state.videos.find((v) => v.id === videoId) || null : null;
        const resolvedProductId =
          (typeof p.productId === 'string' && p.productId) || vid?.productId || null;
        const prod = resolvedProductId
          ? state.products.find((pr) => pr.id === resolvedProductId) || null
          : null;

        const rawTitle = String(p.title || prod?.name || vid?.title || 'Affiliate Post');
        let resolvedCaption = String(p.caption || '').trim();
        let resolvedHashtags = normalizeHashtags(Array.isArray(p.hashtags) ? p.hashtags.map(String) : []);
        const resolvedLink =
          String(p.affiliateLink || '').trim() || prod?.affiliateUrl || '';
        let resolvedFirstComment = String(p.firstComment || '').trim();

        // Guarantee complete caption + hashtags tied strictly to THIS video's exact product!
        if (!resolvedCaption || resolvedHashtags.length === 0) {
          const gen = await generatePlatformCaption(state.settings.llm, platform, prod, rawTitle);
          if (!resolvedCaption) resolvedCaption = gen.caption;
          if (resolvedHashtags.length === 0) resolvedHashtags = normalizeHashtags(gen.hashtags);
          if (!resolvedFirstComment) resolvedFirstComment = gen.firstComment;
        }

        const post: PostItem = {
          id: newId('post'),
          platform,
          accountId: typeof p.accountId === 'string' ? p.accountId : null,
          videoId,
          productId: resolvedProductId,
          title: rawTitle,
          caption: resolvedCaption,
          hashtags: resolvedHashtags,
          affiliateLink: resolvedLink,
          firstComment: resolvedFirstComment,
          pinBasket: p.pinBasket !== undefined ? Boolean(p.pinBasket) : undefined,
          autoSound: p.autoSound !== undefined ? Boolean(p.autoSound) : undefined,
          aiLabel: p.aiLabel !== undefined ? Boolean(p.aiLabel) : true,
          linkPlacement: (p.linkPlacement as PostItem['linkPlacement']) || undefined,
          adbDeviceSerial: typeof p.adbDeviceSerial === 'string' ? p.adbDeviceSerial : null,
          shopeePublishMode:
            p.shopeePublishMode === 'browser' || p.shopeePublishMode === 'adb'
              ? (p.shopeePublishMode as ShopeePublishMode)
              : undefined,
          adbSteps: [],
          scheduledAt: typeof p.scheduledAt === 'string' && p.scheduledAt ? p.scheduledAt : null,
          status: (p.status as PostStatus) || (p.scheduledAt ? 'scheduled' : 'draft'),
          resultNote: null,
          createdAt: now,
          updatedAt: now,
        };
        this.store.update((d) => {
          d.posts.unshift(post);
        });
        this.store.logHistory('post', `Queued ${post.platform} post`, post.title);
        return post;
      }

      case 'posts.createBatch': {
        const platform = (p.platform as PostPlatform) || 'shopee';
        const accountId = typeof p.accountId === 'string' && p.accountId ? p.accountId : null;
        const defaultSerial =
          typeof p.adbDeviceSerial === 'string' && p.adbDeviceSerial ? p.adbDeviceSerial : null;
        const defaultShopeeMode: ShopeePublishMode | undefined =
          p.shopeePublishMode === 'browser' || p.shopeePublishMode === 'adb'
            ? (p.shopeePublishMode as ShopeePublishMode)
            : undefined;
        const autoGenerateCopy = p.autoGenerateCopy !== false;
        const rawItems = Array.isArray(p.items) ? (p.items as Array<Record<string, unknown>>) : [];
        const created: PostItem[] = [];

        for (const raw of rawItems) {
          const videoId = typeof raw.videoId === 'string' && raw.videoId ? raw.videoId : null;
          if (!videoId) continue;
          const vid = state.videos.find((v) => v.id === videoId) || null;
          if (!vid) continue;

          // Strictly match THIS clip's own product & affiliate link — never bleed across clips!
          const resolvedProductId =
            (typeof raw.productId === 'string' && raw.productId) || vid.productId || null;
          const prod = resolvedProductId
            ? state.products.find((pr) => pr.id === resolvedProductId) || null
            : null;

          const itemTitle = String(raw.title || prod?.name || vid.title || 'Affiliate Clip');
          const resolvedLink =
            String(raw.affiliateLink || '').trim() || prod?.affiliateUrl || '';
          let itemCaption = String(raw.caption || '').trim();
          let itemHashtags = normalizeHashtags(
            Array.isArray(raw.hashtags)
              ? raw.hashtags.map(String)
              : typeof raw.hashtagsText === 'string'
                ? raw.hashtagsText.split(/\s+/)
                : [],
          );
          let itemFirstComment = String(raw.firstComment || '').trim();

          if (autoGenerateCopy && (!itemCaption || itemHashtags.length === 0)) {
            const gen = await generatePlatformCaption(state.settings.llm, platform, prod, itemTitle);
            if (!itemCaption) itemCaption = gen.caption;
            if (itemHashtags.length === 0) itemHashtags = normalizeHashtags(gen.hashtags);
            if (!itemFirstComment) itemFirstComment = gen.firstComment;
          }

          const now = new Date().toISOString();
          const post: PostItem = {
            id: newId('post'),
            platform,
            accountId: (typeof raw.accountId === 'string' && raw.accountId) || accountId,
            videoId: vid.id,
            productId: resolvedProductId,
            title: itemTitle,
            caption: itemCaption || prod?.shortName || vid.title,
            hashtags: itemHashtags,
            affiliateLink: resolvedLink,
            firstComment: itemFirstComment,
            pinBasket: raw.pinBasket !== undefined ? Boolean(raw.pinBasket) : true,
            autoSound: raw.autoSound !== undefined ? Boolean(raw.autoSound) : true,
            aiLabel: raw.aiLabel !== undefined ? Boolean(raw.aiLabel) : true,
            linkPlacement: (raw.linkPlacement as PostItem['linkPlacement']) || 'comment',
            adbDeviceSerial:
              (typeof raw.adbDeviceSerial === 'string' && raw.adbDeviceSerial) || defaultSerial,
            shopeePublishMode:
              raw.shopeePublishMode === 'browser' || raw.shopeePublishMode === 'adb'
                ? (raw.shopeePublishMode as ShopeePublishMode)
                : defaultShopeeMode,
            adbSteps: [],
            scheduledAt: null,
            status: 'draft',
            resultNote: null,
            createdAt: now,
            updatedAt: now,
          };
          created.push(post);
        }

        if (created.length > 0) {
          this.store.update((d) => {
            // Insert batch preserving exact user queue order (newest batch at top, Clip #1..#N in order)
            d.posts = [...created, ...d.posts];
          });
          this.store.logHistory(
            'post',
            `Queued ${created.length} ${platform} clips`,
            created.map((c) => c.title).join(', ').slice(0, 140),
          );
        }
        return { ok: true, count: created.length, posts: created };
      }

      case 'posts.update': {
        const id = String(p.id);
        let updated: PostItem | null = null;
        this.store.update((d) => {
          const target = d.posts.find((x) => x.id === id);
          if (!target) return;
          if (p.caption !== undefined) target.caption = String(p.caption);
          if (p.hashtags !== undefined) {
            target.hashtags = normalizeHashtags(Array.isArray(p.hashtags) ? p.hashtags.map(String) : []);
          }
          if (p.affiliateLink !== undefined) target.affiliateLink = String(p.affiliateLink).trim();
          if (p.productId !== undefined) {
            target.productId = p.productId ? String(p.productId) : null;
            if (target.productId) {
              const np = d.products.find((pr) => pr.id === target.productId);
              if (np) target.title = np.name;
            }
          }
          if (p.aiLabel !== undefined) target.aiLabel = Boolean(p.aiLabel);
          if (p.accountId !== undefined) target.accountId = p.accountId ? String(p.accountId) : null;
          if (p.adbDeviceSerial !== undefined) {
            target.adbDeviceSerial = p.adbDeviceSerial ? String(p.adbDeviceSerial) : null;
          }
          if (p.shopeePublishMode === 'browser' || p.shopeePublishMode === 'adb') {
            target.shopeePublishMode = p.shopeePublishMode as ShopeePublishMode;
          }
          target.updatedAt = new Date().toISOString();
          updated = target;
        });
        return updated;
      }

      case 'posts.queueStatus':
        return { ...this.postQueue, pendingPostIds: [...this.postQueue.pendingPostIds] };

      case 'posts.stopQueue': {
        if (this.postQueue.running) {
          this.postQueue.cancelRequested = true;
          this.postQueue.pendingPostIds = [];
          this.postQueue.statusMessage =
            this.postQueue.cooldownRemainingSec > 0
              ? 'หยุดคิวทยอยโพสต์เรียบร้อยแล้ว'
              : 'กำลังหยุดคิวหลังจากจบคลิปที่กำลังโพสต์อยู่...';
          this.emitQueue();
        }
        return { ...this.postQueue, pendingPostIds: [...this.postQueue.pendingPostIds] };
      }

      case 'posts.startQueue': {
        const platform = (p.platform as PostPlatform) || 'shopee';
        const delayBetweenSec = Math.max(5, Math.min(600, Number(p.delayBetweenSec ?? 30)));
        const autoSubmit = p.autoSubmit !== false;
        const disableWhatsappShare =
          p.disableWhatsappShare !== undefined
            ? Boolean(p.disableWhatsappShare)
            : state.settings.disableShopeeWhatsappShare !== false;
        const adbDeviceSerial =
          typeof p.adbDeviceSerial === 'string' && p.adbDeviceSerial ? p.adbDeviceSerial : undefined;
        const shopeePublishMode: ShopeePublishMode | undefined =
          p.shopeePublishMode === 'browser' || p.shopeePublishMode === 'adb'
            ? (p.shopeePublishMode as ShopeePublishMode)
            : undefined;

        const requestedIds = Array.isArray(p.postIds) && p.postIds.length > 0
          ? p.postIds.map(String)
          : state.posts
              .filter(
                (x) =>
                  x.platform === platform &&
                  (x.status === 'draft' || x.status === 'scheduled' || x.status === 'failed'),
              )
              .map((x) => x.id);

        const validIds = requestedIds.filter((pid) => {
          const item = state.posts.find((x) => x.id === pid);
          return item && item.platform === platform && item.status !== 'published';
        });

        if (validIds.length === 0) {
          throw new Error('ไม่มีคลิปรอโพสต์ในคิวสำหรับแพลตฟอร์มนี้');
        }

        // If queue is ALREADY running -> NEVER race! Append new clips strictly to the tail of the queue!
        if (this.postQueue.running) {
          if (this.postQueue.platform !== platform) {
            throw new Error(
              `กำลังรันคิวโพสต์ ${this.postQueue.platform?.toUpperCase()} อยู่ กรุณารอคิวจบหรือกดหยุดคิวก่อน`,
            );
          }
          const existing = new Set([
            ...this.postQueue.pendingPostIds,
            ...(this.postQueue.currentPostId ? [this.postQueue.currentPostId] : []),
          ]);
          const appended = validIds.filter((vid) => !existing.has(vid));
          if (appended.length > 0) {
            this.postQueue.pendingPostIds.push(...appended);
            this.postQueue.total += appended.length;
            this.postQueue.cancelRequested = false;
            this.postQueue.statusMessage = `เพิ่ม ${appended.length} คลิปต่อท้ายคิวแล้ว (รอคิวอีก ${this.postQueue.pendingPostIds.length} คลิป)`;
            this.emitQueue();
          }
          return { ...this.postQueue, pendingPostIds: [...this.postQueue.pendingPostIds] };
        }

        this.postQueue = {
          running: true,
          cancelRequested: false,
          platform,
          adbDeviceSerial: adbDeviceSerial || null,
          total: validIds.length,
          completed: 0,
          failed: 0,
          currentPostId: null,
          currentPostTitle: null,
          pendingPostIds: [...validIds],
          delayBetweenSec,
          cooldownRemainingSec: 0,
          statusMessage: `เริ่มคิวทยอยโพสต์ ${validIds.length} คลิป (ทีละคลิป เว้นช่วง ${delayBetweenSec} วิ)...`,
        };
        this.emitQueue();

        void this.runPostQueueLoop({
          autoSubmit,
          disableWhatsappShare,
          adbDeviceSerial,
          shopeePublishMode,
        });
        return { ...this.postQueue, pendingPostIds: [...this.postQueue.pendingPostIds] };
      }

      case 'posts.publish': {
        const id = String(p.id);
        const post = state.posts.find((x) => x.id === id);
        if (!post) throw new Error('Post not found');
        if (this.postQueue.running && this.postQueue.platform === post.platform) {
          throw new Error(
            'กำลังรันคิวทยอยโพสต์อัตโนมัติอยู่ — ระบบป้องกันไม่ให้โพสต์แย่งกัน กรุณารอคิวจบหรือกด "หยุดคิว" ก่อน',
          );
        }
        const autoSubmit = p.autoSubmit !== false;
        const maxPostRetries = autoSubmit ? 2 : 0;
        const maxAttempts = 1 + maxPostRetries;
        let lastRes: PostItem | undefined;
        let lastFailTxt = '';
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          if (!this.store.getState().posts.some((x) => x.id === id)) break;
          lastRes = await this.executeSinglePostPublish(id, {
            autoSubmit,
            disableWhatsappShare:
              p.disableWhatsappShare !== undefined
                ? Boolean(p.disableWhatsappShare)
                : state.settings.disableShopeeWhatsappShare !== false,
            adbDeviceSerial:
              typeof p.adbDeviceSerial === 'string' && p.adbDeviceSerial ? p.adbDeviceSerial : undefined,
            shopeePublishMode:
              p.shopeePublishMode === 'browser' || p.shopeePublishMode === 'adb'
                ? (p.shopeePublishMode as ShopeePublishMode)
                : undefined,
            revealFile: p.revealFile !== false,
            resetAppFirst: attempt >= 2 && /HomeActivity|ยังไม่สามารถเข้าหน้าเลือกคลิป/.test(lastFailTxt),
          });
          if (lastRes?.status === 'published') break;
          const failTxt = lastRes?.resultNote || '';
          lastFailTxt = failTxt;
          if (/ไม่พบไฟล์วิดีโอในเครื่อง|สินค้าหมดสต็อก\/ถูกลบจาก Shopee แล้ว|ตรวจสอบแล้วไม่พบแพ็กเกจ|ไม่พบเมนู Live & Video|ยังไม่ได้ล็อกอิน Shopee Seller Centre|ยังไม่ได้เปิดบัญชีผู้ขาย/.test(failTxt)) break;
          if (/\[UNAVAILABLE_ON_SHOPEE\]/.test(failTxt)) {
            this.removeOutOfStockProduct(post.productId, 'สินค้าหมดสต็อก/ถูกเว้นหรือนำเข้าไม่ได้บน Shopee Video');
            break;
          }
          if (attempt < maxAttempts) {
            const retryIdx = attempt;
            const waitSec = 6;
            this.store.update((d) => {
              const target = d.posts.find((x) => x.id === id);
              if (target) {
                target.status = 'publishing';
                target.resultNote = `โพสต์ยังไม่สำเร็จ — พัก ${waitSec} วิ แล้วลองโพสต์ซ้ำอัตโนมัติ (ครั้งที่ ${retryIdx}/${maxPostRetries})...`;
                target.updatedAt = new Date().toISOString();
              }
            });
            await new Promise((r) => setTimeout(r, waitSec * 1000));
          }
        }
        return lastRes;
      }

      case 'links.refreshStatus':
        return { ...this.linkRefreshState };

      case 'links.refreshNow':
        return this.runLinkRefreshNow(false);

      case 'links.updateConfig': {
        const enabled = p.enabled !== undefined ? Boolean(p.enabled) : state.settings.autoRefreshLinksEnabled !== false;
        const intervalMin = Math.max(
          5,
          Math.min(240, Number(p.intervalMin ?? state.settings.autoRefreshLinksIntervalMin ?? 20)),
        );
        this.store.update((d) => {
          d.settings.autoRefreshLinksEnabled = enabled;
          d.settings.autoRefreshLinksIntervalMin = intervalMin;
        });
        this.scheduleLinkAutoRefresh();
        return { ...this.linkRefreshState };
      }

      // ---------- FULL END-TO-END AUTOMATION MODE ----------
      case 'automation.getState': {
        const config = this.getAutomationConfig();
        if (config.scheduleEnabled && !this.automationState.nextRunAt) {
          this.automationState.nextRunAt = this.computeNextAutomationRun(config);
        }
        return {
          config,
          state: {
            ...this.automationState,
            logs: [...this.automationState.logs],
            recentRuns: [...this.automationState.recentRuns],
          },
        };
      }

      case 'automation.saveConfig': {
        const incoming = (p.config || p) as Partial<AutomationConfig>;
        const prev = this.getAutomationConfig();
        const nextDaily = Array.isArray(incoming.dailyTimes)
          ? Array.from(new Set(incoming.dailyTimes.map(String).filter((t) => /^\d{2}:\d{2}$/.test(t)))).sort()
          : prev.dailyTimes;
        const nextPlatforms = Array.isArray(incoming.platforms)
          ? (incoming.platforms.filter((pl) => pl === 'shopee' || pl === 'tiktok' || pl === 'facebook') as PostPlatform[])
          : prev.platforms;

        const nextSceneCount = Math.max(1, Math.min(4, Number(incoming.sceneCount ?? prev.sceneCount ?? 2)));
        const nextSceneDurationSec = Math.max(5, Math.min(15, Number(incoming.sceneDurationSec ?? prev.sceneDurationSec ?? 10)));
        const merged: AutomationConfig = {
          ...prev,
          ...incoming,
          dailyTimes: nextDaily.length > 0 ? nextDaily : ['09:00', '13:00', '19:00'],
          platforms: nextPlatforms.length > 0 ? nextPlatforms : ['shopee'],
          clipsPerRun: Math.max(1, Math.min(20, Number(incoming.clipsPerRun ?? prev.clipsPerRun ?? 1))),
          sceneCount: nextSceneCount,
          sceneDurationSec: nextSceneDurationSec,
          durationSec: nextSceneCount * nextSceneDurationSec,
          intervalMinutes: Math.max(15, Math.min(1440, Number(incoming.intervalMinutes ?? prev.intervalMinutes ?? 120))),
          delayBetweenPostsSec: Math.max(10, Math.min(600, Number(incoming.delayBetweenPostsSec ?? prev.delayBetweenPostsSec ?? 40))),
          timeoutMinutes: Math.max(2, Math.min(20, Number(incoming.timeoutMinutes ?? prev.timeoutMinutes ?? 8))),
          platformAccountIds: {
            ...(prev.platformAccountIds || {}),
            ...(incoming.platformAccountIds || {}),
          },
        };

        this.store.update((d) => {
          d.settings.automation = merged;
        });
        this.automationState.nextRunAt = this.computeNextAutomationRun(merged);
        if (!this.automationState.running) {
          this.automationState.statusMessage = merged.scheduleEnabled
            ? `เปิดตาราง Automation อัตโนมัติแล้ว (${merged.scheduleMode === 'fixed_times' ? `เวลา ${merged.dailyTimes.join(', ')}` : `ทุก ${merged.intervalMinutes} นาที`})`
            : 'บันทึกการตั้งค่าโหมด Automation แล้ว';
        }
        this.emitAutomation();
        return {
          config: merged,
          state: {
            ...this.automationState,
            logs: [...this.automationState.logs],
            recentRuns: [...this.automationState.recentRuns],
          },
        };
      }

      case 'automation.runNow': {
        if (this.automationState.running) {
          throw new Error('โหมด Automation กำลังทำงานอยู่แล้ว กรุณารอให้จบรอบหรือกด "หยุด" ก่อน');
        }
        if (this.postQueue.running) {
          throw new Error('กำลังรันคิวทยอยโพสต์อยู่ กรุณารอให้คิวเสร็จก่อนเริ่ม Automation');
        }
        void this.runAutomationCycle('manual');
        return {
          config: this.getAutomationConfig(),
          state: {
            ...this.automationState,
            logs: [...this.automationState.logs],
            recentRuns: [...this.automationState.recentRuns],
          },
        };
      }

      case 'automation.stop': {
        if (this.automationState.running) {
          this.automationState.stopRequested = true;
          if (this.activeAutomationJobId) {
            this.cancelledJobs.add(this.activeAutomationJobId);
          }
          this.pushAutomationLog('⏹ ได้รับคำสั่งหยุด Automation — กำลังหยุดการทำงานอย่างปลอดภัย...');
        }
        return {
          config: this.getAutomationConfig(),
          state: {
            ...this.automationState,
            logs: [...this.automationState.logs],
            recentRuns: [...this.automationState.recentRuns],
          },
        };
      }

      case 'posts.delete': {
        const id = String(p.id);
        this.store.update((d) => {
          d.posts = d.posts.filter((x) => x.id !== id);
        });
        return { ok: true };
      }

      case 'posts.deleteMany': {
        const ids = Array.isArray(p.ids) ? new Set(p.ids.map(String)) : new Set<string>();
        this.store.update((d) => {
          d.posts = d.posts.filter((x) => !ids.has(x.id));
        });
        return { ok: true, deleted: ids.size };
      }

      case 'phone.devices':
        return listAdbDevices(this.store);

      case 'phone.bindAccount': {
        const acctId = typeof p.accountId === 'string' && p.accountId ? p.accountId : null;
        const serial = typeof p.serial === 'string' && p.serial ? p.serial : null;
        this.store.update((d) => {
          if (serial) {
            for (const a of d.accounts) {
              if (a.adbDeviceSerial === serial) a.adbDeviceSerial = null;
            }
          }
          if (acctId) {
            const target = d.accounts.find((a) => a.id === acctId);
            if (target) target.adbDeviceSerial = serial;
          }
        });
        return { ok: true };
      }

      case 'phone.test': {
        const serial = String(p.serial || '');
        if (!serial) throw new Error('Device serial is required');
        return inspectAdbDevice(this.store, serial);
      }

      case 'phone.screenshot': {
        const serial = String(p.serial || '');
        if (!serial) throw new Error('Device serial is required');
        return captureAdbScreenshot(this.store, serial);
      }

      case 'phone.toolsStatus':
        return getPhoneToolsStatus(this.store);

      case 'phone.installTools':
        return installPhoneTools(this.store, (msg) => {
          this.emit({ type: 'toast', payload: { message: msg, tone: 'info' } });
        });

      case 'phone.installKeyboard': {
        const serial = String(p.serial || '');
        if (!serial) throw new Error('Device serial is required');
        return installAdbKeyboardOnDevice(this.store, serial);
      }

      case 'phone.mirror': {
        const serial = String(p.serial || '');
        if (!serial) throw new Error('Device serial is required');
        return launchScrcpyMirror(this.store, serial);
      }

      // ---------- MCP ----------
      case 'mcp.status':
        return this.mcp.getStatus();

      case 'mcp.setEnabled':
        return this.mcp.setEnabled(Boolean(p.enabled));

      case 'mcp.rotateToken':
        return this.mcp.rotateToken();

      // ---------- HISTORY ----------
      case 'history.clear':
        this.store.update((d) => {
          d.history = [];
        });
        return { ok: true };

      default:
        throw new Error(`Unknown RPC method: ${method}`);
    }
  }

  private normalizeIncomingImages(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string' || !item.trim()) continue;
      if (item.startsWith('data:image/')) {
        out.push(this.store.saveDataUrlToMedia(item, 'images', 'prod'));
      } else {
        out.push(item);
      }
    }
    return out;
  }

  private async handleMcpTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const db = this.store.getState();
    switch (name) {
      case 'studio_overview':
        return {
          app: 'SellClip Studio',
          counts: {
            accounts: db.accounts.length,
            products: db.products.length,
            presenters: db.presenters.length,
            styles: db.styles.length,
            watermarks: db.watermarks.length,
            generations: db.generations.length,
            videos: db.videos.length,
            posts: db.posts.length,
          },
          activeLlmProvider: db.settings.llm.activeProvider,
          tools: await inspectSystemTools(this.store),
        };
      case 'list_products':
        return db.products.filter(
          (x) =>
            (!args.category || x.category === args.category) &&
            (!args.favoritesOnly || x.favorite),
        );
      case 'get_product':
        return db.products.find((x) => x.id === args.id) || null;
      case 'create_product':
        return this.dispatch('products.create', args);
      case 'list_market_products':
        return db.market.filter((x) => !args.category || x.category === args.category);
      case 'add_market_product':
        return this.dispatch('market.addToProducts', { id: args.marketId });
      case 'list_styles':
        return db.styles;
      case 'list_presenters':
        return db.presenters;
      case 'list_watermarks':
        return db.watermarks;
      case 'list_accounts':
        return db.accounts;
      case 'list_llm_providers':
        return {
          activeProvider: db.settings.llm.activeProvider,
          providers: Object.fromEntries(
            Object.entries(db.settings.llm.providers).map(([k, v]) => [
              k,
              { model: v.model, baseUrl: v.baseUrl, hasApiKey: Boolean(v.apiKey) },
            ]),
          ),
        };
      case 'list_generations':
        return db.generations;
      case 'get_generation':
        return db.generations.find((x) => x.id === args.id) || null;
      case 'create_generation':
        return this.dispatch('generations.create', { ...args, engine: 'local_motion' });
      case 'cancel_generation':
        return this.dispatch('generations.cancel', { id: args.id });
      case 'list_videos':
        return db.videos.filter((v) => !args.status || v.status === args.status);
      case 'set_video_status':
        return this.dispatch('videos.setStatus', args);
      case 'list_posts':
        return db.posts.filter((p) => !args.platform || p.platform === args.platform);
      case 'write_captions':
        return this.dispatch('posts.generateCaption', args);
      case 'create_post':
        return this.dispatch('posts.create', args);
      case 'publish_post':
        return this.dispatch('posts.publish', { id: args.id, revealFile: false });
      case 'list_history':
        return db.history.slice(0, Number(args.limit || 25));
      default:
        throw new Error(`Unknown MCP tool: ${name}`);
    }
  }

  /**
   * Executes a single post publish cleanly with strict per-clip metadata verification
   * (auto-repairs missing affiliate link / caption / hashtags strictly from THAT clip's paired product)
   * and per-device ADB mutex so posts NEVER collide.
   */
  private async executeSinglePostPublish(
    id: string,
    opts: {
      autoSubmit?: boolean;
      disableWhatsappShare?: boolean;
      adbDeviceSerial?: string;
      shopeePublishMode?: ShopeePublishMode;
      revealFile?: boolean;
      resetAppFirst?: boolean;
    },
  ): Promise<PostItem | undefined> {
    const state = this.store.getState();
    const post = state.posts.find((x) => x.id === id);
    if (!post) throw new Error('Post not found');

    const acct =
      state.accounts.find((a) => a.id === post.accountId) ||
      state.accounts.find((a) => a.platform === post.platform);
    const vid = state.videos.find((v) => v.id === post.videoId) || null;
    const resolvedProductId = post.productId || vid?.productId || null;
    const prod = resolvedProductId
      ? state.products.find((pr) => pr.id === resolvedProductId) || null
      : null;

    // Strictly verify & fill THIS clip's own freshest affiliateLink, caption, and hashtags before publishing
    const preferFreshProductLink =
      Boolean(prod?.affiliateUrl?.trim()) &&
      (!post.affiliateLink.trim() || Boolean(prod?.linkUpdatedAt));
    let verifiedLink =
      (preferFreshProductLink ? prod?.affiliateUrl?.trim() : post.affiliateLink.trim()) ||
      prod?.affiliateUrl?.trim() ||
      '';
    let verifiedCaption = post.caption.trim();
    let verifiedHashtags = normalizeHashtags(post.hashtags || []);
    let verifiedFirstComment = post.firstComment.trim();

    if (!verifiedCaption || verifiedHashtags.length === 0) {
      const gen = await generatePlatformCaption(
        state.settings.llm,
        post.platform,
        prod,
        post.title || vid?.title || 'Affiliate Clip',
      );
      if (!verifiedCaption) verifiedCaption = gen.caption;
      if (verifiedHashtags.length === 0) verifiedHashtags = normalizeHashtags(gen.hashtags);
      if (!verifiedFirstComment) verifiedFirstComment = gen.firstComment;
    }

    // Persist verified per-clip metadata onto the post record so UI matches what gets posted
    this.store.update((d) => {
      const target = d.posts.find((x) => x.id === id);
      if (target) {
        target.productId = resolvedProductId;
        target.affiliateLink = verifiedLink;
        target.caption = verifiedCaption;
        target.hashtags = verifiedHashtags;
        target.firstComment = verifiedFirstComment;
        target.updatedAt = new Date().toISOString();
      }
    });

    const fullCaption = [verifiedCaption, verifiedHashtags.join(' ')].filter(Boolean).join('\n');

    const effectiveShopeeMode: ShopeePublishMode =
      opts.shopeePublishMode ||
      post.shopeePublishMode ||
      state.settings.shopeePublishMode ||
      'adb';

    // 1A. Optional Shopee Video Browser Upload via Shopee Seller Centre
    if (post.platform === 'shopee' && effectiveShopeeMode === 'browser') {
      if (!vid || !fs.existsSync(vid.filePath)) {
        const errNote = 'ไม่พบไฟล์วิดีโอในเครื่องสำหรับอัปโหลดขึ้น Shopee Seller Centre';
        this.store.update((d) => {
          const target = d.posts.find((x) => x.id === id);
          if (target) {
            target.status = 'failed';
            target.shopeePublishMode = 'browser';
            target.resultNote = errNote;
            target.updatedAt = new Date().toISOString();
          }
        });
        return this.store.getState().posts.find((x) => x.id === id);
      }

      this.store.update((d) => {
        const target = d.posts.find((x) => x.id === id);
        if (target) {
          target.status = 'publishing';
          target.shopeePublishMode = 'browser';
          target.adbSteps = [];
          target.resultNote = 'กำลังเปิด Shopee Seller Centre (Browser Mode)...';
          target.updatedAt = new Date().toISOString();
        }
      });

      try {
        const res = await publishVideoViaBrowserSession({
          accountId: acct?.id || 'default',
          platform: 'shopee',
          videoFilePath: vid.filePath,
          captionText: fullCaption,
          affiliateLink: verifiedLink,
          productName: prod?.shortName || prod?.name || post.title,
          productId: prod?.externalProductId || undefined,
          aiLabel: post.aiLabel !== false,
          autoSubmit: opts.autoSubmit !== false,
          publishUrl: 'https://seller.shopee.co.th/',
          onStep: (stepMsg) => {
            this.store.update((d) => {
              const target = d.posts.find((x) => x.id === id);
              if (target) {
                target.adbSteps = [...(target.adbSteps || []), stepMsg];
                target.resultNote = stepMsg;
                target.updatedAt = new Date().toISOString();
              }
            });
          },
        });
        const ok = Boolean(res.opened && res.attachedFile);
        const note =
          res.summary ||
          (ok
            ? `เปิด Shopee Seller Centre แล้ว${res.attachedFile ? ' • แนบไฟล์วิดีโออัตโนมัติ' : ''}${res.filledCaption ? ' • กรอกแคปชัน+แฮชแท็กแล้ว' : ''}`
            : 'ไม่สามารถเปิดหรือแนบไฟล์วิดีโอใน Shopee Seller Centre ได้');
        this.store.update((d) => {
          const target = d.posts.find((x) => x.id === id);
          if (target) {
            target.status = ok ? 'published' : 'failed';
            target.shopeePublishMode = 'browser';
            target.adbSteps = res.steps || target.adbSteps || [];
            target.resultNote = note;
            target.updatedAt = new Date().toISOString();
          }
          if (ok) {
            const vTarget = d.videos.find((v) => v.id === vid.id);
            if (vTarget) vTarget.status = 'posted';
          }
        });
        this.store.logHistory('post', 'Shopee Video Browser (Seller Centre)', note, ok ? 'ok' : 'error');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.store.update((d) => {
          const target = d.posts.find((x) => x.id === id);
          if (target) {
            target.status = 'failed';
            target.shopeePublishMode = 'browser';
            target.resultNote = msg;
            target.updatedAt = new Date().toISOString();
          }
        });
        this.store.logHistory('post', 'Shopee browser post failed', msg, 'error');
      }
      return this.store.getState().posts.find((x) => x.id === id);
    }

    // 1B. Real Android ADB Posting for Shopee Video (Default)
    if (post.platform === 'shopee') {
      let targetSerial =
        opts.adbDeviceSerial || post.adbDeviceSerial || acct?.adbDeviceSerial || '';

      if (!targetSerial) {
        const scan = await listAdbDevices(this.store);
        const firstOnline = scan.devices.find((d) => d.state === 'device');
        if (firstOnline) targetSerial = firstOnline.serial;
      }

      if (!targetSerial) {
        const errNote =
          'ไม่พบมือถือ Android ที่เชื่อมต่อ USB — กรุณาเสียบสาย USB และผูกมือถือที่หน้า บัญชีของฉัน → แท็บมือถือ ก่อนกดโพสต์เลย';
        this.store.update((d) => {
          const target = d.posts.find((x) => x.id === id);
          if (target) {
            target.status = 'failed';
            target.resultNote = errNote;
            target.updatedAt = new Date().toISOString();
          }
        });
        return this.store.getState().posts.find((x) => x.id === id);
      }

      if (!vid || !fs.existsSync(vid.filePath)) {
        const errNote = 'ไม่พบไฟล์วิดีโอในเครื่องสำหรับส่งเข้ามือถือ';
        this.store.update((d) => {
          const target = d.posts.find((x) => x.id === id);
          if (target) {
            target.status = 'failed';
            target.resultNote = errNote;
            target.updatedAt = new Date().toISOString();
          }
        });
        return this.store.getState().posts.find((x) => x.id === id);
      }

      if (this.activeAdbSerials.has(targetSerial)) {
        throw new Error(
          `มือถือ ${targetSerial} กำลังดำเนินการโพสต์คลิปอื่นอยู่ กรุณารอให้เสร็จก่อนแล้วค่อยกดโพสต์ใหม่`,
        );
      }

      this.activeAdbSerials.add(targetSerial);
      this.store.update((d) => {
        const target = d.posts.find((x) => x.id === id);
        if (target) {
          target.status = 'publishing';
          target.adbDeviceSerial = targetSerial;
          target.adbSteps = [];
          target.resultNote = `กำลังส่งวิดีโอเข้ามือถือ ${targetSerial}...`;
          target.updatedAt = new Date().toISOString();
        }
      });

      try {
        // Pre-post Just-In-Time Shopee Link Auto-Healer:
        // Automatically repairs broken portal-redirect short links (affiliate.shopee.co.th/universal-link/...)
        // and legacy `product/0/<id>` links into REAL `s.shopee.co.th` + real-shopId URLs BEFORE touching the phone,
        // and immediately removes confirmed out-of-stock products without wasting retries!
        let fallbackProductUrl = '';
        if (verifiedLink) {
          const healRes = await healSingleShopeeAffiliateLink(
            this.store,
            acct?.id || null,
            verifiedLink,
            prod?.externalProductId,
          );
          if (healRes.outOfStock) {
            this.removeOutOfStockProduct(
              resolvedProductId,
              healRes.reason || 'สินค้าหมดสต็อก/ไม่พร้อมจำหน่ายบน Shopee',
            );
            const oosNote = `ยกเลิกการโพสต์เพราะสินค้าหมดสต็อก/ถูกลบจาก Shopee แล้ว (${healRes.reason || '฿-'}) [UNAVAILABLE_ON_SHOPEE]`;
            this.store.update((d) => {
              const target = d.posts.find((x) => x.id === id);
              if (target) {
                target.status = 'failed';
                target.resultNote = oosNote;
                target.updatedAt = new Date().toISOString();
              }
            });
            return this.store.getState().posts.find((x) => x.id === id);
          }
          if (healRes.canonicalProductUrl) {
            fallbackProductUrl = healRes.canonicalProductUrl;
          }
          if (healRes.healed && healRes.affiliateUrl) {
            verifiedLink = healRes.affiliateUrl;
            const nowIso = new Date().toISOString();
            this.store.update((d) => {
              const targetPost = d.posts.find((x) => x.id === id);
              if (targetPost) {
                targetPost.affiliateLink = verifiedLink;
                targetPost.updatedAt = nowIso;
              }
              if (resolvedProductId) {
                const targetProd = d.products.find((pr) => pr.id === resolvedProductId);
                if (targetProd) {
                  targetProd.affiliateUrl = verifiedLink;
                  if (healRes.itemId) targetProd.externalProductId = healRes.itemId;
                  if (healRes.livePrice && healRes.livePrice > 0) targetProd.price = healRes.livePrice;
                  targetProd.linkStatus = 'ok';
                  targetProd.linkUpdatedAt = nowIso;
                  targetProd.updatedAt = nowIso;
                }
              }
            });
          }
        }

        const res = await publishShopeeVideoViaAdb(this.store, {
          serial: targetSerial,
          videoFilePath: vid.filePath,
          caption: verifiedCaption,
          hashtags: verifiedHashtags,
          affiliateLink: verifiedLink,
          fallbackProductUrl: fallbackProductUrl || undefined,
          aiLabel: post.aiLabel !== false,
          disableWhatsappShare:
            opts.disableWhatsappShare !== undefined
              ? opts.disableWhatsappShare
              : state.settings.disableShopeeWhatsappShare !== false,
          autoSubmit: opts.autoSubmit !== false,
          resetAppFirst: opts.resetAppFirst,
          onStep: (stepMsg) => {
            this.store.update((d) => {
              const target = d.posts.find((x) => x.id === id);
              if (target) {
                target.adbSteps = [...(target.adbSteps || []), stepMsg];
                target.resultNote = stepMsg;
                target.updatedAt = new Date().toISOString();
              }
            });
          },
        });

        const expectedAutoSubmit = opts.autoSubmit !== false;
        const postActuallySucceeded = expectedAutoSubmit ? res.submitted : true;
        this.store.update((d) => {
          const target = d.posts.find((x) => x.id === id);
          if (target) {
            target.status = postActuallySucceeded ? 'published' : 'failed';
            target.adbSteps = res.steps;
            target.resultNote = res.summary;
            target.updatedAt = new Date().toISOString();
          }
          if (postActuallySucceeded) {
            const vTarget = d.videos.find((v) => v.id === vid.id);
            if (vTarget) vTarget.status = 'posted';
          }
        });
        this.store.logHistory(
          'post',
          `Shopee Video ADB (${targetSerial})`,
          res.summary,
          postActuallySucceeded ? 'ok' : 'error',
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.store.update((d) => {
          const target = d.posts.find((x) => x.id === id);
          if (target) {
            target.status = 'failed';
            target.resultNote = msg;
            target.updatedAt = new Date().toISOString();
          }
        });
        this.store.logHistory('post', 'Shopee ADB post failed', msg, 'error');
      } finally {
        this.activeAdbSerials.delete(targetSerial);
      }
      return this.store.getState().posts.find((x) => x.id === id);
    }

    // 2. TikTok / Facebook Automated Browser Upload Composer
    this.store.update((d) => {
      const target = d.posts.find((x) => x.id === id);
      if (target) {
        target.status = 'publishing';
        target.resultNote = `กำลังเปิดหน้าอัปโหลด ${post.platform.toUpperCase()}...`;
        target.updatedAt = new Date().toISOString();
      }
    });

    let resultNote = `Marked published at ${new Date().toLocaleTimeString()}.`;
    try {
      if (acct) {
        const res = await publishVideoViaBrowserSession({
          accountId: acct.id,
          platform: post.platform,
          videoFilePath: vid?.filePath || null,
          captionText: fullCaption,
          affiliateLink: verifiedLink,
        });
        if (res.opened) {
          resultNote = `เปิดหน้า ${post.platform.toUpperCase()} Studio แล้ว${res.attachedFile ? ' • แนบไฟล์วิดีโออัตโนมัติ' : ''}${res.filledCaption ? ' • กรอกแคปชัน+แฮชแท็กแล้ว' : ''}`;
        }
      } else if (vid && this.hooks.revealPath && opts.revealFile !== false) {
        await this.hooks.revealPath(vid.filePath);
      }

      this.store.update((d) => {
        const target = d.posts.find((x) => x.id === id);
        if (target) {
          target.status = 'published';
          target.resultNote = resultNote;
          target.updatedAt = new Date().toISOString();
        }
        if (vid) {
          const vTarget = d.videos.find((v) => v.id === vid.id);
          if (vTarget) vTarget.status = 'posted';
        }
      });
      this.store.logHistory('post', `Published to ${post.platform}`, post.title);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.store.update((d) => {
        const target = d.posts.find((x) => x.id === id);
        if (target) {
          target.status = 'failed';
          target.resultNote = msg;
          target.updatedAt = new Date().toISOString();
        }
      });
      this.store.logHistory('post', `Post to ${post.platform} failed`, msg, 'error');
    }
    return this.store.getState().posts.find((x) => x.id === id);
  }

  /**
   * Strictly sequential background queue runner:
   * posts ONE clip at a time, waits cooldown between clips so the previous upload finishes cleanly,
   * never races across devices, and keeps running even if the user navigates between pages!
   */
  private async runPostQueueLoop(opts: {
    autoSubmit: boolean;
    disableWhatsappShare?: boolean;
    adbDeviceSerial?: string;
    shopeePublishMode?: ShopeePublishMode;
  }): Promise<void> {
    try {
      while (this.postQueue.pendingPostIds.length > 0 && !this.postQueue.cancelRequested) {
        const nextId = this.postQueue.pendingPostIds.shift()!;
        const post = this.store.getState().posts.find((x) => x.id === nextId);
        if (!post || post.status === 'published') continue;

        const stepNum = this.postQueue.completed + this.postQueue.failed + 1;
        this.postQueue.currentPostId = nextId;
        this.postQueue.currentPostTitle = post.title;
        this.postQueue.cooldownRemainingSec = 0;
        this.postQueue.statusMessage = `🚀 กำลังทยอยโพสต์คิว ${stepNum}/${this.postQueue.total}: ${post.title}`;
        this.emitQueue();

        const maxPostRetries = 2;
        const maxPostAttempts = 1 + maxPostRetries;
        let publishedOk = false;
        let lastQFailTxt = '';

        for (let postTry = 1; postTry <= maxPostAttempts && !this.postQueue.cancelRequested; postTry++) {
          if (postTry > 1) {
            this.postQueue.statusMessage = `🔄 ลองโพสต์ซ้ำอัตโนมัติ (ครั้งที่ ${postTry - 1}/${maxPostRetries}) คิว ${stepNum}/${this.postQueue.total}: ${post.title}`;
            this.emitQueue();
          }
          let result: PostItem | undefined;
          try {
            result = await this.executeSinglePostPublish(nextId, {
              autoSubmit: opts.autoSubmit,
              disableWhatsappShare: opts.disableWhatsappShare,
              adbDeviceSerial: opts.adbDeviceSerial,
              shopeePublishMode: opts.shopeePublishMode,
              revealFile: false,
              resetAppFirst: postTry >= 2 && /HomeActivity|ยังไม่สามารถเข้าหน้าเลือกคลิป/.test(lastQFailTxt),
            });
          } catch {
            result = undefined;
          }

          if (result?.status === 'published') {
            publishedOk = true;
            break;
          }
          const qFailTxt = result?.resultNote || '';
          lastQFailTxt = qFailTxt;
          if (/ไม่พบไฟล์วิดีโอในเครื่อง|สินค้าหมดสต็อก\/ถูกลบจาก Shopee แล้ว|ตรวจสอบแล้วไม่พบแพ็กเกจ|ไม่พบเมนู Live & Video|ยังไม่ได้ล็อกอิน Shopee Seller Centre|ยังไม่ได้เปิดบัญชีผู้ขาย/.test(qFailTxt)) {
            break;
          }
          if (/\[UNAVAILABLE_ON_SHOPEE\]/.test(qFailTxt)) {
            this.removeOutOfStockProduct(post.productId, 'สินค้าหมดสต็อก/ถูกเว้นหรือนำเข้าไม่ได้บน Shopee Video (คิวโพสต์)');
            break;
          }
          if (postTry < maxPostAttempts && !this.postQueue.cancelRequested) {
            const waitSec = 6;
            for (let s = waitSec; s > 0 && !this.postQueue.cancelRequested; s--) {
              this.postQueue.statusMessage = `⏳ โพสต์ยังไม่สำเร็จ — พัก ${s} วิ ก่อนลองซ้ำครั้งที่ ${postTry}/${maxPostRetries}: ${post.title}`;
              this.emitQueue();
              await new Promise((r) => setTimeout(r, 1000));
            }
          }
        }

        if (publishedOk) {
          this.postQueue.completed += 1;
        } else {
          this.postQueue.failed += 1;
        }

        this.postQueue.currentPostId = null;
        this.postQueue.currentPostTitle = null;
        this.emitQueue();

        // Cooldown wait between clips so Shopee finishes uploading Clip #N cleanly before Clip #N+1 starts!
        if (this.postQueue.pendingPostIds.length > 0 && !this.postQueue.cancelRequested) {
          const waitSec = this.postQueue.delayBetweenSec;
          for (let sec = waitSec; sec > 0 && !this.postQueue.cancelRequested; sec--) {
            this.postQueue.cooldownRemainingSec = sec;
            this.postQueue.statusMessage = `⏳ พักรอคลิปก่อนหน้าอัปโหลดเสร็จ — เริ่มคิวถัดไปใน ${sec} วินาที (เหลือ ${this.postQueue.pendingPostIds.length} คลิป)`;
            this.emitQueue();
            await new Promise((r) => setTimeout(r, 1000));
          }
          this.postQueue.cooldownRemainingSec = 0;
        }
      }
    } finally {
      const summary = this.postQueue.cancelRequested
        ? `หยุดคิวแล้ว — สำเร็จ ${this.postQueue.completed} / ล้มเหลว ${this.postQueue.failed}`
        : `จบคิวทยอยโพสต์แล้ว — สำเร็จ ${this.postQueue.completed}/${this.postQueue.total}${this.postQueue.failed > 0 ? ` (ล้มเหลว ${this.postQueue.failed})` : ''}`;
      this.postQueue.running = false;
      this.postQueue.cancelRequested = false;
      this.postQueue.currentPostId = null;
      this.postQueue.currentPostTitle = null;
      this.postQueue.cooldownRemainingSec = 0;
      this.postQueue.statusMessage = summary;
      this.emitQueue();
      this.emit({ type: 'toast', payload: { message: summary, tone: this.postQueue.failed > 0 ? 'info' : 'ok' } });
      this.store.logHistory('post', 'Auto-Post Queue finished', summary, this.postQueue.failed > 0 ? 'error' : 'ok');
    }
  }

  /**
   * Full End-to-End Automation Pipeline:
   * 1. Randomly picks fresh products (avoiding recently posted items)
   * 2. Randomly picks presenter + style and generates real AI video (Meta.ai / Google Flow / Local FFmpeg)
   * 3. Creates 1:1 matched post with product-specific Thai caption, hashtags & freshest Affiliate link
   * 4. Uploads/publishes strictly sequentially to selected platform(s) (Shopee ADB / TikTok / Facebook)
   * 5. Waits cooldown between clips and schedules the next automatic run!
   */
  private async runAutomationCycle(trigger: 'manual' | 'scheduled'): Promise<void> {
    if (this.automationState.running) return;
    const cfg = this.getAutomationConfig();
    const startedAt = new Date().toISOString();
    let clipsAttempted = 0;
    let clipsPosted = 0;
    let clipsFailed = 0;

    this.automationState.running = true;
    this.automationState.stopRequested = false;
    this.automationState.trigger = trigger;
    this.automationState.phase = 'picking';
    this.automationState.currentClipIndex = 0;
    this.automationState.totalClips = cfg.clipsPerRun;
    this.automationState.currentProductName = null;
    this.automationState.currentPlatform = null;
    this.automationState.logs = [];
    this.pushAutomationLog(
      `⚡ เริ่มโหมด Automation (${trigger === 'scheduled' ? 'รันอัตโนมัติตามเวลา' : 'สั่งรันทันที'}) — เป้าหมาย ${cfg.platforms.map((x) => x.toUpperCase()).join(' + ')} (${cfg.clipsPerRun} คลิป)`,
    );

    try {
      // Clear any stale orphan queued jobs older than 12 minutes so old backlogs never stall Automation
      const staleCutoff = Date.now() - 12 * 60_000;
      for (const g of this.store.getState().generations) {
        if (g.status === 'queued' && new Date(g.createdAt).getTime() < staleCutoff) {
          this.cancelledJobs.add(g.id);
          abortAiBrowserJob(g.id);
          this.store.update((d) => {
            const target = d.generations.find((x) => x.id === g.id);
            if (target && target.status === 'queued') {
              target.status = 'cancelled';
              target.stageMessage = 'ล้างคิวค้างเก่าก่อนเริ่ม Automation';
              target.updatedAt = new Date().toISOString();
            }
          });
        }
      }

      const db = this.store.getState();

      // Stage 1: Smart Random Product Selection (NEVER include permanently blocked unavailable products!)
      const activeLibrary = db.products.filter(
        (pr) =>
          pr &&
          !isProductBlocked(db.blockedProductIds, pr.sourcePlatform, pr.externalProductId, pr.affiliateUrl),
      );
      let pool = activeLibrary.filter((pr) => {
        if (cfg.categoryFilter && cfg.categoryFilter !== 'ALL') {
          if (cfg.categoryFilter === BESTSELLER_1K_CATEGORY) {
            if (!isBestseller1k(pr)) return false;
          } else if (pr.category !== cfg.categoryFilter) {
            return false;
          }
        }
        if (cfg.productSource === 'match_platform') {
          const wantPlatforms = new Set<string>(cfg.platforms);
          if (wantPlatforms.has('shopee') && pr.sourcePlatform === 'shopee') return true;
          if (wantPlatforms.has('tiktok') && pr.sourcePlatform === 'tiktok') return true;
          if (wantPlatforms.has('facebook')) return true;
          return false;
        }
        if (cfg.productSource !== 'all' && pr.sourcePlatform !== cfg.productSource) {
          return false;
        }
        return true;
      });

      // Fallback to all non-blocked products if strict filter had zero matches
      if (pool.length === 0) {
        pool = [...activeLibrary];
      }

      // Exclude demo Unsplash seed products & links already marked expired/unimportable whenever real products exist!
      const isDemoSeedProduct = (pr: ProductItem) =>
        /^prod-demo/i.test(pr.id) ||
        (Array.isArray(pr.images) && pr.images.some((u) => /images\.unsplash\.com/i.test(u)));
      const realActivePool = pool.filter((pr) => !isDemoSeedProduct(pr) && pr.linkStatus !== 'expired');
      if (realActivePool.length > 0) {
        pool = realActivePool;
      } else {
        const nonExpired = pool.filter((pr) => pr.linkStatus !== 'expired');
        if (nonExpired.length > 0) pool = nonExpired;
      }

      // Strongly prefer products with a verified short Affiliate link (s.shopee.co.th / vt.tiktok.com)
      // over raw non-shortened links so Shopee Video always attaches & keeps the orange basket!
      const withShortAff = pool.filter(
        (pr) =>
          Boolean(pr.affiliateUrl?.trim()) &&
          /s\.shopee\.co\.th|shp\.ee|vt\.tiktok\.com|shop\.tiktok\.com/i.test(pr.affiliateUrl),
      );
      const withAff = pool.filter(
        (pr) =>
          Boolean(pr.affiliateUrl?.trim()) &&
          !/affiliate\.shopee\.co\.th\/offer\/product_offer/i.test(pr.affiliateUrl) &&
          !/shopee\.co\.th\/(?:product|opaanlp)\/0\//i.test(pr.affiliateUrl),
      );
      if (withShortAff.length >= cfg.clipsPerRun) pool = withShortAff;
      else if (withAff.length > 0) pool = withAff;

      if (pool.length === 0) {
        throw new Error('ไม่มีสินค้าในคลังสำหรับสุ่ม — กรุณาดึงสินค้าเข้าคลังสินค้าของฉันก่อนครับ');
      }

      // Avoid recently posted products first
      const recentlyPostedProductIds = new Set(
        db.posts
          .filter((po) => po.status === 'published' && po.productId)
          .slice(0, 12)
          .map((po) => po.productId!),
      );

      const shuffle = <T,>(arr: T[]): T[] => {
        const copy = [...arr];
        for (let i = copy.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy;
      };

      const freshPool = cfg.avoidRecentlyPosted
        ? shuffle(pool.filter((pr) => !recentlyPostedProductIds.has(pr.id)))
        : shuffle(pool);
      const fallbackPool = shuffle(pool.filter((pr) => recentlyPostedProductIds.has(pr.id)));
      const candidateQueue = [...freshPool, ...fallbackPool];

      // Pre-pick live stock check: verify EVERY candidate BEFORE generating AI video!
      // Confirmed out-of-stock / unavailable / excluded items are deleted immediately, blacklisted, and NEVER picked.
      // Strictly prefer live-verified (`checkedLive === true`) items so unverified timeouts never waste 4-min video gen!
      const pickedProducts: ProductItem[] = [];
      const unverifiedFallbacks: ProductItem[] = [];
      const maxChecks = Math.min(candidateQueue.length, Math.max(cfg.clipsPerRun * 6, 20));
      const shopeeAcctId =
        (cfg.platformAccountIds?.shopee
          ? db.accounts.find((a) => a.id === cfg.platformAccountIds.shopee)?.id
          : null) ||
        db.accounts.find((a) => a.platform === 'shopee')?.id ||
        null;
      const verifier = createAutomationStockVerifier(this.store, shopeeAcctId);
      let captchaWarned = false;
      let anyCheckedLive = false;
      let removedBeforePick = 0;
      let skippedUnverified = 0;

      try {
        for (let ci = 0; ci < maxChecks && pickedProducts.length < cfg.clipsPerRun; ci++) {
          if (this.automationState.stopRequested) break;
          const cand = candidateQueue[ci];
          this.automationState.statusMessage = `🔎 ตรวจสต็อกก่อนสุ่ม (${pickedProducts.length}/${cfg.clipsPerRun}): ${cand.shortName || cand.name.slice(0, 30)}...`;
          this.emitAutomation();

          const stockRes = await verifier.checkProduct(cand);
          if (stockRes.loginOrCaptcha && !captchaWarned) {
            captchaWarned = true;
            this.pushAutomationLog(
              '⚠️ บัญชี Shopee Affiliate ต้องเข้าสู่ระบบ/ยืนยันตัวตน — ข้ามการเช็กหน้า Offer ชั่วคราวและตรวจเฉพาะลิงก์ปกติ',
            );
          }

          if (stockRes.outOfStock) {
            removedBeforePick++;
            const removedLabel = this.removeOutOfStockProduct(
              cand.id,
              stockRes.reason || 'สินค้าหมดสต็อก/ไม่พร้อมจำหน่าย (ตรวจก่อนสุ่ม Automation)',
            );
            this.pushAutomationLog(
              `🗑️ หมดสต็อก/ถูกเว้น: ลบ & บล็อกถาวร "${removedLabel || cand.name.slice(0, 28)}" ออกจากคลังแล้ว — ไม่นำมาสุ่มและข้ามไปสินค้าถัดไป`,
            );
            continue;
          }

          const nowIso = new Date().toISOString();
          const hasLinkOrMetaUpdate = Boolean(
            stockRes.affiliateUrl ||
              (stockRes.livePrice && stockRes.livePrice > 0) ||
              stockRes.imageUrl ||
              (stockRes.checkedLive && stockRes.itemId),
          );
          if (hasLinkOrMetaUpdate) {
            this.store.update((d) => {
              const target = d.products.find((pr) => pr.id === cand.id);
              if (!target) return;
              if (stockRes.affiliateUrl && stockRes.affiliateUrl !== target.affiliateUrl) {
                target.affiliateUrl = stockRes.affiliateUrl;
              }
              if (stockRes.itemId && !target.externalProductId) {
                target.externalProductId = stockRes.itemId;
              }
              if (stockRes.livePrice && stockRes.livePrice > 0) {
                target.price = stockRes.livePrice;
              }
              if (stockRes.imageUrl && (!target.images || target.images.length === 0 || !target.images[0])) {
                target.images = [stockRes.imageUrl];
                target.mainImageIndex = 0;
              }
              if (stockRes.checkedLive) {
                const stillBroken =
                  target.sourcePlatform === 'shopee' &&
                  /affiliate\.shopee\.co\.th|shopee\.co\.th\/(?:product|opaanlp)\/0\//i.test(target.affiliateUrl || '');
                target.linkStatus = stillBroken ? 'unknown' : 'ok';
                target.linkUpdatedAt = nowIso;
              }
              target.updatedAt = nowIso;
            });
          }

          const latestProd = this.store.getState().products.find((pr) => pr.id === cand.id) || cand;
          if (stockRes.checkedLive) {
            anyCheckedLive = true;
            pickedProducts.push(latestProd);
            this.pushAutomationLog(
              `✅ สต็อกพร้อมขาย (${pickedProducts.length}/${cfg.clipsPerRun}): ${latestProd.shortName || latestProd.name.slice(0, 28)}`,
            );
          } else {
            skippedUnverified++;
            unverifiedFallbacks.push(latestProd);
            this.pushAutomationLog(
              `⏭️ ข้ามสินค้าที่ยังยืนยันสต็อกสดไม่สำเร็จ: ${latestProd.shortName || latestProd.name.slice(0, 28)} (กันเสียเวลาเจนคลิปฟรี)`,
            );
          }
        }
      } finally {
        verifier.close();
      }

      // Only fall back to unverified candidates if Shopee Affiliate verification was unavailable (CAPTCHA/no login)
      if (!this.automationState.stopRequested && pickedProducts.length < cfg.clipsPerRun && (captchaWarned || !anyCheckedLive)) {
        const needed = cfg.clipsPerRun - pickedProducts.length;
        const addedFallback = unverifiedFallbacks.slice(0, needed);
        pickedProducts.push(...addedFallback);
        if (addedFallback.length > 0) {
          this.pushAutomationLog(
            `ℹ️ ใช้รายการสำรอง ${addedFallback.length} ชิ้น เนื่องจากยังเช็กหน้า Shopee Offer สดไม่ได้ในรอบนี้`,
          );
        }
      } else if (skippedUnverified > 0 && pickedProducts.length > 0 && pickedProducts.length < cfg.clipsPerRun) {
        this.pushAutomationLog(
          `ℹ️ ใช้เฉพาะสินค้าที่ยืนยันสต็อกสดผ่าน ${pickedProducts.length} ชิ้น (ข้ามที่ยืนยันไม่ทัน ${skippedUnverified} ชิ้น)`,
        );
      }

      if (this.automationState.stopRequested) {
        return;
      }
      if (pickedProducts.length === 0) {
        throw new Error(
          removedBeforePick > 0
            ? `ไม่พบสินค้าที่พร้อมจำหน่ายสำหรับสุ่ม (ตรวจเจอของหมดสต็อกและลบออก ${removedBeforePick} ชิ้นแล้ว)`
            : 'ไม่พบสินค้าที่พร้อมจำหน่ายสำหรับสุ่มในรอบนี้',
        );
      }

      this.automationState.totalClips = pickedProducts.length;
      this.pushAutomationLog(
        `🎲 สุ่มเลือกสินค้าพร้อมขายได้ ${pickedProducts.length} รายการ${removedBeforePick > 0 ? ` (ตัดของหมดออก ${removedBeforePick} ชิ้น)` : ''}: ${pickedProducts.map((x) => x.shortName || x.name.slice(0, 24)).join(', ')}`,
      );

      // Process strictly 1 product -> generate clip -> publish -> cooldown -> next product!
      for (let i = 0; i < pickedProducts.length; i++) {
        if (this.automationState.stopRequested) break;
        const prod = pickedProducts[i];
        clipsAttempted++;
        this.automationState.currentClipIndex = i + 1;
        this.automationState.currentProductName = prod.name;
        this.automationState.phase = 'generating';

        const latestDb = this.store.getState();
        const chosenPresenter =
          cfg.presenterMode === 'none'
            ? null
            : cfg.presenterMode === 'pick' && cfg.presenterId
              ? latestDb.presenters.find((pr) => pr.id === cfg.presenterId) || null
              : latestDb.presenters.length > 0
                ? latestDb.presenters[Math.floor(Math.random() * latestDb.presenters.length)]
                : null;

        const prodDomain = classifyProductDomain(prod.name).domain;
        const suitableStyles = latestDb.styles.filter((st) => {
          // Never assign fashion try-on mirror style to non-fashion products (e.g. treadmill, gold bar, food!)
          if (st.category === 'fashion' && prodDomain !== 'fashion_sportswear') return false;
          // Keep gaming desk showcase focused on Game, Accessories, or IT/electronics products during random pick
          if (
            st.id === 'st-meta-gaming-showcase' &&
            prod.category !== 'Game' &&
            prod.category !== 'Accessories' &&
            prod.category !== 'อุปกรณ์อิเล็กทรอนิกส์และไอที'
          ) {
            return false;
          }
          return true;
        });
        const stylePool = suitableStyles.length > 0 ? suitableStyles : latestDb.styles;
        const chosenStyle =
          cfg.styleMode === 'pick' && cfg.styleId
            ? latestDb.styles.find((st) => st.id === cfg.styleId) || stylePool[0] || null
            : stylePool.length > 0
              ? stylePool[Math.floor(Math.random() * stylePool.length)]
              : null;

        const aiVideoAcct =
          cfg.videoAccountId ||
          latestDb.accounts.find((a) => a.platform === cfg.videoEngine)?.id ||
          null;
        const aiImageAcct =
          cfg.imageAccountId ||
          latestDb.accounts.find((a) => a.platform === cfg.imageEngine)?.id ||
          aiVideoAcct;

        this.pushAutomationLog(
          `🎬 [${i + 1}/${pickedProducts.length}] เริ่มสร้างวิดีโอสำหรับ "${prod.shortName || prod.name.slice(0, 32)}" (${cfg.videoEngine} • ${chosenPresenter ? chosenPresenter.name : 'ไม่ใช้พรีเซนเตอร์'} • ${chosenStyle?.nameTh || 'สไตล์อัตโนมัติ'})`,
        );

        let createdVideoId: string | null = null;
        const maxGenAttempts = 2;
        for (let genTry = 1; genTry <= maxGenAttempts; genTry++) {
          if (this.automationState.stopRequested) break;
          try {
            if (genTry > 1) {
              this.pushAutomationLog(
                `🔄 [${i + 1}/${pickedProducts.length}] ลองสร้างวิดีโอใหม่ให้อัตโนมัติ (ครั้งที่ ${genTry}/${maxGenAttempts})...`,
              );
            }
            const autoSceneCount = Math.max(1, Math.min(4, cfg.sceneCount ?? 2));
            const autoSceneDur = Math.max(5, Math.min(15, cfg.sceneDurationSec ?? 10));
            const genJob = (await this.dispatch('generations.create', {
              productId: prod.id,
              presenterId: chosenPresenter?.id || null,
              styleId: chosenStyle?.id || null,
              watermarkId: cfg.watermarkId || null,
              accountId: aiVideoAcct,
              imageEngine: cfg.videoEngine === 'local_motion' ? 'none' : cfg.imageEngine,
              imageAccountId: aiImageAcct,
              videoAccountId: aiVideoAcct,
              engine: cfg.videoEngine,
              aspectRatio: cfg.aspectRatio,
              durationSec: autoSceneCount * autoSceneDur,
              sceneCount: autoSceneCount,
              sceneDurationSec: autoSceneDur,
              timeoutMinutes: cfg.timeoutMinutes,
              noLaugh: cfg.noLaugh,
              autoEdit: false,
              count: 1,
            })) as GenerationJob | undefined;

            if (!genJob?.id) {
              throw new Error('ไม่สามารถสร้างงานวิดีโอได้');
            }
            this.activeAutomationJobId = genJob.id;

            // Wait until generation completes (scaled by sceneCount for continuous 2x10s stitched clips!)
            const autoDeadlineMins = cfg.timeoutMinutes * autoSceneCount + 4;
            const deadline = Date.now() + autoDeadlineMins * 60_000;
            let lastStage = '';
            let finishedJob: GenerationJob | undefined = genJob;

            while (Date.now() < deadline) {
              finishedJob = this.store.getState().generations.find((g) => g.id === genJob.id);
              if (!finishedJob) break;
              if (finishedJob.stageMessage && finishedJob.stageMessage !== lastStage) {
                lastStage = finishedJob.stageMessage;
                this.automationState.statusMessage = `🎬 [${i + 1}/${pickedProducts.length}] ${finishedJob.stageMessage}`;
                this.emitAutomation();
              }
              if (
                finishedJob.status === 'completed' ||
                finishedJob.status === 'failed' ||
                finishedJob.status === 'cancelled'
              ) {
                break;
              }
              if (this.automationState.stopRequested) {
                await this.dispatch('generations.cancel', { id: genJob.id }).catch(() => {});
                break;
              }
              await new Promise((r) => setTimeout(r, 2500));
            }
            this.activeAutomationJobId = null;

            if (this.automationState.stopRequested) break;
            // If loop exited because of deadline while job is still queued/running, cancel & evict it immediately!
            if (finishedJob && (finishedJob.status === 'queued' || finishedJob.status === 'running')) {
              await this.dispatch('generations.cancel', { id: genJob.id }).catch(() => {});
              throw new Error(`หมดเวลารอคิวสร้างวิดีโอ (${autoDeadlineMins} นาที) — ระบบล้างคิวและลองใหม่ให้`);
            }
            if (!finishedJob || finishedJob.status !== 'completed' || !finishedJob.outputVideoIds?.length) {
              throw new Error(finishedJob?.errorMessage || 'สร้างวิดีโอไม่สำเร็จในรอบนี้');
            }
            createdVideoId = finishedJob.outputVideoIds[0];
            this.pushAutomationLog(`✓ [${i + 1}/${pickedProducts.length}] สร้างวิดีโอเสร็จแล้ว (${createdVideoId})`);
            break;
          } catch (err) {
            this.activeAutomationJobId = null;
            const errMsg = err instanceof Error ? err.message : String(err);
            if (genTry < maxGenAttempts && !this.automationState.stopRequested) {
              this.pushAutomationLog(
                `⚠️ [${i + 1}/${pickedProducts.length}] สร้างวิดีโอครั้งที่ ${genTry} ล้มเหลว (${errMsg}) — พัก 8 วิ แล้วลองใหม่อัตโนมัติ...`,
              );
              for (let s = 8; s > 0 && !this.automationState.stopRequested; s--) {
                this.automationState.statusMessage = `⏳ พัก ${s} วิ ก่อนลองสร้างคลิป #${i + 1} ใหม่...`;
                this.emitAutomation();
                await new Promise((r) => setTimeout(r, 1000));
              }
            } else {
              this.pushAutomationLog(
                `⚠️ [${i + 1}/${pickedProducts.length}] สร้างวิดีโอล้มเหลวหลังลอง ${genTry} ครั้ง: ${errMsg}`,
              );
            }
          }
        }

        if (this.automationState.stopRequested) break;
        if (!createdVideoId) {
          clipsFailed++;
          // Always breathe 10s between consecutive clips even after failure so Meta.ai session resets cleanly!
          if (i < pickedProducts.length - 1 && !this.automationState.stopRequested) {
            this.automationState.phase = 'cooldown';
            for (let sec = 10; sec > 0 && !this.automationState.stopRequested; sec--) {
              this.automationState.statusMessage = `⏳ พัก ${sec} วิ ก่อนเริ่มคลิปถัดไป (${i + 2}/${pickedProducts.length})...`;
              this.emitAutomation();
              await new Promise((r) => setTimeout(r, 1000));
            }
          }
          continue;
        }

        // Stage 3 & 4: Create 1:1 Post & Publish to each selected target platform sequentially (with 1x auto-retry)!
        let postedAnyPlatform = false;
        for (const plat of cfg.platforms) {
          if (this.automationState.stopRequested) break;
          this.automationState.phase = 'queuing';
          this.automationState.currentPlatform = plat;

          const curDb = this.store.getState();
          const freshProd = curDb.products.find((pr) => pr.id === prod.id) || prod;
          const platAcct =
            (cfg.platformAccountIds?.[plat]
              ? curDb.accounts.find((a) => a.id === cfg.platformAccountIds[plat])
              : null) ||
            curDb.accounts.find((a) => a.platform === plat) ||
            null;

          this.pushAutomationLog(
            `📝 [${i + 1}/${pickedProducts.length}] เขียนแคปชั่น+แฮชแท็ก+ลิงก์ Affiliate สำหรับ ${plat.toUpperCase()}...`,
          );

          const post = (await this.dispatch('posts.create', {
            platform: plat,
            accountId: platAcct?.id || null,
            videoId: createdVideoId,
            productId: freshProd.id,
            title: freshProd.name,
            affiliateLink: freshProd.affiliateUrl || '',
            aiLabel: cfg.aiLabel,
            pinBasket: true,
            autoSound: true,
            linkPlacement: 'comment',
            adbDeviceSerial: cfg.adbDeviceSerial || platAcct?.adbDeviceSerial || null,
            shopeePublishMode: plat === 'shopee' ? cfg.shopeePublishMode || 'adb' : undefined,
          })) as PostItem;

          this.automationState.phase = 'posting';
          let postPublished = false;
          let lastPostNote = '';
          const maxPostRetries = 2;
          const maxPostAttempts = 1 + maxPostRetries;

          for (let postTry = 1; postTry <= maxPostAttempts; postTry++) {
            if (this.automationState.stopRequested) break;
            if (postTry === 1) {
              this.pushAutomationLog(
                `🚀 [${i + 1}/${pickedProducts.length}] กำลังโพสต์ขึ้น ${plat.toUpperCase()} (${freshProd.shortName || freshProd.name.slice(0, 28)})...`,
              );
            } else {
              this.pushAutomationLog(
                `🔄 [${i + 1}/${pickedProducts.length}] ลองโพสต์ขึ้น ${plat.toUpperCase()} ซ้ำอัตโนมัติ (ครั้งที่ ${postTry - 1}/${maxPostRetries})...`,
              );
            }

            let pubRes: PostItem | undefined;
            let publishThrewErr = '';
            try {
              pubRes = await this.executeSinglePostPublish(post.id, {
                autoSubmit: cfg.autoSubmit,
                disableWhatsappShare: cfg.disableWhatsappShare,
                adbDeviceSerial: cfg.adbDeviceSerial || undefined,
                shopeePublishMode: plat === 'shopee' ? cfg.shopeePublishMode || 'adb' : undefined,
                revealFile: false,
                resetAppFirst: postTry >= 2 && /HomeActivity|ยังไม่สามารถเข้าหน้าเลือกคลิป/.test(lastPostNote),
              });
            } catch (pubErr) {
              publishThrewErr = pubErr instanceof Error ? pubErr.message : String(pubErr);
              pubRes = undefined;
            }

            if (pubRes?.status === 'published') {
              postPublished = true;
              postedAnyPlatform = true;
              this.pushAutomationLog(
                postTry === 1
                  ? `✅ [${i + 1}/${pickedProducts.length}] โพสต์ลง ${plat.toUpperCase()} สำเร็จ!`
                  : `✅ [${i + 1}/${pickedProducts.length}] โพสต์ลง ${plat.toUpperCase()} สำเร็จในรอบลองซ้ำครั้งที่ ${postTry - 1}/${maxPostRetries}!`,
              );
              break;
            }
            lastPostNote = pubRes?.resultNote || publishThrewErr || 'ไม่ทราบสาเหตุ';
            if (/ไม่พบไฟล์วิดีโอในเครื่อง|สินค้าหมดสต็อก\/ถูกลบจาก Shopee แล้ว|ตรวจสอบแล้วไม่พบแพ็กเกจ|ไม่พบเมนู Live & Video|ยังไม่ได้ล็อกอิน Shopee Seller Centre|ยังไม่ได้เปิดบัญชีผู้ขาย/.test(lastPostNote)) break;
            if (/\[UNAVAILABLE_ON_SHOPEE\]/.test(lastPostNote)) {
              const removedLabel = this.removeOutOfStockProduct(
                freshProd.id,
                'สินค้าหมดสต็อก/ถูกเว้นหรือนำเข้าไม่ได้บน Shopee Video (Automation)',
              );
              this.pushAutomationLog(
                `🗑️ [${i + 1}/${pickedProducts.length}] ลบสินค้าหมดสต็อก/นำเข้าไม่ได้ออกจากคลังอัตโนมัติแล้ว${removedLabel ? ` (${removedLabel})` : ''} — ข้ามไปสินค้าถัดไป`,
              );
              break;
            }

            if (postTry < maxPostAttempts && !this.automationState.stopRequested) {
              const retryNum = postTry;
              const waitSec = 6;
              this.pushAutomationLog(
                `⚠️ [${i + 1}/${pickedProducts.length}] โพสต์ไม่สำเร็จ (${lastPostNote}) — พัก ${waitSec} วิ แล้วลองซ้ำครั้งที่ ${retryNum}/${maxPostRetries}...`,
              );
              for (let s = waitSec; s > 0 && !this.automationState.stopRequested; s--) {
                this.automationState.statusMessage = `⏳ พัก ${s} วิ ก่อนลองโพสต์คลิป #${i + 1} ซ้ำ (ครั้งที่ ${retryNum}/${maxPostRetries})...`;
                this.emitAutomation();
                await new Promise((r) => setTimeout(r, 1000));
              }
            }
          }

          if (!postPublished && !this.automationState.stopRequested) {
            this.pushAutomationLog(
              `❌ [${i + 1}/${pickedProducts.length}] โพสต์ลง ${plat.toUpperCase()} ไม่สำเร็จหลังลองซ้ำครบ ${maxPostRetries} ครั้ง: ${lastPostNote}`,
            );
          }
        }

        if (postedAnyPlatform) clipsPosted++;
        else if (!this.automationState.stopRequested) clipsFailed++;

        // Cooldown before next clip in the same run (minimum 12s so phone upload + Meta.ai settle cleanly!)
        const nextDelaySec = Math.max(12, cfg.delayBetweenPostsSec || 12);
        if (i < pickedProducts.length - 1 && !this.automationState.stopRequested) {
          this.automationState.phase = 'cooldown';
          for (let sec = nextDelaySec; sec > 0 && !this.automationState.stopRequested; sec--) {
            this.automationState.statusMessage = `⏳ พักรอ ${sec} วิ ก่อนเริ่มสร้างและโพสต์คลิปถัดไป (${i + 2}/${pickedProducts.length})...`;
            this.emitAutomation();
            await new Promise((r) => setTimeout(r, 1000));
          }
        }
      }
    } catch (err) {
      clipsFailed++;
      this.pushAutomationLog(
        `❌ โหมด Automation ขัดข้อง: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      const finishedAt = new Date().toISOString();
      const summary = this.automationState.stopRequested
        ? `หยุด Automation แล้ว — โพสต์สำเร็จ ${clipsPosted}/${clipsAttempted} คลิป`
        : `จบรอบ Automation สำเร็จ ${clipsPosted}/${clipsAttempted} คลิป${clipsFailed > 0 ? ` (ล้มเหลว ${clipsFailed})` : ''}`;

      const runRec: AutomationRunSummary = {
        id: newId('auto'),
        trigger,
        startedAt,
        finishedAt,
        platforms: [...cfg.platforms],
        clipsAttempted,
        clipsPosted,
        clipsFailed,
        summary,
      };

      this.automationState.running = false;
      this.automationState.stopRequested = false;
      this.automationState.trigger = null;
      this.automationState.phase = 'idle';
      this.automationState.currentProductName = null;
      this.automationState.currentPlatform = null;
      this.automationState.lastRunAt = finishedAt;
      this.automationState.nextRunAt = this.computeNextAutomationRun(this.getAutomationConfig());
      this.automationState.recentRuns = [runRec, ...this.automationState.recentRuns].slice(0, 20);
      this.store.update((d) => {
        d.automationRuns = [...this.automationState.recentRuns];
      });
      this.pushAutomationLog(`🏁 ${summary}`);

      this.emit({
        type: 'toast',
        payload: { message: summary, tone: clipsFailed > 0 && clipsPosted === 0 ? 'error' : 'ok' },
      });
      this.store.logHistory(
        'post',
        `Automation (${trigger})`,
        summary,
        clipsFailed > 0 && clipsPosted === 0 ? 'error' : 'ok',
      );
    }
  }
}
