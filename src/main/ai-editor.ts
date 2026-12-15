import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { EditSpec, ProductItem, SfxCue, SubtitleCue, VideoItem } from '@shared/types';
import { extractCleanProductName, extractCleanSellingPoint } from '@shared/prompt-templates';
import type { StudioStore } from './store';
import { inspectSystemTools } from './media';

const execFileAsync = promisify(execFile);

export interface AiCalloutBadge {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
  bgColor: string;
  textColor: string;
  position: 'top' | 'upper' | 'lower';
}

export interface AiZoomMoment {
  startSec: number;
  endSec: number;
  scale: number;
}

export interface AiEditPlan {
  usedOpenRouter: boolean;
  model: string;
  hasSpeech: boolean;
  transcript: string;
  coverTitle: string;
  coverCta: string;
  callouts: AiCalloutBadge[];
  zoomMoments: AiZoomMoment[];
  spec: EditSpec;
}

async function detectAudioPeakDb(ffmpegPath: string, videoPath: string): Promise<number> {
  try {
    const { stderr } = await execFileAsync(
      ffmpegPath,
      ['-i', videoPath, '-af', 'volumedetect', '-vn', '-sn', '-dn', '-f', 'null', '-'],
      { windowsHide: true, timeout: 25_000, maxBuffer: 8 * 1024 * 1024 },
    );
    const m = stderr.match(/max_volume:\s*(-?[\d.]+)\s*dB/i);
    return m ? Number(m[1]) : -91;
  } catch (err) {
    const msg = err && typeof err === 'object' && 'stderr' in err ? String((err as { stderr?: string }).stderr || '') : '';
    const m = msg.match(/max_volume:\s*(-?[\d.]+)\s*dB/i);
    return m ? Number(m[1]) : -91;
  }
}

async function extractAudioMp3Base64(
  ffmpegPath: string,
  tempDir: string,
  videoPath: string,
): Promise<string | null> {
  const outMp3 = path.join(tempDir, `ai_aud_${Date.now()}.mp3`);
  try {
    await execFileAsync(
      ffmpegPath,
      ['-y', '-i', videoPath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', '-t', '45', outMp3],
      { windowsHide: true, timeout: 30_000 },
    );
    if (!fs.existsSync(outMp3)) return null;
    const buf = fs.readFileSync(outMp3);
    fs.unlinkSync(outMp3);
    if (buf.byteLength < 1000 || buf.byteLength > 4_000_000) return null;
    return buf.toString('base64');
  } catch {
    try {
      if (fs.existsSync(outMp3)) fs.unlinkSync(outMp3);
    } catch {
      // ignore
    }
    return null;
  }
}

async function extractKeyframesBase64(
  ffmpegPath: string,
  tempDir: string,
  videoPath: string,
  durationSec: number,
): Promise<string[]> {
  const dur = Math.max(2, durationSec || 8);
  const stamps = [0.15, 0.4, 0.65, 0.88].map((r) => Math.max(0.1, Number((dur * r).toFixed(2))));
  const out: string[] = [];

  for (let i = 0; i < stamps.length; i++) {
    const framePath = path.join(tempDir, `ai_kf_${Date.now()}_${i}.jpg`);
    try {
      await execFileAsync(
        ffmpegPath,
        [
          '-y',
          '-ss',
          String(stamps[i]),
          '-i',
          videoPath,
          '-frames:v',
          '1',
          '-vf',
          'scale=360:-2',
          '-q:v',
          '6',
          framePath,
        ],
        { windowsHide: true, timeout: 15_000 },
      );
      if (fs.existsSync(framePath)) {
        const b64 = fs.readFileSync(framePath).toString('base64');
        out.push(`data:image/jpeg;base64,${b64}`);
        fs.unlinkSync(framePath);
      }
    } catch {
      try {
        if (fs.existsSync(framePath)) fs.unlinkSync(framePath);
      } catch {
        // ignore
      }
    }
  }
  return out;
}

function buildSmartFallbackPlan(
  video: VideoItem,
  product: ProductItem | null,
  preferredFont: string,
  hasSpeech: boolean,
): AiEditPlan {
  const dur = Math.max(4, video.durationSec || 8);
  const seg = Math.max(1.4, Number((dur / 3).toFixed(1)));
  const titleShort = product ? extractCleanProductName(product, 24) : (video.title || 'ของดีต้องมี').slice(0, 24);
  const pt1 = extractCleanSellingPoint(product, 0).slice(0, 28);
  const pt2 = extractCleanSellingPoint(product, 1).slice(0, 28);

  const font = preferredFont && preferredFont !== 'auto' ? preferredFont : 'Kanit';
  const subtitles: SubtitleCue[] = [
    { id: 'c1', startSec: 0.4, endSec: seg, text: `${titleShort} ตัวนี้ดีจริง!` },
    { id: 'c2', startSec: Number((seg + 0.1).toFixed(1)), endSec: Number(Math.min(dur - 0.6, seg * 2).toFixed(1)), text: pt1 },
    { id: 'c3', startSec: Number(Math.min(dur - 2, seg * 2 + 0.1).toFixed(1)), endSec: dur, text: 'กดตะกร้าซ้ายล่างดูโปรได้เลย!' },
  ];
  const callouts: AiCalloutBadge[] = [
    {
      id: 'co1',
      startSec: 0.5,
      endSec: Math.min(dur, 3.0),
      text: pt1,
      bgColor: '#06b6d4',
      textColor: '#ffffff',
      position: 'upper',
    },
    {
      id: 'co2',
      startSec: Math.max(2.6, Number((dur * 0.42).toFixed(1))),
      endSec: Math.min(dur, Number((dur * 0.72).toFixed(1))),
      text: pt2,
      bgColor: '#fef3c7',
      textColor: '#1e293b',
      position: 'top',
    },
    {
      id: 'co3',
      startSec: Math.max(3.5, Number((dur - 2.3).toFixed(1))),
      endSec: dur,
      text: 'กดตะกร้าดูได้เลย 🛒',
      bgColor: '#ea580c',
      textColor: '#ffffff',
      position: 'lower',
    },
  ];
  const zoomMoments: AiZoomMoment[] = [
    { startSec: Number((dur * 0.28).toFixed(1)), endSec: Number((dur * 0.52).toFixed(1)), scale: 1.12 },
  ];
  const sfxCues: SfxCue[] = [
    { id: 's1', timeSec: 0.1, type: 'whoosh', volume: 0.65 },
    { id: 's2', timeSec: callouts[0].startSec, type: 'pop', volume: 0.7 },
    { id: 's3', timeSec: callouts[2].startSec, type: 'ding', volume: 0.65 },
  ];

  return {
    usedOpenRouter: false,
    model: 'template-fallback',
    hasSpeech,
    transcript: '',
    coverTitle: titleShort,
    coverCta: 'กดปุ่มดูรายละเอียดได้เลย',
    callouts,
    zoomMoments,
    spec: {
      hookBanner: titleShort,
      hookDurationSec: Math.min(2.4, dur),
      subtitleFont: font,
      subtitleSize: 40,
      subtitleColor: '#ffffff',
      subtitleAccentColor: '#2dd4bf',
      subtitlePosition: 'bottom',
      subtitles,
      sfxCues,
      trimStartSec: 0,
      trimEndSec: dur,
      playbackSpeed: 1,
      watermarkId: null,
    },
  };
}

/**
 * Clean-room Multimodal AI Video Edit Planner powered by FFmpeg + OpenRouter API:
 * 1. Detects whether clip has spoken audio (peak dB check avoids hallucinating speech on silent clips)
 * 2. Extracts 16kHz mono MP3 audio + 4 representative JPEG keyframes
 * 3. Calls OpenRouter (`google/gemini-2.5-flash`) with audio + keyframes to transcribe Thai speech
 *    and design timed subtitles, selling-point callout badges, punch-in zoom moments, SFX, cover title, and Thai font/colors.
 */
export async function planAiVideoEdit(
  store: StudioStore,
  options: {
    video: VideoItem;
    product: ProductItem | null;
    preferredFont?: string;
    openRouterApiKey?: string;
  },
): Promise<AiEditPlan> {
  const { video, product, preferredFont = 'auto' } = options;
  const tools = await inspectSystemTools(store);
  const settings = store.getState().settings;
  const orCfg = settings.llm.providers.openrouter;
  const apiKey = (options.openRouterApiKey || orCfg?.apiKey || '').trim();
  const baseUrl = (orCfg?.baseUrl || 'https://openrouter.ai/api/v1').replace(/\/$/, '');
  const model = 'google/gemini-2.5-flash';

  let hasSpeech = false;
  let audioB64: string | null = null;
  let frames: string[] = [];

  if (tools.ffmpegPath && fs.existsSync(video.filePath)) {
    const tempDir = store.getMediaDir('temp');
    const peakDb = await detectAudioPeakDb(tools.ffmpegPath, video.filePath);
    hasSpeech = peakDb > -45;
    if (hasSpeech) {
      audioB64 = await extractAudioMp3Base64(tools.ffmpegPath, tempDir, video.filePath);
    }
    frames = await extractKeyframesBase64(tools.ffmpegPath, tempDir, video.filePath, video.durationSec);
  }

  const fallback = buildSmartFallbackPlan(video, product, preferredFont, hasSpeech);
  if (!apiKey) {
    return fallback;
  }

  try {
    const dur = Math.max(3, Number((video.durationSec || 8).toFixed(1)));
    const allowedFonts = [
      'Kanit',
      'Prompt',
      'Mitr',
      'Itim',
      'Mali',
      'Chakra Petch',
      'Sriracha',
      'IBM Plex Sans Thai',
      'Sarabun',
    ];

    const instruction = [
      'You are an expert Thai short-form affiliate video editor (TikTok / Shopee Video / Reels).',
      `Video duration: ${dur} seconds.`,
      product
        ? `Product: ${product.name} | Price: ${product.price} THB | Category: ${product.category} | Selling Points: ${(product.sellingPoints || []).join(', ')}`
        : `Video title: ${video.title}`,
      hasSpeech
        ? 'An audio track is attached. Transcribe the exact Thai spoken speech with accurate timestamps (startSec, endSec) into short punchy subtitle chunks (3-7 Thai words per cue).'
        : 'This clip is silent (no speech). Create short engaging Thai caption beats describing what is shown in the frames.',
      `Choose the best Thai font from [${allowedFonts.join(', ')}]${preferredFont !== 'auto' ? ` (user prefers "${preferredFont}")` : ''}.`,
      'Return ONLY valid JSON matching this exact schema (no markdown fences):',
      JSON.stringify({
        transcript: 'full Thai transcript or empty string',
        coverTitle: 'Bold 2-line Thai cover headline (max 28 chars)',
        coverCta: 'Short bright button pill text (max 20 chars)',
        subtitleFont: 'Kanit',
        subtitleColor: '#ffffff',
        subtitleAccentColor: '#2dd4bf',
        subtitles: [{ startSec: 0.4, endSec: 2.5, text: 'ข้อความซับภาษาไทยสั้นกระชับ' }],
        callouts: [
          {
            startSec: 1.0,
            endSec: 3.2,
            text: 'ป้ายจุดขายสั้นๆ เช่น โครงเสริม 8 ก้าน',
            bgColor: '#06b6d4',
            textColor: '#ffffff',
            position: 'upper',
          },
          {
            startSec: 5.5,
            endSec: 8.0,
            text: 'กดตะกร้าดูได้เลย',
            bgColor: '#ea580c',
            textColor: '#ffffff',
            position: 'lower',
          },
        ],
        zoomMoments: [{ startSec: 2.2, endSec: 4.0, scale: 1.12 }],
        sfxCues: [
          { timeSec: 0.1, type: 'whoosh', volume: 0.65 },
          { timeSec: 1.0, type: 'pop', volume: 0.7 },
          { timeSec: 5.5, type: 'ding', volume: 0.65 },
        ],
      }),
    ].join('\n');

    const contentParts: Array<Record<string, unknown>> = [{ type: 'text', text: instruction }];
    for (const imgUrl of frames) {
      contentParts.push({ type: 'image_url', image_url: { url: imgUrl } });
    }
    if (audioB64) {
      contentParts.push({
        type: 'input_audio',
        input_audio: { data: audioB64, format: 'mp3' },
      });
    }

    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': 'https://sellclip-studio.vercel.app',
        'X-Title': 'SellClip Studio AI Editor',
      },
      body: JSON.stringify({
        model,
        temperature: 0.35,
        messages: [{ role: 'user', content: contentParts }],
      }),
      signal: AbortSignal.timeout(45_000),
    });

    if (!resp.ok) {
      throw new Error(`OpenRouter HTTP ${resp.status}`);
    }
    const payload = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawText = payload.choices?.[0]?.message?.content || '';
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return fallback;

    const parsed = JSON.parse(jsonMatch[0]) as {
      transcript?: string;
      coverTitle?: string;
      coverCta?: string;
      subtitleFont?: string;
      subtitleColor?: string;
      subtitleAccentColor?: string;
      subtitles?: Array<{ startSec?: number; endSec?: number; text?: string }>;
      callouts?: Array<{
        startSec?: number;
        endSec?: number;
        text?: string;
        bgColor?: string;
        textColor?: string;
        position?: 'top' | 'upper' | 'lower';
      }>;
      zoomMoments?: Array<{ startSec?: number; endSec?: number; scale?: number }>;
      sfxCues?: Array<{ timeSec?: number; type?: SfxCue['type']; volume?: number }>;
    };

    const chosenFont =
      preferredFont && preferredFont !== 'auto'
        ? preferredFont
        : allowedFonts.includes(parsed.subtitleFont || '')
          ? parsed.subtitleFont!
          : 'Kanit';

    const subtitles: SubtitleCue[] = (parsed.subtitles || [])
      .filter((s) => s?.text?.trim())
      .map((s, idx) => ({
        id: `ai_sub_${idx + 1}`,
        startSec: Math.max(0, Math.min(dur - 0.3, Number(s.startSec ?? idx * 2))),
        endSec: Math.max(0.4, Math.min(dur, Number(s.endSec ?? idx * 2 + 2))),
        text: String(s.text).trim(),
      }));

    const callouts: AiCalloutBadge[] = (parsed.callouts || [])
      .filter((c) => c?.text?.trim())
      .slice(0, 5)
      .map((c, idx) => ({
        id: `ai_co_${idx + 1}`,
        startSec: Math.max(0.3, Math.min(dur - 0.3, Number(c.startSec ?? 1 + idx * 2))),
        endSec: Math.max(0.6, Math.min(dur, Number(c.endSec ?? 3 + idx * 2))),
        text: String(c.text).trim(),
        bgColor: c.bgColor || (idx % 2 === 0 ? '#06b6d4' : '#ea580c'),
        textColor: c.textColor || '#ffffff',
        position: c.position === 'top' || c.position === 'lower' ? c.position : 'upper',
      }));

    const zoomMoments: AiZoomMoment[] = (parsed.zoomMoments || [])
      .slice(0, 3)
      .map((z) => ({
        startSec: Math.max(0.4, Math.min(dur - 0.5, Number(z.startSec ?? 2))),
        endSec: Math.max(0.8, Math.min(dur, Number(z.endSec ?? 3.8))),
        scale: Math.max(1.06, Math.min(1.22, Number(z.scale ?? 1.12))),
      }));

    const validSfxTypes = new Set<SfxCue['type']>(['click', 'pop', 'ding', 'whoosh', 'riser']);
    const sfxCues: SfxCue[] = (parsed.sfxCues || [])
      .filter((s) => s && validSfxTypes.has(s.type as SfxCue['type']))
      .slice(0, 8)
      .map((s, idx) => ({
        id: `ai_sfx_${idx + 1}`,
        timeSec: Math.max(0.05, Math.min(dur - 0.1, Number(s.timeSec ?? 0.2))),
        type: s.type!,
        volume: Math.max(0.2, Math.min(0.95, Number(s.volume ?? 0.65))),
      }));

    return {
      usedOpenRouter: true,
      model,
      hasSpeech,
      transcript: String(parsed.transcript || ''),
      coverTitle: String(parsed.coverTitle || fallback.coverTitle),
      coverCta: String(parsed.coverCta || fallback.coverCta),
      callouts: callouts.length ? callouts : fallback.callouts,
      zoomMoments: zoomMoments.length ? zoomMoments : fallback.zoomMoments,
      spec: {
        ...fallback.spec,
        hookBanner: String(parsed.coverTitle || fallback.spec.hookBanner),
        subtitleFont: chosenFont,
        subtitleColor: parsed.subtitleColor || '#ffffff',
        subtitleAccentColor: parsed.subtitleAccentColor || '#2dd4bf',
        subtitles: subtitles.length ? subtitles : fallback.spec.subtitles,
        sfxCues: sfxCues.length ? sfxCues : fallback.spec.sfxCues,
      },
    };
  } catch {
    return fallback;
  }
}
