/** Збирає .vercel/output (Build Output API v3): статичний клієнт і одна функція для /ws та /api. */
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const out = '.vercel/output', fn = `${out}/functions/game.func`;
await rm(out, { recursive: true, force: true });
await mkdir(fn, { recursive: true });
await cp('dist/client', `${out}/static`, { recursive: true });
await build({
  entryPoints: ['server/vercel.ts'], outfile: `${fn}/index.mjs`, bundle: true, platform: 'node', format: 'esm', target: 'node22', loader: { '.crt': 'text' },
  external: ['pg-native', 'bufferutil', 'utf-8-validate'], banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
});
const json = (p: string, v: unknown) => writeFile(p, JSON.stringify(v, null, 2));
await json(`${fn}/package.json`, { type: 'module' });
await json(`${fn}/.vc-config.json`, { runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, supportsResponseStreaming: true, maxDuration: 300, regions: ['fra1'] });
await json(`${out}/config.json`, {
  version: 3,
  // Щоденне прибирання на випадок, якщо сайт ніхто не відкриває; під час відвідувань сервер прибирає сам.
  crons: [{ path: '/api/cleanup', schedule: '17 2 * * *' }],
  routes: [
    { src: '/ws/?', dest: '/game' }, { src: '/api/.*', dest: '/game' },
    { src: '/(.*)', headers: { 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' }, continue: true },
    { src: '/bundle/.*', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '/(models|audio|icons|textures|board|cards)/.*', headers: { 'cache-control': 'public, max-age=86400' }, continue: true },
    { handle: 'filesystem' },
    { src: '/[^.]*', dest: '/index.html' },
  ],
});
