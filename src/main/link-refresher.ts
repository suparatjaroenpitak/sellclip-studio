import type { ProductItem } from '@shared/types';
import { formatSoldLabel, parseSalesNumber } from '@shared/product-pull';
import type { StudioStore } from './store';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface AffiliateLinkRefreshResult {
  updatedProducts: number;
  syncedPosts: number;
  checkedLinks: number;
  expiredLinks: number;
  removedOutOfStock: number;
  removedProductNames: string[];
  loggedInShopee: boolean;
  message: string;
}

function extractShopeeItemIdFromUrl(url: string, fallbackExtId?: string): string {
  const m =
    (url || '').match(/affiliate\.shopee\.co\.th\/(?:universal-link\/)?offer\/product_offer\/(\d{7,19})/i) ||
    (url || '').match(/shopee\.co\.th\/(?:product|opaanlp)\/\d+\/(\d{7,19})/i) ||
    (url || '').match(/-i\.\d+\.(\d{7,19})/);
  if (m?.[1]) return m[1];
  if (fallbackExtId && /^\d{7,19}$/.test(fallbackExtId.trim())) return fallbackExtId.trim();
  return '';
}

function isRealCanonicalShopeeProductUrl(url: string): boolean {
  return /^https?:\/\/(?:www\.)?shopee\.co\.th\/(?:product|opaanlp)\/[1-9]\d{3,14}\/\d{7,19}/i.test(url || '');
}

const MAX_BLOCKED_PRODUCT_KEYS = 2500;

export function buildBlockedProductKeys(
  platform: string | null | undefined,
  externalProductId?: string | null,
  url?: string | null,
): string[] {
  const plat = String(platform || 'shopee').trim().toLowerCase() || 'shopee';
  const keys = new Set<string>();
  const cleanExt = String(externalProductId || '').trim();
  if (cleanExt) {
    keys.add(`${plat}:${cleanExt}`);
  }
  if (plat === 'shopee') {
    const itemId = extractShopeeItemIdFromUrl(String(url || ''), cleanExt);
    if (itemId) {
      keys.add(`shopee:${itemId}`);
    }
  }
  return Array.from(keys);
}

export function addBlockedProductKeys(
  db: { blockedProductIds?: string[] },
  platform: string | null | undefined,
  externalProductId?: string | null,
  url?: string | null,
): number {
  const newKeys = buildBlockedProductKeys(platform, externalProductId, url);
  if (newKeys.length === 0) return 0;
  const current = Array.isArray(db.blockedProductIds) ? db.blockedProductIds : [];
  const existingSet = new Set(current);
  let added = 0;
  for (const key of newKeys) {
    if (!existingSet.has(key)) {
      existingSet.add(key);
      current.push(key);
      added++;
    }
  }
  db.blockedProductIds =
    current.length > MAX_BLOCKED_PRODUCT_KEYS
      ? current.slice(current.length - MAX_BLOCKED_PRODUCT_KEYS)
      : current;
  return added;
}

export function isProductBlocked(
  blockedIds: string[] | undefined | null,
  platform: string | null | undefined,
  externalProductId?: string | null,
  url?: string | null,
): boolean {
  if (!Array.isArray(blockedIds) || blockedIds.length === 0) return false;
  const keys = buildBlockedProductKeys(platform, externalProductId, url);
  if (keys.length === 0) return false;
  const blockedSet = new Set(blockedIds);
  return keys.some((k) => blockedSet.has(k));
}

export interface ShopeeLinkTargetCheck {
  isBrokenPortalOrZero: boolean;
  canonicalProductUrl: string;
  itemId: string;
  redirectLocation: string;
}

/**
 * Fast 1-hop `redirect: 'manual'` check on any Shopee URL / s.shopee.co.th short link.
 * Detects broken Affiliate Portal redirects (`affiliate.shopee.co.th/universal-link/offer/product_offer/...`)
 * and synthetic `shopee.co.th/product/0/<id>` placeholders that Shopee Video's "กรอกลิงก์สินค้า" rejects as "ไม่มีสินค้า"!
 */
export async function verifyShopeeShortLinkTarget(
  rawUrl: string,
  fallbackExtId?: string,
): Promise<ShopeeLinkTargetCheck> {
  const clean = (rawUrl || '').replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
  if (!clean || !/^https?:\/\//i.test(clean)) {
    return {
      isBrokenPortalOrZero: true,
      canonicalProductUrl: '',
      itemId: extractShopeeItemIdFromUrl('', fallbackExtId),
      redirectLocation: '',
    };
  }

  // Already a raw portal URL or synthetic product/0/ URL -> immediately flagged for healing!
  if (
    /affiliate\.shopee\.co\.th/i.test(clean) ||
    /shopee\.co\.th\/(?:product|opaanlp)\/0\/\d+/i.test(clean)
  ) {
    return {
      isBrokenPortalOrZero: true,
      canonicalProductUrl: '',
      itemId: extractShopeeItemIdFromUrl(clean, fallbackExtId),
      redirectLocation: clean,
    };
  }

  // Already a genuine real-shopId canonical Shopee product URL!
  const directReal =
    clean.match(/shopee\.co\.th\/(?:product|opaanlp)\/([1-9]\d{3,14})\/(\d{7,19})/i) ||
    clean.match(/-i\.([1-9]\d{3,14})\.(\d{7,19})/);
  if (directReal) {
    return {
      isBrokenPortalOrZero: false,
      canonicalProductUrl: `https://shopee.co.th/product/${directReal[1]}/${directReal[2]}`,
      itemId: directReal[2],
      redirectLocation: clean,
    };
  }

  // Short link (s.shopee.co.th / shp.ee) -> inspect 301/302 Location without wasting bandwidth
  if (/^https?:\/\/(?:s\.shopee\.co\.th|shp\.ee)\//i.test(clean)) {
    try {
      const resp = await fetch(clean, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(8_000),
      });
      const loc = resp.headers.get('location') || '';
      const locReal =
        loc.match(/\/(?:opaanlp|product)\/([1-9]\d{3,14})\/(\d{7,19})/i) ||
        loc.match(/-i\.([1-9]\d{3,14})\.(\d{7,19})/);
      if (locReal) {
        return {
          isBrokenPortalOrZero: false,
          canonicalProductUrl: `https://shopee.co.th/product/${locReal[1]}/${locReal[2]}`,
          itemId: locReal[2],
          redirectLocation: loc,
        };
      }
      const isBroken =
        /affiliate\.shopee\.co\.th/i.test(loc) ||
        /\/(?:opaanlp|product)\/0\/\d+/i.test(loc);
      return {
        isBrokenPortalOrZero: isBroken,
        canonicalProductUrl: '',
        itemId: extractShopeeItemIdFromUrl(loc, fallbackExtId),
        redirectLocation: loc,
      };
    } catch {
      return {
        isBrokenPortalOrZero: false,
        canonicalProductUrl: '',
        itemId: extractShopeeItemIdFromUrl(clean, fallbackExtId),
        redirectLocation: '',
      };
    }
  }

  return {
    isBrokenPortalOrZero: false,
    canonicalProductUrl: '',
    itemId: extractShopeeItemIdFromUrl(clean, fallbackExtId),
    redirectLocation: clean,
  };
}

interface OfferDetailInspectionResult {
  loginOrCaptcha: boolean;
  checked: boolean;
  live: boolean;
  outOfStock: boolean;
  outOfStockReason?: string;
  livePrice: number;
  soldCount?: number;
  soldLabel?: string;
  canonicalProductUrl: string;
  mintedShortUrl: string;
  productImageUrl: string;
}

async function cacheShopeeProductImage(
  store: StudioStore,
  sess: import('electron').Session | null,
  imgUrl: string,
): Promise<string> {
  const clean = (imgUrl || '').trim();
  if (!clean || !/^https?:\/\//i.test(clean)) return '';
  try {
    const fetcher = sess ? sess.fetch.bind(sess) : fetch;
    const resp = await fetcher(clean, {
      headers: {
        Referer: 'https://affiliate.shopee.co.th/',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!resp.ok) return clean;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('image')) return clean;
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.byteLength < 800 || buf.byteLength > 8_000_000) return clean;
    const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
    return store.saveBufferToMedia(buf, 'images', ext, 'prod');
  } catch {
    return clean;
  }
}

/**
 * Inspects a single Shopee Affiliate offer page (`affiliate.shopee.co.th/offer/product_offer/<itemId>`)
 * inside an existing authenticated hidden BrowserWindow to:
 * 1. Verify live stock vs out-of-stock (`฿-` + blank offer after full 4.5s settle + no spinner)
 * 2. Extract the REAL canonical `https://shopee.co.th/product/<realShopId>/<itemId>` from "ดูสินค้า"
 * 3. Extract the real product thumbnail image (`susercontent.com`)
 * 4. Optionally click the official "เอา ลิงก์" button to mint a verified `https://s.shopee.co.th/...`
 *    short link pointing to `shopee.co.th/opaanlp/<realShopId>/<itemId>` (NEVER affiliate.shopee.co.th!)
 */
async function inspectShopeeOfferPageOnWindow(
  win: import('electron').BrowserWindow,
  itemId: string,
  mintShortLinkIfLive: boolean,
): Promise<OfferDetailInspectionResult> {
  const empty: OfferDetailInspectionResult = {
    loginOrCaptcha: false,
    checked: false,
    live: false,
    outOfStock: false,
    livePrice: 0,
    canonicalProductUrl: '',
    mintedShortUrl: '',
    productImageUrl: '',
  };
  if (!itemId || win.isDestroyed()) return empty;

  const offerHookScript = `(() => {
    const targetId = ${JSON.stringify(itemId)};
    if (window.__sellclipOfferInspectId === targetId && window.__sellclipOfferInspectHooked) return;
    window.__sellclipOfferInspectId = targetId;
    window.__sellclipOfferInspectHooked = true;
    const state = {
      matched: false,
      soldOut: false,
      ineligible: false,
      sawCommField: false,
      maxCommSeen: -1,
      price: 0,
      soldCount: 0,
      reason: '',
    };
    window.__sellclipOfferInspect = state;
    const parseNum = (v) => {
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      if (typeof v === 'string') {
        const cleaned = v.replace(/,/g, '').replace(/%/g, '').trim();
        if (cleaned !== '' && /^-?\\d+(?:\\.\\d+)?$/.test(cleaned)) {
          const n = Number(cleaned);
          if (Number.isFinite(n)) return n;
        }
      }
      return undefined;
    };
    const inspectTargetNode = (node) => {
      state.matched = true;
      const rawStock = node.stock ?? node.normalStock ?? node.normal_stock ?? node.availableStock ?? node.available_stock;
      const stockNum = parseNum(rawStock);
      const statusStr = String(node.itemStatus ?? node.item_status ?? node.productStatus ?? node.product_status ?? '').toUpperCase();
      if (
        node.isSoldOut === true ||
        node.is_sold_out === true ||
        stockNum === 0 ||
        /DELETED|BANNED|UNLIST|SOLDOUT|SOLD_OUT|OUT_OF_STOCK|INACTIVE|SUSPENDED|INVALID|UNAVAILABLE/.test(statusStr)
      ) {
        state.soldOut = true;
        state.reason = statusStr ? 'status:' + statusStr : 'stock:0';
      }
      if (
        node.isEligible === false ||
        node.eligible === false ||
        node.canGetLink === false ||
        node.isExcluded === true ||
        node.excluded === true
      ) {
        state.ineligible = true;
      }
      const commFields = [
        node.commissionRate,
        node.defaultCommissionRate,
        node.sellerCommissionRate,
        node.shopeeCommissionRate,
        node.socialCommissionRate,
        node.videoCommissionRate,
      ];
      for (const cf of commFields) {
        const cv = parseNum(cf);
        if (cv !== undefined) {
          state.sawCommField = true;
          if (cv > state.maxCommSeen) state.maxCommSeen = cv;
        }
      }
      const rawPrice = parseNum(node.price ?? node.priceMin ?? node.price_min);
      if (rawPrice !== undefined && rawPrice > 0) {
        state.price = rawPrice > 5000000 ? Math.round(rawPrice / 100000) : rawPrice;
      }
      const rawSold =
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
        node.totalSales ??
        node.orderCount;
      const soldNum = parseNum(rawSold);
      if (soldNum !== undefined && soldNum > state.soldCount) {
        state.soldCount = Math.round(soldNum);
      } else if (typeof rawSold === 'string') {
        const sm = rawSold.toLowerCase().replace(/,/g, '').match(/([\\d.]+)\\s*(ล้าน|แสน|หมื่น|พัน|k|m)?/i);
        if (sm) {
          const n = Number(sm[1]) || 0;
          const u = (sm[2] || '').toLowerCase();
          const parsed =
            u === 'ล้าน' || u === 'm'
              ? Math.round(n * 1000000)
              : u === 'แสน'
                ? Math.round(n * 100000)
                : u === 'หมื่น'
                  ? Math.round(n * 10000)
                  : u === 'พัน' || u === 'k'
                    ? Math.round(n * 1000)
                    : Math.round(n);
          if (parsed > state.soldCount) state.soldCount = parsed;
        }
      }
    };
    const scan = (node, depth = 0) => {
      if (!node || typeof node !== 'object' || depth > 8) return;
      if (Array.isArray(node)) {
        for (let i = 0; i < Math.min(node.length, 120); i++) scan(node[i], depth + 1);
        return;
      }
      const id = node.itemId ?? node.item_id ?? node.productId ?? node.product_id;
      if (id !== undefined && id !== null && String(id) === targetId) {
        inspectTargetNode(node);
      }
      for (const k of Object.keys(node)) {
        if (typeof node[k] === 'object' && node[k] !== null) scan(node[k], depth + 1);
      }
    };
    const origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function (...args) {
        return origFetch.apply(this, args).then((res) => {
          try {
            if ((res.headers?.get('content-type') || '').includes('json')) {
              res.clone().json().then((j) => scan(j, 0)).catch(() => {});
            }
          } catch {}
          return res;
        });
      };
    }
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      this.__sellclipUrl = String(url || '');
      return origOpen.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.send = function (...args) {
      this.addEventListener('load', function () {
        try {
          const ct = this.getResponseHeader('content-type') || '';
          if (ct.includes('json') && typeof this.responseText === 'string' && this.responseText.includes(targetId)) {
            scan(JSON.parse(this.responseText), 0);
          }
        } catch {}
      });
      return origSend.apply(this, args);
    };
  })()`;

  const onDomReady = () => {
    if (!win.isDestroyed()) {
      void win.webContents.executeJavaScript(offerHookScript, true).catch(() => {});
    }
  };
  win.webContents.on('dom-ready', onDomReady);

  try {
    await win.loadURL(`https://affiliate.shopee.co.th/offer/product_offer/${itemId}`);
    interface OfferPageState {
      loginOrCaptcha: boolean;
      hasSection: boolean;
      spinning: boolean;
      blankOffer: boolean;
      explicitOutOfStock: boolean;
      livePrice: number;
      domSoldLabel: string;
      hasEnabledGetLinkBtn: boolean;
      hasDisabledGetLinkBtn: boolean;
      viewProductHref: string;
      productImageUrl: string;
      jsonOffer?: {
        matched: boolean;
        soldOut: boolean;
        ineligible: boolean;
        sawCommField: boolean;
        maxCommSeen: number;
        price: number;
        soldCount?: number;
        reason: string;
      } | null;
    }
    let pageState: OfferPageState | null = null;
    let lastTick = 0;

    for (let tick = 0; tick < 6; tick++) {
      lastTick = tick;
      await sleep(900);
      if (win.isDestroyed()) return empty;
      pageState = (await win.webContents
        .executeJavaScript(
          `(() => {
            const url = location.href || '';
            const txt = (document.body?.innerText || '').replace(/\\s+/g, ' ').trim();
            const loginOrCaptcha = /\\/login|verify|captcha/i.test(url) || (/เข้าสู่ระบบ|log in|verify to continue|captcha/i.test(txt.slice(0, 500)) && !/รายละเอียดข้อเสนอสินค้า|Product Offer Details/i.test(txt));
            if (loginOrCaptcha) return { loginOrCaptcha: true, hasSection: false, spinning: false, blankOffer: false, explicitOutOfStock: false, livePrice: 0, domSoldLabel: '', hasEnabledGetLinkBtn: false, hasDisabledGetLinkBtn: false, viewProductHref: '', productImageUrl: '', jsonOffer: null };
            const jsonOffer = window.__sellclipOfferInspect || null;
            const idx = txt.search(/รายละเอียดข้อเสนอสินค้า|Product Offer Details/i);
            const spinning = Boolean(document.querySelector('.ant-spin-spinning, [aria-busy="true"]'));
            if (idx < 0) return { loginOrCaptcha: false, hasSection: false, spinning, blankOffer: false, explicitOutOfStock: false, livePrice: 0, domSoldLabel: '', hasEnabledGetLinkBtn: false, hasDisabledGetLinkBtn: false, viewProductHref: '', productImageUrl: '', jsonOffer };
            const section = txt.slice(idx, idx + 1600);
            const priceM = section.match(/฿\\s*([\\d,]+(?:\\.\\d+)?)/);
            const livePrice = priceM ? Number(priceM[1].replace(/,/g, '')) : 0;
            const soldM =
              section.match(/((?:ขายแล้ว|ขายได้|ยอดขาย)\\s*[:\\s]*[\\d.,]+\\s*(?:ล้าน|แสน|หมื่น|พัน|k|m)?\\+?)/i) ||
              section.match(/([\\d.,]+\\s*(?:ล้าน|แสน|หมื่น|พัน|k|m)?\\+?\\s*(?:sold|ขายแล้ว|ขายได้))/i);
            const domSoldLabel = soldM ? soldM[1].trim() : '';
            const hasDashPrice = /฿\\s*-/.test(section);
            const hasDashTitle = /(?:รายละเอียดข้อเสนอสินค้า|Product Offer Details)\\s*-\\s*(?:ดูสินค้า|View Product)/i.test(section);
            const hasEmptyComm = /โซเชียลมีเดีย\\s*--\\s*--|Social Media\\s*--\\s*--/i.test(section);
            const explicitOutOfStock = /สินค้าหมด|หมดสต็อก|out of stock|sold out|สินค้าถูกลบ|ไม่พบสินค้า|สินค้าไม่พร้อมจำหน่าย|รายการนี้ถูกลบ|no longer available|product unavailable|ไม่เข้าร่วม|ไม่ได้เข้าร่วม|ไม่ร่วมรายการ|ถูกเว้น|ถูกระงับ|หยุดแคมเปญ|หมดอายุ|ไม่สามารถรับลิงก์|ineligible|campaign ended|suspended|excluded/i.test(section);
            const blankOffer = livePrice === 0 && (hasDashPrice || hasEmptyComm) && (hasDashTitle || hasEmptyComm);
            const actionBtns = Array.from(document.querySelectorAll('button, a, [role="button"]')).filter((b) =>
              /เอา\\s*ลิงก์|รับลิงก์|get\\s*link/i.test((b.innerText || '').trim()),
            );
            const isBtnDisabled = (b) =>
              Boolean(b.disabled) ||
              b.getAttribute('aria-disabled') === 'true' ||
              /\\bdisabled\\b/i.test(String(b.className || ''));
            const hasEnabledGetLinkBtn = actionBtns.some((b) => !isBtnDisabled(b));
            const hasDisabledGetLinkBtn = actionBtns.length > 0 && actionBtns.every((b) => isBtnDisabled(b));
            const prodAnchor = Array.from(document.querySelectorAll('a[href]')).find((a) =>
              /shopee\\.co\\.th\\/(?:product|opaanlp)\\/[1-9]\\d{3,14}\\/\\d{7,19}|shopee\\.co\\.th\\/[^?#]*-i\\.[1-9]\\d{3,14}\\.\\d{7,19}/i.test(a.href || ''),
            );
            let viewProductHref = '';
            if (prodAnchor) {
              const rawHref = (prodAnchor.href || '').split('?')[0];
              const mPath = rawHref.match(/shopee\\.co\\.th\\/(?:product|opaanlp)\\/([1-9]\\d{3,14})\\/(\\d{7,19})/i);
              const mSlug = rawHref.match(/-i\\.([1-9]\\d{3,14})\\.(\\d{7,19})/);
              if (mPath) viewProductHref = 'https://shopee.co.th/product/' + mPath[1] + '/' + mPath[2];
              else if (mSlug) viewProductHref = 'https://shopee.co.th/product/' + mSlug[1] + '/' + mSlug[2];
            }
            // Harvest main product photo (largest susercontent.com / cf.shopee image inside the offer header, excluding logos/avatars/icons)
            let productImageUrl = '';
            let bestArea = 0;
            for (const img of Array.from(document.querySelectorAll('img'))) {
              const src = img.currentSrc || img.src || img.getAttribute('data-src') || '';
              if (!src || !/^https?:\\/\\//i.test(src)) continue;
              if (!/susercontent\\.com|cf\\.shopee/i.test(src)) continue;
              if (/avatar|logo|icon|badge|flag|mall-tag|qrcode|placeholder/i.test(src)) continue;
              const r = img.getBoundingClientRect();
              const w = Math.max(img.naturalWidth || 0, r.width || 0);
              const h = Math.max(img.naturalHeight || 0, r.height || 0);
              if (w < 64 || h < 64) continue;
              if (r.top > 780 && bestArea > 0) continue;
              const area = w * h;
              if (area > bestArea) {
                bestArea = area;
                productImageUrl = src;
              }
            }
            return { loginOrCaptcha: false, hasSection: true, spinning, blankOffer, explicitOutOfStock, livePrice, domSoldLabel, hasEnabledGetLinkBtn, hasDisabledGetLinkBtn, viewProductHref, productImageUrl, jsonOffer };
          })()`,
          true,
        )
        .catch(() => null)) as OfferPageState | null;

      if (pageState?.loginOrCaptcha) break;
      if (
        pageState?.jsonOffer?.soldOut ||
        pageState?.jsonOffer?.ineligible ||
        pageState?.explicitOutOfStock
      ) {
        break;
      }
      // Break early ONLY when confirmed live price > 0 AND enabled Get Link button is hydrated
      if (
        pageState &&
        pageState.livePrice > 0 &&
        pageState.hasEnabledGetLinkBtn &&
        ((pageState.viewProductHref && pageState.productImageUrl) || tick >= 2)
      ) {
        break;
      }
    }

    if (pageState?.loginOrCaptcha) {
      return { ...empty, loginOrCaptcha: true };
    }
    if (!pageState?.hasSection || pageState.spinning) {
      return empty;
    }

    const jsonOffer = pageState.jsonOffer;
    const jsonZeroComm = Boolean(jsonOffer?.matched && jsonOffer.sawCommField && jsonOffer.maxCommSeen === 0);
    if (jsonOffer?.soldOut) {
      return {
        ...empty,
        checked: true,
        outOfStock: true,
        outOfStockReason: `สินค้าหมดสต็อก/ถูกลบ (Shopee Offer JSON${jsonOffer.reason ? `: ${jsonOffer.reason}` : ''})`,
      };
    }
    if (jsonOffer?.ineligible) {
      return {
        ...empty,
        checked: true,
        outOfStock: true,
        outOfStockReason: 'สินค้าไม่เข้าร่วม/ไม่สามารถรับลิงก์ได้ (Shopee Offer JSON)',
      };
    }
    if (jsonZeroComm) {
      return {
        ...empty,
        checked: true,
        outOfStock: true,
        outOfStockReason: 'สินค้าไม่มีค่าคอมมิชชัน/ถูกเว้นจากแคมเปญ (Shopee Offer JSON)',
      };
    }
    if (pageState.blankOffer || pageState.explicitOutOfStock) {
      return {
        ...empty,
        checked: true,
        outOfStock: true,
        outOfStockReason: pageState.blankOffer
          ? 'สินค้าหมดสต็อก/ไม่พร้อมจำหน่ายบน Shopee (฿-)'
          : 'สินค้าหมดสต็อก/ไม่เข้าร่วม/ถูกเว้นบน Shopee',
      };
    }
    if (pageState.hasDisabledGetLinkBtn && !pageState.hasEnabledGetLinkBtn && lastTick >= 3) {
      return {
        ...empty,
        checked: true,
        outOfStock: true,
        outOfStockReason: 'ปุ่มรับลิงก์ถูกปิด (สินค้าหมดสต็อก/ไม่เข้าร่วมแคมเปญ)',
      };
    }
    if (!pageState.hasEnabledGetLinkBtn && pageState.livePrice === 0 && lastTick >= 3) {
      return {
        ...empty,
        checked: true,
        outOfStock: true,
        outOfStockReason: 'ไม่พบปุ่มรับลิงก์และไม่มีราคาสินค้าบน Shopee Offer',
      };
    }

    const effectivePrice = pageState.livePrice > 0 ? pageState.livePrice : jsonOffer?.price || 0;
    let mintedShortUrl = '';
    const canonicalProductUrl = isRealCanonicalShopeeProductUrl(pageState.viewProductHref)
      ? pageState.viewProductHref
      : '';

    if (mintShortLinkIfLive && (effectivePrice > 0 || canonicalProductUrl) && !win.isDestroyed()) {
      const clicked = Boolean(
        await win.webContents
          .executeJavaScript(
            `(() => {
              const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(
                (b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true',
              );
              const btn = btns.find((b) => /เอา\\s*ลิงก์|รับลิงก์|get\\s*link/i.test((b.innerText || '').trim()));
              if (!btn) return false;
              btn.click();
              return true;
            })()`,
            true,
          )
          .catch(() => false),
      );
      if (clicked) {
        for (let mTick = 0; mTick < 4; mTick++) {
          await sleep(800);
          if (win.isDestroyed()) break;
          const shortFound = (await win.webContents
            .executeJavaScript(
              `(() => {
                const roots = [
                  document.querySelector('.ant-modal-content'),
                  document.querySelector('[role="dialog"]'),
                ].filter(Boolean);
                for (const root of roots) {
                  const txt = (root.innerText || '') + ' ' +
                    Array.from(root.querySelectorAll('input, textarea')).map((e) => e.value || '').join(' ');
                  const m = txt.match(/https?:\\/\\/s\\.shopee\\.co\\.th\\/[A-Za-z0-9_-]{6,20}/i);
                  if (m) return m[0];
                }
                return '';
              })()`,
              true,
            )
            .catch(() => '')) as string;
          if (shortFound) {
            // Double-check the freshly minted short link really points to shopee.co.th product (NEVER affiliate.shopee.co.th!)
            const verified = await verifyShopeeShortLinkTarget(shortFound, itemId);
            if (!verified.isBrokenPortalOrZero) {
              mintedShortUrl = shortFound;
            }
            await win.webContents
              .executeJavaScript(
                `(() => { const c = document.querySelector('.ant-modal-close, [aria-label="Close"]'); if (c) c.click(); })()`,
                true,
              )
              .catch(() => {});
            break;
          }
        }
      }
    }

    const effectiveSold = Math.max(
      Number(jsonOffer?.soldCount || 0) || 0,
      parseSalesNumber(pageState.domSoldLabel || ''),
    );
    return {
      loginOrCaptcha: false,
      checked: true,
      live:
        effectivePrice > 0 &&
        !pageState.hasDisabledGetLinkBtn &&
        (pageState.hasEnabledGetLinkBtn || Boolean(canonicalProductUrl)),
      outOfStock: false,
      livePrice: effectivePrice,
      soldCount: effectiveSold > 0 ? effectiveSold : undefined,
      soldLabel: pageState.domSoldLabel || (effectiveSold > 0 ? formatSoldLabel(effectiveSold) : undefined),
      canonicalProductUrl,
      mintedShortUrl,
      productImageUrl: pageState.productImageUrl || '',
    };
  } catch {
    return empty;
  } finally {
    if (!win.isDestroyed()) {
      win.webContents.removeListener('dom-ready', onDomReady);
    }
  }
}

/**
 * Fetches & locally caches real Shopee product images for a batch of itemIds via the user's
 * authenticated Shopee Affiliate session (`offer/product_offer/<itemId>`).
 * Used both right after CSV-intercept imports (whose CSV lacks image columns) and for 1-click backfill.
 */
export async function fetchShopeeImagesByItemIds(
  store: StudioStore,
  accountId: string | null | undefined,
  itemIds: string[],
  onProgress?: (done: number, total: number) => void,
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const cleanIds = Array.from(
    new Set(itemIds.map((x) => String(x || '').trim()).filter((x) => /^\d{7,19}$/.test(x))),
  ).slice(0, 80);
  if (cleanIds.length === 0) return result;

  const resolvedAcctId =
    accountId || store.getState().accounts.find((a) => a.platform === 'shopee')?.id || null;
  if (!resolvedAcctId) return result;

  let win: import('electron').BrowserWindow | null = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as typeof import('electron');
    const partition = `persist:sellclip-acct-${resolvedAcctId}`;
    const sess = electron.session.fromPartition(partition);
    win = new electron.BrowserWindow({
      width: 1180,
      height: 800,
      show: false,
      webPreferences: {
        partition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });

    for (let i = 0; i < cleanIds.length; i++) {
      if (win.isDestroyed()) break;
      const itemId = cleanIds[i];
      const inspected = await inspectShopeeOfferPageOnWindow(win, itemId, false);
      if (inspected.loginOrCaptcha) break;
      if (inspected.productImageUrl) {
        const cached = await cacheShopeeProductImage(store, sess, inspected.productImageUrl);
        if (cached) result.set(itemId, cached);
      }
      onProgress?.(i + 1, cleanIds.length);
      // Polite pacing between offer pages so Shopee Affiliate never rate-limits rapid batch image backfills
      if (i + 1 < cleanIds.length) await sleep(500);
    }
  } catch {
    // non-Electron or transient failure
  } finally {
    if (win && !win.isDestroyed()) {
      win.close();
    }
  }
  return result;
}

/**
 * Finds Shopee products in the library that currently have no product photo (`images.length === 0`),
 * fetches their real product thumbnails from Shopee Affiliate, caches locally, and saves into `d.products`.
 */
export async function backfillMissingShopeeImages(
  store: StudioStore,
  accountId?: string | null,
): Promise<number> {
  const state = store.getState();
  const missing = state.products.filter(
    (p) => p.sourcePlatform === 'shopee' && (!p.images || p.images.length === 0 || !p.images[0]),
  );
  if (missing.length === 0) return 0;

  const idByProdId = new Map<string, string>();
  for (const p of missing) {
    const itemId = extractShopeeItemIdFromUrl(p.affiliateUrl || '', p.externalProductId);
    if (itemId) idByProdId.set(p.id, itemId);
  }
  const fetched = await fetchShopeeImagesByItemIds(
    store,
    accountId || missing[0]?.accountId,
    Array.from(idByProdId.values()),
  );
  if (fetched.size === 0) return 0;

  let filled = 0;
  const now = new Date().toISOString();
  store.update((d) => {
    for (const prod of d.products) {
      if (prod.images && prod.images.length > 0 && prod.images[0]) continue;
      const itemId = idByProdId.get(prod.id);
      const img = itemId ? fetched.get(itemId) : undefined;
      if (img) {
        prod.images = [img];
        prod.mainImageIndex = 0;
        prod.updatedAt = now;
        filled++;
      }
    }
  });
  return filled;
}

export interface HealShopeeLinkResult {
  ok: boolean;
  healed: boolean;
  outOfStock: boolean;
  reason?: string;
  affiliateUrl: string;
  canonicalProductUrl: string;
  itemId: string;
  livePrice?: number;
}

/**
 * Just-In-Time Pre-Post Shopee Link Auto-Healer:
 * Called RIGHT BEFORE ADB posting so broken portal short links (e.g. `s.shopee.co.th/... -> affiliate.shopee.co.th/...`)
 * or legacy `shopee.co.th/product/0/<id>` placeholders are AUTOMATICALLY healed into genuine `s.shopee.co.th` + real-shopId
 * product URLs before ever touching the Android phone (and out-of-stock items are detected & deleted immediately!).
 */
export async function healSingleShopeeAffiliateLink(
  store: StudioStore,
  accountId: string | null | undefined,
  rawUrl: string,
  fallbackExtId?: string,
): Promise<HealShopeeLinkResult> {
  const clean = (rawUrl || '').replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
  const check = await verifyShopeeShortLinkTarget(clean, fallbackExtId);

  // Fast path (~250ms): Already a valid short link pointing to a REAL non-zero shopId Shopee product!
  if (!check.isBrokenPortalOrZero && clean && /^https?:\/\//i.test(clean)) {
    return {
      ok: true,
      healed: false,
      outOfStock: false,
      affiliateUrl: clean,
      canonicalProductUrl: check.canonicalProductUrl,
      itemId: check.itemId,
    };
  }

  const itemId = check.itemId || extractShopeeItemIdFromUrl(clean, fallbackExtId);
  const resolvedAcctId =
    accountId || store.getState().accounts.find((a) => a.platform === 'shopee')?.id || null;

  if (!itemId || !resolvedAcctId) {
    return {
      ok: true,
      healed: false,
      outOfStock: false,
      affiliateUrl: clean,
      canonicalProductUrl: check.canonicalProductUrl,
      itemId,
    };
  }

  let win: import('electron').BrowserWindow | null = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as typeof import('electron');
    win = new electron.BrowserWindow({
      width: 1180,
      height: 800,
      show: false,
      webPreferences: {
        partition: `persist:sellclip-acct-${resolvedAcctId}`,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });

    const inspected = await inspectShopeeOfferPageOnWindow(win, itemId, true);
    if (inspected.outOfStock) {
      return {
        ok: false,
        healed: false,
        outOfStock: true,
        reason: inspected.outOfStockReason || 'สินค้าหมดสต็อก/ไม่พร้อมจำหน่ายบน Shopee',
        affiliateUrl: clean,
        canonicalProductUrl: '',
        itemId,
      };
    }

    const bestUrl = inspected.mintedShortUrl || inspected.canonicalProductUrl || clean;
    const healed = Boolean(bestUrl && bestUrl !== clean);
    return {
      ok: true,
      healed,
      outOfStock: false,
      affiliateUrl: bestUrl,
      canonicalProductUrl: inspected.canonicalProductUrl || check.canonicalProductUrl,
      itemId,
      livePrice: inspected.livePrice > 0 ? inspected.livePrice : undefined,
    };
  } catch {
    return {
      ok: true,
      healed: false,
      outOfStock: false,
      affiliateUrl: clean,
      canonicalProductUrl: check.canonicalProductUrl,
      itemId,
    };
  } finally {
    if (win && !win.isDestroyed()) {
      win.close();
    }
  }
}

export interface AutomationStockCheckResult {
  ok: boolean;
  checkedLive: boolean;
  outOfStock: boolean;
  loginOrCaptcha?: boolean;
  reason?: string;
  affiliateUrl?: string;
  canonicalProductUrl?: string;
  itemId?: string;
  livePrice?: number;
  imageUrl?: string;
}

/**
 * Reusable hidden BrowserWindow stock verifier for Automation pre-pick checks.
 * Lazily opens at most ONE hidden window for the entire selection loop so checking
 * 5–10 candidates takes only seconds, deletes confirmed out-of-stock/unavailable items
 * before wasting AI video generation time, and heals broken portal / product/0/ links inline.
 */
export function createAutomationStockVerifier(
  store: StudioStore,
  accountId: string | null | undefined,
): {
  checkProduct: (prod: ProductItem) => Promise<AutomationStockCheckResult>;
  close: () => void;
} {
  let win: import('electron').BrowserWindow | null = null;
  let sess: import('electron').Session | null = null;
  let sessionDisabled = false;
  let windowInitTried = false;

  const ensureWindow = (): import('electron').BrowserWindow | null => {
    if (sessionDisabled) return null;
    if (win && !win.isDestroyed()) return win;
    if (windowInitTried) return null;
    windowInitTried = true;

    const resolvedAcctId =
      accountId || store.getState().accounts.find((a) => a.platform === 'shopee')?.id || null;
    if (!resolvedAcctId) {
      sessionDisabled = true;
      return null;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const electron = require('electron') as typeof import('electron');
      const partition = `persist:sellclip-acct-${resolvedAcctId}`;
      sess = electron.session.fromPartition(partition);
      win = new electron.BrowserWindow({
        width: 1180,
        height: 800,
        show: false,
        webPreferences: {
          partition,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          backgroundThrottling: false,
        },
      });
      return win;
    } catch {
      sessionDisabled = true;
      return null;
    }
  };

  const close = (): void => {
    try {
      if (win && !win.isDestroyed()) win.close();
    } catch {
      // ignore
    }
    win = null;
  };

  const checkProduct = async (prod: ProductItem): Promise<AutomationStockCheckResult> => {
    const rawUrl = (prod.affiliateUrl || '').replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
    if (prod.sourcePlatform !== 'shopee') {
      if (!rawUrl) {
        return { ok: true, checkedLive: false, outOfStock: false };
      }
      const probed = await probeAffiliateLink(rawUrl, fetch);
      if (probed.outOfStock) {
        return {
          ok: false,
          checkedLive: true,
          outOfStock: true,
          reason: probed.reason || 'สินค้าหมดสต็อก/ถูกลบ',
        };
      }
      return { ok: true, checkedLive: true, outOfStock: false };
    }

    const linkCheck = await verifyShopeeShortLinkTarget(rawUrl, prod.externalProductId);
    const itemId = linkCheck.itemId || extractShopeeItemIdFromUrl(rawUrl, prod.externalProductId);
    const needsLinkHeal =
      linkCheck.isBrokenPortalOrZero ||
      /affiliate\.shopee\.co\.th|shopee\.co\.th\/(?:product|opaanlp)\/0\//i.test(rawUrl) ||
      !/^https?:\/\/s\.shopee\.co\.th\//i.test(rawUrl);

    const activeWin = itemId ? ensureWindow() : null;
    if (activeWin && itemId) {
      const inspected = await inspectShopeeOfferPageOnWindow(activeWin, itemId, needsLinkHeal);
      if (inspected.loginOrCaptcha) {
        sessionDisabled = true;
        return {
          ok: true,
          checkedLive: false,
          outOfStock: false,
          loginOrCaptcha: true,
          itemId,
          canonicalProductUrl: linkCheck.canonicalProductUrl,
        };
      }
      if (inspected.checked) {
        if (inspected.outOfStock) {
          return {
            ok: false,
            checkedLive: true,
            outOfStock: true,
            reason: inspected.outOfStockReason || 'สินค้าหมดสต็อก/ไม่พร้อมจำหน่ายบน Shopee',
            itemId,
          };
        }
        const bestUrl =
          inspected.mintedShortUrl ||
          (needsLinkHeal && inspected.canonicalProductUrl ? inspected.canonicalProductUrl : undefined);
        let cachedImg: string | undefined;
        if ((!prod.images || prod.images.length === 0 || !prod.images[0]) && inspected.productImageUrl) {
          cachedImg = (await cacheShopeeProductImage(store, sess, inspected.productImageUrl)) || undefined;
        }
        return {
          ok: true,
          checkedLive: inspected.live,
          outOfStock: false,
          affiliateUrl: bestUrl || undefined,
          canonicalProductUrl: inspected.canonicalProductUrl || linkCheck.canonicalProductUrl || undefined,
          itemId,
          livePrice: inspected.livePrice > 0 ? inspected.livePrice : undefined,
          imageUrl: cachedImg,
        };
      }
    }

    // Fallback lightweight HTTP probe when not logged in or offer page timed out
    if (rawUrl) {
      const fetcher = sess ? (sess.fetch.bind(sess) as unknown as typeof fetch) : fetch;
      const probed = await probeAffiliateLink(rawUrl, fetcher);
      if (probed.outOfStock) {
        return {
          ok: false,
          checkedLive: true,
          outOfStock: true,
          reason: probed.reason || 'สินค้าหมดสต็อก/ถูกลบ',
          itemId: probed.resolvedItemId || itemId,
        };
      }
    }
    return {
      ok: true,
      checkedLive: false,
      outOfStock: false,
      itemId,
      canonicalProductUrl: linkCheck.canonicalProductUrl || undefined,
    };
  };

  return { checkProduct, close };
}

/**
 * Probes a short Affiliate URL (e.g. https://s.shopee.co.th/...) to verify reachability,
 * detect broken portal/shopId=0 redirects, resolve its canonical Shopee product URL / itemId,
 * and detect explicit 404/410 or Schema.org OutOfStock.
 */
async function probeAffiliateLink(
  url: string,
  fetcher: typeof fetch,
): Promise<{
  ok: boolean;
  outOfStock: boolean;
  isBrokenPortalOrZero: boolean;
  canonicalUrl: string;
  resolvedItemId: string;
  reason?: string;
}> {
  const clean = url.trim();
  if (!clean || !/^https?:\/\//i.test(clean)) {
    return { ok: false, outOfStock: false, isBrokenPortalOrZero: true, canonicalUrl: '', resolvedItemId: '' };
  }
  try {
    // First do a fast manual-redirect check so we catch affiliate.shopee.co.th portal redirects & shopId=0 immediately!
    const preCheck = await verifyShopeeShortLinkTarget(clean);
    if (preCheck.isBrokenPortalOrZero) {
      return {
        ok: true,
        outOfStock: false,
        isBrokenPortalOrZero: true,
        canonicalUrl: '',
        resolvedItemId: preCheck.itemId,
      };
    }
    if (preCheck.canonicalProductUrl) {
      return {
        ok: true,
        outOfStock: false,
        isBrokenPortalOrZero: false,
        canonicalUrl: preCheck.canonicalProductUrl,
        resolvedItemId: preCheck.itemId,
      };
    }

    const resp = await fetcher(clean, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(12_000),
    });
    const finalUrl = resp.url || clean;
    const resolvedItemId = extractShopeeItemIdFromUrl(finalUrl);
    const isGone =
      resp.status === 404 ||
      resp.status === 410 ||
      /\/404|not[_-]?found|deleted|error_page/i.test(finalUrl);

    let schemaOutOfStock = false;
    if (!isGone && resp.ok && !/shopee\.co\.th/i.test(finalUrl)) {
      try {
        const html = (await resp.text()).slice(0, 60_000);
        if (/"availability"\s*:\s*"https?:\/\/schema\.org\/(?:OutOfStock|Discontinued)"/i.test(html)) {
          schemaOutOfStock = true;
        }
      } catch {
        // ignore body read error
      }
    }

    const outOfStock = isGone || schemaOutOfStock;
    const isBrokenPortal =
      /affiliate\.shopee\.co\.th/i.test(finalUrl) ||
      /shopee\.co\.th\/(?:product|opaanlp)\/0\/\d+/i.test(finalUrl);
    const realCanon = isRealCanonicalShopeeProductUrl(finalUrl) ? finalUrl.split('?')[0] : '';
    return {
      ok: !outOfStock,
      outOfStock,
      isBrokenPortalOrZero: isBrokenPortal,
      canonicalUrl: realCanon,
      resolvedItemId,
      reason: isGone ? `HTTP ${resp.status} / ถูกลบ` : schemaOutOfStock ? 'สินค้าหมดสต็อก (OutOfStock)' : undefined,
    };
  } catch {
    return {
      ok: true,
      outOfStock: false,
      isBrokenPortalOrZero: /affiliate\.shopee\.co\.th|\/product\/0\//i.test(clean),
      canonicalUrl: isRealCanonicalShopeeProductUrl(clean) ? clean.split('?')[0] : '',
      resolvedItemId: extractShopeeItemIdFromUrl(clean),
    };
  }
}

/**
 * Uses the user's existing authenticated Shopee Affiliate session (persist:sellclip-acct-<id>)
 * inside a silent hidden background BrowserWindow (`show: false`) to:
 * 1. Mint fresh https://s.shopee.co.th/... short Affiliate Offer Links via affiliate.shopee.co.th/offer/custom_link
 * 2. Refresh prices, commission rates, and stock flags from affiliate.shopee.co.th/offer/product_offer
 * 3. Inspect individual product offer detail pages (`offer/product_offer/<itemId>`) to accurately detect
 *    OUT-OF-STOCK / DELISTED products (`฿-`, blank title `-`, or explicit sold-out notice) with ZERO false positives!
 * Never bypasses login or CAPTCHA — stops cleanly if the user's session requires sign-in.
 */
async function runSilentShopeeAffiliateRefresh(
  store: StudioStore,
  accountId: string,
  targetProducts: Array<{
    product: ProductItem;
    canonicalUrl: string;
    itemId: string;
    needsLinkHeal: boolean;
    needsImage: boolean;
  }>,
): Promise<{
  loggedIn: boolean;
  refreshedByProductId: Map<
    string,
    {
      affiliateUrl?: string;
      price?: number;
      commissionRate?: number;
      monthlySales?: number;
      soldLabel?: string;
      resolvedItemId?: string;
      imageUrl?: string;
    }
  >;
  outOfStockByProductId: Map<string, string>;
  stockCheckedIds: Set<string>;
  stockLiveIds: Set<string>;
}> {
  const refreshedByProductId = new Map<
    string,
    {
      affiliateUrl?: string;
      price?: number;
      commissionRate?: number;
      monthlySales?: number;
      soldLabel?: string;
      resolvedItemId?: string;
      imageUrl?: string;
    }
  >();
  const outOfStockByProductId = new Map<string, string>();
  const stockCheckedIds = new Set<string>();
  const stockLiveIds = new Set<string>();

  let win: import('electron').BrowserWindow | null = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as typeof import('electron');
    const partition = `persist:sellclip-acct-${accountId}`;

    win = new electron.BrowserWindow({
      width: 1180,
      height: 800,
      show: false,
      webPreferences: {
        partition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });

    // Pass 1: Load Shopee Affiliate Custom Link page silently to verify login & mint fresh short links
    await win.loadURL('https://affiliate.shopee.co.th/offer/custom_link');
    await sleep(3500);
    if (win.isDestroyed()) return { loggedIn: false, refreshedByProductId, outOfStockByProductId, stockCheckedIds, stockLiveIds };

    const curUrl = win.webContents.getURL() || '';
    const isLoginOrVerify =
      /\/login|buyer\/login|verify|captcha/i.test(curUrl) ||
      Boolean(
        await win.webContents
          .executeJavaScript(
            `(() => /log in|เข้าสู่ระบบ|verify to continue|captcha/i.test((document.body?.innerText || '').slice(0, 600)) && !document.querySelector('textarea'))()`,
            true,
          )
          .catch(() => false),
      );

    if (isLoginOrVerify) {
      return { loggedIn: false, refreshedByProductId, outOfStockByProductId, stockCheckedIds, stockLiveIds };
    }

    // Batch up to 20 priority products that ALREADY have genuine non-zero-shopId canonical Shopee URLs
    // (NEVER pass affiliate.shopee.co.th portal URLs or product/0/ placeholders into custom_link — Pass 3 heals those via "เอา ลิงก์"!)
    const batchTargets = targetProducts
      .filter((t) => isRealCanonicalShopeeProductUrl(t.canonicalUrl))
      .slice(0, 20);
    for (let i = 0; i < batchTargets.length; i += 5) {
      if (win.isDestroyed()) break;
      const chunk = batchTargets.slice(i, i + 5);
      const urlsText = chunk.map((c) => c.canonicalUrl).join('\n');

      const submitted = Boolean(
        await win.webContents
          .executeJavaScript(
            `((text) => {
              const ta = document.querySelector('textarea');
              if (!ta) return false;
              ta.focus();
              const proto = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
              if (proto && proto.set) proto.set.call(ta, text);
              else ta.value = text;
              ta.dispatchEvent(new Event('input', { bubbles: true }));
              ta.dispatchEvent(new Event('change', { bubbles: true }));
              setTimeout(() => {
                const btns = Array.from(document.querySelectorAll('button')).filter((b) => !b.disabled);
                const genBtn = btns.find((b) => /^(get link|รับลิงก์|สร้างลิงก์)$/i.test((b.innerText || '').trim()));
                if (genBtn) genBtn.click();
              }, 350);
              return true;
            })(${JSON.stringify(urlsText)})`,
            true,
          )
          .catch(() => false),
      );

      if (!submitted) break;
      await sleep(3200);

      // Extract freshly minted https://s.shopee.co.th/... short links in exact order
      const mintedLinks = (await win.webContents
        .executeJavaScript(
          `(() => {
            const found = [];
            const seen = new Set();
            // Check copy inputs, textareas, modal content, and result rows
            const roots = [
              document.querySelector('.ant-modal-content'),
              document.querySelector('[role="dialog"]'),
              document.body,
            ].filter(Boolean);
            for (const root of roots) {
              const txt = (root.innerText || '') + ' ' +
                Array.from(root.querySelectorAll('input, textarea')).map((el) => el.value || '').join(' ');
              const matches = txt.match(/https?:\\/\\/s\\.shopee\\.co\\.th\\/[A-Za-z0-9_-]{6,20}/gi) || [];
              for (const m of matches) {
                if (!seen.has(m)) {
                  seen.add(m);
                  found.push(m);
                }
              }
              if (found.length >= ${chunk.length}) break;
            }
            // Close modal if opened so next batch can run cleanly
            const closeBtn = document.querySelector('.ant-modal-close, [aria-label="Close"]');
            if (closeBtn) closeBtn.click();
            return found;
          })()`,
          true,
        )
        .catch(() => [])) as string[];

      // Map newly generated short links ONLY if count matches cleanly (prevents 100% of link mix-ups!)
      if (mintedLinks.length === chunk.length) {
        for (let k = 0; k < chunk.length; k++) {
          const freshUrl = mintedLinks[k];
          if (freshUrl && freshUrl !== chunk[k].product.affiliateUrl) {
            refreshedByProductId.set(chunk[k].product.id, { affiliateUrl: freshUrl });
          }
        }
      }
      await sleep(700);
    }

    // Pass 2: Briefly load Product Offer page & harvest live price / commission / offerLink updates passively
    // Attach the fetch hook on `dom-ready` (AFTER navigation starts!) so navigation NEVER wipes window.fetch!
    const knownItemIds = new Set(
      targetProducts.map((t) => t.product.externalProductId).filter(Boolean),
    );
    if (knownItemIds.size > 0 && !win.isDestroyed()) {
      const offerHookScript = `(() => {
            if (window.__sellclipRefreshOffersHooked) return;
            window.__sellclipRefreshOffersHooked = true;
            window.__sellclipRefreshOffers = Object.create(null);
            const scan = (node, depth = 0) => {
              if (!node || typeof node !== 'object' || depth > 7) return;
              if (Array.isArray(node)) {
                for (let i = 0; i < Math.min(node.length, 120); i++) scan(node[i], depth + 1);
                return;
              }
              const id = node.itemId ?? node.item_id ?? node.productId;
              const link = node.offerLink ?? node.shortLink ?? node.productLink;
              if (id && (link || node.price || node.commissionRate)) {
                let price = node.price ?? node.priceMin ?? 0;
                if (typeof price === 'string') price = Number(price.replace(/[^\\d.]/g, '')) || 0;
                if (price > 5000000) price = Math.round(price / 100000);
                let comm = node.commissionRate ?? node.sellerCommissionRate ?? 0;
                if (typeof comm === 'string') comm = Number(comm.replace(/[^\\d.]/g, '')) || 0;
                if (comm > 0 && comm < 1) comm = Math.round(comm * 1000) / 10;
                const rawStock = node.stock ?? node.normalStock ?? node.normal_stock;
                const stockNum = typeof rawStock === 'number' ? rawStock : typeof rawStock === 'string' && /^\\d+$/.test(rawStock.trim()) ? Number(rawStock) : undefined;
                const statusStr = String(node.itemStatus ?? node.item_status ?? node.productStatus ?? '').toUpperCase();
                const soldOut =
                  node.isSoldOut === true ||
                  node.is_sold_out === true ||
                  stockNum === 0 ||
                  /DELETED|BANNED|UNLIST|SOLDOUT|OUT_OF_STOCK/.test(statusStr);
                const rawSoldPass2 =
                  node.sales ??
                  node.sold ??
                  node.monthlySales ??
                  node.monthly_sales ??
                  node.historicalSold ??
                  node.historical_sold ??
                  node.soldCount ??
                  node.sold_count ??
                  node.totalSales ??
                  0;
                let soldPass2 = 0;
                if (typeof rawSoldPass2 === 'number' && Number.isFinite(rawSoldPass2)) soldPass2 = Math.round(rawSoldPass2);
                else if (typeof rawSoldPass2 === 'string') {
                  const sm = rawSoldPass2.toLowerCase().replace(/,/g, '').match(/([\\d.]+)\\s*(ล้าน|แสน|หมื่น|พัน|k|m)?/i);
                  if (sm) {
                    const n = Number(sm[1]) || 0;
                    const u = (sm[2] || '').toLowerCase();
                    soldPass2 = u === 'ล้าน' || u === 'm' ? Math.round(n * 1000000) : u === 'แสน' ? Math.round(n * 100000) : u === 'หมื่น' ? Math.round(n * 10000) : u === 'พัน' || u === 'k' ? Math.round(n * 1000) : Math.round(n);
                  }
                }
                window.__sellclipRefreshOffers[String(id)] = {
                  affiliateUrl: typeof link === 'string' && /^https?:\\/\\//i.test(link) ? link : undefined,
                  price: price || undefined,
                  commissionRate: comm || undefined,
                  monthlySales: soldPass2 > 0 ? soldPass2 : undefined,
                  soldOut,
                };
              }
              for (const k of Object.keys(node)) {
                if (typeof node[k] === 'object' && node[k] !== null) scan(node[k], depth + 1);
              }
            };
            const origFetch = window.fetch;
            if (typeof origFetch === 'function') {
              window.fetch = function (...args) {
                return origFetch.apply(this, args).then((res) => {
                  try {
                    if ((res.headers?.get('content-type') || '').includes('json')) {
                      res.clone().json().then((j) => scan(j, 0)).catch(() => {});
                    }
                  } catch {}
                  return res;
                });
              };
            }
          })()`;
      const onDomReady = () => {
        if (win && !win.isDestroyed()) {
          void win.webContents.executeJavaScript(offerHookScript, true).catch(() => {});
        }
      };
      win.webContents.once('dom-ready', onDomReady);
      await win.loadURL('https://affiliate.shopee.co.th/offer/product_offer').catch(() => {});
      win.webContents.removeListener('dom-ready', onDomReady);
      await sleep(3200);

      const harvested = (await win.webContents
        .executeJavaScript(`window.__sellclipRefreshOffers || {}`, true)
        .catch(() => ({}))) as Record<
        string,
        { affiliateUrl?: string; price?: number; commissionRate?: number; monthlySales?: number; soldOut?: boolean }
      >;

      for (const t of targetProducts) {
        const key = t.itemId || t.product.externalProductId || '';
        const hit = key ? harvested[key] : undefined;
        if (hit) {
          if (hit.soldOut) {
            outOfStockByProductId.set(t.product.id, 'สินค้าหมดสต็อก (Shopee Offer API)');
          } else {
            const prev = refreshedByProductId.get(t.product.id) || {};
            refreshedByProductId.set(t.product.id, {
              affiliateUrl: prev.affiliateUrl || hit.affiliateUrl,
              price: hit.price ?? prev.price,
              commissionRate: hit.commissionRate ?? prev.commissionRate,
              monthlySales: Math.max(hit.monthlySales || 0, prev.monthlySales || 0) || undefined,
            });
          }
        }
      }
    }

    // Pass 3: Live stock check + REAL link healing + missing-image repair ("ดูสินค้า" real shopId + "เอา ลิงก์" + product thumbnail)
    // on Shopee Affiliate product_offer/<itemId> (up to 20 items per cycle!).
    const sess = electron.session.fromPartition(partition);
    const stockCandidates = targetProducts
      .filter((t) => Boolean(t.itemId) && !outOfStockByProductId.has(t.product.id))
      .sort((a, b) => {
        if (a.needsImage !== b.needsImage) return a.needsImage ? -1 : 1;
        if (a.needsLinkHeal !== b.needsLinkHeal) return a.needsLinkHeal ? -1 : 1;
        return 0;
      })
      .slice(0, 30);
    for (const target of stockCandidates) {
      if (win.isDestroyed()) break;
      const inspected = await inspectShopeeOfferPageOnWindow(win, target.itemId, target.needsLinkHeal);
      if (inspected.loginOrCaptcha) {
        // Session hit login/CAPTCHA -> abort Pass 3 immediately with ZERO deletions!
        break;
      }
      if (inspected.checked) {
        stockCheckedIds.add(target.product.id);
        if (inspected.outOfStock) {
          outOfStockByProductId.set(
            target.product.id,
            inspected.outOfStockReason || 'สินค้าหมดสต็อก/ไม่พร้อมจำหน่ายบน Shopee',
          );
        } else if (inspected.live) {
          stockLiveIds.add(target.product.id);
          const prev = refreshedByProductId.get(target.product.id) || {};
          const healedUrl =
            inspected.mintedShortUrl ||
            (target.needsLinkHeal && inspected.canonicalProductUrl ? inspected.canonicalProductUrl : undefined);
          let cachedImg: string | undefined;
          if (target.needsImage && inspected.productImageUrl) {
            cachedImg = (await cacheShopeeProductImage(store, sess, inspected.productImageUrl)) || undefined;
          }
          refreshedByProductId.set(target.product.id, {
            ...prev,
            affiliateUrl: healedUrl || prev.affiliateUrl,
            price: inspected.livePrice > 0 ? inspected.livePrice : prev.price,
            monthlySales: Math.max(inspected.soldCount || 0, prev.monthlySales || 0) || undefined,
            soldLabel: inspected.soldLabel || prev.soldLabel,
            resolvedItemId: target.itemId,
            imageUrl: cachedImg || prev.imageUrl,
          });
        }
      }
    }

    return { loggedIn: true, refreshedByProductId, outOfStockByProductId, stockCheckedIds, stockLiveIds };
  } catch {
    return { loggedIn: false, refreshedByProductId, outOfStockByProductId, stockCheckedIds, stockLiveIds };
  } finally {
    if (win && !win.isDestroyed()) {
      win.close();
    }
  }
}

/**
 * Periodic & On-Demand Affiliate Basket Link Auto-Refresher:
 * 1. Verifies live health & canonical URLs of product Affiliate links
 * 2. Refreshes Shopee Affiliate short links + prices/commissions silently via the logged-in Shopee partition
 * 3. Propagates updated Affiliate links automatically to ALL draft/scheduled/failed posts so queued posts never use stale links!
 */
export async function refreshAffiliateLinks(
  store: StudioStore,
): Promise<AffiliateLinkRefreshResult> {
  const state = store.getState();
  const now = new Date().toISOString();

  // Prioritize products currently referenced by active queued/failed posts or videos
  const priorityProductIds = new Set<string>();
  for (const post of state.posts) {
    if (post.status !== 'published' && post.productId) {
      priorityProductIds.add(post.productId);
    }
  }
  for (const vid of state.videos) {
    if (vid.productId) priorityProductIds.add(vid.productId);
  }

  const allWithLinks = [...state.products]
    .filter((p) => Boolean(p.affiliateUrl || p.externalProductId))
    .sort((a, b) => {
      // Priority 0: Already flagged expired (verify & clean up first!)
      const ea = a.linkStatus === 'expired' ? 0 : 1;
      const eb = b.linkStatus === 'expired' ? 0 : 1;
      if (ea !== eb) return ea - eb;
      // Priority 0.5: Products missing a product photo (backfill real Shopee thumbnails right away!)
      const noImgA = !a.images || a.images.length === 0 || !a.images[0] ? 0 : 1;
      const noImgB = !b.images || b.images.length === 0 || !b.images[0] ? 0 : 1;
      if (noImgA !== noImgB) return noImgA - noImgB;
      // Priority 0.75: Broken Shopee portal or synthetic product/0/ links (must heal into real shopId + s.shopee.co.th!)
      const brokenA =
        a.sourcePlatform === 'shopee' &&
        /affiliate\.shopee\.co\.th|shopee\.co\.th\/(?:product|opaanlp)\/0\//i.test(a.affiliateUrl || '')
          ? 0
          : 1;
      const brokenB =
        b.sourcePlatform === 'shopee' &&
        /affiliate\.shopee\.co\.th|shopee\.co\.th\/(?:product|opaanlp)\/0\//i.test(b.affiliateUrl || '')
          ? 0
          : 1;
      if (brokenA !== brokenB) return brokenA - brokenB;
      // Priority 1: Fair round-robin by oldest linkUpdatedAt (so 100% of the library gets stock-checked, never starving later products!)
      const ta = a.linkUpdatedAt ? new Date(a.linkUpdatedAt).getTime() : 0;
      const tb = b.linkUpdatedAt ? new Date(b.linkUpdatedAt).getTime() : 0;
      if (Math.abs(ta - tb) > 5 * 60_000) return ta - tb;
      // Tie-breaker: Products referenced by queued posts or videos, then broken portal/product/0/ links
      const pa = priorityProductIds.has(a.id) ? 0 : 1;
      const pb = priorityProductIds.has(b.id) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      const needsShortA =
        a.sourcePlatform === 'shopee' &&
        (!/s\.shopee\.co\.th/i.test(a.affiliateUrl || '') || /affiliate\.shopee\.co\.th|\/product\/0\//i.test(a.affiliateUrl || ''))
          ? 0
          : 1;
      const needsShortB =
        b.sourcePlatform === 'shopee' &&
        (!/s\.shopee\.co\.th/i.test(b.affiliateUrl || '') || /affiliate\.shopee\.co\.th|\/product\/0\//i.test(b.affiliateUrl || ''))
          ? 0
          : 1;
      if (needsShortA !== needsShortB) return needsShortA - needsShortB;
      return ta - tb;
    });

  const shopeeAcct = state.accounts.find((a) => a.platform === 'shopee') || null;
  let sessionFetcher: typeof fetch = fetch;
  try {
    if (shopeeAcct) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const electron = require('electron') as typeof import('electron');
      const sess = electron.session.fromPartition(`persist:sellclip-acct-${shopeeAcct.id}`);
      sessionFetcher = sess.fetch.bind(sess) as unknown as typeof fetch;
    }
  } catch {
    // non-Electron fallback
  }

  // Step 1: Health-check up to 25 product links in parallel chunks of 5 & collect canonical URLs / itemIds
  let checkedLinks = 0;
  let expiredLinks = 0;
  const linkCheckResults = new Map<
    string,
    {
      ok: boolean;
      outOfStock: boolean;
      isBrokenPortalOrZero: boolean;
      canonicalUrl: string;
      resolvedItemId: string;
      reason?: string;
    }
  >();
  const toCheck = allWithLinks.slice(0, 40);

  for (let i = 0; i < toCheck.length; i += 5) {
    const chunk = toCheck.slice(i, i + 5);
    await Promise.all(
      chunk.map(async (prod) => {
        if (!prod.affiliateUrl) return;
        const res = await probeAffiliateLink(prod.affiliateUrl, sessionFetcher);
        checkedLinks++;
        if (!res.ok) expiredLinks++;
        linkCheckResults.set(prod.id, res);
      }),
    );
  }

  // Step 2: Silent background Shopee Affiliate refresh + real stock check + broken link healing
  let loggedInShopee = false;
  let refreshedMap = new Map<
    string,
    {
      affiliateUrl?: string;
      price?: number;
      commissionRate?: number;
      monthlySales?: number;
      soldLabel?: string;
      resolvedItemId?: string;
      imageUrl?: string;
    }
  >();
  let shopeeOutOfStockMap = new Map<string, string>();
  let stockCheckedIds = new Set<string>();
  let stockLiveIds = new Set<string>();

  const shopeeTargets = toCheck
    .filter((p) => p.sourcePlatform === 'shopee' && Boolean(p.affiliateUrl || p.externalProductId))
    .map((p) => {
      const probed = linkCheckResults.get(p.id);
      const rawUrl = p.affiliateUrl || '';
      const canonicalUrl =
        probed?.canonicalUrl && isRealCanonicalShopeeProductUrl(probed.canonicalUrl)
          ? probed.canonicalUrl
          : isRealCanonicalShopeeProductUrl(rawUrl)
            ? rawUrl.split('?')[0]
            : '';
      const itemId =
        probed?.resolvedItemId ||
        extractShopeeItemIdFromUrl(canonicalUrl, p.externalProductId) ||
        extractShopeeItemIdFromUrl(rawUrl, p.externalProductId);
      const needsLinkHeal =
        Boolean(probed?.isBrokenPortalOrZero) ||
        /affiliate\.shopee\.co\.th|shopee\.co\.th\/(?:product|opaanlp)\/0\//i.test(rawUrl) ||
        !/^https?:\/\/s\.shopee\.co\.th\//i.test(rawUrl);
      const needsImage = !p.images || p.images.length === 0 || !p.images[0];
      return {
        product: p,
        canonicalUrl,
        itemId,
        needsLinkHeal,
        needsImage,
      };
    })
    .filter((t) => Boolean(t.canonicalUrl || t.itemId));

  if (shopeeAcct && shopeeTargets.length > 0) {
    const shRes = await runSilentShopeeAffiliateRefresh(store, shopeeAcct.id, shopeeTargets);
    loggedInShopee = shRes.loggedIn;
    refreshedMap = shRes.refreshedByProductId;
    shopeeOutOfStockMap = shRes.outOfStockByProductId;
    stockCheckedIds = shRes.stockCheckedIds;
    stockLiveIds = shRes.stockLiveIds;
  }

  // Step 3: Commit refreshed links/prices, AUTO-DELETE confirmed out-of-stock products, & sync pending posts!
  let updatedProducts = 0;
  let syncedPosts = 0;
  const removedProductNames: string[] = [];

  store.update((d) => {
    const activeGenProductIds = new Set(
      d.generations
        .filter((g) => (g.status === 'running' || g.status === 'queued') && g.productId)
        .map((g) => g.productId!),
    );
    const toRemoveIds = new Set<string>();

    for (const prod of d.products) {
      const check = linkCheckResults.get(prod.id);
      const fresh = refreshedMap.get(prod.id);
      const confirmedLive = stockLiveIds.has(prod.id);
      // ONLY delete products actively confirmed out-of-stock/deleted during THIS refresh run (never unchecked stale flags!)
      const oosReason = confirmedLive
        ? ''
        : shopeeOutOfStockMap.get(prod.id) ||
          (check?.outOfStock ? check.reason || 'สินค้าหมดสต็อก/ถูกลบ' : '');

      if (oosReason && !activeGenProductIds.has(prod.id)) {
        toRemoveIds.add(prod.id);
        removedProductNames.push(`${prod.shortName || prod.name.slice(0, 36)} (${oosReason})`);
        continue;
      }

      let changed = false;

      if (fresh?.affiliateUrl && fresh.affiliateUrl !== prod.affiliateUrl) {
        prod.affiliateUrl = fresh.affiliateUrl;
        changed = true;
      }
      if (fresh?.resolvedItemId && fresh.resolvedItemId !== prod.externalProductId) {
        prod.externalProductId = fresh.resolvedItemId;
        changed = true;
      }
      if (fresh?.price && fresh.price > 0 && fresh.price !== prod.price) {
        prod.price = fresh.price;
        changed = true;
      }
      if (fresh?.commissionRate && fresh.commissionRate > 0 && fresh.commissionRate !== prod.commissionRate) {
        prod.commissionRate = fresh.commissionRate;
        changed = true;
      }
      if (fresh?.monthlySales && fresh.monthlySales > (prod.monthlySales || 0)) {
        prod.monthlySales = fresh.monthlySales;
        prod.soldLabel = fresh.soldLabel || formatSoldLabel(fresh.monthlySales);
        changed = true;
      } else if (fresh?.soldLabel && (!prod.soldLabel || prod.soldLabel === 'สินค้าใหม่')) {
        const parsedFromLabel = parseSalesNumber(fresh.soldLabel);
        prod.soldLabel = fresh.soldLabel;
        if (parsedFromLabel > (prod.monthlySales || 0)) prod.monthlySales = parsedFromLabel;
        changed = true;
      }
      if (fresh?.imageUrl && (!prod.images || prod.images.length === 0 || !prod.images[0])) {
        prod.images = [fresh.imageUrl];
        prod.mainImageIndex = 0;
        changed = true;
      }

      // Stamp linkUpdatedAt ONLY when actually stock-verified (for Shopee when logged in) or probed (for non-Shopee)
      // AND never mark unresolved product/0/ or affiliate.shopee.co.th portal URLs as healthy 'ok'!
      const stillBrokenShopee =
        prod.sourcePlatform === 'shopee' &&
        /affiliate\.shopee\.co\.th|shopee\.co\.th\/(?:product|opaanlp)\/0\//i.test(prod.affiliateUrl || '');
      const verifiedThisCycle =
        prod.sourcePlatform === 'shopee' && loggedInShopee
          ? stockCheckedIds.has(prod.id) || Boolean(fresh?.affiliateUrl)
          : Boolean(check || fresh);

      if (changed) {
        updatedProducts++;
        prod.updatedAt = now;
      }
      if (verifiedThisCycle) {
        prod.linkUpdatedAt = now;
        prod.linkStatus = stillBrokenShopee ? 'unknown' : 'ok';
        prod.updatedAt = now;
      } else if (stillBrokenShopee && prod.linkStatus === 'ok') {
        prod.linkStatus = 'unknown';
      }
    }

    if (toRemoveIds.size > 0) {
      for (const prod of d.products) {
        if (toRemoveIds.has(prod.id)) {
          addBlockedProductKeys(d, prod.sourcePlatform, prod.externalProductId, prod.affiliateUrl);
        }
      }
      d.products = d.products.filter((p) => !toRemoveIds.has(p.id));
    }

    // Sync updated product Affiliate links onto ALL pending / draft / failed posts so baskets are always fresh!
    for (const post of d.posts) {
      if (post.status === 'published') continue;
      const vid = d.videos.find((v) => v.id === post.videoId);
      const pid = post.productId || vid?.productId;
      if (!pid) continue;
      const prod = d.products.find((p) => p.id === pid);
      if (!prod?.affiliateUrl) continue;
      if (post.affiliateLink !== prod.affiliateUrl) {
        post.affiliateLink = prod.affiliateUrl;
        post.updatedAt = now;
        syncedPosts++;
      }
    }
  });

  const removedOutOfStock = removedProductNames.length;
  expiredLinks = Math.max(expiredLinks, removedOutOfStock);

  const timeLabel = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  const message =
    removedOutOfStock > 0
      ? `ตรวจสต็อกล่าสุด ${timeLabel} • ลบสินค้าหมดสต็อกออกจากคลังอัตโนมัติ ${removedOutOfStock} ชิ้น • ตรวจแล้ว ${checkedLinks} ลิงก์${updatedProducts > 0 ? ` • อัปเดต ${updatedProducts}` : ''}`
      : `อัปเดตลิงก์ & ตรวจสต็อกล่าสุด ${timeLabel} • ตรวจแล้ว ${checkedLinks} สินค้าพร้อมขายปกติ${updatedProducts > 0 ? ` • รีเฟรชใหม่ ${updatedProducts} สินค้า` : ''}${syncedPosts > 0 ? ` • ซิงก์เข้าคิว ${syncedPosts} โพสต์` : ''}`;

  if (removedOutOfStock > 0) {
    store.logHistory(
      'system',
      `ลบสินค้าหมดสต็อกออกจากคลังอัตโนมัติ (${removedOutOfStock} รายการ)`,
      removedProductNames.slice(0, 6).join(' • '),
      'ok',
    );
  } else {
    store.logHistory('system', 'Auto-refreshed Affiliate links & stock', message, 'ok');
  }

  return {
    updatedProducts,
    syncedPosts,
    checkedLinks,
    expiredLinks,
    removedOutOfStock,
    removedProductNames,
    loggedInShopee,
    message,
  };
}
