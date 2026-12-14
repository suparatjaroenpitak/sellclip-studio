import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 1. Build Electron main & preload bundles
await import('./build-electron.mjs');

// 2. Start Vite dev server
const vite = await createServer({ root, configFile: path.join(root, 'vite.config.ts') });
await vite.listen();
const devUrl = `http://127.0.0.1:${vite.config.server.port || 5178}`;
console.log(`[SellClip] Renderer dev server ready at ${devUrl}`);

// 3. Launch Electron pointing to Vite dev server
const electronBin = process.platform === 'win32'
  ? path.join(root, 'node_modules/.bin/electron.cmd')
  : path.join(root, 'node_modules/.bin/electron');

const child = spawn(electronBin, ['.'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    SELLCLIP_DEV_URL: devUrl,
  },
});

child.on('exit', async (code) => {
  await vite.close();
  process.exit(code ?? 0);
});
