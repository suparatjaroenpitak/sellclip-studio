import { contextBridge, ipcRenderer } from 'electron';
import type { StudioEvent } from '@shared/types';

const api = {
  platform: process.platform,
  isElectron: true,
  rpc: <T = unknown>(method: string, params?: unknown): Promise<T> =>
    ipcRenderer.invoke('sellclip:rpc', method, params) as Promise<T>,
  mediaUrl: (filePath: string): string =>
    `sellclip-media://local?path=${encodeURIComponent(filePath)}`,
  onEvent: (listener: (event: StudioEvent) => void): (() => void) => {
    const handler = (_evt: Electron.IpcRendererEvent, payload: StudioEvent) => listener(payload);
    ipcRenderer.on('sellclip-event', handler);
    return () => ipcRenderer.removeListener('sellclip-event', handler);
  },
};

contextBridge.exposeInMainWorld('sellclip', api);
