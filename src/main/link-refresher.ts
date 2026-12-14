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
  loggedInShopee: boolean;
  message: string;
}

/**
 * Probes a short Affiliate URL (e.g. https://s.shopee.co.th/...) to verify reachability
 * and resolve its canonical Shopee product URL (useful for re-minting fresh short links).
 */
async function probeAffiliateLink(
  url: string,
  fetcher: typeof fetch,
): Promise<{ ok: boolean; canonicalUrl: string }> {
  const clean = url.trim();
  if (!clean || !/^https?:\/\//i.test(clean)) {
    return { ok: false, canonicalUrl: '' };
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
    const isGone =
      resp.status === 404 ||
      resp.status === 410 ||
      /\/404|not[_-]?found|deleted|error_page/i.test(finalUrl);
    return {
      ok: resp.status >= 200 && resp.status < 400 && !isGone,
      canonicalUrl: /^https?:\/\/[^/]*shopee\.co\.th/i.test(finalUrl) ? finalUrl.split('?')[0] : clean,
    };
  } catch {
    // Transient network timeout shouldn't falsely mark a working link expired
    return { ok: true, canonicalUrl: clean };
  }
}

/**
 * Uses the user's existing authenticated Shopee Affiliate session (persist:sellclip-acct-<id>)
 * inside a silent hidden background BrowserWindow (`show: false`) to:
 * 1. Refresh prices, commission rates, and offer links from affiliate.shopee.co.th/offer/product_offer
 * 2. Mint fresh https://s.shopee.co.th/... short Affiliate Offer Links via affiliate.shopee.co.th/offer/custom_link
 *    for active Shopee products (prioritizing queued posts & videos!).
 * Never bypasses login or CAPTCHA — stops cleanly if the user's session requires sign-in.
 */
async function runSilentShopeeAffiliateRefresh(
  accountId: string,
  targetProducts: Array<{ product: ProductItem; canonicalUrl: string }>,
): Promise<{
  loggedIn: boolean;
  refreshedByProductId: Map<
    string,
    { affiliateUrl?: string; price?: number; commissionRate?: number }
  >;
}> {
  const refreshedByProductId = new Map<
    string,
    { affiliateUrl?: string; price?: number; commissionRate?: number }
  >();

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
    if (win.isDestroyed()) return { loggedIn: false, refreshedByProductId };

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
      return { loggedIn: false, refreshedByProductId };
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
                window.__sellclipRefreshOffers[String(id)] = {
                  affiliateUrl: typeof link === 'string' && /^https?:\\/\\//i.test(link) ? link : undefined,
                  price: price || undefined,
                  commissionRate: comm || undefined,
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
        { affiliateUrl?: string; price?: number; commissionRate?: number }
      >;

      for (const t of targetProducts) {
        const hit = t.product.externalProductId ? harvested[t.product.externalProductId] : undefined;
        if (hit) {
          const prev = refreshedByProductId.get(t.product.id) || {};
          refreshedByProductId.set(t.product.id, {
            affiliateUrl: prev.affiliateUrl || hit.affiliateUrl,
            price: hit.price ?? prev.price,
            commissionRate: hit.commissionRate ?? prev.commissionRate,
          });
        }
      }
    }

    return { loggedIn: true, refreshedByProductId };
  } catch {
    return { loggedIn: false, refreshedByProductId };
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
      // Priority 0: Products referenced by queued posts or videos
      const pa = priorityProductIds.has(a.id) ? 0 : 1;
      const pb = priorityProductIds.has(b.id) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      // Priority 1: Shopee products still missing a real s.shopee.co.th short link (e.g. raw shopee.co.th/product/... or portal links)
      const needsShortA = a.sourcePlatform === 'shopee' && !/s\.shopee\.co\.th/i.test(a.affiliateUrl || '') ? 0 : 1;
      const needsShortB = b.sourcePlatform === 'shopee' && !/s\.shopee\.co\.th/i.test(b.affiliateUrl || '') ? 0 : 1;
      if (needsShortA !== needsShortB) return needsShortA - needsShortB;
      const ta = a.linkUpdatedAt ? new Date(a.linkUpdatedAt).getTime() : 0;
      const tb = b.linkUpdatedAt ? new Date(b.linkUpdatedAt).getTime() : 0;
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

  // Step 1: Health-check up to 25 product links in parallel chunks of 5 & collect canonical URLs
  let checkedLinks = 0;
  let expiredLinks = 0;
  const linkCheckResults = new Map<string, { ok: boolean; canonicalUrl: string }>();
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

  // Step 2: Silent background Shopee Affiliate refresh (Custom Link + Product Offer) if Shopee account exists
  let loggedInShopee = false;
  let refreshedMap = new Map<
    string,
    { affiliateUrl?: string; price?: number; commissionRate?: number }
  >();

  const shopeeTargets = toCheck
    .filter((p) => p.sourcePlatform === 'shopee' && Boolean(p.affiliateUrl || p.externalProductId))
    .map((p) => ({
      product: p,
      canonicalUrl: normalizeShopeeUrl(
        linkCheckResults.get(p.id)?.canonicalUrl || p.affiliateUrl || '',
        p.externalProductId,
      ),
    }))
    .filter((t) => Boolean(t.canonicalUrl));

  if (shopeeAcct && shopeeTargets.length > 0) {
    const shRes = await runSilentShopeeAffiliateRefresh(shopeeAcct.id, shopeeTargets);
    loggedInShopee = shRes.loggedIn;
    refreshedMap = shRes.refreshedByProductId;
  }

  // Step 3: Commit refreshed links, statuses, prices & sync ALL draft/scheduled/failed posts!
  let updatedProducts = 0;
  let syncedPosts = 0;

  store.update((d) => {
    for (const prod of d.products) {
      const check = linkCheckResults.get(prod.id);
      const fresh = refreshedMap.get(prod.id);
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

      if (check || fresh) {
        prod.linkUpdatedAt = now;
        prod.linkStatus = fresh?.affiliateUrl ? 'ok' : check?.ok === false ? 'expired' : 'ok';
        prod.updatedAt = now;
        if (changed || fresh?.affiliateUrl) updatedProducts++;
      }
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

  const timeLabel = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  const message =
    expiredLinks > 0
      ? `อัปเดตลิงก์ล่าสุด ${timeLabel} • ตรวจแล้ว ${checkedLinks} ลิงก์ (อัปเดต ${updatedProducts}, ซิงก์เข้าคิว ${syncedPosts}, พบหมดอายุ ${expiredLinks})`
      : `อัปเดตลิงก์ปักตะกร้าล่าสุด ${timeLabel} • ตรวจแล้ว ${checkedLinks} ลิงก์ปกติ${updatedProducts > 0 ? ` • รีเฟรชใหม่ ${updatedProducts} สินค้า` : ''}${syncedPosts > 0 ? ` • ซิงก์เข้าคิว ${syncedPosts} โพสต์` : ''}`;

  store.logHistory('system', 'Auto-refreshed Affiliate basket links', message, expiredLinks > 0 ? 'error' : 'ok');

  return {
    updatedProducts,
    syncedPosts,
    checkedLinks,
    expiredLinks,
    loggedInShopee,
    message,
  };
}
