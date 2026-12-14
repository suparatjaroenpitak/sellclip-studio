import type { StudioEvent } from '@shared/types';
import { dispatchWebRpc } from './web-engine';
import { resolveIdbUrl } from './web-media-db';

interface SellClipBridge {
  platform: string;
  isElectron: boolean;
  rpc: <T = unknown>(method: string, params?: unknown) => Promise<T>;
  mediaUrl: (filePath: string) => string;
  onEvent: (listener: (event: StudioEvent) => void) => () => void;
}

declare global {
  interface Window {
    sellclip?: SellClipBridge;
  }
}

const HTTP_BRIDGE = 'http://127.0.0.1:47820';

let localBridgeChecked = false;
let localBridgeAlive = false;

function isLocalhostHost(): boolean {
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

export function isElectronEnv(): boolean {
  return Boolean(window.sellclip?.isElectron);
}

export async function rpc<T = unknown>(method: string, params?: unknown): Promise<T> {
  if (window.sellclip) {
    return window.sellclip.rpc<T>(method, params);
  }

  // Only probe the local Node bridge when developing on localhost;
  // on Vercel / HTTPS deployments use the built-in browser Studio Engine directly.
  if (isLocalhostHost() && (!localBridgeChecked || localBridgeAlive)) {
    try {
      const res = await fetch(`${HTTP_BRIDGE}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, params }),
        signal: AbortSignal.timeout(1500),
      });
      const data = (await res.json()) as { ok: boolean; result?: T; error?: string };
      localBridgeChecked = true;
      localBridgeAlive = true;
      if (!data.ok) {
        throw new Error(data.error || `RPC failed: ${method}`);
      }
      return data.result as T;
    } catch {
      localBridgeChecked = true;
      localBridgeAlive = false;
    }
  }

  return (await dispatchWebRpc(method, params)) as T;
}

export function resolveMediaUrl(filePath: string | null | undefined): string {
  if (!filePath) return '';
  if (filePath.startsWith('idb://')) {
    return resolveIdbUrl(filePath);
  }
  if (
    filePath.startsWith('data:') ||
    filePath.startsWith('blob:') ||
    filePath.startsWith('http://') ||
    filePath.startsWith('https://')
  ) {
    return filePath;
  }
  if (window.sellclip) {
    return window.sellclip.mediaUrl(filePath);
  }
  return `${HTTP_BRIDGE}/media?path=${encodeURIComponent(filePath)}`;
}

export function subscribeEvents(listener: (event: StudioEvent) => void): () => void {
  if (window.sellclip) {
    return window.sellclip.onEvent(listener);
  }
  return () => {};
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
