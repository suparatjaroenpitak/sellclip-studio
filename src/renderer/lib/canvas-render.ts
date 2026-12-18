import type { EditSpec, SubtitleCue, WatermarkPreset } from '@shared/types';
import { resolveMediaUrl } from './api';

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  return `rgba(${r},${g},${b},${alpha})`;
}

/**
 * Renders a watermark preset onto an isolated transparent PNG data URL using HTML5 Canvas.
 * Ensures 100% accurate Thai tone mark & vowel layout before handing off to FFmpeg overlay.
 */
export async function renderWatermarkToPngDataUrl(preset: WatermarkPreset): Promise<string> {
  if (preset.kind === 'image' && preset.imagePath) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = reject;
      img.src = resolveMediaUrl(preset.imagePath);
    });
    const maxW = 360;
    const ratio = img.width > maxW ? maxW / img.width : 1;
    const imgW = Math.max(32, Math.round(img.width * ratio));
    const imgH = Math.max(32, Math.round(img.height * ratio));
    const shadowPad = preset.shadowEnabled ? 14 : 0;
    const pad = typeof preset.padding === 'number' ? Math.max(0, Math.min(48, preset.padding)) : 0;
    const w = imgW + (pad + shadowPad) * 2;
    const h = imgH + (pad + shadowPad) * 2;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    if (preset.shadowEnabled) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 4;
    }
    ctx.drawImage(img, pad + shadowPad, pad + shadowPad, imgW, imgH);
    return canvas.toDataURL('image/png');
  }

  const text = preset.text?.trim() || '@SellClip';
  const fontSize = Math.max(14, Math.min(96, preset.fontSize || 34));
  const fontSpec = `${preset.fontWeight || 700} ${fontSize}px "${preset.fontFamily || 'IBM Plex Sans Thai'}", sans-serif`;

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d')!;
  mctx.font = fontSpec;
  const metrics = mctx.measureText(text);

  const customPad = typeof preset.padding === 'number' ? Math.max(4, Math.min(64, preset.padding)) : null;
  const padX = customPad !== null ? customPad : preset.boxEnabled ? 26 : 16;
  const padY = customPad !== null ? Math.max(4, Math.round(customPad * 0.7)) : preset.boxEnabled ? 18 : 14;
  const stroke = Math.max(0, preset.strokeWidth || 0);
  const shadowMargin = preset.shadowEnabled ? 10 : 0;
  const w = Math.ceil(metrics.width + padX * 2 + stroke * 2 + shadowMargin * 2);
  const h = Math.ceil(fontSize * 1.65 + padY * 2 + stroke * 2 + shadowMargin * 2);

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(64, w);
  canvas.height = Math.max(48, h);
  const ctx = canvas.getContext('2d')!;

  if (preset.boxEnabled) {
    ctx.save();
    if (preset.shadowEnabled) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 4;
    }
    ctx.fillStyle = hexToRgba(preset.boxColor || '#0f172a', preset.boxOpacity ?? 0.45);
    const boxW = canvas.width - shadowMargin * 2;
    const boxH = canvas.height - shadowMargin * 2;
    const radius = Math.min(18, boxH / 3);
    ctx.beginPath();
    ctx.roundRect(shadowMargin, shadowMargin, boxW, boxH, radius);
    ctx.fill();
    ctx.restore();
  }

  ctx.font = fontSpec;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  if (preset.shadowEnabled) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 3;
  }

  if (stroke > 0) {
    ctx.strokeStyle = preset.strokeColor || '#0f172a';
    ctx.lineWidth = stroke * 2;
    ctx.strokeText(text, canvas.width / 2, canvas.height / 2 + 2);
  }

  ctx.fillStyle = preset.color || '#ffffff';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);

  return canvas.toDataURL('image/png');
}

/**
 * Renders a full-frame transparent PNG hook card overlay for local FFmpeg showcase synthesis.
 */
export function renderShowcaseOverlayPng(options: {
  aspectRatio: '9:16' | '16:9' | '1:1';
  hookText: string;
  priceText?: string;
  badgeText?: string;
  ctaText?: string;
}): string {
  const dims =
    options.aspectRatio === '16:9'
      ? { w: 1280, h: 720 }
      : options.aspectRatio === '1:1'
        ? { w: 720, h: 720 }
        : { w: 720, h: 1280 };

  const canvas = document.createElement('canvas');
  canvas.width = dims.w;
  canvas.height = dims.h;
  const ctx = canvas.getContext('2d')!;

  // Top gradient vignette for legibility
  const topGrad = ctx.createLinearGradient(0, 0, 0, dims.h * 0.28);
  topGrad.addColorStop(0, 'rgba(8, 15, 22, 0.72)');
  topGrad.addColorStop(1, 'rgba(8, 15, 22, 0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, dims.w, dims.h * 0.28);

  // Bottom gradient vignette for CTA pill
  const botGrad = ctx.createLinearGradient(0, dims.h * 0.74, 0, dims.h);
  botGrad.addColorStop(0, 'rgba(8, 15, 22, 0)');
  botGrad.addColorStop(1, 'rgba(8, 15, 22, 0.82)');
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, dims.h * 0.74, dims.w, dims.h * 0.26);

  // Badge pill top-left
  if (options.badgeText) {
    ctx.font = '700 22px "IBM Plex Sans Thai", sans-serif';
    const bw = ctx.measureText(options.badgeText).width + 36;
    ctx.fillStyle = '#0d9488';
    ctx.beginPath();
    ctx.roundRect(40, 56, bw, 44, 22);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(options.badgeText, 58, 79);
  }

  // Main hook headline (wrapped to max 2 lines)
  const hook = options.hookText?.trim() || 'สินค้าขายดีประจำสัปดาห์';
  ctx.font = '800 44px "Kanit", "IBM Plex Sans Thai", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  const maxLineW = dims.w - 84;
  const lines = wrapThaiText(ctx, hook, maxLineW, 2);
  let y = 120;
  for (const line of lines) {
    ctx.lineWidth = 8;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.strokeText(line, 42, y);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(line, 42, y);
    y += 58;
  }

  // Bottom price & CTA pill
  const footerY = dims.h - 150;
  if (options.priceText) {
    ctx.font = '800 34px "Kanit", "IBM Plex Sans Thai", sans-serif';
    const pw = ctx.measureText(options.priceText).width + 44;
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.roundRect(42, footerY - 56, pw, 50, 14);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.textBaseline = 'middle';
    ctx.fillText(options.priceText, 64, footerY - 30);
  }

  if (options.ctaText) {
    ctx.font = '700 28px "IBM Plex Sans Thai", sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.textBaseline = 'top';
    ctx.fillText(options.ctaText, 44, footerY + 14);
  }

  return canvas.toDataURL('image/png');
}

/**
 * Renders one timed subtitle or hook banner frame as a full-frame transparent PNG
 * for FFmpeg overlay burn-in.
 */
export function renderSubtitleOverlayPng(
  width: number,
  height: number,
  spec: EditSpec,
  cue: SubtitleCue | { text: string; isHook?: boolean },
): string {
  const canvas = document.createElement('canvas');
  canvas.width = width || 720;
  canvas.height = height || 1280;
  const ctx = canvas.getContext('2d')!;

  const isHook = 'isHook' in cue && cue.isHook;
  const fontSize = isHook ? Math.round((spec.subtitleSize || 42) * 1.1) : spec.subtitleSize || 42;
  const fontFamily = spec.subtitleFont && spec.subtitleFont !== 'auto' ? spec.subtitleFont : 'Kanit';
  ctx.font = `800 ${fontSize}px "${fontFamily}", "IBM Plex Sans Thai", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lines = wrapThaiText(ctx, cue.text, canvas.width - 90, 3);
  const lineH = fontSize * 1.38;
  const blockH = lines.length * lineH + 28;
  const maxW = Math.max(...lines.map((l) => ctx.measureText(l).width), 120) + 52;

  const centerY = isHook
    ? canvas.height * 0.16
    : spec.subtitlePosition === 'top'
      ? canvas.height * 0.2
      : spec.subtitlePosition === 'center'
        ? canvas.height * 0.52
        : canvas.height * 0.78;

  // Pill backdrop
  ctx.fillStyle = isHook ? 'rgba(13, 148, 136, 0.92)' : 'rgba(15, 23, 42, 0.78)';
  ctx.beginPath();
  ctx.roundRect((canvas.width - maxW) / 2, centerY - blockH / 2, maxW, blockH, 18);
  ctx.fill();

  const startY = centerY - ((lines.length - 1) * lineH) / 2;
  lines.forEach((line, idx) => {
    const ly = startY + idx * lineH;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(2, 6, 23, 0.9)';
    ctx.strokeText(line, canvas.width / 2, ly);
    ctx.fillStyle = isHook ? '#ffffff' : spec.subtitleColor || '#ffffff';
    ctx.fillText(line, canvas.width / 2, ly);
  });

  return canvas.toDataURL('image/png');
}

/**
 * Renders the crisp first-frame Cover Card (bold Thai headline + bright CTA pill)
 * burnt onto frame 0 (0.0s–0.45s) so the video thumbnail pops in feeds.
 */
export function renderCoverOverlayPng(
  width: number,
  height: number,
  fontFamily: string,
  coverTitle: string,
  coverCta: string,
): string {
  const canvas = document.createElement('canvas');
  canvas.width = width || 720;
  canvas.height = height || 1280;
  const ctx = canvas.getContext('2d')!;

  // Subtle bottom gradient vignette so cover text is ultra-legible
  const grad = ctx.createLinearGradient(0, canvas.height * 0.55, 0, canvas.height);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(2,6,23,0.78)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, canvas.height * 0.55, canvas.width, canvas.height * 0.45);

  const resolvedFont = fontFamily && fontFamily !== 'auto' ? fontFamily : 'Kanit';
  const fontSize = Math.round(canvas.width * 0.088);
  ctx.font = `800 ${fontSize}px "${resolvedFont}", "IBM Plex Sans Thai", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lines = wrapThaiText(ctx, coverTitle, canvas.width - 80, 2);
  const lineH = fontSize * 1.28;
  const baseY = canvas.height * 0.72;
  lines.forEach((line, idx) => {
    const ly = baseY + idx * lineH;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(2, 6, 23, 0.95)';
    ctx.strokeText(line, canvas.width / 2, ly);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(line, canvas.width / 2, ly);
  });

  if (coverCta.trim()) {
    const ctaSize = Math.round(canvas.width * 0.044);
    ctx.font = `700 ${ctaSize}px "${resolvedFont}", "IBM Plex Sans Thai", sans-serif`;
    const pillW = Math.min(canvas.width - 80, ctx.measureText(coverCta).width + 54);
    const pillH = ctaSize + 26;
    const pillY = baseY + lines.length * lineH + 14;
    ctx.fillStyle = '#e11d48';
    ctx.beginPath();
    ctx.roundRect((canvas.width - pillW) / 2, pillY, pillW, pillH, 999);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(coverCta, canvas.width / 2, pillY + pillH / 2 + 1);
  }

  return canvas.toDataURL('image/png');
}

/**
 * Renders a floating selling-point callout pill badge (e.g. "โครงเสริม 8 ก้าน", "กดตะกร้าดูได้เลย")
 * positioned cleanly at top / upper / lower-mid of the 9:16 vertical frame.
 */
export function renderCalloutBadgePng(
  width: number,
  height: number,
  fontFamily: string,
  callout: { text: string; bgColor: string; textColor: string; position: 'top' | 'upper' | 'lower' },
): string {
  const canvas = document.createElement('canvas');
  canvas.width = width || 720;
  canvas.height = height || 1280;
  const ctx = canvas.getContext('2d')!;

  const resolvedFont = fontFamily && fontFamily !== 'auto' ? fontFamily : 'Kanit';
  const fontSize = Math.round(canvas.width * 0.048);
  ctx.font = `800 ${fontSize}px "${resolvedFont}", "IBM Plex Sans Thai", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lines = wrapThaiText(ctx, callout.text, canvas.width - 140, 2);
  const lineH = fontSize * 1.3;
  const boxH = lines.length * lineH + 28;
  const boxW = Math.min(canvas.width - 72, Math.max(...lines.map((l) => ctx.measureText(l).width), 140) + 56);
  const cy =
    callout.position === 'top'
      ? canvas.height * 0.14
      : callout.position === 'lower'
        ? canvas.height * 0.64
        : canvas.height * 0.27;

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = callout.bgColor || '#06b6d4';
  ctx.beginPath();
  ctx.roundRect((canvas.width - boxW) / 2, cy - boxH / 2, boxW, boxH, 20);
  ctx.fill();
  ctx.restore();

  const startY = cy - ((lines.length - 1) * lineH) / 2;
  ctx.fillStyle = callout.textColor || '#ffffff';
  lines.forEach((line, i) => {
    ctx.fillText(line, canvas.width / 2, startY + i * lineH);
  });

  return canvas.toDataURL('image/png');
}

function wrapThaiText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (!current) {
      // Character-level wrap for long Thai runs without spaces
      let chunk = '';
      for (const ch of word) {
        if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
          lines.push(chunk);
          chunk = ch;
          if (lines.length >= maxLines) return lines.slice(0, maxLines);
        } else {
          chunk += ch;
        }
      }
      current = chunk;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines) return lines.slice(0, maxLines);
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines.length ? lines : [text];
}
