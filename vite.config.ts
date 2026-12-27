import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
const dir = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: dir('./client'),
  base: './',
  publicDir: dir('./assets'),
  plugins: [react()],
  resolve: { alias: { '@shared': dir('./shared'), '@server': dir('./server'), '@client': dir('./client') } },
  build: { assetsDir: 'bundle', outDir: dir('./dist/client'), emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 1500 },
  server: { port: 5173, host: true, proxy: { '/ws': { target: 'ws://localhost:8080', ws: true }, '/api': 'http://localhost:8080' } },
  test: { root: dir('.'), include: ['tests/{unit,integration}/**/*.test.ts'], testTimeout: 30000 },
});
