import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { PlatformId } from '@shared/types';
import type { StudioStore } from './store';
import { inspectSystemTools } from './media';

const execFileAsync = promisify(execFile);

export const PLATFORM_LOGIN_URLS: Record<PlatformId, { login: string; studio: string; showcase: string; label: string }> = {
  google_flow: {
    login: 'https://labs.google/fx/tools/flow',
    studio: 'https://labs.google/fx/tools/flow',
    showcase: 'https://labs.google/fx/tools/flow',
    label: 'Google Flow (Veo)',
  },
  meta_ai: {
    login: 'https://www.meta.ai/',
    studio: 'https://www.meta.ai/',
    showcase: 'https://www.meta.ai/',
    label: 'Meta AI Studio',
  },
  tiktok: {
    login: 'https://www.tiktok.com/login',
    studio: 'https://www.tiktok.com/tiktokstudio/upload',
    showcase: 'https://affiliate.tiktok.com/product/manage',
    label: 'TikTok Showcase / Studio',
  },
  facebook: {
    login: 'https://www.facebook.com/login',
    studio: 'https://business.facebook.com/latest/reels_composer',
    showcase: 'https://business.facebook.com/commerce',
    label: 'Facebook Reels / Commerce',
  },
  shopee: {
    login: 'https://affiliate.shopee.co.th/',
    studio: 'https://affiliate.shopee.co.th/',
    showcase: 'https://affiliate.shopee.co.th/offer/product_offer',
    label: 'Shopee Affiliate TH',
  },
  lazada: {
    login: 'https://adsense.lazada.co.th/',
    studio: 'https://adsense.lazada.co.th/',
    showcase: 'https://adsense.lazada.co.th/index.htm#/product-offer',
    label: 'Lazada Affiliate TH',
  },
};

export interface AdbDevice {
  serial: string;
  state: string;
  model: string;
}

export async function listAdbDevices(store: StudioStore): Promise<{
  available: boolean;
  devices: AdbDevice[];
  message: string;
}> {
  const tools = await inspectSystemTools(store);
  if (!tools.adbPath) {
    return {
      available: false,
      devices: [],
      message: 'ADB not found on PATH. Install Android Platform Tools or set ADB path in Settings.',
    };
  }
  try {
    const { stdout } = await execFileAsync(tools.adbPath, ['devices', '-l'], { windowsHide: true });
    const lines = stdout.split(/\r?\n/).slice(1);
    const devices: AdbDevice[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(/\s+/);
      if (parts.length < 2) continue;
      const modelMatch = trimmed.match(/model:([^\s]+)/);
      devices.push({
        serial: parts[0],
        state: parts[1],
        model: modelMatch ? modelMatch[1].replace(/_/g, ' ') : parts[0],
      });
    }
    return {
      available: true,
      devices,
      message: devices.length ? `Found ${devices.length} Android device(s)` : 'No Android devices connected via USB.',
    };
  } catch (err) {
    return {
      available: false,
      devices: [],
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface SessionLauncher {
  openAccountWindow: (accountId: string, platform: PlatformId, mode: 'login' | 'studio' | 'showcase') => Promise<{ opened: boolean; url: string }>;
  clearAccountSession: (accountId: string) => Promise<{ cleared: boolean }>;
  pullShowcaseFromSession: (accountId: string, platform: PlatformId) => Promise<{
    opened: boolean;
    url: string;
    items: Array<{
      externalProductId: string;
      name: string;
      price: number;
      commissionRate: number;
      affiliateUrl: string;
      image: string;
    }>;
  }>;
}

/**
 * Dynamically uses Electron BrowserWindow & isolated session partition `persist:acct-<id>`
 * when running inside Electron, and gracefully falls back in standalone web preview mode.
 */
export function createElectronSessionLauncher(): SessionLauncher {
  const openWindows = new Map<string, unknown>();

  return {
    async openAccountWindow(accountId: string, platform: PlatformId, mode: 'login' | 'studio' | 'showcase') {
      const target = PLATFORM_LOGIN_URLS[platform];
      const url = mode === 'showcase' ? target.showcase : mode === 'studio' ? target.studio : target.login;

      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electron = require('electron') as typeof import('electron');
        const key = `${accountId}:${mode}`;
        const existing = openWindows.get(key) as import('electron').BrowserWindow | undefined;
        if (existing && !existing.isDestroyed()) {
          existing.focus();
          await existing.loadURL(url);
          return { opened: true, url };
        }

        const partition = `persist:sellclip-acct-${accountId}`;
        const win = new electron.BrowserWindow({
          width: 1180,
          height: 820,
          title: `SellClip Session — ${target.label}`,
          autoHideMenuBar: true,
          webPreferences: {
            partition,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            backgroundThrottling: false,
          },
        });
        openWindows.set(key, win);
        win.on('closed', () => openWindows.delete(key));
        await win.loadURL(url);
        return { opened: true, url };
      } catch {
        return { opened: false, url };
      }
    },

    async pullShowcaseFromSession(accountId: string, platform: PlatformId) {
      const target = PLATFORM_LOGIN_URLS[platform];
      const url = target.showcase;
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electron = require('electron') as typeof import('electron');
        const partition = `persist:sellclip-acct-${accountId}`;
        const win = new electron.BrowserWindow({
          width: 1220,
          height: 840,
          title: `SellClip Pull Catalog — ${target.label}`,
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
        // Allow SPA content to hydrate before passive DOM extraction
        await new Promise((r) => setTimeout(r, 3200));
        const extracted = (await win.webContents.executeJavaScript(`(() => {
          const cards = Array.from(document.querySelectorAll('a[href], [class*="product"], [class*="card"], [class*="item"], tr'));
          const seen = new Set();
          const out = [];
          for (const el of cards) {
            const img = el.querySelector('img')?.src || '';
            const text = (el.innerText || '').trim();
            if (!img || text.length < 8 || text.length > 500) continue;
            const href = el.href || el.querySelector('a[href]')?.href || location.href;
            const lines = text.split('\\n').map(s => s.trim()).filter(Boolean);
            const name = lines.find(l => l.length > 8 && !/^฿|^THB|^\\d+%/.test(l)) || lines[0];
            if (!name || seen.has(name)) continue;
            seen.add(name);
            const priceMatch = text.match(/(?:฿|THB)\\s*([\\d,]+(?:\\.\\d+)?)/i);
            const comMatch = text.match(/(\\d+(?:\\.\\d+)?)\\s*%/);
            const idMatch = href.match(/(\\d{8,19})/);
            out.push({
              externalProductId: idMatch ? idMatch[1] : String(Date.now()).slice(-10),
              name: name.slice(0, 120),
              price: priceMatch ? Number(priceMatch[1].replace(/,/g, '')) : 0,
              commissionRate: comMatch ? Number(comMatch[1]) : 8,
              affiliateUrl: href,
              image: img.startsWith('http') ? img : ''
            });
            if (out.length >= 30) break;
          }
          return out;
        })()`, true)) as Array<{
          externalProductId: string;
          name: string;
          price: number;
          commissionRate: number;
          affiliateUrl: string;
          image: string;
        }>;
        return { opened: true, url, items: Array.isArray(extracted) ? extracted : [] };
      } catch {
        return { opened: false, url, items: [] };
      }
    },

    async clearAccountSession(accountId: string) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electron = require('electron') as typeof import('electron');
        const sess = electron.session.fromPartition(`persist:sellclip-acct-${accountId}`);
        await sess.clearStorageData();
        await sess.clearCache();
        return { cleared: true };
      } catch {
        return { cleared: false };
      }
    },
  };
}
