import type { IncomingMessage, ServerResponse } from 'node:http';

interface PullRequestBody {
  platform?: 'tiktok' | 'shopee' | 'lazada' | 'facebook' | 'manual';
  urls?: string[];
  rawText?: string;
}

interface PulledProductCandidate {
  externalProductId: string;
  name: string;
  shortName: string;
  category: string;
  price: number;
  commissionRate: number;
  monthlySales: number;
  soldLabel: string;
  affiliateUrl: string;
  sourcePlatform: 'tiktok' | 'shopee' | 'lazada' | 'facebook' | 'manual';
  description: string;
  images: string[];
  sellingPoints: string[];
}

function readJson(req: IncomingMessage & { body?: unknown }): Promise<PullRequestBody> {
  if (req.body && typeof req.body === 'object') {
    return Promise.resolve(req.body as PullRequestBody);
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    return Promise.resolve(JSON.parse(req.body) as PullRequestBody);
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}') as PullRequestBody);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function detectPlatform(url: string, fallback: PulledProductCandidate['sourcePlatform']): PulledProductCandidate['sourcePlatform'] {
  const lower = url.toLowerCase();
  if (lower.includes('tiktok')) return 'tiktok';
  if (lower.includes('shopee')) return 'shopee';
  if (lower.includes('lazada')) return 'lazada';
  if (lower.includes('facebook') || lower.includes('fb.com') || lower.includes('fb.me')) return 'facebook';
  return fallback;
}

function extractProductId(url: string): string {
  const patterns = [
    /-i\.(\d+\.\d+)/,
    /\/product\/(\d+)/,
    /\/item\/(\d+)/,
    /i(\d{7,18})/,
    /(\d{8,19})/,
  ];
  for (const re of patterns) {
    const m = url.match(re);
    if (m?.[1]) return m[1];
  }
  return String(Date.now()).slice(-10);
}

function guessCategory(text: string): string {
  if (/กันแดด|เซรั่ม|ครีม|ลิป|ผิว|แชมพู|น้ำยาซักผ้า|บิวตี้|makeup|serum/i.test(text)) return 'ความงามและของใช้ส่วนตัว';
  if (/เสื้อ|กางเกง|ชุด|รองเท้า|กระเป๋า|แฟชั่น|dress|shirt/i.test(text)) return 'แฟชั่นและเครื่องแต่งกาย';
  if (/พัดลม|พาวเวอร์|แบต|สายชาร์จ|หูฟัง|โน๊ตบุ๊ค|โน้ตบุ๊ก|ไวไฟ|pocket|wifi|led|usb|gadget/i.test(text)) return 'อุปกรณ์อิเล็กทรอนิกส์และไอที';
  if (/ขนม|ช็อกโกแลต|กาแฟ|ชา|อาหาร|ครั้นช์|snack|food/i.test(text)) return 'อาหารและเครื่องดื่ม';
  if (/เก้าอี้|แคมป์|เต็นท์|ถุงมือ|เกษตร|ช่าง|tool|camp/i.test(text)) return 'เครื่องมือและกิจกรรมกลางแจ้ง';
  return 'อุปกรณ์เครื่องใช้ภายในบ้าน';
}

function fallbackImageForCategory(category: string): string {
  switch (category) {
    case 'ความงามและของใช้ส่วนตัว':
      return 'https://images.unsplash.com/photo-1620916566398-39f1143ab7be?auto=format&fit=crop&w=600&q=80';
    case 'แฟชั่นและเครื่องแต่งกาย':
      return 'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?auto=format&fit=crop&w=600&q=80';
    case 'อุปกรณ์อิเล็กทรอนิกส์และไอที':
      return 'https://images.unsplash.com/photo-1585771724684-38269d6639fd?auto=format&fit=crop&w=600&q=80';
    case 'อาหารและเครื่องดื่ม':
      return 'https://images.unsplash.com/photo-1511381939415-e44015466834?auto=format&fit=crop&w=600&q=80';
    case 'เครื่องมือและกิจกรรมกลางแจ้ง':
      return 'https://images.unsplash.com/photo-1416879595882-3373a0480b5b?auto=format&fit=crop&w=600&q=80';
    default:
      return 'https://images.unsplash.com/photo-1578749556568-bc2c40e68b61?auto=format&fit=crop&w=600&q=80';
  }
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

async function fetchSingleUrl(
  rawUrl: string,
  fallbackPlatform: PulledProductCandidate['sourcePlatform'],
): Promise<PulledProductCandidate> {
  const url = rawUrl.trim();
  const sourcePlatform = detectPlatform(url, fallbackPlatform);
  const externalProductId = extractProductId(url);

  let title = '';
  let description = '';
  let image = '';
  let price = 0;

  if (/^https?:\/\//i.test(url)) {
    try {
      const resp = await fetch(url, {
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
          'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
        },
        signal: AbortSignal.timeout(7000),
      });
      if (resp.ok) {
        const html = await resp.text();
        const ogTitle = html.match(/<meta[^>]+(?:property|name)=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1];
        const htmlTitle = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1];
        const ogDesc = html.match(/<meta[^>]+(?:property|name)=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1];
        const ogImage = html.match(/<meta[^>]+(?:property|name)=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1];
        const priceMeta =
          html.match(/<meta[^>]+property=["']product:price:amount["'][^>]+content=["']([\d.,]+)["']/i)?.[1] ||
          html.match(/"price"\s*:\s*"?([\d.,]+)"?/i)?.[1];

        title = decodeEntities(ogTitle || htmlTitle || '');
        description = decodeEntities(ogDesc || '');
        if (ogImage && /^https?:\/\//i.test(ogImage)) image = decodeEntities(ogImage);
        if (priceMeta) {
          const parsed = Number(priceMeta.replace(/,/g, ''));
          if (Number.isFinite(parsed) && parsed > 0 && parsed < 500000) price = parsed;
        }
      }
    } catch {
      // Fallback gracefully when platform blocks headless HTTP requests
    }
  }

  if (!title) {
    title = `สินค้าจาก ${sourcePlatform.toUpperCase()} #${externalProductId}`;
  }

  const category = guessCategory(`${title} ${description}`);
  return {
    externalProductId,
    name: title,
    shortName: title.slice(0, 42),
    category,
    price: price || 199,
    commissionRate: sourcePlatform === 'tiktok' ? 10 : sourcePlatform === 'shopee' ? 8 : 9,
    monthlySales: 0,
    soldLabel: 'เพิ่งดึงใหม่',
    affiliateUrl: url,
    sourcePlatform,
    description: description || `ดึงข้อมูลจาก ${sourcePlatform.toUpperCase()} ID ${externalProductId}`,
    images: [image || fallbackImageForCategory(category)],
    sellingPoints: [
      'สินค้าเชื่อมต่อลิงก์ Affiliate พร้อมทำคลิปป้ายยา',
      `หมวดหมู่: ${category}`,
    ],
  };
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
    return;
  }

  try {
    const body = await readJson(req);
    const fallbackPlatform = body.platform || 'shopee';
    const urlSet = new Set<string>();

    for (const u of body.urls || []) {
      if (typeof u === 'string' && u.trim()) urlSet.add(u.trim());
    }
    if (body.rawText) {
      const urlMatches = body.rawText.match(/https?:\/\/[^\s"'<>]+/gi) || [];
      for (const rawUrl of urlMatches) {
        const cleaned = rawUrl.replace(/[),.;]+$/, '').trim();
        if (cleaned) urlSet.add(cleaned);
      }
      const nonUrlLines = body.rawText
        .split(/[\r\n]+/)
        .map((s) => s.trim())
        .filter((s) => s && !/https?:\/\//i.test(s));
      for (const line of nonUrlLines) {
        for (const tok of line
          .split(/[,;\s]+/)
          .map((s) => s.trim())
          .filter(Boolean)) {
          urlSet.add(tok);
        }
      }
    }

    const list = Array.from(urlSet).slice(0, 30);
    if (!list.length) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'No URLs or Product IDs supplied' }));
      return;
    }

    const items = await Promise.all(list.map((u) => fetchSingleUrl(u, fallbackPlatform)));
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, count: items.length, items }));
  } catch (err) {
    res.statusCode = 500;
    res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
  }
}
