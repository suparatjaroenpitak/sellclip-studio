import type { ProductItem } from '@shared/types';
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

/**
 * Probes a short Affiliate URL (e.g. https://s.shopee.co.th/...) to verify reachability,
 * resolve its canonical Shopee product URL / itemId, and detect explicit 404/410 or Schema.org OutOfStock.
 */
async function probeAffiliateLink(
  url: string,
  fetcher: typeof fetch,
): Promise<{ ok: boolean; outOfStock: boolean; canonicalUrl: string; resolvedItemId: string; reason?: string }> {
  const clean = url.trim();
  if (!clean || !/^https?:\/\//i.test(clean)) {
    return { ok: false, outOfStock: false, canonicalUrl: '', resolvedItemId: '' };
  }
  try {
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
    // Treat 403/429/5xx WAF/rate-limit as inconclusive (ok: true) so transient blocks NEVER cause false deletions!
    const isHardDead = isGone || schemaOutOfStock;
    return {
      ok: !isHardDead,
      outOfStock,
      canonicalUrl: /^https?:\/\/[^/]*shopee\.co\.th/i.test(finalUrl) ? finalUrl.split('?')[0] : clean,
      resolvedItemId,
      reason: isGone ? `HTTP ${resp.status} / ถูกลบ` : schemaOutOfStock ? 'สินค้าหมดสต็อก (OutOfStock)' : undefined,
    };
  } catch {
    // Transient network timeout shouldn't falsely mark a working link expired or delete it!
    return { ok: true, outOfStock: false, canonicalUrl: clean, resolvedItemId: extractShopeeItemIdFromUrl(clean) };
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
  accountId: string,
  targetProducts: Array<{ product: ProductItem; canonicalUrl: string; itemId: string }>,
): Promise<{
  loggedIn: boolean;
  refreshedByProductId: Map<
    string,
    { affiliateUrl?: string; price?: number; commissionRate?: number }
  >;
  outOfStockByProductId: Map<string, string>;
  stockCheckedIds: Set<string>;
  stockLiveIds: Set<string>;
}> {
  const refreshedByProductId = new Map<
    string,
    { affiliateUrl?: string; price?: number; commissionRate?: number }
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

    // Batch up to 20 priority products (4 batches x 5 links — Shopee Custom Link allows 5 links per submit)
    const batchTargets = targetProducts.slice(0, 20);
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
          } else if (freshUrl) {
            refreshedByProductId.set(chunk[k].product.id, { affiliateUrl: freshUrl });
          }
        }
      }
      await sleep(700);
    }

    // Pass 2: Briefly load Product Offer page & harvest live price / commission / offerLink updates passively
    const knownItemIds = new Set(
      targetProducts.map((t) => t.product.externalProductId).filter(Boolean),
    );
    if (knownItemIds.size > 0 && !win.isDestroyed()) {
      await win.webContents
        .executeJavaScript(
          `(() => {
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
                window.__sellclipRefreshOffers[String(id)] = {
                  affiliateUrl: typeof link === 'string' && /^https?:\\/\\//i.test(link) ? link : undefined,
                  price: price || undefined,
                  commissionRate: comm || undefined,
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
          })()`,
          true,
        )
        .catch(() => {});

      await win.loadURL('https://affiliate.shopee.co.th/offer/product_offer').catch(() => {});
      await sleep(3200);

      const harvested = (await win.webContents
        .executeJavaScript(`window.__sellclipRefreshOffers || {}`, true)
        .catch(() => ({}))) as Record<
        string,
        { affiliateUrl?: string; price?: number; commissionRate?: number; soldOut?: boolean }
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
            });
          }
        }
      }
    }

    // Pass 3: Live stock & availability inspection on Shopee Affiliate product_offer/<itemId> (up to 20 items per cycle!)
    // Empirically verified: out-of-stock/delisted Shopee offers render "รายละเอียดข้อเสนอสินค้า - ดูสินค้า 0 ฿- ... -- --"
    // whereas live in-stock offers render real product title + "฿<price>"!
    // CRITICAL SAFETY RULE: Break early ONLY on confirmed livePrice > 0! Never judge blankOffer before the full
    // 4.5s settle window + no active loading spinner, so SPA skeleton placeholders can NEVER trigger false deletions!
    const stockCandidates = targetProducts
      .filter((t) => Boolean(t.itemId) && !outOfStockByProductId.has(t.product.id))
      .slice(0, 20);
    for (const target of stockCandidates) {
      if (win.isDestroyed()) break;
      try {
        await win.loadURL(`https://affiliate.shopee.co.th/offer/product_offer/${target.itemId}`);
        interface OfferPageState {
          loginOrCaptcha: boolean;
          hasSection: boolean;
          spinning: boolean;
          blankOffer: boolean;
          explicitOutOfStock: boolean;
          livePrice: number;
        }
        let pageState: OfferPageState | null = null;

        for (let tick = 0; tick < 5; tick++) {
          await sleep(950);
          if (win.isDestroyed()) break;
          pageState = (await win.webContents
            .executeJavaScript(
              `(() => {
                const url = location.href || '';
                const txt = (document.body?.innerText || '').replace(/\\s+/g, ' ').trim();
                const loginOrCaptcha = /\\/login|verify|captcha/i.test(url) || (/เข้าสู่ระบบ|log in|verify to continue|captcha/i.test(txt.slice(0, 500)) && !/รายละเอียดข้อเสนอสินค้า|Product Offer Details/i.test(txt));
                if (loginOrCaptcha) return { loginOrCaptcha: true, hasSection: false, spinning: false, blankOffer: false, explicitOutOfStock: false, livePrice: 0 };
                const idx = txt.search(/รายละเอียดข้อเสนอสินค้า|Product Offer Details/i);
                const spinning = Boolean(document.querySelector('.ant-spin-spinning, [aria-busy="true"]'));
                if (idx < 0) return { loginOrCaptcha: false, hasSection: false, spinning, blankOffer: false, explicitOutOfStock: false, livePrice: 0 };
                const section = txt.slice(idx, idx + 700);
                const priceM = section.match(/฿\\s*([\\d,]+(?:\\.\\d+)?)/);
                const livePrice = priceM ? Number(priceM[1].replace(/,/g, '')) : 0;
                const hasDashPrice = /฿\\s*-/.test(section);
                const hasDashTitle = /(?:รายละเอียดข้อเสนอสินค้า|Product Offer Details)\\s*-\\s*(?:ดูสินค้า|View Product)/i.test(section);
                const hasEmptyComm = /โซเชียลมีเดีย\\s*--\\s*--|Social Media\\s*--\\s*--/i.test(section);
                const explicitOutOfStock = /สินค้าหมด|หมดสต็อก|out of stock|sold out|สินค้าถูกลบ|ไม่พบสินค้า|สินค้าไม่พร้อมจำหน่าย|รายการนี้ถูกลบ|no longer available|product unavailable/i.test(section);
                const blankOffer = livePrice === 0 && hasDashPrice && (hasDashTitle || hasEmptyComm);
                return { loginOrCaptcha: false, hasSection: true, spinning, blankOffer, explicitOutOfStock, livePrice };
              })()`,
              true,
            )
            .catch(() => null)) as OfferPageState | null;

          // Break immediately on login/CAPTCHA OR confirmed live price (livePrice > 0 never appears in a skeleton!)
          if (pageState?.loginOrCaptcha || (pageState && pageState.livePrice > 0)) break;
        }

        if (pageState?.loginOrCaptcha) {
          // Session hit login/CAPTCHA -> abort Pass 3 immediately with ZERO deletions!
          break;
        }
        if (pageState?.hasSection && !pageState.spinning) {
          stockCheckedIds.add(target.product.id);
          if (pageState.livePrice > 0) {
            stockLiveIds.add(target.product.id);
            const prev = refreshedByProductId.get(target.product.id) || {};
            refreshedByProductId.set(target.product.id, {
              ...prev,
              price: pageState.livePrice,
            });
          } else if (pageState.blankOffer) {
            outOfStockByProductId.set(target.product.id, 'สินค้าหมดสต็อก/ไม่พร้อมจำหน่ายบน Shopee (฿-)');
          } else if (pageState.explicitOutOfStock) {
            outOfStockByProductId.set(target.product.id, 'สินค้าหมดสต็อก/ถูกลบจาก Shopee');
          }
        }
      } catch {
        // Transient load failure -> never delete!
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

  const normalizeShopeeUrl = (raw: string, extId?: string): string => {
    const m = (raw || '').match(/affiliate\.shopee\.co\.th\/offer\/product_offer\/(\d{7,19})/i);
    if (m) return `https://shopee.co.th/product/0/${m[1]}`;
    if (raw && /^https?:\/\//i.test(raw)) return raw;
    if (extId && /^\d{7,19}$/.test(extId)) return `https://shopee.co.th/product/0/${extId}`;
    return raw || '';
  };

  const allWithLinks = [...state.products]
    .filter((p) => Boolean(p.affiliateUrl || p.externalProductId))
    .sort((a, b) => {
      // Priority 0: Already flagged expired (verify & clean up first!)
      const ea = a.linkStatus === 'expired' ? 0 : 1;
      const eb = b.linkStatus === 'expired' ? 0 : 1;
      if (ea !== eb) return ea - eb;
      // Priority 1: Fair round-robin by oldest linkUpdatedAt (so 100% of the library gets stock-checked, never starving later products!)
      const ta = a.linkUpdatedAt ? new Date(a.linkUpdatedAt).getTime() : 0;
      const tb = b.linkUpdatedAt ? new Date(b.linkUpdatedAt).getTime() : 0;
      if (Math.abs(ta - tb) > 5 * 60_000) return ta - tb;
      // Tie-breaker: Products referenced by queued posts or videos, then missing s.shopee.co.th short links
      const pa = priorityProductIds.has(a.id) ? 0 : 1;
      const pb = priorityProductIds.has(b.id) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      const needsShortA = a.sourcePlatform === 'shopee' && !/s\.shopee\.co\.th/i.test(a.affiliateUrl || '') ? 0 : 1;
      const needsShortB = b.sourcePlatform === 'shopee' && !/s\.shopee\.co\.th/i.test(b.affiliateUrl || '') ? 0 : 1;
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
    { ok: boolean; outOfStock: boolean; canonicalUrl: string; resolvedItemId: string; reason?: string }
  >();
  const toCheck = allWithLinks.slice(0, 25);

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

  // Step 2: Silent background Shopee Affiliate refresh + real stock check if Shopee account exists
  let loggedInShopee = false;
  let refreshedMap = new Map<
    string,
    { affiliateUrl?: string; price?: number; commissionRate?: number }
  >();
  let shopeeOutOfStockMap = new Map<string, string>();
  let stockCheckedIds = new Set<string>();
  let stockLiveIds = new Set<string>();

  const shopeeTargets = toCheck
    .filter((p) => p.sourcePlatform === 'shopee' && Boolean(p.affiliateUrl || p.externalProductId))
    .map((p) => {
      const probed = linkCheckResults.get(p.id);
      const canonicalUrl = normalizeShopeeUrl(
        probed?.canonicalUrl || p.affiliateUrl || '',
        p.externalProductId,
      );
      const itemId =
        probed?.resolvedItemId ||
        extractShopeeItemIdFromUrl(canonicalUrl, p.externalProductId) ||
        extractShopeeItemIdFromUrl(p.affiliateUrl || '', p.externalProductId);
      return {
        product: p,
        canonicalUrl,
        itemId,
      };
    })
    .filter((t) => Boolean(t.canonicalUrl));

  if (shopeeAcct && shopeeTargets.length > 0) {
    const shRes = await runSilentShopeeAffiliateRefresh(shopeeAcct.id, shopeeTargets);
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
      const oosReason = confirmedLive
        ? ''
        : shopeeOutOfStockMap.get(prod.id) ||
          (check?.outOfStock ? check.reason || 'สินค้าหมดสต็อก/ถูกลบ' : '') ||
          (prod.linkStatus === 'expired' ? 'สินค้าหมดสต็อก/ไม่รองรับบนแพลตฟอร์ม' : '');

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
      if (fresh?.price && fresh.price > 0 && fresh.price !== prod.price) {
        prod.price = fresh.price;
        changed = true;
      }
      if (fresh?.commissionRate && fresh.commissionRate > 0 && fresh.commissionRate !== prod.commissionRate) {
        prod.commissionRate = fresh.commissionRate;
        changed = true;
      }

      // Stamp linkUpdatedAt ONLY when actually stock-verified (for Shopee when logged in) or probed (for non-Shopee)
      // so unchecked Shopee items stay at the front of the round-robin queue for the next cycle!
      const verifiedThisCycle =
        prod.sourcePlatform === 'shopee' && loggedInShopee
          ? stockCheckedIds.has(prod.id) || Boolean(fresh?.affiliateUrl)
          : Boolean(check || fresh);

      if (verifiedThisCycle) {
        prod.linkUpdatedAt = now;
        prod.linkStatus = 'ok';
        prod.updatedAt = now;
        if (changed || fresh?.affiliateUrl) updatedProducts++;
      }
    }

    if (toRemoveIds.size > 0) {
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
