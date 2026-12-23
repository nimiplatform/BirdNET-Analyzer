import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nimiAppVitePlugin } from '@nimiplatform/app-tools/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const repoRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: repoRoot,
  base: './',
  plugins: [
    nimiAppVitePlugin({ root: repoRoot }),
    tailwindcss(),
    react(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(repoRoot, 'src'),
    },
  },
  build: {
    outDir: path.resolve(repoRoot, 'dist/renderer'),
    emptyOutDir: true,
    sourcemap: false,
    minify: true,
  },
  server: {
    host: '127.0.0.1',
    port: 4525,
    strictPort: true,
  },
});
