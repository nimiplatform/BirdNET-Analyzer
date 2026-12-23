import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareElectronIcons } from './app-icons.mjs';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distElectronDir = path.join(appRoot, 'dist-electron');
mkdirSync(distElectronDir, { recursive: true });
prepareElectronIcons(appRoot);

const result = await build({
  entryPoints: [path.join(appRoot, 'src-electron/preload.cts')],
  outfile: path.join(distElectronDir, 'preload.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
  metafile: true,
  logLevel: 'silent',
});
for (const output of Object.values(result.metafile?.outputs || {})) {
  for (const imp of output.imports || []) {
    if (imp.external && imp.path.startsWith('@nimiplatform/')) {
      throw new Error(`Electron preload bundle must not retain external Nimi import: ${imp.path}`);
    }
  }
}
