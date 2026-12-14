import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

await import('./build-electron.mjs');

const backend = spawn(process.execPath, [path.join(root, 'dist/main/dev-server.cjs')], {
  cwd: root,
  stdio: 'inherit',
});

const vite = await createServer({ root, configFile: path.join(root, 'vite.config.ts') });
await vite.listen();
console.log(`[SellClip Web Preview] UI: http://127.0.0.1:${vite.config.server.port || 5178}`);

process.on('SIGINT', async () => {
  backend.kill();
  await vite.close();
  process.exit(0);
});
