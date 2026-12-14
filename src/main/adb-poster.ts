import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { PostPlatform } from '@shared/types';
import type { StudioStore } from './store';
import { inspectSystemTools } from './media';
import { PLATFORM_LOGIN_URLS } from './sessions';

const execFileAsync = promisify(execFile);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runAdb(
  adbPath: string,
  serial: string,
  args: string[],
  timeoutMs = 30_000,
): Promise<string> {
  const fullArgs = serial ? ['-s', serial, ...args] : args;
  const { stdout } = await execFileAsync(adbPath, fullArgs, {
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}

export interface AdbDeviceDiagnostics {
  ok: boolean;
  serial: string;
  androidVersion: string;
  resolution: string;
  shopeeInstalled: boolean;
  tiktokInstalled: boolean;
  adbKeyboardInstalled: boolean;
  message: string;
}

export async function inspectAdbDevice(
  store: StudioStore,
  serial: string,
): Promise<AdbDeviceDiagnostics> {
  const tools = await inspectSystemTools(store);
  if (!tools.adbPath) {
    return {
      ok: false,
      serial,
      androidVersion: '',
      resolution: '',
      shopeeInstalled: false,
      tiktokInstalled: false,
      adbKeyboardInstalled: false,
      message: 'ไม่พบคำสั่ง adb ในเครื่อง กรุณาติดตั้ง Android Platform Tools หรือระบุ path ในหน้าตั้งค่า',
    };
  }
  try {
    const [ver, size, shopeePkg, tiktokPkg, imes] = await Promise.all([
      runAdb(tools.adbPath, serial, ['shell', 'getprop', 'ro.build.version.release']).catch(() => ''),
      runAdb(tools.adbPath, serial, ['shell', 'wm', 'size']).catch(() => ''),
      runAdb(tools.adbPath, serial, ['shell', 'pm', 'path', 'com.shopee.th']).catch(() => ''),
      runAdb(tools.adbPath, serial, ['shell', 'pm', 'path', 'com.ss.android.ugc.trill']).catch(() => ''),
      runAdb(tools.adbPath, serial, ['shell', 'ime', 'list', '-s']).catch(() => ''),
    ]);
    const resMatch = size.match(/(\d+x\d+)/);
    const adbKb = /adbkeyboard/i.test(imes);
    const hasShopee = shopeePkg.includes('package:');
    return {
      ok: true,
      serial,
      androidVersion: ver.trim() || 'Android',
      resolution: resMatch?.[1] || 'Unknown',
      shopeeInstalled: hasShopee,
      tiktokInstalled: tiktokPkg.includes('package:'),
      adbKeyboardInstalled: adbKb,
      message: hasShopee
        ? `พร้อมใช้งาน (Android ${ver.trim()}${adbKb ? ' • ADBKeyboard พร้อมพิมพ์ไทย' : ''})`
        : 'เชื่อมต่อมือถือสำเร็จ แต่ยังไม่พบแอป Shopee (com.shopee.th)',
    };
  } catch (err) {
    return {
      ok: false,
      serial,
      androidVersion: '',
      resolution: '',
      shopeeInstalled: false,
      tiktokInstalled: false,
      adbKeyboardInstalled: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function captureAdbScreenshot(
  store: StudioStore,
  serial: string,
): Promise<{ ok: boolean; dataUrl?: string; error?: string }> {
  const tools = await inspectSystemTools(store);
  if (!tools.adbPath) return { ok: false, error: 'ADB not available' };
  try {
    const { stdout } = await execFileAsync(tools.adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], {
      windowsHide: true,
      encoding: 'buffer' as unknown as BufferEncoding,
      maxBuffer: 20 * 1024 * 1024,
      timeout: 15_000,
    });
    const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout, 'binary');
    if (buf.byteLength < 100) return { ok: false, error: 'Empty screenshot' };
    return { ok: true, dataUrl: `data:image/png;base64,${buf.toString('base64')}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

interface UiNode {
  text: string;
  desc: string;
  resId: string;
  clickable: boolean;
  cx: number;
  cy: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function parseUiDumpXml(xml: string): UiNode[] {
  const nodes: UiNode[] = [];
  const nodeRe = /<node\s+([^>]+?)\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = nodeRe.exec(xml)) !== null) {
    const attrs = m[1];
    const getAttr = (k: string) => {
      const am = new RegExp(`${k}="([^"]*)"`).exec(attrs);
      return am ? am[1] : '';
    };
    const bounds = getAttr('bounds');
    const bm = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(bounds);
    if (!bm) continue;
    const x1 = Number(bm[1]);
    const y1 = Number(bm[2]);
    const x2 = Number(bm[3]);
    const y2 = Number(bm[4]);
    nodes.push({
      text: getAttr('text'),
      desc: getAttr('content-desc'),
      resId: getAttr('resource-id'),
      clickable: getAttr('clickable') === 'true',
      x1,
      y1,
      x2,
      y2,
      cx: Math.round((x1 + x2) / 2),
      cy: Math.round((y1 + y2) / 2),
    });
  }
  return nodes;
}

async function dumpUiNodes(adbPath: string, serial: string): Promise<UiNode[]> {
  try {
    await runAdb(adbPath, serial, ['shell', 'uiautomator', 'dump', '/sdcard/sellclip_ui.xml'], 15_000);
    const xml = await runAdb(adbPath, serial, ['shell', 'cat', '/sdcard/sellclip_ui.xml'], 15_000);
    return parseUiDumpXml(xml);
  } catch {
    return [];
  }
}

async function tapMatchingNode(
  adbPath: string,
  serial: string,
  matcher: (n: UiNode) => boolean,
  retries = 3,
  delayMs = 1500,
): Promise<UiNode | null> {
  for (let i = 0; i < retries; i++) {
    const nodes = await dumpUiNodes(adbPath, serial);
    const hit = nodes.find(matcher);
    if (hit && hit.cx > 0 && hit.cy > 0) {
      await runAdb(adbPath, serial, ['shell', 'input', 'tap', String(hit.cx), String(hit.cy)]);
      await sleep(delayMs);
      return hit;
    }
    await sleep(delayMs);
  }
  return null;
}

async function inputUnicodeTextOnPhone(
  adbPath: string,
  serial: string,
  text: string,
  hasAdbKeyboard: boolean,
): Promise<void> {
  if (!text.trim()) return;
  if (hasAdbKeyboard) {
    const b64 = Buffer.from(text, 'utf-8').toString('base64');
    await runAdb(adbPath, serial, ['shell', 'am', 'broadcast', '-a', 'ADB_INPUT_B64', '--es', 'msg', b64]).catch(
      () => {},
    );
    await sleep(600);
    return;
  }
  // Fallback: copy to Android clipboard (Android 12+ cmd clipboard) and paste via KEYCODE_PASTE (279)
  const safeEsc = text.replace(/'/g, "'\\''");
  await runAdb(adbPath, serial, ['shell', `cmd clipboard set-text '${safeEsc}'`]).catch(() => {});
  await sleep(300);
  await runAdb(adbPath, serial, ['shell', 'input', 'keyevent', '279']).catch(() => {});
  await sleep(500);
}

export interface AdbShopeePostRequest {
  serial: string;
  videoFilePath: string;
  caption: string;
  hashtags: string[];
  affiliateLink: string;
  aiLabel: boolean;
  autoSubmit?: boolean;
  onStep?: (stepMsg: string) => void;
}

export interface AdbShopeePostResult {
  ok: boolean;
  submitted: boolean;
  steps: string[];
  summary: string;
}

/**
 * Real Android ADB automation for posting Shopee Video from a bound USB Android device:
 * pushes MP4 -> triggers MediaScanner -> opens Shopee (com.shopee.th) -> Live & Video ->
 * selects clip -> fills caption -> attaches Affiliate link -> toggles AI label -> posts.
 */
export async function publishShopeeVideoViaAdb(
  store: StudioStore,
  req: AdbShopeePostRequest,
): Promise<AdbShopeePostResult> {
  const steps: string[] = [];
  const logStep = (msg: string) => {
    steps.push(msg);
    req.onStep?.(msg);
  };

  const tools = await inspectSystemTools(store);
  if (!tools.adbPath) {
    throw new Error('ไม่พบ ADB ในเครื่อง กรุณาติดตั้ง Android Platform Tools หรือระบุ path ในหน้าตั้งค่า');
  }
  if (!req.videoFilePath || !fs.existsSync(req.videoFilePath)) {
    throw new Error('ไม่พบไฟล์วิดีโอในเครื่องสำหรับส่งเข้ามือถือ');
  }

  const adb = tools.adbPath;
  const diag = await inspectAdbDevice(store, req.serial);
  if (!diag.ok) {
    throw new Error(`ไม่สามารถเชื่อมต่อมือถือ ${req.serial}: ${diag.message}`);
  }
  if (!diag.shopeeInstalled) {
    throw new Error(`ไม่พบแอป Shopee (com.shopee.th) บนมือถือ ${req.serial}`);
  }

  // 1. Wake screen & push video
  logStep(`📱 เชื่อมต่อมือถือ ${req.serial} (${diag.resolution})`);
  await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']).catch(() => {});
  await runAdb(adb, req.serial, ['shell', 'mkdir', '-p', '/sdcard/DCIM/SellClip']).catch(() => {});

  const safeName = `sellclip_${Date.now()}${path.extname(req.videoFilePath) || '.mp4'}`;
  const remotePath = `/sdcard/DCIM/SellClip/${safeName}`;
  logStep(`📤 กำลังส่งไฟล์วิดีโอเข้ามือถือ (${safeName})...`);
  await runAdb(adb, req.serial, ['push', req.videoFilePath, remotePath], 60_000);

  // 2. Refresh Android MediaStore so Shopee immediately sees the new video
  logStep('🔄 สแกนแกลเลอรีมือถือให้เห็นคลิปใหม่ทันที...');
  await runAdb(adb, req.serial, [
    'shell',
    'am',
    'broadcast',
    '-a',
    'android.intent.action.MEDIA_SCANNER_SCAN_FILE',
    '-d',
    `file://${remotePath}`,
  ]).catch(() => {});
  await sleep(1400);

  // 3. Launch Shopee app
  logStep('🛍️ เปิดแอป Shopee บนมือถือ...');
  await runAdb(adb, req.serial, [
    'shell',
    'monkey',
    '-p',
    'com.shopee.th',
    '-c',
    'android.intent.category.LAUNCHER',
    '1',
  ]);
  await sleep(3800);

  // 4. Navigate to Live & Video tab
  logStep('🎬 ไปที่แท็บ Live & Video...');
  const videoTab = await tapMatchingNode(
    adb,
    req.serial,
    (n) => /live\s*&\s*video|video|วิดีโอ/i.test(`${n.text} ${n.desc}`) && n.cy > 900,
    3,
    2000,
  );
  if (videoTab) {
    logStep('✓ เข้าหน้า Live & Video แล้ว');
  }

  // 5. Tap Create / Upload (+) button
  const createBtn = await tapMatchingNode(
    adb,
    req.serial,
    (n) =>
      /create|post\s*video|upload|สร้าง|โพสต์วิดีโอ|กล้อง|camera/i.test(`${n.text} ${n.desc} ${n.resId}`) &&
      n.cy < 500,
    2,
    1800,
  );
  if (createBtn) {
    logStep('✓ เปิดหน้าสร้างวิดีโอ Shopee');
    // Tap Gallery / Album / อัปโหลด
    await tapMatchingNode(
      adb,
      req.serial,
      (n) => /gallery|album|upload|อัปโหลด|คลังภาพ|อัลบั้ม/i.test(`${n.text} ${n.desc}`),
      2,
      1800,
    );
    // Tap newest clip (first video cell in gallery)
    const nodes = await dumpUiNodes(adb, req.serial);
    const thumb = nodes.find((n) => n.y1 > 220 && n.y2 < 1400 && n.x2 - n.x1 > 120 && n.y2 - n.y1 > 120);
    if (thumb) {
      await runAdb(adb, req.serial, ['shell', 'input', 'tap', String(thumb.cx), String(thumb.cy)]);
      await sleep(1400);
    }
    // Tap Next / ถัดไป (up to twice: selector -> editor -> post screen)
    for (let step = 0; step < 2; step++) {
      const nextBtn = await tapMatchingNode(
        adb,
        req.serial,
        (n) => /^(next|ถัดไป|ดำเนินการต่อ)$/i.test(n.text.trim()),
        2,
        1800,
      );
      if (nextBtn) logStep(`✓ กดถัดไป (${step + 1}/2)`);
    }
  }

  // 6. Fill Caption & Hashtags
  const fullCaption = [req.caption, req.hashtags.join(' ')].filter(Boolean).join('\n').trim();
  const captionBox = await tapMatchingNode(
    adb,
    req.serial,
    (n) => /caption|description|คำอธิบาย|แคปชัน|บอกเล่า/i.test(`${n.text} ${n.desc} ${n.resId}`),
    2,
    1000,
  );
  if (captionBox && fullCaption) {
    logStep('✍️ กรอกแคปชันและแฮชแท็ก...');
    await inputUnicodeTextOnPhone(adb, req.serial, fullCaption, diag.adbKeyboardInstalled);
  }

  // 7. Attach Affiliate Product Link
  if (req.affiliateLink) {
    const addProdBtn = await tapMatchingNode(
      adb,
      req.serial,
      (n) => /add\s*product|เพิ่มสินค้า|แท็กสินค้า|สินค้า/i.test(`${n.text} ${n.desc}`),
      2,
      1800,
    );
    if (addProdBtn) {
      logStep('🛒 แนบสินค้าจากลิงก์ Affiliate...');
      const linkTab = await tapMatchingNode(
        adb,
        req.serial,
        (n) => /link|ลิงก์|วางลิงก์|affiliate/i.test(`${n.text} ${n.desc}`),
        2,
        1200,
      );
      if (linkTab) {
        await inputUnicodeTextOnPhone(adb, req.serial, req.affiliateLink, diag.adbKeyboardInstalled);
        await tapMatchingNode(
          adb,
          req.serial,
          (n) => /^(add|confirm|ok|เพิ่ม|ยืนยัน|ตกลง)$/i.test(n.text.trim()),
          2,
          1400,
        );
      }
    }
  }

  // 8. Toggle AI label if requested
  if (req.aiLabel) {
    const aiToggle = await tapMatchingNode(
      adb,
      req.serial,
      (n) => /ai[\s-]*generated|สร้างโดย\s*ai|ป้ายกำกับ\s*ai/i.test(`${n.text} ${n.desc}`),
      1,
      900,
    );
    if (aiToggle) logStep('🤖 เปิดป้ายกำกับเนื้อหา AI แล้ว');
  }

  // 9. Submit Post if autoSubmit enabled
  let submitted = false;
  if (req.autoSubmit !== false) {
    const postBtn = await tapMatchingNode(
      adb,
      req.serial,
      (n) => /^(post|publish|โพสต์|เผยแพร่)$/i.test(n.text.trim()),
      2,
      2000,
    );
    if (postBtn) {
      submitted = true;
      logStep('✅ กดโพสต์ Shopee Video เรียบร้อย!');
    } else {
      logStep('ℹ️ ส่งวิดีโอเข้ามือถือและเปิด Shopee แล้ว — ตรวจสอบและกดปุ่ม "โพสต์" บนจอมือถือได้เลย');
    }
  }

  return {
    ok: true,
    submitted,
    steps,
    summary: submitted
      ? `โพสต์ Shopee Video ผ่านมือถือ ${req.serial} สำเร็จ!`
      : `ส่งวิดีโอ (${safeName}) เข้ามือถือ ${req.serial} และเปิด Shopee พร้อมโพสต์แล้ว`,
  };
}

/**
 * Browser composer auto-upload helper for TikTok Studio & Facebook Reels on Desktop Electron:
 * opens the account's isolated session window, attaches the MP4 via CDP DOM.setFileInputFiles,
 * and pre-fills caption + hashtags so the user can review & publish with 1 click.
 */
export async function publishVideoViaBrowserSession(options: {
  accountId: string;
  platform: PostPlatform;
  videoFilePath: string | null;
  captionText: string;
  affiliateLink: string;
}): Promise<{ opened: boolean; url: string; attachedFile: boolean; filledCaption: boolean }> {
  const target = PLATFORM_LOGIN_URLS[options.platform];
  const url = target.studio;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as typeof import('electron');
    const partition = `persist:sellclip-acct-${options.accountId}`;
    const win = new electron.BrowserWindow({
      width: 1220,
      height: 840,
      title: `SellClip Publish — ${target.label}`,
      autoHideMenuBar: true,
      webPreferences: {
        partition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    await win.loadURL(url);
    await sleep(3000);

    let attachedFile = false;
    let filledCaption = false;

    if (options.videoFilePath && fs.existsSync(options.videoFilePath) && !win.isDestroyed()) {
      try {
        const dbg = win.webContents.debugger;
        if (!dbg.isAttached()) dbg.attach('1.3');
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
              nodeId: nodeIds[0],
              files: [options.videoFilePath],
            });
            attachedFile = true;
            await sleep(2500);
          }
        } finally {
          if (dbg.isAttached()) dbg.detach();
        }
      } catch {
        // user can pick file manually if composer isn't logged in yet
      }
    }

    if (options.captionText && !win.isDestroyed()) {
      filledCaption = Boolean(
        await win.webContents
          .executeJavaScript(
            `((text) => {
              const box =
                document.querySelector('[contenteditable="true"][role="textbox"]') ||
                document.querySelector('.public-DraftEditor-content') ||
                document.querySelector('div[contenteditable="true"]') ||
                document.querySelector('textarea');
              if (!box) return false;
              box.focus();
              document.execCommand('insertText', false, text);
              box.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
              return true;
            })(${JSON.stringify(options.captionText)})`,
            true,
          )
          .catch(() => false),
      );
    }

    return { opened: true, url, attachedFile, filledCaption };
  } catch {
    return { opened: false, url, attachedFile: false, filledCaption: false };
  }
}
