import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildFfmpegWatermarkFilter } from '@shared/watermark-math';
import type {
  EditSpec,
  SfxType,
  SystemToolsStatus,
  WatermarkPreset,
} from '@shared/types';
import type { StudioStore } from './store';

const execFileAsync = promisify(execFile);

export interface VideoProbeInfo {
  durationSec: number;
  width: number;
  height: number;
  fileSizeBytes: number;
}

async function resolveExecutable(customPath: string, commandName: string): Promise<string | null> {
  const trimmed = customPath?.trim();
  if (trimmed && fs.existsSync(trimmed)) {
    return trimmed;
  }

  // Pure Node PATH scan using native Unicode filesystem APIs (avoids Windows `where` OEM codepage corruption on non-ASCII usernames)
  const pathEnv = process.env.PATH || process.env.Path || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts =
    process.platform === 'win32'
      ? ['', '.exe', '.cmd', '.bat']
      : [''];

  for (const dir of dirs) {
    const cleanDir = dir.replace(/^"|"$/g, '');
    for (const ext of exts) {
      const candidate = path.join(cleanDir, `${commandName}${ext}`);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // ignore inaccessible PATH entries
      }
    }
  }

  if (process.platform !== 'win32') {
    try {
      const { stdout } = await execFileAsync('which', [commandName]);
      const first = stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .find(Boolean);
      return first || null;
    } catch {
      return null;
    }
  }
  return null;
}

export async function inspectSystemTools(store: StudioStore): Promise<SystemToolsStatus> {
  const { settings } = store.getState();

  // Check bundled scrcpy/adb inside <dataDir>/tools/scrcpy automatically
  let bundledAdb = '';
  const scrcpyDir = path.join(store.dataDir, 'tools', 'scrcpy');
  if (fs.existsSync(scrcpyDir)) {
    const targetName = process.platform === 'win32' ? 'adb.exe' : 'adb';
    const scanDir = (dir: string, depth: number): string => {
      if (depth < 0) return '';
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isFile() && e.name.toLowerCase() === targetName) return full;
        if (e.isDirectory()) {
          const hit = scanDir(full, depth - 1);
          if (hit) return hit;
        }
      }
      return '';
    };
    bundledAdb = scanDir(scrcpyDir, 2);
  }

  const [ffmpegPath, ffprobePath, adbPath] = await Promise.all([
    resolveExecutable(settings.ffmpegPath, 'ffmpeg'),
    resolveExecutable(settings.ffprobePath, 'ffprobe'),
    resolveExecutable(settings.adbPath || bundledAdb, 'adb'),
  ]);

  let ffmpegVersion: string | null = null;
  if (ffmpegPath) {
    try {
      const { stdout } = await execFileAsync(ffmpegPath, ['-version'], { windowsHide: true });
      ffmpegVersion = stdout.split(/\r?\n/)[0]?.trim() || null;
    } catch {
      ffmpegVersion = null;
    }
  }

  return {
    ffmpegAvailable: Boolean(ffmpegPath),
    ffmpegPath,
    ffmpegVersion,
    ffprobeAvailable: Boolean(ffprobePath),
    ffprobePath,
    adbAvailable: Boolean(adbPath),
    adbPath,
    dataDir: store.dataDir,
  };
}

function runFfmpeg(ffmpegPath: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderr.slice(-400)}`));
      }
    });
  });
}

export async function probeVideo(
  store: StudioStore,
  filePath: string,
): Promise<VideoProbeInfo> {
  const stat = fs.existsSync(filePath) ? fs.statSync(filePath) : null;
  const fallback: VideoProbeInfo = {
    durationSec: 8,
    width: 720,
    height: 1280,
    fileSizeBytes: stat?.size ?? 0,
  };

  const tools = await inspectSystemTools(store);
  if (!tools.ffprobePath) return fallback;

  try {
    const { stdout } = await execFileAsync(
      tools.ffprobePath,
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height:format=duration',
        '-of',
        'json',
        filePath,
      ],
      { windowsHide: true },
    );
    const parsed = JSON.parse(stdout) as {
      streams?: Array<{ width?: number; height?: number }>;
      format?: { duration?: string };
    };
    const stream = parsed.streams?.[0];
    const duration = Number(parsed.format?.duration);
    return {
      width: stream?.width || fallback.width,
      height: stream?.height || fallback.height,
      durationSec: Number.isFinite(duration) && duration > 0 ? Math.round(duration * 10) / 10 : fallback.durationSec,
      fileSizeBytes: stat?.size ?? 0,
    };
  } catch {
    return fallback;
  }
}

export async function extractPosterFrame(
  store: StudioStore,
  videoPath: string,
  videoId: string,
): Promise<string | null> {
  const tools = await inspectSystemTools(store);
  if (!tools.ffmpegPath) return null;

  const posterPath = path.join(store.getMediaDir('posters'), `${videoId}_${Date.now()}.jpg`);
  try {
    await runFfmpeg(tools.ffmpegPath, [
      '-y',
      '-ss',
      '00:00:00.500',
      '-i',
      videoPath,
      '-frames:v',
      '1',
      '-vf',
      'scale=540:-2',
      '-q:v',
      '3',
      posterPath,
    ]);
    return fs.existsSync(posterPath) ? posterPath : null;
  } catch {
    return null;
  }
}

/**
 * Clean-room procedural WAV SFX generator (16-bit mono 44.1kHz PCM).
 * Produces original synthesized audio without copying any external sound assets.
 */
export function ensureSynthesizedSfx(store: StudioStore, type: SfxType): string {
  const outPath = path.join(store.getMediaDir('sfx'), `synth_${type}.wav`);
  if (fs.existsSync(outPath)) return outPath;

  const sampleRate = 44100;
  const durations: Record<SfxType, number> = {
    click: 0.08,
    pop: 0.14,
    ding: 0.55,
    whoosh: 0.38,
    riser: 0.85,
  };
  const dur = durations[type];
  const sampleCount = Math.floor(sampleRate * dur);
  const pcm = Buffer.alloc(sampleCount * 2);

  let seed = 1337;
  const noise = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };

  for (let i = 0; i < sampleCount; i++) {
    const t = i / sampleRate;
    const p = i / sampleCount;
    let sample = 0;

    if (type === 'click') {
      const env = Math.exp(-t * 65);
      sample = (Math.sin(2 * Math.PI * 1900 * t) * 0.65 + noise() * 0.35) * env;
    } else if (type === 'pop') {
      const freq = 260 + 520 * Math.exp(-t * 28);
      const env = Math.sin(Math.PI * p) * Math.exp(-t * 14);
      sample = Math.sin(2 * Math.PI * freq * t) * env;
    } else if (type === 'ding') {
      const env = Math.exp(-t * 6.5);
      sample =
        (Math.sin(2 * Math.PI * 1046.5 * t) * 0.55 +
          Math.sin(2 * Math.PI * 1567.98 * t) * 0.3 +
          Math.sin(2 * Math.PI * 2093 * t) * 0.15) *
        env;
    } else if (type === 'whoosh') {
      const env = Math.sin(Math.PI * p);
      const sweep = Math.sin(2 * Math.PI * (180 + 600 * p) * t);
      sample = (noise() * 0.55 + sweep * 0.45) * env * 0.7;
    } else if (type === 'riser') {
      const freq = 220 * Math.pow(3.5, p);
      const env = Math.pow(p, 1.4) * (1 - Math.max(0, (p - 0.92) / 0.08));
      sample = (Math.sin(2 * Math.PI * freq * t) * 0.7 + Math.sin(4 * Math.PI * freq * t) * 0.2) * env;
    }

    const clamped = Math.max(-0.98, Math.min(0.98, sample));
    pcm.writeInt16LE(Math.round(clamped * 32767), i * 2);
  }

  // Write RIFF WAVE header
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // Mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);

  fs.writeFileSync(outPath, Buffer.concat([header, pcm]));
  return outPath;
}

/**
 * Generates a real vertical/square/landscape showcase MP4 video locally using FFmpeg.
 * Supports product image(s) with smooth Ken Burns zoom or procedural studio gradient + optional PNG overlay.
 */
export async function synthesizeLocalShowcaseVideo(
  store: StudioStore,
  options: {
    outputId: string;
    aspectRatio: '9:16' | '16:9' | '1:1';
    durationSec: number;
    imagePath?: string | null;
    overlayPngPath?: string | null;
    watermark?: WatermarkPreset | null;
    watermarkPngPath?: string | null;
  },
): Promise<{ filePath: string; posterPath: string | null; info: VideoProbeInfo }> {
  const tools = await inspectSystemTools(store);
  if (!tools.ffmpegPath) {
    throw new Error('FFmpeg is required for local video synthesis. Configure FFmpeg path in Settings.');
  }

  const dims =
    options.aspectRatio === '16:9'
      ? { w: 1280, h: 720 }
      : options.aspectRatio === '1:1'
        ? { w: 720, h: 720 }
        : { w: 720, h: 1280 };

  const fps = 30;
  const dur = Math.max(3, Math.min(30, options.durationSec || 8));
  const totalFrames = Math.round(dur * fps);
  const outPath = path.join(store.getMediaDir('videos'), `${options.outputId}.mp4`);
  const dingPath = ensureSynthesizedSfx(store, 'whoosh');

  const inputs: string[] = [];
  const filters: string[] = [];

  if (options.imagePath && fs.existsSync(options.imagePath)) {
    inputs.push('-loop', '1', '-i', options.imagePath);
    filters.push(
      `[0:v]scale=${dims.w * 2}:${dims.h * 2}:force_original_aspect_ratio=increase,crop=${dims.w * 2}:${dims.h * 2},zoompan=z='min(zoom+0.0012,1.22)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${dims.w}x${dims.h}:fps=${fps},format=yuv420p[base]`,
    );
  } else {
    // Clean emerald-slate animated gradient background synthesized purely via FFmpeg
    inputs.push('-f', 'lavfi', '-i', `color=c=#0f172a:s=${dims.w}x${dims.h}:r=${fps}:d=${dur}`);
    filters.push(
      `[0:v]geq=r='clip(16+28*sin(2*PI*(X/W*0.6+T*0.18))+18*(Y/H),0,255)':g='clip(78+45*sin(2*PI*(Y/H*0.5+T*0.22))+24*(1-X/W),0,255)':b='clip(86+40*cos(2*PI*(X/W*0.4-T*0.15))+25*(Y/H),0,255)',format=yuv420p[base]`,
    );
  }

  let currentLabel = '[base]';
  let nextInputIndex = 1;

  // Optional Studio Hook / Card Overlay PNG rendered cleanly by renderer canvas
  if (options.overlayPngPath && fs.existsSync(options.overlayPngPath)) {
    inputs.push('-i', options.overlayPngPath);
    filters.push(`${currentLabel}[${nextInputIndex}:v]overlay=0:0:shortest=1[withcard]`);
    currentLabel = '[withcard]';
    nextInputIndex++;
  }

  // Optional animated watermark PNG
  if (options.watermark && options.watermarkPngPath && fs.existsSync(options.watermarkPngPath)) {
    inputs.push('-loop', '1', '-i', options.watermarkPngPath);
    const wmFilter = buildFfmpegWatermarkFilter(options.watermark)
      .replace('[1:v]', `[${nextInputIndex}:v]`)
      .replace('[0:v]', currentLabel)
      .replace('[vout]', '[finalv]');
    filters.push(wmFilter);
    currentLabel = '[finalv]';
    nextInputIndex++;
  }

  // Add subtle synthesized intro whoosh + ambient silence audio track so output has valid AAC audio
  inputs.push('-i', dingPath);
  const audioIdx = nextInputIndex;
  filters.push(`[${audioIdx}:a]apad=whole_dur=${dur},volume=0.45[aout]`);

  await runFfmpeg(tools.ffmpegPath, [
    '-y',
    ...inputs,
    '-filter_complex',
    filters.join(';'),
    '-map',
    currentLabel,
    '-map',
    '[aout]',
    '-t',
    String(dur),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    outPath,
  ]);

  const info = await probeVideo(store, outPath);
  const posterPath = await extractPosterFrame(store, outPath, options.outputId);
  return { filePath: outPath, posterPath, info };
}

/**
 * Burns an animated watermark PNG onto an existing video via FFmpeg overlay filter.
 */
export async function burnWatermarkOnVideo(
  store: StudioStore,
  sourceVideoPath: string,
  preset: WatermarkPreset,
  watermarkPngPath: string,
  outputId: string,
): Promise<{ filePath: string; posterPath: string | null; info: VideoProbeInfo }> {
  const tools = await inspectSystemTools(store);
  if (!tools.ffmpegPath) {
    throw new Error('FFmpeg not found. Configure FFmpeg in Settings to burn watermarks.');
  }
  const outPath = path.join(store.getMediaDir('videos'), `${outputId}_wm_${Date.now()}.mp4`);
  const filter = buildFfmpegWatermarkFilter(preset);

  await runFfmpeg(tools.ffmpegPath, [
    '-y',
    '-i',
    sourceVideoPath,
    '-loop',
    '1',
    '-i',
    watermarkPngPath,
    '-filter_complex',
    filter,
    '-map',
    '[vout]',
    '-map',
    '0:a?',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'copy',
    '-movflags',
    '+faststart',
    outPath,
  ]);

  const info = await probeVideo(store, outPath);
  const posterPath = await extractPosterFrame(store, outPath, outputId);
  return { filePath: outPath, posterPath, info };
}

function formatAssTime(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeAssText(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, '')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapDisplayHeadlineForAss(text: string): string {
  const clean = escapeAssText(text);
  if (clean.length <= 22) return clean;
  // Split neatly on bullet "•" or space near the middle so 2 balanced lines sit centered in the safe zone
  const bulletIdx = clean.indexOf('•');
  if (bulletIdx >= 4 && bulletIdx <= clean.length - 5) {
    const left = clean.slice(0, bulletIdx).trim();
    const right = clean.slice(bulletIdx + 1).trim();
    if (left && right) return `${left}\\N${right}`;
  }
  const mid = Math.floor(clean.length / 2);
  let bestSpace = -1;
  let bestDist = 999;
  for (let i = 0; i < clean.length; i++) {
    if (clean[i] === ' ') {
      const dist = Math.abs(i - mid);
      if (dist < bestDist) {
        bestDist = dist;
        bestSpace = i;
      }
    }
  }
  if (bestSpace >= 6 && bestSpace <= clean.length - 6) {
    return `${clean.slice(0, bestSpace).trim()}\\N${clean.slice(bestSpace + 1).trim()}`;
  }
  return clean;
}

/**
 * Burns crisp, typo-free, HarfBuzz-shaped Thai/English headline typography onto a finished video
 * using FFmpeg `libass` (`Leelawadee UI` bold in upper safe zone with subtle dark translucent pill)
 * so Meta.ai never has to bake garbled Thai text into video pixels!
 */
export async function burnDisplayTextOverlay(
  store: StudioStore,
  sourceVideoPath: string,
  displayText: string,
  outputId: string,
): Promise<{ filePath: string; info: VideoProbeInfo } | null> {
  const cleanText = escapeAssText(displayText);
  if (!cleanText || !fs.existsSync(sourceVideoPath)) return null;

  const tools = await inspectSystemTools(store);
  if (!tools.ffmpegPath) return null;

  const probe = await probeVideo(store, sourceVideoPath);
  const w = probe.width || 720;
  const h = probe.height || 1280;
  const dur = Math.max(2, probe.durationSec || 8);

  const isPortrait = h >= w;
  const playResX = isPortrait ? 720 : 1280;
  const playResY = isPortrait ? 1280 : 720;
  const fontSize = isPortrait ? 36 : 40;
  const marginV = isPortrait ? 78 : 48;
  const marginH = isPortrait ? 44 : 84;
  const wrapped = wrapDisplayHeadlineForAss(cleanText);

  const assLines = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${playResX}`,
    `PlayResY: ${playResY}`,
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Headline,Leelawadee UI,${fontSize},&H00FFFFFF,&H00FFFFFF,&H5A0F172A,&H5A0F172A,-1,0,0,0,100,100,0.4,0,3,10,0,8,${marginH},${marginH},${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: 0,${formatAssTime(0.2)},${formatAssTime(Math.max(1.5, dur - 0.15))},Headline,,0,0,0,,{\\fad(260,220)}${wrapped}`,
    '',
  ].join('\r\n');

  const tempDir = store.getMediaDir('temp');
  const assFileName = `headline_${outputId.replace(/[^a-zA-Z0-9_-]/g, '')}_${Date.now()}.ass`;
  const assFullPath = path.join(tempDir, assFileName);
  const outPath = path.join(store.getMediaDir('videos'), `${outputId}_txt_${Date.now()}.mp4`);

  fs.writeFileSync(assFullPath, `\uFEFF${assLines}`, 'utf-8');
  try {
    // Run FFmpeg with cwd=tempDir + bare ASCII filename so libass never trips on Windows drive colons or non-ASCII paths!
    await execFileAsync(
      tools.ffmpegPath,
      [
        '-y',
        '-i',
        sourceVideoPath,
        '-vf',
        `ass=${assFileName}`,
        '-map',
        '0:v:0',
        '-map',
        '0:a?',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '20',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'copy',
        '-movflags',
        '+faststart',
        outPath,
      ],
      { cwd: tempDir, windowsHide: true, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 },
    );

    if (fs.existsSync(outPath) && fs.statSync(outPath).size >= 15_000) {
      const info = await probeVideo(store, outPath);
      return { filePath: outPath, info };
    }
  } catch (err) {
    console.warn('[SellClip Media] burnDisplayTextOverlay skipped:', err instanceof Error ? err.message : String(err));
  } finally {
    try {
      if (fs.existsSync(assFullPath)) fs.unlinkSync(assFullPath);
    } catch {
      // ignore
    }
  }
  return null;
}

/**
 * Renders an edited video with trim, speed, optional Canvas-rendered subtitle/hook PNG overlays,
 * and mixed synthesized SFX cues via pure FFmpeg (no proprietary Remotion license required!).
 */
export async function renderEditedVideo(
  store: StudioStore,
  sourceVideoPath: string,
  videoId: string,
  spec: EditSpec,
  timedOverlays: Array<{ pngPath: string; startSec: number; endSec: number }>,
  zoomMoments: Array<{ startSec: number; endSec: number; scale?: number }> = [],
): Promise<{ filePath: string; posterPath: string | null; info: VideoProbeInfo }> {
  const tools = await inspectSystemTools(store);
  if (!tools.ffmpegPath) {
    throw new Error('FFmpeg not found. Configure FFmpeg in Settings to render edits.');
  }

  // Probe whether source clip already has an audio track so SFX mixes cleanly with spoken dialogue
  let hasSourceAudio = false;
  if (tools.ffprobePath) {
    try {
      const { stdout } = await execFileAsync(
        tools.ffprobePath,
        ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', sourceVideoPath],
        { windowsHide: true },
      );
      hasSourceAudio = stdout.trim().length > 0;
    } catch {
      hasSourceAudio = false;
    }
  }

  const outPath = path.join(store.getMediaDir('videos'), `${videoId}_edit_${Date.now()}.mp4`);
  const speed = Math.max(0.5, Math.min(2.0, spec.playbackSpeed || 1));
  const trimStart = Math.max(0, spec.trimStartSec || 0);
  const trimEnd = spec.trimEndSec > trimStart ? spec.trimEndSec : 0;

  const inputs: string[] = [];
  if (trimStart > 0) {
    inputs.push('-ss', trimStart.toFixed(3));
  }
  if (trimEnd > 0) {
    inputs.push('-to', trimEnd.toFixed(3));
  }
  inputs.push('-i', sourceVideoPath);

  const filters: string[] = [];
  let vLabel = '[0:v]';
  let baseAudioLabel = hasSourceAudio ? '[0:a]' : '';
  const mapSourceTime = (t: number): number => Math.max(0, (t - trimStart) / speed);
  const clipMaxSourceTime = trimEnd > trimStart ? trimEnd : Number.POSITIVE_INFINITY;

  if (Math.abs(speed - 1) > 0.01) {
    filters.push(`${vLabel}setpts=${(1 / speed).toFixed(4)}*PTS[vspd]`);
    vLabel = '[vspd]';
    if (hasSourceAudio) {
      // Build chained atempo filters (each stage supports 0.5..2.0 cleanly) so voice stays 100% synced with sped/slowed video!
      const atempoStages: string[] = [];
      let rem = speed;
      while (rem > 2.0) {
        atempoStages.push('atempo=2.0');
        rem /= 2.0;
      }
      while (rem < 0.5) {
        atempoStages.push('atempo=0.5');
        rem /= 0.5;
      }
      atempoStages.push(`atempo=${rem.toFixed(4)}`);
      filters.push(`[0:a]${atempoStages.join(',')}[aspd]`);
      baseAudioLabel = '[aspd]';
    }
  }

  // Real Punch-In Zoom moments (remapped into trimmed & speed-adjusted timeline!)
  const validZooms = (zoomMoments || [])
    .filter((z) => z.endSec > trimStart && z.startSec < clipMaxSourceTime && z.endSec > z.startSec + 0.2)
    .map((z) => ({
      startSec: mapSourceTime(Math.max(trimStart, z.startSec)),
      endSec: mapSourceTime(Math.min(clipMaxSourceTime, z.endSec)),
      scale: z.scale,
    }))
    .filter((z) => z.endSec > z.startSec + 0.15)
    .slice(0, 4);
  if (validZooms.length > 0) {
    const scaleFactor = Math.max(1.06, Math.min(1.22, validZooms[0].scale || 1.12)).toFixed(2);
    const enableExpr = validZooms
      .map((z) => `between(t,${Math.max(0, z.startSec).toFixed(2)},${z.endSec.toFixed(2)})`)
      .join('+');
    filters.push(`${vLabel}split=2[vzbase][vzsrc]`);
    filters.push(
      `[vzsrc]scale=trunc(iw*${scaleFactor}/2)*2:trunc(ih*${scaleFactor}/2)*2,crop=iw/${scaleFactor}:ih/${scaleFactor}:(iw-ow)/2:(ih-oh)/2[vzoomed]`,
    );
    filters.push(`[vzbase][vzoomed]overlay=0:0:enable='${enableExpr}'[vzout]`);
    vLabel = '[vzout]';
  }

  let inputIdx = 1;
  for (let i = 0; i < timedOverlays.length; i++) {
    const ov = timedOverlays[i];
    if (!fs.existsSync(ov.pngPath)) continue;
    if (ov.endSec <= trimStart || ov.startSec >= clipMaxSourceTime) continue;
    const mappedStart = mapSourceTime(Math.max(trimStart, ov.startSec));
    const mappedEnd = mapSourceTime(Math.min(clipMaxSourceTime, ov.endSec));
    if (mappedEnd <= mappedStart + 0.08) continue;
    inputs.push('-i', ov.pngPath);
    const nextLabel = `[vov${i}]`;
    const s = mappedStart.toFixed(2);
    const e = Math.max(mappedStart + 0.15, mappedEnd).toFixed(2);
    filters.push(
      `${vLabel}[${inputIdx}:v]overlay=0:0:enable='between(t,${s},${e})'${nextLabel}`,
    );
    vLabel = nextLabel;
    inputIdx++;
  }

  // Mix SFX cues onto original spoken audio (remapped for trimStart & playbackSpeed!)
  const validSfx = (spec.sfxCues || [])
    .filter((c) => c.timeSec >= trimStart && c.timeSec <= clipMaxSourceTime)
    .slice(0, 12);
  let audioMap = baseAudioLabel || '0:a?';

  if (validSfx.length > 0) {
    const sfxLabels: string[] = [];
    if (hasSourceAudio && baseAudioLabel) {
      sfxLabels.push(baseAudioLabel);
    } else {
      inputs.push('-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo');
      const nullAudioIdx = inputIdx++;
      sfxLabels.push(`[${nullAudioIdx}:a]`);
    }

    for (let i = 0; i < validSfx.length; i++) {
      const cue = validSfx[i];
      const wavPath = ensureSynthesizedSfx(store, cue.type);
      inputs.push('-i', wavPath);
      const delayMs = Math.max(0, Math.round(mapSourceTime(cue.timeSec) * 1000));
      const vol = Math.max(0.1, Math.min(1, cue.volume ?? 0.65)).toFixed(2);
      const lbl = `[sfx${i}]`;
      filters.push(`[${inputIdx}:a]adelay=${delayMs}|${delayMs},volume=${vol}${lbl}`);
      sfxLabels.push(lbl);
      inputIdx++;
    }

    filters.push(
      `${sfxLabels.join('')}amix=inputs=${sfxLabels.length}:duration=first:dropout_transition=0:normalize=0[amixout]`,
    );
    audioMap = '[amixout]';
  }

  const args = ['-y', ...inputs];
  if (filters.length > 0) {
    args.push('-filter_complex', filters.join(';'));
  }
  args.push(
    '-map',
    vLabel === '[0:v]' ? '0:v' : vLabel,
    '-map',
    audioMap,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-shortest',
    '-movflags',
    '+faststart',
    outPath,
  );

  await runFfmpeg(tools.ffmpegPath, args);
  const info = await probeVideo(store, outPath);
  const posterPath = await extractPosterFrame(store, outPath, videoId);
  return { filePath: outPath, posterPath, info };
}

/**
 * Extracts the final crisp frame of a generated video clip as a high-quality JPEG
 * so the next continuous clip (Part 2/2) can seamlessly continue from the exact ending frame.
 */
export async function extractLastFrame(
  store: StudioStore,
  videoPath: string,
  prefix = 'lastframe',
): Promise<string | null> {
  const tools = await inspectSystemTools(store);
  if (!tools.ffmpegPath || !videoPath || !fs.existsSync(videoPath)) return null;

  const outJpg = path.join(
    store.getMediaDir('temp'),
    `${prefix.replace(/[^a-zA-Z0-9_-]/g, '')}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.jpg`,
  );

  for (const offset of ['-0.12', '-0.45']) {
    try {
      await runFfmpeg(tools.ffmpegPath, [
        '-y',
        '-sseof',
        offset,
        '-i',
        videoPath,
        '-frames:v',
        '1',
        '-q:v',
        '2',
        outJpg,
      ]);
      if (fs.existsSync(outJpg) && fs.statSync(outJpg).size > 2000) {
        return outJpg;
      }
    } catch {
      // try slightly earlier offset
    }
  }
  return null;
}

/**
 * Seamlessly normalizes and concatenates 2+ continuous video clips (e.g. 2 × 10s -> 1 × ~20s MP4)
 * via FFmpeg filter_complex concat, aligning resolution, 30fps, yuv420p, and 44.1kHz stereo AAC audio
 * (automatically padding silence if any single clip lacks an audio track so concat never fails!).
 */
export async function concatVideoClips(
  store: StudioStore,
  clipPaths: string[],
  outputId: string,
): Promise<{ filePath: string; info: VideoProbeInfo }> {
  const validClips = clipPaths.filter((p) => Boolean(p) && fs.existsSync(p) && fs.statSync(p).size >= 15_000);
  if (validClips.length === 0) {
    throw new Error('ไม่พบไฟล์คลิปวิดีโอสำหรับนำมาต่อรวมกัน');
  }
  if (validClips.length === 1) {
    const info = await probeVideo(store, validClips[0]);
    return { filePath: validClips[0], info };
  }

  const tools = await inspectSystemTools(store);
  if (!tools.ffmpegPath) {
    throw new Error('ไม่พบ FFmpeg สำหรับรวมคลิปวิดีโอต่อเนื่อง กรุณาตรวจสอบการตั้งค่า FFmpeg');
  }

  const probeHasAudio = async (filePath: string): Promise<boolean> => {
    if (!tools.ffprobePath) return false;
    try {
      const { stdout } = await execFileAsync(
        tools.ffprobePath,
        ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', filePath],
        { windowsHide: true, timeout: 15_000 },
      );
      return stdout.trim().length > 0;
    } catch {
      return false;
    }
  };

  const clipMeta = await Promise.all(
    validClips.map(async (filePath) => ({
      filePath,
      info: await probeVideo(store, filePath),
      hasAudio: await probeHasAudio(filePath),
    })),
  );

  const firstW = clipMeta[0].info.width || 720;
  const firstH = clipMeta[0].info.height || 1280;
  const targetW = Math.max(2, Math.floor(firstW / 2) * 2);
  const targetH = Math.max(2, Math.floor(firstH / 2) * 2);
  const anyHasAudio = clipMeta.some((m) => m.hasAudio);

  const inputs: string[] = [];
  for (const m of clipMeta) {
    inputs.push('-i', m.filePath);
  }

  const filters: string[] = [];
  const concatInputs: string[] = [];
  let nextInputIdx = clipMeta.length;

  for (let i = 0; i < clipMeta.length; i++) {
    const m = clipMeta[i];
    filters.push(
      `[${i}:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:black,fps=30,setsar=1,format=yuv420p,setpts=PTS-STARTPTS[v${i}]`,
    );
    if (anyHasAudio) {
      if (m.hasAudio) {
        filters.push(
          `[${i}:a]aformat=sample_rates=44100:channel_layouts=stereo,aresample=async=1:first_pts=0,asetpts=PTS-STARTPTS[a${i}]`,
        );
      } else {
        const dur = Math.max(1, m.info.durationSec || 10).toFixed(2);
        inputs.push('-f', 'lavfi', '-t', dur, '-i', 'anullsrc=r=44100:cl=stereo');
        filters.push(`[${nextInputIdx}:a]asetpts=PTS-STARTPTS[a${i}]`);
        nextInputIdx++;
      }
      concatInputs.push(`[v${i}][a${i}]`);
    } else {
      concatInputs.push(`[v${i}]`);
    }
  }

  const outPath = path.join(
    store.getMediaDir('videos'),
    `${outputId.replace(/[^a-zA-Z0-9_-]/g, '')}_merged_${Date.now()}.mp4`,
  );

  const args: string[] = ['-y', ...inputs];
  if (anyHasAudio) {
    filters.push(`${concatInputs.join('')}concat=n=${clipMeta.length}:v=1:a=1[vout][aout]`);
    args.push(
      '-filter_complex',
      filters.join(';'),
      '-map',
      '[vout]',
      '-map',
      '[aout]',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      outPath,
    );
  } else {
    filters.push(`${concatInputs.join('')}concat=n=${clipMeta.length}:v=1:a=0[vout]`);
    args.push(
      '-filter_complex',
      filters.join(';'),
      '-map',
      '[vout]',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      outPath,
    );
  }

  await runFfmpeg(tools.ffmpegPath, args);
  if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 25_000) {
    throw new Error('รวมคลิปวิดีโอด้วย FFmpeg ไม่สำเร็จ (ไฟล์ผลลัพธ์ว่างหรือเสียหาย)');
  }
  const info = await probeVideo(store, outPath);
  return { filePath: outPath, info };
}
