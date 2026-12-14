import type { ProductItem, ProductSourcePlatform } from './types';

export interface ParsedCatalogRow {
  externalProductId: string;
  name: string;
  shortName: string;
  category: string;
  price: number;
  commissionRate: number;
  monthlySales: number;
  soldLabel: string;
  affiliateUrl: string;
  sourcePlatform: ProductSourcePlatform;
  description: string;
  images: string[];
  sellingPoints: string[];
}

export function detectProductPlatform(
  urlOrText: string,
  fallback: ProductSourcePlatform = 'manual',
): ProductSourcePlatform {
  const s = urlOrText.toLowerCase();
  if (s.includes('tiktok')) return 'tiktok';
  if (s.includes('shopee') || s.includes('shope.ee')) return 'shopee';
  if (s.includes('lazada')) return 'lazada';
  if (s.includes('facebook') || s.includes('fb.com') || s.includes('fb.me')) return 'facebook';
  return fallback;
}

export function extractExternalProductId(urlOrId: string): string {
  const trimmed = urlOrId.trim();
  if (/^\d{6,20}$/.test(trimmed)) return trimmed;
  const patterns = [
    /-i\.(\d+\.\d+)/,
    /\/product\/\d+\/(\d+)/,
    /\/product\/(\d+)/,
    /\/item\/(\d+)/,
    /i(\d{7,18})/,
    /(\d{8,19})/,
  ];
  for (const re of patterns) {
    const m = trimmed.match(re);
    if (m?.[1]) return m[1];
  }
  return String(Date.now()).slice(-10);
}

export function inferThaiCategory(text: string): string {
  if (/กันแดด|เซรั่ม|ครีม|ลิป|ผิว|แชมพู|น้ำยาซักผ้า|บิวตี้|beauty|serum/i.test(text)) {
    return 'ความงามและของใช้ส่วนตัว';
  }
  if (/เสื้อ|กางเกง|ชุด|รองเท้า|กระเป๋า|แฟชั่น|fashion|oversize|hoodie|หน้ากาก/i.test(text)) {
    return 'แฟชั่นและเครื่องแต่งกาย';
  }
  if (/พัดลม|พาวเวอร์|แบต|สายชาร์จ|หูฟัง|โน้ตบุ๊ก|ไวไฟ|ไฟ|มือถือ|ซิม|เน็ต|usb|led|gadget|wifi/i.test(text)) {
    return 'อุปกรณ์อิเล็กทรอนิกส์และไอที';
  }
  if (/ขนม|ช็อกโกแลต|กาแฟ|ชา|อาหาร|ครั้นช์|โกโก้|โปรตีน|protein|snack|food/i.test(text)) {
    return 'อาหารและเครื่องดื่ม';
  }
  if (/เก้าอี้|แคมป์|เต็นท์|ถุงมือ|เกษตร|ช่าง|มอเตอร์ไซค์|tool|camp/i.test(text)) {
    return 'เครื่องมือและกิจกรรมกลางแจ้ง';
  }
  if (/เซรามิก|ถ้วย|จาน|แก้ว|หม้อ|กระทะ|ครัว|kitchen/i.test(text)) {
    return 'เครื่องครัว';
  }
  return 'อุปกรณ์เครื่องใช้ภายในบ้าน';
}

export function formatSoldLabel(count: number): string {
  if (!count || count <= 0) return 'สินค้าใหม่';
  if (count >= 10000) return `${Math.floor(count / 1000)}พัน+ sold`;
  if (count >= 1000) return `${(count / 1000).toFixed(1)}พัน sold`;
  return `${count} sold`;
}

export function parseSalesNumber(raw: string): number {
  const s = String(raw || '').trim().toLowerCase().replace(/,/g, '');
  if (!s) return 0;
  const numMatch = s.match(/([\d.]+)/);
  if (!numMatch) return 0;
  const n = Number(numMatch[1]) || 0;
  if (/พัน|k\b/.test(s)) return Math.round(n * 1000);
  if (/หมื่น/.test(s)) return Math.round(n * 10000);
  if (/แสน/.test(s)) return Math.round(n * 100000);
  if (/ล้าน|m\b/.test(s)) return Math.round(n * 1000000);
  return Math.round(n);
}

/**
 * RFC-4180 compliant CSV/TSV parser that preserves commas and newlines inside quoted fields
 * (e.g. Thai product titles containing commas or formatted prices like "1,299.00").
 */
export function parseDelimitedRows(text: string, sep: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

/**
 * Parses CSV, JSON, or multi-line URL/Product ID text exported from
 * TikTok Showcase, Shopee Affiliate (EN & TH BatchProductLinks CSV), Lazada AdSense, Facebook, or SellClip Export.
 */
export function parseImportedCatalogText(
  rawText: string,
  defaultPlatform: ProductSourcePlatform = 'shopee',
): ParsedCatalogRow[] {
  const trimmed = rawText.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return [];

  // 1. JSON array or object { products / items }
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const arr = Array.isArray(parsed)
        ? parsed
        : typeof parsed === 'object' && parsed !== null
          ? ((parsed as Record<string, unknown>).products ||
              (parsed as Record<string, unknown>).items ||
              (parsed as Record<string, unknown>).data ||
              [])
          : [];
      if (Array.isArray(arr) && arr.length > 0) {
        return arr.map((raw, idx) => {
          const r = (raw || {}) as Record<string, unknown>;
          const url = String(r.affiliateUrl || r.offerLink || r.productUrl || r.url || r.link || '');
          const name = String(r.name || r.title || r.productName || r.product_name || `Product #${idx + 1}`).trim();
          const platform =
            (r.sourcePlatform as ProductSourcePlatform) ||
            (r.platform as ProductSourcePlatform) ||
            detectProductPlatform(url, defaultPlatform);
          const monthlySales = Number(r.monthlySales || r.sales || r.sold || 0) || 0;
          const imgs: string[] = [];
          if (Array.isArray(r.images)) {
            imgs.push(...r.images.map(String).filter(Boolean));
          } else if (typeof r.image === 'string' && r.image) {
            imgs.push(r.image);
          } else if (typeof r.imageUrl === 'string' && r.imageUrl) {
            imgs.push(r.imageUrl);
          }
          return {
            externalProductId: String(
              r.externalProductId || r.productId || r.itemId || r.item_id || extractExternalProductId(url || String(idx + 1)),
            ),
            name,
            shortName: String(r.shortName || name.slice(0, 48)),
            category: String(r.category || inferThaiCategory(name)),
            price: Number(String(r.price || '0').replace(/[^\d.]/g, '')) || 0,
            commissionRate: Number(String(r.commissionRate || r.commission || '8').replace(/[^\d.]/g, '')) || 8,
            monthlySales,
            soldLabel: String(r.soldLabel || formatSoldLabel(monthlySales)),
            affiliateUrl: url,
            sourcePlatform: platform,
            description: String(r.description || ''),
            images: imgs,
            sellingPoints: Array.isArray(r.sellingPoints)
              ? r.sellingPoints.map(String).filter(Boolean)
              : [`ดึงจากคลัง ${platform.toUpperCase()}`],
          };
        });
      }
    } catch {
      // fall through to CSV / URL parser
    }
  }

  // 2. CSV / TSV (RFC-4180 parser handling quoted commas, BOM, Thai & English Shopee Affiliate headers)
  const firstLine = trimmed.split(/\r?\n/, 1)[0] || '';
  if ((firstLine.includes(',') || firstLine.includes('\t')) && !firstLine.trim().startsWith('http')) {
    const sep: ',' | '\t' = firstLine.includes('\t') ? '\t' : ',';
    const allRows = parseDelimitedRows(trimmed, sep);
    if (allRows.length >= 2) {
      const headers = allRows[0].map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());
      const idxId = headers.findIndex((h) =>
        /^(item\s*id|product\s*id|รหัสสินค้า|sku|id)$|item_id|product_id|รหัสสินค้า/.test(h),
      );
      const idxName = headers.findIndex(
        (h) =>
          !/รหัส|ลิงก์|link|url|shop|ร้านค้า/.test(h) &&
          /item\s*name|product\s*name|ชื่อสินค้า|^name$|^title$|ชื่อรายการ/.test(h),
      );
      const idxPrice = headers.findIndex((h) => /price|ราคา/.test(h));
      const idxComRate = headers.findIndex(
        (h) => /comm(ission)?\s*rate|อัตราค่าคอม|คอม.*%|commissionrate/.test(h),
      );
      const idxComFallback = headers.findIndex((h) => /comm|คอม|%/.test(h));
      const idxOfferUrl = headers.findIndex((h) =>
        /offer\s*link|affiliate|short\s*link|ลิงก์ข้อเสนอ|ลิงก์แนะนำ|ลิงก์แอฟ/.test(h),
      );
      const idxProductUrl = headers.findIndex((h) => /product\s*link|ลิงก์สินค้า|url|link|ลิงก์/.test(h));
      const idxImg = headers.findIndex((h) => /img|image|photo|cover|รูป/.test(h));
      const idxSold = headers.findIndex((h) => /sold|sales|ยอดขาย/.test(h));

      if (idxName >= 0 || idxOfferUrl >= 0 || idxProductUrl >= 0 || idxId >= 0) {
        return allRows.slice(1).map((cols, i) => {
          // Prefer official Affiliate short link (s.shopee / shope.ee / vt.tiktok / s.lazada) anywhere in row
          const shortAffiliateCol = cols.find((c) =>
            /^https?:\/\/(s\.shopee\.|shope\.ee\/|vt\.tiktok\.|vm\.tiktok\.|s\.lazada\.|c\.lazada\.)/i.test(c),
          );
          const offerUrl = idxOfferUrl >= 0 ? cols[idxOfferUrl] || '' : '';
          const productUrl = idxProductUrl >= 0 ? cols[idxProductUrl] || '' : '';
          const anyHttpCol = cols.find((c) => /^https?:\/\//i.test(c)) || '';
          const url = shortAffiliateCol || offerUrl || productUrl || anyHttpCol;

          const rawId = idxId >= 0 ? cols[idxId] || '' : '';
          const fallbackNameCol =
            cols.find(
              (c, ci) =>
                ci !== idxId &&
                c.length > 6 &&
                !/^https?:\/\//i.test(c) &&
                !/^[\d,.\s฿%]+$/.test(c),
            ) || `Product #${i + 1}`;
          const name = (idxName >= 0 && cols[idxName]) || fallbackNameCol;

          const priceRaw = idxPrice >= 0 ? cols[idxPrice] || '' : '';
          const price = Number(priceRaw.replace(/[^\d.]/g, '')) || 0;

          const comColIdx = idxComRate >= 0 ? idxComRate : idxComFallback;
          const comRaw = comColIdx >= 0 ? cols[comColIdx] || '' : '';
          let com = Number(comRaw.replace(/[^\d.]/g, '')) || 8;
          if (com > 0 && com < 1 && !comRaw.includes('%')) {
            com = Math.round(com * 1000) / 10;
          }

          const soldRaw = idxSold >= 0 ? cols[idxSold] || '' : '';
          const sold = parseSalesNumber(soldRaw);
          const img = idxImg >= 0 ? cols[idxImg] || '' : '';
          const platform = detectProductPlatform(url || productUrl, defaultPlatform);
          const externalProductId =
            (rawId && rawId.replace(/[^\dA-Za-z._-]/g, '')) ||
            extractExternalProductId(productUrl || url || String(i));

          return {
            externalProductId,
            name,
            shortName: name.slice(0, 48),
            category: inferThaiCategory(name),
            price,
            commissionRate: com,
            monthlySales: sold,
            soldLabel: soldRaw && /sold|พัน|k/i.test(soldRaw) ? soldRaw : formatSoldLabel(sold),
            affiliateUrl: url,
            sourcePlatform: platform,
            description:
              productUrl && productUrl !== url
                ? `นำเข้าอัตโนมัติจาก ${platform.toUpperCase()} (ID ${externalProductId})`
                : `นำเข้าอัตโนมัติจาก ${platform.toUpperCase()}`,
            images: img && /^https?:\/\//i.test(img) ? [img] : [],
            sellingPoints: [
              `ค่าคอม ${com}% • พร้อมลิงก์ Affiliate`,
              `ดึงตรงจากคลัง ${platform.toUpperCase()}`,
            ],
          };
        });
      }
    }
  }

  // 3. Plain list of URLs or Product IDs (one per line)
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.map((line) => {
    const platform = detectProductPlatform(line, defaultPlatform);
    const id = extractExternalProductId(line);
    const isUrl = /^https?:\/\//i.test(line);
    return {
      externalProductId: id,
      name: `สินค้า ${platform.toUpperCase()} #${id}`,
      shortName: `สินค้า ${platform.toUpperCase()} #${id}`,
      category: 'อุปกรณ์เครื่องใช้ภายในบ้าน',
      price: 199,
      commissionRate: platform === 'tiktok' ? 10 : platform === 'shopee' ? 8 : 9,
      monthlySales: 0,
      soldLabel: 'เพิ่งดึงใหม่',
      affiliateUrl: isUrl ? line : '',
      sourcePlatform: platform,
      description: `นำเข้าจาก ${platform.toUpperCase()} ID ${id}`,
      images: [],
      sellingPoints: ['พร้อมปรับชื่อและสรุปจุดขายด้วย AI'],
    };
  });
}

/**
 * Generates a portable CSV export string for the user's product catalog.
 */
export function exportProductsToCsv(products: ProductItem[]): string {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = ['productId', 'platform', 'name', 'category', 'price', 'commissionRate', 'monthlySales', 'affiliateUrl', 'imageUrl'];
  const rows = products.map((p) => [
    p.externalProductId || p.id,
    p.sourcePlatform,
    p.name,
    p.category,
    p.price,
    p.commissionRate,
    p.monthlySales || 0,
    p.affiliateUrl,
    p.images[p.mainImageIndex] || p.images[0] || '',
  ]);
  return [header.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
}

/**
 * Safe, read-only browser console snippet allowing users to extract visible
 * product cards from their own logged-in TikTok Showcase / Shopee Affiliate / Lazada tab
 * and paste the JSON straight into SellClip Studio (Web or Desktop).
 */
export const BROWSER_WAREHOUSE_EXTRACTOR_SNIPPET = `(() => {
  const host = location.hostname;
  const platform = host.includes('tiktok') ? 'tiktok' : host.includes('shopee') ? 'shopee' : host.includes('lazada') ? 'lazada' : host.includes('facebook') ? 'facebook' : 'manual';
  const cards = Array.from(document.querySelectorAll('a[href], [class*="product"], [class*="card"], [class*="item"], tr'));
  const seen = new Set();
  const items = [];
  for (const el of cards) {
    const img = el.querySelector('img')?.src || '';
    const text = (el.innerText || '').trim();
    if (!img || text.length < 8 || text.length > 500) continue;
    const href = el.href || el.querySelector('a[href]')?.href || location.href;
    const lines = text.split('\\n').map(s => s.trim()).filter(Boolean);
    const name = lines.find(l => l.length > 8 && !/^฿|^THB|^\\d+%/.test(l)) || lines[0];
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const priceMatch = text.match(/(?:฿|THB)\\s*([\\d,]+(?:\\.\\d+)?)/i);
    const comMatch = text.match(/(\\d+(?:\\.\\d+)?)\\s*%/);
    items.push({
      sourcePlatform: platform,
      name: name.slice(0, 120),
      price: priceMatch ? Number(priceMatch[1].replace(/,/g, '')) : 0,
      commissionRate: comMatch ? Number(comMatch[1]) : 8,
      affiliateUrl: href,
      image: img.startsWith('http') ? img : ''
    });
    if (items.length >= 40) break;
  }
  copy(JSON.stringify(items, null, 2));
  console.log('SellClip Studio: Copied ' + items.length + ' products from ' + platform + '! Paste into SellClip Import.');
})();`;
