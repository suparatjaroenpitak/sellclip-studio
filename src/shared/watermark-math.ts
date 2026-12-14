import type { WatermarkPreset } from './types';

export interface AnimatedPlacement {
  x: number; // pixel x of top-left of overlay
  y: number; // pixel y of top-left of overlay
  alpha: number; // 0..1
  visible: boolean;
}

/**
 * Computes watermark overlay position and alpha at time tSec for live HTML5 Canvas preview.
 * Clean-room mathematical implementation matching all 6 animation patterns.
 */
export function computeWatermarkFrame(
  preset: WatermarkPreset,
  canvasW: number,
  canvasH: number,
  overlayW: number,
  overlayH: number,
  tSec: number,
): AnimatedPlacement {
  const maxX = Math.max(0, canvasW - overlayW);
  const maxY = Math.max(0, canvasH - overlayH);
  const baseX = (preset.positionX / 100) * maxX;
  const baseY = (preset.positionY / 100) * maxY;
  const speed = Math.max(1, Math.min(10, preset.speed || 3));
  const baseAlpha = Math.max(0.05, Math.min(1, preset.opacity ?? 0.85));

  switch (preset.animation) {
    case 'static':
      return { x: baseX, y: baseY, alpha: baseAlpha, visible: true };

    case 'blink': {
      const period = Math.max(0.4, 2.6 - speed * 0.2);
      const visible = Math.floor(tSec / (period / 2)) % 2 === 0;
      return { x: baseX, y: baseY, alpha: visible ? baseAlpha : 0, visible };
    }

    case 'fade': {
      const freq = 0.25 + speed * 0.14;
      const wave = 0.2 + 0.8 * (0.5 + 0.5 * Math.sin(tSec * Math.PI * 2 * freq));
      return { x: baseX, y: baseY, alpha: baseAlpha * wave, visible: true };
    }

    case 'move': {
      const pxPerSec = 40 + speed * 32;
      if (preset.direction === 'ltr') {
        const span = canvasW + overlayW;
        const x = ((tSec * pxPerSec) % span) - overlayW;
        return { x, y: baseY, alpha: baseAlpha, visible: true };
      }
      if (preset.direction === 'rtl') {
        const span = canvasW + overlayW;
        const x = canvasW - ((tSec * pxPerSec) % span);
        return { x, y: baseY, alpha: baseAlpha, visible: true };
      }
      if (preset.direction === 'ttb') {
        const span = canvasH + overlayH;
        const y = ((tSec * pxPerSec) % span) - overlayH;
        return { x: baseX, y, alpha: baseAlpha, visible: true };
      }
      // btt
      const span = canvasH + overlayH;
      const y = canvasH - ((tSec * pxPerSec) % span);
      return { x: baseX, y, alpha: baseAlpha, visible: true };
    }

    case 'bounce': {
      const vx = 45 + speed * 24;
      const vy = 35 + speed * 19;
      const pingPong = (dist: number, limit: number) => {
        if (limit <= 0) return 0;
        const cycle = dist % (limit * 2);
        return cycle <= limit ? cycle : limit * 2 - cycle;
      };
      const x = pingPong(baseX + tSec * vx, maxX);
      const y = pingPong(baseY + tSec * vy, maxY);
      return { x, y, alpha: baseAlpha, visible: true };
    }

    case 'random': {
      const holdSec = Math.max(0.6, 3.2 - speed * 0.24);
      const bucket = Math.floor(tSec / holdSec);
      const hashA = Math.abs(Math.sin(bucket * 12.9898 + 78.233) * 43758.5453) % 1;
      const hashB = Math.abs(Math.sin(bucket * 93.9898 + 67.345) * 24634.6345) % 1;
      return { x: hashA * maxX, y: hashB * maxY, alpha: baseAlpha, visible: true };
    }
  }
}

/**
 * Generates an FFmpeg filter_complex expression that composites PNG input [1:v]
 * over base video [0:v] with matching animation and opacity.
 */
export function buildFfmpegWatermarkFilter(preset: WatermarkPreset): string {
  const speed = Math.max(1, Math.min(10, preset.speed || 3));
  const opacity = Math.max(0.05, Math.min(1, preset.opacity ?? 0.85)).toFixed(3);
  const pxRatio = (Math.max(0, Math.min(100, preset.positionX)) / 100).toFixed(4);
  const pyRatio = (Math.max(0, Math.min(100, preset.positionY)) / 100).toFixed(4);
  const scale = Math.max(0.3, Math.min(2.5, preset.scale || 1)).toFixed(3);

  let wmChain = `[1:v]format=rgba,scale=iw*${scale}:ih*${scale}`;

  if (preset.animation === 'fade') {
    const freq = (0.25 + speed * 0.14).toFixed(3);
    wmChain += `,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*${opacity}*(0.2+0.8*(0.5+0.5*sin(T*2*PI*${freq})))'`;
  } else {
    wmChain += `,colorchannelmixer=aa=${opacity}`;
  }
  wmChain += '[wm]';

  let xExpr = `(W-w)*${pxRatio}`;
  let yExpr = `(H-h)*${pyRatio}`;
  let enableExpr = '';

  if (preset.animation === 'blink') {
    const halfPeriod = Math.max(0.2, (2.6 - speed * 0.2) / 2).toFixed(3);
    enableExpr = `:enable='lt(mod(t,${(Number(halfPeriod) * 2).toFixed(3)}),${halfPeriod})'`;
  } else if (preset.animation === 'move') {
    const pxPerSec = 40 + speed * 32;
    if (preset.direction === 'ltr') {
      xExpr = `mod(t*${pxPerSec},W+w)-w`;
    } else if (preset.direction === 'rtl') {
      xExpr = `W-mod(t*${pxPerSec},W+w)`;
    } else if (preset.direction === 'ttb') {
      yExpr = `mod(t*${pxPerSec},H+h)-h`;
    } else {
      yExpr = `H-mod(t*${pxPerSec},H+h)`;
    }
  } else if (preset.animation === 'bounce') {
    const vx = 45 + speed * 24;
    const vy = 35 + speed * 19;
    xExpr = `abs(mod(t*${vx},2*max(1,W-w))-max(1,W-w))`;
    yExpr = `abs(mod(t*${vy},2*max(1,H-h))-max(1,H-h))`;
  } else if (preset.animation === 'random') {
    const holdSec = Math.max(0.6, 3.2 - speed * 0.24).toFixed(3);
    xExpr = `max(0,(W-w)*abs(sin(floor(t/${holdSec})*12.9898+78.233)))`;
    yExpr = `max(0,(H-h)*abs(sin(floor(t/${holdSec})*93.9898+67.345)))`;
  }

  return `${wmChain};[0:v][wm]overlay=x='${xExpr}':y='${yExpr}'${enableExpr}:shortest=1[vout]`;
}
