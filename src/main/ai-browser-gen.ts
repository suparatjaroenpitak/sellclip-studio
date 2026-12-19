import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ImageGenerationEngine, PlatformId, VideoItem } from '@shared/types';
import { newId, type StudioStore } from './store';
import { inspectSystemTools, extractPosterFrame, extractLastFrame, concatVideoClips, probeVideo } from './media';
import { sanitizeForAiMediaPrompt } from './llm';
import { PLATFORM_LOGIN_URLS } from './sessions';

const execFileAsync = promisify(execFile);

export interface BrowserGenRequest {
  jobId: string;
  productId?: string | null;
  imageEngine: ImageGenerationEngine;
  videoEngine: 'meta_ai' | 'google_flow';
  imageAccountId: string | null;
  videoAccountId: string | null;
  aspectRatio: '9:16' | '16:9' | '1:1';
  durationSec: number;
  sceneCount?: number;
  sceneDurationSec?: number;
  timeoutMinutes: number;
  noLaugh: boolean;
  imagePrompt: string;
  videoPrompt: string;
  displayText?: string;
  allowAiTextOverlay?: boolean;
  presenterImageRef: string | null;
  productImageRef: string | null;
  isCancelled: () => boolean;
  onProgress: (step: 1 | 2 | 3 | 4, progress: number, stageMessage: string, generatedImagePath?: string) => void;
}

export interface BrowserGenResult {
  videoFilePath: string;
  generatedImagePath: string | null;
  mergedClipCount?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const activeBrowserJobClosers = new Map<string, () => void>();

/**
 * Immediately destroys the live BrowserWindow of a running or stalled AI generation job
 * so `generations.cancel` / Automation stop / watchdog unblocks `browserGenChain` in <200ms!
 */
export function abortAiBrowserJob(jobId: string): void {
  const closeFn = activeBrowserJobClosers.get(jobId);
  if (closeFn) {
    activeBrowserJobClosers.delete(jobId);
    try {
      closeFn();
    } catch {
      // ignore
    }
  }
}

function safeFocusWindow(win: import('electron').BrowserWindow | null): boolean {
  if (!win || win.isDestroyed() || win.webContents?.isDestroyed()) return false;
  try {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return true;
  } catch {
    return false;
  }
}

/**
 * Deadlock-proof wrapper around `win.webContents.executeJavaScript`:
 * races against BOTH a hard timeout AND window `'closed'` event so a hung renderer or
 * closed window NEVER freezes `browserGenChain` or throws raw `"Object has been destroyed"`!
 */
async function safeEval<T>(
  win: import('electron').BrowserWindow | null,
  code: string,
  timeoutMs = 12_000,
  fallback: T,
): Promise<T> {
  if (!win || win.isDestroyed() || win.webContents?.isDestroyed()) return fallback;
  return new Promise<T>((resolve) => {
    let settled = false;
    const done = (val: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        win.removeListener('closed', onClosed);
      } catch {
        // ignore
      }
      resolve(val);
    };
    const onClosed = () => done(fallback);
    win.once('closed', onClosed);
    const timer = setTimeout(() => done(fallback), timeoutMs);
    try {
      win.webContents
        .executeJavaScript(code, true)
        .then((res) => done(res as T))
        .catch(() => done(fallback));
    } catch {
      done(fallback);
    }
  });
}

async function safeCdp<T>(
  dbg: import('electron').Debugger,
  method: string,
  params?: Record<string, unknown>,
  timeoutMs = 8_000,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    dbg
      .sendCommand(method, params)
      .then((res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res as T);
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function convertToStandardJpgIfNeeded(
  store: StudioStore,
  filePath: string,
): Promise<string> {
  const ext = path.extname(filePath).toLowerCase();
  // Electron nativeImage.createFromPath() on Windows fails silently on .webp/.avif!
  // Convert any non-jpg/png (e.g., Shopee CDN .webp) to crisp standard .jpg via FFmpeg.
  if (ext === '.jpg' || ext === '.jpeg' || ext === '.png') {
    // Also verify file header isn't actually RIFF/WEBP saved with a .jpg extension!
    try {
      const head = Buffer.alloc(12);
      const fd = fs.openSync(filePath, 'r');
      fs.readSync(fd, head, 0, 12, 0);
      fs.closeSync(fd);
      const isWebpMagic =
        head.subarray(0, 4).toString('ascii') === 'RIFF' &&
        head.subarray(8, 12).toString('ascii') === 'WEBP';
      if (!isWebpMagic) return filePath;
    } catch {
      return filePath;
    }
  }

  const tools = await inspectSystemTools(store);
  if (!tools.ffmpegPath) return filePath;
  const outJpg = path.join(store.getMediaDir('temp'), `ref_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.jpg`);
  try {
    await execFileAsync(tools.ffmpegPath, ['-y', '-i', filePath, '-frames:v', '1', '-q:v', '2', outJpg], {
      windowsHide: true,
      timeout: 15_000,
    });
    if (fs.existsSync(outJpg) && fs.statSync(outJpg).size > 500) {
      return outJpg;
    }
  } catch {
    // fall back to original file
  }
  return filePath;
}

async function ensureLocalImageFile(
  store: StudioStore,
  sess: import('electron').Session,
  ref: string | null,
  prefix: string,
): Promise<string | null> {
  if (!ref) return null;
  if (fs.existsSync(ref)) return convertToStandardJpgIfNeeded(store, ref);
  if (ref.startsWith('data:image/')) {
    const saved = store.saveDataUrlToMedia(ref, 'temp', prefix);
    return convertToStandardJpgIfNeeded(store, saved);
  }
  if (/^https?:\/\//i.test(ref)) {
    try {
      const resp = await sess.fetch(ref, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!resp.ok) return null;
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.byteLength < 500) return null;
      const saved = store.saveBufferToMedia(buf, 'temp', ext, prefix);
      return convertToStandardJpgIfNeeded(store, saved);
    } catch {
      return null;
    }
  }
  return null;
}

function makeHudScript(stageTitle: string, detail: string, mode: 'image' | 'video'): string {
  const btnText = mode === 'image' ? '📥 ใช้ภาพล่าสุดนี้' : '🎬 ดึงวิดีโอล่าสุดเข้าคลัง';
  const actionTag = mode === 'image' ? 'USE_LATEST_IMAGE' : 'USE_LATEST_VIDEO';
  return `(() => {
    let hud = document.getElementById('sellclip-ai-hud');
    if (!hud && document.body) {
      hud = document.createElement('div');
      hud.id = 'sellclip-ai-hud';
      hud.style.cssText = [
        'position:fixed',
        'top:10px',
        'left:50%',
        'transform:translateX(-50%)',
        'z-index:2147483647',
        'display:flex',
        'align-items:center',
        'gap:10px',
        'padding:8px 14px',
        'border-radius:999px',
        'background:rgba(15,23,42,0.94)',
        'color:#f8fafc',
        'border:1px solid rgba(20,184,166,0.6)',
        'box-shadow:0 10px 30px rgba(0,0,0,0.35)',
        'font-family:system-ui,-apple-system,sans-serif',
        'font-size:12px',
        'max-width:94vw',
        'backdrop-filter:blur(8px)',
      ].join(';');
      document.body.appendChild(hud);
    }
    if (!hud) return;
    hud.innerHTML =
      '<span style="width:8px;height:8px;border-radius:999px;background:#14b8a6;flex:none"></span>' +
      '<span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:54vw"><b>' +
      ${JSON.stringify(stageTitle)} + '</b> — ' + ${JSON.stringify(detail)} +
      '</span>' +
      '<button id="sellclip-hud-action" style="cursor:pointer;border:none;border-radius:999px;padding:5px 12px;background:#0d9488;color:#fff;font-weight:700;font-size:12px;white-space:nowrap">' +
      ${JSON.stringify(btnText)} +
      '</button>';
    const btn = document.getElementById('sellclip-hud-action');
    if (btn) {
      btn.onclick = () => console.log('__SELLCLIP_GEN_ACTION__:' + ${JSON.stringify(actionTag)});
    }
  })();`;
}

async function waitForComposerReady(
  win: import('electron').BrowserWindow,
  provider: 'meta_ai' | 'google_flow',
  isCancelled: () => boolean,
  maxWaitMs = 180_000,
): Promise<boolean> {
  const started = Date.now();
  let tick = 0;
  while (Date.now() - started < maxWaitMs) {
    if (isCancelled() || win.isDestroyed()) return false;
    tick++;
    try {
      const ready = await safeEval<boolean>(
        win,
        `(() => {
          const selectors = [
            '[contenteditable="true"][role="textbox"]',
            'div[contenteditable="true"]',
            'textarea',
          ];
          for (const sel of selectors) {
            const list = Array.from(document.querySelectorAll(sel));
            for (const el of list) {
              const r = el.getBoundingClientRect();
              if (r.width >= 120 && r.height >= 20 && r.top >= 0 && r.top < window.innerHeight) {
                return true;
              }
            }
          }
          // On Google Flow dashboard, try clicking "New project" button if visible
          if (${JSON.stringify(provider)} === 'google_flow') {
            const btns = Array.from(document.querySelectorAll('button, a'));
            const newBtn = btns.find((b) => /new project|create|โครงการใหม่|สร้างโปรเจกต์/i.test((b.innerText || '').trim()));
            if (newBtn && !window.__sellclipClickedFlowNew) {
              window.__sellclipClickedFlowNew = true;
              newBtn.click();
            }
          }
          return false;
        })()`,
        10_000,
        false,
      );
      if (ready) return true;
      // On Meta.ai, if composer is hidden behind an image lightbox or suggestion dialog, dismiss it!
      if (provider === 'meta_ai' && tick >= 3 && tick % 3 === 0) {
        await dismissMetaPopups(win);
        if (tick % 6 === 0) {
          await trustedPressEscape(win);
        }
      }
    } catch {
      // page navigating
    }
    await sleep(1500);
  }
  return false;
}

/**
 * Attaches local reference images into Meta.ai or Google Flow composer using:
 * 1. CDP DOM.setFileInputFiles if an <input type="file"> exists in the DOM
 * 2. Trusted native Electron clipboard.writeImage + webContents.paste() (works natively with Meta.ai Lexical editor!)
 */
async function attachImagesToComposer(
  win: import('electron').BrowserWindow,
  filePaths: string[],
): Promise<boolean> {
  const validFiles = filePaths.filter((fp) => fp && fs.existsSync(fp));
  if (validFiles.length === 0 || win.isDestroyed()) return false;

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const electron = require('electron') as typeof import('electron');

  // Helper to focus composer box cleanly (timeout-safe so closed windows never hang!)
  const focusComposer = async () => {
    await safeEval<boolean>(
      win,
      `(() => {
        const box =
          document.querySelector('[contenteditable="true"][role="textbox"]') ||
          document.querySelector('div[contenteditable="true"]') ||
          document.querySelector('textarea');
        if (box) {
          box.focus();
          box.click();
          return true;
        }
        return false;
      })()`,
      8_000,
      false,
    );
  };

  // Count images inside composer before attach so we can verify attachment succeeded
  const countComposerImgs = async (): Promise<number> => {
    return Number(
      await safeEval<number>(
        win,
        `(() => {
          const box =
            document.querySelector('[contenteditable="true"][role="textbox"]') ||
            document.querySelector('div[contenteditable="true"]') ||
            document.querySelector('textarea');
          const container = box?.closest('form') || box?.parentElement?.parentElement?.parentElement || document.body;
          return container ? container.querySelectorAll('img').length : 0;
        })()`,
        8_000,
        0,
      ),
    );
  };

  const beforeImgs = await countComposerImgs();

  // 1. Try native CDP DOM.setFileInputFiles ONLY if an <input type="file"> ALREADY exists in the DOM
  //    (NEVER click Meta.ai's '+' button because clicking '+' can spawn a blocking Windows OS file picker that freezes the renderer!)
  try {
    const hasInput = Boolean(
      await safeEval<boolean>(win, `Boolean(document.querySelector('input[type="file"]'))`, 8_000, false),
    );

    if (hasInput && !win.isDestroyed()) {
      const dbg = win.webContents.debugger;
      const alreadyAttached = dbg.isAttached();
      if (!alreadyAttached) dbg.attach('1.3');
      try {
        const { root } = await safeCdp<{ root: { nodeId: number } }>(dbg, 'DOM.getDocument', { depth: -1 }, 8_000);
        const { nodeIds } = await safeCdp<{ nodeIds: number[] }>(
          dbg,
          'DOM.querySelectorAll',
          { nodeId: root.nodeId, selector: 'input[type="file"]' },
          8_000,
        );

        if (nodeIds && nodeIds.length > 0) {
          await safeCdp(
            dbg,
            'DOM.setFileInputFiles',
            { nodeId: nodeIds[nodeIds.length - 1], files: validFiles },
            8_000,
          );
          await sleep(2000);
          if ((await countComposerImgs()) > beforeImgs) {
            return true;
          }
        }
      } finally {
        try {
          if (!alreadyAttached && !win.isDestroyed() && dbg.isAttached()) dbg.detach();
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // proceed cleanly to trusted clipboard paste
  }

  // 2. Trusted native Electron clipboard paste (works natively on Meta.ai Lexical with ZERO OS file dialogs!)
  try {
    if (!safeFocusWindow(win)) return false;
    await focusComposer();
    await sleep(350);
    for (const fp of validFiles) {
      if (win.isDestroyed()) return false;
      const img = electron.nativeImage.createFromPath(fp);
      if (img.isEmpty()) continue;
      electron.clipboard.writeImage(img);
      await focusComposer();
      await sleep(300);
      if (win.isDestroyed() || win.webContents?.isDestroyed()) return false;
      win.webContents.paste();
      await sleep(1800);
    }
    if ((await countComposerImgs()) > beforeImgs) {
      return true;
    }
  } catch {
    // fall through
  }

  return false;
}

async function trustedClickAt(
  win: import('electron').BrowserWindow,
  x: number,
  y: number,
): Promise<void> {
  if (win.isDestroyed()) return;
  const rx = Math.round(x);
  const ry = Math.round(y);
  win.webContents.sendInputEvent({ type: 'mouseMove', x: rx, y: ry });
  await sleep(80);
  win.webContents.sendInputEvent({ type: 'mouseDown', x: rx, y: ry, button: 'left', clickCount: 1 });
  await sleep(60);
  win.webContents.sendInputEvent({ type: 'mouseUp', x: rx, y: ry, button: 'left', clickCount: 1 });
}

async function trustedPressEnter(win: import('electron').BrowserWindow): Promise<void> {
  if (win.isDestroyed()) return;
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
  await sleep(40);
  win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
  await sleep(40);
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
}

async function trustedPressEscape(win: import('electron').BrowserWindow): Promise<void> {
  if (win.isDestroyed()) return;
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  await sleep(40);
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
}

/**
 * Auto-dismisses intrusive Meta.ai floating suggestion/onboarding popups such as
 * "ต้องการคำแนะนำไหม" / "เชื่อมต่อแอพของคุณกับ Meta AI" that pop up between image & video generation
 * and block clicking the composer or pressing Send/Enter. Never touches Download menus or media lightboxes.
 */
async function dismissMetaPopups(win: import('electron').BrowserWindow): Promise<boolean> {
  if (win.isDestroyed()) return false;
  let dismissedAny = false;
  try {
    const curUrl = win.webContents.getURL() || '';
    if (!/meta\.ai/i.test(curUrl)) return false;

    for (let pass = 0; pass < 2; pass++) {
      const action = (await win.webContents.executeJavaScript(
        `(() => {
          const POPUP_RE = /ต้องการคำแนะนำไหม|ต้องการคำแนะนำ|รับคำแนะนำ|คำแนะนำเพิ่มเติม|คำแนะนำสำหรับ|เชื่อมต่อแอพ|เชื่อมต่อแอป|need suggestions|want suggestions|get suggestions|connect your apps|ช่วยแนะนำไหม/i;
          const CLOSE_LABEL_RE = /^(×|✕|✖|x|ปิด|close|dismiss|ไม่|ไม่เป็นไร|ไม่ใช่ตอนนี้|ไว้ทีหลัง|ข้าม|not now|no thanks|skip|maybe later|got it)$/i;
          const AVOID_BTN_RE = /เชื่อมต่อ|connect|ใช่|yes|รับคำแนะนำ|accept|send|ส่ง|สร้าง|create|animate|ดาวน์โหลด|download|stop|หยุด/i;

          const all = Array.from(document.querySelectorAll('div, section, aside, [role="dialog"], [role="alertdialog"], [role="tooltip"], [role="status"], [role="region"]'));
          const matches = [];
          for (const el of all) {
            if (el.id === 'sellclip-ai-hud' || el.closest?.('#sellclip-ai-hud')) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 120 || r.height < 36 || r.width > window.innerWidth * 0.92 || r.height > window.innerHeight * 0.72) continue;
            if (r.bottom <= 0 || r.top >= window.innerHeight) continue;
            // Never match containers holding the composer, generated video, large generated image, or download menu
            if (el.querySelector('[contenteditable="true"], textarea, video')) continue;
            const hasLargeImg = Array.from(el.querySelectorAll('img')).some((im) => {
              const ir = im.getBoundingClientRect();
              return ir.width >= 220 || ir.height >= 220;
            });
            if (hasLargeImg) continue;
            const txt = (el.innerText || '').trim();
            if (!txt || txt.length > 650) continue;
            if (/ดาวน์โหลด|download/i.test(txt)) continue;
            if (!POPUP_RE.test(txt)) continue;
            matches.push({ el, r, area: r.width * r.height });
          }
          if (matches.length === 0) return null;

          // Tightest (smallest) matching popup card first
          matches.sort((a, b) => a.area - b.area);
          const target = matches[0];
          const tr = target.r;

          // Look for an explicit close/dismiss button inside the popup card (or its immediate parent wrapper)
          const searchRoot = target.el.parentElement && target.el.parentElement.getBoundingClientRect().width <= window.innerWidth * 0.92
            && !target.el.parentElement.querySelector('[contenteditable="true"], textarea, video')
            ? target.el.parentElement
            : target.el;

          const btns = Array.from(searchRoot.querySelectorAll('button, [role="button"], [tabindex="0"]')).filter((b) => {
            if (b.id === 'sellclip-hud-action' || b.closest?.('#sellclip-ai-hud')) return false;
            const br = b.getBoundingClientRect();
            return br.width >= 14 && br.height >= 14 && br.width <= 180 && br.height <= 64 && br.top >= 0 && br.bottom <= window.innerHeight;
          });

          // Priority A: Explicit close / dismiss / "ไม่" / "ปิด" / "×" button
          const explicitClose = btns.find((b) => {
            const lbl = ((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '') + ' ' + (b.innerText || '')).trim();
            return CLOSE_LABEL_RE.test(lbl) || (/^(ปิด|close|dismiss)/i.test(lbl) && !AVOID_BTN_RE.test(lbl));
          });
          if (explicitClose) {
            const br = explicitClose.getBoundingClientRect();
            return { type: 'click', x: br.left + br.width / 2, y: br.top + br.height / 2 };
          }

          // Priority B: Small top-right icon button (typical "X" icon on Meta.ai cards)
          const iconBtns = btns
            .filter((b) => {
              const lbl = ((b.getAttribute('aria-label') || '') + ' ' + (b.innerText || '')).trim();
              if (AVOID_BTN_RE.test(lbl)) return false;
              const br = b.getBoundingClientRect();
              return br.width <= 46 && br.height <= 46 && br.left >= tr.left + tr.width * 0.65 && br.top <= tr.top + Math.max(60, tr.height * 0.45);
            })
            .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
          if (iconBtns.length > 0) {
            const br = iconBtns[0].getBoundingClientRect();
            return { type: 'click', x: br.left + br.width / 2, y: br.top + br.height / 2 };
          }

          // Priority C: Dismiss floating dialog/tooltip via Escape
          const cs = getComputedStyle(target.el);
          const role = target.el.getAttribute('role') || '';
          if (cs.position === 'fixed' || cs.position === 'absolute' || /dialog|tooltip/i.test(role)) {
            return { type: 'escape' };
          }
          return null;
        })()`,
        true,
      )) as { type: 'click'; x: number; y: number } | { type: 'escape' } | null;

      if (!action) break;
      dismissedAny = true;
      if (action.type === 'click') {
        await trustedClickAt(win, action.x, action.y);
      } else {
        await trustedPressEscape(win);
      }
      await sleep(380);
    }
  } catch {
    // ignore
  }
  return dismissedAny;
}

/**
 * Self-healing guard: if a prompt is still sitting unsent inside the Meta.ai composer
 * (e.g. blocked by a "ต้องการคำแนะนำไหม" popup or lost window focus), dismiss popups,
 * focus window, click Send ↑, and press trusted Enter so generation never stalls!
 */
async function ensurePromptSubmitted(win: import('electron').BrowserWindow): Promise<boolean> {
  if (win.isDestroyed()) return false;
  try {
    const state = (await win.webContents.executeJavaScript(
      `(() => {
        const stopBtn = Array.from(document.querySelectorAll('button, [role="button"]')).find((b) => {
          if (b.closest?.('#sellclip-ai-hud')) return false;
          const r = b.getBoundingClientRect();
          if (r.width < 12 || r.height < 12) return false;
          return /stop|หยุด/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.innerText || ''));
        });
        if (stopBtn) return { unsent: false };

        const box =
          document.querySelector('[contenteditable="true"][role="textbox"]') ||
          document.querySelector('div[contenteditable="true"]') ||
          document.querySelector('textarea');
        if (!box) return { unsent: false };
        const val = (box.tagName === 'TEXTAREA' ? box.value : box.innerText || '').trim();
        if (val.length < 12) return { unsent: false };

        const br = box.getBoundingClientRect();
        return {
          unsent: true,
          boxX: br.left + Math.min(80, br.width / 2),
          boxY: br.top + Math.min(24, br.height / 2),
        };
      })()`,
      true,
    )) as { unsent: boolean; boxX?: number; boxY?: number } | null;

    if (!state?.unsent) return false;

    await dismissMetaPopups(win);
    if (!safeFocusWindow(win)) return false;
    await sleep(200);

    // Locate Send button near composer
    const sendCoords = (await win.webContents.executeJavaScript(
      `(() => {
        const box =
          document.querySelector('[contenteditable="true"][role="textbox"]') ||
          document.querySelector('div[contenteditable="true"]') ||
          document.querySelector('textarea');
        const boxRect = box ? box.getBoundingClientRect() : null;
        if (!boxRect) return null;

        const allControls = Array.from(document.querySelectorAll('button, [role="button"]')).filter((b) => {
          if (b.disabled || b.getAttribute('aria-disabled') === 'true') return false;
          if (b.id === 'sellclip-hud-action' || b.closest?.('#sellclip-ai-hud')) return false;
          const lbl = ((b.getAttribute('aria-label') || '') + ' ' + (b.innerText || '')).toLowerCase();
          if (/stop|cancel|หยุด|ยกเลิก/i.test(lbl)) return false;
          const r = b.getBoundingClientRect();
          return r.width >= 20 && r.height >= 20 && r.width <= 140 && r.top >= 0 && r.bottom <= window.innerHeight;
        });

        const nearComposer = allControls.filter((b) => {
          const r = b.getBoundingClientRect();
          return (
            r.left >= boxRect.left + boxRect.width * 0.5 &&
            r.right <= boxRect.right + 80 &&
            r.top >= boxRect.top - 20 &&
            r.bottom <= boxRect.bottom + 110
          );
        });
        if (nearComposer.length > 0) {
          nearComposer.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
          const r = nearComposer[0].getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
        return null;
      })()`,
      true,
    )) as { x: number; y: number } | null;

    if (sendCoords) {
      await trustedClickAt(win, sendCoords.x, sendCoords.y);
      await sleep(900);
    }

    // Re-check if still unsent -> focus composer & send trusted Return key!
    const stillUnsent = Boolean(
      await win.webContents
        .executeJavaScript(
          `(() => {
            const box =
              document.querySelector('[contenteditable="true"][role="textbox"]') ||
              document.querySelector('div[contenteditable="true"]') ||
              document.querySelector('textarea');
            if (!box) return false;
            const val = (box.tagName === 'TEXTAREA' ? box.value : box.innerText || '').trim();
            return val.length >= 12;
          })()`,
          true,
        )
        .catch(() => false),
    );

    if (stillUnsent && state.boxX != null && state.boxY != null) {
      await dismissMetaPopups(win);
      await trustedClickAt(win, state.boxX, state.boxY);
      await sleep(220);
      await trustedPressEnter(win);
      await sleep(900);
    }
    return true;
  } catch {
    return false;
  }
}

async function fillPromptAndSubmit(
  win: import('electron').BrowserWindow,
  promptText: string,
): Promise<boolean> {
  if (win.isDestroyed()) return false;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const electron = require('electron') as typeof import('electron');

  // Dismiss any blocking Meta.ai suggestion/onboarding popup before interacting with composer
  await dismissMetaPopups(win);
  if (!safeFocusWindow(win)) return false;

  // Focus composer and locate its bounding box
  const boxCoords = await safeEval<{ x: number; y: number; tag: string } | null>(
    win,
    `(() => {
      const selectors = [
        '[contenteditable="true"][role="textbox"]',
        'div[contenteditable="true"]',
        'textarea',
      ];
      for (const sel of selectors) {
        const list = Array.from(document.querySelectorAll(sel));
        for (const el of list) {
          const r = el.getBoundingClientRect();
          if (r.width >= 120 && r.height >= 20 && r.top >= 0 && r.top < window.innerHeight) {
            el.focus();
            return { x: r.left + Math.min(80, r.width / 2), y: r.top + Math.min(24, r.height / 2), tag: el.tagName };
          }
        }
      }
      return null;
    })()`,
    10_000,
    null,
  );

  if (!boxCoords || win.isDestroyed()) return false;

  // Click composer with trusted input & paste prompt text (works 100% natively in React/Lexical without wiping attached images!)
  if (!safeFocusWindow(win)) return false;
  await trustedClickAt(win, boxCoords.x, boxCoords.y);
  await sleep(250);

  if (boxCoords.tag === 'TEXTAREA' || boxCoords.tag === 'INPUT') {
    await win.webContents.executeJavaScript(
      `((text) => {
        const box = document.querySelector('textarea');
        if (!box) return;
        box.focus();
        const proto = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
        if (proto && proto.set) proto.set.call(box, text);
        else box.value = text;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        box.dispatchEvent(new Event('change', { bubbles: true }));
      })(${JSON.stringify(promptText)})`,
      true,
    );
  } else {
    electron.clipboard.writeText(promptText);
    win.webContents.paste();
  }

  await sleep(900);
  // Dismiss any popup (e.g. "ต้องการคำแนะนำไหม") that appeared while typing/pasting
  await dismissMetaPopups(win);

  // Locate Send button — Meta.ai uses <div role="button"> (NOT <button>!) with a circular blue icon at bottom-right of composer
  const sendCoords = (await win.webContents.executeJavaScript(
    `(() => {
      const box =
        document.querySelector('[contenteditable="true"][role="textbox"]') ||
        document.querySelector('div[contenteditable="true"]') ||
        document.querySelector('textarea');
      const boxRect = box ? box.getBoundingClientRect() : null;

      const allControls = Array.from(document.querySelectorAll('button, [role="button"]')).filter((b) => {
        if (b.disabled || b.getAttribute('aria-disabled') === 'true') return false;
        if (b.id === 'sellclip-hud-action' || b.closest?.('#sellclip-ai-hud')) return false;
        const lbl = ((b.getAttribute('aria-label') || '') + ' ' + (b.innerText || '')).toLowerCase();
        // Never click a Stop / Cancel button!
        if (/stop|cancel|หยุด|ยกเลิก/i.test(lbl)) return false;
        const r = b.getBoundingClientRect();
        return r.width >= 20 && r.height >= 20 && r.width <= 140 && r.top >= 0 && r.bottom <= window.innerHeight;
      });

      // Priority 1: Explicit aria-label or text matching Send / ส่ง / Submit / Generate
      const labeled = allControls.filter((b) => {
        const lbl = ((b.getAttribute('aria-label') || '') + ' ' + (b.innerText || '')).toLowerCase();
        return /send|submit|generate|create|ส่งข้อความ|ส่งคำถาม|^ส่ง$|สร้าง/i.test(lbl) && !/สร้างรูปภาพ|สร้างวิดีโอ|สร้างภาพ/.test(lbl);
      });
      if (labeled.length > 0) {
        // Pick the one closest to the composer box
        labeled.sort((a, b) => {
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          const da = boxRect ? Math.hypot(ra.right - boxRect.right, ra.bottom - boxRect.bottom) : 0;
          const db = boxRect ? Math.hypot(rb.right - boxRect.right, rb.bottom - boxRect.bottom) : 0;
          return da - db;
        });
        const r = labeled[0].getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, matched: 'label' };
      }

      // Priority 2: Rightmost circular button near bottom-right of the composer container (Meta.ai blue ↑ button)
      if (boxRect) {
        const nearComposer = allControls.filter((b) => {
          const r = b.getBoundingClientRect();
          return (
            r.left >= boxRect.left + boxRect.width * 0.5 &&
            r.right <= boxRect.right + 80 &&
            r.top >= boxRect.top - 20 &&
            r.bottom <= boxRect.bottom + 110
          );
        });
        if (nearComposer.length > 0) {
          nearComposer.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
          const r = nearComposer[0].getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2, matched: 'rightmost' };
        }
      }
      return null;
    })()`,
    true,
  )) as { x: number; y: number; matched: string } | null;

  if (sendCoords) {
    await trustedClickAt(win, sendCoords.x, sendCoords.y);
    await sleep(1100);
  }

  // Verify whether prompt was submitted; ONLY send native Enter if text is STILL unsent AND Meta is not already generating!
  const needsEnterFallback = Boolean(
    await win.webContents
      .executeJavaScript(
        `(() => {
          const stopBtn = Array.from(document.querySelectorAll('button, [role="button"]')).find((b) =>
            /stop|หยุด/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.innerText || '')),
          );
          if (stopBtn) return false;
          const box =
            document.querySelector('[contenteditable="true"][role="textbox"]') ||
            document.querySelector('div[contenteditable="true"]') ||
            document.querySelector('textarea');
          if (!box) return false;
          const val = (box.tagName === 'TEXTAREA' ? box.value : box.innerText || '').trim();
          return val.length > 15;
        })()`,
        true,
      )
      .catch(() => false),
  );

  if (needsEnterFallback) {
    await dismissMetaPopups(win);
    await trustedClickAt(win, boxCoords.x, boxCoords.y);
    await sleep(200);
    await trustedPressEnter(win);
    await sleep(900);
  }

  // Final safety check in case a popup stole focus right as Enter was sent
  await ensurePromptSubmitted(win);

  return true;
}

async function snapshotMediaUrls(win: import('electron').BrowserWindow): Promise<{
  imgs: string[];
  videos: string[];
}> {
  if (win.isDestroyed()) return { imgs: [], videos: [] };
  try {
    return (await win.webContents.executeJavaScript(
      `(() => {
        const imgs = Array.from(document.querySelectorAll('img'))
          .map((i) => i.currentSrc || i.src || '')
          .filter(Boolean);
        const videos = Array.from(document.querySelectorAll('video, video source'))
          .map((v) => v.currentSrc || v.src || v.getAttribute('src') || '')
          .filter(Boolean);
        return { imgs, videos };
      })()`,
      true,
    )) as { imgs: string[]; videos: string[] };
  } catch {
    return { imgs: [], videos: [] };
  }
}

interface MetaSidebarSnapshot {
  count: number;
  topHref: string;
  hrefs: string[];
  keys: string[];
}

/**
 * Snapshots left-sidebar chat entries on Meta.ai ("ประวัติ / History") BEFORE submitting a prompt.
 * Auto-expands collapsed sidebar & waits briefly for History links to hydrate so `beforeSnap.hrefs`
 * contains EVERY existing chat UUID — preventing us from ever mistaking an old/lower chat for a new one!
 */
async function snapshotMetaSidebarChats(win: import('electron').BrowserWindow): Promise<MetaSidebarSnapshot> {
  if (!win || win.isDestroyed() || win.webContents?.isDestroyed()) {
    return { count: 0, topHref: '', hrefs: [], keys: [] };
  }
  try {
    // Expand collapsed sidebar first so History links are rendered before taking the baseline snapshot
    const expandBtn = await safeEval<{ x: number; y: number } | null>(
      win,
      `(() => {
        const hasSidebarText = Array.from(document.querySelectorAll('div, span, a, button')).some((el) => {
          const r = el.getBoundingClientRect();
          if (r.left > 260 || r.width < 10) return false;
          return /^(ประวัติ|แชทใหม่|ปักหมุดแล้ว|history|new chat)$/i.test((el.innerText || '').trim());
        });
        if (hasSidebarText) return null;
        const toggle = Array.from(document.querySelectorAll('button, [role="button"]')).find((b) => {
          if (b.closest?.('#sellclip-ai-hud')) return false;
          const r = b.getBoundingClientRect();
          if (r.left > 240 || r.top > 110 || r.width < 18 || r.width > 56 || r.height < 18 || r.height > 56) return false;
          const lbl = ((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '')).toLowerCase();
          return /sidebar|menu|expand|open|toggle|แถบด้านข้าง|เมนู|เปิด|ประวัติ/i.test(lbl) || r.left >= 44;
        });
        if (!toggle) return null;
        const r = toggle.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`,
      8_000,
      null,
    );

    if (expandBtn && !win.isDestroyed()) {
      await trustedClickAt(win, expandBtn.x, expandBtn.y);
      await sleep(750);
    }

    // Retry up to 3 times (max ~2.4s) if sidebar History links are still hydrating right after page load
    let lastSnap: MetaSidebarSnapshot = { count: 0, topHref: '', hrefs: [], keys: [] };
    for (let attempt = 0; attempt < 3; attempt++) {
      if (win.isDestroyed() || win.webContents?.isDestroyed()) break;
      lastSnap = await safeEval<MetaSidebarSnapshot>(
        win,
        `(() => {
          const NAV_SKIP_RE = /^(แชทใหม่|ค้นหา|สื่อ|อาร์ติแฟกต์|กำหนดเวลาแล้ว|vibes|new chat|search|media|artifacts|scheduled|ปักหมุดแล้ว|pinned|ประวัติ|history|recent|today|วันนี้|เพิ่มเติม|see more|more)$/i;
          const historyHeading = Array.from(document.querySelectorAll('div, span, h2, h3, p')).find((el) => {
            if (el.childElementCount > 2) return false;
            const r = el.getBoundingClientRect();
            if (r.left > 280 || r.width > 280 || r.width < 12 || r.height < 10) return false;
            return /^(ประวัติ|history|recent|ล่าสุด|วันนี้|today)$/i.test((el.innerText || '').trim());
          });
          const pinnedHeading = Array.from(document.querySelectorAll('div, span, h2, h3, p')).find((el) => {
            if (el.childElementCount > 2) return false;
            const r = el.getBoundingClientRect();
            if (r.left > 280 || r.width > 280 || r.width < 12) return false;
            return /^(ปักหมุดแล้ว|pinned)$/i.test((el.innerText || '').trim());
          });
          const minY = historyHeading
            ? historyHeading.getBoundingClientRect().bottom - 4
            : pinnedHeading
              ? pinnedHeading.getBoundingClientRect().bottom + 140
              : 210;

          // Collect ALL <a href="/prompt/..."> / <a href="/c/..."> links in the left sidebar (pinned + history)
          // so we NEVER accidentally treat any pre-existing chat as a brand-new chat!
          const allSidebarAnchors = Array.from(document.querySelectorAll('a[href*="/prompt/"], a[href*="/c/"]'))
            .filter((a) => {
              if (a.closest?.('#sellclip-ai-hud')) return false;
              const r = a.getBoundingClientRect();
              return r.width >= 60 && r.height >= 18 && r.left <= 160 && r.right <= 360;
            })
            .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);

          const historyAnchors = allSidebarAnchors.filter((a) => a.getBoundingClientRect().top >= minY);
          const hrefs = [];
          const keys = [];
          for (const a of allSidebarAnchors) {
            const href = a.getAttribute('href') || '';
            const txt = (a.innerText || '').replace(/\\s+/g, ' ').trim();
            if (!href || NAV_SKIP_RE.test(txt)) continue;
            if (!hrefs.includes(href)) {
              hrefs.push(href);
              keys.push(href + '|' + txt.slice(0, 60));
            }
          }
          const topHref = historyAnchors[0]?.getAttribute('href') || '';
          return { count: historyAnchors.length, topHref, hrefs, keys };
        })()`,
        8_000,
        lastSnap,
      );
      if (lastSnap.hrefs.length > 0) return lastSnap;
      await sleep(800);
    }
    return lastSnap;
  } catch {
    return { count: 0, topHref: '', hrefs: [], keys: [] };
  }
}

/**
 * Ensures the Meta.ai window is actively viewing the newly created chat thread (not stuck on the Home screen
 * "ฉันช่วยอะไรคุณได้บ้าง" while the new chat sits unopened in the left sidebar "ประวัติ") and keeps chat scrolled down!
 * Uses exact `/prompt/<UUID>` links below "ประวัติ", auto-expands collapsed sidebar, and verifies pathname navigation
 * with a 3-tier click strategy (trustedClickAt -> DOM anchor.click() -> direct loadURL fallback).
 */
async function ensureInsideActiveMetaChat(
  win: import('electron').BrowserWindow,
  beforeSnap: MetaSidebarSnapshot,
  promptHint: string,
  stayIfInChat = false,
): Promise<boolean> {
  if (win.isDestroyed()) return false;
  try {
    if (stayIfInChat) {
      const curUrl = win.webContents.getURL() || '';
      try {
        const curPath = new URL(curUrl).pathname || '/';
        if (curPath.startsWith('/prompt/') || curPath.startsWith('/c/')) {
          return false;
        }
      } catch {
        // continue
      }
    }
    const curUrl = win.webContents.getURL() || '';
    if (!/meta\.ai/i.test(curUrl)) return false;

    // If left sidebar is collapsed (no "ประวัติ" or "แชทใหม่" visible on left), expand it first!
    const expandBtn = (await win.webContents
      .executeJavaScript(
        `(() => {
          const hasSidebarText = Array.from(document.querySelectorAll('div, span, a, button')).some((el) => {
            const r = el.getBoundingClientRect();
            if (r.left > 260 || r.width < 10) return false;
            return /^(ประวัติ|แชทใหม่|ปักหมุดแล้ว|history|new chat)$/i.test((el.innerText || '').trim());
          });
          if (hasSidebarText) return null;
          const toggle = Array.from(document.querySelectorAll('button, [role="button"]')).find((b) => {
            if (b.closest?.('#sellclip-ai-hud')) return false;
            const r = b.getBoundingClientRect();
            if (r.left > 240 || r.top > 110 || r.width < 18 || r.width > 56 || r.height < 18 || r.height > 56) return false;
            const lbl = ((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '')).toLowerCase();
            return /sidebar|menu|expand|open|toggle|แถบด้านข้าง|เมนู|เปิด|ประวัติ/i.test(lbl) || r.left >= 44;
          });
          if (!toggle) return null;
          const r = toggle.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`,
        true,
      )
      .catch(() => null)) as { x: number; y: number } | null;

    if (expandBtn) {
      if (!safeFocusWindow(win)) return false;
      await trustedClickAt(win, expandBtn.x, expandBtn.y);
      await sleep(750);
    }

    const info = (await win.webContents.executeJavaScript(
      `((prevSnap, hint) => {
        const prevHrefSet = new Set(prevSnap.hrefs || []);
        const prevKeySet = new Set(prevSnap.keys || []);
        const prevCount = prevSnap.count || 0;
        const path = window.location.pathname || '/';
        const bodyTxt = document.body?.innerText || '';
        // Note: document.body.innerText starts with the sidebar (2,000+ chars), so search full text!
        const onHomeWelcome =
          path === '/' ||
          /ฉันช่วยอะไรคุณได้บ้าง|ask meta ai anything|how can i help/i.test(bodyTxt);

        // Always keep main chat scroller scrolled to the latest message at bottom
        const scrollers = Array.from(document.querySelectorAll('main, [role="main"], div')).filter((el) => {
          const r = el.getBoundingClientRect();
          return r.left > 240 && r.width > 400 && r.height > 300 && el.scrollHeight > el.clientHeight + 80;
        });
        for (const s of scrollers.slice(-3)) {
          s.scrollTop = s.scrollHeight;
        }

        const NAV_SKIP_RE = /^(แชทใหม่|ค้นหา|สื่อ|อาร์ติแฟกต์|กำหนดเวลาแล้ว|vibes|new chat|search|media|artifacts|scheduled|ปักหมุดแล้ว|pinned|ประวัติ|history|recent|today|วันนี้|เพิ่มเติม|see more|more)$/i;
        const historyHeading = Array.from(document.querySelectorAll('div, span, h2, h3, p')).find((el) => {
          if (el.childElementCount > 2) return false;
          const r = el.getBoundingClientRect();
          if (r.left > 280 || r.width > 280 || r.width < 12 || r.height < 10) return false;
          return /^(ประวัติ|history|recent|ล่าสุด|วันนี้|today)$/i.test((el.innerText || '').trim());
        });
        const pinnedHeading = Array.from(document.querySelectorAll('div, span, h2, h3, p')).find((el) => {
          if (el.childElementCount > 2) return false;
          const r = el.getBoundingClientRect();
          if (r.left > 280 || r.width > 280 || r.width < 12) return false;
          return /^(ปักหมุดแล้ว|pinned)$/i.test((el.innerText || '').trim());
        });
        const minY = historyHeading
          ? historyHeading.getBoundingClientRect().bottom - 4
          : pinnedHeading
            ? pinnedHeading.getBoundingClientRect().bottom + 140
            : 210;

        const isBlueRgb = (bg) => {
          if (!bg) return false;
          const nums = bg.match(/\\d+/g);
          if (!nums || nums.length < 3) return false;
          const r = Number(nums[0]);
          const g = Number(nums[1]);
          const b = Number(nums[2]);
          return r <= 75 && g >= 85 && g <= 175 && b >= 195;
        };

        const checkBlueDot = (root) =>
          Array.from(root.querySelectorAll('span, div, svg')).some((dot) => {
            const dr = dot.getBoundingClientRect();
            if (dr.width < 4 || dr.width > 14 || dr.height < 4 || dr.height > 14) return false;
            return isBlueRgb(getComputedStyle(dot).backgroundColor || '');
          });

        // Primary: exact <a href="/prompt/..."> / <a href="/c/..."> items under "ประวัติ"
        let candidates = Array.from(document.querySelectorAll('a[href*="/prompt/"], a[href*="/c/"]'))
          .filter((a) => {
            if (a.closest?.('#sellclip-ai-hud')) return false;
            const r = a.getBoundingClientRect();
            return r.width >= 60 && r.height >= 18 && r.left <= 160 && r.right <= 360 && r.top >= minY;
          })
          .map((a) => {
            const r = a.getBoundingClientRect();
            const href = a.getAttribute('href') || '';
            const txt = (a.innerText || '').replace(/\\s+/g, ' ').trim();
            const key = href + '|' + txt.slice(0, 60);
            const isNew = href ? !prevHrefSet.has(href) : !prevKeySet.has(key);
            const isActive =
              (href && path !== '/' && (path === href || path.startsWith(href) || href.includes(path))) ||
              a.getAttribute('aria-current') === 'page';
            return {
              x: r.left + r.width / 2,
              y: r.top + r.height / 2,
              top: r.top,
              bottom: r.bottom,
              href,
              txt,
              key,
              isNew,
              hasBlueDot: checkBlueDot(a.parentElement || a),
              isActive,
            };
          })
          .filter((c) => c.txt && !NAV_SKIP_RE.test(c.txt))
          .sort((a, b) => a.top - b.top);

        // Fallback if no <a> chat links found: StyleX clickable rows
        if (candidates.length === 0) {
          const raw = [];
          const nodes = Array.from(document.querySelectorAll('[role="link"], [role="button"], [tabindex="0"], [role="listitem"], div'));
          for (const el of nodes) {
            if (el.closest?.('#sellclip-ai-hud')) continue;
            const r = el.getBoundingClientRect();
            if (r.left > 140 || r.right > 360 || r.width < 75 || r.height < 20 || r.height > 64) continue;
            if (r.top < minY || r.bottom > window.innerHeight - 40) continue;
            const role = el.getAttribute('role') || '';
            const interactive = role === 'link' || role === 'button' || role === 'listitem' || el.getAttribute('tabindex') === '0' || getComputedStyle(el).cursor === 'pointer';
            if (!interactive) continue;
            const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
            if (!txt || txt.length > 140 || NAV_SKIP_RE.test(txt)) continue;
            const href = el.getAttribute('href') || el.closest?.('a')?.getAttribute('href') || el.querySelector?.('a')?.getAttribute('href') || '';
            const key = href + '|' + txt.slice(0, 60);
            raw.push({
              x: r.left + r.width / 2,
              y: r.top + r.height / 2,
              top: r.top,
              bottom: r.bottom,
              href,
              txt,
              key,
              isNew: href ? !prevHrefSet.has(href) : !prevKeySet.has(key),
              hasBlueDot: checkBlueDot(el),
              isActive: (href && path !== '/' && href.includes(path)) || el.getAttribute('aria-current') === 'page',
            });
          }
          raw.sort((a, b) => a.top - b.top);
          for (const item of raw) {
            if (!candidates.some((x) => Math.abs(x.top - item.top) < 14)) {
              candidates.push(item);
            }
          }
        }

        const chooseTarget = () => {
          // Rule 0: If Meta.ai ALREADY navigated into a brand-new chat URL (not in prevHrefSet), stay right here!
          if (path !== '/' && (path.startsWith('/prompt/') || path.startsWith('/c/')) && prevHrefSet.size > 0 && !prevHrefSet.has(path)) {
            return null;
          }

          // Rule 1: STRICTLY inspect ONLY the topmost 2 rows directly under "ประวัติ" (NEVER older/lower chats!)
          const topRows = candidates.slice(0, 2);

          // Priority 1: A brand-new chat UUID at the very top of "ประวัติ" that did NOT exist before submit!
          const brandNewTop = topRows.find((c) => c.href && !prevHrefSet.has(c.href) && !c.isActive);
          if (brandNewTop) return { ...brandNewTop, reason: 'new_top_chat' };

          // Priority 2: Topmost chat (#1) changed to a different href than beforeSnap.topHref and isn't active yet
          if (
            candidates[0] &&
            candidates[0].href &&
            prevSnap.topHref &&
            candidates[0].href !== prevSnap.topHref &&
            !prevHrefSet.has(candidates[0].href) &&
            !candidates[0].isActive
          ) {
            return { ...candidates[0], reason: 'top_href_changed' };
          }

          // Priority 3: Brand-new Meta.ai account with 0 prior history (prevHrefSet was empty) still on Home -> click #1 ONLY!
          if (prevHrefSet.size === 0 && onHomeWelcome && candidates[0] && !candidates[0].isActive) {
            return { ...candidates[0], reason: 'first_account_chat' };
          }

          // Otherwise: new chat hasn't appeared at the top of "ประวัติ" yet — WAIT instead of clicking an old/lower tab!
          return null;
        };

        const picked = chooseTarget();
        if (!picked) return { click: null };

        // Ensure target link is scrolled into the visible sidebar viewport before returning coordinates
        if (picked.href) {
          const anchor = Array.from(document.querySelectorAll('a[href]')).find((a) => a.getAttribute('href') === picked.href);
          if (anchor) {
            anchor.scrollIntoView({ block: 'nearest' });
            const nr = anchor.getBoundingClientRect();
            if (nr.width >= 40 && nr.height >= 16) {
              picked.x = nr.left + nr.width / 2;
              picked.y = nr.top + nr.height / 2;
            }
          }
        }

        return {
          click: {
            x: picked.x,
            y: picked.y,
            href: picked.href,
            txt: picked.txt,
            reason: picked.reason,
          },
        };
      })(${JSON.stringify(beforeSnap)}, ${JSON.stringify(promptHint.slice(0, 80))})`,
      true,
    )) as { click: { x: number; y: number; href: string; txt: string; reason: string } | null } | null;

    if (info?.click) {
      if (!safeFocusWindow(win)) return false;
      await sleep(150);

      // Tier 1: Trusted native pointer click on the sidebar chat link
      await trustedClickAt(win, info.click.x, info.click.y);
      await sleep(1100);

      if (info.click.href) {
        const afterUrl1 = win.webContents.getURL() || '';
        if (!afterUrl1.includes(info.click.href)) {
          // Tier 2: Direct DOM anchor.click() (triggers React Router SPA transition without full reload)
          await win.webContents
            .executeJavaScript(
              `((targetHref) => {
                const a = Array.from(document.querySelectorAll('a[href]')).find((el) => el.getAttribute('href') === targetHref);
                if (a) { a.click(); return true; }
                return false;
              })(${JSON.stringify(info.click.href)})`,
              true,
            )
            .catch(() => false);
          await sleep(1100);
        }

        const afterUrl2 = win.webContents.getURL() || '';
        if (!afterUrl2.includes(info.click.href)) {
          // Tier 3: Guaranteed URL navigation to the exact newly created Meta.ai chat thread
          const fullUrl = new URL(info.click.href, 'https://www.meta.ai').toString();
          await win.loadURL(fullUrl).catch(() => {});
          await sleep(1400);
        }
      }
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

interface ActiveDownloadTarget {
  destPath: string;
  minBytes: number;
  expectedUrl?: string;
  onStarted?: (item: Electron.DownloadItem) => void;
  onProgress?: (receivedBytes: number, totalBytes: number) => void;
  onDone: (ok: boolean, savedPath: string) => void;
}

const hookedSilentDownloadSessions = new WeakSet<import('electron').Session>();
const activeDownloadTargets = new WeakMap<import('electron').Session, ActiveDownloadTarget>();
const activeGenerationSessionCounts = new WeakMap<import('electron').Session, number>();
const abandonedDownloadUrls = new Map<string, number>();

function normalizeMediaUrlStem(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.origin}${u.pathname}`;
  } catch {
    return raw.split('?')[0] || raw;
  }
}

function urlsMatchMedia(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  return normalizeMediaUrlStem(a) === normalizeMediaUrlStem(b);
}

function hashFileSha256(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function isDuplicateVideoOfAnotherProduct(
  store: StudioStore,
  candidateFilePath: string,
  currentProductId: string | null | undefined,
): string | null {
  if (!currentProductId || !fs.existsSync(candidateFilePath)) return null;
  let candSize = 0;
  try {
    candSize = fs.statSync(candidateFilePath).size;
  } catch {
    return null;
  }
  if (candSize < 15_000) return null;

  const recentVideos = store.getState().videos.slice(0, 40);
  const sameSizePeers = recentVideos.filter((v) => {
    if (!v.productId || v.productId === currentProductId || !v.filePath) return false;
    if (path.resolve(v.filePath) === path.resolve(candidateFilePath)) return false;
    if (!fs.existsSync(v.filePath)) return false;
    try {
      return fs.statSync(v.filePath).size === candSize;
    } catch {
      return false;
    }
  });
  if (sameSizePeers.length === 0) return null;

  try {
    const candHash = hashFileSha256(candidateFilePath);
    for (const peer of sameSizePeers) {
      if (hashFileSha256(peer.filePath) === candHash) {
        return peer.title || peer.id;
      }
    }
  } catch {
    // ignore read errors
  }
  return null;
}

/**
 * Installs a PERMANENT silent `will-download` interceptor on an Electron AI Studio session
 * (`meta_ai` / `google_flow`) so Windows "Save As" dialogs NEVER pop up — whether triggered by
 * Automation (`downloadURL` / Download button), delayed duplicate clicks, or manual user clicks!
 * Unsolicited video downloads (when no automated job is active) are automatically saved & imported straight into `คลังวิดีโอ`.
 */
export function ensureSilentMediaDownloadInterceptor(
  store: StudioStore,
  sess: import('electron').Session,
  provider: 'meta_ai' | 'google_flow' = 'meta_ai',
  accountId: string | null = null,
): void {
  if (hookedSilentDownloadSessions.has(sess)) return;
  hookedSilentDownloadSessions.add(sess);

  sess.on('will-download', (_evt, item) => {
    const dlUrl = item.getURL() || '';
    const urlChain = typeof item.getURLChain === 'function' ? item.getURLChain() : [dlUrl];
    const origName = item.getFilename() || '';
    const mime = (item.getMimeType() || '').toLowerCase();

    // Never interfere with Shopee/TikTok CSV catalog pulls handled by sessions.ts
    if (/\.csv(\?|$)/i.test(dlUrl) || /\.csv$/i.test(origName)) return;

    // Prune expired abandoned download markers
    const now = Date.now();
    for (const [k, exp] of abandonedDownloadUrls.entries()) {
      if (exp < now) abandonedDownloadUrls.delete(k);
    }

    const active = activeDownloadTargets.get(sess);
    if (active) {
      // If active target expects a specific URL, reject late/stray downloads from earlier abandoned attempts
      // so an old download can NEVER steal destPath and corrupt the current product's video!
      if (active.expectedUrl) {
        const matchesExpected =
          urlsMatchMedia(dlUrl, active.expectedUrl) ||
          urlChain.some((u) => urlsMatchMedia(u, active.expectedUrl!));
        if (!matchesExpected) {
          try {
            item.cancel();
          } catch {
            // ignore
          }
          return;
        }
      }
      // Consume active target immediately so a duplicate/second download won't overwrite destPath
      activeDownloadTargets.delete(sess);
      item.setSavePath(active.destPath);
      active.onStarted?.(item);
      let lastBytes = 0;
      item.on('updated', () => {
        const rec = item.getReceivedBytes();
        const tot = item.getTotalBytes();
        if (rec > lastBytes) {
          lastBytes = rec;
          active.onProgress?.(rec, tot);
        }
      });
      item.once('done', (_e, state) => {
        const ok =
          state === 'completed' &&
          fs.existsSync(active.destPath) &&
          fs.statSync(active.destPath).size >= active.minBytes;
        active.onDone(ok, active.destPath);
      });
      return;
    }

    // Cancel late abandoned retries OR stray duplicate downloads arriving during an active automated generation job
    // so they never pollute คลังวิดีโอ with orphan aigen_auto_*.mp4 files!
    const stem = normalizeMediaUrlStem(dlUrl);
    const isAbandoned =
      abandonedDownloadUrls.has(stem) ||
      urlChain.some((u) => abandonedDownloadUrls.has(normalizeMediaUrlStem(u)));
    const genActiveOnSession = (activeGenerationSessionCounts.get(sess) || 0) > 0;
    if (isAbandoned || genActiveOnSession) {
      try {
        item.cancel();
      } catch {
        // ignore
      }
      return;
    }

    // No active Automation job waiting -> STILL save silently (ZERO Save As dialog!)
    const isVideo =
      mime.startsWith('video/') ||
      /\.(mp4|webm|mov|mkv)(\?|$)/i.test(origName) ||
      /\.(mp4|webm)(\?|$)/i.test(dlUrl);
    const isImage =
      !isVideo &&
      (mime.startsWith('image/') || /\.(png|jpe?g|webp)(\?|$)/i.test(origName));

    if (isVideo) {
      const extMatch = /\.(mp4|webm|mov|mkv)$/i.exec(origName);
      const ext = extMatch ? extMatch[0].toLowerCase() : mime.includes('webm') ? '.webm' : '.mp4';
      const autoPath = path.join(store.getMediaDir('videos'), `aigen_auto_${Date.now()}${ext}`);
      item.setSavePath(autoPath);
      item.once('done', (_e, state) => {
        if (state === 'completed' && fs.existsSync(autoPath) && fs.statSync(autoPath).size >= 15_000) {
          void (async () => {
            try {
              const id = newId('vid');
              const info = await probeVideo(store, autoPath);
              const posterPath = await extractPosterFrame(store, autoPath, id);
              const titleBase = origName ? path.basename(origName, path.extname(origName)) : `AI Clip ${new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}`;
              const videoItem: VideoItem = {
                id,
                title: titleBase.slice(0, 80),
                productId: null,
                generationId: null,
                accountId,
                provider,
                filePath: autoPath,
                originalFilePath: autoPath,
                posterPath,
                durationSec: info.durationSec,
                width: info.width,
                height: info.height,
                fileSizeBytes: info.fileSizeBytes,
                status: 'ready',
                watermarkAppliedId: null,
                editSpec: null,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              };
              store.update((d) => {
                d.videos.unshift(videoItem);
              });
              store.logHistory('generation', 'Auto-saved AI video to Library', videoItem.title, 'ok');
            } catch {
              // file is already safely saved in media/videos
            }
          })();
        }
      });
      return;
    }

    if (isImage) {
      const extMatch = /\.(png|jpe?g|webp)$/i.exec(origName);
      const ext = extMatch ? extMatch[0].toLowerCase() : '.jpg';
      item.setSavePath(path.join(store.getMediaDir('images'), `aigen_img_${Date.now()}${ext}`));
      return;
    }

    // Any other file triggered inside AI Studio window -> silent temp save (never pop up Save As!)
    const safeBase = (origName || `dl_${Date.now()}.bin`).replace(/[^a-zA-Z0-9._-]/g, '_');
    item.setSavePath(path.join(store.getMediaDir('temp'), `${Date.now()}_${safeBase}`));
  });
}

async function downloadViaChromiumNative(
  store: StudioStore,
  win: import('electron').BrowserWindow,
  sess: import('electron').Session,
  url: string,
  destPath: string,
  opts?: {
    isCancelled?: () => boolean;
    onProgress?: (receivedBytes: number, totalBytes: number) => void;
  },
): Promise<boolean> {
  if (!url || !/^https?:\/\//i.test(url) || win.isDestroyed()) return false;
  ensureSilentMediaDownloadInterceptor(store, sess);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    let activeItem: Electron.DownloadItem | null = null;
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    let hardTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelPoller: ReturnType<typeof setInterval> | null = null;

    const finish = (ok: boolean, cancelItem = false) => {
      if (settled) return;
      settled = true;
      if (stallTimer) clearTimeout(stallTimer);
      if (hardTimer) clearTimeout(hardTimer);
      if (cancelPoller) clearInterval(cancelPoller);
      if (cancelItem) {
        if (activeItem) {
          try {
            activeItem.cancel();
          } catch {
            // ignore
          }
        } else {
          // Download timed out BEFORE will-download fired -> mark stem abandoned for 3 min
          // so a late-arriving response is immediately cancelled instead of stealing a future download!
          abandonedDownloadUrls.set(normalizeMediaUrlStem(url), Date.now() + 180_000);
        }
      }
      if (activeDownloadTargets.get(sess)?.destPath === destPath) {
        activeDownloadTargets.delete(sess);
      }
      resolve(ok);
    };

    const armStallTimer = (ms: number) => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => finish(false, true), ms);
    };

    // Initial 65s timeout for slow Thai fbcdn HTTP headers -> will-download; once bytes flow, reset 55s stall timer (up to 4m total!)
    armStallTimer(65_000);
    hardTimer = setTimeout(() => finish(false, true), 240_000);
    cancelPoller = setInterval(() => {
      if (opts?.isCancelled?.() || win.isDestroyed()) {
        finish(false, true);
      }
    }, 1000);

    // Clear any prior abandoned mark for this exact URL before starting fresh
    abandonedDownloadUrls.delete(normalizeMediaUrlStem(url));
    activeDownloadTargets.set(sess, {
      destPath,
      minBytes: 2000,
      expectedUrl: url,
      onStarted: (item) => {
        activeItem = item;
        armStallTimer(55_000);
      },
      onProgress: (rec, tot) => {
        // Bytes are actively arriving -> keep download alive!
        armStallTimer(55_000);
        opts?.onProgress?.(rec, tot);
      },
      onDone: (ok) => finish(ok, false),
    });

    try {
      win.webContents.downloadURL(url);
    } catch {
      finish(false, true);
    }
  });
}

async function downloadBrowserAsset(
  win: import('electron').BrowserWindow,
  sess: import('electron').Session,
  assetUrl: string,
): Promise<{ buf: Buffer; contentType: string } | null> {
  if (!assetUrl) return null;

  // Handle inline data: URLs (e.g. data:image/jpeg;base64,...)
  if (assetUrl.startsWith('data:')) {
    const m = /^data:([^;,]+);base64,(.+)$/i.exec(assetUrl);
    if (m) {
      const buf = Buffer.from(m[2], 'base64');
      if (buf.byteLength >= 500) return { buf, contentType: m[1] };
    }
    return null;
  }

  // Handle blob: URLs inside the page context (works for Blob URLs; MSE MediaSource blobs throw & return null cleanly)
  if (assetUrl.startsWith('blob:')) {
    try {
      const res = (await win.webContents.executeJavaScript(
        `(async (url) => {
          const r = await fetch(url);
          const ct = r.headers.get('content-type') || 'application/octet-stream';
          const ab = await r.arrayBuffer();
          const bytes = new Uint8Array(ab);
          let bin = '';
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
          }
          return { ct, b64: btoa(bin) };
        })(${JSON.stringify(assetUrl)})`,
        true,
      )) as { ct: string; b64: string };
      return { buf: Buffer.from(res.b64, 'base64'), contentType: res.ct };
    } catch {
      return null;
    }
  }

  // Handle https:// URLs via authenticated partition session (NEVER set forbidden Sec-Fetch-* headers which throw ERR_BLOCKED_BY_CLIENT!)
  if (/^https?:\/\//i.test(assetUrl)) {
    try {
      const pageRef = !win.isDestroyed() ? win.webContents.getURL() || 'https://www.meta.ai/' : 'https://www.meta.ai/';
      const resp = await sess.fetch(assetUrl, {
        headers: {
          Accept: '*/*',
          Referer: pageRef,
        },
        signal: AbortSignal.timeout(150_000),
      });
      if (resp.ok) {
        const ct = (resp.headers.get('content-type') || 'application/octet-stream').toLowerCase();
        // Reject tiny HTML/text 200 error pages masquerading as media
        if (!ct.includes('text/html')) {
          const buf = Buffer.from(await resp.arrayBuffer());
          if (buf.byteLength >= 1000) {
            return { buf, contentType: ct };
          }
        }
      }
    } catch {
      // fall through
    }

    // Fallback: in-page fetch with page cookies/origin
    try {
      const res = (await win.webContents.executeJavaScript(
        `(async (url) => {
          const r = await fetch(url, { credentials: 'include' });
          if (!r.ok) return null;
          const ct = r.headers.get('content-type') || 'application/octet-stream';
          const ab = await r.arrayBuffer();
          const bytes = new Uint8Array(ab);
          let bin = '';
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
          }
          return { ct, b64: btoa(bin) };
        })(${JSON.stringify(assetUrl)})`,
        true,
      )) as { ct: string; b64: string } | null;
      if (res?.b64) {
        const buf = Buffer.from(res.b64, 'base64');
        if (buf.byteLength >= 1000) return { buf, contentType: res.ct };
      }
    } catch {
      // ignore
    }
  }

  return null;
}

/**
 * Layer 3: Clicks the platform's official Download action on the generated video card
 * (handles direct Download icon, Meta.ai hover -> "..." More/เพิ่มเติม menu -> ดาวน์โหลด,
 *  and clicking the video card to open its Lightbox viewer -> ดาวน์โหลด)
 * and intercepts Electron's will-download silently straight to outPath (ZERO Save As dialog!).
 */
async function tryOfficialDownloadButton(
  store: StudioStore,
  win: import('electron').BrowserWindow,
  sess: import('electron').Session,
  outPath: string,
  opts?: {
    isCancelled?: () => boolean;
    onProgress?: (receivedBytes: number, totalBytes: number) => void;
  },
): Promise<boolean> {
  if (win.isDestroyed()) return false;
  ensureSilentMediaDownloadInterceptor(store, sess);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    let downloadStarted = false;
    let activeItem: Electron.DownloadItem | null = null;
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    let hardTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelPoller: ReturnType<typeof setInterval> | null = null;

    const finish = (ok: boolean, cancelItem = false) => {
      if (settled) return;
      settled = true;
      if (stallTimer) clearTimeout(stallTimer);
      if (hardTimer) clearTimeout(hardTimer);
      if (cancelPoller) clearInterval(cancelPoller);
      if (cancelItem && activeItem) {
        try {
          activeItem.cancel();
        } catch {
          // ignore
        }
      }
      if (activeDownloadTargets.get(sess)?.destPath === outPath) {
        activeDownloadTargets.delete(sess);
      }
      resolve(ok);
    };

    const armStallTimer = (ms: number) => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => finish(false, true), ms);
    };

    armStallTimer(42_000);
    hardTimer = setTimeout(() => finish(false, true), 240_000);
    cancelPoller = setInterval(() => {
      if (opts?.isCancelled?.() || win.isDestroyed()) {
        finish(false, true);
      }
    }, 1000);

    activeDownloadTargets.set(sess, {
      destPath: outPath,
      minBytes: 10_000,
      onStarted: (item) => {
        downloadStarted = true;
        activeItem = item;
        armStallTimer(55_000);
      },
      onProgress: (rec, tot) => {
        armStallTimer(55_000);
        opts?.onProgress?.(rec, tot);
      },
      onDone: (ok) => finish(ok, false),
    });

    const findDownloadControl = async (nearRect?: { left: number; right: number; top: number; bottom: number } | null) =>
      (await win.webContents
        .executeJavaScript(
          `((near) => {
            const controls = Array.from(
              document.querySelectorAll('button, [role="button"], [role="menuitem"], a[download], a'),
            ).filter((el) => {
              if (el.id === 'sellclip-hud-action' || el.closest?.('#sellclip-ai-hud')) return false;
              const r = el.getBoundingClientRect();
              if (r.width < 14 || r.height < 14 || r.top < 0 || r.bottom > window.innerHeight) return false;
              const lbl = (
                (el.getAttribute('aria-label') || '') + ' ' +
                (el.getAttribute('title') || '') + ' ' +
                (el.innerText || '')
              ).toLowerCase();
              return /download|ดาวน์โหลด|บันทึกวิดีโอ|บันทึกลง|โหลดวิดีโอ|save video|^บันทึก$/i.test(lbl) || el.hasAttribute('download');
            });
            if (controls.length === 0) return null;
            if (near) {
              // Strictly prefer Download button spatially overlapping/inside the target video card (never an image above it!)
              const overlapping = controls.filter((c) => {
                const r = c.getBoundingClientRect();
                return r.left >= near.left - 35 && r.right <= near.right + 35 && r.top >= near.top - 35 && r.bottom <= near.bottom + 35;
              });
              const pool = overlapping.length > 0 ? overlapping : controls;
              pool.sort((a, b) => {
                const ra = a.getBoundingClientRect();
                const rb = b.getBoundingClientRect();
                const da = Math.hypot((ra.left + ra.right) / 2 - (near.left + near.right) / 2, (ra.top + ra.bottom) / 2 - (near.top + near.bottom) / 2);
                const db = Math.hypot((rb.left + rb.right) / 2 - (near.left + near.right) / 2, (rb.top + rb.bottom) / 2 - (near.top + near.bottom) / 2);
                return da - db;
              });
              const r = pool[0].getBoundingClientRect();
              return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            }
            const target = controls[controls.length - 1];
            const r = target.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          })(${JSON.stringify(nearRect || null)})`,
          true,
        )
        .catch(() => null)) as { x: number; y: number } | null;

    const findMoreMenuControl = async (nearRect?: { left: number; right: number; top: number; bottom: number } | null) =>
      (await win.webContents
        .executeJavaScript(
          `((near) => {
            const controls = Array.from(document.querySelectorAll('button, [role="button"]')).filter((el) => {
              if (el.id === 'sellclip-hud-action' || el.closest?.('#sellclip-ai-hud')) return false;
              const r = el.getBoundingClientRect();
              if (r.width < 16 || r.height < 16 || r.width > 90 || r.top < 0 || r.bottom > window.innerHeight) return false;
              const lbl = (
                (el.getAttribute('aria-label') || '') + ' ' +
                (el.getAttribute('title') || '') + ' ' +
                (el.innerText || '')
              ).toLowerCase();
              const isMore = /more|options|เพิ่มเติม|ตัวเลือก|เมนู|actions/i.test(lbl) || el.getAttribute('aria-haspopup') === 'menu';
              if (!isMore) return false;
              if (!near) return true;
              // Must be reasonably close to the video card (not top nav bar far away unless inside lightbox)
              return r.left >= near.left - 80 && r.right <= near.right + 120 && r.top >= near.top - 80 && r.bottom <= near.bottom + 120;
            });
            if (controls.length === 0) return null;
            const target = controls[controls.length - 1];
            const r = target.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          })(${JSON.stringify(nearRect || null)})`,
          true,
        )
        .catch(() => null)) as { x: number; y: number } | null;

    void (async () => {
      try {
        if (!safeFocusWindow(win)) {
          finish(false);
          return;
        }
        const vidRect = (await win.webContents.executeJavaScript(
          `(() => {
            const vids = Array.from(document.querySelectorAll('video')).filter((v) => {
              if (v.closest?.('#sellclip-ai-hud, nav, aside, [role="navigation"]')) return false;
              const r = v.getBoundingClientRect();
              return r.left >= 220 && Math.min(r.width, r.height) >= 120 && Math.max(r.width, r.height) >= 180;
            });
            const v = vids[vids.length - 1];
            if (!v) return null;
            v.scrollIntoView({ block: 'center' });
            const r = v.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
          })()`,
          true,
        )) as { x: number; y: number; left: number; right: number; top: number; bottom: number } | null;

        if (vidRect) {
          win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(vidRect.x), y: Math.round(vidRect.y) });
          await sleep(600);
        }

        // Pass 1: Direct Download button near the video
        let dlCoords = await findDownloadControl(vidRect);
        if (dlCoords) {
          await trustedClickAt(win, dlCoords.x, dlCoords.y);
          for (let w = 0; w < 10 && !settled && !downloadStarted; w++) await sleep(500);
          if (settled || downloadStarted) return;
        }

        // Pass 2: Meta.ai "..." (More / เพิ่มเติม) menu on the video card -> "ดาวน์โหลด / Download"
        const moreCoords = await findMoreMenuControl(vidRect);
        if (moreCoords) {
          await trustedClickAt(win, moreCoords.x, moreCoords.y);
          await sleep(800);
          dlCoords = await findDownloadControl(null);
          if (dlCoords) {
            await trustedClickAt(win, dlCoords.x, dlCoords.y);
            for (let w = 0; w < 10 && !settled && !downloadStarted; w++) await sleep(500);
            if (settled || downloadStarted) return;
          }
        }

        // Pass 3: Click the video card to open Meta.ai's full-screen media lightbox viewer -> Download or More -> Download
        if (vidRect) {
          await trustedClickAt(win, vidRect.x, vidRect.y);
          await sleep(1200);
          dlCoords = await findDownloadControl(null);
          if (dlCoords) {
            await trustedClickAt(win, dlCoords.x, dlCoords.y);
            for (let w = 0; w < 10 && !settled && !downloadStarted; w++) await sleep(500);
            if (settled || downloadStarted) return;
          }
          const lightboxMore = await findMoreMenuControl(null);
          if (lightboxMore) {
            await trustedClickAt(win, lightboxMore.x, lightboxMore.y);
            await sleep(800);
            dlCoords = await findDownloadControl(null);
            if (dlCoords) {
              await trustedClickAt(win, dlCoords.x, dlCoords.y);
              for (let w = 0; w < 10 && !settled && !downloadStarted; w++) await sleep(500);
              if (settled || downloadStarted) return;
            }
          }
        }

        if (!settled && !downloadStarted) finish(false);
      } catch {
        finish(false);
      }
    })();
  });
}

/**
 * Layer 4 (Zero-Failure Fallback): Captures the live MSE/blob <video> playback stream
 * using video.captureStream() + MediaRecorder and remuxes cleanly to H.264 MP4 via FFmpeg.
 */
async function capturePlayingVideoViaStream(
  store: StudioStore,
  win: import('electron').BrowserWindow,
  outMp4Path: string,
): Promise<boolean> {
  if (win.isDestroyed()) return false;
  try {
    const rec = (await win.webContents.executeJavaScript(
      `(async () => {
        const vids = Array.from(document.querySelectorAll('video')).filter((v) => {
          if (v.closest?.('#sellclip-ai-hud, nav, aside, [role="navigation"]')) return false;
          const r = v.getBoundingClientRect();
          return r.left >= 220 && Math.min(r.width, r.height) >= 120 && Math.max(r.width, r.height) >= 180 && (v.videoWidth > 0 || v.readyState >= 1);
        });
        const v = vids[vids.length - 1];
        if (!v) return null;
        const durSec = Number.isFinite(v.duration) && v.duration > 0.5 && v.duration <= 25 ? v.duration : 6;
        const captureFn = v.captureStream || v.mozCaptureStream || v.webkitCaptureStream;
        if (typeof captureFn !== 'function') return null;

        const prevLoop = v.loop;
        v.loop = false;
        v.muted = false;
        v.currentTime = 0;
        try { await v.play(); } catch { v.muted = true; await v.play().catch(() => {}); }

        const stream = captureFn.call(v);
        const mimeCandidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
        const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
        const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_000_000 });
        const chunks = [];
        recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };

        const blob = await new Promise((resolve) => {
          const stopNow = () => {
            if (recorder.state !== 'inactive') recorder.stop();
          };
          recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
          v.addEventListener('ended', stopNow, { once: true });
          recorder.start(250);
          setTimeout(stopNow, Math.round((durSec + 0.4) * 1000));
        });
        v.loop = prevLoop;

        const ab = await blob.arrayBuffer();
        const bytes = new Uint8Array(ab);
        if (bytes.length < 5000) return null;
        let bin = '';
        const step = 0x8000;
        for (let i = 0; i < bytes.length; i += step) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
        }
        return { b64: btoa(bin) };
      })()`,
      true,
    )) as { b64: string } | null;

    if (!rec?.b64) return false;
    const rawBuf = Buffer.from(rec.b64, 'base64');
    if (rawBuf.byteLength < 8000) return false;

    const tempWebm = path.join(store.getMediaDir('temp'), `cap_${Date.now()}.webm`);
    fs.writeFileSync(tempWebm, rawBuf);

    const tools = await inspectSystemTools(store);
    if (tools.ffmpegPath) {
      try {
        await execFileAsync(
          tools.ffmpegPath,
          [
            '-y',
            '-i',
            tempWebm,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-movflags',
            '+faststart',
            outMp4Path,
          ],
          { windowsHide: true, timeout: 60_000 },
        );
        try {
          fs.unlinkSync(tempWebm);
        } catch {
          // ignore
        }
        return fs.existsSync(outMp4Path) && fs.statSync(outMp4Path).size > 8000;
      } catch {
        // Fallback: keep webm directly
      }
    }
    fs.renameSync(tempWebm, outMp4Path.replace(/\.mp4$/i, '.webm'));
    return true;
  } catch {
    return false;
  }
}

/**
 * Full clean-room Electron browser automation pipeline for Meta.ai and Google Flow (Veo):
 * Stage 2: Generate still hero image from Presenter + Product reference images (or skip if 'none')
 * Stage 3: Animate / generate vertical AI video from the hero image and save real MP4 locally
 */
export async function runAiBrowserGeneration(
  store: StudioStore,
  req: BrowserGenRequest,
): Promise<BrowserGenResult> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const electron = require('electron') as typeof import('electron');

  let manualAction: 'USE_LATEST_IMAGE' | 'USE_LATEST_VIDEO' | null = null;
  let generatedImagePath: string | null = null;
  let activeWebRequestSession: import('electron').Session | null = null;
  let generationSucceeded = false;
  const trackedSessions = new Set<import('electron').Session>();
  const winState: { win: import('electron').BrowserWindow | null; partition: string } = {
    win: null,
    partition: '',
  };

  // Register immediate abort handle so cancelling a job or Automation destroys any hung BrowserWindow in <200ms
  activeBrowserJobClosers.set(req.jobId, () => {
    const w = winState.win;
    if (w && !w.isDestroyed()) {
      try {
        w.destroy();
      } catch {
        // ignore
      }
    }
  });

  const loadUrlWithRetry = async (
    win: import('electron').BrowserWindow,
    url: string,
    providerHostRe: RegExp,
  ) => {
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      if (req.isCancelled() || win.isDestroyed()) {
        throw new Error('ยกเลิกการสร้างวิดีโอ');
      }
      try {
        await new Promise<void>((resolve, reject) => {
          let done = false;
          const finishLoad = (err?: unknown) => {
            if (done) return;
            done = true;
            clearTimeout(loadTimer);
            try {
              win.removeListener('closed', onWinClosed);
            } catch {
              // ignore
            }
            if (err) reject(err);
            else resolve();
          };
          const onWinClosed = () => finishLoad(new Error('ยกเลิกการสร้างวิดีโอ'));
          win.once('closed', onWinClosed);
          const loadTimer = setTimeout(() => finishLoad(new Error(`โหลดหน้า ${url} หมดเวลา (35 วิ)`)), 35_000);
          win.loadURL(url).then(() => finishLoad(), (e) => finishLoad(e));
        });
        return;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (/ยกเลิกการสร้างวิดีโอ/.test(msg)) throw err;
        // Harmless redirect abort when page already landed on target site (e.g. meta.ai redirect)
        const currentUrl = !win.isDestroyed() ? win.webContents.getURL() : '';
        if (/ERR_ABORTED/i.test(msg) && providerHostRe.test(currentUrl)) {
          await sleep(1200);
          return;
        }
        const isTransientNet =
          /ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_|ERR_TIMED_OUT|ERR_NETWORK_CHANGED|ERR_FAILED|หมดเวลา/i.test(
            msg,
          );
        const maxAttempts = isTransientNet ? 5 : 3;
        if (attempt + 1 < maxAttempts) {
          const waitMs = isTransientNet ? (attempt + 1) * 3500 : 1800 + attempt * 1200;
          req.onProgress?.(
            1,
            12,
            isTransientNet
              ? `🌐 เน็ต/DNS สะดุดชั่วคราว (${msg.slice(0, 48)}) — กำลังลองเชื่อมต่อใหม่ครั้งที่ ${attempt + 2}/${maxAttempts}...`
              : `กำลังลองโหลดหน้า ${url} ใหม่ครั้งที่ ${attempt + 2}/${maxAttempts}...`,
          );
          const steps = Math.ceil(waitMs / 500);
          for (let s = 0; s < steps; s++) {
            if (req.isCancelled() || win.isDestroyed()) throw new Error('ยกเลิกการสร้างวิดีโอ');
            await sleep(500);
          }
        } else {
          break;
        }
      }
    }
    const finalMsg = lastErr instanceof Error ? lastErr.message : String(lastErr || `โหลดหน้า ${url} ไม่สำเร็จ`);
    throw new Error(
      /ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED/i.test(finalMsg)
        ? `ไม่สามารถเชื่อมต่ออินเทอร์เน็ต/DNS ไปยัง ${url} ได้ (${finalMsg}) — กรุณาตรวจสอบ Wi-Fi/เน็ตบนเครื่องแล้วลองใหม่`
        : finalMsg,
    );
  };

  const openOrSwitchWindow = async (provider: 'meta_ai' | 'google_flow', acctId: string | null) => {
    const plat: PlatformId = provider;
    const partition = `persist:sellclip-acct-${acctId || provider}`;
    const targetUrl = PLATFORM_LOGIN_URLS[plat].studio;
    const hostRe = provider === 'meta_ai' ? /meta\.ai/i : /labs\.google|google\.com/i;

    if (winState.win && !winState.win.isDestroyed() && winState.partition === partition) {
      safeFocusWindow(winState.win);
      return { win: winState.win, sess: electron.session.fromPartition(partition) };
    }

    if (winState.win && !winState.win.isDestroyed()) {
      winState.win.close();
      await sleep(300);
    }

    const win = new electron.BrowserWindow({
      width: 1220,
      height: 840,
      title: `SellClip AI Studio — ${PLATFORM_LOGIN_URLS[plat].label}`,
      autoHideMenuBar: true,
      webPreferences: {
        partition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });

    win.webContents.on('console-message', (_evt, _level, message) => {
      if (message === '__SELLCLIP_GEN_ACTION__:USE_LATEST_IMAGE') {
        manualAction = 'USE_LATEST_IMAGE';
      } else if (message === '__SELLCLIP_GEN_ACTION__:USE_LATEST_VIDEO') {
        manualAction = 'USE_LATEST_VIDEO';
      }
    });

    winState.win = win;
    winState.partition = partition;
    const sess = electron.session.fromPartition(partition);
    if (!trackedSessions.has(sess)) {
      trackedSessions.add(sess);
      activeGenerationSessionCounts.set(sess, (activeGenerationSessionCounts.get(sess) || 0) + 1);
    }
    ensureSilentMediaDownloadInterceptor(store, sess, provider, acctId);
    await loadUrlWithRetry(win, targetUrl, hostRe);
    safeFocusWindow(win);
    return { win, sess };
  };

  try {
    // =========================================================================
    // STAGE 2: IMAGE GENERATION (Meta.ai / Google Flow) — optional
    // =========================================================================
    if (req.imageEngine !== 'none') {
      req.onProgress(2, 24, `กำลังเปิดหน้าต่าง ${req.imageEngine === 'meta_ai' ? 'Meta.ai' : 'Google Flow'} เพื่อสร้างภาพ...`);
      const { win, sess } = await openOrSwitchWindow(req.imageEngine, req.imageAccountId || req.videoAccountId);

      await win.webContents
        .executeJavaScript(
          makeHudScript(
            'ขั้นตอน 2/4: สร้างภาพด้วย ' + (req.imageEngine === 'meta_ai' ? 'Meta.ai' : 'Google Flow'),
            'หากยังไม่ได้ล็อกอิน กรุณาล็อกอินในหน้าต่างนี้ก่อน ระบบจะเริ่มส่ง Prompt อัตโนมัติ',
            'image',
          ),
          true,
        )
        .catch(() => {});

      const composerReady = await waitForComposerReady(win, req.imageEngine, req.isCancelled, 180_000);
      if (req.isCancelled()) throw new Error('ผู้ใช้ยกเลิกการสร้างวิดีโอ');
      if (!composerReady) {
        throw new Error('ไม่พบช่องพิมพ์ Prompt ในหน้าเว็บ (กรุณาล็อกอินบัญชีให้เรียบร้อยแล้วลองใหม่)');
      }

      const presenterFile = await ensureLocalImageFile(store, sess, req.presenterImageRef, 'ref_pres');
      const productFile = await ensureLocalImageFile(store, sess, req.productImageRef, 'ref_prod');
      const refFiles = [presenterFile, productFile].filter((x): x is string => Boolean(x));
      const refFileHashes = new Set<string>();
      for (const rf of refFiles) {
        try {
          refFileHashes.add(hashFileSha256(rf));
        } catch {
          // ignore
        }
      }

      const baseline = await snapshotMediaUrls(win);
      if (req.isCancelled() || win.isDestroyed() || win.webContents?.isDestroyed()) {
        throw new Error('ยกเลิกการสร้างวิดีโอ');
      }
      req.onProgress(2, 34, `กำลังแนบรูปอ้างอิง (${refFiles.length} รูป) และส่ง Prompt สร้างภาพ...`);

      if (refFiles.length > 0) {
        await attachImagesToComposer(win, refFiles);
      }
      if (req.isCancelled() || win.isDestroyed() || win.webContents?.isDestroyed()) {
        throw new Error('ยกเลิกการสร้างวิดีโอ');
      }
      // Snapshot attached thumbnail images too so we only pick Meta's newly GENERATED output image!
      const afterAttach = await snapshotMediaUrls(win);
      const ignoredImgSet = new Set<string>([...baseline.imgs, ...afterAttach.imgs]);

      const ratioLabel =
        req.aspectRatio === '9:16'
          ? 'สัดส่วน 9:16 แนวตั้ง'
          : req.aspectRatio === '16:9'
            ? 'สัดส่วน 16:9 แนวนอน'
            : 'สัดส่วน 1:1 จัตุรัส';
      const headlineHint = (req.displayText || '').trim();
      const wantAiText = Boolean(req.allowAiTextOverlay || headlineHint);
      const cleanImgPrompt = sanitizeForAiMediaPrompt(req.imagePrompt) || req.imagePrompt;
      const imgTextDirective = wantAiText
        ? `พร้อมให้สร้างข้อความหัวข้อและป้ายจุดขาย/สติ๊กเกอร์ข้อความภาษาไทยสวยคมชัดเข้ากับสินค้าบนภาพ${headlineHint ? ` (เช่น "${headlineHint}")` : ''} จัดวางอ่านง่าย ไม่มีลายน้ำ`
        : 'ห้ามมีตัวหนังสือ ข้อความลอย ป้ายโฆษณา โลโก้ร้าน หรือลายน้ำใดๆ บนภาพ';
      const fullImgPrompt = cleanImgPrompt.startsWith('สร้างภาพ')
        ? cleanImgPrompt
        : `สร้างภาพสมจริง (${ratioLabel}) เหมือนถ่ายด้วยกล้องจริง รักษาสัดส่วนและหน้าตาสินค้าตามรูปอ้างอิง ${imgTextDirective}: ${cleanImgPrompt}`;
      const imgPromptMarker = fullImgPrompt.slice(0, 26);

      const beforeImgSidebar: MetaSidebarSnapshot =
        req.imageEngine === 'meta_ai'
          ? await snapshotMetaSidebarChats(win)
          : { count: 0, topHref: '', hrefs: [], keys: [] };
      await fillPromptAndSubmit(win, fullImgPrompt);

      if (req.imageEngine === 'meta_ai') {
        await sleep(2800);
        await dismissMetaPopups(win);
        await ensureInsideActiveMetaChat(win, beforeImgSidebar, fullImgPrompt);
      }

      // Immediately snapshot uploaded user-attachment <img> URLs rendered inside our sent prompt bubble
      // (Meta.ai renders user uploads as 40x40..120x120 chips with alt="ref_..." / "ไฟล์แนบ" on cdn.fbsbx.com — NEVER ignore 170x301 AI outputs!)
      const earlyUserUploads = (await win.webContents
        .executeJavaScript(
          `((marker) => {
            const urls = [];
            for (const img of Array.from(document.querySelectorAll('img'))) {
              const src = img.currentSrc || img.src || '';
              if (!src) continue;
              const alt = img.alt || '';
              if (/^gallery\\//i.test(alt)) continue;
              const r = img.getBoundingClientRect();
              if (r.width === 0 || r.height === 0) continue;
              const isUserUploadAttr = /cdn\\.fbsbx\\.com/i.test(src) || /^(ref_|aigen_|ไฟล์แนบ|วิดีโอแนบ|attachment)/i.test(alt);
              const isSmallChip = Math.max(r.width, r.height) <= 145;
              let inUserBubble = false;
              let cur = img.parentElement;
              for (let d = 0; d < 6 && cur; d++) {
                const ar = cur.getBoundingClientRect();
                if (ar.height < 420 && ar.left > window.innerWidth * 0.42 && (cur.innerText || '').includes(marker)) {
                  inUserBubble = true;
                  break;
                }
                cur = cur.parentElement;
              }
              if (isUserUploadAttr || isSmallChip || inUserBubble) urls.push(src);
            }
            return urls;
          })(${JSON.stringify(imgPromptMarker)})`,
          true,
        )
        .catch(() => [])) as string[];
      for (const u of earlyUserUploads) ignoredImgSet.add(u);

      req.onProgress(2, 42, `กำลังรอ ${req.imageEngine === 'meta_ai' ? 'Meta.ai' : 'Google Flow'} สร้างภาพ...`);
      manualAction = null;
      const imgDeadline = Date.now() + 240_000;
      let foundImgUrl = '';
      let stableCandidate = '';
      let stableHits = 0;
      let imgPollTick = 0;
      let imgRefusalRetried = false;
      let imgRetryAt = 0;
      let imgRetryBodyLen = 0;

      while (Date.now() < imgDeadline) {
        if (req.isCancelled() || win.isDestroyed()) throw new Error('ยกเลิกการสร้างวิดีโอ');
        imgPollTick++;
        if (req.imageEngine === 'meta_ai') {
          if (imgPollTick <= 5 || imgPollTick % 4 === 0) {
            await dismissMetaPopups(win);
          }
          if (imgPollTick <= 5) {
            await ensurePromptSubmitted(win);
          }
          if (imgPollTick === 1 || imgPollTick === 2 || imgPollTick === 4 || imgPollTick % 5 === 0) {
            await ensureInsideActiveMetaChat(win, beforeImgSidebar, fullImgPrompt);
          }
        }
        const elapsedSec = Math.round((Date.now() - (imgDeadline - 240_000)) / 1000);
        await win.webContents
          .executeJavaScript(
            makeHudScript(
              `ขั้นตอน 2/4: รอสร้างภาพ (${elapsedSec} วิ)`,
              'เมื่อภาพขึ้นแล้วระบบจะจับอัตโนมัติ หรือกดปุ่มด้านขวาเพื่อใช้ภาพล่าสุดทันที',
              'image',
            ),
            true,
          )
          .catch(() => {});

        const ignoredImgs = Array.from(ignoredImgSet);
        const candidate = (await win.webContents
          .executeJavaScript(
            `((baseSet, marker, isMeta, minElapsedOk) => {
              if (!minElapsedOk) return '';
              const path = location.pathname || '/';
              if (isMeta && path === '/') {
                const bodyTxt = document.body?.innerText || '';
                if (/ฉันช่วยอะไรคุณได้บ้าง|Ask Meta AI anything/i.test(bodyTxt)) return '';
              }
              const base = new Set(baseSet);
              const imgs = Array.from(document.querySelectorAll('img')).filter((img) => {
                if (img.closest?.('#sellclip-ai-hud, nav, aside, [role="navigation"]')) return false;
                const src = img.currentSrc || img.src || '';
                if (!src || base.has(src)) return false;
                if (src.startsWith('data:image/svg')) return false;
                const alt = img.alt || '';
                // Explicitly exclude user-uploaded attachment chips (40x40..120x120, cdn.fbsbx.com, alt="ref_..." / "ไฟล์แนบ")
                if (/cdn\\.fbsbx\\.com/i.test(src) || /^(ref_|aigen_|ไฟล์แนบ|วิดีโอแนบ|attachment)/i.test(alt)) return false;
                const r = img.getBoundingClientRect();
                // Meta.ai 9:16 portrait outputs render around 170x301px inside the chat column — allow min>=130 & max>=200!
                if (r.left < 240 || Math.min(r.width, r.height) < 130 || Math.max(r.width, r.height) < 200) return false;
                // Exclude right-aligned square user attachment bubbles
                if (r.left > window.innerWidth * 0.52 && r.width <= 160 && Math.abs(r.width - r.height) < 25) return false;
                // Exclude any image sitting inside the user's own prompt bubble container
                let cur = img.parentElement;
                for (let d = 0; d < 6 && cur; d++) {
                  const ar = cur.getBoundingClientRect();
                  if (ar.height < 420 && ar.left > window.innerWidth * 0.42 && (cur.innerText || '').includes(marker)) {
                    return false;
                  }
                  cur = cur.parentElement;
                }
                const nw = img.naturalWidth || 0;
                const nh = img.naturalHeight || 0;
                return img.complete && Math.max(nw, r.width) >= 360 && Math.max(nh, r.height) >= 360;
              });
              if (imgs.length === 0) return '';
              const last = imgs[imgs.length - 1];
              return last.currentSrc || last.src || '';
            })(${JSON.stringify(ignoredImgs)}, ${JSON.stringify(imgPromptMarker)}, ${JSON.stringify(req.imageEngine === 'meta_ai')}, ${JSON.stringify(elapsedSec >= 7 || manualAction === 'USE_LATEST_IMAGE')})`,
            true,
          )
          .catch(() => '')) as string;

      // Detect Meta.ai refusals ("สร้างภาพนี้ให้ไม่ได้ในตอนนี้ครับ" / "คำขอถูกหยุด") & auto-retry ONCE with a clean product-only studio brief!
      // After a retry, ONLY inspect text appended AFTER `imgRetryBodyLen` and NEVER abort while Meta.ai is still generating!
      const imgHealth = await safeEval<{ isGenerating: boolean; isRefusal: boolean; bodyLen: number }>(
        win,
        `((afterLen) => {
          const full = document.body?.innerText || '';
          const stopBtn = Array.from(document.querySelectorAll('button, [role="button"]')).some((b) => {
            if (b.closest?.('#sellclip-ai-hud')) return false;
            const r = b.getBoundingClientRect();
            return r.width >= 12 && r.height >= 12 && /stop|หยุด/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.innerText || ''));
          });
          const sliceText = afterLen > 0 ? full.slice(Math.min(full.length, afterLen)) : full.slice(-1400);
          const isGenerating = stopBtn || /กำลังสร้าง|generating|creating/i.test(sliceText);
          const isRefusal = /คำขอถูกหยุด|request was stopped|something went wrong|สร้างภาพนี้ให้ไม่ได้|ไม่สามารถสร้างภาพ|ทำให้ตามที่ขอ.*ไม่ได้|ปรับบรีฟเป็นภาพสินค้าอย่างเดียว|can't create this image|unable to generate/i.test(sliceText);
          return { isGenerating, isRefusal, bodyLen: full.length };
        })(${imgRefusalRetried ? imgRetryBodyLen : 0})`,
        8_000,
        { isGenerating: true, isRefusal: false, bodyLen: 0 },
      );
      const sinceImgRetrySec = imgRetryAt ? Math.round((Date.now() - imgRetryAt) / 1000) : 999;
      if (imgHealth.isRefusal && !imgHealth.isGenerating && elapsedSec >= 8 && !foundImgUrl) {
        if (!imgRefusalRetried && req.imageEngine === 'meta_ai') {
          imgRefusalRetried = true;
          imgRetryAt = Date.now();
          req.onProgress(2, 46, 'Meta.ai ปฏิเสธบรีฟเดิม — กำลังปรับบรีฟภาพสินค้าแบบคลีนและลองใหม่ให้อัตโนมัติ...');
          await dismissMetaPopups(win);
          const safeTextClause = wantAiText
            ? `include clean legible Thai headline text${headlineHint ? ` "${headlineHint}"` : ''} and matching minimal rounded pill feature badges, no watermark.`
            : 'no text, no watermark, no promotional badges.';
          const safeRetryImgPrompt = `สร้างภาพ (${ratioLabel}): Clean natural tabletop product photography featuring the product from the attached reference photo with exact original shape and colors, soft daylight studio setting, clean focus, ${safeTextClause}`;
          await fillPromptAndSubmit(win, safeRetryImgPrompt);
          await sleep(3000);
          imgRetryBodyLen = await safeEval<number>(win, `(() => (document.body?.innerText || '').length)()`, 5_000, imgHealth.bodyLen + 120);
          continue;
        }
        if (sinceImgRetrySec >= 14) {
          throw new Error('Meta.ai ปฏิเสธการสร้างภาพในบรีฟนี้ — ระบบจะเริ่มรอบใหม่ให้อัตโนมัติ');
        }
      }

      if (manualAction === 'USE_LATEST_IMAGE' && candidate) {
          foundImgUrl = candidate;
          break;
        }
        if (candidate) {
          if (candidate === stableCandidate) {
            stableHits++;
            if (stableHits >= 2) {
              foundImgUrl = candidate;
              break;
            }
          } else {
            stableCandidate = candidate;
            stableHits = 1;
          }
        }
        await sleep(2500);
      }

      if (foundImgUrl) {
        const dl = await downloadBrowserAsset(win, sess, foundImgUrl);
        if (dl) {
          const ext = dl.contentType.includes('png') ? 'png' : dl.contentType.includes('webp') ? 'webp' : 'jpg';
          const candidateImgPath = store.saveBufferToMedia(dl.buf, 'images', ext, 'aigen');
          // Reject if byte-identical to our own uploaded product/presenter reference photo
          if (refFileHashes.has(hashFileSha256(candidateImgPath))) {
            try {
              fs.unlinkSync(candidateImgPath);
            } catch {
              // ignore
            }
          } else {
            generatedImagePath = candidateImgPath;
          }
        } else if (/^https?:\/\//i.test(foundImgUrl)) {
          const nativeImgDest = path.join(store.getMediaDir('images'), `aigen_${Date.now()}.jpg`);
          if (await downloadViaChromiumNative(store, win, sess, foundImgUrl, nativeImgDest)) {
            if (refFileHashes.has(hashFileSha256(nativeImgDest))) {
              try {
                fs.unlinkSync(nativeImgDest);
              } catch {
                // ignore
              }
            } else {
              generatedImagePath = nativeImgDest;
            }
          }
        }
        if (generatedImagePath) {
          req.onProgress(2, 54, 'สร้างภาพสำเร็จ! กำลังเริ่มขั้นตอนสร้างวิดีโอจากภาพ...', generatedImagePath);
        }
      }
    }

    // =========================================================================
    // STAGE 3: CONTINUOUS MULTI-CLIP VIDEO GENERATION (e.g. 2 × 10s -> 1 × ~20s!)
    // =========================================================================
    const totalClips = Math.max(1, Math.min(4, Math.round(req.sceneCount || 2)));
    const perClipDurationSec = Math.max(
      5,
      Math.min(15, Math.round(req.sceneDurationSec || (totalClips > 1 ? 10 : req.durationSec || 10))),
    );
    const clipBadge = totalClips > 1 ? ` (${totalClips} คลิปต่อเนื่อง × ${perClipDurationSec} วิ)` : '';

    req.onProgress(
      3,
      56,
      `กำลังส่งคำสั่งสร้างวิดีโอ${clipBadge} ไปยัง ${req.videoEngine === 'meta_ai' ? 'Meta.ai' : 'Google Flow (Veo)'}...`,
      generatedImagePath || undefined,
    );

    const sameAccountAndProvider =
      req.imageEngine === req.videoEngine &&
      (req.imageAccountId || req.videoAccountId) === (req.videoAccountId || req.imageAccountId) &&
      winState.win !== null &&
      !winState.win.isDestroyed();

    const { win: vidWin, sess: vidSess } = await openOrSwitchWindow(
      req.videoEngine,
      req.videoAccountId || req.imageAccountId,
    );

    const vidReady = await waitForComposerReady(vidWin, req.videoEngine, req.isCancelled, 180_000);
    if (req.isCancelled()) throw new Error('ยกเลิกการสร้างวิดีโอ');
    if (!vidReady) {
      throw new Error('ไม่พบหน้าสร้างวิดีโอในเบราว์เซอร์ (กรุณาล็อกอินบัญชีให้เรียบร้อยแล้วลองใหม่)');
    }

    // Layer 1: Passive read-only network & GraphQL MP4 URL harvester for Meta.ai / Google Flow
    const capturedMp4Urls: string[] = [];
    const onWebResp = (details: Electron.OnResponseStartedListenerDetails) => {
      const u = details.url || '';
      const ctHeader = Object.entries(details.responseHeaders || {}).find(
        ([k]) => k.toLowerCase() === 'content-type',
      )?.[1]?.[0] || '';
      const isVideoResp =
        /video\/mp4|video\/webm/i.test(ctHeader) ||
        /fbcdn\.net.*\.mp4|video.*\.fbcdn|\.mp4(\?|$)/i.test(u);
      if (isVideoResp) {
        let cleanUrl = u;
        let hadByteRange = false;
        try {
          const parsed = new URL(u);
          hadByteRange = parsed.searchParams.has('bytestart') || parsed.searchParams.has('byteend');
          parsed.searchParams.delete('bytestart');
          parsed.searchParams.delete('byteend');
          cleanUrl = parsed.toString();
        } catch {
          // keep original
        }
        if (!capturedMp4Urls.includes(cleanUrl)) {
          capturedMp4Urls.push(cleanUrl);
        }
        if (!hadByteRange && u !== cleanUrl && !capturedMp4Urls.includes(u)) {
          capturedMp4Urls.push(u);
        }
      }
    };
    activeWebRequestSession = vidSess;
    vidSess.webRequest.onResponseStarted(
      { urls: ['https://*/*'] },
      onWebResp,
    );

    const installVideoUrlTap = async () => {
      await vidWin.webContents
        .executeJavaScript(
          `(() => {
            if (window.__sellclipVideoUrlTap) return;
            window.__sellclipVideoUrlTap = true;
            window.__sellclipCapturedVideoUrls = [];
            const scan = (node, depth = 0) => {
              if (!node || depth > 8) return;
              if (typeof node === 'string') {
                if (/^https:\\/\\/[^\\s"']+\\.mp4(\\?|$)/i.test(node) && !/bytestart=/i.test(node)) {
                  if (!window.__sellclipCapturedVideoUrls.includes(node)) {
                    window.__sellclipCapturedVideoUrls.push(node);
                  }
                }
                return;
              }
              if (Array.isArray(node)) {
                for (let i = 0; i < Math.min(node.length, 60); i++) scan(node[i], depth + 1);
                return;
              }
              if (typeof node === 'object') {
                for (const k of Object.keys(node)) {
                  if (/playable_url|video_url|video_hd|mp4|download_url/i.test(k) && typeof node[k] === 'string' && /^https?:\\/\\//i.test(node[k])) {
                    if (!window.__sellclipCapturedVideoUrls.includes(node[k])) {
                      window.__sellclipCapturedVideoUrls.push(node[k]);
                    }
                  } else if (typeof node[k] === 'object' && node[k] !== null) {
                    scan(node[k], depth + 1);
                  }
                }
              }
            };
            const origFetch = window.fetch;
            if (typeof origFetch === 'function') {
              window.fetch = function (...args) {
                return origFetch.apply(this, args).then((res) => {
                  try {
                    const ct = res.headers?.get('content-type') || '';
                    if (ct.includes('json') || ct.includes('text')) {
                      res.clone().text().then((txt) => {
                        const matches = txt.match(/https:\\\\?\\/\\\\?\\/[^"'\\s<>]+\\.mp4[^"'\\s<>]*/gi) || [];
                        for (const raw of matches) {
                          const clean = raw.replace(/\\\\\\//g, '/').replace(/\\\\u0026/g, '&');
                          if (!/bytestart=/i.test(clean) && !window.__sellclipCapturedVideoUrls.includes(clean)) {
                            window.__sellclipCapturedVideoUrls.push(clean);
                          }
                        }
                        try { scan(JSON.parse(txt), 0); } catch {}
                      }).catch(() => {});
                    }
                  } catch {}
                  return res;
                });
              };
            }
          })()`,
          true,
        )
        .catch(() => {});
    };
    await installVideoUrlTap();

    const noLaughClause = req.noLaugh
      ? ' ห้ามคนในวิดีโอหัวเราะ ให้สีหน้าเป็นธรรมชาติและสงบ (no laughing, calm natural expression).'
      : '';
    const headlineHintVid = (req.displayText || '').trim();
    const wantAiTextVid = Boolean(req.allowAiTextOverlay || headlineHintVid);
    const vidTextDirective = wantAiTextVid
      ? `พร้อมให้สร้างข้อความหัวข้อและป้ายจุดขาย/สติ๊กเกอร์ข้อความภาษาไทยสวยคมชัดเข้ากับสินค้าบนวิดีโอโดยตรง${headlineHintVid ? ` (เช่น "${headlineHintVid}")` : ''} ไม่มีลายน้ำ`
      : 'ห้ามสร้างตัวหนังสือ ข้อความลอย ป้ายร้านค้า หรือโลโก้ใดๆ ในภาพ';
    const vidTextDirectiveShort = wantAiTextVid
      ? `พร้อมให้ใส่ข้อความหัวข้อและป้ายจุดขายภาษาไทยสวยคมชัดเข้ากับสินค้าในวิดีโอ${headlineHintVid ? ` (เช่น "${headlineHintVid}")` : ''} ไม่มีลายน้ำ`
      : 'ห้ามมีตัวหนังสือหรือป้ายข้อความในภาพ';
    const cleanVidPrompt =
      sanitizeForAiMediaPrompt(req.videoPrompt) ||
      (wantAiTextVid
        ? `Authentic realistic vertical lifestyle showcase video with smooth natural motion, true daylight, crisp focus, modern readable Thai headline${headlineHintVid ? ` "${headlineHintVid}"` : ''} and matching rounded pill callout badges, no watermark.`
        : 'Authentic realistic vertical lifestyle showcase video with smooth natural motion, true daylight, crisp focus, strictly no baked-in text, no captions, no store signs, no watermark.');
    const isSilentStyle = /no speech|no speaking|no voiceover|ambient.*only/i.test(cleanVidPrompt);
    const hasAutoSpeechAlready = /ให้คุณคิดและกำหนดคำพูด|spontaneously improvise/i.test(cleanVidPrompt);
    const autoSpeechClause = isSilentStyle
      ? ' ใช้เสียงบรรยากาศและเสียงสัมผัสจริงเท่านั้น ไม่มีเสียงพูด'
      : ' โดยให้คุณคิดและกำหนดคำพูดของตัวละครหรือเสียงพากย์ภาษาไทยขึ้นเองโดยอัตโนมัติ ให้เข้ากับสินค้าและบรรยากาศในฉากอย่างเป็นธรรมชาติเหมือนคนใช้จริง';
    const headerSpeechClause = hasAutoSpeechAlready ? '' : autoSpeechClause;
    const continuationSpeechClause = isSilentStyle
      ? ' ใช้เสียงบรรยากาศและเสียงสัมผัสจริงต่อเนื่องจากคลิปก่อนหน้า ไม่มีเสียงพูด'
      : ' โดยให้คุณคิดและกำหนดคำพูดภาษาไทยต่อเนื่องจากช่วงก่อนหน้าอย่างเป็นธรรมชาติ พาโชว์จุดเด่นการใช้งานจริงและปิดท้ายชวนกดดูตะกร้าอย่างจริงใจ';

    const maxVideoMs = Math.max(2, Math.min(20, req.timeoutMinutes || 10)) * 60_000;
    const downloadedClipPaths: string[] = [];
    const downloadedClipHashes = new Set<string>();
    const seenVideoUrls = new Set<string>();
    const seenVideoStems = new Set<string>();
    const tempArtifactsToClean: string[] = [];
    let prevClipLastFramePath: string | null = null;
    let stayLockedInActiveChat =
      sameAccountAndProvider && req.videoEngine === 'meta_ai' && req.imageEngine !== 'none';

    const buildClipPrompt = (clipIdx: number): string => {
      const clipNum = clipIdx + 1;
      if (totalClips === 1) {
        return stayLockedInActiveChat
          ? `สร้างวิดีโอสมจริงจากภาพที่เพิ่งสร้างด้านบน (ใช้ภาพนั้นเป็นเฟรมแรก ไม่ต้องสร้างภาพใหม่ รักษาสัดส่วนและหน้าตาสินค้าให้เหมือนจริง ${vidTextDirective})${headerSpeechClause} ความยาว ${perClipDurationSec} วินาที: ${cleanVidPrompt}${noLaughClause}`.trim()
          : `สร้างวิดีโอสมจริงสัดส่วน ${req.aspectRatio} ความยาว ${perClipDurationSec} วินาที แบบถ่ายไลฟ์สไตล์ธรรมชาติ รักษาหน้าตาสินค้าตามรูปอ้างอิง ${vidTextDirective}${headerSpeechClause}: ${cleanVidPrompt}${noLaughClause}`.trim();
      }
      if (clipIdx === 0) {
        const openArc = isSilentStyle
          ? ' (คลิปที่ 1 ช่วงเปิดฉากและเปิดตัวสินค้าอย่างน่าสนใจ)'
          : ' (คลิปที่ 1 ช่วงเปิดคลิปแนะนำสินค้าและจุดเด่นแรกให้ชวนติดตาม ยังไม่ต้องพูดปิดท้าย)';
        return stayLockedInActiveChat
          ? `สร้างวิดีโอสมจริงคลิปที่ 1/${totalClips} จากภาพที่เพิ่งสร้างด้านบน (ใช้ภาพนั้นเป็นเฟรมแรก ไม่ต้องสร้างภาพใหม่ รักษาสัดส่วนและหน้าตาสินค้าให้เหมือนจริง ${vidTextDirective})${headerSpeechClause}${openArc} ความยาว ${perClipDurationSec} วินาที: ${cleanVidPrompt}${noLaughClause}`.trim()
          : `สร้างวิดีโอสมจริงคลิปที่ 1/${totalClips} สัดส่วน ${req.aspectRatio} ความยาว ${perClipDurationSec} วินาที แบบถ่ายไลฟ์สไตล์ธรรมชาติ รักษาหน้าตาสินค้าตามรูปอ้างอิง ${vidTextDirective}${headerSpeechClause}${openArc}: ${cleanVidPrompt}${noLaughClause}`.trim();
      }
      const isFinalPart = clipNum === totalClips;
      const partArc = isFinalPart
        ? `ช่วงโชว์การใช้งานจริงและปิดท้ายต่อเนื่องเป็นเรื่องเดียวกัน`
        : `ช่วงขยายรายละเอียดและการใช้งานจริงต่อเนื่องจากคลิปก่อนหน้า`;
      const frameHint = prevClipLastFramePath
        ? 'ใช้ภาพเฟรมสุดท้ายของคลิปก่อนหน้าที่แนบเป็นเฟรมเปิดของคลิปนี้โดยตรง'
        : 'ต่อจากช่วงท้ายของวิดีโอก่อนหน้าด้านบนทันที';
      return `สร้างวิดีโอต่อเนื่องคลิปที่ ${clipNum}/${totalClips} (${partArc}) สัดส่วน ${req.aspectRatio} ความยาว ${perClipDurationSec} วินาที (${frameHint} รักษาหน้าตาพรีเซนเตอร์ ชุด สินค้า มุมแสง และฉากให้ต่อเนื่องสมจริงเหมือนถ่ายวิดีโอเดียวกัน ${vidTextDirective})${continuationSpeechClause}: ${cleanVidPrompt}${noLaughClause}`.trim();
    };

    try {
      for (let clipIdx = 0; clipIdx < totalClips; clipIdx++) {
        if (req.isCancelled() || vidWin.isDestroyed()) {
          throw new Error('ยกเลิกการสร้างวิดีโอ');
        }
        const clipNum = clipIdx + 1;
        const clipTag = totalClips > 1 ? `คลิปที่ ${clipNum}/${totalClips} ` : '';
        const pctBase = 56 + Math.round((clipIdx / totalClips) * 34);
        const pctSpan = Math.max(12, Math.round(32 / totalClips));

        req.onProgress(
          3,
          pctBase,
          `กำลังส่งคำสั่งสร้างวิดีโอ${clipTag}(${perClipDurationSec} วิ) ไปยัง ${req.videoEngine === 'meta_ai' ? 'Meta.ai' : 'Google Flow'}...`,
          generatedImagePath || undefined,
        );

        if (req.videoEngine === 'meta_ai') {
          await dismissMetaPopups(vidWin);
        }

        const vidBaseline = await snapshotMediaUrls(vidWin);
        for (const bv of vidBaseline.videos) {
          seenVideoUrls.add(bv);
          seenVideoStems.add(normalizeMediaUrlStem(bv));
        }

        const beforeVidSidebar: MetaSidebarSnapshot =
          req.videoEngine === 'meta_ai'
            ? await snapshotMetaSidebarChats(vidWin)
            : { count: 0, topHref: '', hrefs: [], keys: [] };

        const fullVideoPrompt = buildClipPrompt(clipIdx);

        // Attach reference image(s):
        // - Clip 1 in same Meta.ai chat: image is already in the chat directly above!
        // - Clip 1 in fresh chat / Google Flow: attach Stage 2 hero image (or presenter+product).
        // - Clip 2..N: ALWAYS attach previous clip's extracted final frame so motion/character/scene continue seamlessly!
        const filesForVideo: string[] = [];
        if (clipIdx === 0) {
          if (!stayLockedInActiveChat) {
            if (generatedImagePath && fs.existsSync(generatedImagePath)) {
              filesForVideo.push(generatedImagePath);
            } else {
              const pFile = await ensureLocalImageFile(store, vidSess, req.presenterImageRef, 'ref_pres');
              const prodFile = await ensureLocalImageFile(store, vidSess, req.productImageRef, 'ref_prod');
              if (pFile) filesForVideo.push(pFile);
              if (prodFile) filesForVideo.push(prodFile);
            }
          }
        } else {
          if (prevClipLastFramePath && fs.existsSync(prevClipLastFramePath)) {
            filesForVideo.push(prevClipLastFramePath);
          } else if (generatedImagePath && fs.existsSync(generatedImagePath)) {
            filesForVideo.push(generatedImagePath);
          }
        }

        if (filesForVideo.length > 0) {
          await attachImagesToComposer(vidWin, filesForVideo);
        }
        await fillPromptAndSubmit(vidWin, fullVideoPrompt);

        if (req.videoEngine === 'meta_ai') {
          await sleep(2800);
          await dismissMetaPopups(vidWin);
          await ensurePromptSubmitted(vidWin);
          await ensureInsideActiveMetaChat(vidWin, beforeVidSidebar, fullVideoPrompt, stayLockedInActiveChat);
          stayLockedInActiveChat = true;
        }

        const videoStart = Date.now();
        manualAction = null;
        let foundVideoUrl = '';
        let vidPollTick = 0;
        let stage3Retried = false;
        let stage3FreshChatRetried = false;
        let stage3RetryAt = 0;
        let stage3BodyLenAtRetry = 0;
        let activeSidebarSnap = beforeVidSidebar;
        let activePromptForChat = fullVideoPrompt;

        while (Date.now() - videoStart < maxVideoMs) {
          if (req.isCancelled() || vidWin.isDestroyed()) {
            throw new Error('ยกเลิกการสร้างวิดีโอ');
          }
          vidPollTick++;
          if (req.videoEngine === 'meta_ai') {
            if (vidPollTick <= 6 || vidPollTick % 4 === 0) {
              await dismissMetaPopups(vidWin);
            }
            if (vidPollTick <= 6) {
              await ensurePromptSubmitted(vidWin);
            }
            if (vidPollTick === 1 || vidPollTick === 3 || vidPollTick % 5 === 0) {
              await ensureInsideActiveMetaChat(vidWin, activeSidebarSnap, activePromptForChat, stayLockedInActiveChat);
            }
            await vidWin.webContents
              .executeJavaScript(
                `(() => {
                  const scrollers = Array.from(document.querySelectorAll('main, [role="main"], div')).filter((el) => {
                    const r = el.getBoundingClientRect();
                    return r.left > 240 && r.width > 400 && r.height > 300 && el.scrollHeight > el.clientHeight + 80;
                  });
                  for (const s of scrollers.slice(-3)) s.scrollTop = s.scrollHeight;
                })()`,
                true,
              )
              .catch(() => {});
          }
          const elapsedSec = Math.round((Date.now() - videoStart) / 1000);
          const pct = Math.min(
            pctBase + pctSpan - 2,
            pctBase + 2 + Math.round((elapsedSec / Math.max(60, maxVideoMs / 1000)) * (pctSpan - 4)),
          );
          req.onProgress(
            3,
            pct,
            `กำลังรอวิดีโอ${clipTag}จาก ${req.videoEngine === 'meta_ai' ? 'Meta.ai' : 'Google Flow'} (${elapsedSec} วิ / สูงสุด ${req.timeoutMinutes || 10} นาที)...`,
            generatedImagePath || undefined,
          );

          await vidWin.webContents
            .executeJavaScript(
              makeHudScript(
                `ขั้นตอน 3/4: กำลังสร้างวิดีโอ${clipTag}(${elapsedSec} วิ)`,
                totalClips > 1
                  ? `สร้างต่อเนื่อง ${totalClips} คลิป (คลิปละ ${perClipDurationSec} วิ) แล้วต่อรวมเป็นวิดีโอเดียวอัตโนมัติ`
                  : 'เปิดหน้าต่างนี้ไว้ระหว่างสร้าง ระบบจะดาวน์โหลดเข้าคลังให้อัตโนมัติทันทีที่คลิปเสร็จ',
                'video',
              ),
              true,
            )
            .catch(() => {});

          const blockedUrls = Array.from(seenVideoUrls);
          const blockedStems = Array.from(seenVideoStems);

          const candidateVideo = (await vidWin.webContents
            .executeJavaScript(
              `((baseSet, stemSet, isMeta) => {
                const path = location.pathname || '/';
                if (isMeta && path === '/') {
                  const bodyTxt = document.body?.innerText || '';
                  if (/ฉันช่วยอะไรคุณได้บ้าง|Ask Meta AI anything/i.test(bodyTxt)) return '';
                }
                const normStem = (raw) => {
                  try { const u = new URL(raw); return u.origin + u.pathname; }
                  catch { return (raw || '').split('?')[0] || raw; }
                };
                const base = new Set(baseSet);
                const stems = new Set(stemSet);
                const isSeen = (u) => !u || base.has(u) || stems.has(normStem(u));

                const videos = Array.from(document.querySelectorAll('video'));
                const fresh = [];
                for (const v of videos) {
                  if (v.closest?.('#sellclip-ai-hud, nav, aside, [role="navigation"]')) continue;
                  const r = v.getBoundingClientRect();
                  if (r.left < 220 || Math.min(r.width, r.height) < 120 || Math.max(r.width, r.height) < 180) continue;
                  const src =
                    v.currentSrc ||
                    v.src ||
                    v.querySelector('source')?.src ||
                    v.getAttribute('src') ||
                    '';
                  if (isSeen(src)) continue;
                  const vw = Math.max(v.videoWidth || 0, r.width || 0);
                  const vh = Math.max(v.videoHeight || 0, r.height || 0);
                  if (vw < 150 || vh < 150) continue;
                  if (v.readyState >= 1 || /\\.mp4|fbcdn|googleusercontent|blob:/i.test(src)) {
                    fresh.push(src);
                  }
                }
                if (fresh.length > 0) return fresh[fresh.length - 1];
                const links = Array.from(document.querySelectorAll('a[href*=".mp4"]'));
                for (let i = links.length - 1; i >= 0; i--) {
                  if (links[i].closest?.('#sellclip-ai-hud, nav, aside, [role="navigation"]')) continue;
                  const r = links[i].getBoundingClientRect();
                  if (r.left < 220 || r.width < 30 || r.height < 20) continue;
                  const href = links[i].href || '';
                  if (!isSeen(href)) return href;
                }
                return '';
              })(${JSON.stringify(blockedUrls)}, ${JSON.stringify(blockedStems)}, ${JSON.stringify(req.videoEngine === 'meta_ai')})`,
              true,
            )
            .catch(() => '')) as string;

          if (candidateVideo) {
            if (manualAction === 'USE_LATEST_VIDEO') {
              foundVideoUrl = candidateVideo;
              break;
            }
            await sleep(2500);
            foundVideoUrl = candidateVideo;
            break;
          }

          // Stage 3 self-healing on Meta.ai: detect "คำขอถูกหยุด" / failure OR 50s idle stall!
          // After any retry, ONLY scan text appended AFTER `stage3BodyLenAtRetry` and NEVER fail-fast while still generating!
          if (req.videoEngine === 'meta_ai' && elapsedSec >= 14) {
            const stage3Health = (await vidWin.webContents
              .executeJavaScript(
                `((afterLen) => {
                  const full = document.body?.innerText || '';
                  const stopBtn = Array.from(document.querySelectorAll('button, [role="button"]')).some((b) => {
                    if (b.closest?.('#sellclip-ai-hud')) return false;
                    const r = b.getBoundingClientRect();
                    return r.width >= 12 && r.height >= 12 && /stop|หยุด/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.innerText || ''));
                  });
                  const sliceText = afterLen > 0 ? full.slice(Math.min(full.length, afterLen)) : full.slice(-1400);
                  const isGenerating = stopBtn || /กำลังสร้างวิดีโอ|กำลังสร้าง|generating|animating/i.test(sliceText);
                  const isStopped = /คำขอถูกหยุด|request was stopped|something went wrong|ไม่สามารถสร้างวิดีโอ|วิดีโอแบบนี้.*ไม่ได้|ทำให้ตามที่ขอ.*ไม่ได้|ทำให้ไม่ได้|couldn't generate|unable to generate|can't generate/i.test(sliceText);
                  return { isGenerating, isStopped, bodyLen: full.length };
                })(${stage3Retried ? stage3BodyLenAtRetry : 0})`,
                true,
              )
              .catch(() => ({ isGenerating: true, isStopped: false, bodyLen: 0 }))) as {
              isGenerating: boolean;
              isStopped: boolean;
              bodyLen: number;
            };

            const sinceRetrySec = stage3RetryAt ? Math.round((Date.now() - stage3RetryAt) / 1000) : 999;

            if (!stage3Retried && !stage3Health.isGenerating && (stage3Health.isStopped || elapsedSec >= 50)) {
              stage3Retried = true;
              stage3RetryAt = Date.now();
              req.onProgress(
                3,
                pctBase + 4,
                `Meta.ai ยังไม่เริ่มสร้างวิดีโอ${clipTag}— กำลังส่งคำสั่งซ้ำให้อัตโนมัติ...`,
                generatedImagePath || undefined,
              );
              await dismissMetaPopups(vidWin);
              const retryPrompt =
                clipIdx === 0
                  ? `สร้างวิดีโอสั้นแนวตั้ง ${req.aspectRatio} ความยาว ${perClipDurationSec} วินาที จากภาพที่สร้างด้านบน ให้ภาพเคลื่อนไหวสมจริงเป็นธรรมชาติ${autoSpeechClause} ${vidTextDirectiveShort}${noLaughClause}`
                  : `สร้างวิดีโอต่อเนื่องคลิปที่ ${clipNum}/${totalClips} แนวตั้ง ${req.aspectRatio} ความยาว ${perClipDurationSec} วินาที ต่อจากภาพเฟรมสุดท้ายของคลิปแรก ให้ภาพเคลื่อนไหวสมจริงต่อเนื่องเป็นเรื่องเดียวกัน${continuationSpeechClause} ${vidTextDirectiveShort}${noLaughClause}`;
              activePromptForChat = retryPrompt;
              if (clipIdx > 0 && prevClipLastFramePath && fs.existsSync(prevClipLastFramePath)) {
                await attachImagesToComposer(vidWin, [prevClipLastFramePath]);
              }
              await fillPromptAndSubmit(vidWin, retryPrompt);
              await sleep(3000);
              await ensureInsideActiveMetaChat(vidWin, activeSidebarSnap, retryPrompt, stayLockedInActiveChat);
              stage3BodyLenAtRetry = await safeEval<number>(vidWin, `(() => (document.body?.innerText || '').length)()`, 5_000, stage3Health.bodyLen + 120);
              continue;
            }

            // Extra fallback for Clip 2+ when the original Meta.ai thread stops/refuses: open a clean fresh chat with Clip 1's last frame!
            if (
              clipIdx > 0 &&
              stage3Retried &&
              !stage3FreshChatRetried &&
              !stage3Health.isGenerating &&
              sinceRetrySec >= 16 &&
              (stage3Health.isStopped || sinceRetrySec >= 45)
            ) {
              stage3FreshChatRetried = true;
              stage3RetryAt = Date.now();
              req.onProgress(
                3,
                pctBase + 6,
                `เปิดแชท Meta.ai ใหม่พร้อมเฟรมสุดท้ายจากคลิปก่อนหน้า เพื่อสร้าง${clipTag}ให้ต่อเนื่อง...`,
                generatedImagePath || undefined,
              );
              await loadUrlWithRetry(vidWin, PLATFORM_LOGIN_URLS.meta_ai.studio, /meta\.ai/i);
              await waitForComposerReady(vidWin, 'meta_ai', req.isCancelled, 60_000);
              await installVideoUrlTap();
              await dismissMetaPopups(vidWin);
              const freshSnap = await snapshotMediaUrls(vidWin);
              for (const bv of freshSnap.videos) {
                seenVideoUrls.add(bv);
                seenVideoStems.add(normalizeMediaUrlStem(bv));
              }
              activeSidebarSnap = await snapshotMetaSidebarChats(vidWin);
              stayLockedInActiveChat = false;

              const freshFiles: string[] = [];
              if (prevClipLastFramePath && fs.existsSync(prevClipLastFramePath)) {
                freshFiles.push(prevClipLastFramePath);
              } else if (generatedImagePath && fs.existsSync(generatedImagePath)) {
                freshFiles.push(generatedImagePath);
              }
              if (freshFiles.length > 0) {
                await attachImagesToComposer(vidWin, freshFiles);
              }
              const freshPrompt = `สร้างวิดีโอสมจริงแนวตั้ง ${req.aspectRatio} ความยาว ${perClipDurationSec} วินาที โดยใช้ภาพที่แนบเป็นเฟรมแรกเพื่อเล่าเรื่องต่อจากคลิปก่อนหน้าแบบเนียนต่อเนื่อง รักษาหน้าตาพรีเซนเตอร์ ชุด และสินค้าให้เหมือนภาพต้นฉบับ${continuationSpeechClause} ${vidTextDirectiveShort}${noLaughClause}`;
              activePromptForChat = freshPrompt;
              await fillPromptAndSubmit(vidWin, freshPrompt);
              await sleep(2800);
              await dismissMetaPopups(vidWin);
              await ensurePromptSubmitted(vidWin);
              await ensureInsideActiveMetaChat(vidWin, activeSidebarSnap, freshPrompt, false);
              stayLockedInActiveChat = true;
              stage3BodyLenAtRetry = await safeEval<number>(vidWin, `(() => (document.body?.innerText || '').length)()`, 5_000, 0);
              continue;
            }

            // Already exhausted retries and Meta.ai still stopped/refused (and NOT actively generating) -> fail fast!
            if (
              stage3Retried &&
              (clipIdx === 0 || stage3FreshChatRetried) &&
              !stage3Health.isGenerating &&
              sinceRetrySec >= 18 &&
              stage3Health.isStopped
            ) {
              throw new Error(`Meta.ai หยุดการสร้างวิดีโอ${clipTag}("คำขอถูกหยุด") — ระบบจะเริ่มใหม่ให้อัตโนมัติ`);
            }
          }

          await sleep(3000);
        }

        if (!foundVideoUrl) {
          throw new Error(
            `หมดเวลารอวิดีโอ${clipTag}(${req.timeoutMinutes || 10} นาที) — สามารถกดดาวน์โหลดจากหน้าต่าง AI แล้วนำเข้าที่หน้า คลังวิดีโอ ได้`,
          );
        }

        // Download THIS clip cleanly (to temp if multi-clip, or directly to videos/ if single-clip)
        const dlStepPct = totalClips > 1 ? Math.min(91, pctBase + pctSpan - 1) : 92;
        req.onProgress(
          totalClips > 1 ? 3 : 4,
          dlStepPct,
          totalClips > 1
            ? `กำลังดาวน์โหลด${clipTag}เตรียมนำมาต่อรวมกัน...`
            : 'กำลังดาวน์โหลดวิดีโอและบันทึกลงคลังวิดีโอ...',
          generatedImagePath || undefined,
        );
        const clipOutDir = totalClips > 1 ? store.getMediaDir('temp') : store.getMediaDir('videos');
        const outPath = path.join(clipOutDir, `${req.jobId}_p${clipNum}_${Date.now()}.mp4`);
        let clipSavedPath = '';
        let duplicateBlockedTitle: string | null = null;

        const acceptIfUniqueClip = (candidatePath: string): boolean => {
          if (!fs.existsSync(candidatePath) || fs.statSync(candidatePath).size < 15_000) return false;
          try {
            const h = hashFileSha256(candidatePath);
            if (downloadedClipHashes.has(h)) {
              try {
                fs.unlinkSync(candidatePath);
              } catch {
                // ignore
              }
              return false;
            }
          } catch {
            // ignore
          }
          const dupTitle = isDuplicateVideoOfAnotherProduct(store, candidatePath, req.productId);
          if (dupTitle) {
            duplicateBlockedTitle = dupTitle;
            try {
              fs.unlinkSync(candidatePath);
            } catch {
              // ignore
            }
            return false;
          }
          return true;
        };

        const foundStem = normalizeMediaUrlStem(foundVideoUrl);
        const isDirectHttpsVideo = /^https?:\/\//i.test(foundVideoUrl);
        const matchingNetworkVariants = isDirectHttpsVideo
          ? capturedMp4Urls
              .slice()
              .reverse()
              .filter((u) => /^https?:\/\//i.test(u) && normalizeMediaUrlStem(u) === foundStem)
          : [];
        const candidateUrls = isDirectHttpsVideo
          ? Array.from(new Set([foundVideoUrl, ...matchingNetworkVariants])).filter(Boolean)
          : [];

        let lastDlUiTick = 0;
        const reportDlProgress = (receivedBytes: number, totalBytes: number) => {
          const now = Date.now();
          if (now - lastDlUiTick < 1500) return;
          lastDlUiTick = now;
          const mbRec = (receivedBytes / (1024 * 1024)).toFixed(1);
          const mbTot = totalBytes > 0 ? (totalBytes / (1024 * 1024)).toFixed(1) : '';
          const pctStr = totalBytes > 0 ? ` • ${Math.min(99, Math.round((receivedBytes / totalBytes) * 100))}%` : '';
          const msg = mbTot
            ? `กำลังดาวน์โหลด${clipTag}(${mbRec} / ${mbTot} MB${pctStr})...`
            : `กำลังดาวน์โหลด${clipTag}(${mbRec} MB)...`;
          req.onProgress(totalClips > 1 ? 3 : 4, dlStepPct, msg, generatedImagePath || undefined);
          if (!vidWin.isDestroyed()) {
            void vidWin.webContents
              .executeJavaScript(
                makeHudScript(
                  `ขั้นตอน ${totalClips > 1 ? '3' : '4'}/4: ${msg}`,
                  'กำลังดาวน์โหลดอัตโนมัติ (ไม่ต้องกด Save As)',
                  'video',
                ),
                true,
              )
              .catch(() => {});
          }
        };

        for (const u of candidateUrls) {
          if (req.isCancelled()) throw new Error('ผู้ใช้ยกเลิกการสร้างวิดีโอ');
          if (/^https?:\/\//i.test(u)) {
            for (let dlTry = 0; dlTry < 2; dlTry++) {
              if (req.isCancelled()) throw new Error('ผู้ใช้ยกเลิกการสร้างวิดีโอ');
              const attemptDest = dlTry === 0 ? outPath : outPath.replace(/\.mp4$/i, `_r${dlTry}.mp4`);
              const okNative = await downloadViaChromiumNative(store, vidWin, vidSess, u, attemptDest, {
                isCancelled: req.isCancelled,
                onProgress: reportDlProgress,
              });
              if (okNative && acceptIfUniqueClip(attemptDest)) {
                clipSavedPath = attemptDest;
                break;
              }
              if (duplicateBlockedTitle) break;
              if (dlTry === 0 && !req.isCancelled()) await sleep(1200);
            }
            if (clipSavedPath || duplicateBlockedTitle) break;
          }
          if (req.isCancelled()) throw new Error('ผู้ใช้ยกเลิกการสร้างวิดีโอ');
          const dlVid = await downloadBrowserAsset(vidWin, vidSess, u);
          if (dlVid && dlVid.buf.byteLength >= 15_000) {
            const ext = dlVid.contentType.includes('webm') ? 'webm' : 'mp4';
            const dest = ext === 'mp4' ? outPath : outPath.replace(/\.mp4$/i, '.webm');
            fs.writeFileSync(dest, dlVid.buf);
            if (acceptIfUniqueClip(dest)) {
              clipSavedPath = dest;
              break;
            }
            if (duplicateBlockedTitle) break;
          }
        }

        if (!clipSavedPath && !req.isCancelled()) {
          req.onProgress(
            totalClips > 1 ? 3 : 4,
            dlStepPct,
            `กำลังกดเมนูดาวน์โหลด (••• → ดาวน์โหลด) สำหรับ${clipTag}...`,
            generatedImagePath || undefined,
          );
          const btnDest = outPath.replace(/\.mp4$/i, '_btn.mp4');
          const okOfficial = await tryOfficialDownloadButton(store, vidWin, vidSess, btnDest, {
            isCancelled: req.isCancelled,
            onProgress: reportDlProgress,
          });
          if (okOfficial && acceptIfUniqueClip(btnDest)) {
            clipSavedPath = btnDest;
          }
        }

        if (!clipSavedPath && !req.isCancelled()) {
          req.onProgress(
            totalClips > 1 ? 3 : 4,
            dlStepPct,
            `กำลังบันทึกสตรีม${clipTag}(Stream Capture)...`,
            generatedImagePath || undefined,
          );
          const streamDest = outPath.replace(/\.mp4$/i, '_stream.mp4');
          const okStream = await capturePlayingVideoViaStream(store, vidWin, streamDest);
          if (okStream) {
            const actualStreamPath = fs.existsSync(streamDest) ? streamDest : streamDest.replace(/\.mp4$/i, '.webm');
            if (acceptIfUniqueClip(actualStreamPath)) {
              clipSavedPath = actualStreamPath;
            }
          }
        }

        if (!clipSavedPath && !req.isCancelled() && foundVideoUrl.startsWith('blob:')) {
          const dlBlob = await downloadBrowserAsset(vidWin, vidSess, foundVideoUrl);
          if (dlBlob && dlBlob.buf.byteLength >= 15_000) {
            const ext = dlBlob.contentType.includes('webm') ? 'webm' : 'mp4';
            const dest = ext === 'mp4' ? outPath : outPath.replace(/\.mp4$/i, '.webm');
            fs.writeFileSync(dest, dlBlob.buf);
            if (acceptIfUniqueClip(dest)) {
              clipSavedPath = dest;
            }
          }
        }
        if (req.isCancelled()) throw new Error('ผู้ใช้ยกเลิกการสร้างวิดีโอ');

        if (!clipSavedPath || !fs.existsSync(clipSavedPath)) {
          if (duplicateBlockedTitle) {
            throw new Error(
              `ตรวจพบวิดีโอซ้ำกับสินค้าอื่น ("${String(duplicateBlockedTitle).slice(0, 42)}") — ระบบปฏิเสธเพื่อป้องกันการโพสต์คลิปผิดสินค้าและจะสร้างใหม่ให้อัตโนมัติ`,
            );
          }
          throw new Error(
            `ไม่สามารถดาวน์โหลด${clipTag}อัตโนมัติได้ (พบลิงก์ ${candidateUrls.length} รายการ: ${foundVideoUrl.slice(0, 48)}) — กรุณากดดาวน์โหลดในหน้าต่าง Meta.ai แล้วนำเข้าที่หน้า คลังวิดีโอ`,
          );
        }

        seenVideoUrls.add(foundVideoUrl);
        seenVideoStems.add(foundStem);
        try {
          downloadedClipHashes.add(hashFileSha256(clipSavedPath));
        } catch {
          // ignore
        }
        downloadedClipPaths.push(clipSavedPath);
        // Track multi-clip temp part immediately so if Clip 2+ fails or cancels, Clip 1 never leaks in media/temp/!
        if (totalClips > 1) {
          tempArtifactsToClean.push(clipSavedPath);
        }

        // Extract final crisp frame of Clip `clipNum` so Clip `clipNum + 1` starts seamlessly from the exact ending frame!
        if (clipIdx < totalClips - 1) {
          req.onProgress(
            3,
            Math.min(90, pctBase + pctSpan),
            `ดาวน์โหลด${clipTag}สำเร็จ! กำลังดึงเฟรมสุดท้ายเพื่อสร้างคลิปที่ ${clipNum + 1}/${totalClips} ให้ต่อเนื่อง...`,
            generatedImagePath || undefined,
          );
          const lastFrame = await extractLastFrame(store, clipSavedPath, `${req.jobId}_p${clipNum}_end`);
          if (lastFrame) {
            prevClipLastFramePath = lastFrame;
            tempArtifactsToClean.push(lastFrame);
          }
          await sleep(1000);
        }
      }

      // Detach scoped network listener cleanly
      try {
        vidSess.webRequest.onResponseStarted(null);
      } catch {
        // ignore
      }

      // STAGE 4: If multi-clip (2+ clips), seamlessly stitch into ONE merged video via FFmpeg!
      let savedFinalPath = downloadedClipPaths[0] || '';
      if (downloadedClipPaths.length >= 2) {
        req.onProgress(
          4,
          93,
          `กำลังต่อรวมวิดีโอต่อเนื่องทั้ง ${downloadedClipPaths.length} คลิปเข้าเป็นวิดีโอเดียวด้วย FFmpeg...`,
          generatedImagePath || undefined,
        );
        if (!vidWin.isDestroyed()) {
          await vidWin.webContents
            .executeJavaScript(
              makeHudScript(
                `ขั้นตอน 4/4: กำลังรวม ${downloadedClipPaths.length} คลิปเป็นวิดีโอเดียว...`,
                'ระบบกำลังต่อคลิปทั้งหมดแบบเนียนต่อเนื่องพร้อมเสียงครบถ้วนแล้วเก็บลงคลัง',
                'video',
              ),
              true,
            )
            .catch(() => {});
        }
        const merged = await concatVideoClips(store, downloadedClipPaths, req.jobId);
        savedFinalPath = merged.filePath;
        // Mark temporary part files for cleanup so ONLY the merged single video remains in storage
        for (const tmpPart of downloadedClipPaths) {
          if (tmpPart !== savedFinalPath) tempArtifactsToClean.push(tmpPart);
        }
      }

      if (!savedFinalPath || !fs.existsSync(savedFinalPath)) {
        throw new Error('ไม่สามารถสร้างและรวมไฟล์วิดีโอสุดท้ายได้');
      }

      generationSucceeded = true;
      if (!vidWin.isDestroyed()) {
        await vidWin.webContents
          .executeJavaScript(
            makeHudScript(
              downloadedClipPaths.length >= 2
                ? `✅ รวม ${downloadedClipPaths.length} คลิปเป็นวิดีโอเดียวและบันทึกลงคลังเรียบร้อย!`
                : '✅ สร้างวิดีโอและบันทึกลงคลัง SellClip เรียบร้อย!',
              path.basename(savedFinalPath),
              'video',
            ),
            true,
          )
          .catch(() => {});
      }

      return {
        videoFilePath: savedFinalPath,
        generatedImagePath,
        mergedClipCount: downloadedClipPaths.length,
      };
    } finally {
      // Clean up temporary part clips & bridge frames (never touch the final merged MP4!)
      for (const f of tempArtifactsToClean) {
        try {
          if (f && fs.existsSync(f)) fs.unlinkSync(f);
        } catch {
          // ignore
        }
      }
    }
  } finally {
    activeBrowserJobClosers.delete(req.jobId);
    for (const s of trackedSessions) {
      const nextCnt = Math.max(0, (activeGenerationSessionCounts.get(s) || 1) - 1);
      if (nextCnt === 0) activeGenerationSessionCounts.delete(s);
      else activeGenerationSessionCounts.set(s, nextCnt);
    }
    trackedSessions.clear();
    // Always detach scoped network listener (even on error/cancel) so consecutive Automation clips never leak hooks!
    if (activeWebRequestSession) {
      try {
        activeWebRequestSession.webRequest.onResponseStarted(null);
      } catch {
        // ignore
      }
      activeWebRequestSession = null;
    }
    // Close the browser window synchronously BEFORE returning so Clip #2 never collides with Clip #1's window!
    if (winState.win && !winState.win.isDestroyed()) {
      const wToClose = winState.win;
      if (generationSucceeded && !req.isCancelled()) {
        await sleep(600);
      }
      try {
        if (!wToClose.isDestroyed()) wToClose.close();
      } catch {
        // ignore
      }
      await sleep(350);
    }
  }
}
