/** Рендерить мініатюри фішок із GLB у прозорі PNG (потрібен Chromium через Playwright). */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const names = ['tryzub', 'kalyna', 'pysanka', 'kozak', 'litak', 'kavun', 'lihtar', 'glechyk', 'house', 'hotel', 'dice-ivory', 'dice-azure'];
const js = await build({
  bundle: true, write: false, format: 'esm', stdin: { resolveDir: process.cwd(), contents: `
import * as T from 'three'; import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'; import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
const r = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); r.setSize(384, 384); r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = 1.15;
const env = new T.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
window.shot = async (n, tint) => { const s = new T.Scene(); s.environment = env; s.environmentIntensity = 0.75; const k = new T.DirectionalLight('#fff3dd', 2.2); k.position.set(2, 4, 3); s.add(k);
  const g = (await new GLTFLoader().loadAsync('/' + n + '.glb')).scene; g.traverse(o => { if (o.isMesh && o.material.name === 'base') o.material.color.set(tint); }); s.add(g);
  const b = new T.Box3().setFromObject(g), c = b.getCenter(new T.Vector3()), q = b.getSize(new T.Vector3()).length() / 2; const cam = new T.PerspectiveCamera(28, 1, 0.1, 50); const d = q / Math.sin(14 * Math.PI / 180) * 0.92;
  cam.position.set(c.x + d * 0.42, c.y + d * 0.34, c.z + d * 0.84); cam.lookAt(c); r.render(s, cam); return r.domElement.toDataURL('image/png'); };
window.ready = true;` },
});
const srv = createServer((q, r) => {
  if (q.url === '/') { r.setHeader('content-type', 'text/html'); return r.end('<script type=module src=/x.js></script>'); }
  if (q.url === '/x.js') { r.setHeader('content-type', 'text/javascript'); return r.end(js.outputFiles[0].text); }
  try { r.end(readFileSync(`assets/models${q.url}`)); } catch { r.statusCode = 404; r.end(); }
}).listen(0);
// Playwright встановлено глобально, тож типів у проєкті немає.
const { chromium } = createRequire(import.meta.url)('playwright');
const b = await chromium.launch(), p = await b.newPage();
p.on('pageerror', (e: Error) => console.error(e));
await p.goto(`http://localhost:${(srv.address() as { port: number }).port}/`);
await p.waitForFunction('window.ready');
mkdirSync('assets/icons/tokens', { recursive: true });
for (const n of names) writeFileSync(`assets/icons/tokens/${n}.png`, Buffer.from((await p.evaluate(`shot(${JSON.stringify(n)}, '#c98a3c')`) as string).split(',')[1], 'base64'));
await b.close();
srv.close();
