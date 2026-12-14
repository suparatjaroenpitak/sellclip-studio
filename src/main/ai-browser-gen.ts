import fs from 'node:fs';
import path from 'node:path';
import type { ImageGenerationEngine, PlatformId } from '@shared/types';
import type { StudioStore } from './store';
import { PLATFORM_LOGIN_URLS } from './sessions';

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

async function ensureLocalImageFile(
  store: StudioStore,
  sess: import('electron').Session,
  ref: string | null,
  prefix: string,
): Promise<string | null> {
  if (!ref) return null;
  if (fs.existsSync(ref)) return ref;
  if (ref.startsWith('data:image/')) {
    return store.saveDataUrlToMedia(ref, 'temp', prefix);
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
      return store.saveBufferToMedia(buf, 'temp', ext, prefix);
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
 * Attaches local reference images into Meta.ai or Google Flow composer using
 * CDP DOM.setFileInputFiles (primary) with DataTransfer paste fallback.
 */
async function attachImagesToComposer(
  win: import('electron').BrowserWindow,
  filePaths: string[],
): Promise<boolean> {
  const validFiles = filePaths.filter((fp) => fp && fs.existsSync(fp));
  if (validFiles.length === 0 || win.isDestroyed()) return false;

  // 1. Try native CDP DOM.setFileInputFiles on existing <input type="file">
  let attachedViaCdp = false;
  try {
    // First gently check if a file input exists; if not, click an attach/upload "+" button if present
    const hasInput = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('input[type="file"]'))`,
      true,
    );
    if (!hasInput) {
      await win.webContents.executeJavaScript(
        `(() => {
          const btns = Array.from(document.querySelectorAll('button[aria-label], button'));
          const plus = btns.find((b) => {
            const label = (b.getAttribute('aria-label') || b.innerText || '').trim();
            return /^\\+$|attach|upload|add image|add photo|เพิ่มรูป|แนบไฟล์|อัปโหลด/i.test(label);
          });
          if (plus) plus.click();
        })()`,
        true,
      );
      await sleep(700);
    }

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
        // Prefer input accepting images
        await dbg.sendCommand('DOM.setFileInputFiles', {
          nodeId: nodeIds[nodeIds.length - 1],
          files: validFiles,
        });
        attachedViaCdp = true;
      }
    } finally {
      if (!alreadyAttached && dbg.isAttached()) dbg.detach();
    }
  } catch {
    // fall through to DataTransfer paste
  }

  if (attachedViaCdp) {
    await sleep(1600);
    return true;
  }

  // 2. Fallback: Paste real File objects directly into composer via ClipboardEvent / DragEvent
  try {
    const serialized = validFiles.map((fp) => {
      const ext = path.extname(fp).toLowerCase().replace('.', '') || 'jpg';
      const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      return {
        name: path.basename(fp),
        mime,
        b64: fs.readFileSync(fp).toString('base64'),
      };
    });

    await win.webContents.executeJavaScript(
      `((filesData) => {
        const box =
          document.querySelector('[contenteditable="true"][role="textbox"]') ||
          document.querySelector('div[contenteditable="true"]') ||
          document.querySelector('textarea');
        if (!box) return false;
        box.focus();
        const dt = new DataTransfer();
        for (const f of filesData) {
          const bin = atob(f.b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          dt.items.add(new File([bytes], f.name, { type: f.mime }));
        }
        const pasteEvt = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt,
        });
        box.dispatchEvent(pasteEvt);
        return true;
      })(${JSON.stringify(serialized)})`,
      true,
    );
    await sleep(1800);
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
  const filled = await win.webContents.executeJavaScript(
    `((text) => {
      const selectors = [
        '[contenteditable="true"][role="textbox"]',
        'div[contenteditable="true"]',
        'textarea',
      ];
      let box = null;
      for (const sel of selectors) {
        const list = Array.from(document.querySelectorAll(sel));
        for (const el of list) {
          const r = el.getBoundingClientRect();
          if (r.width >= 120 && r.height >= 20) {
            box = el;
            break;
          }
        }
        if (box) break;
      }
      if (!box) return false;
      box.focus();
      if (box.tagName === 'TEXTAREA' || box.tagName === 'INPUT') {
        const proto = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
        if (proto && proto.set) proto.set.call(box, text);
        else box.value = text;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        box.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        document.execCommand('selectAll', false);
        document.execCommand('insertText', false, text);
        box.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
      }
      return true;
    })(${JSON.stringify(promptText)})`,
    true,
  );
  if (!filled) return false;

  await sleep(900);

  // Click Send / Submit / Generate button or press Enter
  await win.webContents.executeJavaScript(
    `(() => {
      const sendCandidates = Array.from(document.querySelectorAll('button')).filter((b) => {
        if (b.disabled || b.id === 'sellclip-hud-action' || b.closest?.('#sellclip-ai-hud')) return false;
        const r = b.getBoundingClientRect();
        if (r.width < 16 || r.height < 16) return false;
        const label = ((b.getAttribute('aria-label') || '') + ' ' + (b.innerText || '')).toLowerCase();
        return /send|submit|generate|create|ส่ง|สร้าง|arrow|up/i.test(label);
      });
      if (sendCandidates.length > 0) {
        sendCandidates[sendCandidates.length - 1].click();
        return true;
      }
      const box =
        document.querySelector('[contenteditable="true"][role="textbox"]') ||
        document.querySelector('div[contenteditable="true"]') ||
        document.querySelector('textarea');
      if (box) {
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
        return true;
      }
      return false;
    })()`,
    true,
  );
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
            })(${JSON.stringify(baseline.imgs)})`,
            true,
          )
          .catch(() => '')) as string;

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
      // Try clicking Meta.ai's "Animate" / "สร้างวิดีโอ" button right on the newly generated image
      triggeredInPlaceAnimate = Boolean(
        await vidWin.webContents
          .executeJavaScript(
            `(() => {
              const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter((b) => {
                if (b.id === 'sellclip-hud-action' || b.closest?.('#sellclip-ai-hud')) return false;
                const txt = ((b.innerText || '') + ' ' + (b.getAttribute('aria-label') || '')).toLowerCase();
                return /animate|สร้างวิดีโอ|ทำเป็นวิดีโอ|เคลื่อนไหว|video/i.test(txt);
              });
              if (btns.length > 0) {
                btns[btns.length - 1].click();
                return true;
              }
              return false;
            })()`,
            true,
          )
          .catch(() => false),
      );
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
