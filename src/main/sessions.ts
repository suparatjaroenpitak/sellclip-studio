import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { PlatformId, ProductSourcePlatform } from '@shared/types';
import {
  formatSoldLabel,
  isBestseller1k,
  mapPlatformCategoryToThai,
  parseImportedCatalogText,
  parseSalesNumber,
  resolveImportedCategory,
} from '@shared/product-pull';
import { fetchShopeeImagesByItemIds } from './link-refresher';
import type { StudioStore } from './store';
import { inspectSystemTools } from './media';
import { ensureSilentMediaDownloadInterceptor } from './ai-browser-gen';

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
  category?: string;
}

export interface ShopeeAutoPullOptions {
  pullType?: 'category' | 'keyword';
  categoryTab?: string;
  keyword?: string;
  sortBy?: 'sales' | 'commission';
  limit?: number;
  speed?: 'slow' | 'normal' | 'fast';
  fetchAffiliateLinks?: boolean;
}

export interface PullShowcaseCallbacks {
  onAutoImport?: (payload: {
    platform: ProductSourcePlatform;
    accountId: string;
    items: PulledShowcaseItem[];
    source: 'csv_intercept' | 'page_capture';
  }) => Promise<{ addedCount: number; updatedCount: number }>;
  onStatusMessage?: (message: string, tone?: 'ok' | 'info' | 'error') => void;
  autoPull?: ShopeeAutoPullOptions;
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
  activeTab?: string;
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

  function urlQuality(u) {
    const s = String(u || '').trim();
    if (!s) return 0;
    if (/^https?:\\/\\/(?:s\\.shopee\\.co\\.th|shp\\.ee|vt\\.tiktok\\.com)\\//i.test(s)) return 3;
    if (/shopee\\.co\\.th\\/(?:product|opaanlp)\\/[1-9]\\d{3,14}\\//i.test(s) || /-i\\.[1-9]\\d{3,14}\\.\\d+/i.test(s)) return 2;
    if (/shopee\\.co\\.th\\/(?:product|opaanlp)\\/0\\//i.test(s)) return 1;
    if (/affiliate\\.shopee\\.co\\.th\\/(?:universal-link\\/)?offer\\//i.test(s)) return 0;
    return /^https?:\\/\\//i.test(s) ? 2 : 0;
  }

  function pickBetterUrl(existingUrl, incomingUrl) {
    return urlQuality(incomingUrl) >= urlQuality(existingUrl)
      ? (incomingUrl || existingUrl || '')
      : (existingUrl || '');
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
        affiliateUrl: pickBetterUrl(prev?.affiliateUrl || '', clean.affiliateUrl),
        name: clean.name || prev?.name || '',
        price: clean.price || prev?.price || 0,
        commissionRate: clean.commissionRate || prev?.commissionRate || 0,
        monthlySales: Math.max(clean.monthlySales || 0, prev?.monthlySales || 0),
        soldLabel: clean.soldLabel || prev?.soldLabel || '',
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
        affiliateUrl: pickBetterUrl(prev.affiliateUrl, clean.affiliateUrl),
        price: clean.price || prev.price,
        commissionRate: clean.commissionRate || prev.commissionRate,
        monthlySales: Math.max(clean.monthlySales || 0, prev.monthlySales || 0),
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

    if ((idVal || nameVal) && (imgVal || node.sales !== undefined || node.sold !== undefined || node.historicalSold !== undefined || node.historical_sold !== undefined || node.soldCount !== undefined || node.monthlySales !== undefined)) {
      let priceVal = node.price ?? node.priceMin ?? node.price_min ?? node.minPrice ?? 0;
      if (typeof priceVal === 'string') {
        const pm = priceVal.match(/([\\d,]+(?:\\.\\d+)?)\\s*(k|พัน|หมื่น)?/i);
        const n = pm ? Number(pm[1].replace(/,/g, '')) : Number(priceVal.replace(/[^\\d.]/g, '')) || 0;
        const unit = pm && pm[2] ? pm[2].toLowerCase() : '';
        priceVal = unit === 'หมื่น' ? Math.round(n * 10000) : (unit === 'k' || unit === 'พัน') ? Math.round(n * 1000) : n;
      }
      // Shopee raw API prices sometimes arrive scaled by 100000
      if (priceVal > 5000000) priceVal = Math.round(priceVal / 100000);
      let commVal = node.commissionRate ?? node.commission_rate ?? node.sellerCommissionRate ?? 0;
      if (typeof commVal === 'string') commVal = Number(commVal.replace(/[^\\d.]/g, '')) || 0;
      if (commVal > 0 && commVal < 1) commVal = Math.round(commVal * 1000) / 10;
      const parseSalesVal = (raw) => {
        if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
        if (typeof raw === 'string') {
          const s = raw.trim().toLowerCase().replace(/,/g, '');
          const m = s.match(/([\\d.]+)\\s*(แสน|หมื่น|พัน|ล้าน|k|m)?/i);
          if (!m) return 0;
          const n = Number(m[1]) || 0;
          const unit = (m[2] || '').toLowerCase();
          if (unit === 'ล้าน' || unit === 'm') return Math.round(n * 1000000);
          if (unit === 'แสน') return Math.round(n * 100000);
          if (unit === 'หมื่น') return Math.round(n * 10000);
          if (unit === 'พัน' || unit === 'k') return Math.round(n * 1000);
          return Math.round(n);
        }
        return 0;
      };
      const rawSales =
        node.sales ??
        node.sold ??
        node.monthlySales ??
        node.monthly_sales ??
        node.historicalSold ??
        node.historical_sold ??
        node.soldCount ??
        node.sold_count ??
        node.saleCount ??
        node.sale_count ??
        node.salesVolume ??
        node.sales_volume ??
        node.itemSold ??
        node.item_sold ??
        node.totalSales ??
        node.total_sales ??
        node.orderCount ??
        node.order_count ??
        0;
      const salesVal = parseSalesVal(rawSales);
      const salesStr =
        typeof rawSales === 'string' && rawSales.trim()
          ? rawSales.trim()
          : salesVal >= 10000
            ? Math.floor(salesVal / 1000) + 'พัน+ sold'
            : salesVal >= 1000
              ? (salesVal / 1000).toFixed(1) + 'พัน sold'
              : salesVal > 0
                ? salesVal + ' sold'
                : '';
      const shopVal =
        node.shopId ??
        node.shop_id ??
        node.shopid ??
        node.sellerId ??
        node.seller_id ??
        node.item_basic?.shopid ??
        node.offer?.shopId ??
        node.shop?.shopId ??
        '';
      let linkVal = node.offerLink ?? node.shortLink ?? node.affiliateUrl ?? node.productLink ?? '';
      if (
        (!linkVal || /affiliate\\.shopee\\.co\\.th\\/(?:universal-link\\/)?offer\\//i.test(String(linkVal))) &&
        shopVal &&
        /^[1-9]\\d{3,14}$/.test(String(shopVal)) &&
        idVal &&
        /^\\d{7,19}$/.test(String(idVal))
      ) {
        linkVal = 'https://shopee.co.th/product/' + String(shopVal) + '/' + String(idVal);
      }
      upsertEntry({
        itemId: idVal ? String(idVal) : '',
        name: nameVal ? String(nameVal) : '',
        imageUrl: String(imgVal),
        price: priceVal,
        commissionRate: commVal,
        monthlySales: salesVal,
        soldLabel: salesStr,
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
      if (el.id === 'sellclip-auto-bar' || el.closest?.('#sellclip-auto-bar, nav, header, [role="navigation"], [class*="breadcrumb"]')) continue;
      const text = (el.innerText || '').trim();
      if (text.length < 14 || text.length > 650) continue;
      // Must look like a single product card (contains currency or commission % or Get Link)
      if (!/(?:฿|THB|Comm Rate|ค่าคอม|sold|ขายแล้ว|ขายได้|Get Link|รับลิงก์)/i.test(text)) continue;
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
          !/^(?:฿|THB|\\d+%\\s*OFF|EXTRA\\s*COMM|Comm\\s*Rate|Get\\s*Link|รับลิงก์|Mall|Preferred|ร้านแนะนำ|ขายแล้ว|หน้าหลัก|ข้อเสนอ|ศูนย์ช่วยเหลือ|ทั้งหมด|เข้าสู่ระบบ)/i.test(l) &&
          !/^[\\d,.\\s฿%/]+$/.test(l),
      );
      if (!titleLine) continue;

      const priceMatch = text.match(/(?:฿|THB)\\s*([\\d,]+(?:\\.\\d+)?)\\s*(k|พัน|หมื่น)?/i);
      const rawPriceNum = priceMatch ? Number(priceMatch[1].replace(/,/g, '')) : 0;
      const priceUnit = priceMatch && priceMatch[2] ? priceMatch[2].toLowerCase() : '';
      const parsedPrice = priceUnit === 'หมื่น' ? Math.round(rawPriceNum * 10000) : (priceUnit === 'k' || priceUnit === 'พัน') ? Math.round(rawPriceNum * 1000) : rawPriceNum;
      const comMatch =
        text.match(/(?:Comm(?:ission)?\\s*Rate|อัตราค่าคอม(?:มิชชั่?น|มิชชัน)?|ค่าคอม(?:มิชชั่?น|มิชชัน)?)\\s*[:\\s]*([\\d.]+)\\s*%/i) ||
        lines.find((l) => /%/.test(l) && !/ลด|off/i.test(l))?.match(/([\\d.]+)\\s*%/);
      const soldMatch =
        text.match(/((?:ขายแล้ว|ขายได้|ยอดขาย)\\s*[:\\s]*[\\d.,]+\\s*(?:ล้าน|แสน|หมื่น|พัน|k|m)?\\+?)/i) ||
        text.match(/([\\d.,]+\\s*(?:ล้าน|แสน|หมื่น|พัน|k|m)?\\+?\\s*(?:sold|ขายแล้ว|ขายได้|ชิ้น\\s*\\/\\s*เดือน))/i) ||
        lines.find((l) => /^[\\d.,]+\\s*(?:ล้าน|แสน|หมื่น|พัน|k|m)\\+?(?:\\s*(?:sold|ขายแล้ว|ขายได้|ชิ้น.*))?$/i.test(l) && !/฿|%/.test(l))?.match(/(.+)/);
      const parsedSoldLabel = soldMatch ? soldMatch[1].trim() : '';
      let parsedSoldNum = 0;
      if (parsedSoldLabel) {
        const sm = parsedSoldLabel.toLowerCase().replace(/,/g, '').match(/([\\d.]+)\\s*(ล้าน|แสน|หมื่น|พัน|k|m)?/i);
        if (sm) {
          const n = Number(sm[1]) || 0;
          const u = (sm[2] || '').toLowerCase();
          parsedSoldNum =
            u === 'ล้าน' || u === 'm'
              ? Math.round(n * 1000000)
              : u === 'แสน'
                ? Math.round(n * 100000)
                : u === 'หมื่น'
                  ? Math.round(n * 10000)
                  : u === 'พัน' || u === 'k'
                    ? Math.round(n * 1000)
                    : Math.round(n);
        }
      }
      const href = el.querySelector('a[href]')?.href || '';
      const offerIdMatch = href.match(/affiliate\\.shopee\\.co\\.th\\/offer\\/product_offer\\/(\\d{7,19})/i)?.[1] || '';
      const idMatch =
        el.getAttribute('data-item-id') ||
        offerIdMatch ||
        href.match(/-i\\.\\d+\\.(\\d+)/)?.[1] ||
        href.match(/\\/(?:product|item)\\/(?:\\d+\\/)?(\\d{7,19})/)?.[1] ||
        '';
      // Never save internal affiliate.shopee.co.th/offer/product_offer/...?trace=... dashboard URLs as Affiliate links!
      const cleanHref = offerIdMatch
        ? 'https://shopee.co.th/product/0/' + offerIdMatch
        : href && /^https?:\\/\\//i.test(href) && !/affiliate\\.shopee\\.co\\.th\\/offer\\//i.test(href)
          ? href
          : idMatch
            ? 'https://shopee.co.th/product/0/' + idMatch
            : '';

      upsertEntry({
        itemId: idMatch,
        name: titleLine.slice(0, 140),
        imageUrl: img,
        price: parsedPrice,
        commissionRate: comMatch ? Number(comMatch[1]) : 8,
        monthlySales: parsedSoldNum,
        soldLabel: parsedSoldLabel,
        affiliateUrl: cleanHref,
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
  window.__sellclipResetCatalog = function () {
    catalog.byId = Object.create(null);
    catalog.cards = [];
    updateBarCount();
  };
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
          const cat = window.__sellclipCatalog || { byId: {}, cards: [] };
          const activeEl =
            document.querySelector('[role="tab"][aria-selected="true"]') ||
            document.querySelector('.ant-tabs-tab-active');
          const activeTab = activeEl ? (activeEl.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 60) : '';
          return { ...cat, activeTab };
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

  const recentCsvHashes = new Map<string, number>();

  async function importCsvTextAutomatically(
    partition: string,
    sess: import('electron').Session,
    csvText: string,
  ): Promise<void> {
    const ctx = activePullByPartition.get(partition);
    if (!ctx) return;

    // Deduplicate identical CSV payloads triggered by both webRequest & will-download within 15s
    const csvHash = crypto.createHash('sha1').update(csvText.slice(0, 200_000)).digest('hex');
    const lastHashAt = recentCsvHashes.get(csvHash) || 0;
    if (Date.now() - lastHashAt < 15_000) return;
    recentCsvHashes.set(csvHash, Date.now());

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

    const sortBy = ctx.callbacks?.autoPull?.sortBy;
    const sortedRows =
      sortBy === 'commission'
        ? [...parsedRows].sort(
            (a, b) =>
              (b.commissionRate || 0) - (a.commissionRate || 0) ||
              (b.monthlySales || 0) - (a.monthlySales || 0),
          )
        : sortBy === 'sales'
          ? [...parsedRows].sort(
              (a, b) =>
                Math.max(b.monthlySales || 0, parseSalesNumber(b.soldLabel || '')) -
                  Math.max(a.monthlySales || 0, parseSalesNumber(a.soldLabel || '')) ||
                (b.commissionRate || 0) - (a.commissionRate || 0),
            )
          : parsedRows;
    const limit = ctx.callbacks?.autoPull?.limit ? Math.max(1, ctx.callbacks.autoPull.limit) : sortedRows.length;
    const rowsToProcess = sortedRows.slice(0, limit);
    const existingImgByExtId = new Map<string, string>();
    if (options?.store) {
      for (const existing of options.store.getState().products) {
        if (existing.externalProductId && existing.images?.[0]) {
          existingImgByExtId.set(existing.externalProductId.trim(), existing.images[0]);
        }
      }
    }

    // Match each CSV item with real product image captured from live page (or existing DB photo) & cache locally
    const sourceTabCategory = mapPlatformCategoryToThai(
      (ctx.callbacks?.autoPull?.pullType === 'category' ? ctx.callbacks.autoPull.categoryTab : '') ||
        snapshot.activeTab ||
        '',
    );
    const enriched: PulledShowcaseItem[] = [];
    const batchSize = 6;
    for (let i = 0; i < rowsToProcess.length; i += batchSize) {
      const chunk = rowsToProcess.slice(i, i + batchSize);
      const resolvedChunk = await Promise.all(
        chunk.map(async (row) => {
          const matched = matchImageFromSnapshot(snapshot, row.externalProductId, row.name);
          const extId = row.externalProductId || matched?.itemId || String(Date.now()).slice(-10);
          const itemName = row.name || matched?.name || 'สินค้าใหม่';
          const rawImg = row.images[0] || matched?.imageUrl || '';
          const cachedImg = rawImg
            ? await cacheImageLocally(sess, rawImg, referer)
            : existingImgByExtId.get(extId) || '';
          const effSales = Math.max(
            row.monthlySales || 0,
            matched?.monthlySales || 0,
            parseSalesNumber(row.soldLabel || ''),
            parseSalesNumber(matched?.soldLabel || ''),
          );
          const rawLabel =
            (row.soldLabel && row.soldLabel !== 'สินค้าใหม่' ? row.soldLabel : '') ||
            matched?.soldLabel ||
            '';
          return {
            externalProductId: extId,
            name: itemName,
            price: row.price || matched?.price || 0,
            commissionRate: row.commissionRate || matched?.commissionRate || 8,
            monthlySales: effSales,
            soldLabel: rawLabel || (effSales > 0 ? formatSoldLabel(effSales) : ''),
            affiliateUrl: row.affiliateUrl || matched?.affiliateUrl || '',
            image: cachedImg,
            category: resolveImportedCategory(itemName, sourceTabCategory || row.category),
          };
        }),
      );
      enriched.push(...resolvedChunk);
    }

    // Shopee exported CSVs contain NO image column — for any brand-new items not currently scrolled on screen,
    // automatically fetch & cache their real product thumbnails from Shopee Affiliate offer detail pages!
    if (ctx.platform === 'shopee' && options?.store) {
      const missingPhotoItems = enriched.filter((x) => !x.image && /^\d{7,19}$/.test(x.externalProductId));
      if (missingPhotoItems.length > 0) {
        await notifyPullWindow(
          ctx.win,
          `⏳ กำลังดึงรูปสินค้าจริงจาก Shopee (${missingPhotoItems.length} รายการที่ไม่มีใน CSV)...`,
        );
        const fetchedMap = await fetchShopeeImagesByItemIds(
          options.store,
          ctx.accountId,
          missingPhotoItems.map((x) => x.externalProductId),
          (done, total) => {
            if (done === total || done % 3 === 0) {
              void notifyPullWindow(
                ctx.win,
                `🖼️ กำลังดึงรูปสินค้าจริงจาก Shopee (${done}/${total})...`,
              );
            }
          },
        );
        for (const item of enriched) {
          if (!item.image) {
            const foundImg = fetchedMap.get(item.externalProductId);
            if (foundImg) item.image = foundImg;
          }
        }
      }
    }

    if (ctx.callbacks?.onAutoImport) {
      const sliced = enriched;
      const res = await ctx.callbacks.onAutoImport({
        platform: ctx.platform,
        accountId: ctx.accountId,
        items: sliced,
        source: 'csv_intercept',
      });
      const withPhotos = sliced.filter((x) => Boolean(x.image)).length;
      const best1k = sliced.filter((x) => isBestseller1k(x)).length;
      const sortBy = ctx.callbacks?.autoPull?.sortBy;
      const sortNote =
        sortBy === 'commission'
          ? ' • เรียง: ค่าคอมสูงสุด'
          : sortBy === 'sales'
            ? ' • เรียง: ขายดีสุด'
            : '';
      const summary = `✅ นำเข้าอัตโนมัติสำเร็จ ${sliced.length} รายการ (เพิ่มใหม่ ${res.addedCount} / อัปเดต ${res.updatedCount} • รูปครบ ${withPhotos}/${sliced.length}${best1k > 0 ? ` • 🔥 ขายดี 1,000+: ${best1k}` : ''}${sortNote})`;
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
    const maxItems = ctx.callbacks?.autoPull?.limit ? Math.max(1, Math.min(100, ctx.callbacks.autoPull.limit)) : 40;
    const sortBy = ctx.callbacks?.autoPull?.sortBy;
    const rawValidCards = (snapshot.cards || []).filter((c) => c.name && c.imageUrl);
    const orderedCards =
      sortBy === 'commission'
        ? [...rawValidCards].sort(
            (a, b) =>
              (b.commissionRate || 0) - (a.commissionRate || 0) ||
              Math.max(b.monthlySales || 0, parseSalesNumber(b.soldLabel || '')) -
                Math.max(a.monthlySales || 0, parseSalesNumber(a.soldLabel || '')),
          )
        : sortBy === 'sales'
          ? [...rawValidCards].sort(
              (a, b) =>
                Math.max(b.monthlySales || 0, parseSalesNumber(b.soldLabel || '')) -
                  Math.max(a.monthlySales || 0, parseSalesNumber(a.soldLabel || '')) ||
                (b.commissionRate || 0) - (a.commissionRate || 0),
            )
          : rawValidCards;
    const validCards = orderedCards.slice(0, maxItems);
    if (validCards.length === 0) {
      await notifyPullWindow(ctx.win, '⚠️ ยังไม่พบการ์ดสินค้าบนหน้านี้ ลองเลื่อนลงหรือรอหน้าโหลดเสร็จ', true);
      return;
    }

    const referer =
      ctx.platform !== 'manual'
        ? PLATFORM_LOGIN_URLS[ctx.platform].showcase
        : 'https://affiliate.shopee.co.th/';
    const sourceTabCategory = mapPlatformCategoryToThai(
      (ctx.callbacks?.autoPull?.pullType === 'category' ? ctx.callbacks.autoPull.categoryTab : '') ||
        snapshot.activeTab ||
        '',
    );
    const items: PulledShowcaseItem[] = [];
    const batchSize = 6;
    for (let i = 0; i < validCards.length; i += batchSize) {
      const chunk = validCards.slice(i, i + batchSize);
      const done = await Promise.all(
        chunk.map(async (c, idx) => {
          const cachedImg = await cacheImageLocally(sess, c.imageUrl, referer);
          const offerMatch = (c.affiliateUrl || '').match(/affiliate\.shopee\.co\.th\/offer\/product_offer\/(\d{7,19})/i);
          const itemId = offerMatch?.[1] || c.itemId || String(Date.now() + i + idx).slice(-10);
          const fallbackUrl =
            ctx.platform === 'shopee' && itemId
              ? `https://shopee.co.th/product/0/${itemId}`
              : ctx.platform === 'tiktok' && c.itemId
                ? `https://shop.tiktok.com/view/product/${c.itemId}?region=TH`
                : c.affiliateUrl || referer;
          const safeAffUrl =
            c.affiliateUrl && !/affiliate\.shopee\.co\.th\/offer\//i.test(c.affiliateUrl)
              ? c.affiliateUrl
              : fallbackUrl;
          const effSales = Math.max(c.monthlySales || 0, parseSalesNumber(c.soldLabel || ''));
          return {
            externalProductId: itemId,
            name: c.name,
            price: c.price || 0,
            commissionRate: c.commissionRate || 8,
            monthlySales: effSales,
            soldLabel: c.soldLabel || (effSales > 0 ? formatSoldLabel(effSales) : ''),
            affiliateUrl: safeAffUrl,
            image: cachedImg,
            category: resolveImportedCategory(c.name, sourceTabCategory),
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
      const best1k = items.filter((x) => isBestseller1k(x)).length;
      const summary = `✅ ดึงจากหน้าเว็บสำเร็จ ${items.length} รายการ (เพิ่มใหม่ ${res.addedCount} / อัปเดต ${res.updatedCount} • พร้อมรูปทุกรายการ${best1k > 0 ? ` • 🔥 ขายดี 1,000+: ${best1k}` : ''})`;
      await notifyPullWindow(ctx.win, summary, false);
      ctx.callbacks.onStatusMessage?.(summary, 'ok');
      setTimeout(() => {
        options?.focusMainWindow?.();
      }, 650);
    }
  }

  async function runAutomatedShopeeSequence(
    partition: string,
    sess: import('electron').Session,
    autoPull: ShopeeAutoPullOptions,
  ): Promise<void> {
    const ctx = activePullByPartition.get(partition);
    if (!ctx || ctx.win.isDestroyed()) return;

    const pauseMs = autoPull.speed === 'slow' ? 2400 : autoPull.speed === 'fast' ? 900 : 1500;
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

    try {
      await notifyPullWindow(
        ctx.win,
        '⏳ รอหน้า Shopee Affiliate โหลดเสร็จ (หากมีหน้าล็อกอินหรือยืนยันตัวตน กรุณาทำในหน้าต่างนี้ก่อน)...',
      );

      // Wait up to 2 minutes for Shopee Product Offer UI to render
      const deadline = Date.now() + 120_000;
      let pageReady = false;
      while (Date.now() < deadline && !ctx.win.isDestroyed()) {
        pageReady = Boolean(
          await ctx.win.webContents
            .executeJavaScript(
              `(() => {
                const txt = document.body?.innerText || '';
                const hasOffer = /Product Offer|Commissions XTRA|Batch Get Link|Select all products|ข้อเสนอ\\s*ผลิตภัณฑ์|ข้อเสนอสินค้า|ค่าคอมพิเศษ|สินค้าขายดี|รับสินค้ารีวิวฟรี|เลือกผลิตภัณฑ์ทั้งหมด|เลือกสินค้าทั้งหมด|รับลิงก์แบบทีเดียว|ค้นหาสินค้าช้อปปี้|เอา\\s*ลิงก์/i.test(txt);
                const hasImgs = document.querySelectorAll('img').length >= 6;
                return hasOffer && hasImgs;
              })()`,
              true,
            )
            .catch(() => false),
        );
        if (pageReady) break;
        await wait(1400);
      }

      if (!pageReady || ctx.win.isDestroyed()) return;
      await wait(pauseMs);

      // Step 1: Select category tab OR search by keyword (supporting BOTH English & Thai Shopee Affiliate labels!)
      const resetCatalogScript = `if (typeof window.__sellclipResetCatalog === 'function') window.__sellclipResetCatalog();`;

      if (autoPull.pullType === 'keyword' && autoPull.keyword?.trim()) {
        const kw = autoPull.keyword.trim();
        await notifyPullWindow(ctx.win, `🔍 กำลังค้นหาคำว่า "${kw}" บน Shopee Affiliate...`);
        await ctx.win.webContents.executeJavaScript(resetCatalogScript, true).catch(() => {});
        const searched = Boolean(
          await ctx.win.webContents
            .executeJavaScript(
              `((kw) => {
                const input =
                  document.querySelector('input[placeholder*="ค้นหาสินค้า" i]') ||
                  document.querySelector('input[placeholder*="ช้อปปี้" i]') ||
                  document.querySelector('input[placeholder*="ค้นหา" i]') ||
                  document.querySelector('input[placeholder*="Search" i]') ||
                  document.querySelector('input[type="text"]');
                if (!input) return false;
                input.focus();
                const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
                if (proto?.set) proto.set.call(input, kw);
                else input.value = kw;
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new Event('change', { bubbles: true }));
                const searchBtn = Array.from(document.querySelectorAll('button, .ant-input-search-button, [role="button"]')).find((b) =>
                  /^(search|ค้นหา)$/i.test((b.innerText || '').replace(/\\s+/g, ' ').trim()),
                );
                if (searchBtn) {
                  searchBtn.click();
                  return true;
                }
                input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
                input.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
                input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
                return true;
              })(${JSON.stringify(kw)})`,
              true,
            )
            .catch(() => false),
        );
        if (!searched) {
          await notifyPullWindow(ctx.win, '⚠️ ไม่พบช่องค้นหาบนหน้า Shopee Affiliate', true);
        }
        await wait(pauseMs + 2400);
      } else {
        const effectiveCat =
          autoPull.categoryTab && autoPull.categoryTab !== 'All'
            ? autoPull.categoryTab
            : autoPull.sortBy === 'commission'
              ? 'Commissions XTRA'
              : autoPull.sortBy === 'sales'
                ? 'Top Performing'
                : 'All';
        if (effectiveCat !== 'All') {
          const tabAliases: Record<string, string[]> = {
            'Commissions XTRA': ['commissions xtra', 'commission xtra', 'extra comm', 'ค่าคอมพิเศษ', 'คอมมิชชันพิเศษ', 'xtra'],
            'Top Performing': ['top performing', 'best selling', 'top sales', 'สินค้าขายดี', 'ขายดีสูงสุด', 'ขายดี', 'ยอดนิยม'],
            'Free Sample': ['free sample', 'รับสินค้ารีวิวฟรี', 'ตัวอย่างฟรี', 'ขอตัวอย่างฟรี'],
            'Gaming & Accessories': ['gaming & accessories', 'gaming', 'เกมและอุปกรณ์เสริม', 'เกม'],
            'Sports & Outdoors': ['sports & outdoors', 'sports', 'กีฬาและกิจกรรมกลางแจ้ง', 'กีฬา'],
            'Home & Living': ['home & living', 'เครื่องใช้ในบ้าน'],
            'Mobile & Tablets': ['mobile & tablets', 'mobile', 'มือถือ และแท็บเล็ต', 'มือถือและแท็บเล็ต', 'มือถือ'],
            'Computers & Laptops': ['computers & laptops', 'computers', 'laptops', 'คอมพิวเตอร์และแล็ปท็อป', 'คอมพิวเตอร์'],
          };
          const aliases = tabAliases[effectiveCat] || [effectiveCat.toLowerCase()];
          await notifyPullWindow(ctx.win, `📂 กำลังเปิดหมวด "${effectiveCat}"...`);
          await ctx.win.webContents.executeJavaScript(resetCatalogScript, true).catch(() => {});
          await ctx.win.webContents
            .executeJavaScript(
              `((aliases) => {
                const tabs = Array.from(document.querySelectorAll('[role="tab"], .ant-tabs-tab, div, span, a'));
                const hit =
                  tabs.find((el) => {
                    const t = (el.innerText || '').replace(/\\s+/g, ' ').trim().toLowerCase();
                    const r = el.getBoundingClientRect();
                    return r.height > 10 && r.height < 64 && r.top > 40 && r.top < 700 && aliases.some((a) => t === a);
                  }) ||
                  tabs.find((el) => {
                    const t = (el.innerText || '').replace(/\\s+/g, ' ').trim().toLowerCase();
                    const r = el.getBoundingClientRect();
                    return r.height > 10 && r.height < 64 && r.top > 40 && r.top < 700 && aliases.some((a) => a.length >= 4 && t.includes(a));
                  });
                if (hit) hit.click();
              })(${JSON.stringify(aliases)})`,
              true,
            )
            .catch(() => {});
          await wait(pauseMs + 2200);
        }
      }

      // Step 1C: Sync sort order in the Shopee Affiliate browser ("ค่าคอมสูงสุด" vs "ขายดีสุด")!
      if (!ctx.win.isDestroyed() && (autoPull.sortBy === 'commission' || autoPull.sortBy === 'sales')) {
        const sortLabelTh = autoPull.sortBy === 'commission' ? 'ค่าคอมมิชชันสูงสุด' : 'ขายดีสุด (Top Sales)';
        await notifyPullWindow(ctx.win, `📊 กำลังเรียงลำดับบน Shopee เป็น "${sortLabelTh}"...`);
        await ctx.win.webContents.executeJavaScript(resetCatalogScript, true).catch(() => {});
        const sortClickMode = autoPull.sortBy;
        const clickedDirect = Boolean(
          await ctx.win.webContents
            .executeJavaScript(
              `((mode) => {
                const re =
                  mode === 'commission'
                    ? /^(?:highest\\s*commission|commission\\s*rate|commission|comm\\.?\\s*rate|ค่าคอม(?:มิชชัน|มิชชั่น)?(?:สูงสุด)?|อัตราค่าคอม(?:สูงสุด)?)$/i
                    : /^(?:top\\s*sales|best\\s*selling|highest\\s*sales|sales|popular|ขายดี(?:สุด|ที่สุด)?|ยอดขาย(?:สูงสุด)?)$/i;
                const els = Array.from(document.querySelectorAll('button, [role="tab"], [role="radio"], [role="button"], span, div, a'));
                const target = els.find((el) => {
                  if (el.closest?.('#sellclip-auto-bar, nav, table thead')) return false;
                  const r = el.getBoundingClientRect();
                  if (r.width < 24 || r.height < 14 || r.height > 54 || r.top < 80 || r.top > 780) return false;
                  const t = (el.innerText || '').replace(/\\s+/g, ' ').trim();
                  if (!t || t.length > 36) return false;
                  if (el.children.length > 2) return false;
                  return re.test(t);
                });
                if (target) {
                  target.click();
                  return true;
                }
                // Fallback: open Ant Design / Sort-by dropdown
                const selectTrigger = Array.from(document.querySelectorAll('.ant-select, [role="combobox"]')).find((el) => {
                  const r = el.getBoundingClientRect();
                  if (r.top < 80 || r.top > 780 || r.height > 56) return false;
                  const t = (el.innerText || '').toLowerCase();
                  return /sort|relevance|sales|commission|เกี่ยวข้อง|เรียง|ยอดขาย|ค่าคอม|ขายดี/.test(t);
                });
                if (selectTrigger) {
                  selectTrigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
                  selectTrigger.click();
                  return 'dropdown';
                }
                return false;
              })(${JSON.stringify(sortClickMode)})`,
              true,
            )
            .catch(() => false),
        );
        if (clickedDirect) {
          await wait(550);
          // If an Ant Design dropdown opened, select the matching option!
          await ctx.win.webContents
            .executeJavaScript(
              `((mode) => {
                const re =
                  mode === 'commission'
                    ? /highest\\s*commission|commission\\s*rate|commission|ค่าคอม(?:มิชชัน|มิชชั่น)?|อัตราค่าคอม/i
                    : /top\\s*sales|best\\s*selling|highest\\s*sales|sales|ขายดี|ยอดขาย/i;
                const opts = Array.from(document.querySelectorAll('.ant-select-item-option, [role="option"], .ant-dropdown-menu-item'));
                const opt = opts.find((el) => re.test((el.innerText || '').trim()));
                if (opt) opt.click();
              })(${JSON.stringify(sortClickMode)})`,
              true,
            )
            .catch(() => {});
          await wait(pauseMs + 1600);
        }
      }

      if (ctx.win.isDestroyed()) return;
      // Trigger scroll slightly & harvest all loaded product images into window.__sellclipCatalog
      await ctx.win.webContents
        .executeJavaScript(
          `(() => {
            window.scrollBy(0, 420);
            if (typeof window.__sellclipScanNow === 'function') window.__sellclipScanNow();
          })()`,
          true,
        )
        .catch(() => {});
      await wait(pauseMs);
      await ctx.win.webContents
        .executeJavaScript(
          `(() => {
            window.scrollTo(0, 0);
            if (typeof window.__sellclipScanNow === 'function') window.__sellclipScanNow();
          })()`,
          true,
        )
        .catch(() => {});
      await wait(700);

      // Step 2: If fetchAffiliateLinks enabled, auto-click Select all -> Batch Get Link -> Get Link!
      if (autoPull.fetchAffiliateLinks !== false) {
        await notifyPullWindow(
          ctx.win,
          '🔗 กำลังเลือกสินค้าทั้งหน้าและขอลิงก์ Affiliate อัตโนมัติ (ไม่เด้งเซฟ CSV)...',
        );
        const ticked = Boolean(
          await ctx.win.webContents
            .executeJavaScript(
              `(() => {
                const labels = Array.from(document.querySelectorAll('label, span, div'));
                const target = labels.find((el) =>
                  /select all products on this page|เลือกผลิตภัณฑ์ทั้งหมดในหน้านี้|เลือกสินค้าทั้งหมดในหน้านี้/i.test((el.innerText || '').replace(/\\s+/g, ' ').trim()),
                );
                if (!target) return false;
                const cb = target.querySelector('input[type="checkbox"]') || target.closest('label')?.querySelector('input[type="checkbox"]');
                if (cb && !cb.checked) cb.click();
                else target.click();
                return true;
              })()`,
              true,
            )
            .catch(() => false),
        );

        if (ticked) {
          await wait(pauseMs);
          await ctx.win.webContents
            .executeJavaScript(
              `(() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const batchBtn = btns.find((b) => /batch get link|รับลิงก์แบบทีเดียว|รับลิงก์แบบกลุ่ม|รับลิงก์หลายรายการ/i.test((b.innerText || '').replace(/\\s+/g, ' ').trim()));
                if (batchBtn && !batchBtn.disabled) batchBtn.click();
              })()`,
              true,
            )
            .catch(() => {});

          await wait(pauseMs + 400);

          // Click "Get Link" inside the Product Offer Link modal -> silent CSV interceptor catches it!
          await ctx.win.webContents
            .executeJavaScript(
              `(() => {
                const modal =
                  document.querySelector('.ant-modal-content') ||
                  document.querySelector('[role="dialog"]') ||
                  document.body;
                const btns = Array.from(modal.querySelectorAll('button'));
                const getLinkBtn = btns.find((b) => /^(get link|รับลิงก์|เอา\\s*ลิงก์)$/i.test((b.innerText || '').replace(/\\s+/g, ' ').trim()));
                if (getLinkBtn && !getLinkBtn.disabled) getLinkBtn.click();
              })()`,
              true,
            )
            .catch(() => {});
          return;
        }
      }

      // Direct page capture fallback (fast mode without Batch Get Link)
      await importVisiblePageNow(partition, sess);
    } catch {
      // leave window interactive for user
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
        if ((platform === 'meta_ai' || platform === 'google_flow') && options?.store) {
          const sess = electron.session.fromPartition(partition);
          ensureSilentMediaDownloadInterceptor(options.store, sess, platform, accountId);
        }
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

        if (platform === 'shopee' && callbacks?.autoPull) {
          void runAutomatedShopeeSequence(partition, sess, callbacks.autoPull);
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
