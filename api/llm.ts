import type { IncomingMessage, ServerResponse } from 'node:http';

interface LlmProxyBody {
  provider: 'openai' | 'gemini' | 'anthropic' | 'openrouter' | 'custom';
  apiKey?: string;
  baseUrl?: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
}

function readJsonBody(req: IncomingMessage & { body?: unknown }): Promise<LlmProxyBody> {
  if (req.body && typeof req.body === 'object') {
    return Promise.resolve(req.body as LlmProxyBody);
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    return Promise.resolve(JSON.parse(req.body) as LlmProxyBody);
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}') as LlmProxyBody);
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
    const body = await readJsonBody(req);
    const { provider, apiKey = '', baseUrl = '', model, systemPrompt, userPrompt } = body;

    if (!provider || !model || !userPrompt) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'Missing required LLM fields' }));
      return;
    }

    if (provider !== 'custom' && !apiKey.trim()) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'API key is required for this provider' }));
      return;
    }

    let text: string | null = null;

    if (provider === 'gemini') {
      const base = (baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
      const url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.7 },
        }),
      });
      if (!r.ok) throw new Error(`Gemini HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
      const data = (await r.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    } else if (provider === 'anthropic') {
      const base = (baseUrl || 'https://api.anthropic.com').replace(/\/$/, '');
      const url = base.endsWith('/v1/messages') ? base : `${base}/v1/messages`;
      const r = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey.trim(),
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 900,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        }),
      });
      if (!r.ok) throw new Error(`Anthropic HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
      const data = (await r.json()) as {
        content?: Array<{ type: string; text?: string }>;
      };
      text = data.content?.find((c) => c.type === 'text')?.text?.trim() || null;
    } else {
      const base = (baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
      if (provider === 'openrouter') {
        headers['HTTP-Referer'] = 'https://sellclip-studio.vercel.app';
        headers['X-Title'] = 'SellClip Studio';
      }
      const r = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          temperature: 0.7,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!r.ok) throw new Error(`LLM HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
      const data = (await r.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      text = data.choices?.[0]?.message?.content?.trim() || null;
    }

    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, text }));
  } catch (err) {
    res.statusCode = 500;
    res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
  }
}
