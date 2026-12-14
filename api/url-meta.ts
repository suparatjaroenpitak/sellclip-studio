import type { IncomingMessage, ServerResponse } from 'node:http';

function readJson(req: IncomingMessage & { body?: unknown }): Promise<{ url?: string }> {
  if (req.body && typeof req.body === 'object') {
    return Promise.resolve(req.body as { url?: string });
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    return Promise.resolve(JSON.parse(req.body) as { url?: string });
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}') as { url?: string });
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
    return;
  }

  try {
    const { url } = await readJson(req);
    if (!url || !/^https?:\/\//i.test(url)) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'Valid http/https URL required' }));
      return;
    }

    const r = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 SellClipStudio/1.0' },
      signal: AbortSignal.timeout(6500),
    });
    let title = '';
    let description = '';
    if (r.ok) {
      const html = await r.text();
      title = (
        html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
        html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ||
        ''
      ).trim();
      description = (
        html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
        ''
      ).trim();
    }
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, title, description }));
  } catch {
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, title: '', description: '' }));
  }
}
