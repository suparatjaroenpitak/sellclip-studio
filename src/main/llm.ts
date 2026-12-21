import type {
  LlmConfig,
  LlmProviderId,
  PostPlatform,
  PresenterProfile,
  ProductItem,
  StylePreset,
} from '@shared/types';
import { inferThaiCategory } from '@shared/product-pull';
import {
  classifyProductDomain,
  cleanDisplayTextForVideo,
  extractCleanSellingPoint,
  resolveStylePrompts,
  sanitizeForAiMediaPrompt,
  trimAtWordBoundary,
} from '@shared/prompt-templates';

export { sanitizeForAiMediaPrompt };

export interface LlmTestResult {
  ok: boolean;
  provider: LlmProviderId;
  model: string;
  latencyMs: number;
  message: string;
}

const DEFAULT_MODELS: Record<LlmProviderId, string[]> = {
  openai: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
  anthropic: ['claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest', 'claude-sonnet-4-0'],
  openrouter: [
    'google/gemini-2.5-flash',
    'openai/gpt-4o-mini',
    'anthropic/claude-3.5-haiku',
    'meta-llama/llama-3.3-70b-instruct',
  ],
  custom: ['llama3.2', 'qwen2.5', 'gemma3'],
};

export function getSuggestedModels(provider: LlmProviderId): string[] {
  return DEFAULT_MODELS[provider] ?? [];
}

export async function callLlmText(
  config: LlmConfig,
  systemPrompt: string,
  userPrompt: string,
): Promise<string | null> {
  const provider = config.activeProvider;
  const entry = config.providers[provider];
  if (!entry) return null;
  if (provider !== 'custom' && !entry.apiKey.trim()) {
    return null;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);

  try {
    if (provider === 'gemini') {
      const base = (entry.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
      const url = `${base}/models/${encodeURIComponent(entry.model)}:generateContent?key=${encodeURIComponent(entry.apiKey.trim())}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.7 },
        }),
      });
      if (!res.ok) {
        throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    if (provider === 'anthropic') {
      const base = (entry.baseUrl || 'https://api.anthropic.com').replace(/\/$/, '');
      const url = base.endsWith('/v1/messages') ? base : `${base}/v1/messages`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': entry.apiKey.trim(),
          'anthropic-version': '2023-06-01',
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: entry.model,
          max_tokens: 900,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        }),
      });
      if (!res.ok) {
        throw new Error(`Anthropic HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      }
      const data = (await res.json()) as {
        content?: Array<{ type: string; text?: string }>;
      };
      return data.content?.find((c) => c.type === 'text')?.text?.trim() || null;
    }

    // OpenAI / OpenRouter / Custom OpenAI-compatible
    const base = (entry.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
    const url = `${base}/chat/completions`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (entry.apiKey.trim()) {
      headers.Authorization = `Bearer ${entry.apiKey.trim()}`;
    }
    if (provider === 'openrouter') {
      headers['HTTP-Referer'] = 'https://sellclip.local';
      headers['X-Title'] = 'SellClip Studio';
    }
    const res = await fetch(url, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: entry.model,
        temperature: 0.7,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function testLlmConnection(config: LlmConfig): Promise<LlmTestResult> {
  const provider = config.activeProvider;
  const entry = config.providers?.[provider];
  const start = Date.now();
  if (!entry) {
    return {
      ok: false,
      provider,
      model: '',
      latencyMs: 0,
      message: `Provider "${provider}" is not configured in LLM settings.`,
    };
  }
  if (provider !== 'custom' && !(entry.apiKey || '').trim()) {
    return {
      ok: false,
      provider,
      model: entry.model,
      latencyMs: 0,
      message: 'API key is empty. Add your key or use Custom/Ollama local endpoint.',
    };
  }
  try {
    const reply = await callLlmText(
      config,
      'Reply briefly with "OK".',
      'Connection check from SellClip Studio.',
    );
    return {
      ok: Boolean(reply),
      provider,
      model: entry.model,
      latencyMs: Date.now() - start,
      message: reply ? `Connected: "${reply.slice(0, 60)}"` : 'Empty response received',
    };
  } catch (err) {
    return {
      ok: false,
      provider,
      model: entry.model,
      latencyMs: Date.now() - start,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function generateCreativePromptAndScript(
  config: LlmConfig,
  product: ProductItem | null,
  presenter: PresenterProfile | null,
  style: StylePreset | null,
  language: 'th' | 'en',
  customDisplayText?: string,
): Promise<{
  prompt: string;
  imagePrompt: string;
  displayText: string;
  script: string;
  hookText: string;
  usedLlm: boolean;
}> {
  const resolved = resolveStylePrompts({
    style,
    product,
    presenter,
    customDisplayText,
    language,
  });
  const productName = resolved.productName;
  const points = resolved.sellingPoint;
  const styleDesc = style ? `${style.name} (${style.audioMode})` : 'Authentic Lifestyle Review';
  const presenterDesc = presenter?.promptDescriptor || 'Friendly Thai content creator';

  const fallbackHook = resolved.displayText || (
    language === 'th'
      ? `รีวิวของจริง • ${trimAtWordBoundary(productName, 24)}`
      : `Real Look • ${trimAtWordBoundary(productName, 24)}`
  );

  const isSilent = style?.audioMode === 'silent';
  const fallbackScript =
    language === 'th'
      ? isSilent
        ? `[เสียง] ใช้เสียงบรรยากาศและเสียงสัมผัสจริง (ASMR) ไม่มีเสียงพูด\n[ข้อความหัวข้อ] ${fallbackHook}`
        : `[บทพูด] ให้ Meta.ai คิดคำพูดของตัวละคร/เสียงพากย์ภาษาไทยให้เข้ากับสินค้าและฉากโดยอัตโนมัติ\n[ข้อความหัวข้อ] ${fallbackHook}`
      : isSilent
        ? `[Audio] Ambient natural sound & tactile foley only (no voiceover)\n[Headline] ${fallbackHook}`
        : `[Dialogue] Auto-improvised by Meta.ai to match the product and scene atmosphere\n[Headline] ${fallbackHook}`;

  if (config.enabledForCreate === false) {
    return {
      prompt: resolved.videoPrompt,
      imagePrompt: resolved.imagePrompt,
      displayText: resolved.displayText,
      script: fallbackScript,
      hookText: fallbackHook,
      usedLlm: false,
    };
  }

  try {
    const raw = await callLlmText(
      config,
      'You are an expert 2026 short-form vertical lifestyle video director. Return strictly valid JSON with keys: "hookText" (short natural word-safe display headline <= 30 chars, NO marketplace/warehouse/commission/affiliate words), "imagePrompt" (hyper-realistic 9:16 photo prompt keeping true physical scale of the product and rendering clean modern Thai headline text and sleek rounded pill feature badges directly inside the frame, NO watermarks or store logos), "prompt" (realistic cinematic English video prompt for Meta.ai / Veo with authentic natural motion and true product scale, rendering clean bold Thai headline text and matching rounded pill callout badges directly inside the video, explicitly instructing the video AI to spontaneously improvise its own natural Thai dialogue matching the product and scene atmosphere — or ambient foley only if silent style — with NO watermarks and NO marketplace/warehouse/affiliate phrasing), and "script" (short note summarizing the scene and mood).',
      `Product: ${productName}\nHighlights: ${points}\nStyle: ${styleDesc}\nDisplay Text Suggestion: ${fallbackHook}\nPresenter: ${presenterDesc}\nOutput language for hookText & script: ${language === 'th' ? 'Thai' : 'English'}.`,
    );
    if (raw) {
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as {
          hookText?: string;
          imagePrompt?: string;
          prompt?: string;
          script?: string;
        };
        if (parsed.prompt && parsed.script) {
          const cleanHook = cleanDisplayTextForVideo(parsed.hookText || fallbackHook, fallbackHook);
          return {
            hookText: cleanHook,
            displayText: cleanHook,
            imagePrompt: parsed.imagePrompt
              ? sanitizeForAiMediaPrompt(parsed.imagePrompt)
              : resolved.imagePrompt,
            prompt: sanitizeForAiMediaPrompt(parsed.prompt),
            script: parsed.script,
            usedLlm: true,
          };
        }
      }
    }
  } catch {
    // Graceful fallback to modern template resolver
  }

  return {
    prompt: resolved.videoPrompt,
    imagePrompt: resolved.imagePrompt,
    displayText: resolved.displayText,
    script: fallbackScript,
    hookText: fallbackHook,
    usedLlm: false,
  };
}

export function normalizeHashtags(raw: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const cleaned = item.trim().replace(/^#+/, '').replace(/\s+/g, '');
    if (!cleaned) continue;
    const tag = `#${cleaned}`;
    const key = tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(tag);
    }
  }
  return out;
}

export function formatShopeeCaptionWithHashtags(
  caption: string,
  hashtags: string[],
  maxLen = 150,
): string {
  const cleanCaption = caption.replace(/\s+/g, ' ').trim();
  const normalizedTags = normalizeHashtags(hashtags);

  // Also avoid duplicating hashtags that are already inside caption
  const captionLower = cleanCaption.toLowerCase();
  const extraTags = normalizedTags.filter((t) => !captionLower.includes(t.toLowerCase()));

  if (!extraTags.length) {
    return cleanCaption.slice(0, maxLen).trim();
  }

  // Reserve room for hashtags FIRST so hashtags are NEVER chopped off!
  const keptTags: string[] = [];
  let tagLen = 0;
  const maxTagBudget = Math.min(72, Math.floor(maxLen * 0.52));
  for (const tag of extraTags) {
    const added = (keptTags.length ? 1 : 0) + tag.length;
    if (tagLen + added <= maxTagBudget || keptTags.length < 2) {
      keptTags.push(tag);
      tagLen += added;
    }
  }
  const tagLine = keptTags.join(' ');
  const captionBudget = Math.max(20, maxLen - tagLine.length - 1);

  if (!cleanCaption) return tagLine.slice(0, maxLen);

  let fittedCaption = cleanCaption;
  if (fittedCaption.length > captionBudget) {
    const sliced = fittedCaption.slice(0, Math.max(10, captionBudget - 1)).trim();
    const lastSpace = sliced.lastIndexOf(' ');
    fittedCaption = (lastSpace > captionBudget * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim();
  }
  return `${fittedCaption} ${tagLine}`.trim().slice(0, maxLen);
}

function inferCategoryHashtag(product: ProductItem | null, title: string): string {
  const hay = `${product?.category || ''} ${product?.name || ''} ${title}`.toLowerCase();
  if (/ความงาม|บิวตี้|beauty|สเปรย์|เมคอัพ|เซรั่ม|ครีม|ลิป|กันแดด|เครื่องสำอาง/.test(hay)) return '#ป้ายยาบิวตี้';
  if (/อุปกรณ์รถไฟฟ้า|wall\s*charger|สายชาร์จรถไฟฟ้า/.test(hay)) return '#อุปกรณ์รถไฟฟ้า';
  if (/รถไฟฟ้า|มอเตอร์ไซค์ไฟฟ้า|yadea/.test(hay)) return '#รถไฟฟ้า';
  if (/^รถ$|มอเตอร์ไซค์|honda|yamaha|ryuka/.test(hay)) return '#รีวิวรถ';
  if (/อุปกรณ์รถ|น้ำมันเครื่อง|ยาง|หมวกกันน็อค|สายพ่วงแบต/.test(hay)) return '#ของแต่งรถ';
  if (/จักรยาน|e-?bike|เสือภูเขา|เสือหมอบ/.test(hay)) return '#สายปั่น';
  if (/แฟชั่น|เสื้อ|กางเกง|รองเท้า|กระเป๋า|fashion/.test(hay)) return '#แฟชั่นบอกต่อ';
  if (/อาหาร|ขนม|เครื่องดื่ม|กาแฟ|food/.test(hay)) return '#อร่อยบอกต่อ';
  if (/แกดเจ็ต|gadget|ไอที|มือถือ|พาวเวอร์|ไวไฟ|หูฟัง|โน๊ตบุ๊ค|แบต|โซลาร์/.test(hay)) return '#แกดเจ็ตน่าใช้';
  if (/แคมป์|เก้าอี้|บ้าน|ครัว|เครื่องใช้|home|living/.test(hay)) return '#ของใช้ในบ้าน';
  return '#ของมันต้องมี';
}

export async function generatePlatformCaption(
  config: LlmConfig,
  platform: PostPlatform,
  product: ProductItem | null,
  videoTitle: string,
): Promise<{ caption: string; hashtags: string[]; firstComment: string; usedLlm: boolean }> {
  const rawName = (product?.shortName || product?.name || videoTitle).replace(/\s+/g, ' ').trim();
  const shortShopeeName = trimAtWordBoundary(sanitizeForAiMediaPrompt(rawName) || rawName, 34);
  const priceText = product?.price ? `${product.price.toLocaleString('th-TH')}฿` : 'ราคาคุ้มมาก';
  const point1 = extractCleanSellingPoint(product, 0);
  const point2 = extractCleanSellingPoint(product, 1);
  const catTag = inferCategoryHashtag(product, videoTitle);

  const platformTagMap: Record<PostPlatform, string[]> = {
    tiktok: ['#ป้ายยาTikTok', catTag, '#รีวิวของดี', '#ปักตะกร้า', '#TikTokShopTH'],
    facebook: ['#รีวิวใช้จริง', catTag, '#ป้ายยาของดี', '#ReelsTH', '#ช้อปคุ้ม'],
    shopee: ['#ShopeeVideo', '#ป้ายยาShopee', catTag, '#ของดีบอกต่อ'],
  };

  const shopeeHooks = [
    `ลองใช้จริงแล้วชอบมาก! ${shortShopeeName} ราคา ${priceText} ✨ ดูพิกัดตะกร้าส้มด้านล่างได้เลย`,
    `ป้ายยาไอเทมน่าใช้ ${shortShopeeName} (${priceText}) 🔥 กดตะกร้าส้มเช็กโปรล่าสุดได้เลย`,
    `ใครกำลังหา ${shortShopeeName} อยู่ แนะนำตัวนี้เลย ${priceText} 💛 แปะตะกร้าส้มไว้ให้ด้านล่าง`,
    `รีวิวของจริง ${shortShopeeName} คุ้มเกินราคา ${priceText} 👍 กดดูรายละเอียดที่ตะกร้าส้มได้เลย`,
  ];
  const fallbackCaption =
    platform === 'tiktok'
      ? `ป้ายยาของจริง! ${shortShopeeName} ราคา ${priceText} ✨ ${point1} กดตะกร้าเหลืองซ้ายล่างได้เลย!`
      : platform === 'shopee'
        ? shopeeHooks[Math.floor(Math.random() * shopeeHooks.length)]
        : `รีวิวตรงไปตรงมา ${shortShopeeName} ราคา ${priceText} 💡 ${point1} ใครกำลังหาอยู่แปะพิกัดไว้ในคอมเมนต์แรกนะครับ`;

  const fallbackComment = product?.affiliateUrl
    ? `พิกัดสินค้าอยู่ตรงนี้ครับ 👉 ${product.affiliateUrl}`
    : `สนใจดูพิกัดและโปรล่าสุดได้ที่ลิงก์หน้าโปรไฟล์ครับ`;

  try {
    const shopeeRule =
      platform === 'shopee'
        ? ' CRITICAL for shopee: keep "caption" concise (<= 85 Thai characters) and "hashtags" to 4 tags so caption + hashtags ALWAYS fit inside Shopee Video 150-character limit without cutting off.'
        : '';
    const raw = await callLlmText(
      config,
      `You are a Thai affiliate copywriter for ${platform}. Return strictly JSON with keys: "caption" (punchy Thai caption specifically for this exact product), "hashtags" (array of 4-5 relevant Thai/English hashtags starting with #), "firstComment" (engaging pinned comment with CTA).${shopeeRule}`,
      `Platform: ${platform}\nProduct: ${rawName}\nCategory: ${product?.category || 'General'}\nPrice: ${priceText}\nPoints: ${point1}; ${point2}\nAffiliate URL: ${product?.affiliateUrl || 'N/A'}`,
    );
    if (raw) {
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as {
          caption?: string;
          hashtags?: string[];
          firstComment?: string;
        };
        if (parsed.caption) {
          const tags = normalizeHashtags(
            Array.isArray(parsed.hashtags) && parsed.hashtags.length
              ? parsed.hashtags
              : platformTagMap[platform],
          );
          return {
            caption: parsed.caption.trim(),
            hashtags: tags.length ? tags : platformTagMap[platform],
            firstComment: parsed.firstComment?.trim() || fallbackComment,
            usedLlm: true,
          };
        }
      }
    }
  } catch {
    // fallback
  }

  return {
    caption: fallbackCaption,
    hashtags: normalizeHashtags(platformTagMap[platform]),
    firstComment: fallbackComment,
    usedLlm: false,
  };
}

export async function suggestProductImprovements(
  config: LlmConfig,
  product: ProductItem,
): Promise<{ shortName: string; category: string; sellingPoints: string[]; usedLlm: boolean }> {
  const cleanShort = product.name.trim().slice(0, 38);
  const guessCategory = inferThaiCategory(product.name);

  const fallbackPoints = product.sellingPoints.length
    ? product.sellingPoints
    : [
        'ดีไซน์ใช้งานง่าย ตอบโจทย์ชีวิตประจำวัน',
        'วัสดุแข็งแรง คุ้มค่าเมื่อเทียบกับราคา',
        'เหมาะสำหรับรีวิวสั้น 8-15 วินาทีปิดการขายไว',
      ];

  try {
    const raw = await callLlmText(
      config,
      'Return strictly JSON: {"shortName": "concise Thai hook product name <= 32 chars", "category": "รถไฟฟ้า|อุปกรณ์รถไฟฟ้า|รถ|อุปกรณ์รถ|จักรยานและจักรยานไฟฟ้า|Game|Accessories|อุปกรณ์อิเล็กทรอนิกส์และไอที|ความงามและของใช้ส่วนตัว|แฟชั่นและเครื่องแต่งกาย|กีฬาและออกกำลังกาย|อาหารและเครื่องดื่ม|เครื่องมือและกิจกรรมกลางแจ้ง|เครื่องครัว|อุปกรณ์เครื่องใช้ภายในบ้าน|ทองคำและเครื่องประดับ|งานพิมพ์และหนังสือ", "sellingPoints": ["point 1", "point 2", "point 3"]}.',
      `Product Name: ${product.name}\nDescription: ${product.description}\nPrice: ${product.price} THB`,
    );
    if (raw) {
      const m = raw.match(/\{[\s\S]*\}/);
      if (m) {
        const parsed = JSON.parse(m[0]) as {
          shortName?: string;
          category?: string;
          sellingPoints?: string[];
        };
        return {
          shortName: parsed.shortName || cleanShort,
          category: parsed.category || guessCategory,
          sellingPoints:
            Array.isArray(parsed.sellingPoints) && parsed.sellingPoints.length
              ? parsed.sellingPoints
              : fallbackPoints,
          usedLlm: true,
        };
      }
    }
  } catch {
    // fallback
  }

  return {
    shortName: cleanShort,
    category: guessCategory,
    sellingPoints: fallbackPoints,
    usedLlm: false,
  };
}
