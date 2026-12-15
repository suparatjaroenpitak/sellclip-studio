import type { PresenterProfile, ProductItem, StylePreset } from './types';

/**
 * Strips promotional/commission/affiliate spam keywords that trigger Meta.ai clickbait refusals
 * while preserving clean product names, visual details, and natural Thai/English display headlines.
 */
export function sanitizeForAiMediaPrompt(raw: string): string {
  return String(raw || '')
    .replace(/【[^】]*】/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/ค่าคอม\s*[\d.,]*%?/gi, ' ')
    .replace(/พร้อมลิงก์\s*affiliate/gi, ' ')
    .replace(/\baffiliate\b/gi, ' ')
    .replace(/ลิงก์สินค้า|ปักตะกร้า|ตะกร้าส้ม|กดตะกร้า|ชวนคลิก/gi, ' ')
    .replace(
      /จัดส่งภายในประเทศ|พร้อมส่ง|ส่งฟรี|ขายดีอันดับ\s*\d+|รับหน้าร้านเท่านั้น|โค้ดส่วนลด|โปรโมชั่น|ลดราคา/gi,
      ' ',
    )
    .replace(/energetic\s+short-form\s+commercial/gi, 'authentic modern short-form lifestyle video')
    .replace(/high-contrast\s+retail\s+energy/gi, 'crisp editorial studio lighting')
    .replace(/commercial\s+product\s+film/gi, 'cinematic minimalist product film')
    .replace(/\bcommercial\b/gi, 'editorial lifestyle showcase')
    .replace(/[🔥🚚👉⚡✨💥🛒•]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanDisplayTextForVideo(raw: string, fallback = 'ของดีใช้จริง บอกต่อ'): string {
  const cleaned = String(raw || '')
    .replace(/ค่าคอม\s*[\d.,]*%?/gi, ' ')
    .replace(/พร้อมลิงก์\s*affiliate/gi, ' ')
    .replace(/\baffiliate\b/gi, ' ')
    .replace(/ลิงก์สินค้า|ปักตะกร้า|ตะกร้าส้ม|กดตะกร้า|ชวนคลิก/gi, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/【[^】]*】/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || fallback).slice(0, 48);
}

export function extractCleanProductName(product: ProductItem | null): string {
  const raw = product?.shortName || product?.name || 'Everyday Essential';
  return sanitizeForAiMediaPrompt(raw).slice(0, 64) || 'Everyday Essential';
}

export function extractCleanSellingPoint(product: ProductItem | null): string {
  const points = (product?.sellingPoints || [])
    .map((sp) => sanitizeForAiMediaPrompt(sp))
    .filter((sp) => sp.length >= 4 && !/^(ค่าคอม|affiliate|พร้อมลิงก์)/i.test(sp));
  if (points.length > 0) return points[0].slice(0, 64);
  const desc = sanitizeForAiMediaPrompt(product?.description || '');
  if (desc.length >= 6) return desc.slice(0, 64);
  return 'practical everyday design and clean craftsmanship';
}

export function resolveDisplayText(
  style: StylePreset | null,
  product: ProductItem | null,
  customDisplayText?: string,
  language: 'th' | 'en' = 'th',
): string {
  const productShort = extractCleanProductName(product).slice(0, 28);
  if (customDisplayText && customDisplayText.trim()) {
    return cleanDisplayTextForVideo(
      customDisplayText.replaceAll('{{product}}', productShort),
      language === 'th' ? `รีวิวใช้จริง ${productShort}` : `Real Review: ${productShort}`,
    );
  }
  if (style?.displayTextTemplate?.trim()) {
    return cleanDisplayTextForVideo(
      style.displayTextTemplate
        .replaceAll('{{product}}', productShort)
        .replaceAll('{{selling_point}}', extractCleanSellingPoint(product).slice(0, 26)),
    );
  }
  return language === 'th' ? `รีวิวใช้จริง • ${productShort}` : `Real Review • ${productShort}`;
}

export interface ResolvedPromptBundle {
  productName: string;
  sellingPoint: string;
  displayText: string;
  imagePrompt: string;
  videoPrompt: string;
  hasDisplayText: boolean;
}

/**
 * Resolves modern 2026 image + video + on-screen display text prompts from any StylePreset
 * with full placeholder interpolation: {{product}}, {{selling_point}}, {{display_text}},
 * {{presenter}}, {{aspect_ratio}}, and {{duration}}.
 */
export function resolveStylePrompts(opts: {
  style: StylePreset | null;
  product: ProductItem | null;
  presenter: PresenterProfile | null;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  durationSec?: number;
  customDisplayText?: string;
  includeDisplayText?: boolean;
  language?: 'th' | 'en';
}): ResolvedPromptBundle {
  const aspectRatio = opts.aspectRatio || opts.style?.aspectRatio || '9:16';
  const durationSec = opts.durationSec || opts.style?.durationSec || 8;
  const language = opts.language || 'th';
  const productName = extractCleanProductName(opts.product);
  const sellingPoint = extractCleanSellingPoint(opts.product);
  const presenterDesc = opts.presenter
    ? `${opts.presenter.name} (${opts.presenter.promptDescriptor})`
    : 'clean hands-only or tabletop product hero composition';

  const wantDisplayText =
    opts.includeDisplayText !== undefined
      ? opts.includeDisplayText
      : opts.style?.showDisplayText !== false || Boolean(opts.customDisplayText?.trim());
  const displayText = wantDisplayText
    ? resolveDisplayText(opts.style, opts.product, opts.customDisplayText, language)
    : '';

  const fillVars = (tpl: string): string =>
    tpl
      .replaceAll('{{product}}', productName)
      .replaceAll('{{selling_point}}', sellingPoint)
      .replaceAll('{{display_text}}', displayText || productName.slice(0, 28))
      .replaceAll('{{presenter}}', presenterDesc)
      .replaceAll('{{aspect_ratio}}', aspectRatio)
      .replaceAll('{{duration}}', String(durationSec));

  const rawImgTpl =
    opts.style?.imagePromptTemplate ||
    'Photorealistic vertical {{aspect_ratio}} lifestyle frame shot on 35mm lens featuring {{product}} with exact original shape, label and colors, {{presenter}}, soft natural daylight, crisp depth of field, clean upper safe zone for minimal editorial typography "{{display_text}}", no watermark.';

  const rawVidTpl =
    opts.style?.promptTemplate ||
    'Vertical {{aspect_ratio}} modern authentic lifestyle showcase of {{product}} highlighting {{selling_point}}. {{presenter}}, smooth handheld camera motion, natural daylight, crisp focus, clean minimal floating title overlay reading "{{display_text}}" in upper safe zone, no watermark.';

  let imagePrompt = sanitizeForAiMediaPrompt(fillVars(rawImgTpl));
  let videoPrompt = sanitizeForAiMediaPrompt(fillVars(rawVidTpl));

  // If user wants display text and template didn't include {{display_text}}, append a clean editorial typography cue
  if (wantDisplayText && displayText) {
    if (!rawVidTpl.includes('{{display_text}}') && !videoPrompt.includes(displayText)) {
      videoPrompt = `${videoPrompt} Clean minimal modern typography overlay in upper safe zone reading "${displayText}".`;
    }
  } else {
    // Strip explicit display-text quotes if user disabled display text
    imagePrompt = imagePrompt.replace(/clean upper safe zone for minimal editorial typography "[^"]*"/gi, 'clean negative space, no text overlay');
    videoPrompt = videoPrompt.replace(/clean minimal[^.]*reading "[^"]*"[^.]*\./gi, 'clean unobstructed frame, no text overlay.');
  }

  return {
    productName,
    sellingPoint,
    displayText,
    imagePrompt,
    videoPrompt,
    hasDisplayText: Boolean(wantDisplayText && displayText),
  };
}
