import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const sharedOptions = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
  sourcemap: false,
  logLevel: 'info',
  alias: {
    '@shared': path.join(root, 'src/shared'),
  },
};

await Promise.all([
  build({
    ...sharedOptions,
    entryPoints: [path.join(root, 'src/main/index.ts')],
    outfile: path.join(root, 'dist/main/index.cjs'),
  }),
  build({
    ...sharedOptions,
    entryPoints: [path.join(root, 'src/preload/index.ts')],
    outfile: path.join(root, 'dist/preload/index.cjs'),
  }),
  build({
    ...sharedOptions,
    entryPoints: [path.join(root, 'src/main/dev-server.ts')],
    outfile: path.join(root, 'dist/main/dev-server.cjs'),
  }),
]);
