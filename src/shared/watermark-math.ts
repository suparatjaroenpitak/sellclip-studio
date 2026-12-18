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
  const delaySec = Math.max(0, Number(preset.delaySec || 0));

  if (tSec < delaySec) {
    return { x: baseX, y: baseY, alpha: 0, visible: false };
  }
  const localT = tSec - delaySec;

  switch (preset.animation) {
    case 'static':
      return { x: baseX, y: baseY, alpha: baseAlpha, visible: true };

    case 'blink': {
      const hasExplicitTiming =
        (typeof preset.showSec === 'number' && preset.showSec > 0) ||
        (typeof preset.hideSec === 'number' && preset.hideSec > 0);
      if (hasExplicitTiming) {
        const showSec = Math.max(0.1, Number(preset.showSec ?? 1.2));
        const hideSec = Math.max(0.1, Number(preset.hideSec ?? 0.8));
        const period = showSec + hideSec;
        if (preset.loop === false && localT >= period) {
          return { x: baseX, y: baseY, alpha: 0, visible: false };
        }
        const visible = localT % period < showSec;
        return { x: baseX, y: baseY, alpha: visible ? baseAlpha : 0, visible };
      }
      const period = Math.max(0.4, 2.6 - speed * 0.2);
      const visible = Math.floor(localT / (period / 2)) % 2 === 0;
      return { x: baseX, y: baseY, alpha: visible ? baseAlpha : 0, visible };
    }

    case 'fade': {
      const hasExplicitFade =
        (typeof preset.fadeInSec === 'number' && preset.fadeInSec > 0) ||
        (typeof preset.fadeOutSec === 'number' && preset.fadeOutSec > 0) ||
        (typeof preset.showSec === 'number' && preset.showSec > 0);
      if (hasExplicitFade) {
        const fadeIn = Math.max(0.05, Number(preset.fadeInSec ?? 0.6));
        const hold = Math.max(0, Number(preset.showSec ?? 1.2));
        const fadeOut = Math.max(0.05, Number(preset.fadeOutSec ?? 0.6));
        const hide = Math.max(0, Number(preset.hideSec ?? 0.4));
        const cycle = fadeIn + hold + fadeOut + hide;
        if (preset.loop === false && localT >= cycle) {
          return { x: baseX, y: baseY, alpha: 0, visible: false };
        }
        const phase = localT % cycle;
        let factor = 0;
        if (phase < fadeIn) factor = phase / fadeIn;
        else if (phase < fadeIn + hold) factor = 1;
        else if (phase < fadeIn + hold + fadeOut) factor = 1 - (phase - fadeIn - hold) / fadeOut;
        else factor = 0;
        return { x: baseX, y: baseY, alpha: baseAlpha * Math.max(0, Math.min(1, factor)), visible: factor > 0.01 };
      }
      const freq = 0.25 + speed * 0.14;
      const wave = 0.2 + 0.8 * (0.5 + 0.5 * Math.sin(localT * Math.PI * 2 * freq));
      return { x: baseX, y: baseY, alpha: baseAlpha * wave, visible: true };
    }

    case 'move': {
      const pxPerSec = 40 + speed * 32;
      if (preset.direction === 'ltr') {
        const span = canvasW + overlayW;
        const x = ((localT * pxPerSec) % span) - overlayW;
        return { x, y: baseY, alpha: baseAlpha, visible: true };
      }
      if (preset.direction === 'rtl') {
        const span = canvasW + overlayW;
        const x = canvasW - ((localT * pxPerSec) % span);
        return { x, y: baseY, alpha: baseAlpha, visible: true };
      }
      if (preset.direction === 'ttb') {
        const span = canvasH + overlayH;
        const y = ((localT * pxPerSec) % span) - overlayH;
        return { x: baseX, y, alpha: baseAlpha, visible: true };
      }
      // btt
      const span = canvasH + overlayH;
      const y = canvasH - ((localT * pxPerSec) % span);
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
      const x = pingPong(baseX + localT * vx, maxX);
      const y = pingPong(baseY + localT * vy, maxY);
      return { x, y, alpha: baseAlpha, visible: true };
    }

    case 'random': {
      const holdSec =
        typeof preset.randomIntervalSec === 'number' && preset.randomIntervalSec > 0
          ? Math.max(0.2, preset.randomIntervalSec)
          : Math.max(0.6, 3.2 - speed * 0.24);
      const bucket = Math.floor(localT / holdSec);
      const seedOffset = Number(preset.randomSeed || 0) * 0.137;
      const hashA = Math.abs(Math.sin((bucket + seedOffset) * 12.9898 + 78.233) * 43758.5453) % 1;
      const hashB = Math.abs(Math.sin((bucket + seedOffset) * 93.9898 + 67.345) * 24634.6345) % 1;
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
  const delaySec = Math.max(0, Number(preset.delaySec || 0));
  const delayStr = delaySec.toFixed(3);
  const tExpr = delaySec > 0 ? `max(0,t-${delayStr})` : 't';
  const TExpr = delaySec > 0 ? `max(0,T-${delayStr})` : 'T';

  let wmChain = `[1:v]format=rgba,scale=iw*${scale}:ih*${scale}`;

  if (preset.animation === 'fade') {
    const hasExplicitFade =
      (typeof preset.fadeInSec === 'number' && preset.fadeInSec > 0) ||
      (typeof preset.fadeOutSec === 'number' && preset.fadeOutSec > 0) ||
      (typeof preset.showSec === 'number' && preset.showSec > 0);
    if (hasExplicitFade) {
      const fadeIn = Math.max(0.05, Number(preset.fadeInSec ?? 0.6));
      const hold = Math.max(0, Number(preset.showSec ?? 1.2));
      const fadeOut = Math.max(0.05, Number(preset.fadeOutSec ?? 0.6));
      const hide = Math.max(0, Number(preset.hideSec ?? 0.4));
      const cycle = fadeIn + hold + fadeOut + hide;
      const pExpr = `mod(${TExpr},${cycle.toFixed(3)})`;
      const f1 = fadeIn.toFixed(3);
      const f2 = (fadeIn + hold).toFixed(3);
      const f3 = (fadeIn + hold + fadeOut).toFixed(3);
      const envExpr = `if(lt(${pExpr},${f1}),${pExpr}/${f1},if(lt(${pExpr},${f2}),1,if(lt(${pExpr},${f3}),1-(${pExpr}-${f2})/${fadeOut.toFixed(3)},0)))`;
      wmChain += `,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*${opacity}*${envExpr}'`;
    } else {
      const freq = (0.25 + speed * 0.14).toFixed(3);
      wmChain += `,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*${opacity}*(0.2+0.8*(0.5+0.5*sin(${TExpr}*2*PI*${freq})))'`;
    }
  } else {
    wmChain += `,colorchannelmixer=aa=${opacity}`;
  }
  wmChain += '[wm]';

  let xExpr = `(W-w)*${pxRatio}`;
  let yExpr = `(H-h)*${pyRatio}`;
  const enableConditions: string[] = [];
  if (delaySec > 0) {
    enableConditions.push(`gte(t,${delayStr})`);
  }

  if (preset.animation === 'blink') {
    const hasExplicitTiming =
      (typeof preset.showSec === 'number' && preset.showSec > 0) ||
      (typeof preset.hideSec === 'number' && preset.hideSec > 0);
    if (hasExplicitTiming) {
      const showSec = Math.max(0.1, Number(preset.showSec ?? 1.2));
      const hideSec = Math.max(0.1, Number(preset.hideSec ?? 0.8));
      const period = (showSec + hideSec).toFixed(3);
      enableConditions.push(`lt(mod(${tExpr},${period}),${showSec.toFixed(3)})`);
      if (preset.loop === false) {
        enableConditions.push(`lt(${tExpr},${period})`);
      }
    } else {
      const halfPeriod = Math.max(0.2, (2.6 - speed * 0.2) / 2).toFixed(3);
      enableConditions.push(`lt(mod(${tExpr},${(Number(halfPeriod) * 2).toFixed(3)}),${halfPeriod})`);
    }
  } else if (preset.animation === 'fade' && preset.loop === false) {
    const fadeIn = Math.max(0.05, Number(preset.fadeInSec ?? 0.6));
    const hold = Math.max(0, Number(preset.showSec ?? 1.2));
    const fadeOut = Math.max(0.05, Number(preset.fadeOutSec ?? 0.6));
    const hide = Math.max(0, Number(preset.hideSec ?? 0.4));
    enableConditions.push(`lt(${tExpr},${(fadeIn + hold + fadeOut + hide).toFixed(3)})`);
  } else if (preset.animation === 'move') {
    const pxPerSec = 40 + speed * 32;
    if (preset.direction === 'ltr') {
      xExpr = `mod(${tExpr}*${pxPerSec},W+w)-w`;
    } else if (preset.direction === 'rtl') {
      xExpr = `W-mod(${tExpr}*${pxPerSec},W+w)`;
    } else if (preset.direction === 'ttb') {
      yExpr = `mod(${tExpr}*${pxPerSec},H+h)-h`;
    } else {
      yExpr = `H-mod(${tExpr}*${pxPerSec},H+h)`;
    }
  } else if (preset.animation === 'bounce') {
    const vx = 45 + speed * 24;
    const vy = 35 + speed * 19;
    xExpr = `abs(mod(${tExpr}*${vx},2*max(1,W-w))-max(1,W-w))`;
    yExpr = `abs(mod(${tExpr}*${vy},2*max(1,H-h))-max(1,H-h))`;
  } else if (preset.animation === 'random') {
    const holdSec = (
      typeof preset.randomIntervalSec === 'number' && preset.randomIntervalSec > 0
        ? Math.max(0.2, preset.randomIntervalSec)
        : Math.max(0.6, 3.2 - speed * 0.24)
    ).toFixed(3);
    const seedOffset = (Number(preset.randomSeed || 0) * 0.137).toFixed(4);
    xExpr = `max(0,(W-w)*abs(sin((floor(${tExpr}/${holdSec})+${seedOffset})*12.9898+78.233)))`;
    yExpr = `max(0,(H-h)*abs(sin((floor(${tExpr}/${holdSec})+${seedOffset})*93.9898+67.345)))`;
  }

  const enableExpr = enableConditions.length ? `:enable='${enableConditions.join('*')}'` : '';
  return `${wmChain};[0:v][wm]overlay=x='${xExpr}':y='${yExpr}'${enableExpr}:shortest=1[vout]`;
}
