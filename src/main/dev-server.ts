import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { StudioStore } from './store';
import { createElectronSessionLauncher } from './sessions';
import { StudioRpcRouter } from './rpc-router';

const PORT = Number(process.env.SELLCLIP_BRIDGE_PORT || 47820);
const store = new StudioStore();
const sessions = createElectronSessionLauncher();
const router = new StudioRpcRouter(store, sessions, {});

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
};

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  if (url.pathname === '/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === '/media' && req.method === 'GET') {
    const raw = url.searchParams.get('path') || '';
    if (!raw) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const resolved = path.resolve(raw);
    const root = path.resolve(store.dataDir);
    const isWin = process.platform === 'win32';
    const rel = path.relative(isWin ? root.toLowerCase() : root, isWin ? resolved.toLowerCase() : resolved);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(resolved)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const stat = fs.statSync(resolved);
    const ext = path.extname(resolved).toLowerCase();
    const contentType = MIME[ext] || 'application/octet-stream';
    const range = req.headers.range;

    if (range) {
      const m = /bytes=(\d+)-(\d*)/.exec(range);
      const start = m ? Number(m[1]) : 0;
      const end = m && m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start >= stat.size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        res.end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': contentType,
      });
      fs.createReadStream(resolved, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
    });
    fs.createReadStream(resolved).pipe(res);
    return;
  }

  if (url.pathname === '/rpc' && req.method === 'POST') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as {
        method: string;
        params?: unknown;
      };
      const result = await router.dispatch(body.method, body.params);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, result }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

void router.init().then(() => {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`[SellClip Dev Bridge] Ready on http://127.0.0.1:${PORT}`);
  });
});
