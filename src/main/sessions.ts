import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { PlatformId, ProductSourcePlatform } from '@shared/types';
import { parseImportedCatalogText } from '@shared/product-pull';
import type { StudioStore } from './store';
import { inspectSystemTools } from './media';

const execFileAsync = promisify(execFile);

export const PLATFORM_LOGIN_URLS: Record<
  PlatformId,
  { login: string; studio: string; showcase: string; label: string }
> = {
  google_flow: {
    login: 'https://labs.google/fx/tools/flow',
    studio: 'https://labs.google/fx/tools/flow',
    showcase: 'https://labs.google/fx/tools/flow',
    label: 'Google Flow (Veo)',
  },
  meta_ai: {
    login: 'https://www.meta.ai/',
    studio: 'https://www.meta.ai/',
    showcase: 'https://www.meta.ai/',
    label: 'Meta AI Studio',
  },
  tiktok: {
    login: 'https://www.tiktok.com/login',
    studio: 'https://www.tiktok.com/tiktokstudio/upload',
    showcase: 'https://affiliate.tiktok.com/product/manage',
    label: 'TikTok Showcase / Studio',
  },
  facebook: {
    login: 'https://www.facebook.com/login',
    studio: 'https://business.facebook.com/latest/reels_composer',
    showcase: 'https://business.facebook.com/commerce',
    label: 'Facebook Reels / Commerce',
  },
  shopee: {
    login: 'https://affiliate.shopee.co.th/',
    studio: 'https://affiliate.shopee.co.th/',
    showcase: 'https://affiliate.shopee.co.th/offer/product_offer',
    label: 'Shopee Affiliate TH',
  },
  lazada: {
    login: 'https://adsense.lazada.co.th/',
    studio: 'https://adsense.lazada.co.th/',
    showcase: 'https://adsense.lazada.co.th/index.htm#/product-offer',
    label: 'Lazada Affiliate TH',
  },
};

export interface AdbDevice {
  serial: string;
  state: string;
  model: string;
}

export async function listAdbDevices(store: StudioStore): Promise<{
  available: boolean;
  devices: AdbDevice[];
  message: string;
}> {
  const tools = await inspectSystemTools(store);
  if (!tools.adbPath) {
    return {
      available: false,
      devices: [],
      message: 'ADB not found on PATH. Install Android Platform Tools or set ADB path in Settings.',
    };
  }
  try {
    const { stdout } = await execFileAsync(tools.adbPath, ['devices', '-l'], { windowsHide: true });
    const lines = stdout.split(/\r?\n/).slice(1);
    const devices: AdbDevice[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(/\s+/);
      if (parts.length < 2) continue;
      const modelMatch = trimmed.match(/model:([^\s]+)/);
      devices.push({
        serial: parts[0],
        state: parts[1],
        model: modelMatch ? modelMatch[1].replace(/_/g, ' ') : parts[0],
      });
    }
    return {
      available: true,
      devices,
      message: devices.length
        ? `Found ${devices.length} Android device(s)`
        : 'No Android devices connected via USB.',
    };
  } catch (err) {
    return {
      available: false,
      devices: [],
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface PulledShowcaseItem {
  externalProductId: string;
  name: string;
  price: number;
  commissionRate: number;
  monthlySales?: number;
  soldLabel?: string;
  affiliateUrl: string;
  image: string;
}

export interface PullShowcaseCallbacks {
  onAutoImport?: (payload: {
    platform: ProductSourcePlatform;
    accountId: string;
    items: PulledShowcaseItem[];
    source: 'csv_intercept' | 'page_capture';
  }) => Promise<{ addedCount: number; updatedCount: number }>;
  onStatusMessage?: (message: string, tone?: 'ok' | 'info' | 'error') => void;
}

export interface SessionLauncher {
  openAccountWindow: (
    accountId: string,
    platform: PlatformId,
    mode: 'login' | 'studio' | 'showcase',
  ) => Promise<{ opened: boolean; url: string }>;
  clearAccountSession: (accountId: string) => Promise<{ cleared: boolean }>;
  pullShowcaseFromSession: (
    accountId: string,
    platform: PlatformId,
    callbacks?: PullShowcaseCallbacks,
  ) => Promise<{
    opened: boolean;
    url: string;
    interactiveAutoImport?: boolean;
    items: PulledShowcaseItem[];
  }>;
}

interface CatalogSnapshotEntry {
  itemId?: string;
  name: string;
  normTitle: string;
  imageUrl: string;
  price?: number;
  commissionRate?: number;
  monthlySales?: number;
  soldLabel?: string;
  affiliateUrl?: string;
}

interface CatalogSnapshot {
  byId: Record<string, CatalogSnapshotEntry>;
  cards: CatalogSnapshotEntry[];
}

function normalizeMatchText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[\[\]【】()（）.,!?/\\\-_:;"'`~|•…\s]+/g, '')
    .trim();
}

function tokenOverlapScore(a: string, b: string): number {
  const na = normalizeMatchText(a);
  const nb = normalizeMatchText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const minPrefix = Math.min(18, na.length, nb.length);
  if (minPrefix >= 8 && (na.includes(nb.slice(0, minPrefix)) || nb.includes(na.slice(0, minPrefix)))) {
    return 0.92;
  }
  // Character trigram Jaccard similarity works accurately on Thai strings without spaces
  const trigrams = (s: string): Set<string> => {
    const out = new Set<string>();
    if (s.length < 3) {
      out.add(s);
      return out;
    }
    for (let i = 0; i <= s.length - 3; i++) {
      out.add(s.slice(i, i + 3));
    }
    return out;
  };
  const ta = trigrams(na.slice(0, 64));
  const tb = trigrams(nb.slice(0, 64));
  let inter = 0;
  for (const g of ta) {
    if (tb.has(g)) inter++;
  }
  const union = ta.size + tb.size - inter;
  return union > 0 ? inter / union : 0;
}

function matchImageFromSnapshot(
  snapshot: CatalogSnapshot,
  externalProductId: string,
  name: string,
): CatalogSnapshotEntry | null {
  const cleanId = String(externalProductId || '').trim();
  if (cleanId) {
    if (snapshot.byId[cleanId]?.imageUrl) return snapshot.byId[cleanId];
    // Handle shopId.itemId format
    const tailId = cleanId.split('.').pop() || '';
    if (tailId && snapshot.byId[tailId]?.imageUrl) return snapshot.byId[tailId];
  }

  let best: CatalogSnapshotEntry | null = null;
  let bestScore = 0;
  for (const card of snapshot.cards || []) {
    if (!card?.imageUrl) continue;
    if (cleanId && card.itemId && (card.itemId === cleanId || card.itemId.endsWith(cleanId))) {
      return card;
    }
    const score = tokenOverlapScore(name, card.name);
    if (score > bestScore) {
      bestScore = score;
      best = card;
    }
  }
  return bestScore >= 0.36 ? best : null;
}

function isCsvDownloadTrigger(url: string, filename = ''): boolean {
  const u = String(url || '').toLowerCase();
  const f = String(filename || '').toLowerCase();
  return (
    /\.csv(\?|$)/i.test(u) ||
    /\.csv$/i.test(f) ||
    u.includes('/offer/csv/') ||
    u.includes('batch_get_offer_link') ||
    f.includes('batchproductlinks') ||
    f.includes('ลิงก์สินค้า')
  );
}

/**
 * Passive read-only harvester + floating SellClip Auto-Import toolbar injected into
 * the user's authenticated Electron Pull Catalog window.
 * Never alters platform network requests; only observes rendered product cards & JSON metadata
 * so silent Batch Get Link CSV imports automatically receive real product photos.
 */
const PULL_WINDOW_HELPER_SCRIPT = `(() => {
  if (window.__sellclipHelperInstalled) {
    if (typeof window.__sellclipScanNow === 'function') window.__sellclipScanNow();
    return;
  }
  window.__sellclipHelperInstalled = true;

  const catalog = (window.__sellclipCatalog = {
    byId: Object.create(null),
    cards: [],
  });

  function norm(s) {
    return String(s || '').toLowerCase().replace(/[\\[\\]【】()（）.,!?/\\\\\\-_:;"'\`~|•…\\s]+/g, '').trim();
  }

  function resolveShopeeImg(val) {
    const s = String(val || '').trim();
    if (!s) return '';
    if (/^https?:\\/\\//i.test(s)) return s;
    if (s.startsWith('//')) return 'https:' + s;
    if (/^[a-z0-9_-]{14,}$/i.test(s) && !s.includes(' ')) {
      return 'https://down-th.img.susercontent.com/file/' + s;
    }
    return '';
  }

  function upsertEntry(entry) {
    if (!entry || (!entry.name && !entry.itemId)) return;
    const img = resolveShopeeImg(entry.imageUrl);
    const id = entry.itemId ? String(entry.itemId).trim() : '';
    const name = String(entry.name || '').trim();
    const normTitle = norm(name);
    const clean = {
      itemId: id,
      name,
      normTitle,
      imageUrl: img,
      price: Number(entry.price || 0) || 0,
      commissionRate: Number(entry.commissionRate || 0) || 0,
      monthlySales: Number(entry.monthlySales || 0) || 0,
      soldLabel: String(entry.soldLabel || ''),
      affiliateUrl: String(entry.affiliateUrl || ''),
    };

    if (id) {
      const prev = catalog.byId[id];
      catalog.byId[id] = {
        ...prev,
        ...clean,
        imageUrl: clean.imageUrl || prev?.imageUrl || '',
        affiliateUrl: clean.affiliateUrl || prev?.affiliateUrl || '',
        name: clean.name || prev?.name || '',
      };
    }

    const idx = catalog.cards.findIndex(
      (c) => (id && c.itemId === id) || (normTitle && c.normTitle === normTitle),
    );
    if (idx >= 0) {
      const prev = catalog.cards[idx];
      catalog.cards[idx] = {
        ...prev,
        ...clean,
        itemId: clean.itemId || prev.itemId,
        imageUrl: clean.imageUrl || prev.imageUrl,
        affiliateUrl: clean.affiliateUrl || prev.affiliateUrl,
        price: clean.price || prev.price,
        commissionRate: clean.commissionRate || prev.commissionRate,
        monthlySales: clean.monthlySales || prev.monthlySales,
        soldLabel: clean.soldLabel || prev.soldLabel,
      };
    } else if (img || id) {
      catalog.cards.push(clean);
      if (catalog.cards.length > 400) catalog.cards.shift();
    }
  }

  function inspectJsonRecursive(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 7) return;
    if (Array.isArray(node)) {
      for (let i = 0; i < Math.min(node.length, 120); i++) {
        inspectJsonRecursive(node[i], depth + 1);
      }
      return;
    }
    const idVal = node.itemId ?? node.item_id ?? node.productId ?? node.product_id;
    const nameVal = node.productName ?? node.itemName ?? node.item_name ?? node.product_name ?? node.title;
    const imgVal =
      node.imageUrl ??
      node.image_url ??
      node.productImage ??
      node.cover ??
      node.image ??
      (Array.isArray(node.images) ? node.images[0] : '');

    if ((idVal || nameVal) && imgVal) {
      let priceVal = node.price ?? node.priceMin ?? node.price_min ?? node.minPrice ?? 0;
      if (typeof priceVal === 'string') priceVal = Number(priceVal.replace(/[^\\d.]/g, '')) || 0;
      // Shopee raw API prices sometimes arrive scaled by 100000
      if (priceVal > 5000000) priceVal = Math.round(priceVal / 100000);
      let commVal = node.commissionRate ?? node.commission_rate ?? node.sellerCommissionRate ?? 0;
      if (typeof commVal === 'string') commVal = Number(commVal.replace(/[^\\d.]/g, '')) || 0;
      if (commVal > 0 && commVal < 1) commVal = Math.round(commVal * 1000) / 10;
      const salesVal = Number(node.sales ?? node.sold ?? node.monthlySales ?? 0) || 0;
      const linkVal = node.offerLink ?? node.shortLink ?? node.affiliateUrl ?? node.productLink ?? '';
      upsertEntry({
        itemId: idVal ? String(idVal) : '',
        name: nameVal ? String(nameVal) : '',
        imageUrl: String(imgVal),
        price: priceVal,
        commissionRate: commVal,
        monthlySales: salesVal,
        affiliateUrl: String(linkVal),
      });
    }
    for (const k of Object.keys(node)) {
      if (typeof node[k] === 'object' && node[k] !== null) {
        inspectJsonRecursive(node[k], depth + 1);
      }
    }
  }

  // Passive read-only fetch observer
  try {
    const origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function (...args) {
        return origFetch.apply(this, args).then((res) => {
          try {
            const ct = res.headers?.get('content-type') || '';
            if (ct.includes('json')) {
              res.clone().json().then((data) => {
                inspectJsonRecursive(data, 0);
                updateBarCount();
              }).catch(() => {});
            }
          } catch {}
          return res;
        });
      };
    }
  } catch {}

  // Passive read-only XHR observer
  try {
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (...args) {
      this.addEventListener('load', function () {
        try {
          const ct = this.getResponseHeader('content-type') || '';
          if (ct.includes('json') && typeof this.responseText === 'string' && this.responseText.length < 4000000) {
            inspectJsonRecursive(JSON.parse(this.responseText), 0);
            updateBarCount();
          }
        } catch {}
      });
      return origSend.apply(this, args);
    };
  } catch {}

  function pickLargestProductImg(container) {
    const imgs = Array.from(container.querySelectorAll('img'));
    let best = '';
    let bestArea = 0;
    for (const img of imgs) {
      const src = img.currentSrc || img.src || img.getAttribute('data-src') || '';
      if (!src || !/^https?:\\/\\//i.test(src)) continue;
      if (/avatar|logo|icon|badge|flag|mall-tag/i.test(src) && (img.clientWidth || 0) < 65) continue;
      const w = Math.max(img.naturalWidth || 0, img.clientWidth || 0);
      const h = Math.max(img.naturalHeight || 0, img.clientHeight || 0);
      if (w < 60 || h < 60) continue;
      const area = w * h;
      if (area > bestArea) {
        bestArea = area;
        best = src;
      }
    }
    return best;
  }

  function scanDomCards() {
    const candidates = Array.from(
      document.querySelectorAll(
        '[class*="product-card"], [class*="ProductCard"], [class*="offer-card"], [class*="item-card"], [class*="card"], [class*="product"], tr, li',
      ),
    );
    for (const el of candidates) {
      if (el.id === 'sellclip-auto-bar' || el.closest?.('#sellclip-auto-bar')) continue;
      const text = (el.innerText || '').trim();
      if (text.length < 14 || text.length > 650) continue;
      // Must look like a single product card (contains currency or commission % or Get Link)
      if (!/(?:฿|THB|Comm Rate|ค่าคอม|sold|Get Link|รับลิงก์)/i.test(text)) continue;
      // Skip large wrapper containers that hold multiple cards
      if (el.querySelectorAll('button').length > 4) continue;
      const img = pickLargestProductImg(el);
      if (!img) continue;

      const lines = text
        .split('\\n')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      const titleLine = lines.find(
        (l) =>
          l.length >= 8 &&
          !/^(?:฿|THB|\\d+%\\s*OFF|EXTRA\\s*COMM|Comm\\s*Rate|Get\\s*Link|รับลิงก์|Mall|Preferred|ร้านแนะนำ|ขายแล้ว)/i.test(l) &&
          !/^[\\d,.\\s฿%]+$/.test(l),
      );
      if (!titleLine) continue;

      const priceMatch = text.match(/(?:฿|THB)\\s*([\\d,]+(?:\\.\\d+)?)/i);
      const comMatch = text.match(/(?:Comm\\s*Rate|ค่าคอม|คอม)\\s*[:\\s]*([\\d.]+)\\s*%/i) || text.match(/([\\d.]+)\\s*%/);
      const soldMatch = text.match(/([\\d.,]+\\s*(?:พัน|หมื่น|k)?\\+?\\s*sold|ขายแล้ว\\s*[\\d.,]+\\s*(?:พัน|หมื่น|k)?\\+?)/i);
      const href = el.querySelector('a[href]')?.href || '';
      const idMatch =
        el.getAttribute('data-item-id') ||
        href.match(/-i\\.\\d+\\.(\\d+)/)?.[1] ||
        href.match(/\\/(?:product|item)\\/(?:\\d+\\/)?(\\d{7,19})/)?.[1] ||
        '';

      upsertEntry({
        itemId: idMatch,
        name: titleLine.slice(0, 140),
        imageUrl: img,
        price: priceMatch ? Number(priceMatch[1].replace(/,/g, '')) : 0,
        commissionRate: comMatch ? Number(comMatch[1]) : 8,
        soldLabel: soldMatch ? soldMatch[1] : '',
        affiliateUrl: href && /^https?:\\/\\//i.test(href) ? href : '',
      });
    }
    updateBarCount();
  }

  function ensureBar() {
    if (!document.body || document.getElementById('sellclip-auto-bar')) return;
    const bar = document.createElement('div');
    bar.id = 'sellclip-auto-bar';
    bar.style.cssText = [
      'position:fixed',
      'top:10px',
      'left:50%',
      'transform:translateX(-50%)',
      'z-index:2147483647',
      'display:flex',
      'align-items:center',
      'gap:10px',
      'padding:8px 14px',
      'border-radius:999px',
      'background:rgba(15,23,42,0.94)',
      'color:#f8fafc',
      'border:1px solid rgba(20,184,166,0.55)',
      'box-shadow:0 10px 30px rgba(0,0,0,0.35)',
      'font-family:system-ui,-apple-system,sans-serif',
      'font-size:12px',
      'max-width:94vw',
      'backdrop-filter:blur(8px)',
    ].join(';');

    bar.innerHTML =
      '<span style="width:8px;height:8px;border-radius:999px;background:#10b981;flex:none;box-shadow:0 0 8px #10b981"></span>' +
      '<span id="sellclip-bar-msg" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:52vw">' +
      '<b>SellClip Auto-Import</b> — เลือกสินค้าแล้วกด <b>Batch Get Link → Get Link</b> ระบบนำเข้าอัตโนมัติพร้อมรูป (ไม่ต้องเซฟ CSV)' +
      '</span>' +
      '<button id="sellclip-pull-now-btn" style="cursor:pointer;border:none;border-radius:999px;padding:5px 12px;background:#0d9488;color:#fff;font-weight:700;font-size:12px;white-space:nowrap">' +
      '⚡ ดึงสินค้าหน้านี้เลย (0)' +
      '</button>' +
      '<button id="sellclip-bar-hide" title="ซ่อนแถบ" style="cursor:pointer;border:none;background:transparent;color:#94a3b8;font-size:15px;line-height:1;padding:0 4px">×</button>';

    document.body.appendChild(bar);
    const btn = document.getElementById('sellclip-pull-now-btn');
    if (btn) {
      btn.addEventListener('click', () => {
        scanDomCards();
        console.log('__SELLCLIP_ACTION__:PULL_PAGE_NOW');
      });
    }
    const hideBtn = document.getElementById('sellclip-bar-hide');
    if (hideBtn) {
      hideBtn.addEventListener('click', () => {
        bar.style.display = 'none';
      });
    }
  }

  function updateBarCount() {
    ensureBar();
    const btn = document.getElementById('sellclip-pull-now-btn');
    if (btn) {
      const count = catalog.cards.filter((c) => c.imageUrl && c.name).length;
      btn.textContent = '⚡ ดึงสินค้าหน้านี้เลย (' + count + ')';
    }
  }

  window.__sellclipToast = function (msg, isError) {
    ensureBar();
    const bar = document.getElementById('sellclip-auto-bar');
    const msgEl = document.getElementById('sellclip-bar-msg');
    if (bar) {
      bar.style.display = 'flex';
      bar.style.borderColor = isError ? '#f43f5e' : '#10b981';
    }
    if (msgEl) {
      msgEl.innerHTML = '<b>' + String(msg || '') + '</b>';
    }
  };

  window.__sellclipScanNow = scanDomCards;
  ensureBar();
  scanDomCards();
  setInterval(scanDomCards, 1500);
  window.addEventListener('scroll', () => {
    clearTimeout(window.__sellclipScrollTimer);
    window.__sellclipScrollTimer = setTimeout(scanDomCards, 450);
  }, { passive: true });
})();`;

export interface ElectronSessionLauncherOptions {
  store?: StudioStore;
  focusMainWindow?: () => void;
}

/**
 * Dynamically uses Electron BrowserWindow & isolated session partition `persist:sellclip-acct-<id>`
 * when running inside Electron, with silent zero-dialog CSV auto-import & live product image harvesting.
 */
export function createElectronSessionLauncher(
  options?: ElectronSessionLauncherOptions,
): SessionLauncher {
  const openWindows = new Map<string, unknown>();
  const hookedPartitions = new Set<string>();
  const activePullByPartition = new Map<
    string,
    {
      win: import('electron').BrowserWindow;
      platform: ProductSourcePlatform;
      accountId: string;
      callbacks?: PullShowcaseCallbacks;
      recentUrls: Map<string, number>;
    }
  >();

  async function cacheImageLocally(
    sess: import('electron').Session,
    imageUrl: string,
    refererUrl: string,
  ): Promise<string> {
    if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) return '';
    if (!options?.store) return imageUrl;
    try {
      const resp = await sess.fetch(imageUrl, {
        headers: {
          Referer: refererUrl,
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(7000),
      });
      if (!resp.ok) return imageUrl;
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('image')) return imageUrl;
      const arrayBuf = await resp.arrayBuffer();
      if (arrayBuf.byteLength < 800 || arrayBuf.byteLength > 8_000_000) return imageUrl;
      const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
      return options.store.saveBufferToMedia(Buffer.from(arrayBuf), 'images', ext, 'prod');
    } catch {
      return imageUrl;
    }
  }

  async function readCatalogSnapshot(win: import('electron').BrowserWindow): Promise<CatalogSnapshot> {
    if (win.isDestroyed()) return { byId: {}, cards: [] };
    try {
      const snap = (await win.webContents.executeJavaScript(
        `(() => {
          if (typeof window.__sellclipScanNow === 'function') window.__sellclipScanNow();
          return window.__sellclipCatalog || { byId: {}, cards: [] };
        })()`,
        true,
      )) as CatalogSnapshot;
      return snap && typeof snap === 'object' ? snap : { byId: {}, cards: [] };
    } catch {
      return { byId: {}, cards: [] };
    }
  }

  async function notifyPullWindow(
    win: import('electron').BrowserWindow,
    msg: string,
    isError = false,
  ): Promise<void> {
    if (win.isDestroyed()) return;
    try {
      await win.webContents.executeJavaScript(
        `if (typeof window.__sellclipToast === 'function') window.__sellclipToast(${JSON.stringify(msg)}, ${Boolean(isError)});`,
        true,
      );
    } catch {
      // ignore
    }
  }

  async function importCsvTextAutomatically(
    partition: string,
    sess: import('electron').Session,
    csvText: string,
  ): Promise<void> {
    const ctx = activePullByPartition.get(partition);
    if (!ctx) return;

    await notifyPullWindow(ctx.win, '⏳ กำลังนำเข้าสินค้าและดึงรูปภาพเข้าคลัง SellClip อัตโนมัติ...');
    const parsedRows = parseImportedCatalogText(csvText, ctx.platform);
    if (parsedRows.length === 0) {
      await notifyPullWindow(ctx.win, '⚠️ ไม่พบรายการสินค้าในไฟล์ที่ดึงมา', true);
      ctx.callbacks?.onStatusMessage?.('ไม่พบรายการสินค้าในข้อมูลที่ส่งมาจากแพลตฟอร์ม', 'error');
      return;
    }

    const snapshot = await readCatalogSnapshot(ctx.win);
    const referer =
      ctx.platform !== 'manual'
        ? PLATFORM_LOGIN_URLS[ctx.platform].showcase
        : 'https://affiliate.shopee.co.th/';

    // Match each CSV item with real product image captured from live page & cache locally in small batches
    const enriched: PulledShowcaseItem[] = [];
    const batchSize = 6;
    for (let i = 0; i < parsedRows.length; i += batchSize) {
      const chunk = parsedRows.slice(i, i + batchSize);
      const resolvedChunk = await Promise.all(
        chunk.map(async (row) => {
          const matched = matchImageFromSnapshot(snapshot, row.externalProductId, row.name);
          const rawImg = row.images[0] || matched?.imageUrl || '';
          const cachedImg = rawImg ? await cacheImageLocally(sess, rawImg, referer) : '';
          return {
            externalProductId: row.externalProductId || matched?.itemId || String(Date.now()).slice(-10),
            name: row.name || matched?.name || 'สินค้าใหม่',
            price: row.price || matched?.price || 0,
            commissionRate: row.commissionRate || matched?.commissionRate || 8,
            monthlySales: row.monthlySales || matched?.monthlySales || 0,
            soldLabel: row.soldLabel || matched?.soldLabel || '',
            affiliateUrl: row.affiliateUrl || matched?.affiliateUrl || '',
            image: cachedImg,
          };
        }),
      );
      enriched.push(...resolvedChunk);
    }

    if (ctx.callbacks?.onAutoImport) {
      const res = await ctx.callbacks.onAutoImport({
        platform: ctx.platform,
        accountId: ctx.accountId,
        items: enriched,
        source: 'csv_intercept',
      });
      const withPhotos = enriched.filter((x) => Boolean(x.image)).length;
      const summary = `✅ นำเข้าอัตโนมัติสำเร็จ ${enriched.length} รายการ (เพิ่มใหม่ ${res.addedCount} / อัปเดต ${res.updatedCount} • รูปครบ ${withPhotos}/${enriched.length})`;
      await notifyPullWindow(ctx.win, summary, false);
      ctx.callbacks.onStatusMessage?.(summary, 'ok');
      setTimeout(() => {
        options?.focusMainWindow?.();
      }, 650);
    }
  }

  async function handleSilentCsvUrl(
    partition: string,
    sess: import('electron').Session,
    csvUrl: string,
  ): Promise<void> {
    const ctx = activePullByPartition.get(partition);
    if (!ctx) return;
    const now = Date.now();
    const last = ctx.recentUrls.get(csvUrl) || 0;
    if (now - last < 4000) return;
    ctx.recentUrls.set(csvUrl, now);

    try {
      await notifyPullWindow(ctx.win, '⏳ กำลังดูดลิงก์ Affiliate จาก Shopee อัตโนมัติ (ไม่ต้องเซฟไฟล์)...');
      const resp = await sess.fetch(csvUrl, {
        headers: {
          Referer:
            ctx.platform !== 'manual'
              ? PLATFORM_LOGIN_URLS[ctx.platform].showcase
              : 'https://affiliate.shopee.co.th/',
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const csvText = await resp.text();
      await importCsvTextAutomatically(partition, sess, csvText);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await notifyPullWindow(ctx.win, `⚠️ ดูดลิงก์ไม่สำเร็จ: ${msg}`, true);
      ctx.callbacks?.onStatusMessage?.(`นำเข้าอัตโนมัติไม่สำเร็จ: ${msg}`, 'error');
    }
  }

  async function importVisiblePageNow(
    partition: string,
    sess: import('electron').Session,
  ): Promise<void> {
    const ctx = activePullByPartition.get(partition);
    if (!ctx) return;
    await notifyPullWindow(ctx.win, '⏳ กำลังดึงสินค้าทั้งหน้านี้พร้อมรูปภาพเข้าคลัง SellClip...');
    const snapshot = await readCatalogSnapshot(ctx.win);
    const validCards = (snapshot.cards || []).filter((c) => c.name && c.imageUrl).slice(0, 40);
    if (validCards.length === 0) {
      await notifyPullWindow(ctx.win, '⚠️ ยังไม่พบการ์ดสินค้าบนหน้านี้ ลองเลื่อนลงหรือรอหน้าโหลดเสร็จ', true);
      return;
    }

    const referer =
      ctx.platform !== 'manual'
        ? PLATFORM_LOGIN_URLS[ctx.platform].showcase
        : 'https://affiliate.shopee.co.th/';
    const items: PulledShowcaseItem[] = [];
    const batchSize = 6;
    for (let i = 0; i < validCards.length; i += batchSize) {
      const chunk = validCards.slice(i, i + batchSize);
      const done = await Promise.all(
        chunk.map(async (c, idx) => {
          const cachedImg = await cacheImageLocally(sess, c.imageUrl, referer);
          const itemId = c.itemId || String(Date.now() + i + idx).slice(-10);
          const fallbackUrl =
            ctx.platform === 'shopee' && c.itemId
              ? `https://shopee.co.th/product/0/${c.itemId}`
              : ctx.platform === 'tiktok' && c.itemId
                ? `https://shop.tiktok.com/view/product/${c.itemId}?region=TH`
                : c.affiliateUrl || referer;
          return {
            externalProductId: itemId,
            name: c.name,
            price: c.price || 0,
            commissionRate: c.commissionRate || 8,
            monthlySales: c.monthlySales || 0,
            soldLabel: c.soldLabel || '',
            affiliateUrl: c.affiliateUrl || fallbackUrl,
            image: cachedImg,
          };
        }),
      );
      items.push(...done);
    }

    if (ctx.callbacks?.onAutoImport) {
      const res = await ctx.callbacks.onAutoImport({
        platform: ctx.platform,
        accountId: ctx.accountId,
        items,
        source: 'page_capture',
      });
      const summary = `✅ ดึงจากหน้าเว็บสำเร็จ ${items.length} รายการ (เพิ่มใหม่ ${res.addedCount} / อัปเดต ${res.updatedCount} • พร้อมรูปทุกรายการ)`;
      await notifyPullWindow(ctx.win, summary, false);
      ctx.callbacks.onStatusMessage?.(summary, 'ok');
      setTimeout(() => {
        options?.focusMainWindow?.();
      }, 650);
    }
  }

  return {
    async openAccountWindow(accountId: string, platform: PlatformId, mode: 'login' | 'studio' | 'showcase') {
      const target = PLATFORM_LOGIN_URLS[platform];
      const url = mode === 'showcase' ? target.showcase : mode === 'studio' ? target.studio : target.login;

      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electron = require('electron') as typeof import('electron');
        const key = `${accountId}:${mode}`;
        const existing = openWindows.get(key) as import('electron').BrowserWindow | undefined;
        if (existing && !existing.isDestroyed()) {
          existing.focus();
          await existing.loadURL(url);
          return { opened: true, url };
        }

        const partition = `persist:sellclip-acct-${accountId}`;
        const win = new electron.BrowserWindow({
          width: 1180,
          height: 820,
          title: `SellClip Session — ${target.label}`,
          autoHideMenuBar: true,
          webPreferences: {
            partition,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            backgroundThrottling: false,
          },
        });
        openWindows.set(key, win);
        win.on('closed', () => openWindows.delete(key));
        await win.loadURL(url);
        return { opened: true, url };
      } catch {
        return { opened: false, url };
      }
    },

    async pullShowcaseFromSession(
      accountId: string,
      platform: PlatformId,
      callbacks?: PullShowcaseCallbacks,
    ) {
      const target = PLATFORM_LOGIN_URLS[platform];
      const url = target.showcase;
      const sourcePlatform: ProductSourcePlatform =
        platform === 'tiktok' || platform === 'shopee' || platform === 'lazada' || platform === 'facebook'
          ? platform
          : 'manual';

      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electron = require('electron') as typeof import('electron');
        const partition = `persist:sellclip-acct-${accountId}`;
        const sess = electron.session.fromPartition(partition);
        const key = `pull:${accountId}:${platform}`;

        let win = openWindows.get(key) as import('electron').BrowserWindow | undefined;
        const isReused = Boolean(win && !win.isDestroyed());

        if (!win || win.isDestroyed()) {
          win = new electron.BrowserWindow({
            width: 1260,
            height: 860,
            title: `SellClip Auto-Import — ${target.label}`,
            autoHideMenuBar: true,
            webPreferences: {
              partition,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
              backgroundThrottling: false,
            },
          });
          openWindows.set(key, win);
          win.on('closed', () => {
            openWindows.delete(key);
            const active = activePullByPartition.get(partition);
            if (active?.win === win) {
              activePullByPartition.delete(partition);
            }
          });
        }

        activePullByPartition.set(partition, {
          win,
          platform: sourcePlatform,
          accountId,
          callbacks,
          recentUrls: new Map(),
        });

        // Attach silent CSV download interceptor ONCE per partition (eliminates Windows Save As dialog!)
        if (!hookedPartitions.has(partition)) {
          hookedPartitions.add(partition);
          sess.on('will-download', (_evt, item, webContents) => {
            const dlUrl = item.getURL();
            const filename = item.getFilename();
            if (!isCsvDownloadTrigger(dlUrl, filename)) return;

            const ctx = activePullByPartition.get(partition);
            if (!ctx) return;

            const tempFile = path.join(
              os.tmpdir(),
              `sellclip-auto-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.csv`,
            );
            item.setSavePath(tempFile);

            // Close any blank white popup window Shopee spawned solely to trigger the CSV download
            if (webContents && webContents !== ctx.win.webContents) {
              const popupWin = electron.BrowserWindow.fromWebContents(webContents);
              if (popupWin && !popupWin.isDestroyed() && popupWin !== ctx.win) {
                setTimeout(() => {
                  if (!popupWin.isDestroyed()) popupWin.close();
                }, 250);
              }
            }

            item.once('done', (_doneEvt, state) => {
              if (state === 'completed' && fs.existsSync(tempFile)) {
                try {
                  const csvText = fs.readFileSync(tempFile, 'utf-8');
                  fs.unlinkSync(tempFile);
                  void importCsvTextAutomatically(partition, sess, csvText);
                } catch {
                  // ignore cleanup errors
                }
              }
            });
          });
        }

        if (!isReused) {
          // Intercept window.open(csvUrl) BEFORE any blank white popup window can even spawn!
          win.webContents.setWindowOpenHandler(({ url: openUrl }) => {
            if (isCsvDownloadTrigger(openUrl)) {
              void handleSilentCsvUrl(partition, sess, openUrl);
              return { action: 'deny' };
            }
            return { action: 'allow' };
          });

          // If Shopee opens an empty child window first and navigates it to CSV, intercept and close it
          win.webContents.on('did-create-window', (childWin) => {
            childWin.webContents.on('will-navigate', (navEvt, navUrl) => {
              if (isCsvDownloadTrigger(navUrl)) {
                navEvt.preventDefault();
                void handleSilentCsvUrl(partition, sess, navUrl);
                if (!childWin.isDestroyed()) childWin.close();
              }
            });
            // Auto-close blank download popups if they stay empty
            setTimeout(() => {
              try {
                if (
                  !childWin.isDestroyed() &&
                  (!childWin.webContents.getURL() ||
                    childWin.webContents.getURL() === 'about:blank' ||
                    isCsvDownloadTrigger(childWin.webContents.getURL()))
                ) {
                  childWin.close();
                }
              } catch {
                // ignore
              }
            }, 2500);
          });

          // Inject passive read-only harvester + floating SellClip Auto-Import pill
          const injectHelper = () => {
            if (win && !win.isDestroyed()) {
              void win.webContents.executeJavaScript(PULL_WINDOW_HELPER_SCRIPT, true).catch(() => {});
            }
          };
          win.webContents.on('dom-ready', injectHelper);
          win.webContents.on('did-finish-load', injectHelper);
          win.webContents.on('did-navigate-in-page', injectHelper);

          // Listen for floating 1-click "⚡ ดึงสินค้าหน้านี้เลย" button
          win.webContents.on('console-message', (_evt, _level, message) => {
            if (message === '__SELLCLIP_ACTION__:PULL_PAGE_NOW') {
              void importVisiblePageNow(partition, sess);
            }
          });

          await win.loadURL(url);
        } else {
          win.focus();
          if (!win.webContents.getURL().includes(new URL(url).hostname)) {
            await win.loadURL(url);
          } else {
            await win.webContents.executeJavaScript(PULL_WINDOW_HELPER_SCRIPT, true).catch(() => {});
          }
        }

        return {
          opened: true,
          url,
          interactiveAutoImport: true,
          items: [],
        };
      } catch {
        return { opened: false, url, items: [] };
      }
    },

    async clearAccountSession(accountId: string) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electron = require('electron') as typeof import('electron');
        const sess = electron.session.fromPartition(`persist:sellclip-acct-${accountId}`);
        await sess.clearStorageData();
        await sess.clearCache();
        return { cleared: true };
      } catch {
        return { cleared: false };
      }
    },
  };
}
