import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { StudioStore } from './store';
import { inspectSystemTools } from './media';

const execFileAsync = promisify(execFile);

const SCRCPY_FALLBACK_WIN64_URL =
  'https://github.com/Genymobile/scrcpy/releases/download/v3.1/scrcpy-win64-v3.1.zip';
const ADB_KEYBOARD_APK_URL =
  'https://raw.githubusercontent.com/senzhk/ADBKeyBoard/8dd0b6924e45ac5565f77f13cf8e8eaf47dbb1b0/ADBKeyboard.apk';

export interface PhoneToolsStatus {
  toolsDir: string;
  adbPath: string | null;
  scrcpyPath: string | null;
  adbKeyboardApkPath: string | null;
  ready: boolean;
}

function findFileRecursive(rootDir: string, filename: string, maxDepth = 3): string | null {
  if (!fs.existsSync(rootDir) || maxDepth < 0) return null;
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(rootDir, e.name);
    if (e.isFile() && e.name.toLowerCase() === filename.toLowerCase()) {
      return full;
    }
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      const hit = findFileRecursive(path.join(rootDir, e.name), filename, maxDepth - 1);
      if (hit) return hit;
    }
  }
  return null;
}

export function getBundledPhoneToolsDir(store: StudioStore): string {
  const dir = path.join(store.dataDir, 'tools');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export async function getPhoneToolsStatus(store: StudioStore): Promise<PhoneToolsStatus> {
  const toolsDir = getBundledPhoneToolsDir(store);
  const scrcpyDir = path.join(toolsDir, 'scrcpy');
  const adbExeName = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const scrcpyExeName = process.platform === 'win32' ? 'scrcpy.exe' : 'scrcpy';

  const bundledAdb = findFileRecursive(scrcpyDir, adbExeName);
  const bundledScrcpy = findFileRecursive(scrcpyDir, scrcpyExeName);
  const apkPath = path.join(toolsDir, 'ADBKeyboard.apk');
  const hasApk = fs.existsSync(apkPath) && fs.statSync(apkPath).size > 5000;

  const sysTools = await inspectSystemTools(store);
  const adbPath = bundledAdb || sysTools.adbPath;

  return {
    toolsDir,
    adbPath,
    scrcpyPath: bundledScrcpy,
    adbKeyboardApkPath: hasApk ? apkPath : null,
    ready: Boolean(adbPath),
  };
}

async function resolveLatestScrcpyWin64Url(): Promise<{ url: string; tag: string }> {
  try {
    const resp = await fetch('https://api.github.com/repos/Genymobile/scrcpy/releases/latest', {
      headers: {
        'User-Agent': 'SellClip-Studio/1.0',
        Accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(12_000),
    });
    if (resp.ok) {
      const data = (await resp.json()) as {
        tag_name?: string;
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      };
      const targetPattern =
        process.platform === 'win32'
          ? /scrcpy-win64-.*\.zip$/i
          : process.platform === 'darwin'
            ? process.arch === 'arm64'
              ? /scrcpy-macos-aarch64-.*\.tar\.gz$/i
              : /scrcpy-macos-x86_64-.*\.tar\.gz$/i
            : /scrcpy-linux-x86_64-.*\.tar\.gz$/i;
      const asset = (data.assets || []).find((a) => a.name && targetPattern.test(a.name));
      if (asset?.browser_download_url) {
        return { url: asset.browser_download_url, tag: data.tag_name || 'latest' };
      }
    }
  } catch {
    // use known stable fallback
  }
  return { url: SCRCPY_FALLBACK_WIN64_URL, tag: 'v3.1' };
}

async function downloadFile(url: string, destPath: string): Promise<void> {
  const resp = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'SellClip-Studio/1.0' },
    signal: AbortSignal.timeout(120_000),
  });
  if (!resp.ok) {
    throw new Error(`Download failed (${resp.status}) from ${url}`);
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.byteLength < 10_000) {
    throw new Error(`Downloaded file too small (${buf.byteLength} bytes)`);
  }
  fs.writeFileSync(destPath, buf);
}

/**
 * Downloads official open-source Genymobile/scrcpy (which bundles adb.exe + scrcpy.exe, Apache-2.0)
 * and senzhk/ADBKeyBoard (ADBKeyboard.apk for native Thai Unicode typing) into SellClip's tools folder.
 */
export async function installPhoneTools(
  store: StudioStore,
  onProgress?: (msg: string) => void,
): Promise<PhoneToolsStatus & { tag: string }> {
  const toolsDir = getBundledPhoneToolsDir(store);
  const scrcpyDir = path.join(toolsDir, 'scrcpy');
  fs.mkdirSync(scrcpyDir, { recursive: true });

  onProgress?.('กำลังค้นหาเวอร์ชันล่าสุดของ scrcpy + ADB (Genymobile/scrcpy)...');
  const { url, tag } = await resolveLatestScrcpyWin64Url();

  const archiveExt = url.endsWith('.tar.gz') ? '.tar.gz' : '.zip';
  const archivePath = path.join(toolsDir, `scrcpy-${tag}${archiveExt}`);

  onProgress?.(`กำลังดาวน์โหลดชุดเชื่อมมือถือ scrcpy ${tag} (รวม adb.exe)...`);
  await downloadFile(url, archivePath);

  onProgress?.('กำลังแตกไฟล์ชุดเชื่อมมือถือ...');
  if (archiveExt === '.zip' && process.platform === 'win32') {
    await execFileAsync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${scrcpyDir.replace(/'/g, "''")}' -Force`,
      ],
      { windowsHide: true, timeout: 60_000 },
    );
  } else {
    await execFileAsync('tar', ['-xzf', archivePath, '-C', scrcpyDir], {
      windowsHide: true,
      timeout: 60_000,
    });
  }
  try {
    fs.unlinkSync(archivePath);
  } catch {
    // ignore cleanup error
  }

  // Download ADBKeyboard.apk for Thai typing over ADB
  const apkPath = path.join(toolsDir, 'ADBKeyboard.apk');
  if (!fs.existsSync(apkPath) || fs.statSync(apkPath).size < 5000) {
    onProgress?.('กำลังดาวน์โหลด ADBKeyboard.apk สำหรับพิมพ์ภาษาไทยบนมือถือ...');
    try {
      await downloadFile(ADB_KEYBOARD_APK_URL, apkPath);
    } catch {
      // optional — continue if GitHub raw fails
    }
  }

  const status = await getPhoneToolsStatus(store);
  if (status.adbPath && !store.getState().settings.adbPath) {
    store.update((d) => {
      d.settings.adbPath = status.adbPath || '';
    });
  }

  return { ...status, tag };
}

export async function installAdbKeyboardOnDevice(
  store: StudioStore,
  serial: string,
): Promise<{ ok: boolean; message: string }> {
  const status = await getPhoneToolsStatus(store);
  if (!status.adbPath) {
    return { ok: false, message: 'ยังไม่ได้ติดตั้ง ADB — กด "ดาวน์โหลดชุดเชื่อมมือถือ" ด้านบนก่อน' };
  }
  let apkPath = status.adbKeyboardApkPath;
  if (!apkPath) {
    const dest = path.join(status.toolsDir, 'ADBKeyboard.apk');
    await downloadFile(ADB_KEYBOARD_APK_URL, dest);
    apkPath = dest;
  }
  try {
    await execFileAsync(status.adbPath, ['-s', serial, 'install', '-r', apkPath], {
      windowsHide: true,
      timeout: 45_000,
    });
    await execFileAsync(
      status.adbPath,
      ['-s', serial, 'shell', 'ime', 'enable', 'com.android.adbkeyboard/.AdbIME'],
      { windowsHide: true, timeout: 15_000 },
    ).catch(() => {});
    await execFileAsync(
      status.adbPath,
      ['-s', serial, 'shell', 'ime', 'set', 'com.android.adbkeyboard/.AdbIME'],
      { windowsHide: true, timeout: 15_000 },
    ).catch(() => {});
    return {
      ok: true,
      message: `ติดตั้งและเปิดใช้งาน ADBKeyboard บนมือถือ ${serial} เรียบร้อย (พร้อมพิมพ์ไทยอัตโนมัติ)!`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function launchScrcpyMirror(
  store: StudioStore,
  serial: string,
): Promise<{ ok: boolean; message: string }> {
  const status = await getPhoneToolsStatus(store);
  if (!status.scrcpyPath || !fs.existsSync(status.scrcpyPath)) {
    return {
      ok: false,
      message: 'ยังไม่ได้ติดตั้ง scrcpy — กด "ดาวน์โหลดชุดเชื่อมมือถือ (ADB + scrcpy)" ก่อนครับ',
    };
  }
  try {
    const child = spawn(
      status.scrcpyPath,
      ['-s', serial, '--window-title', `SellClip Phone Mirror (${serial})`, '--max-size', '960'],
      {
        cwd: path.dirname(status.scrcpyPath),
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      },
    );
    child.unref();
    return { ok: true, message: `เปิดหน้าจอมือถือสด (scrcpy) สำหรับ ${serial} แล้ว!` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}
