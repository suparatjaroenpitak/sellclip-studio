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
    const dumpOut = await runAdb(
      adbPath,
      serial,
      ['shell', 'uiautomator', 'dump', '/sdcard/sellclip_ui.xml'],
      15_000,
    );
    if (!/dumped to/i.test(dumpOut)) return [];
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

async function inputUnicodeTextOnPhone(
  adbPath: string,
  serial: string,
  text: string,
  hasAdbKeyboard: boolean,
): Promise<void> {
  if (!text.trim()) return;
  if (hasAdbKeyboard) {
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
  const diag = await inspectAdbDevice(store, req.serial);
  if (!diag.ok) {
    throw new Error(`ไม่สามารถเชื่อมต่อมือถือ ${req.serial}: ${diag.message}`);
  }
  if (!diag.shopeeInstalled) {
    throw new Error(`ไม่พบแอป Shopee (com.shopee.th) บนมือถือ ${req.serial}`);
  }

  const screen = await getScreenDimensions(adb, req.serial);
  let previousIme = '';

  try {
    // 1. Wake screen & push video into /sdcard/Movies/SellClip (indexed immediately by Android 11-15 MediaStore)
    logStep(`📱 เชื่อมต่อมือถือ ${req.serial} (${screen.w}x${screen.h} • Android ${diag.androidVersion})`);
    await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']).catch(() => {});
    await runAdb(adb, req.serial, ['shell', 'mkdir', '-p', '/sdcard/Movies/SellClip']).catch(() => {});

    const safeName = `sellclip_${Date.now()}${path.extname(req.videoFilePath) || '.mp4'}`;
    const remotePath = `/sdcard/Movies/SellClip/${safeName}`;
    logStep(`📤 กำลังส่งวิดีโอเข้ามือถือ (${safeName})...`);
    await runAdb(adb, req.serial, ['push', req.videoFilePath, remotePath], 60_000);

    // 2. Refresh Android MediaStore (both legacy broadcast & Android 11-15 content scan_volume)
    logStep('🔄 สแกนแกลเลอรีมือถือให้เห็นคลิปใหม่...');
    await runAdb(adb, req.serial, [
      'shell',
      'am',
      'broadcast',
      '-a',
      'android.intent.action.MEDIA_SCANNER_SCAN_FILE',
      '-d',
      `file://${remotePath}`,
    ]).catch(() => {});
    await runAdb(adb, req.serial, [
      'shell',
      'content',
      'call',
      '--uri',
      'content://media/external',
      '--method',
      'scan_volume',
      '--arg',
      'external_primary',
    ]).catch(() => {});
    await sleep(1600);

    // Save current keyboard & switch to ADBKeyboard temporarily if installed (so Thai types natively)
    if (diag.adbKeyboardInstalled) {
      previousIme = (
        await runAdb(adb, req.serial, ['shell', 'settings', 'get', 'secure', 'default_input_method']).catch(() => '')
      ).trim();
      await runAdb(adb, req.serial, ['shell', 'ime', 'enable', 'com.android.adbkeyboard/.AdbIME']).catch(() => {});
      await runAdb(adb, req.serial, ['shell', 'ime', 'set', 'com.android.adbkeyboard/.AdbIME']).catch(() => {});
    }

    // 3. Bring Shopee TH to foreground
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
    await sleep(3200);

    // 4. Smart Entry into Video Camera / Post Video screen (supports Creator Profile, Live & Video, or Home!)
    const findPostVideoBtn = (nodes: UiNode[]) =>
      nodes.find(
        (n) =>
          /click to post video|โพสต์วิดีโอ|post\s*video|สร้างวิดีโอ|create\s*video/i.test(`${n.text} ${n.desc}`),
      );

    let enteredCamera = false;
    for (let attempt = 0; attempt < 4 && !enteredCamera; attempt++) {
      const nodes = await dumpUiNodes(adb, req.serial);

      // Already on Gallery / Camera screen?
      if (nodes.some((n) => /คลังภาพ|gallery|อัปโหลด|upload/i.test(`${n.text} ${n.desc}`))) {
        enteredCamera = true;
        break;
      }

      // Case A: Direct "โพสต์วิดีโอ" / "click to post video" floating button (e.g. Creator Profile bottom-right!)
      const directPostBtn = findPostVideoBtn(nodes);
      if (directPostBtn) {
        logStep(`🎬 พบปุ่ม "โพสต์วิดีโอ" — กำลังเปิดหน้าอัปโหลด...`);
        await safeTap(adb, req.serial, directPostBtn.cx, directPostBtn.cy);
        await sleep(2600);
        enteredCamera = true;
        break;
      }

      // Case B: Bottom tab "Live & Video" / "วิดีโอ" on Shopee Home
      const liveVideoTab = nodes.find(
        (n) =>
          n.cy > screen.h * 0.85 &&
          /live\s*&\s*video|live|วิดีโอ|video/i.test(`${n.text} ${n.desc}`),
      );
      if (liveVideoTab) {
        logStep('🎬 แตะแท็บ Live & Video...');
        await safeTap(adb, req.serial, liveVideoTab.cx, liveVideoTab.cy);
        await sleep(2800);
        // Inside Live & Video feed, check for create/post button or top-right camera icon
        const feedNodes = await dumpUiNodes(adb, req.serial);
        const feedCreate =
          findPostVideoBtn(feedNodes) ||
          feedNodes.find(
            (n) =>
              n.cy < screen.h * 0.16 &&
              n.cx > screen.w * 0.72 &&
              (/camera|create|post|สร้าง|กล้อง|โพสต์|\+/i.test(`${n.text} ${n.desc} ${n.resId}`) || n.clickable),
          );
        if (feedCreate) {
          logStep('🎥 เปิดกล้อง / สร้างวิดีโอ Shopee...');
          await safeTap(adb, req.serial, feedCreate.cx, feedCreate.cy);
          await sleep(2600);
          enteredCamera = true;
          break;
        }
        // Fallback for animated Live & Video screen where uiautomator dump cannot settle: tap top-right camera icon
        if (feedNodes.length === 0) {
          logStep('🎥 แตะไอคอนสร้างวิดีโอมุมขวาบน (Live & Video)...');
          await safeTap(adb, req.serial, screen.w * 0.91, screen.h * 0.068);
          await sleep(2600);
          enteredCamera = true;
          break;
        }
      }

      // Case C: Handle modal/popups or nested screens
      const closeBtn = nodes.find((n) => /^(ปิด|close|ข้าม|skip|ทีหลัง|later)$/i.test(n.text.trim()));
      if (closeBtn) {
        await safeTap(adb, req.serial, closeBtn.cx, closeBtn.cy);
        await sleep(1200);
      } else if (attempt === 1) {
        await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', 'KEYCODE_BACK']).catch(() => {});
        await sleep(1500);
      } else {
        await sleep(1500);
      }
    }

    if (!enteredCamera) {
      throw new Error(
        'หาปุ่ม "โพสต์วิดีโอ" หรือแท็บ "Live & Video" บนหน้าจอ Shopee ไม่พบ — ลองเปิดแอป Shopee ไปหน้าหลักหรือหน้าโปรไฟล์วิดีโอแล้วกด "โพสต์เลย" อีกครั้ง',
      );
    }

    // 5. Handle any first-run Android camera/storage permission prompt, then open Gallery if on Camera screen
    for (let permTry = 0; permTry < 2; permTry++) {
      const pNodes = await dumpUiNodes(adb, req.serial);
      const allowBtn = pNodes.find(
        (n) =>
          /permission_allow/i.test(n.resId) ||
          /^(ขณะใช้แอป|อนุญาตขณะใช้แอป|อนุญาตทั้งหมด|อนุญาต|while using the app|allow all|allow)$/i.test(
            n.text.trim(),
          ),
      );
      if (!allowBtn) break;
      logStep('🔓 กดอนุญาตสิทธิ์กล้อง/แกลเลอรีให้แอป Shopee...');
      await safeTap(adb, req.serial, allowBtn.cx, allowBtn.cy);
      await sleep(1400);
    }

    const postEntryNodes = await dumpUiNodes(adb, req.serial);
    const alreadyInGallery =
      postEntryNodes.some(
        (n) => n.cy < screen.h * 0.25 && /^(วิดีโอ|ทั้งหมด|รูปภาพ|videos?|all|photos?)$/i.test(n.text.trim()),
      ) ||
      postEntryNodes.some(
        (n) => /^\d{1,2}:\d{2}$/.test(n.text.trim()) && n.y1 > screen.h * 0.14 && n.y2 < screen.h * 0.75,
      );

    if (!alreadyInGallery) {
      logStep('🖼️ เปิดคลังภาพเพื่อเลือกคลิปใหม่...');
      const galleryBtn = await tapMatchingNode(
        adb,
        req.serial,
        (n) => /คลังภาพ|แกลเลอรี|gallery|อัลบั้ม|อัปโหลด|upload/i.test(`${n.text} ${n.desc}`),
        3,
        2000,
      );
      if (!galleryBtn) {
        // Fallback: bottom-right gallery thumbnail in Shopee camera screen (~x=82%, y=84%)
        await safeTap(adb, req.serial, screen.w * 0.82, screen.h * 0.84);
        await sleep(2000);
      }
    } else {
      logStep('🖼️ อยู่ในหน้าเลือกคลิปจากแกลเลอรีแล้ว...');
    }

    // 6. Select first (newest) video in Gallery
    logStep('🎞️ เลือกคลิปวิดีโอล่าสุดจากแกลเลอรี...');
    const galleryNodes = await dumpUiNodes(adb, req.serial);
    // Prefer switching to "วิดีโอ / Videos" tab if present inside picker
    const videosFilterTab = galleryNodes.find(
      (n) => n.cy < screen.h * 0.25 && /^(วิดีโอ|videos?)$/i.test(n.text.trim()),
    );
    if (videosFilterTab) {
      await safeTap(adb, req.serial, videosFilterTab.cx, videosFilterTab.cy);
      await sleep(1400);
    }

    const mediaNodes = await dumpUiNodes(adb, req.serial);
    // Find first video item (looks for duration label like "00:10" / "0:08" or top-left grid tile)
    const durationNode = mediaNodes.find(
      (n) => /^\d{1,2}:\d{2}$/.test(n.text.trim()) && n.y1 > screen.h * 0.14 && n.y2 < screen.h * 0.7,
    );
    const gridTile =
      durationNode ||
      mediaNodes.find(
        (n) =>
          n.clickable &&
          n.x1 < screen.w * 0.35 &&
          n.y1 > screen.h * 0.14 &&
          n.y2 < screen.h * 0.55 &&
          n.x2 - n.x1 > 140 &&
          n.y2 - n.y1 > 140,
      );

    if (gridTile) {
      await safeTap(adb, req.serial, gridTile.cx, gridTile.cy);
    } else {
      // Standard top-left cell of 3-column media grid
      await safeTap(adb, req.serial, screen.w * 0.17, screen.h * 0.26);
    }
    await sleep(1600);

    // Tap "ถัดไป / Next" up to twice (Gallery -> Video Editor -> Post Details screen)
    for (let nextStep = 0; nextStep < 2; nextStep++) {
      const nextBtn = await tapMatchingNode(
        adb,
        req.serial,
        (n) => /^(ถัดไป|next|ดำเนินการต่อ|ต่อไป|ยืนยัน)(\s*\(\d+\))?$/i.test(n.text.trim()),
        3,
        2200,
      );
      if (nextBtn) {
        logStep(`✓ กดถัดไป (${nextStep + 1}/2)`);
      }
    }

    // 7. STRICTLY VERIFY WE REACHED THE SHOPEE VIDEO POST DETAILS SCREEN!
    const postScreenNodes = await dumpUiNodes(adb, req.serial);
    const onPostForm = postScreenNodes.some((n) =>
      /เพิ่มคำอธิบาย|เขียนคำอธิบาย|เพิ่มสินค้า|เพิ่มป้ายกำกับ\s*ai|add\s*description|add\s*product|โพสต์ลง/i.test(
        `${n.text} ${n.desc}`,
      ),
    );
    if (!onPostForm) {
      throw new Error(
        `ส่งวิดีโอ (${safeName}) เข้ามือถือแล้ว แต่ยังไม่ถึงหน้ากรอกรายละเอียดโพสต์ Shopee — ตรวจสอบจอมือถือ (เปิดปุ่ม "จอสด scrcpy" ในหน้าบัญชีของฉันเพื่อดูขั้นตอนได้)`,
      );
    }
    logStep('✓ เข้าหน้ากรอกรายละเอียดโพสต์ Shopee Video แล้ว');

    // 8. Fill Caption & Hashtags
    const fullCaption = [req.caption, req.hashtags.join(' ')].filter(Boolean).join('\n').trim();
    const captionBox = postScreenNodes.find((n) =>
      /เพิ่มคำอธิบาย|เขียนคำอธิบาย|บอกเล่า|add\s*description|caption/i.test(`${n.text} ${n.desc} ${n.resId}`),
    );
    if (captionBox && fullCaption) {
      logStep('✍️ กรอกแคปชันและแฮชแท็กภาษาไทย...');
      await safeTap(adb, req.serial, captionBox.cx, captionBox.cy);
      await sleep(900);
      await inputUnicodeTextOnPhone(adb, req.serial, fullCaption, diag.adbKeyboardInstalled);
      // Dismiss soft keyboard cleanly so bottom options are visible
      await runAdb(adb, req.serial, ['shell', 'input', 'keyevent', 'KEYCODE_BACK']).catch(() => {});
      await sleep(700);
    }

    // 9. Attach Product from Affiliate Link (STRICT match: "เพิ่มสินค้า" / "Add Product" — never generic "สินค้า"!)
    if (req.affiliateLink) {
      const addProdBtn = await tapMatchingNode(
        adb,
        req.serial,
        (n) => /เพิ่มสินค้า|add\s*product/i.test(`${n.text} ${n.desc}`),
        2,
        2200,
      );
      if (addProdBtn) {
        logStep('🛒 เปิดหน้าเพิ่มสินค้า → แนบจากลิงก์ Affiliate...');
        // Look for Link tab / Link icon inside Add Product screen
        const linkTab = await tapMatchingNode(
          adb,
          req.serial,
          (n) => /ลิงก์|วางลิงก์|นำเข้าลิงก์|link/i.test(`${n.text} ${n.desc}`),
          2,
          1400,
        );
        if (linkTab) {
          const urlBox = await tapMatchingNode(
            adb,
            req.serial,
            (n) => /วางลิงก์|ใส่ลิงก์|paste|url|http|link/i.test(`${n.text} ${n.desc} ${n.resId}`),
            2,
            900,
          );
          if (urlBox) {
            await inputUnicodeTextOnPhone(adb, req.serial, req.affiliateLink, diag.adbKeyboardInstalled);
          } else {
            await inputUnicodeTextOnPhone(adb, req.serial, req.affiliateLink, diag.adbKeyboardInstalled);
          }
          await sleep(600);
          await tapMatchingNode(
            adb,
            req.serial,
            (n) => /^(นำเข้า|เพิ่ม|ค้นหา|ยืนยัน|ตกลง|import|add|confirm|ok)$/i.test(n.text.trim()),
            2,
            1800,
          );
          // Select & confirm the imported product back to Post form
          await tapMatchingNode(
            adb,
            req.serial,
            (n) => /^(เพิ่ม|เลือก|ยืนยัน|เสร็จสิ้น|add|done|confirm)$/i.test(n.text.trim()) && n.cy > screen.h * 0.7,
            2,
            1500,
          );
          logStep('✓ แนบสินค้าจากลิงก์ Affiliate แล้ว');
        }
      }
    }

    // 10. Toggle AI-Generated Label if requested
    if (req.aiLabel) {
      const aiRow = await tapMatchingNode(
        adb,
        req.serial,
        (n) => /เพิ่มป้ายกำกับ\s*ai|ป้ายกำกับ\s*ai|สร้างโดย\s*ai|ai[\s-]*generated/i.test(`${n.text} ${n.desc}`),
        2,
        900,
      );
      if (aiRow) logStep('🤖 เปิดป้ายกำกับเนื้อหา AI แล้ว');
    }

    // 11. Tap Bottom Post Button ONLY (y > 82% of screen height so it NEVER taps a top/profile tab!)
    let submitted = false;
    if (req.autoSubmit !== false) {
      const postBtn = await tapMatchingNode(
        adb,
        req.serial,
        (n) =>
          n.cy > screen.h * 0.82 &&
          /^(โพสต์|โพสต์เลย|เผยแพร่|post|publish)$/i.test(n.text.trim()),
        2,
        2500,
      );
      if (postBtn) {
        submitted = true;
        logStep('✅ กดปุ่ม "โพสต์" ลง Shopee Video เรียบร้อย!');
      } else {
        logStep('ℹ️ กรอกข้อมูลบนหน้าโพสต์ Shopee ครบแล้ว — กดปุ่ม "โพสต์" บนหน้าจอมือถือเพื่อยืนยันได้เลย');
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
