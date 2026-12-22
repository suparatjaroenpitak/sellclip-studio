import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type { PostPlatform } from '@shared/types';
import type { StudioStore } from './store';
import { formatShopeeCaptionWithHashtags } from './llm';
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
  shopeeCheckOk?: boolean;
  tiktokInstalled: boolean;
  adbKeyboardInstalled: boolean;
  message: string;
}

async function checkAndroidPackageInstalled(
  adbPath: string,
  serial: string,
  pkg: string,
): Promise<{ installed: boolean; checkedOk: boolean }> {
  let sawSuccessfulCommand = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const pOut = await runAdb(adbPath, serial, ['shell', 'pm', 'path', pkg], 10_000);
      sawSuccessfulCommand = true;
      if (pOut.includes('package:')) return { installed: true, checkedOk: true };
    } catch {
      // transient ADB/pm hiccup -> try alternate commands below
    }
    try {
      const cOut = await runAdb(adbPath, serial, ['shell', 'cmd', 'package', 'path', pkg], 10_000);
      sawSuccessfulCommand = true;
      if (cOut.includes('package:')) return { installed: true, checkedOk: true };
    } catch {
      // try pm list packages
    }
    try {
      const lOut = await runAdb(adbPath, serial, ['shell', 'pm', 'list', 'packages', '--user', '0', pkg], 10_000);
      if (lOut.includes(`package:${pkg}`)) return { installed: true, checkedOk: true };
      if (lOut.trim().length > 0 || sawSuccessfulCommand) {
        sawSuccessfulCommand = true;
      }
    } catch {
      // retry after brief pause
    }
    if (attempt < 2) await sleep(800);
  }
  return { installed: false, checkedOk: sawSuccessfulCommand };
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
      shopeeCheckOk: false,
      tiktokInstalled: false,
      adbKeyboardInstalled: false,
      message: 'ไม่พบคำสั่ง adb ในเครื่อง กรุณาติดตั้ง Android Platform Tools หรือระบุ path ในหน้าตั้งค่า',
    };
  }
  try {
    const [ver, size, shopeeCheck, tiktokPkg, allImes, adbKbPkg] = await Promise.all([
      runAdb(tools.adbPath, serial, ['shell', 'getprop', 'ro.build.version.release']).catch(() => ''),
      runAdb(tools.adbPath, serial, ['shell', 'wm', 'size']).catch(() => ''),
      checkAndroidPackageInstalled(tools.adbPath, serial, 'com.shopee.th'),
      runAdb(tools.adbPath, serial, ['shell', 'pm', 'path', 'com.ss.android.ugc.trill']).catch(() => ''),
      // Use `ime list -a -s` (ALL installed IMEs, not just enabled!) so HyperOS/Android 15 disabling an idle IME overnight never hides ADBKeyboard!
      runAdb(tools.adbPath, serial, ['shell', 'ime', 'list', '-a', '-s']).catch(() => ''),
      runAdb(tools.adbPath, serial, ['shell', 'pm', 'path', 'com.android.adbkeyboard']).catch(() => ''),
    ]);
    const resMatch = size.match(/(\d+x\d+)/);
    const adbKb = /adbkeyboard/i.test(allImes) || adbKbPkg.includes('package:');
    const hasShopee = shopeeCheck.installed;
    const deviceResponsive = Boolean(ver.trim() || resMatch?.[1]);
    const reliableMissing = !hasShopee && shopeeCheck.checkedOk && deviceResponsive;
    return {
      ok: deviceResponsive || hasShopee || shopeeCheck.checkedOk,
      serial,
      androidVersion: ver.trim() || 'Android',
      resolution: resMatch?.[1] || 'Unknown',
      shopeeInstalled: hasShopee,
      shopeeCheckOk: shopeeCheck.checkedOk && deviceResponsive,
      tiktokInstalled: tiktokPkg.includes('package:'),
      adbKeyboardInstalled: adbKb,
      message: hasShopee
        ? `พร้อมใช้งาน (Android ${ver.trim()}${adbKb ? ' • ADBKeyboard พร้อมพิมพ์ไทย' : ''})`
        : reliableMissing
          ? 'เชื่อมต่อมือถือสำเร็จ แต่ยังไม่พบแอป Shopee (com.shopee.th)'
          : `การเชื่อมต่อ ADB ขัดข้องชั่วคราวขณะตรวจสอบมือถือ ${serial} — กรุณาลองใหม่หรือเช็กสาย USB`,
    };
  } catch (err) {
    return {
      ok: false,
      serial,
      androidVersion: '',
      resolution: '',
      shopeeInstalled: false,
      shopeeCheckOk: false,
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
  className: string;
  clickable: boolean;
  cx: number;
  cy: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function decodeXmlEntities(s: string): string {
  if (!s || !s.includes('&')) return s;
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)));
}

function parseUiDumpXml(xml: string): UiNode[] {
  const nodes: UiNode[] = [];
  const nodeRe = /<node\s+([^>]+?)\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = nodeRe.exec(xml)) !== null) {
    const attrs = m[1];
    const getAttr = (k: string) => {
      const am = new RegExp(`${k}="([^"]*)"`).exec(attrs);
      return am ? decodeXmlEntities(am[1]) : '';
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
      className: getAttr('class'),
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
  for (const useCompressed of [true, false]) {
    try {
      const args = useCompressed
        ? ['shell', 'uiautomator', 'dump', '--compressed', '/sdcard/sellclip_ui.xml']
        : ['shell', 'uiautomator', 'dump', '/sdcard/sellclip_ui.xml'];
      const dumpOut = await runAdb(adbPath, serial, args, 12_000);
      if (/dumped to/i.test(dumpOut)) {
        const xml = await runAdb(adbPath, serial, ['shell', 'cat', '/sdcard/sellclip_ui.xml'], 12_000);
        const parsed = parseUiDumpXml(xml);
        if (parsed.length > 0) return parsed;
      }
    } catch {
      // retry once without --compressed
    }
    if (useCompressed) await sleep(220);
  }
  return [];
}

async function getCurrentActivity(adbPath: string, serial: string): Promise<string> {
  try {
    const out = await runAdb(adbPath, serial, ['shell', 'dumpsys', 'window'], 10_000);
    const focusMatch = out.match(/mCurrentFocus=Window\{[^\n]*\s+([a-zA-Z0-9_.]+\/[a-zA-Z0-9_.]+)/);
    if (focusMatch) return focusMatch[1];
    const appMatch = out.match(/mFocusedApp=ActivityRecord\{[^\n]*\s+([a-zA-Z0-9_.]+\/[a-zA-Z0-9_.]+)/);
    if (appMatch) return appMatch[1];
  } catch {
    // ignore
  }
  return '';
}

async function hideKeyboardSafely(adbPath: string, serial: string): Promise<void> {
  try {
    const imOut = await runAdb(adbPath, serial, ['shell', 'dumpsys', 'input_method'], 8_000);
    if (/mInputShown=true/i.test(imOut)) {
      await runAdb(adbPath, serial, ['shell', 'input', 'keyevent', 'KEYCODE_BACK']).catch(() => {});
      await sleep(700);
    }
  } catch {
    // ignore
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
      await safeTap(adbPath, serial, hit.cx, hit.cy);
      await sleep(delayMs);
      return hit;
    }
    await sleep(delayMs);
  }
  return null;
}

async function getScreenDimensions(adbPath: string, serial: string): Promise<{ w: number; h: number }> {
  try {
    const out = await runAdb(adbPath, serial, ['shell', 'wm', 'size'], 10_000);
    const m = out.match(/Override size:\s*(\d+)x(\d+)/i) || out.match(/Physical size:\s*(\d+)x(\d+)/i);
    if (m) return { w: Number(m[1]), h: Number(m[2]) };
  } catch {
    // fallback
  }
  return { w: 1080, h: 2400 };
}

async function safeTap(adbPath: string, serial: string, x: number, y: number): Promise<void> {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const { stderr } = await execFileAsync(adbPath, ['-s', serial, 'shell', 'input', 'tap', String(rx), String(ry)], {
    windowsHide: true,
    timeout: 15_000,
  });
  if (/INJECT_EVENTS|SecurityException/i.test(stderr || '')) {
    throw new Error(
      'มือถือไม่อนุญาตให้ ADB แตะหน้าจอ — กรุณาเปิด "การแก้ไขข้อบกพร่อง USB (การตั้งค่าความปลอดภัย)" ในตัวเลือกสำหรับนักพัฒนาบนมือถือ',
    );
  }
}

async function ensureAdbKeyboardSelected(adbPath: string, serial: string): Promise<boolean> {
  try {
    await runAdb(adbPath, serial, ['shell', 'ime', 'enable', 'com.android.adbkeyboard/.AdbIME'], 10_000).catch(() => {});
    await runAdb(adbPath, serial, ['shell', 'ime', 'set', 'com.android.adbkeyboard/.AdbIME'], 10_000).catch(() => {});
    const cur = (
      await runAdb(adbPath, serial, ['shell', 'settings', 'get', 'secure', 'default_input_method'], 8_000).catch(() => '')
    ).trim();
    return /adbkeyboard/i.test(cur);
  } catch {
    return false;
  }
}

async function clearFocusedEditText(
  adbPath: string,
  serial: string,
  hasAdbKeyboard: boolean,
): Promise<void> {
  if (hasAdbKeyboard) {
    await ensureAdbKeyboardSelected(adbPath, serial);
    await runAdb(adbPath, serial, ['shell', 'am', 'broadcast', '-a', 'ADB_CLEAR_TEXT']).catch(() => {});
    await sleep(220);
    await runAdb(adbPath, serial, ['shell', 'am', 'broadcast', '-a', 'ADB_CLEAR_TEXT']).catch(() => {});
    await sleep(220);
    return;
  }
  // Safe fallback without Ctrl+A keycombination (HyperOS/Gboard can hijack meta combos into language picker!)
  await runAdb(adbPath, serial, ['shell', 'input', 'keyevent', 'KEYCODE_MOVE_END']).catch(() => {});
  await runAdb(adbPath, serial, ['shell', 'input', 'keyevent', '--longpress', '67']).catch(() => {});
  await sleep(250);
}

async function resolveShopeeCanonicalUrl(url: string): Promise<string | null> {
  if (!/^https?:\/\/(?:s\.shopee\.co\.th|shp\.ee)\//i.test(url)) return null;
  try {
    const resp = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(8_000),
    });
    const loc = resp.headers.get('location') || '';
    // Strictly match a REAL non-zero shopId (never product/0/ or affiliate.shopee.co.th portal!)
    const m =
      loc.match(/\/(?:opaanlp|product)\/([1-9]\d{3,14})\/(\d{7,19})/i) ||
      loc.match(/-i\.([1-9]\d{3,14})\.(\d{7,19})/);
    if (m) {
      return `https://shopee.co.th/product/${m[1]}/${m[2]}`;
    }
  } catch {
    // ignore network errors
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
    const active = await ensureAdbKeyboardSelected(adbPath, serial);
    if (active) {
      const b64 = Buffer.from(text, 'utf-8').toString('base64');
      await runAdb(adbPath, serial, [
        'shell',
        'am',
        'broadcast',
        '-a',
        'ADB_INPUT_B64',
        '--es',
        'msg',
        b64,
      ]).catch(() => {});
      await sleep(700);
      return;
    }
  }
  // ASCII-safe fallback via chunked `input text` (note: Android 15 HyperOS does NOT implement `cmd clipboard`)
  const asciiOnly = text.replace(/[^\x20-\x7E]/g, '').trim();
  if (asciiOnly) {
    for (let ci = 0; ci < asciiOnly.length; ci += 6) {
      const chunk = asciiOnly.slice(ci, ci + 6).replace(/ /g, '%s');
      const quoted = `'${chunk.replace(/'/g, "'\\''")}'`;
      await runAdb(adbPath, serial, ['shell', `input text ${quoted}`]).catch(() => {});
      await sleep(180);
    }
  }
}

/**
 * Single fast PNG screenshot analyzer (~150ms) for Shopee's PublishVideoActivity:
 * 1. `hasDarkCaptionOverlay`: detects Shopee's dimmed gray scrim when the caption EditText cursor
 *    is still focused (blocks WhatsApp toggle, Add Product, and Post button until "ตกลง" is tapped!).
 *    Normal white page margin luminance is ~245-255; dimmed scrim drops to ~115-150.
 * 2. `whatsappGreen`: scans the "แชร์อัตโนมัติไปยัง" zone (x=55%..78%, y=58%..84%) for WhatsApp's
 *    bright green circle (#25D366) so we ONLY tap it when ON (green), never when already OFF (gray).
 */
async function inspectPublishScreenPixels(
  adbPath: string,
  serial: string,
): Promise<{
  hasDarkCaptionOverlay: boolean;
  hasCaptionDoneBtn: boolean;
  hasBottomOrangePostBtn: boolean;
  whatsappGreen: { cx: number; cy: number; count: number } | null;
} | null> {
  try {
    const { stdout } = await execFileAsync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], {
      windowsHide: true,
      encoding: 'buffer' as unknown as BufferEncoding,
      maxBuffer: 25 * 1024 * 1024,
      timeout: 15_000,
    });
    const data = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout, 'binary');
    if (data.length < 32 || data[0] !== 0x89 || data[1] !== 0x50 || data[2] !== 0x4e || data[3] !== 0x47) {
      return null;
    }

    let pos = 8;
    let w = 0;
    let h = 0;
    let colorType = 6;
    const idatParts: Buffer[] = [];
    while (pos + 8 <= data.length) {
      const ln = data.readUInt32BE(pos);
      const typ = data.toString('ascii', pos + 4, pos + 8);
      const chunkStart = pos + 8;
      const chunkEnd = chunkStart + ln;
      if (chunkEnd > data.length) break;
      if (typ === 'IHDR' && ln >= 10) {
        w = data.readUInt32BE(chunkStart);
        h = data.readUInt32BE(chunkStart + 4);
        colorType = data[chunkStart + 9];
      } else if (typ === 'IDAT') {
        idatParts.push(data.subarray(chunkStart, chunkEnd));
      } else if (typ === 'IEND') {
        break;
      }
      pos = chunkEnd + 4;
    }

    if (!w || !h || idatParts.length === 0) return null;
    const bpp = colorType === 2 ? 3 : 4;
    const raw = zlib.inflateSync(Buffer.concat(idatParts));
    const stride = w * bpp;
    const yMin = Math.floor(h * 0.58);
    const waYMax = Math.min(h - 1, Math.floor(h * 0.85));
    const yMax = Math.min(h - 1, Math.floor(h * 0.935));
    const xMin = Math.floor(w * 0.55);
    const xMax = Math.min(w - 1, Math.floor(w * 0.78));

    // Clean margin sample positions to detect dark caption scrim (blank white areas on lower form)
    const scrimXs = [Math.floor(w * 0.03), Math.floor(w * 0.08), Math.floor(w * 0.5), Math.floor(w * 0.94)];
    const scrimYMin = Math.floor(h * 0.79);
    const scrimYMax = Math.min(waYMax, Math.floor(h * 0.845));
    const lumSamples: number[] = [];

    // Top-right "ตกลง" orange text region on PublishVideoActivity (only shown when caption EditText has cursor focus!)
    const doneYMin = Math.floor(h * 0.048);
    const doneYMax = Math.floor(h * 0.085);
    const doneXMin = Math.floor(w * 0.84);
    const doneXMax = Math.min(w - 1, Math.floor(w * 0.97));
    let doneOrangeCount = 0;

    // Bottom bright Shopee-orange "โพสต์" button region (x=34%..82%, y=88.0%..92.8%)
    // Completely disappears whenever a white #hashtag autocomplete sheet, dark scrim, or keyboard covers the form!
    const postYMin = Math.floor(h * 0.880);
    const postYMax = Math.min(yMax, Math.floor(h * 0.928));
    const postXMin = Math.floor(w * 0.34);
    const postXMax = Math.min(w - 1, Math.floor(w * 0.82));
    let postBtnOrangeCount = 0;

    let prevRow = new Uint8Array(stride);
    let curRow = new Uint8Array(stride);
    let sumX = 0;
    let sumY = 0;
    let count = 0;

    for (let y = 0; y <= yMax; y++) {
      const rowStart = y * (stride + 1);
      const ft = raw[rowStart];
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? curRow[i - bpp] : 0;
        const b = y > 0 ? prevRow[i] : 0;
        const c = y > 0 && i >= bpp ? prevRow[i - bpp] : 0;
        const xVal = raw[rowStart + 1 + i];
        let val = xVal;
        if (ft === 1) {
          val = (xVal + a) & 255;
        } else if (ft === 2) {
          val = (xVal + b) & 255;
        } else if (ft === 3) {
          val = (xVal + ((a + b) >> 1)) & 255;
        } else if (ft === 4) {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          val = (xVal + pr) & 255;
        }
        curRow[i] = val;
      }

      if (y >= doneYMin && y <= doneYMax) {
        for (let x = doneXMin; x <= doneXMax; x += 2) {
          const off = x * bpp;
          const r = curRow[off];
          const g = curRow[off + 1];
          const b = curRow[off + 2];
          if (r > 190 && g < 145 && b < 95 && r - b > 95) {
            doneOrangeCount++;
          }
        }
      }

      if (y >= yMin && y <= waYMax && (y & 1) === 0) {
        for (let x = xMin; x <= xMax; x += 2) {
          const off = x * bpp;
          const r = curRow[off];
          const g = curRow[off + 1];
          const b = curRow[off + 2];
          if (g > 140 && g - r > 55 && g - b > 55) {
            sumX += x;
            sumY += y;
            count++;
          }
        }
      }

      if (y >= scrimYMin && y <= scrimYMax && y % 16 === 0) {
        for (const sx of scrimXs) {
          const off = sx * bpp;
          const lum = Math.round(0.299 * curRow[off] + 0.587 * curRow[off + 1] + 0.114 * curRow[off + 2]);
          lumSamples.push(lum);
        }
      }

      if (y >= postYMin && y <= postYMax && (y & 3) === 0) {
        for (let x = postXMin; x <= postXMax; x += 4) {
          const off = x * bpp;
          const r = curRow[off];
          const g = curRow[off + 1];
          const b = curRow[off + 2];
          if (r > 205 && g < 125 && b < 75 && r - b > 125) {
            postBtnOrangeCount++;
          }
        }
      }

      const tmp = prevRow;
      prevRow = curRow;
      curRow = tmp;
    }

    let hasDarkCaptionOverlay = false;
    if (lumSamples.length > 0) {
      lumSamples.sort((a, b) => a - b);
      const medianLum = lumSamples[Math.floor(lumSamples.length / 2)];
      // Normal white Shopee background is ~245-255; dark caption scrim drops to ~115-155
      hasDarkCaptionOverlay = medianLum < 195;
    }

    return {
      hasDarkCaptionOverlay,
      hasCaptionDoneBtn: doneOrangeCount >= 28,
      hasBottomOrangePostBtn: postBtnOrangeCount >= 180,
      whatsappGreen: count >= 150 ? { cx: Math.round(sumX / count), cy: Math.round(sumY / count), count } : null,
    };
  } catch {
    return null;
  }
}

/**
 * Ensures Shopee's caption editor cursor/keyboard/dark-scrim overlay ("ตกลง" mode)
 * AND full-screen white "# แฮชแท็ก" autocomplete dropdown sheet are completely dismissed
 * (verified by the bottom orange "โพสต์" button being unobstructed!) before tapping form controls.
 */
async function ensureCaptionOverlayDismissed(
  adbPath: string,
  serial: string,
  screen: { w: number; h: number },
): Promise<void> {
  await hideKeyboardSafely(adbPath, serial);
  for (let attempt = 0; attempt < 4; attempt++) {
    const px = await inspectPublishScreenPixels(adbPath, serial);
    if (!px || (!px.hasDarkCaptionOverlay && !px.hasCaptionDoneBtn && px.hasBottomOrangePostBtn)) {
      break;
    }

    if (px.hasCaptionDoneBtn || px.hasDarkCaptionOverlay) {
      // Standard "ตกลง" dark-scrim mode -> tap "ตกลง" at top-right (x=91%, y=6.5%)
      await safeTap(adbPath, serial, screen.w * 0.91, screen.h * 0.065);
      await sleep(750);
      await hideKeyboardSafely(adbPath, serial);
      await sleep(450);
    } else if (!px.hasBottomOrangePostBtn) {
      // White full-screen "# แฮชแท็ก" autocomplete dropdown is covering the lower Publish form!
      if (attempt === 0) {
        // Sending SPACE moves cursor off the trailing #hashtag token, closing the autocomplete sheet immediately
        await runAdb(adbPath, serial, ['shell', 'input', 'keyevent', '62']).catch(() => {});
        await sleep(550);
        await safeTap(adbPath, serial, screen.w * 0.91, screen.h * 0.065);
        await sleep(650);
        await hideKeyboardSafely(adbPath, serial);
        await sleep(450);
      } else if (attempt === 1) {
        // Tap the #1 hashtag suggestion row (x=26%, y=30.8%) which completes "#tag " with a space & closes the dropdown!
        await safeTap(adbPath, serial, screen.w * 0.26, screen.h * 0.308);
        await sleep(650);
        await runAdb(adbPath, serial, ['shell', 'input', 'keyevent', '62']).catch(() => {});
        await sleep(400);
        await safeTap(adbPath, serial, screen.w * 0.91, screen.h * 0.065);
        await sleep(650);
        await hideKeyboardSafely(adbPath, serial);
        await sleep(450);
      } else {
        // Fallback: tap blank lower sheet + SPACE + hide keyboard + "ตกลง"
        await runAdb(adbPath, serial, ['shell', 'input', 'keyevent', '62']).catch(() => {});
        await sleep(400);
        await safeTap(adbPath, serial, screen.w * 0.50, screen.h * 0.72);
        await sleep(500);
        await safeTap(adbPath, serial, screen.w * 0.91, screen.h * 0.065);
        await sleep(650);
        await hideKeyboardSafely(adbPath, serial);
        await sleep(450);
      }
    }
  }
}

export interface AdbShopeePostRequest {
  serial: string;
  videoFilePath: string;
  caption: string;
  hashtags: string[];
  affiliateLink: string;
  fallbackProductUrl?: string;
  aiLabel: boolean;
  disableWhatsappShare?: boolean;
  autoSubmit?: boolean;
  resetAppFirst?: boolean;
  onStep?: (stepMsg: string) => void;
}

export interface AdbShopeePostResult {
  ok: boolean;
  submitted: boolean;
  steps: string[];
  summary: string;
}

/**
 * Real Android ADB state-machine automation for posting Shopee Video (`com.shopee.th`):
 * pushes MP4 to /sdcard/Movies/SellClip -> triggers Android 11-15 MediaStore scan ->
 * handles Shopee Home, Live & Video, or Creator Profile ("โพสต์วิดีโอ") -> Gallery ->
 * selects newest video -> Next x2 -> verifies Post Details screen -> fills Thai caption via ADBKeyboard ->
 * attaches Affiliate product link -> toggles AI label -> taps bottom Post button -> restores original keyboard.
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
    throw new Error('ไม่พบ ADB ในเครื่อง กรุณากดดาวน์โหลดชุดเชื่อมมือถือในหน้า บัญชีของฉัน → มือถือ');
  }
  if (!req.videoFilePath || !fs.existsSync(req.videoFilePath)) {
    throw new Error('ไม่พบไฟล์วิดีโอในเครื่องสำหรับส่งเข้ามือถือ');
  }

  const adb = tools.adbPath;
  let diag = await inspectAdbDevice(store, req.serial);
  if (!diag.ok || !diag.shopeeInstalled) {
    // Give ADB one brief recovery pass in case USB/HyperOS momentarily dropped or pm was busy
    await runAdb(adb, req.serial, ['wait-for-device'], 6_000).catch(() => {});
    await sleep(1000);
    diag = await inspectAdbDevice(store, req.serial);
  }
  if (!diag.ok) {
    throw new Error(`ไม่สามารถเชื่อมต่อมือถือ ${req.serial}: ${diag.message}`);
  }
  if (!diag.shopeeInstalled) {
    if (!diag.shopeeCheckOk) {
      throw new Error(`การเชื่อมต่อ ADB ขัดข้องชั่วคราวขณะตรวจแอป Shopee บนมือถือ ${req.serial} — กรุณาลองใหม่หรือเช็กสาย USB`);
    }
    throw new Error(`ไม่พบแอป Shopee (com.shopee.th) บนมือถือ ${req.serial} (ตรวจสอบแล้วไม่พบแพ็กเกจ)`);
  }

  const screen = await getScreenDimensions(adb, req.serial);
  let previousIme = '';

  try {
    // 1. Wake screen & isolate ONLY the current video in /sdcard/Movies/SellClip
    // Also remove any legacy /sdcard/DCIM/SellClip folder so Shopee NEVER shows two duplicate "SellClip" albums!
    logStep(`📱 เชื่อมต่อมือถือ ${req.serial} (${screen.w}x${screen.h} • Android ${diag.androidVersion})`);
    await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']).catch(() => {});
    await runAdb(adb, req.serial, ['shell', 'wm', 'dismiss-keyguard']).catch(() => {});
    const keyguardDump = await runAdb(adb, req.serial, ['shell', 'dumpsys', 'window'], 8_000).catch(() => '');
    if (/mDreamingLockscreen=true|isKeyguardShowing=true|mShowingLockscreen=true/i.test(keyguardDump)) {
      logStep('🔓 ตรวจพบหน้าจอล็อก — กำลังปลุกและปัดเปิดหน้าจอ...');
      await runAdb(adb, req.serial, [
        'shell',
        'input',
        'swipe',
        String(Math.round(screen.w * 0.5)),
        String(Math.round(screen.h * 0.82)),
        String(Math.round(screen.w * 0.5)),
        String(Math.round(screen.h * 0.25)),
        '250',
      ]).catch(() => {});
      await sleep(900);
    }
    await runAdb(adb, req.serial, ['shell', 'rm', '-rf', '/sdcard/DCIM/SellClip']).catch(() => {});
    await runAdb(adb, req.serial, [
      'shell',
      'content',
      'call',
      '--uri',
      'content://media/external',
      '--method',
      'scan_file',
      '--arg',
      '/sdcard/DCIM/SellClip',
    ]).catch(() => {});
    await runAdb(adb, req.serial, ['shell', 'mkdir', '-p', '/sdcard/Movies/SellClip']).catch(() => {});
    await runAdb(adb, req.serial, ['shell', 'rm', '-f', '/sdcard/Movies/SellClip/*']).catch(() => {});
    await runAdb(adb, req.serial, [
      'shell',
      'content',
      'call',
      '--uri',
      'content://media/external',
      '--method',
      'scan_file',
      '--arg',
      '/sdcard/Movies/SellClip',
    ]).catch(() => {});

    const safeName = `sellclip_${Date.now()}${path.extname(req.videoFilePath) || '.mp4'}`;
    const remotePath = `/sdcard/Movies/SellClip/${safeName}`;
    logStep(`📤 กำลังส่งวิดีโอเข้าอัลบั้ม SellClip (${safeName})...`);
    await runAdb(adb, req.serial, ['push', req.videoFilePath, remotePath], 60_000);
    // Update file timestamp to NOW so Android MediaStore always sorts it as the newest clip
    await runAdb(adb, req.serial, ['shell', 'touch', remotePath]).catch(() => {});

    // 2. Fast Android 11-15 MediaStore indexing (scan_file completes in ~100ms instead of 10s scan_volume!)
    logStep('🔄 สแกนแกลเลอรีมือถือให้เห็นเฉพาะคลิปนี้...');
    await runAdb(adb, req.serial, [
      'shell',
      'content',
      'call',
      '--uri',
      'content://media/external',
      '--method',
      'scan_file',
      '--arg',
      '/sdcard/Movies/SellClip',
    ]).catch(() => {});
    await runAdb(adb, req.serial, [
      'shell',
      'content',
      'call',
      '--uri',
      'content://media/external',
      '--method',
      'scan_file',
      '--arg',
      remotePath,
    ]).catch(() => {});
    await runAdb(adb, req.serial, [
      'shell',
      'am',
      'broadcast',
      '-a',
      'android.intent.action.MEDIA_SCANNER_SCAN_FILE',
      '-d',
      `file://${remotePath}`,
    ]).catch(() => {});

    // Verify Android MediaStore has indexed the freshly pushed clip in "SellClip" before opening Shopee Gallery!
    for (let idxTry = 0; idxTry < 5; idxTry++) {
      await sleep(idxTry === 0 ? 1000 : 900);
      const qOut = await runAdb(
        adb,
        req.serial,
        [
          'shell',
          'content',
          'query',
          '--uri',
          'content://media/external/video/media',
          '--projection',
          '_display_name:bucket_display_name',
          '--where',
          `"_display_name='${safeName}'"`,
        ],
        8_000,
      ).catch(() => '');
      if (qOut.includes(safeName)) break;
      await runAdb(adb, req.serial, [
        'shell',
        'content',
        'call',
        '--uri',
        'content://media/external',
        '--method',
        'scan_file',
        '--arg',
        remotePath,
      ]).catch(() => {});
    }

    // Save current keyboard & ALWAYS auto-install/enable/select ADBKeyboard so Thai captions + exact URLs work silently (ZERO Gboard popups!)
    previousIme = (
      await runAdb(adb, req.serial, ['shell', 'settings', 'get', 'secure', 'default_input_method']).catch(() => '')
    ).trim();
    if (!diag.adbKeyboardInstalled) {
      const localApk = path.join(store.dataDir, 'tools', 'ADBKeyboard.apk');
      if (fs.existsSync(localApk)) {
        await runAdb(adb, req.serial, ['install', '-r', localApk], 30_000).catch(() => {});
      }
    }
    let adbKbActive = await ensureAdbKeyboardSelected(adb, req.serial);
    if (!adbKbActive) {
      // Retry once after brief settle
      await sleep(400);
      adbKbActive = await ensureAdbKeyboardSelected(adb, req.serial);
    }

    // 3. Bring Shopee TH to foreground & navigate cleanly to SSZMediaActivity (Gallery Picker)
    if (req.resetAppFirst) {
      logStep('🔄 รีสตาร์ทแอป Shopee ใหม่เพื่อให้หลุดจากหน้าค้าง/Popup...');
      await runAdb(adb, req.serial, ['shell', 'am', 'force-stop', 'com.shopee.th']).catch(() => {});
      await sleep(1200);
    }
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
    await sleep(req.resetAppFirst ? 4200 : 2800);

    const findPostVideoBtn = (nodes: UiNode[]) =>
      nodes.find((n) =>
        /click to post video|โพสต์วิดีโอ|post\s*video|สร้างวิดีโอ|create\s*video/i.test(`${n.text} ${n.desc}`),
      );

    let inGalleryPicker = false;
    let emptySszCount = 0;
    let emptyHomeCount = 0;
    let homeMissCount = 0;
    for (let attempt = 0; attempt < 9 && !inGalleryPicker; attempt++) {
      const act = await getCurrentActivity(adb, req.serial);

      // Left over on Editor or previous Publish screen -> back out cleanly to Gallery Picker
      if (/SSZMultipleEditActivity|PublishVideoActivity/i.test(act)) {
        await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', 'KEYCODE_BACK']).catch(() => {});
        await sleep(1400);
        const dialogNodes = await dumpUiNodes(adb, req.serial);
        const discardBtn = dialogNodes.find((n) =>
          /^(ละทิ้ง|ออก|ไม่บันทึก|ยกเลิกการแก้ไข|ยืนยัน|discard|leave|exit|ok|ตกลง)$/i.test(n.text.trim()),
        );
        if (discardBtn) {
          await safeTap(adb, req.serial, discardBtn.cx, discardBtn.cy);
          await sleep(1400);
        }
        continue;
      }

      const nodes = await dumpUiNodes(adb, req.serial);

      // Runtime permission dialog?
      const allowBtn = nodes.find(
        (n) =>
          /permission_allow/i.test(n.resId) ||
          /^(ขณะใช้แอป|อนุญาตขณะใช้แอป|อนุญาตทั้งหมด|อนุญาต|while using the app|allow all|allow)$/i.test(
            n.text.trim(),
          ),
      );
      if (allowBtn) {
        logStep('🔓 กดอนุญาตสิทธิ์กล้อง/แกลเลอรีให้แอป Shopee...');
        await safeTap(adb, req.serial, allowBtn.cx, allowBtn.cy);
        await sleep(1500);
        continue;
      }

      // IMPORTANT: SSZMediaActivity hosts THREE fragments in newer Shopee versions:
      // 1) Camera (`ll_gallery_entrance`)
      // 2) Gallery Picker (`lyt_pick_title` / `rv_gallery` / `tv_pick_top_next`)
      // 3) Video Editor (`edit_compose_view` / `tv_compress` / `ll_bottom_menu`)!
      if (nodes.some((n) => /lyt_pick_title|tv_pick_title|rv_gallery|tv_pick_top_next|tv_pick_next/i.test(n.resId))) {
        inGalleryPicker = true;
        break;
      }

      // Left over inside SSZMediaActivity's embedded Video Editor fragment -> back out cleanly to Gallery Picker!
      if (nodes.some((n) => /edit_compose_view|edit_panel_container|tv_compress|ll_bottom_menu/i.test(n.resId))) {
        const closeEditorBtn = nodes.find((n) => /iv_close/i.test(n.resId) && n.cy < screen.h * 0.15);
        if (closeEditorBtn) {
          await safeTap(adb, req.serial, closeEditorBtn.cx, closeEditorBtn.cy);
        } else {
          await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', 'KEYCODE_BACK']).catch(() => {});
        }
        await sleep(1400);
        const dialogNodes = await dumpUiNodes(adb, req.serial);
        const discardBtn = dialogNodes.find((n) =>
          /^(ละทิ้ง|ออก|ไม่บันทึก|ยกเลิกการแก้ไข|ยืนยัน|discard|leave|exit|ok|ตกลง)$/i.test(n.text.trim()),
        );
        if (discardBtn) {
          await safeTap(adb, req.serial, discardBtn.cx, discardBtn.cy);
          await sleep(1400);
        }
        continue;
      }

      // Inside SSZMediaActivity Camera fragment -> tap "คลังภาพ" (com.shopee.th:id/ll_gallery_entrance)!
      const cameraGalleryBtn = nodes.find(
        (n) =>
          /ll_gallery_entrance|tv_gallery_entrance/i.test(n.resId) ||
          /^(คลังภาพ|แกลเลอรี|gallery|อัปโหลด|upload)$/i.test(n.text.trim()),
      );
      if (cameraGalleryBtn) {
        logStep('🖼️ แตะ "คลังภาพ" บนหน้ากล้องเพื่อเข้าแกลเลอรี...');
        await safeTap(adb, req.serial, cameraGalleryBtn.cx, cameraGalleryBtn.cy);
        await sleep(2000);
        continue;
      }

      // On SSZMediaActivity but UI dump returned empty (either Camera OR playing Video Editor!)
      if (/SSZMediaActivity/i.test(act)) {
        emptySszCount++;
        if (emptySszCount === 1) {
          logStep('🖼️ แตะปุ่มคลังภาพบนหน้ากล้อง Shopee...');
          await safeTap(adb, req.serial, screen.w * 0.798, screen.h * 0.773);
          await sleep(2000);
        } else if (emptySszCount <= 3) {
          // Likely stuck on playing Video Editor fragment -> Back + discard to return to Gallery Picker!
          await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', 'KEYCODE_BACK']).catch(() => {});
          await sleep(1400);
          const dialogNodes = await dumpUiNodes(adb, req.serial);
          const discardBtn = dialogNodes.find((n) =>
            /^(ละทิ้ง|ออก|ไม่บันทึก|ยกเลิกการแก้ไข|ยืนยัน|discard|leave|exit|ok|ตกลง)$/i.test(n.text.trim()),
          );
          if (discardBtn) {
            await safeTap(adb, req.serial, discardBtn.cx, discardBtn.cy);
            await sleep(1400);
          }
        } else {
          // Reset cleanly to Shopee HomeActivity
          await runAdb(adb, req.serial, [
            'shell',
            'am',
            'start',
            '-f',
            '0x04000000',
            '-n',
            'com.shopee.th/com.shopee.app.biz.home.ui.home.HomeActivity',
          ]).catch(() => {});
          await sleep(2200);
        }
        continue;
      }

      // Case A: Direct "โพสต์วิดีโอ" / "click to post video" button (e.g. Creator Profile bottom-right)
      const directPostBtn = findPostVideoBtn(nodes);
      if (directPostBtn) {
        logStep('🎬 พบปุ่ม "โพสต์วิดีโอ" — กำลังเปิดหน้าสร้างวิดีโอ...');
        await safeTap(adb, req.serial, directPostBtn.cx, directPostBtn.cy);
        await sleep(2500);
        continue;
      }

      // Case B: Bottom tab "Live & Video" on Shopee Home (matches English, Thai, desc, and resource-id)
      const liveVideoTab = nodes.find(
        (n) =>
          n.cy > screen.h * 0.85 &&
          /tab_bar_button_video_and_live|tab_bar_.*video|live\s*&\s*video|live\s*&\s*วิดีโอ|ไลฟ์\s*&\s*วิดีโอ|ไลฟ์และวิดีโอ|^(วิดีโอ|video|live)$/i.test(
            `${n.resId} ${n.text.trim()} ${n.desc.trim()}`,
          ),
      );
      if (liveVideoTab) {
        logStep('🎬 แตะแท็บ Live & Video...');
        await safeTap(adb, req.serial, liveVideoTab.cx, liveVideoTab.cy);
        await sleep(2500);
        // Live & Video plays continuous video so uiautomator dump hangs 10s -> tap verified top-right "+" TV icon directly (x=93.2%, y=6.8%)!
        logStep('🎥 แตะไอคอนสร้างวิดีโอมุมขวาบน (Live & Video)...');
        await safeTap(adb, req.serial, screen.w * 0.932, screen.h * 0.068);
        await sleep(2400);
        continue;
      }

      // Case C: Dismiss popup/overlay (check text, content-desc, and close resource-ids),
      // fallback tap bottom-center "Live & Video" when HomeActivity blocks uiautomator (e.g. autoplay banner),
      // and force-restart Shopee if still stuck!
      const closeBtn = nodes.find((n) => {
        if (n.cy > screen.h * 0.92) return false;
        const label = `${n.text.trim()} ${n.desc.trim()}`.trim();
        return (
          /^(ปิด|close|ข้าม|skip|ทีหลัง|ไว้ทีหลัง|later|not now|×|✕|x)$/i.test(n.text.trim()) ||
          /^(ปิด|close|dismiss|ข้าม|skip)$/i.test(n.desc.trim()) ||
          (/(?:^|\/|_)(?:iv_close|btn_close|dialog_close|popup_close|close_btn|close_button|ic_close)$/i.test(n.resId) &&
            n.x2 - n.x1 < screen.w * 0.25 &&
            n.y2 - n.y1 < screen.h * 0.12 &&
            label.length < 16)
        );
      });
      if (closeBtn) {
        logStep(`✖️ ปิดป๊อปอัปบนหน้า Shopee (${closeBtn.text.trim() || closeBtn.desc.trim() || 'close'})...`);
        await safeTap(adb, req.serial, closeBtn.cx, closeBtn.cy);
        await sleep(1200);
      } else if (/HomeActivity/i.test(act)) {
        if (nodes.length === 0) emptyHomeCount++;
        homeMissCount++;
        if (emptyHomeCount === 1 || homeMissCount === 2) {
          logStep(
            nodes.length === 0
              ? '🎬 หน้าหลัก Shopee ไม่ตอบสนอง UI dump (อาจมีแบนเนอร์/วิดีโอเล่นเอง) — ลองแตะแท็บ Live & Video กลางจอล่างโดยตรง...'
              : '🎬 ไม่พบแท็บ Live & Video จากข้อความ — ลองแตะตำแหน่งแท็บกลางจอล่างโดยตรง...',
          );
          await safeTap(adb, req.serial, screen.w * 0.5, screen.h * 0.935);
          await sleep(2500);
          logStep('🎥 แตะไอคอนสร้างวิดีโอมุมขวาบน (Live & Video)...');
          await safeTap(adb, req.serial, screen.w * 0.932, screen.h * 0.068);
          await sleep(2400);
        } else if (attempt === 4 || attempt === 7) {
          logStep('🔄 รีสตาร์ทแอป Shopee สดใหม่ (หลุดจากหน้าหลักค้าง/Popup)...');
          await runAdb(adb, req.serial, ['shell', 'am', 'force-stop', 'com.shopee.th']).catch(() => {});
          await sleep(1200);
          await runAdb(adb, req.serial, [
            'shell',
            'monkey',
            '-p',
            'com.shopee.th',
            '-c',
            'android.intent.category.LAUNCHER',
            '1',
          ]).catch(() => {});
          await sleep(4200);
        } else {
          await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', 'KEYCODE_BACK']).catch(() => {});
          await sleep(1500);
        }
      } else if (attempt === 3 || attempt === 6) {
        logStep('🔄 กลับหน้าหลัก Shopee เพื่อเริ่มเข้าเมนูวิดีโอใหม่...');
        await runAdb(adb, req.serial, [
          'shell',
          'am',
          'start',
          '-f',
          '0x04000000',
          '-n',
          'com.shopee.th/com.shopee.app.biz.home.ui.home.HomeActivity',
        ]).catch(() => {});
        await sleep(2400);
      } else {
        await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', 'KEYCODE_BACK']).catch(() => {});
        await sleep(1500);
      }
    }

    if (!inGalleryPicker) {
      const checkNodesNow = await dumpUiNodes(adb, req.serial);
      inGalleryPicker = checkNodesNow.some((n) =>
        /lyt_pick_title|tv_pick_title|rv_gallery|tv_pick_top_next|tv_pick_next/i.test(n.resId),
      );
      if (!inGalleryPicker) {
        const act = await getCurrentActivity(adb, req.serial);
        throw new Error(
          `ยังไม่สามารถเข้าหน้าเลือกคลิปในคลังภาพ Shopee Video ได้ (หน้าปัจจุบัน: ${act || 'ไม่ทราบ'}) — กรุณาเปิดแอป Shopee หน้าหลักแล้วกด "โพสต์เลย" อีกครั้ง`,
        );
      }
    }

    // 4. Inside SSZMediaActivity: switch album dropdown to "SellClip" so we ALWAYS pick the pushed clip!
    logStep('📂 เลือกอัลบั้ม "SellClip" ในแกลเลอรี Shopee...');
    let pickerNodes = await dumpUiNodes(adb, req.serial);
    const titleNode = pickerNodes.find((n) => /tv_pick_title/i.test(n.resId));
    const currentAlbum = titleNode?.text.trim() || '';

    if (currentAlbum.toLowerCase() !== 'sellclip') {
      const dropdownBtn =
        pickerNodes.find((n) => /lyt_pick_title/i.test(n.resId)) ||
        titleNode ||
        ({ cx: Math.round(screen.w * 0.5), cy: Math.round(screen.h * 0.071) } as UiNode);
      await safeTap(adb, req.serial, dropdownBtn.cx, dropdownBtn.cy);
      await sleep(1300);

      let pickedAlbum = false;
      for (let scrollTry = 0; scrollTry < 5 && !pickedAlbum; scrollTry++) {
        const albumNodes = await dumpUiNodes(adb, req.serial);
        const sellClipRows = albumNodes.filter(
          (n) => n.text.trim().toLowerCase() === 'sellclip' && n.cy > screen.h * 0.10,
        );
        // Prefer the SellClip row whose adjacent count text is "1" (our freshly isolated single clip), else pick the last matching row
        const preferredRow =
          sellClipRows.find((row) =>
            albumNodes.some(
              (cnt) =>
                cnt.text.trim() === '1' &&
                Math.abs(cnt.x1 - row.x1) < 120 &&
                cnt.y1 >= row.y2 - 20 &&
                cnt.y1 <= row.y2 + 120,
            ),
          ) || sellClipRows[sellClipRows.length - 1];
        if (preferredRow) {
          await safeTap(adb, req.serial, preferredRow.cx, preferredRow.cy);
          await sleep(1500);
          pickedAlbum = true;
          logStep('✓ เปิดอัลบั้ม SellClip แล้ว');
          break;
        }
        // Scroll album dropdown down to reveal SellClip
        await runAdb(adb, req.serial, [
          'shell',
          'input',
          'swipe',
          String(Math.round(screen.w * 0.5)),
          String(Math.round(screen.h * 0.78)),
          String(Math.round(screen.w * 0.5)),
          String(Math.round(screen.h * 0.28)),
          '350',
        ]).catch(() => {});
        await sleep(900);
      }

      if (!pickedAlbum) {
        // Close dropdown if still open, then switch to "วิดีโอ" tab so our newly touched clip is #1!
        await safeTap(adb, req.serial, dropdownBtn.cx, dropdownBtn.cy);
        await sleep(800);
        const tabNodes = await dumpUiNodes(adb, req.serial);
        const videoTab = tabNodes.find(
          (n) => n.cy < screen.h * 0.20 && /^(วิดีโอ|videos?)$/i.test(n.text.trim()),
        );
        if (videoTab) {
          await safeTap(adb, req.serial, videoTab.cx, videoTab.cy);
          await sleep(1200);
        }
      }
    } else {
      logStep('✓ อยู่ในอัลบั้ม SellClip แล้ว');
    }

    // 5. Clear any previously selected clips in the bottom tray (lyt_remove), then check the newest clip (ll_check)
    for (let rm = 0; rm < 5; rm++) {
      pickerNodes = await dumpUiNodes(adb, req.serial);
      const rmBtn = pickerNodes.find((n) => /lyt_remove/i.test(n.resId));
      if (!rmBtn) break;
      await safeTap(adb, req.serial, rmBtn.cx, rmBtn.cy);
      await sleep(600);
    }

    logStep('🎞️ เลือกคลิปวิดีโอล่าสุดจากอัลบั้ม SellClip...');
    pickerNodes = await dumpUiNodes(adb, req.serial);
    const checkNodes = pickerNodes
      .filter((n) => /ll_check/i.test(n.resId) && n.y1 > screen.h * 0.09 && n.y2 < screen.h * 0.75)
      .sort((a, b) => (Math.abs(a.y1 - b.y1) > 40 ? a.y1 - b.y1 : a.x1 - b.x1));

    if (checkNodes[0]) {
      await safeTap(adb, req.serial, checkNodes[0].cx, checkNodes[0].cy);
    } else {
      // Top-left checkbox in 4-column SellClip grid (verified: x=217/1080, y=300/2400)
      await safeTap(adb, req.serial, screen.w * 0.201, screen.h * 0.125);
    }
    await sleep(1200);

    // 6. Tap "ถัดไป (1)" (tv_pick_top_next) in SSZMediaActivity -> enters SSZMultipleEditActivity
    const pickNextBtn = await tapMatchingNode(
      adb,
      req.serial,
      (n) =>
        /tv_pick_top_next|tv_pick_next/i.test(n.resId) ||
        /^(ถัดไป|next)(\s*\(\d+\))?$/i.test(n.text.trim()),
      3,
      2800,
    );
    if (!pickNextBtn) {
      await safeTap(adb, req.serial, screen.w * 0.868, screen.h * 0.819);
      await sleep(2800);
    } else {
      logStep('✓ กดถัดไปเข้าหน้าตัดต่อวิดีโอ Shopee');
    }

    // 7. Inside Video Editor (hosted in EITHER SSZMultipleEditActivity OR SSZMediaActivity's edit_compose_view!)
    //    -> tap orange "ถัดไป" button (com.shopee.th:id/tv_compress, verified bounds [849,2104][1025,2181] = 86.8%, 89.3%)
    let onPublishScreen = false;
    for (let editTry = 0; editTry < 6; editTry++) {
      const act = await getCurrentActivity(adb, req.serial);
      if (/PublishVideoActivity/i.test(act)) {
        onPublishScreen = true;
        break;
      }

      if (/SSZMultipleEditActivity|EditActivity|SSZMediaActivity/i.test(act)) {
        const editNodes = await dumpUiNodes(adb, req.serial);

        // Case 1: Video Editor UI detected (either in SSZMultipleEditActivity OR embedded inside SSZMediaActivity!)
        const isEditorUi =
          /SSZMultipleEditActivity|EditActivity/i.test(act) ||
          editNodes.some((n) => /tv_compress|edit_compose_view|edit_panel_container|ll_bottom_menu/i.test(n.resId));

        if (isEditorUi) {
          const compressNext =
            editNodes.find((n) => /tv_compress/i.test(n.resId)) ||
            editNodes.find(
              (n) => n.cy > screen.h * 0.80 && /^(ถัดไป|next|เสร็จสิ้น|done)$/i.test(n.text.trim()),
            );
          if (compressNext) {
            await safeTap(adb, req.serial, compressNext.cx, compressNext.cy);
          } else {
            // Verified orange "ถัดไป" button (com.shopee.th:id/tv_compress: cx=937/1080, cy=2142/2400)
            await safeTap(adb, req.serial, screen.w * 0.868, screen.h * 0.893);
          }
          logStep('✓ กดถัดไปเข้าหน้าเพิ่มแคปชั่นและโพสต์');
          await sleep(3200);
          continue;
        }

        // Case 2: Still on Gallery Picker fragment inside SSZMediaActivity -> tap "ถัดไป (1)"
        const pickNextNow = editNodes.find(
          (n) =>
            /tv_pick_top_next|tv_pick_next/i.test(n.resId) ||
            /^(ถัดไป|next)\s*\(\d+\)$/i.test(n.text.trim()),
        );
        if (pickNextNow) {
          await safeTap(adb, req.serial, pickNextNow.cx, pickNextNow.cy);
          await sleep(2800);
          continue;
        }

        // Case 3: UI dump returned empty because Video Editor's player_container is actively playing video!
        // Tap verified orange "ถัดไป" (tv_compress) button directly at (86.8%, 89.3%)!
        await safeTap(adb, req.serial, screen.w * 0.868, screen.h * 0.893);
        logStep('✓ กดถัดไปเข้าหน้าเพิ่มแคปชั่นและโพสต์');
        await sleep(3200);
        continue;
      }
      await sleep(1500);
    }

    // Final check for PublishVideoActivity (fast dumpsys window — works even when uiautomator cannot get idle state!)
    for (let w = 0; w < 4 && !onPublishScreen; w++) {
      const act = await getCurrentActivity(adb, req.serial);
      if (/PublishVideoActivity/i.test(act)) {
        onPublishScreen = true;
        break;
      }
      await sleep(1500);
    }

    if (!onPublishScreen) {
      const act = await getCurrentActivity(adb, req.serial);
      throw new Error(
        `ส่งวิดีโอ (${safeName}) เข้าอัลบั้ม SellClip แล้ว แต่ยังไม่ถึงหน้าโพสต์ Shopee Video (หน้าปัจจุบัน: ${act || 'ไม่ทราบ'})`,
      );
    }
    logStep('✓ เข้าหน้าเพิ่มแคปชั่นและโพสต์ Shopee Video แล้ว');
    await sleep(1200);

    // 8. Fill Caption & Hashtags on PublishVideoActivity (fit <=148 chars + trailing space so Shopee's white
    //    "# แฮชแท็ก" autocomplete dropdown NEVER stays open covering "ตกลง", "เพิ่มสินค้า", & "โพสต์"!)
    const baseCaption = formatShopeeCaptionWithHashtags(req.caption, req.hashtags, 148);
    const fullCaption = baseCaption ? `${baseCaption} ` : '';
    if (fullCaption) {
      logStep(`✍️ กรอกแคปชั่น + แฮชแท็ก (${baseCaption.length}/150 ตัวอักษร)...`);
      // Verified caption field on PublishVideoActivity (right of cover thumbnail: x=55%, y=16%)
      await safeTap(adb, req.serial, screen.w * 0.55, screen.h * 0.16);
      await sleep(800);
      adbKbActive = await ensureAdbKeyboardSelected(adb, req.serial);
      await inputUnicodeTextOnPhone(adb, req.serial, fullCaption, adbKbActive);
      await sleep(350);
      // Explicitly press SPACE (KEYCODE_SPACE=62) to close any active #hashtag autocomplete list before tapping "ตกลง"!
      await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', '62']).catch(() => {});
      await sleep(450);
      // Tap "ตกลง" at top-right (x=91%, y=6.5%) & verify BOTH dark scrim AND white #hashtag sheet are 100% gone!
      await safeTap(adb, req.serial, screen.w * 0.91, screen.h * 0.065);
      await sleep(700);
      await ensureCaptionOverlayDismissed(adb, req.serial, screen);
    }

    // 9. Toggle AI-Generated Label BEFORE attaching product (fixed position before product card expands!)
    if (req.aiLabel) {
      logStep('🤖 เปิดป้ายกำกับ "ครีเอเตอร์เพิ่มป้ายกำกับ AI"...');
      // Verified AI label toggle switch coordinate on PublishVideoActivity (x=90%, y=55.0%)
      await safeTap(adb, req.serial, screen.w * 0.90, screen.h * 0.550);
      await sleep(700);
    }

    // 10. Attach Affiliate Product via Link (STRICT: NEVER post a video if the Affiliate product fails to attach!)
    if (req.affiliateLink) {
      logStep('🛒 เปิดหน้าเพิ่มสินค้า → แนบลิงก์ Affiliate...');
      let affiliateAttached = false;
      let affiliateFailReason = 'เปิดหน้าเพิ่มสินค้าไม่สำเร็จ';
      const rawAffUrl = req.affiliateLink.replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
      const cleanFallbackUrl = (req.fallbackProductUrl || '').replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
      const offerPortalMatch = rawAffUrl.match(/affiliate\.shopee\.co\.th\/(?:universal-link\/)?offer\/product_offer\/(\d{7,19})/i);
      const safeUrl =
        offerPortalMatch && cleanFallbackUrl
          ? cleanFallbackUrl
          : offerPortalMatch
            ? `https://shopee.co.th/product/0/${offerPortalMatch[1]}`
            : rawAffUrl;

      let enteredAddProd = false;
      for (let openTry = 0; openTry < 4 && !enteredAddProd; openTry++) {
        await ensureCaptionOverlayDismissed(adb, req.serial, screen);
        if (openTry === 0) {
          // Verified "แตะเพื่อเพิ่มสินค้า" pill on PublishVideoActivity (x=76%, y=30.8%)
          await safeTap(adb, req.serial, screen.w * 0.76, screen.h * 0.308);
        } else {
          // On retry, locate the exact "เพิ่มสินค้า" / "เพิ่ม >" node dynamically (handles shifted banners / aspect ratios!)
          const pubNodes = await dumpUiNodes(adb, req.serial);
          const addProdNode =
            pubNodes.find(
              (n) =>
                n.cy > screen.h * 0.24 &&
                n.cy < screen.h * 0.46 &&
                /แตะเพื่อเพิ่มสินค้า|เพิ่มสินค้า|add\s*product/i.test(`${n.text} ${n.desc}`),
            ) ||
            pubNodes.find(
              (n) =>
                n.cy > screen.h * 0.24 &&
                n.cy < screen.h * 0.46 &&
                n.cx > screen.w * 0.65 &&
                /^(เพิ่ม|add)$/i.test(n.text.trim()),
            );
          if (addProdNode) {
            await safeTap(adb, req.serial, addProdNode.cx, addProdNode.cy);
          } else if (openTry === 1) {
            await safeTap(adb, req.serial, screen.w * 0.89, screen.h * 0.308);
          } else if (openTry === 2) {
            await safeTap(adb, req.serial, screen.w * 0.50, screen.h * 0.308);
          } else {
            await safeTap(adb, req.serial, screen.w * 0.76, screen.h * 0.345);
          }
        }
        await sleep(2800);
        const addProdAct = await getCurrentActivity(adb, req.serial);
        if (!/PublishVideoActivity/i.test(addProdAct)) {
          enteredAddProd = true;
          break;
        }
      }

      if (enteredAddProd) {
        // Wait for ReactActivity "เพิ่มสินค้า" header to finish rendering before tapping 🔗 icon
        for (let waitRender = 0; waitRender < 4; waitRender++) {
          const preNodes = await dumpUiNodes(adb, req.serial);
          if (preNodes.some((n) => /เพิ่มสินค้า|ค้นหาสินค้า|กรอกลิงก์สินค้า/i.test(n.text))) break;
          await sleep(1000);
        }

        // Tap top-right chain-link icon (🔗) with retry up to 3x until "กรอกลิงก์สินค้า" opens!
        let linkPageNodes: UiNode[] = [];
        let onLinkPage = false;
        for (let linkTry = 0; linkTry < 3 && !onLinkPage; linkTry++) {
          linkPageNodes = await dumpUiNodes(adb, req.serial);
          onLinkPage = linkPageNodes.some((n) =>
            /กรอกลิงก์สินค้า|รองรับเฉพาะลิงก์สินค้าใน\s*Shopee/i.test(`${n.text} ${n.desc}`),
          );
          if (onLinkPage) break;
          await safeTap(adb, req.serial, screen.w * 0.928, screen.h * 0.064);
          await sleep(2200);
          linkPageNodes = await dumpUiNodes(adb, req.serial);
          onLinkPage = linkPageNodes.some((n) =>
            /กรอกลิงก์สินค้า|รองรับเฉพาะลิงก์สินค้าใน\s*Shopee/i.test(`${n.text} ${n.desc}`),
          );
        }

        if (onLinkPage) {
          let importedNodes: UiNode[] = [];
          let hasProduct = false;
          let activeUrlForLog = safeUrl;
          let verifiedImportAttempts = 0;
          let shopeeRejectReason = '';

          // Up to 3 distinct import cycles:
          // Cycle 0: paste exact `safeUrl` atomically (e.g. s.shopee.co.th/...)
          // Cycle 1: canonical https://shopee.co.th/product/<shopId>/<itemId>
          // Cycle 2: https://shopee.co.th/opaanlp/<shopId>/<itemId> (Shopee's actual 301 redirect format)
          const importUrlCandidates: string[] = [safeUrl];
          const addImportCandidate = (candidate: string | null | undefined) => {
            const clean = (candidate || '').replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
            if (clean && /^https?:\/\//i.test(clean) && !importUrlCandidates.includes(clean)) {
              importUrlCandidates.push(clean);
            }
          };
          const resolvedCanonical =
            (cleanFallbackUrl && cleanFallbackUrl !== safeUrl ? cleanFallbackUrl : null) ||
            (await resolveShopeeCanonicalUrl(safeUrl));
          if (resolvedCanonical) {
            addImportCandidate(resolvedCanonical);
            const realShopItem = resolvedCanonical.match(/shopee\.co\.th\/(?:product|opaanlp)\/([1-9]\d{3,14})\/(\d{7,19})/i);
            if (realShopItem) {
              addImportCandidate(`https://shopee.co.th/product/${realShopItem[1]}/${realShopItem[2]}`);
              addImportCandidate(`https://shopee.co.th/opaanlp/${realShopItem[1]}/${realShopItem[2]}`);
            }
          } else {
            const directRealShopItem = safeUrl.match(/shopee\.co\.th\/(?:product|opaanlp)\/([1-9]\d{3,14})\/(\d{7,19})/i);
            if (directRealShopItem) {
              addImportCandidate(`https://shopee.co.th/product/${directRealShopItem[1]}/${directRealShopItem[2]}`);
              addImportCandidate(`https://shopee.co.th/opaanlp/${directRealShopItem[1]}/${directRealShopItem[2]}`);
            }
          }
          const totalImportCycles = Math.max(2, Math.min(3, importUrlCandidates.length));
          let sawEmptyPlaceholderOnly = false;

          for (let importCycle = 0; importCycle < totalImportCycles && !hasProduct; importCycle++) {
            const urlToPaste = importUrlCandidates[Math.min(importCycle, importUrlCandidates.length - 1)] || safeUrl;
            activeUrlForLog = urlToPaste;

            linkPageNodes = await dumpUiNodes(adb, req.serial);
            const clearAllBtn = linkPageNodes.find((n) => /^ลบทั้งหมด$/i.test(n.text.trim()));
            if (clearAllBtn) {
              await safeTap(adb, req.serial, clearAllBtn.cx, clearAllBtn.cy);
              await sleep(600);
              linkPageNodes = await dumpUiNodes(adb, req.serial);
            }

            const urlBox = linkPageNodes.find(
              (n) =>
                (/รองรับเฉพาะลิงก์|ลิงก์สินค้า/i.test(n.text) || /EditText/i.test(n.className)) &&
                n.clickable &&
                n.y2 - n.y1 > 80,
            );
            const tapUrlBox = async () => {
              if (urlBox) {
                await safeTap(adb, req.serial, urlBox.cx, urlBox.cy);
              } else {
                await safeTap(adb, req.serial, screen.w * 0.50, screen.h * 0.22);
              }
              await sleep(650);
            };

            // Atomic paste + STRICT exact-match verification (NO internal spaces, NO dropped chars, EXACT case!)
            // NEVER uses dead `cmd clipboard set-text` (unsupported on Android 15 HyperOS!)
            let urlPastedOk = false;
            for (let pasteTry = 0; pasteTry < 3 && !urlPastedOk; pasteTry++) {
              // Guard: make sure we are still inside Shopee (never tap Settings/Gboard if focus drifted!)
              const curPkgAct = await getCurrentActivity(adb, req.serial);
              if (curPkgAct && !/com\.shopee\.th/i.test(curPkgAct)) {
                await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', 'KEYCODE_BACK']).catch(() => {});
                await sleep(1000);
              }

              adbKbActive = await ensureAdbKeyboardSelected(adb, req.serial);
              await tapUrlBox();
              await clearFocusedEditText(adb, req.serial, adbKbActive);

              if (pasteTry === 0 && adbKbActive) {
                // Method 1 (Primary): Atomic UTF-8 commit via ADBKeyboard (zero spaces, exact case, no Gboard popup!)
                // Followed by SPACE + BACKSPACE to guarantee React Native TextInput fires onChangeText so "นำเข้า" activates!
                await inputUnicodeTextOnPhone(adb, req.serial, urlToPaste, true);
                await sleep(250);
                await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', '62']).catch(() => {});
                await sleep(160);
                await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', '67']).catch(() => {});
              } else if (pasteTry <= 1) {
                // Method 2: Safe 6-char chunked ASCII `input text` (works on 100% of Android 11-15 devices even without ADBKeyboard!)
                for (let ci = 0; ci < urlToPaste.length; ci += 6) {
                  const chunk = urlToPaste.slice(ci, ci + 6);
                  const quotedChunk = `'${chunk.replace(/'/g, "'\\''")}'`;
                  await runAdb(adb, req.serial, ['shell', `input text ${quotedChunk}`]).catch(() => {});
                  await sleep(180);
                }
                await sleep(220);
                await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', '62']).catch(() => {});
                await sleep(160);
                await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', '67']).catch(() => {});
              } else {
                // Method 3 (Last resort): Ultra-conservative 3-char chunked ASCII `input text`
                for (let ci = 0; ci < urlToPaste.length; ci += 3) {
                  const chunk = urlToPaste.slice(ci, ci + 3);
                  const quotedChunk = `'${chunk.replace(/'/g, "'\\''")}'`;
                  await runAdb(adb, req.serial, ['shell', `input text ${quotedChunk}`]).catch(() => {});
                  await sleep(220);
                }
              }

              await sleep(750);
              const postInputNodes = await dumpUiNodes(adb, req.serial);
              const boxNode =
                postInputNodes.find(
                  (n) => /EditText/i.test(n.className) && n.y2 - n.y1 > 60 && n.text.trim().length > 0,
                ) || postInputNodes.find((n) => /https?:\/\//i.test(n.text));
              const actualText = (boxNode?.text || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
              // Must match exact URL with ZERO internal spaces or missing characters!
              urlPastedOk = actualText === urlToPaste && !/\s/.test(actualText);
              if (!urlPastedOk && actualText) {
                // Clear malformed/spaced text immediately before next retry
                const clearBtnNow = postInputNodes.find((n) => /^ลบทั้งหมด$/i.test(n.text.trim()));
                if (clearBtnNow) {
                  await safeTap(adb, req.serial, clearBtnNow.cx, clearBtnNow.cy);
                  await sleep(450);
                }
              }
            }
            await hideKeyboardSafely(adb, req.serial);
            await sleep(500);

            if (!urlPastedOk) {
              if (importCycle === 0) {
                logStep('⚠️ ลิงก์ในช่องไม่ตรง/มีเว้นวรรค — กำลังล้างช่องแล้ววางใหม่ให้เป๊ะ...');
              }
              continue;
            }

            if (importCycle > 0) {
              logStep(
                urlToPaste !== safeUrl
                  ? `🔄 ลองนำเข้าสินค้าด้วยลิงก์เต็ม (${urlToPaste})...`
                  : '🔄 ลองวางลิงก์และกด "นำเข้า" สินค้าซ้ำอีกครั้ง...',
              );
            }

            // Tap "นำเข้า"
            const importBtn = await tapMatchingNode(
              adb,
              req.serial,
              (n) => /^(นำเข้า|import)(\s*\(\d+\))?$/i.test(n.text.trim()),
              3,
              2500,
            );
            if (importBtn) {
              verifiedImportAttempts++;
              let lastSawEmptyPlaceholder = false;
              let explicitRejectText = '';
              // Poll up to 12s (8 x 1.5s) for Shopee server to resolve the Affiliate link into a product card
              for (let waitImp = 0; waitImp < 8; waitImp++) {
                importedNodes = await dumpUiNodes(adb, req.serial);
                hasProduct =
                  importedNodes.length > 0 &&
                  !importedNodes.some((n) => /ไม่มีสินค้า/i.test(n.text)) &&
                  importedNodes.some((n) => /฿|ค่าคอม|ขายแล้ว/i.test(n.text));
                if (hasProduct) break;
                const hardErrNode = importedNodes.find((n) =>
                  /ลิงก์ไม่ถูกต้อง|ไม่พบสินค้า|สินค้าหมด|ไม่รองรับ|ไม่มีค่าคอม|ไม่สามารถเพิ่ม|ไม่สามารถนำเข้า|ไม่เข้าร่วม|ไม่ได้เข้าร่วม|ไม่ร่วมรายการ|ไม่ได้รับสิทธิ์|ถูกเว้น|ถูกระงับ|สินค้านี้ถูกปิด|หมดอายุ|หยุดแคมเปญ|invalid|not eligible|ineligible|out of stock|not available|no longer available|cannot import|restricted|excluded/i.test(
                    n.text,
                  ),
                );
                if (hardErrNode) {
                  explicitRejectText = hardErrNode.text.trim().slice(0, 72);
                } else if (importedNodes.some((n) => /ไม่มีสินค้า/i.test(n.text))) {
                  lastSawEmptyPlaceholder = true;
                }
                await sleep(1500);
              }
              if (!hasProduct) {
                if (explicitRejectText) {
                  shopeeRejectReason = explicitRejectText;
                  sawEmptyPlaceholderOnly = false;
                } else if (lastSawEmptyPlaceholder && !shopeeRejectReason) {
                  sawEmptyPlaceholderOnly = true;
                }
              }
            }
          }

          if (hasProduct) {
            const listHeader = importedNodes.find((n) => /^รายการสินค้า$/i.test(n.text.trim()));
            const minY = listHeader ? listHeader.y2 : Math.round(screen.h * 0.45);
            // Exact clickable checkbox node of the #1 (topmost) imported product row (verified: [33,1343][83,1392])
            const firstCheckbox = importedNodes
              .filter(
                (n) =>
                  n.clickable &&
                  n.x1 < screen.w * 0.10 &&
                  n.x2 < screen.w * 0.16 &&
                  n.x2 - n.x1 <= 120 &&
                  n.y2 - n.y1 <= 120 &&
                  n.y1 >= minY &&
                  n.y2 < screen.h * 0.80,
              )
              .sort((a, b) => a.y1 - b.y1)[0];

            if (firstCheckbox) {
              await safeTap(adb, req.serial, firstCheckbox.cx, firstCheckbox.cy);
            } else {
              const fallbackY = Math.min(Math.round(screen.h * 0.72), minY + 180);
              await safeTap(adb, req.serial, screen.w * 0.054, fallbackY);
            }
            await sleep(800);

            const tapAddBtn = async () =>
              tapMatchingNode(
                adb,
                req.serial,
                (n) =>
                  n.cy > screen.h * 0.80 &&
                  /^(เพิ่ม|ยืนยัน|เสร็จสิ้น|add|confirm)(\s*\(\d+\))?$/i.test(n.text.trim()),
                2,
                2200,
              );

            await tapAddBtn();
            let afterAddAct = await getCurrentActivity(adb, req.serial);

            // Safety fallback: ONLY if still stuck on "กรอกลิงก์สินค้า" (meaning row wasn't checked), tap "เลือกทั้งหมด" then "เพิ่ม"
            if (!/PublishVideoActivity/i.test(afterAddAct)) {
              const retryNodes = await dumpUiNodes(adb, req.serial);
              const stillOnLink = retryNodes.some((n) => /กรอกลิงก์สินค้า/i.test(n.text));
              if (stillOnLink) {
                const selectAll = retryNodes.find((n) => /^เลือกทั้งหมด$/i.test(n.text.trim()));
                if (selectAll) {
                  await safeTap(adb, req.serial, selectAll.cx, selectAll.cy);
                  await sleep(700);
                  await tapAddBtn();
                  afterAddAct = await getCurrentActivity(adb, req.serial);
                }
              }
            }

            // If an extra intermediate confirmation screen exists before returning to PublishVideoActivity, confirm it once
            if (!/PublishVideoActivity/i.test(afterAddAct)) {
              const finishNodes = await dumpUiNodes(adb, req.serial);
              const finishBtn = finishNodes.find(
                (n) =>
                  n.cy > screen.h * 0.80 &&
                  /^(เพิ่ม|ยืนยัน|เสร็จสิ้น|done|confirm)(\s*\(\d+\))?$/i.test(n.text.trim()),
              );
              if (finishBtn) {
                await safeTap(adb, req.serial, finishBtn.cx, finishBtn.cy);
                await sleep(2000);
                afterAddAct = await getCurrentActivity(adb, req.serial);
              }
            }

            if (/PublishVideoActivity/i.test(afterAddAct)) {
              affiliateAttached = true;
              logStep(`✓ แนบสินค้าจากลิงก์ Affiliate เรียบร้อย (${activeUrlForLog})`);
            } else {
              affiliateFailReason = `กดเพิ่มสินค้าแล้วแต่ยังไม่กลับหน้าโพสต์ Shopee (${afterAddAct || 'unknown'})`;
            }
          } else {
            const finalReason = shopeeRejectReason || (sawEmptyPlaceholderOnly ? 'ไม่มีสินค้า' : '');
            const detail = finalReason ? ` (${finalReason})` : '';
            const explicitUnavailable = /ไม่มีสินค้า|ไม่พบสินค้า|สินค้าหมด|ไม่รองรับ|ไม่มีค่าคอม|ไม่เข้าร่วม|ไม่ได้เข้าร่วม|ถูกเว้น|ถูกระงับ|หมดอายุ|หยุดแคมเปญ|not eligible|ineligible|out of stock|not available|no longer available|restricted|excluded/i.test(
              finalReason,
            );
            const tag =
              verifiedImportAttempts >= totalImportCycles || verifiedImportAttempts >= 2 || explicitUnavailable
                ? ' [UNAVAILABLE_ON_SHOPEE]'
                : '';
            const triesLabel = verifiedImportAttempts > 0 ? verifiedImportAttempts : totalImportCycles;
            affiliateFailReason = `Shopee ไม่พบ/นำเข้าสินค้าจากลิงก์ ${activeUrlForLog} ไม่สำเร็จหลังลอง ${triesLabel} รอบ${detail}${tag}`;
          }
        } else {
          affiliateFailReason = 'ไม่สามารถเปิดหน้ากรอกลิงก์สินค้า (🔗) ใน Shopee ได้';
        }
      } else {
        affiliateFailReason = 'เปิดหน้าเพิ่มสินค้าใน Shopee ไม่สำเร็จใน 3 ครั้ง';
      }

      // STRICT SAFETY GUARD: NEVER post a video without its Affiliate product basket attached!
      // Cleanly discard/back out to Shopee Home so the phone is ready for the next clip (never stranded on SSZMediaActivity!).
      if (!affiliateAttached) {
        logStep(`❌ ${affiliateFailReason} — ยกเลิกการโพสต์ (ไม่โพสต์คลิปเปล่าที่ไม่มีตะกร้าสินค้า!)`);
        for (let b = 0; b < 6; b++) {
          const nowAct = await getCurrentActivity(adb, req.serial);
          if (/HomeActivity/i.test(nowAct)) break;
          await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', 'KEYCODE_BACK']).catch(() => {});
          await sleep(1100);
          const dlgNodes = await dumpUiNodes(adb, req.serial);
          const discardBtn = dlgNodes.find((n) =>
            /^(ละทิ้ง|ออก|ไม่บันทึก|ยกเลิกการแก้ไข|ยืนยัน|discard|leave|exit|ตกลง)$/i.test(n.text.trim()),
          );
          if (discardBtn) {
            await safeTap(adb, req.serial, discardBtn.cx, discardBtn.cy);
            await sleep(1100);
          }
        }
        const afterBackAct = await getCurrentActivity(adb, req.serial);
        if (!/HomeActivity/i.test(afterBackAct)) {
          await runAdb(adb, req.serial, [
            'shell',
            'am',
            'start',
            '-f',
            '0x04000000',
            '-n',
            'com.shopee.th/com.shopee.app.biz.home.ui.home.HomeActivity',
          ]).catch(() => {});
          await sleep(1200);
        }
        throw new Error(
          `ยกเลิกการโพสต์อัตโนมัติเพราะแนบตะกร้าสินค้าไม่สำเร็จ: ${affiliateFailReason}`,
        );
      }
    }

    // 10.5. CRITICAL: On returning to PublishVideoActivity, Android/Shopee can re-focus the caption EditText cursor
    // and activate the dark "ตกลง" scrim overlay (which blocks WhatsApp toggle & Post button)!
    // Always verify & dismiss any caption cursor/keyboard/dark-scrim overlay before tapping WhatsApp or Post!
    const finalAct = await getCurrentActivity(adb, req.serial);
    if (!/PublishVideoActivity/i.test(finalAct)) {
      throw new Error(`หลุดออกจากหน้าโพสต์ Shopee Video ก่อนกดโพสต์ (หน้าปัจจุบัน: ${finalAct || 'ไม่ทราบ'})`);
    }
    await sleep(900);
    await ensureCaptionOverlayDismissed(adb, req.serial, screen);

    if (req.disableWhatsappShare !== false) {
      const px = await inspectPublishScreenPixels(adb, req.serial);
      if (px?.whatsappGreen) {
        await safeTap(adb, req.serial, px.whatsappGreen.cx, px.whatsappGreen.cy);
        await sleep(600);
        logStep('🔕 ปิดปุ่มแชร์อัตโนมัติไปยัง WhatsApp แล้ว');
      } else {
        logStep('✓ ปุ่มแชร์อัตโนมัติไปยัง WhatsApp ปิดอยู่แล้ว');
      }
    }

    // 11. Tap Bottom Orange "โพสต์" Button on PublishVideoActivity (verified: x=57%, y=90.5%)
    let submitted = false;

    if (req.autoSubmit !== false) {
      logStep('🚀 กำลังกดปุ่ม "โพสต์" ลง Shopee Video...');
      for (let postTry = 0; postTry < 3 && !submitted; postTry++) {
        // Ensure caption cursor / keyboard / dark scrim isn't intercepting the Post button!
        await ensureCaptionOverlayDismissed(adb, req.serial, screen);
        // Verified wide orange "โพสต์" button on PublishVideoActivity (615/1080, 2172/2400)
        await safeTap(adb, req.serial, screen.w * 0.57, screen.h * 0.905);
        await sleep(2800);
        const afterPostAct = await getCurrentActivity(adb, req.serial);
        if (!/PublishVideoActivity/i.test(afterPostAct)) {
          submitted = true;
          break;
        }
        // If still on PublishVideoActivity, tap neutral whitespace / "ตกลง" once in case cursor kept focus
        await safeTap(adb, req.serial, screen.w * 0.91, screen.h * 0.065);
        await sleep(700);
        await hideKeyboardSafely(adb, req.serial);
        await sleep(500);
      }

      if (submitted) {
        logStep('✅ โพสต์วิดีโอลง Shopee Video เรียบร้อยแล้ว!');
      } else {
        logStep('ℹ️ กรอกข้อมูลบนหน้าโพสต์ Shopee ครบแล้ว — กดปุ่ม "โพสต์" สีส้มด้านล่างบนจอมือถือได้เลย');
      }
    } else {
      logStep('ℹ️ หยุดให้ตรวจสอบบนหน้าโพสต์ Shopee ตามที่ตั้งค่าไว้ — กด "โพสต์" บนจอมือถือได้เลย');
    }

    return {
      ok: true,
      submitted,
      steps,
      summary: submitted
        ? `โพสต์ Shopee Video ผ่านมือถือ ${req.serial} สำเร็จ!`
        : `ส่งวิดีโอและเตรียมหน้าโพสต์บนมือถือ ${req.serial} เรียบร้อย (รอกดยืนยันโพสต์บนมือถือ)`,
    };
  } finally {
    // Restore the user's original phone keyboard cleanly
    if (previousIme && !/adbkeyboard/i.test(previousIme)) {
      await runAdb(adb, req.serial, ['shell', 'ime', 'set', previousIme]).catch(() => {});
    }
  }
}

/**
 * Browser composer auto-upload helper for TikTok Studio, Facebook Reels, and Shopee Seller Centre
 * on Desktop Electron: opens the account's isolated session window, attaches the MP4 via CDP
 * DOM.setFileInputFiles, and pre-fills caption + hashtags so the user can review & publish cleanly.
 */
async function injectSellClipPublishBanner(
  win: import('electron').BrowserWindow,
  payload: { status: string; caption: string; link: string },
): Promise<void> {
  if (win.isDestroyed()) return;
  await win.webContents
    .executeJavaScript(
      `((data) => {
        const ID = 'sellclip-publish-helper-bar';
        const copyText = (txt, btn, origLabel) => {
          const done = () => {
            btn.textContent = '✓ คัดลอกแล้ว';
            setTimeout(() => { btn.textContent = origLabel; }, 1600);
          };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).then(done).catch(() => {
              const ta = document.createElement('textarea');
              ta.value = txt;
              ta.style.position = 'fixed';
              ta.style.opacity = '0';
              document.body.appendChild(ta);
              ta.select();
              try { document.execCommand('copy'); } catch {}
              ta.remove();
              done();
            });
          } else {
            const ta = document.createElement('textarea');
            ta.value = txt;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            try { document.execCommand('copy'); } catch {}
            ta.remove();
            done();
          }
        };
        let bar = document.getElementById(ID);
        if (!bar) {
          bar = document.createElement('div');
          bar.id = ID;
          bar.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;display:flex;align-items:center;gap:8px;max-width:94vw;padding:7px 14px;border-radius:16px;background:#0f172a;color:#f8fafc;border:1px solid rgba(45,212,191,0.55);box-shadow:0 8px 24px rgba(0,0,0,0.35);font-family:system-ui,-apple-system,sans-serif;font-size:12px;';
          const dot = document.createElement('span');
          dot.style.cssText = 'width:8px;height:8px;border-radius:50%;background:#14b8a6;flex-shrink:0;';
          const text = document.createElement('span');
          text.id = ID + '-msg';
          text.style.cssText = 'white-space:normal;line-height:1.35;max-width:58vw;font-weight:600;';
          bar.appendChild(dot);
          bar.appendChild(text);
          if (data.caption) {
            const bCap = document.createElement('button');
            bCap.type = 'button';
            bCap.textContent = 'คัดลอกแคปชั่น';
            bCap.style.cssText = 'background:#0d9488;color:#fff;border:0;border-radius:999px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;flex-shrink:0;';
            bCap.onclick = () => copyText(data.caption, bCap, 'คัดลอกแคปชั่น');
            bar.appendChild(bCap);
          }
          if (data.link) {
            const bLink = document.createElement('button');
            bLink.type = 'button';
            bLink.textContent = 'คัดลอกลิงก์สินค้า';
            bLink.style.cssText = 'background:#ea580c;color:#fff;border:0;border-radius:999px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;flex-shrink:0;';
            bLink.onclick = () => copyText(data.link, bLink, 'คัดลอกลิงก์สินค้า');
            bar.appendChild(bLink);
          }
          const bClose = document.createElement('button');
          bClose.type = 'button';
          bClose.textContent = '✕';
          bClose.style.cssText = 'background:transparent;color:#94a3b8;border:0;padding:2px 5px;font-size:13px;cursor:pointer;flex-shrink:0;';
          bClose.onclick = () => bar.remove();
          bar.appendChild(bClose);
          document.documentElement.appendChild(bar);
        }
        const msgEl = document.getElementById(ID + '-msg');
        if (msgEl) msgEl.textContent = data.status;
      })(${JSON.stringify(payload)})`,
      true,
    )
    .catch(() => {});
}

async function attachFileViaCdp(
  win: import('electron').BrowserWindow,
  videoFilePath: string,
  selectors: string[],
): Promise<boolean> {
  if (win.isDestroyed() || !fs.existsSync(videoFilePath)) return false;
  const dbg = win.webContents.debugger;
  try {
    if (!dbg.isAttached()) dbg.attach('1.3');
    const { root } = (await dbg.sendCommand('DOM.getDocument', {
      depth: -1,
      pierce: true,
    })) as { root: { nodeId: number } };
    for (const sel of selectors) {
      const { nodeIds } = (await dbg.sendCommand('DOM.querySelectorAll', {
        nodeId: root.nodeId,
        selector: sel,
      })) as { nodeIds: number[] };
      if (nodeIds && nodeIds.length > 0) {
        await dbg.sendCommand('DOM.setFileInputFiles', {
          nodeId: nodeIds[0],
          files: [videoFilePath],
        });
        return true;
      }
    }
    return false;
  } catch {
    return false;
  } finally {
    try {
      if (dbg.isAttached()) dbg.detach();
    } catch {
      // ignore detach error
    }
  }
}

export async function publishVideoViaBrowserSession(options: {
  accountId: string;
  platform: PostPlatform;
  videoFilePath: string | null;
  captionText: string;
  affiliateLink: string;
  productName?: string;
  productId?: string;
  aiLabel?: boolean;
  autoSubmit?: boolean;
  publishUrl?: string;
  onStep?: (msg: string) => void;
}): Promise<{
  opened: boolean;
  url: string;
  attachedFile: boolean;
  filledCaption: boolean;
  attachedProduct?: boolean;
  submitted?: boolean;
  summary?: string;
  steps?: string[];
}> {
  const target = PLATFORM_LOGIN_URLS[options.platform];
  const isShopee = options.platform === 'shopee';
  const url = options.publishUrl || (isShopee ? 'https://seller.shopee.co.th/' : target.studio);
  const steps: string[] = [];
  let lastStatus = isShopee
    ? 'กำลังเปิด Shopee Seller Centre...'
    : `กำลังเปิด ${target.label}...`;

  const emitStep = async (
    win: import('electron').BrowserWindow | null,
    msg: string,
  ): Promise<void> => {
    steps.push(msg);
    lastStatus = msg;
    options.onStep?.(msg);
    if (win && !win.isDestroyed()) {
      await injectSellClipPublishBanner(win, {
        status: lastStatus,
        caption: options.captionText || '',
        link: options.affiliateLink || '',
      });
    }
  };

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as typeof import('electron');
    const partition = `persist:sellclip-acct-${options.accountId}`;
    const win = new electron.BrowserWindow({
      width: 1260,
      height: 860,
      title: isShopee
        ? 'SellClip Publish — Shopee Video (Seller Centre)'
        : `SellClip Publish — ${target.label}`,
      autoHideMenuBar: true,
      webPreferences: {
        partition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });

    if (isShopee) {
      const reinject = () => {
        if (!win.isDestroyed()) {
          void injectSellClipPublishBanner(win, {
            status: lastStatus,
            caption: options.captionText || '',
            link: options.affiliateLink || '',
          });
        }
      };
      win.webContents.on('did-finish-load', reinject);
      win.webContents.on('did-navigate-in-page', reinject);
    }

    await win.loadURL(url);
    await sleep(3000);

    // ----- Dedicated Shopee Seller Centre Web Video Upload Flow -----
    if (isShopee) {
      await emitStep(win, 'เปิด Shopee Seller Centre แล้ว — กำลังตรวจสอบสถานะล็อกอิน...');

      const isLoginOrVerifyPage = async (): Promise<boolean> => {
        if (win.isDestroyed()) return false;
        const curUrl = win.webContents.getURL();
        if (/\/(login|signin|verify|captcha|account\/signin)/i.test(curUrl)) return true;
        return Boolean(
          await win.webContents
            .executeJavaScript(
              `(() => {
                if (document.querySelector('input[type="password"]')) return true;
                const txt = (document.body?.innerText || '').slice(0, 1200);
                return /เข้าสู่ระบบ|Log In|Sign In|Verify to continue|ยืนยันตัวตน/i.test(txt) &&
                  !/ศูนย์การตลาด|Marketing Centre|Live & Video/i.test(txt);
              })()`,
              true,
            )
            .catch(() => false),
        );
      };

      if (await isLoginOrVerifyPage()) {
        await emitStep(
          win,
          'กรุณาล็อกอิน Shopee Seller Centre (หรือยืนยันตัวตน) ในหน้าต่างนี้ — ระบบจะรอและทำต่ออัตโนมัติ...',
        );
        let loggedIn = false;
        for (let i = 0; i < 60 && !win.isDestroyed(); i++) {
          await sleep(2000);
          if (!(await isLoginOrVerifyPage())) {
            loggedIn = true;
            await sleep(2000);
            break;
          }
        }
        if (!loggedIn) {
          const summary =
            'ยังไม่ได้ล็อกอิน Shopee Seller Centre (หมดเวลารอ) — กรุณาล็อกอินในหน้าต่างเบราว์เซอร์แล้วกดโพสต์ใหม่อีกครั้ง';
          await emitStep(win, summary);
          return {
            opened: true,
            url: win.isDestroyed() ? url : win.webContents.getURL(),
            attachedFile: false,
            filledCaption: false,
            attachedProduct: false,
            submitted: false,
            summary,
            steps,
          };
        }
      }

      const clickVisibleLabel = async (patterns: string[]): Promise<string | null> => {
        if (win.isDestroyed()) return null;
        return (await win.webContents
          .executeJavaScript(
            `((pats) => {
              const regexes = pats.map((p) => new RegExp(p, 'i'));
              const els = Array.from(document.querySelectorAll('a, button, [role="menuitem"], [role="tab"], [role="button"], li, span, div'));
              const candidates = [];
              for (const el of els) {
                if (el.closest('#sellclip-publish-helper-bar')) continue;
                const r = el.getBoundingClientRect();
                if (r.width < 12 || r.height < 12 || r.width > 420 || r.height > 120) continue;
                const st = window.getComputedStyle(el);
                if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) === 0) continue;
                const txt = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
                if (!txt || txt.length > 48) continue;
                if (regexes.some((rx) => rx.test(txt))) {
                  candidates.push({ el, txt, area: r.width * r.height, depth: el.querySelectorAll('*').length });
                }
              }
              if (!candidates.length) return null;
              candidates.sort((a, b) => a.depth - b.depth || a.area - b.area);
              const pick = candidates[0].el;
              pick.scrollIntoView({ block: 'center', inline: 'center' });
              pick.click();
              return candidates[0].txt;
            })(${JSON.stringify(patterns)})`,
            true,
          )
          .catch(() => null)) as string | null;
      };

      const hasFileInput = async (): Promise<boolean> => {
        if (win.isDestroyed()) return false;
        return Boolean(
          await win.webContents
            .executeJavaScript(
              `Boolean(document.querySelector('input[type="file"][accept*="video"], input[type="file"][accept*="mp4"], input[type="file"]'))`,
              true,
            )
            .catch(() => false),
        );
      };

      const isSellerOnboardingPage = async (): Promise<boolean> => {
        if (win.isDestroyed()) return false;
        return Boolean(
          await win.webContents
            .executeJavaScript(
              `(() => {
                const txt = (document.body?.innerText || '').slice(0, 1500);
                return /(สร้างบัญชีผู้ขาย|ยินดีต้อนรับผู้ใช้ใหม่|Start Selling|Create.*Seller Account)/i.test(txt) &&
                  !/(ศูนย์การตลาด|Marketing Centre|Live\\s*&\\s*Video)/i.test(txt);
              })()`,
              true,
            )
            .catch(() => false),
        );
      };

      if (await isSellerOnboardingPage()) {
        const summary =
          'บัญชีนี้ยังไม่ได้เปิดบัญชีผู้ขายบน Shopee Seller Centre (ขึ้นหน้า "สร้างบัญชีผู้ขาย") — กดปุ่มสีส้ม "สร้างบัญชีผู้ขาย" ในหน้าต่างนี้ 1 ครั้งเพื่อเปิดเมนู ศูนย์การตลาด → Live & Video → Video (เพิ่มสินค้าร้านอื่นได้เมื่อเป็น Affiliate) หรือสลับกลับไปใช้โหมดมือถือ (ADB)';
        await emitStep(win, summary);
        return {
          opened: true,
          url: win.isDestroyed() ? url : win.webContents.getURL(),
          attachedFile: false,
          filledCaption: false,
          attachedProduct: false,
          submitted: false,
          summary,
          steps,
        };
      }

      if (!(await hasFileInput())) {
        await emitStep(win, 'กำลังไปเมนู ศูนย์การตลาด → Live & Video → Video...');
        let clickedMarketing = false;
        let clickedLiveVideo = false;
        let clickedVideoTab = false;
        let clickedUpload = false;

        for (let tick = 0; tick < 12 && !win.isDestroyed(); tick++) {
          if (await hasFileInput()) break;

          if (!clickedLiveVideo) {
            const hitLv = await clickVisibleLabel(['^Live\\s*&\\s*Video$', '^ไลฟ์และวิดีโอ$', 'Live\\s*&\\s*Video']);
            if (hitLv) {
              clickedLiveVideo = true;
              await emitStep(win, `เข้าเมนู "${hitLv}" แล้ว...`);
              await sleep(2200);
              continue;
            }
          }
          if (!clickedMarketing) {
            const hitMk = await clickVisibleLabel(['^ศูนย์การตลาด$', '^Marketing Centre$', 'ศูนย์การตลาด', 'Marketing Centre']);
            if (hitMk) {
              clickedMarketing = true;
              await emitStep(win, `เปิดเมนู "${hitMk}" แล้ว...`);
              await sleep(1600);
              continue;
            }
          }
          if (clickedLiveVideo && !clickedVideoTab) {
            const hitVt = await clickVisibleLabel(['^Video$', '^Shopee Video$', '^วิดีโอ$']);
            if (hitVt) {
              clickedVideoTab = true;
              await emitStep(win, `เลือกแท็บ "${hitVt}" แล้ว...`);
              await sleep(1800);
              continue;
            }
          }
          if (!clickedUpload) {
            const hitUp = await clickVisibleLabel(['^อัปโหลดวิดีโอ$', '^Upload Video$', 'อัปโหลดวิดีโอ', 'Upload Video', '^เลือกวิดีโอ$', 'Select Videos?']);
            if (hitUp) {
              clickedUpload = true;
              await emitStep(win, `กดปุ่ม "${hitUp}" แล้ว กำลังรอช่องแนบไฟล์...`);
              await sleep(2200);
              continue;
            }
          }
          await sleep(1500);
        }
      }

      let attachedFile = false;
      if (options.videoFilePath && fs.existsSync(options.videoFilePath) && !win.isDestroyed()) {
        for (let waitFile = 0; waitFile < 5 && !attachedFile && !win.isDestroyed(); waitFile++) {
          attachedFile = await attachFileViaCdp(win, options.videoFilePath, [
            'input[type="file"][accept*="video"]',
            'input[type="file"][accept*="mp4"]',
            'input[type="file"]',
          ]);
          if (!attachedFile) await sleep(1500);
        }
      }

      if (!attachedFile) {
        const summary =
          'ไม่พบเมนู Live & Video / ช่องอัปโหลดวิดีโอใน Shopee Seller Centre ของบัญชีนี้ — หากเป็นบัญชี Affiliate อย่างเดียวให้สลับกลับไปใช้โหมดมือถือ (ADB) หรือคลิกเมนู Live & Video → Video → อัปโหลดวิดีโอ ด้วยตัวเองในหน้าต่างนี้';
        await emitStep(win, summary);
        return {
          opened: true,
          url: win.isDestroyed() ? url : win.webContents.getURL(),
          attachedFile: false,
          filledCaption: false,
          attachedProduct: false,
          submitted: false,
          summary,
          steps,
        };
      }

      await emitStep(win, 'แนบไฟล์วิดีโอเข้า Shopee Seller Centre แล้ว — กำลังรอหน้ากรอกรายละเอียด...');
      await sleep(3200);

      let filledCaption = false;
      if (options.captionText && !win.isDestroyed()) {
        for (let capTry = 0; capTry < 8 && !filledCaption && !win.isDestroyed(); capTry++) {
          filledCaption = Boolean(
            await win.webContents
              .executeJavaScript(
                `((rawText) => {
                  const boxes = Array.from(document.querySelectorAll('textarea, [contenteditable="true"][role="textbox"], div[contenteditable="true"]'))
                    .filter((el) => {
                      if (el.closest('#sellclip-publish-helper-bar')) return false;
                      const r = el.getBoundingClientRect();
                      return r.width > 80 && r.height > 28;
                    });
                  if (!boxes.length) return false;
                  const preferred = boxes.find((el) => {
                    const ph = (el.getAttribute('placeholder') || el.getAttribute('aria-label') || '').toLowerCase();
                    return /แคป|คำบรรยาย|caption|desc|รายละเอียด/.test(ph);
                  }) || boxes[0];
                  const maxLenAttr = Number(preferred.getAttribute('maxlength') || 0);
                  const text = maxLenAttr > 0 && rawText.length > maxLenAttr ? rawText.slice(0, maxLenAttr).trim() : rawText;
                  preferred.focus();
                  if (preferred.tagName === 'TEXTAREA' || preferred.tagName === 'INPUT') {
                    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
                      || Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                    if (setter) setter.call(preferred, text);
                    else preferred.value = text;
                    preferred.dispatchEvent(new Event('input', { bubbles: true }));
                    preferred.dispatchEvent(new Event('change', { bubbles: true }));
                  } else {
                    document.execCommand('selectAll', false);
                    document.execCommand('insertText', false, text);
                    preferred.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
                  }
                  return true;
                })(${JSON.stringify(options.captionText)})`,
                true,
              )
              .catch(() => false),
          );
          if (!filledCaption) await sleep(1500);
        }
        if (filledCaption) {
          await emitStep(win, 'กรอกแคปชั่น + แฮชแท็กให้อัตโนมัติแล้ว');
        }
      }

      if (options.aiLabel !== false && !win.isDestroyed()) {
        const toggledAi = Boolean(
          await win.webContents
            .executeJavaScript(
              `(() => {
                const labels = Array.from(document.querySelectorAll('label, span, div')).filter((el) => {
                  if (el.closest('#sellclip-publish-helper-bar')) return false;
                  const t = (el.innerText || '').trim();
                  return t.length > 0 && t.length <= 60 && /(สร้างโดย\\s*AI|ป้ายกำกับ\\s*AI|AI[- ]generated|AI\\s*label)/i.test(t);
                });
                for (const lbl of labels) {
                  const row = lbl.closest('div, label, li, section') || lbl.parentElement;
                  if (!row) continue;
                  const cb = row.querySelector('input[type="checkbox"]');
                  if (cb && !cb.checked) { cb.click(); return true; }
                  const sw = row.querySelector('[role="switch"]');
                  if (sw && sw.getAttribute('aria-checked') === 'false') { sw.click(); return true; }
                }
                return false;
              })()`,
              true,
            )
            .catch(() => false),
        );
        if (toggledAi) await emitStep(win, 'เปิดป้ายกำกับ AI แล้ว');
      }

      // Open "Add Products / เพิ่มสินค้า" modal and pre-fill search query/link for user confirmation
      // Strict safety rule: never force-submit a Shopee Video before product basket is confirmed!
      const queryText = (options.productId || '').trim();
      if ((options.affiliateLink || queryText || options.productName) && !win.isDestroyed()) {
        const hitAddProd = await clickVisibleLabel([
          '^เพิ่มสินค้า$',
          '^Add Products?$',
          'เพิ่มสินค้า',
          'Add Products?',
        ]);
        if (hitAddProd) {
          await emitStep(win, `เปิดหน้าต่าง "${hitAddProd}" แล้ว — กำลังค้นหาสินค้าเพื่อปักตะกร้า...`);
          await sleep(1400);
          const prefilled = Boolean(
            await win.webContents
              .executeJavaScript(
                `((payload) => {
                  const inputs = Array.from(document.querySelectorAll('input[type="text"], input[type="search"], input:not([type])'))
                    .filter((el) => {
                      if (el.closest('#sellclip-publish-helper-bar')) return false;
                      const r = el.getBoundingClientRect();
                      return r.width > 120 && r.height > 20;
                    });
                  if (!inputs.length) return false;
                  const linkInp = inputs.find((el) => /ลิงก์|link|url/i.test(el.placeholder || ''));
                  const searchInp = inputs.find((el) => /ค้นหา|search|ชื่อ|id|รหัส/i.test(el.placeholder || '')) || inputs[inputs.length - 1];
                  const target = linkInp || searchInp;
                  const val = linkInp
                    ? (payload.affiliateLink || payload.productId || payload.productName)
                    : (payload.productId || payload.productName || payload.affiliateLink);
                  if (!val) return false;
                  target.focus();
                  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                  if (setter) setter.call(target, val);
                  else target.value = val;
                  target.dispatchEvent(new Event('input', { bubbles: true }));
                  target.dispatchEvent(new Event('change', { bubbles: true }));
                  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
                  return true;
                })(${JSON.stringify({
                  affiliateLink: options.affiliateLink || '',
                  productId: queryText,
                  productName: (options.productName || '').slice(0, 60),
                })})`,
                true,
              )
              .catch(() => false),
          );
          if (prefilled) {
            await emitStep(win, 'วางคำค้นหา/ลิงก์สินค้าในช่องเพิ่มสินค้าแล้ว — กรุณาติ๊กเลือกสินค้าและกดโพสต์ยืนยัน');
          }
        }
      }

      const summary = `เปิด Shopee Seller Centre แล้ว${attachedFile ? ' • แนบไฟล์วิดีโออัตโนมัติ' : ''}${filledCaption ? ' • กรอกแคปชัน+แฮชแท็กแล้ว' : ''} — กรุณาตรวจเลือกสินค้าใน "เพิ่มสินค้า" แล้วกดยืนยันโพสต์ในหน้าต่างเบราว์เซอร์`;
      await emitStep(win, 'พร้อมตรวจเลือกสินค้า & กดยืนยันโพสต์ในหน้าต่างนี้');

      return {
        opened: true,
        url: win.isDestroyed() ? url : win.webContents.getURL(),
        attachedFile,
        filledCaption,
        attachedProduct: false,
        submitted: false,
        summary,
        steps,
      };
    }

    // ----- Existing TikTok Studio / Facebook Reels Composer Flow -----
    let attachedFile = false;
    let filledCaption = false;

    if (options.videoFilePath && fs.existsSync(options.videoFilePath) && !win.isDestroyed()) {
      attachedFile = await attachFileViaCdp(win, options.videoFilePath, ['input[type="file"]']);
      if (attachedFile) await sleep(2500);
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
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      opened: false,
      url,
      attachedFile: false,
      filledCaption: false,
      attachedProduct: false,
      submitted: false,
      summary: isShopee ? `เปิดหน้า Shopee Seller Centre ไม่สำเร็จ: ${msg}` : undefined,
      steps,
    };
  }
}
