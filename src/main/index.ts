import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { StudioStore } from './store';
import { createElectronSessionLauncher } from './sessions';
import { StudioRpcRouter } from './rpc-router';
import type { StudioEvent } from '@shared/types';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'sellclip-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let router: StudioRpcRouter | null = null;

function broadcast(event: StudioEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('sellclip-event', event);
  }
}

async function createMainWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1420,
    height: 900,
    minWidth: 1080,
    minHeight: 700,
    title: 'SellClip Studio — AI Affiliate Video Studio',
    backgroundColor: '#f8fafc',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  const devUrl = process.env.SELLCLIP_DEV_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    const htmlPath = path.join(__dirname, '../renderer/index.html');
    await mainWindow.loadFile(htmlPath);
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(async () => {
  const store = new StudioStore();
  const sessions = createElectronSessionLauncher({
    store,
    focusMainWindow: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    },
  });

  // Secure media protocol constrained to files inside the user's SellClip data directory
  protocol.handle('sellclip-media', (request) => {
    try {
      const u = new URL(request.url);
      // URL.searchParams.get() already percent-decodes once — never double-decode!
      const rawPath = u.searchParams.get('path') || '';
      if (!rawPath) return new Response('Media not found', { status: 404 });
      const resolved = path.resolve(rawPath);
      const allowedRoot = path.resolve(store.dataDir);
      const isWin = process.platform === 'win32';
      const rel = path.relative(
        isWin ? allowedRoot.toLowerCase() : allowedRoot,
        isWin ? resolved.toLowerCase() : resolved,
      );
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(resolved)) {
        return new Response('Media not found', { status: 404 });
      }
      return net.fetch(pathToFileURL(resolved).toString());
    } catch {
      return new Response('Media not found', { status: 404 });
    }
  });

  router = new StudioRpcRouter(store, sessions, {
    emitEvent: broadcast,
    async pickFiles(kind, multiple) {
      if (!mainWindow) return [];
      const filters =
        kind === 'images'
          ? [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
          : kind === 'videos'
            ? [{ name: 'Videos', extensions: ['mp4', 'mov', 'webm', 'mkv'] }]
            : [{ name: 'SellClip Backup', extensions: ['json'] }];
      const res = await dialog.showOpenDialog(mainWindow, {
        properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
        filters,
      });
      return res.canceled ? [] : res.filePaths;
    },
    async saveBackupFile(content) {
      if (!mainWindow) return null;
      const res = await dialog.showSaveDialog(mainWindow, {
        defaultPath: `sellclip-backup-${new Date().toISOString().slice(0, 10)}.json`,
        filters: [{ name: 'JSON Backup', extensions: ['json'] }],
      });
      if (res.canceled || !res.filePath) return null;
      fs.writeFileSync(res.filePath, content, 'utf-8');
      return res.filePath;
    },
    async revealPath(targetPath) {
      if (!fs.existsSync(targetPath)) return false;
      const stat = fs.statSync(targetPath);
      if (stat.isDirectory()) {
        await shell.openPath(targetPath);
      } else {
        shell.showItemInFolder(targetPath);
      }
      return true;
    },
  });

  await router.init();

  ipcMain.handle('sellclip:rpc', async (_event, method: string, params: unknown) => {
    if (!router) throw new Error('Router not ready');
    return router.dispatch(method, params);
  });

  await createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow();
    }
  });
});

app.on('window-all-closed', async () => {
  if (router) {
    await router.shutdown();
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
