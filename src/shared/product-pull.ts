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
  if (s.includes('shopee')) return 'shopee';
  if (s.includes('lazada')) return 'lazada';
  if (s.includes('facebook') || s.includes('fb.com') || s.includes('fb.me')) return 'facebook';
  return fallback;
}

export function extractExternalProductId(urlOrId: string): string {
  const trimmed = urlOrId.trim();
  if (/^\d{6,20}$/.test(trimmed)) return trimmed;
  const patterns = [
    /-i\.(\d+\.\d+)/,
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
  if (/เสื้อ|กางเกง|ชุด|รองเท้า|กระเป๋า|แฟชั่น|fashion|oversize/i.test(text)) {
    return 'แฟชั่นและเครื่องแต่งกาย';
  }
  if (/พัดลม|พาวเวอร์|แบต|สายชาร์จ|หูฟัง|โน้ตบุ๊ก|ไวไฟ|ไฟ|มือถือ|usb|led|gadget|wifi/i.test(text)) {
    return 'อุปกรณ์อิเล็กทรอนิกส์และไอที';
  }
  if (/ขนม|ช็อกโกแลต|กาแฟ|ชา|อาหาร|ครั้นช์|โกโก้|snack|food/i.test(text)) {
    return 'อาหารและเครื่องดื่ม';
  }
  if (/เก้าอี้|แคมป์|เต็นท์|ถุงมือ|เกษตร|ช่าง|tool|camp/i.test(text)) {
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

/**
 * Parses CSV, JSON, or multi-line URL/Product ID text exported from
 * TikTok Showcase, Shopee Affiliate, Lazada AdSense, Facebook, or SellClip Export.
 */
export function parseImportedCatalogText(
  rawText: string,
  defaultPlatform: ProductSourcePlatform = 'shopee',
): ParsedCatalogRow[] {
  const trimmed = rawText.trim();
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
          const url = String(r.affiliateUrl || r.productUrl || r.url || r.link || '');
          const name = String(r.name || r.title || r.product_name || `Product #${idx + 1}`).trim();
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
              r.externalProductId || r.productId || r.item_id || extractExternalProductId(url || String(idx + 1)),
            ),
            name,
            shortName: String(r.shortName || name.slice(0, 42)),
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

  // 2. CSV (header line with commas or tabs)
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length >= 2 && (lines[0].includes(',') || lines[0].includes('\t')) && !lines[0].startsWith('http')) {
    const sep = lines[0].includes('\t') ? '\t' : ',';
    const headers = lines[0].split(sep).map((h) => h.replace(/^"|"$/g, '').trim().toLowerCase());
    const idxName = headers.findIndex((h) => /name|title|สินค้า|product/.test(h));
    const idxId = headers.findIndex((h) => /id|sku|item/.test(h));
    const idxPrice = headers.findIndex((h) => /price|ราคา/.test(h));
    const idxCom = headers.findIndex((h) => /comm|คอม|%/.test(h));
    const idxUrl = headers.findIndex((h) => /url|link|ลิงก์/.test(h));
    const idxImg = headers.findIndex((h) => /img|image|photo|รูป/.test(h));
    const idxSold = headers.findIndex((h) => /sold|sales|ยอดขาย/.test(h));

    if (idxName >= 0 || idxUrl >= 0) {
      return lines.slice(1).map((line, i) => {
        const cols = line.split(sep).map((c) => c.replace(/^"|"$/g, '').trim());
        const url = idxUrl >= 0 ? cols[idxUrl] || '' : '';
        const name = (idxName >= 0 ? cols[idxName] : '') || `Product #${i + 1}`;
        const price = idxPrice >= 0 ? Number(cols[idxPrice]?.replace(/[^\d.]/g, '')) || 0 : 0;
        const com = idxCom >= 0 ? Number(cols[idxCom]?.replace(/[^\d.]/g, '')) || 8 : 8;
        const sold = idxSold >= 0 ? Number(cols[idxSold]?.replace(/[^\d]/g, '')) || 0 : 0;
        const img = idxImg >= 0 ? cols[idxImg] || '' : '';
        const platform = detectProductPlatform(url, defaultPlatform);
        return {
          externalProductId: (idxId >= 0 && cols[idxId]) || extractExternalProductId(url || String(i)),
          name,
          shortName: name.slice(0, 42),
          category: inferThaiCategory(name),
          price,
          commissionRate: com,
          monthlySales: sold,
          soldLabel: formatSoldLabel(sold),
          affiliateUrl: url,
          sourcePlatform: platform,
          description: `นำเข้าจาก CSV (${platform.toUpperCase()})`,
          images: img && /^https?:\/\//i.test(img) ? [img] : [],
          sellingPoints: [`นำเข้าจากไฟล์คลัง ${platform.toUpperCase()}`],
        };
      });
    }
  }

  // 3. Plain list of URLs or Product IDs (one per line)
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
    const name = lines.find(l => l.length > 8 && !/^฿|^THB|^\d+%/.test(l)) || lines[0];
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
