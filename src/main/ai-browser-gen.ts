import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ImageGenerationEngine, PlatformId } from '@shared/types';
import type { StudioStore } from './store';
import { inspectSystemTools } from './media';
import { PLATFORM_LOGIN_URLS } from './sessions';

const execFileAsync = promisify(execFile);

export interface BrowserGenRequest {
  jobId: string;
  imageEngine: ImageGenerationEngine;
  videoEngine: 'meta_ai' | 'google_flow';
  imageAccountId: string | null;
  videoAccountId: string | null;
  aspectRatio: '9:16' | '16:9' | '1:1';
  durationSec: number;
  timeoutMinutes: number;
  noLaugh: boolean;
  imagePrompt: string;
  videoPrompt: string;
  presenterImageRef: string | null;
  productImageRef: string | null;
  isCancelled: () => boolean;
  onProgress: (step: 1 | 2 | 3 | 4, progress: number, stageMessage: string, generatedImagePath?: string) => void;
}

export interface BrowserGenResult {
  videoFilePath: string;
  generatedImagePath: string | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  while (Date.now() - started < maxWaitMs) {
    if (isCancelled() || win.isDestroyed()) return false;
    try {
      const ready = await win.webContents.executeJavaScript(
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
        true,
      );
      if (ready) return true;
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

  // Helper to focus composer box cleanly
  const focusComposer = async () => {
    await win.webContents
      .executeJavaScript(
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
        true,
      )
      .catch(() => false);
  };

  // Count images inside composer before attach so we can verify attachment succeeded
  const countComposerImgs = async (): Promise<number> => {
    try {
      return Number(
        await win.webContents.executeJavaScript(
          `(() => {
            const box =
              document.querySelector('[contenteditable="true"][role="textbox"]') ||
              document.querySelector('div[contenteditable="true"]') ||
              document.querySelector('textarea');
            const container = box?.closest('form') || box?.parentElement?.parentElement?.parentElement || document.body;
            return container ? container.querySelectorAll('img').length : 0;
          })()`,
          true,
        ),
      );
    } catch {
      return 0;
    }
  };

  const beforeImgs = await countComposerImgs();

  // 1. Try native CDP DOM.setFileInputFiles (click '+' control at bottom-left of composer if <input type="file"> isn't mounted yet)
  try {
    let hasInput = Boolean(
      await win.webContents.executeJavaScript(`Boolean(document.querySelector('input[type="file"]'))`, true),
    );
    if (!hasInput) {
      const plusCoords = (await win.webContents
        .executeJavaScript(
          `(() => {
            const box =
              document.querySelector('[contenteditable="true"][role="textbox"]') ||
              document.querySelector('div[contenteditable="true"]') ||
              document.querySelector('textarea');
            const boxRect = box ? box.getBoundingClientRect() : null;
            const controls = Array.from(document.querySelectorAll('button, [role="button"]')).filter((b) => {
              if (b.id === 'sellclip-hud-action' || b.closest?.('#sellclip-ai-hud')) return false;
              const r = b.getBoundingClientRect();
              return r.width >= 20 && r.height >= 20 && r.width <= 80 && r.height <= 80;
            });
            // Match explicit '+' / attach / upload aria-label
            const labeled = controls.find((b) => {
              const lbl = ((b.getAttribute('aria-label') || '') + ' ' + (b.innerText || '')).trim().toLowerCase();
              return /^\\+$|attach|upload|add image|add photo|add media|เพิ่มรูป|แนบ|อัปโหลด|สื่อ/i.test(lbl);
            });
            if (labeled) {
              const r = labeled.getBoundingClientRect();
              return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            }
            // Fallback: leftmost circular control directly under left edge of composer (Meta.ai '+' button)
            if (boxRect) {
              const nearLeft = controls.filter((b) => {
                const r = b.getBoundingClientRect();
                return (
                  r.left >= boxRect.left - 35 &&
                  r.left <= boxRect.left + 90 &&
                  r.top >= boxRect.bottom - 15 &&
                  r.bottom <= boxRect.bottom + 95
                );
              });
              if (nearLeft.length > 0) {
                nearLeft.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
                const r = nearLeft[0].getBoundingClientRect();
                return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
              }
            }
            return null;
          })()`,
          true,
        )
        .catch(() => null)) as { x: number; y: number } | null;

      if (plusCoords) {
        win.focus();
        await trustedClickAt(win, plusCoords.x, plusCoords.y);
        await sleep(750);
        hasInput = Boolean(
          await win.webContents.executeJavaScript(`Boolean(document.querySelector('input[type="file"]'))`, true),
        );
      }
    }

    if (hasInput) {
      const dbg = win.webContents.debugger;
      const alreadyAttached = dbg.isAttached();
      if (!alreadyAttached) dbg.attach('1.3');
      try {
        const { root } = (await dbg.sendCommand('DOM.getDocument', { depth: -1 })) as {
          root: { nodeId: number };
        };
        const { nodeIds } = (await dbg.sendCommand('DOM.querySelectorAll', {
          nodeId: root.nodeId,
          selector: 'input[type="file"]',
        })) as { nodeIds: number[] };

        if (nodeIds && nodeIds.length > 0) {
          await dbg.sendCommand('DOM.setFileInputFiles', {
            nodeId: nodeIds[nodeIds.length - 1],
            files: validFiles,
          });
          await sleep(2200);
          // Dismiss any open '+' popover cleanly without touching composer
          win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
          win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
          await sleep(400);
          if ((await countComposerImgs()) > beforeImgs) {
            return true;
          }
        }
      } finally {
        if (!alreadyAttached && dbg.isAttached()) dbg.detach();
      }
    } else {
      // Close popover if opened without mounting file input
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      await sleep(300);
    }
  } catch {
    // proceed to trusted clipboard paste
  }

  // 2. Trusted native Electron clipboard paste (guaranteed JPG/PNG so nativeImage is never empty!)
  try {
    win.focus();
    await focusComposer();
    await sleep(400);
    for (const fp of validFiles) {
      const img = electron.nativeImage.createFromPath(fp);
      if (img.isEmpty()) continue;
      electron.clipboard.writeImage(img);
      await focusComposer();
      await sleep(300);
      win.webContents.paste();
      await sleep(2000);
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

async function fillPromptAndSubmit(
  win: import('electron').BrowserWindow,
  promptText: string,
): Promise<boolean> {
  if (win.isDestroyed()) return false;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const electron = require('electron') as typeof import('electron');

  // Focus composer and locate its bounding box
  const boxCoords = (await win.webContents.executeJavaScript(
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
    true,
  )) as { x: number; y: number; tag: string } | null;

  if (!boxCoords) return false;

  // Click composer with trusted input & paste prompt text (works 100% natively in React/Lexical without wiping attached images!)
  win.focus();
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
    await trustedClickAt(win, boxCoords.x, boxCoords.y);
    await sleep(200);
    await trustedPressEnter(win);
    await sleep(900);
  }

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

async function downloadBrowserAsset(
  win: import('electron').BrowserWindow,
  sess: import('electron').Session,
  assetUrl: string,
): Promise<{ buf: Buffer; contentType: string } | null> {
  if (!assetUrl) return null;

  // Handle blob: URLs inside the page context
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

  // Handle https:// URLs via authenticated partition session
  if (/^https?:\/\//i.test(assetUrl)) {
    try {
      const resp = await sess.fetch(assetUrl, {
        headers: {
          Referer: win.webContents.getURL() || 'https://www.meta.ai/',
        },
        signal: AbortSignal.timeout(45_000),
      });
      if (!resp.ok) return null;
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.byteLength < 1000) return null;
      return { buf, contentType: resp.headers.get('content-type') || 'application/octet-stream' };
    } catch {
      return null;
    }
  }

  return null;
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
  const winState: { win: import('electron').BrowserWindow | null; partition: string } = {
    win: null,
    partition: '',
  };

  const openOrSwitchWindow = async (provider: 'meta_ai' | 'google_flow', acctId: string | null) => {
    const plat: PlatformId = provider;
    const partition = `persist:sellclip-acct-${acctId || provider}`;
    const targetUrl = PLATFORM_LOGIN_URLS[plat].studio;

    if (winState.win && !winState.win.isDestroyed() && winState.partition === partition) {
      winState.win.focus();
      return { win: winState.win, sess: electron.session.fromPartition(partition) };
    }

    if (winState.win && !winState.win.isDestroyed()) {
      winState.win.close();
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
    await win.loadURL(targetUrl);
    return { win, sess: electron.session.fromPartition(partition) };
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

      const baseline = await snapshotMediaUrls(win);
      req.onProgress(2, 34, `กำลังแนบรูปอ้างอิง (${refFiles.length} รูป) และส่ง Prompt สร้างภาพ...`);

      if (refFiles.length > 0) {
        await attachImagesToComposer(win, refFiles);
      }
      // Snapshot attached thumbnail images too so we only pick Meta's newly GENERATED output image!
      const afterAttach = await snapshotMediaUrls(win);
      const ignoredImgs = Array.from(new Set([...baseline.imgs, ...afterAttach.imgs]));

      const ratioLabel =
        req.aspectRatio === '9:16'
          ? 'สัดส่วน 9:16 แนวตั้ง'
          : req.aspectRatio === '16:9'
            ? 'สัดส่วน 16:9 แนวนอน'
            : 'สัดส่วน 1:1 จัตุรัส';
      const fullImgPrompt = req.imagePrompt.startsWith('สร้างภาพ')
        ? req.imagePrompt
        : `สร้างภาพ (${ratioLabel}): ${req.imagePrompt}`;

      await fillPromptAndSubmit(win, fullImgPrompt);

      req.onProgress(2, 42, `กำลังรอ ${req.imageEngine === 'meta_ai' ? 'Meta.ai' : 'Google Flow'} สร้างภาพ...`);
      manualAction = null;
      const imgDeadline = Date.now() + 240_000;
      let foundImgUrl = '';
      let stableCandidate = '';
      let stableHits = 0;

      while (Date.now() < imgDeadline) {
        if (req.isCancelled() || win.isDestroyed()) throw new Error('ยกเลิกการสร้างวิดีโอ');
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

        const candidate = (await win.webContents
          .executeJavaScript(
            `((baseSet) => {
              const base = new Set(baseSet);
              const imgs = Array.from(document.querySelectorAll('img')).filter((img) => {
                const src = img.currentSrc || img.src || '';
                if (!src || base.has(src)) return false;
                if (src.startsWith('data:image/svg')) return false;
                const w = Math.max(img.naturalWidth || 0, img.clientWidth || 0);
                const h = Math.max(img.naturalHeight || 0, img.clientHeight || 0);
                return img.complete && w >= 360 && h >= 360;
              });
              if (imgs.length === 0) return '';
              const last = imgs[imgs.length - 1];
              return last.currentSrc || last.src || '';
            })(${JSON.stringify(ignoredImgs)})`,
            true,
          )
          .catch(() => '')) as string;

      // Check if Meta.ai explicitly stopped/rejected the request so we fail fast instead of hanging 4 minutes
      const requestStopped = Boolean(
        await win.webContents
          .executeJavaScript(
            `(() => {
              const bodyTxt = document.body?.innerText || '';
              return /คำขอถูกหยุด|request was stopped|something went wrong/i.test(bodyTxt);
            })()`,
            true,
          )
          .catch(() => false),
      );
      if (requestStopped && elapsedSec >= 8 && !foundImgUrl) {
        throw new Error('Meta.ai แจ้ง "คำขอถูกหยุด" — กรุณากดสร้างใหม่ (หากเลือกหลายสินค้า ระบบจะรันทีละคลิปให้อัตโนมัติแล้ว)');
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
          generatedImagePath = store.saveBufferToMedia(dl.buf, 'images', ext, 'aigen');
          req.onProgress(2, 54, 'สร้างภาพสำเร็จ! กำลังเริ่มขั้นตอนสร้างวิดีโอจากภาพ...', generatedImagePath);
        }
      }
    }

    // =========================================================================
    // STAGE 3: VIDEO GENERATION (Meta.ai Animate / Google Flow Veo)
    // =========================================================================
    req.onProgress(
      3,
      58,
      `กำลังส่งคำสั่งสร้างวิดีโอไปยัง ${req.videoEngine === 'meta_ai' ? 'Meta.ai' : 'Google Flow (Veo)'}...`,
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

    const vidBaseline = await snapshotMediaUrls(vidWin);
    const noLaughClause = req.noLaugh
      ? ' Do not laugh or grin exaggeratedly; keep a calm, natural, confident facial expression.'
      : '';
    const fullVideoPrompt =
      `Create a vertical ${req.aspectRatio} ${req.durationSec}-second product video: ${req.videoPrompt}${noLaughClause}`.trim();

    let triggeredInPlaceAnimate = false;
    if (sameAccountAndProvider && req.videoEngine === 'meta_ai') {
      // Try clicking Meta.ai's "Animate" / "สร้างวิดีโอ" button right on the newly generated image using trusted click
      const animCoords = (await vidWin.webContents
        .executeJavaScript(
          `(() => {
            const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter((b) => {
              if (b.id === 'sellclip-hud-action' || b.closest?.('#sellclip-ai-hud')) return false;
              const r = b.getBoundingClientRect();
              if (r.width < 16 || r.height < 16 || r.top < 0 || r.bottom > window.innerHeight) return false;
              const txt = ((b.innerText || '') + ' ' + (b.getAttribute('aria-label') || '')).toLowerCase();
              return /animate|สร้างวิดีโอ|ทำเป็นวิดีโอ|เคลื่อนไหว/i.test(txt);
            });
            if (btns.length > 0) {
              const r = btns[btns.length - 1].getBoundingClientRect();
              return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            }
            return null;
          })()`,
          true,
        )
        .catch(() => null)) as { x: number; y: number } | null;

      if (animCoords) {
        await trustedClickAt(vidWin, animCoords.x, animCoords.y);
        triggeredInPlaceAnimate = true;
      }
    }

    if (!triggeredInPlaceAnimate) {
      const filesForVideo: string[] = [];
      if (generatedImagePath && fs.existsSync(generatedImagePath)) {
        filesForVideo.push(generatedImagePath);
      } else {
        const pFile = await ensureLocalImageFile(store, vidSess, req.presenterImageRef, 'ref_pres');
        const prodFile = await ensureLocalImageFile(store, vidSess, req.productImageRef, 'ref_prod');
        if (pFile) filesForVideo.push(pFile);
        if (prodFile) filesForVideo.push(prodFile);
      }

      if (filesForVideo.length > 0) {
        await attachImagesToComposer(vidWin, filesForVideo);
      }
      await fillPromptAndSubmit(vidWin, fullVideoPrompt);
    }

    // Poll up to timeoutMinutes for the generated <video> element
    const maxVideoMs = Math.max(2, Math.min(20, req.timeoutMinutes || 10)) * 60_000;
    const videoStart = Date.now();
    manualAction = null;
    let foundVideoUrl = '';

    while (Date.now() - videoStart < maxVideoMs) {
      if (req.isCancelled() || vidWin.isDestroyed()) {
        throw new Error('ยกเลิกการสร้างวิดีโอ');
      }
      const elapsedSec = Math.round((Date.now() - videoStart) / 1000);
      const pct = Math.min(88, 62 + Math.round((elapsedSec / Math.max(60, maxVideoMs / 1000)) * 25));
      req.onProgress(
        3,
        pct,
        `กำลังรอวิดีโอจาก ${req.videoEngine === 'meta_ai' ? 'Meta.ai' : 'Google Flow'} (${elapsedSec} วิ / สูงสุด ${req.timeoutMinutes || 10} นาที)...`,
        generatedImagePath || undefined,
      );

      await vidWin.webContents
        .executeJavaScript(
          makeHudScript(
            `ขั้นตอน 3/4: กำลังสร้างวิดีโอ (${elapsedSec} วิ)`,
            'เปิดหน้าต่างนี้ไว้ระหว่างสร้าง ระบบจะดาวน์โหลดเข้าคลังให้อัตโนมัติทันทีที่คลิปเสร็จ',
            'video',
          ),
          true,
        )
        .catch(() => {});

      const candidateVideo = (await vidWin.webContents
        .executeJavaScript(
          `((baseSet) => {
            const base = new Set(baseSet);
            const videos = Array.from(document.querySelectorAll('video'));
            const fresh = [];
            for (const v of videos) {
              const src =
                v.currentSrc ||
                v.src ||
                v.querySelector('source')?.src ||
                v.getAttribute('src') ||
                '';
              if (!src || base.has(src)) continue;
              if (v.readyState >= 1 || /\\.mp4|fbcdn|googleusercontent|blob:/i.test(src)) {
                fresh.push(src);
              }
            }
            if (fresh.length > 0) return fresh[fresh.length - 1];
            // Also check explicit download links to mp4
            const links = Array.from(document.querySelectorAll('a[href*=".mp4"], a[download]'));
            for (let i = links.length - 1; i >= 0; i--) {
              const href = links[i].href || '';
              if (href && !base.has(href)) return href;
            }
            return '';
          })(${JSON.stringify(vidBaseline.videos)})`,
          true,
        )
        .catch(() => '')) as string;

      if (candidateVideo) {
        if (manualAction === 'USE_LATEST_VIDEO') {
          foundVideoUrl = candidateVideo;
          break;
        }
        // Small settle delay to ensure video stream is complete
        await sleep(2500);
        foundVideoUrl = candidateVideo;
        break;
      }

      await sleep(3000);
    }

    if (!foundVideoUrl) {
      throw new Error(
        `หมดเวลารอวิดีโอ (${req.timeoutMinutes || 10} นาที) — สามารถกดดาวน์โหลดจากหน้าต่าง AI แล้วนำเข้าที่หน้า คลังวิดีโอ ได้`,
      );
    }

    req.onProgress(4, 92, 'กำลังดาวน์โหลดวิดีโอและบันทึกลงคลังวิดีโอ...', generatedImagePath || undefined);
    const dlVid = await downloadBrowserAsset(vidWin, vidSess, foundVideoUrl);
    if (!dlVid || dlVid.buf.byteLength < 10_000) {
      throw new Error('ไม่สามารถดาวน์โหลดไฟล์วิดีโอจากหน้าต่างเบราว์เซอร์ได้');
    }

    const ext = dlVid.contentType.includes('webm') ? 'webm' : 'mp4';
    const outPath = path.join(store.getMediaDir('videos'), `${req.jobId}_${Date.now()}.${ext}`);
    fs.writeFileSync(outPath, dlVid.buf);

    await vidWin.webContents
      .executeJavaScript(
        makeHudScript('✅ สร้างวิดีโอและบันทึกลงคลัง SellClip เรียบร้อย!', path.basename(outPath), 'video'),
        true,
      )
      .catch(() => {});

    return {
      videoFilePath: outPath,
      generatedImagePath,
    };
  } finally {
    // Keep window closed cleanly only if cancelled; otherwise leave brief visibility or close after 2s
    if (req.isCancelled() && winState.win && !winState.win.isDestroyed()) {
      winState.win.close();
    }
  }
}
