/**
 * Процедурні 3D-моделі → GLB. Для кожної: повна версія та полегшена (*.mobile.glb).
 * Система координат: Y угору, основа на y = 0, фішки вписані в однаковий габарит.
 */
import { mkdirSync, statSync } from 'node:fs';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Document, Logger, NodeIO, type Material } from '@gltf-transform/core';
import { KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, prune, quantize, weld } from '@gltf-transform/functions';
import sharp from 'sharp';

type Mat = { color: string; metal?: number; rough?: number; glow?: string; tex?: string; twoSided?: boolean };
interface Part { g: THREE.BufferGeometry; m: string }
interface Model { parts: Part[]; mats: Record<string, Mat>; fit?: boolean }
const quiet = new Logger(Logger.Verbosity.ERROR);
let Q = 1; // множник деталізації
const seg = (n: number, min = 6) => Math.max(min, Math.round(n * Q));
const V = (x: number, y: number) => new THREE.Vector2(x, y);
const at = (g: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s: number | [number, number, number] = 1) => {
  const k = typeof s === 'number' ? [s, s, s] : s;
  return g.clone().applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(k[0], k[1], k[2])));
};
const lathe = (pts: [number, number][], n = 40) => {
  const curve = new THREE.SplineCurve(pts.map(p => V(...p)));
  return new THREE.LatheGeometry(curve.getPoints(seg(pts.length * 5, pts.length * 2)).map(p => V(Math.max(0, p.x), p.y)), seg(n, 12));
};
const turned = (pts: [number, number][], n = 40) => new THREE.LatheGeometry(pts.map(p => V(...p)), seg(n, 12));
const ball = (r: number, n = 24) => new THREE.SphereGeometry(r, seg(n, 8), seg(n * 0.7, 6));
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const tube = (pts: [number, number, number][], r: number, n = 20) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), seg(n, 5), r, seg(10, 5));
const extrude = (s: THREE.Shape, depth: number, bevel: number) => { const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: seg(3, 1), curveSegments: seg(14, 5) }); g.translate(0, 0, -depth / 2); return g; };

/* ---------- Текстури ---------- */
const svg = (w: number, h: number, b: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${b}</svg>`;
const rep = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join('');
const petal = (x: number, y: number, r: number, w: number, a: number, c: string, from = 0.1) => `<path d="M${x} ${y - r * from} C${x - w} ${y - r * 0.45} ${x - w * 0.9} ${y - r * 0.9} ${x} ${y - r} C${x + w * 0.9} ${y - r * 0.9} ${x + w} ${y - r * 0.45} ${x} ${y - r * from}Z" fill="${c}" transform="rotate(${a} ${x} ${y})"/>`;
/** Петриківська квітка з двотоновими пелюстками. */
const bloom = (x: number, y: number, r: number, n = 8) => rep(n, i => petal(x, y, r, r * 0.3, (i * 360) / n, '#c92f17') + petal(x, y, r * 0.9, r * 0.17, (i * 360) / n, '#ee5a34')) + `<circle cx="${x}" cy="${y}" r="${r * 0.23}" fill="#e79a12"/><circle cx="${x}" cy="${y}" r="${r * 0.15}" fill="#ffd34a"/>`;
const sprig = (x: number, y: number, r: number, angles: number[], c = '#3f7d2c') => angles.map(a => petal(x, y, r * (1 - Math.abs(a) / 260), r * 0.17, a, c) + petal(x, y, r * 0.8 * (1 - Math.abs(a) / 260), r * 0.06, a, '#74a843')).join('');
const speck = (w: number, h: number, n: number, a: string, b: string, o = 0.35) => rep(n, i => `<ellipse cx="${(i * 97.3) % w}" cy="${(i * 53.9) % h}" rx="${6 + (i % 5) * 4}" ry="${5 + (i % 4) * 3}" fill="${i % 2 ? a : b}" opacity="${o}"/>`);
/** Вікно хати й готелю. */
const pane = (x: number, y: number, w: number, h: number, frame: string, glass: string, hi: string) => `<rect x="${x - 6}" y="${y - 6}" width="${w + 12}" height="${h + 12}" rx="4" fill="${frame}"/><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${glass}"/><path d="M${x} ${y + h * 0.55} L${x + w * 0.6} ${y} H${x} Z" fill="${hi}" opacity=".75"/><path d="M${x + w / 2} ${y} v${h} M${x} ${y + h / 2} h${w}" stroke="${frame}" stroke-width="6"/>`;
const flowerBox = (x: number, y: number, w: number) => `<rect x="${x}" y="${y}" width="${w}" height="13" rx="4" fill="#5d4a2c"/>${rep(9, i => `<circle cx="${x + (w / 8) * i}" cy="${y - 2 - (i % 2) * 5}" r="7" fill="#4b7a2c"/>`)}${rep(7, i => `<circle cx="${x + 5 + ((w - 10) / 6) * i}" cy="${y - 6 - (i % 2) * 4}" r="4.6" fill="${i % 3 ? '#e2412a' : '#ff8a3a'}"/>`)}`;
const hotelWin = (x: number, y: number) => pane(x, y, 38, 42, '#9a5b26', '#ffc62e', '#fff0a0');
const eggPanel = (x: number, i: number) => {
  const c = '#f3dcae', r = '#cf2a1b';
  return `<path d="M${x + 85.33} 118 V394" stroke="${c}" stroke-width="6"/>` + (i % 2
    ? `<path d="M${x - 68} 150 L${x - 40} 172 L${x} 128 L${x + 40} 172 L${x + 68} 150 L${x + 58} 205 L${x + 78} 256 L${x + 58} 307 L${x + 68} 362 L${x + 40} 340 L${x} 384 L${x - 40} 340 L${x - 68} 362 L${x - 58} 307 L${x - 78} 256 L${x - 58} 205Z" fill="${c}"/><path d="M${x} 150 L${x + 58} 256 L${x} 362 L${x - 58} 256Z" fill="${r}"/>${rep(4, k => petal(x, 256, k % 2 ? 46 : 60, 15, k * 90, c, 0))}<circle cx="${x}" cy="256" r="9" fill="#efa41c"/>`
    : `${rep(16, k => petal(x, 256, k % 2 ? 78 : 104, 21, k * 22.5, c, 0))}<circle cx="${x}" cy="256" r="62" fill="${c}"/>${rep(8, k => petal(x, 256, 78, 23, k * 45, r))}${rep(8, k => `<path d="M${x} 256 V186" stroke="${c}" stroke-width="3.500" transform="rotate(${k * 45 + 22.5} ${x} 256)"/>`)}<circle cx="${x}" cy="256" r="13" fill="#efa41c"/>`);
};
const TEX: Record<string, string> = {
  wood: svg(256, 256, `<rect width="256" height="256" fill="#a87444"/>${rep(26, i => `<path d="M0 ${i * 10} C60 ${i * 10 + 6} 120 ${i * 10 - 7} 256 ${i * 10 + 3}" stroke="${i % 3 ? '#8f5f34' : '#bb8752'}" stroke-width="${1.5 + (i % 4)}" fill="none"/>`)}`),
  gold: svg(128, 128, `<rect width="128" height="128" fill="#eeb024"/>${speck(128, 128, 40, '#f9c948', '#d99a15')}`),
  leaf: svg(256, 256, `<rect width="256" height="256" fill="#4f9a2a"/>${speck(256, 256, 40, '#63ad35', '#3f8422')}<path d="M128 0 V256" stroke="#2f6d1b" stroke-width="7"/>${rep(5, i => `<path d="M128 ${70 + i * 44} L${20} ${18 + i * 44} M128 ${70 + i * 44} L236 ${18 + i * 44}" stroke="#2f6d1b" stroke-width="4"/><path d="M128 ${76 + i * 44} L20 ${24 + i * 44} M128 ${76 + i * 44} L236 ${24 + i * 44}" stroke="#86c653" stroke-width="3"/>`)}`),
  egg: svg(1024, 512, `<rect width="1024" height="512" fill="#231815"/>${rep(7, i => eggPanel(i * 170.667, i))}
    ${[[92, 1], [420, -1]].map(([y, d]) => `<rect y="${d > 0 ? y - 34 : y}" width="1024" height="34" fill="#ee9d1e"/><rect y="${y - (d > 0 ? 0 : 14)}" width="1024" height="14" fill="#cf2a1b"/><rect y="${y + (d > 0 ? 14 : -20)}" width="1024" height="6" fill="#f3dcae"/>${rep(24, i => `<path d="M${i * 42.67} ${y - d * 34} l21.3 ${d * 20} 21.4 ${-d * 20} v${-d * 6} h-42.7Z" fill="#231815"/><path d="M${i * 42.67} ${y - d * 34} l21.3 ${d * 20} 21.4 ${-d * 20}" stroke="#f3dcae" stroke-width="4" fill="none"/>`)}`).join('')}
    ${rep(12, i => `<path d="M${i * 85.33} 40 V0 M${i * 85.33} 472 V512" stroke="#f3dcae" stroke-width="6"/>${i % 2 ? `<path d="M${i * 85.33 + 30} 44 L${i * 85.33 + 42} 4 L${i * 85.33 + 55} 44Z M${i * 85.33 + 30} 468 L${i * 85.33 + 42} 508 L${i * 85.33 + 55} 468Z" fill="#cf2a1b"/>` : ''}`)}`),
  shirt: svg(512, 256, `<rect width="512" height="256" fill="#fbf3e2"/>${speck(512, 256, 24, '#ffffff', '#f1e4cb', 0.4)}<path d="M246 256 L256 150 L266 256Z" fill="#c92f17"/>${rep(6, j => [-1, 1].map(k => `<path d="M${256 + k * 27} ${20 + j * 38} l13 17 -13 17 -13 -17Z" fill="#d23420"/><circle cx="${256 + k * 27}" cy="${37 + j * 38}" r="4" fill="#fbf3e2"/><circle cx="${256 + k * 47}" cy="${20 + j * 38}" r="4.500" fill="#d23420"/><circle cx="${256 + k * 8}" cy="${22 + j * 38}" r="5" fill="#d23420"/>`).join(''))}`),
  pants: svg(256, 64, `<rect width="256" height="64" fill="#cf2a1d"/>${rep(16, i => `<rect x="${i * 16}" width="5" height="64" fill="#ad1c14"/><rect x="${i * 16 + 7}" width="4" height="64" fill="#e2483a"/>`)}`),
  wing: svg(128, 256, `<rect width="128" height="256" fill="#1f62c4"/><rect y="96" width="128" height="52" fill="#ffd21f"/>`),
  melon: svg(1024, 256, `<rect width="1024" height="256" fill="#86b832"/>${rep(11, i => { const x = i * 102.4, w = (j: number) => 23 + 7 * Math.sin(j * 1.9 + i * 1.3), e = (j: number) => 4 * Math.sin(j * 2.7 + i); return `<path d="M${x - w(0)} 0 ${rep(17, j => `L${x - w(j) + e(j)} ${j * 16}`)} ${rep(17, j => `L${x + w(16 - j + 0.7) + e(16 - j)} ${(16 - j) * 16}`)}Z" fill="#2c6b1c" stroke="#1f5414" stroke-width="3" stroke-linejoin="round"/>`; })}`),
  flesh: svg(512, 512, `<rect width="512" height="512" fill="#3c7d22"/><circle cx="256" cy="256" r="243" fill="#f6ecb4"/><circle cx="256" cy="256" r="218" fill="#f2674c"/><circle cx="256" cy="256" r="208" fill="#ea3d2c"/>${[[92, 4], [160, 6]].map(([r, n]) => rep(n + 1, i => { const a = Math.PI * (0.1 + (0.8 * i) / n), x = 256 + r * Math.cos(a), y = 256 + r * Math.sin(a); return `<g transform="rotate(${(a * 180) / Math.PI - 90} ${x} ${y})"><path d="M${x} ${y - 25} C${x - 20} ${y + 2} ${x - 12} ${y + 21} ${x} ${y + 21} C${x + 12} ${y + 21} ${x + 20} ${y + 2} ${x} ${y - 25}Z" fill="#2b140c"/></g>`; })).join('')}`),
  iron: svg(128, 128, `<rect width="128" height="128" fill="#4a3f39"/>${speck(128, 128, 40, '#5c5049', '#3a312c')}`),
  glass: svg(256, 128, `<rect width="256" height="128" fill="#ffc21c"/>${rep(6, i => `<ellipse cx="${21.3 + i * 42.67}" cy="66" rx="14" ry="42" fill="#fff3a6"/><ellipse cx="${21.3 + i * 42.67}" cy="66" rx="18" ry="54" fill="#ffe25e" opacity=".55"/>`)}`),
  jug: svg(1024, 384, `<rect width="1024" height="384" fill="#f2dfb8"/>${speck(1024, 384, 60, '#f8eacb', '#e8d0a2')}
    ${[512, 230].map((x, k) => { const r = k ? 74 : 92; return `${sprig(x, 178 - r * 0.8, 62, [-58, -30, 0, 30, 58])}${sprig(x, 356, 108, [-82, -58, 82, 58])}${sprig(x, 356, 70, [-30, 30])}${bloom(x, 178, r)}${[-1, 1].map(d => rep(4, i => petal(x + d * (r + 18 + (i % 2) * 14), 120 + i * 34, 25, 9, d * (50 + i * 22), i % 2 ? '#dd6a28' : '#4d8a34'))).join('')}`; }).join('')}
    ${[0, 1024].map(x => `${sprig(x, 336, 150, [-78, -56, -34, 34, 56, 78])}<path d="M${x} 336 V200" stroke="#3f7d2c" stroke-width="8"/>${[-32, 32, 0].map(a => petal(x, 224, 128, 26, a, a ? '#c92f17' : '#d9401f') + petal(x, 224, 112, 13, a, '#f0683f')).join('')}<circle cx="${x}" cy="222" r="11" fill="#ffd34a"/>`).join('')}${sprig(768, 330, 90, [-60, -30, 0, 30, 60])}`),
  thatch: svg(512, 256, `<rect width="512" height="256" fill="#dba32a"/>${rep(3, k => rep(64, i => { const x = i * 8 + (k % 2) * 4, y = k * 86; return `<path d="M${x} ${y} q${(i % 5) - 2} 44 ${(i % 3) * 2 - 2} ${84 + (i % 4) * 4}" stroke="${['#b87c17', '#efbf49', '#c98f1f', '#f6cf63'][(i * 7 + k) % 4]}" stroke-width="4.500" fill="none"/>`; }) + `<path d="M0 ${k * 86 + 2} H512" stroke="#96620f" stroke-width="7" opacity=".55"/>`)}`),
  // Смуги: чоло 0–512, причілок 512–768, задня стіна 768–1280.
  wall: svg(1280, 256, `<rect width="1280" height="256" fill="#fbf1dc"/>${speck(1280, 256, 70, '#ffffff', '#efdfc0', 0.45)}
    ${[82, 372].map(x => pane(x, 58, 58, 62, '#a8621f', '#5b9cc4', '#bfe2f2') + rep(7, i => petal(x + 29, 178, 34, 9, i * 45 - 135, '#dd3a1f', 0.25)) + `<circle cx="${x + 29}" cy="178" r="5" fill="#f2a71c"/>`).join('')}
    <rect x="200" y="36" width="112" height="220" rx="6" fill="#7a3f12"/><rect x="211" y="48" width="90" height="208" fill="#b9691f"/><path d="M241 48 V256 M271 48 V256" stroke="#8f4c14" stroke-width="5"/><circle cx="288" cy="152" r="7" fill="#ffd34a"/>
    ${pane(608, 58, 64, 66, '#a8621f', '#5b9cc4', '#bfe2f2')}${[850, 1140].map(x => pane(x, 58, 58, 62, '#a8621f', '#5b9cc4', '#bfe2f2')).join('')}`),
  // Чоло 0–512, бік 512–768, тильний бік 768–1280.
  hotel: svg(1280, 420, `<rect width="1280" height="420" fill="#f0d8a4"/>${speck(1280, 420, 80, '#f8e6bd', '#e3c587')}${rep(2, j => `<rect y="${136 + j * 134}" width="1280" height="8" fill="#cfa765"/>`)}
    ${rep(3, j => rep(3, i => { const y = 40 + j * 134; return (i === 1 && j === 2 ? '' : hotelWin(74 + i * 163, y) + flowerBox(60 + i * 163, y + 56, 66)) + hotelWin(842 + i * 163, y) + flowerBox(828 + i * 163, y + 56, 66); }) + rep(2, i => hotelWin(560 + i * 122, 40 + j * 134)))}
    <rect x="186" y="286" width="140" height="134" rx="6" fill="#b98a45"/><rect x="202" y="304" width="108" height="116" fill="#ffc62e"/><rect x="216" y="314" width="80" height="106" fill="#ffe98a"/><path d="M202 304 H310 V420 M202 420 V304 M256 304 V420 M229 304 V420 M283 304 V420" stroke="#9a5b26" stroke-width="7" fill="none"/>`),
  tower: svg(512, 420, `<rect width="512" height="420" fill="#f3ddae"/>${speck(512, 420, 40, '#fbebc6', '#e6ca90')}${rep(4, i => rep(3, j => hotelWin(45 + i * 128, 40 + j * 134) + (j === 1 ? flowerBox(31 + i * 128, 230, 66) : '')))}`),
  tiles: svg(256, 128, `<rect width="256" height="128" fill="#c53f2b"/>${rep(4, j => rep(9, i => `<rect x="${i * 32 - (j % 2) * 16 + 1.5}" y="${j * 32}" width="29" height="29" rx="4" fill="${['#cd4a33', '#bd3825', '#d75a41'][(i * 5 + j) % 3]}"/>`) + `<rect y="${j * 32 + 29}" width="256" height="3.500" fill="#8a2215"/>`)}`),
  stone: svg(256, 64, `<rect width="256" height="64" fill="#9a8054"/>${rep(8, i => `<rect x="${i * 32 + 1}" y="2" width="30" height="60" rx="5" fill="${i % 2 ? '#a68c5f' : '#8f764c'}"/>`)}`),
  plinth: svg(256, 64, `<rect width="256" height="64" fill="#1f55ae"/>${rep(6, i => `<path d="M${i * 43 + 20} 0 l${(i % 3) * 5 - 5} 26 6 14 -4 24" stroke="#17458f" stroke-width="3" fill="none"/>`)}<rect width="256" height="9" fill="#3b74cf"/>`),
};

/* ---------- Моделі ---------- */
/** Точена основа; матеріал base гра фарбує в колір гравця. */
const base = (r = 0.36): Part[] => [{ g: turned([[0, 0], [r, 0], [r, 0.035], [r * 0.93, 0.07], [r * 0.8, 0.085], [0, 0.085]], 48), m: 'base' }, { g: at(new THREE.TorusGeometry(r * 0.86, 0.012, seg(8, 4), seg(48, 16)), 0, 0.083, 0, Math.PI / 2), m: 'trim' }];
const COMMON: Record<string, Mat> = { base: { color: '#ffffff', rough: 0.45, tex: 'wood' }, trim: { color: '#ffffff', metal: 0.85, rough: 0.3, tex: 'gold' } };

/** Контури SVG-шляху (M L H V A Z і відносні) точками; вісь Y перевернуто. */
function outline(d: string): THREE.Vector2[][] {
  const out: THREE.Vector2[][] = [], tok = d.match(/[a-zA-Z]|-?\d*\.?\d+/g)!;
  let i = 0, c = '', x = 0, y = 0, cur: THREE.Vector2[] = [];
  const num = () => Number(tok[i++]);
  while (i < tok.length) {
    if (/[a-zA-Z]/.test(tok[i])) c = tok[i++];
    const rel = c === c.toLowerCase(), ox = rel ? x : 0, oy = rel ? y : 0;
    switch (c.toUpperCase()) {
      case 'M': x = ox + num(); y = oy + num(); cur = [V(x, -y)]; out.push(cur); c = rel ? 'l' : 'L'; break;
      case 'L': x = ox + num(); y = oy + num(); cur.push(V(x, -y)); break;
      case 'H': x = ox + num(); cur.push(V(x, -y)); break;
      case 'V': y = oy + num(); cur.push(V(x, -y)); break;
      case 'Z': x = cur[0].x; y = -cur[0].y; break;
      case 'A': { // коло: rx = ry
        const r = num(); num(); num(); const large = num(), sweep = num(), ex = ox + num(), ey = oy + num(), dx = (ex - x) / 2, dy = (ey - y) / 2, h = Math.hypot(dx, dy), k = Math.sqrt(Math.max(0, r * r - h * h)) / h * (large === sweep ? -1 : 1);
        const cx = x + dx - dy * k, cy = y + dy + dx * k, a = Math.atan2(y - cy, x - cx); let t = Math.atan2(ey - cy, ex - cx) - a;
        if (sweep && t < 0) t += Math.PI * 2; if (!sweep && t > 0) t -= Math.PI * 2;
        const n = Math.max(3, Math.ceil(Math.abs(t) * Math.sqrt(r) * 1.1 * Q)); for (let j = 1; j <= n; j++) cur.push(V(cx + r * Math.cos(a + (t * j) / n), -(cy + r * Math.sin(a + (t * j) / n))));
        x = ex; y = ey; break;
      }
      default: throw new Error(c);
    }
  }
  return out.map(q => q.filter((v, j) => j === 0 || v.distanceTo(q[j - 1]) > 0.01)).map(q => (q[0].distanceTo(q[q.length - 1]) < 0.01 ? q.slice(0, -1) : q));
}
/** Малий герб України, суспільне надбання: commons.wikimedia.org/wiki/File:Lesser_Coat_of_Arms_of_Ukraine.svg */
const EMBLEM = ['M5.985561 78.82382a104.079383 104.079383 0 0 0 14.053598 56.017033 55 55 0 0 1-13.218774 70.637179A20 20 0 0 0 0 212.5a20 20 0 0 0-6.820384-7.021968 55 55 0 0 1-13.218774-70.637179A104.079383 104.079383 0 0 0-5.98556 78.82382l-1.599642-45.260519A30.103986 30.103986 0 0 1 0 12.5a30.103986 30.103986 0 0 1 7.585202 21.063301zM5 193.624749a45 45 0 0 0 6.395675-53.75496A114.079383 114.079383 0 0 1 0 112.734179a114.079383 114.079383 0 0 1-11.395675 27.13561A45 45 0 0 0-5 193.624749V162.5H5z', 'M27.779818 75.17546A62.64982 62.64982 0 0 1 60 27.5v145H0l-5-10a22.5 22.5 0 0 1 17.560976-21.95122l14.634147-3.292683a10 10 0 1 0-4.427443-19.503751zm5.998315 34.353887a20 20 0 0 1-4.387889 37.482848l-14.634146 3.292683A12.5 12.5 0 0 0 5 162.5h45V48.265462a52.64982 52.64982 0 0 0-12.283879 28.037802z', 'M42 122.5h10v10H42z'];

/** Трубка змінної товщини: вуса, чуб, пагони. */
function taper(pts: [number, number, number][], radii: number[], n = 22): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), t = seg(n, 7), rs = seg(14, 7), g = new THREE.TubeGeometry(curve, t, 1, rs), P = g.attributes.position;
  for (let i = 0; i <= t; i++) {
    const u = i / t, c = curve.getPointAt(u), f = u * (radii.length - 1), k = Math.min(radii.length - 2, Math.floor(f)), r = THREE.MathUtils.lerp(radii[k], radii[k + 1], THREE.MathUtils.smoothstep(f - k, 0, 1));
    for (let j = 0; j <= rs; j++) { const q = i * (rs + 1) + j; P.setXYZ(q, c.x + (P.getX(q) - c.x) * r, c.y + (P.getY(q) - c.y) * r, c.z + (P.getZ(q) - c.z) * r); }
  }
  return g;
}
/** Тіло з прямокутних перерізів із заокругленими кутами: [висота, пів ширини, пів глибини, радіус]. */
function loft(levels: [number, number, number, number][], repeat = 1, rowV?: number[]): THREE.BufferGeometry {
  const c = seg(5, 2), pos: number[] = [], uv: number[] = [], idx: number[] = [], n = 4 * (c + 1);
  levels.forEach(([y, w, d, r], l) => {
    const ring: [number, number][] = [];
    for (let q = 0; q < 4; q++) for (let i = 0; i <= c; i++) { const a = (q + i / c) * (Math.PI / 2), sx = q === 0 || q === 1 ? 1 : -1, sz = q === 1 || q === 2 ? -1 : 1; ring.push([sx * (w - r) + r * Math.sin(a), sz * (d - r) + r * Math.cos(a)]); }
    let len = 0; const L = [0];
    for (let i = 1; i <= n; i++) { const p = ring[i % n], o = ring[i - 1]; len += Math.hypot(p[0] - o[0], p[1] - o[1]); L.push(len); }
    for (let i = 0; i <= n; i++) { const p = ring[i % n]; pos.push(p[0], y, p[1]); uv.push((L[i] / len) * repeat, rowV ? rowV[l] : l / (levels.length - 1)); }
  });
  for (let l = 0; l < levels.length - 1; l++) for (let i = 0; i < n; i++) { const a = l * (n + 1) + i, b = a + 1, e = a + n + 1, f = e + 1; idx.push(a, b, f, a, f, e); }
  const top = pos.length / 3; pos.push(0, levels[levels.length - 1][0], 0); uv.push(0.5, 1);
  for (let i = 0; i < n; i++) { const a = (levels.length - 1) * (n + 1) + i; idx.push(a, a + 1, top); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** Коробка, у якої чоло, боки й тил беруть різні смуги текстури. */
function building(w: number, h: number, d: number): THREE.BufferGeometry {
  const g = box(w, h, d), uv = g.attributes.uv, strip: [number, number][] = [[0.4, 0.6], [0.4, 0.6], [0.41, 0.42], [0.41, 0.42], [0, 0.4], [0.6, 1]];
  for (let i = 0; i < uv.count; i++) { const [a, b] = strip[Math.floor(i / 4)]; uv.setX(i, a + uv.getX(i) * (b - a)); }
  return g;
}
/** Точене тіло, на якому рисунок лягає за висотою, а його середина дивиться вперед. */
function painted(pts: [number, number][], n = 48): THREE.BufferGeometry {
  const g = lathe(pts, n), P = g.attributes.position, uv = g.attributes.uv, lo = pts[0][1], hi = pts[pts.length - 1][1];
  for (let i = 0; i < P.count; i++) uv.setY(i, (P.getY(i) - lo) / (hi - lo));
  return g.rotateY(Math.PI);
}
const MODELS: Record<string, () => Model> = {
  tryzub: () => {
    const bar = (d: string, mirror: boolean, depth: number) => { const [o, ...h] = outline(d).map(q => (mirror ? q.map(v => V(-v.x, v.y)).reverse() : q)), sh = new THREE.Shape(o); sh.holes.push(...h.map(q => new THREE.Path(q))); return at(extrude(sh, depth, 1.6), 0, 0.07 + 212.5 * 0.0045, 0, 0, 0, 0, 0.0045); };
    return { mats: { ...COMMON, gold: { color: '#ffffff', metal: 0.6, rough: 0.34, tex: 'gold' } }, parts: [...base(), ...[bar(EMBLEM[0], false, 27), bar(EMBLEM[1], false, 26), bar(EMBLEM[1], true, 26.4), bar(EMBLEM[2], false, 25.5), bar(EMBLEM[2], true, 25.5)].map(g => ({ g, m: 'gold' }))] };
  },
  kalyna: () => {
    const p: Part[] = [], g = ball(0.112, 18);
    for (const [y, rx, rz, n, o] of [[0.19, 0.1, 0.09, 4, 0.8], [0.32, 0.25, 0.17, 9, 0], [0.46, 0.29, 0.18, 10, 0.3], [0.59, 0.2, 0.12, 7, 0.1], [0.44, 0, 0, 1, 0]]) for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + o; p.push({ g: at(g, rx * Math.cos(a), y + 0.022 * Math.sin(i * 2.7 + y * 9), rz * Math.sin(a), 0, 0, 0, 0.94 + 0.1 * Math.sin(i * 4.1 + y * 20)), m: 'berry' }); }
    const lf = new THREE.Shape(([[0, 0], [0.07, 0.03], [0.16, 0.04], [0.15, 0.09], [0.22, 0.13], [0.17, 0.17], [0.2, 0.24], [0.13, 0.25], [0.13, 0.32], [0.07, 0.33], [0, 0.46]] as [number, number][]).flatMap((q, i, all) => (i === 0 ? [V(...q)] : [V((q[0] + all[i - 1][0]) / 2 + 0.008, (q[1] + all[i - 1][1]) / 2), V(...q)])).concat(([[-0.07, 0.33], [-0.13, 0.32], [-0.13, 0.25], [-0.2, 0.24], [-0.17, 0.17], [-0.22, 0.13], [-0.15, 0.09], [-0.16, 0.04], [-0.07, 0.03]] as [number, number][]).map(q => V(...q))));
    const leaf = extrude(lf, 0.016, 0.01), P = leaf.attributes.position, uv = leaf.attributes.uv;
    for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i); uv.setXY(i, x / 0.46 + 0.5, y / 0.48); P.setZ(i, P.getZ(i) + 0.2 * Math.abs(x) - 0.5 * y * y); }
    leaf.computeVertexNormals();
    for (const s of [1, -1]) p.push({ g: at(at(at(leaf, 0, 0, 0, 0, 0, 0, 1.12), 0, 0, 0, 0.45, 0, 0), 0.03 * s, 0.74, 0.03, 0, 0.45 * s, -1.05 * s), m: 'leaf' });
    p.push({ g: taper([[0, 0.66, 0], [0.005, 0.82, 0], [0.03, 1.0, 0.01]], [0.03, 0.03, 0.042]), m: 'wood' });
    for (const [x, z] of [[0.15, 0.06], [-0.15, 0.05], [0.03, 0.12], [-0.02, -0.12]]) p.push({ g: taper([[0, 0.8, 0], [x * 0.45, 0.73, z * 0.5], [x, 0.6, z]], [0.026, 0.018, 0.014], 10), m: 'wood' });
    return { mats: { ...COMMON, berry: { color: '#d3130f', rough: 0.16 }, leaf: { color: '#ffffff', rough: 0.55, tex: 'leaf', twoSided: true }, wood: { color: '#e0955a', rough: 0.7, tex: 'wood' } }, parts: [...base(), ...p] };
  },
  pysanka: () => {
    const pts: [number, number][] = []; const n = seg(40, 16);
    for (let i = 0; i <= n; i++) { const t = (i / n) * Math.PI, y = -Math.cos(t); pts.push([Math.max(0, 0.35 * Math.sin(t) * (1 - 0.12 * y)), 0.56 + 0.44 * y]); }
    return { mats: { ...COMMON, egg: { color: '#ffffff', rough: 0.24, tex: 'egg' } }, parts: [...base(), { g: new THREE.LatheGeometry(pts.map(p => V(...p)), seg(60, 22)), m: 'egg' }, { g: turned([[0.17, 0.08], [0.2, 0.1], [0.215, 0.17], [0.235, 0.215], [0.215, 0.22], [0.12, 0.13]], 36), m: 'trim' }] };
  },
  kozak: () => {
    const p: Part[] = [];
    for (const s of [1, -1]) {
      p.push({ g: at(ball(0.158, 26), 0.108 * s, 0.315, 0, 0, 0, 0, [1, 1, 1.08]), m: 'pants' });
      p.push({ g: at(ball(0.07, 16), 0.115 * s, 0.125, 0.04, 0, 0.3 * s, 0, [1.08, 0.72, 1.6]), m: 'boot' }, { g: at(ball(0.07, 14), 0.112 * s, 0.15, -0.005), m: 'boot' });
      p.push({ g: taper([[0.12 * s, 0.655, 0], [0.235 * s, 0.6, 0.01], [0.275 * s, 0.515, 0.04], [0.195 * s, 0.465, 0.12]], [0.075, 0.08, 0.075, 0.05]), m: 'plain' });
      p.push({ g: at(new THREE.TorusGeometry(0.05, 0.011, seg(8, 4), seg(18, 8)), 0.205 * s, 0.472, 0.112, 0.4, -1.1 * s, 0), m: 'pants' }, { g: at(ball(0.052, 14), 0.168 * s, 0.458, 0.146, 0, 0, 0, [1, 0.92, 1]), m: 'skin' });
      p.push({ g: taper([[0, 0.775, 0.182], [0.05 * s, 0.772, 0.194], [0.1 * s, 0.735, 0.178], [0.14 * s, 0.73, 0.15], [0.158 * s, 0.772, 0.135]], [0.018, 0.04, 0.036, 0.022, 0.006]), m: 'hair' });
      p.push({ g: taper([[0.045 * s, 0.858, 0.176], [0.075 * s, 0.877, 0.171], [0.108 * s, 0.856, 0.158]], [0.005, 0.009, 0.005], 12), m: 'hair' }, { g: taper([[0.035 * s, 0.898, 0.166], [0.075 * s, 0.922, 0.152], [0.115 * s, 0.9, 0.143]], [0.006, 0.013, 0.005], 12), m: 'hair' });
      p.push({ g: at(ball(0.032, 10), 0.196 * s, 0.82, 0.01), m: 'skin' });
    }
    p.push({ g: at(painted([[0.17, 0], [0.19, 0.05], [0.185, 0.13], [0.14, 0.215], [0.07, 0.255]], 32), 0, 0.445, 0, 0, 0, 0, [1, 1, 0.86]), m: 'shirt' });
    p.push({ g: at(ball(0.16, 20), 0, 0.37, 0, 0, 0, 0, [1.1, 0.6, 1]), m: 'pants' });
    p.push({ g: at(turned([[0.17, 0], [0.2, 0.008], [0.205, 0.035], [0.2, 0.062], [0.17, 0.07]], 32), 0, 0.43, 0, 0, 0, 0, [1, 1, 0.9]), m: 'sash' }, { g: at(new RoundedBoxGeometry(0.075, 0.18, 0.035, seg(3, 1), 0.014), 0.1, 0.365, 0.185, -0.12, 0.25, 0.12), m: 'sash' }, { g: at(new RoundedBoxGeometry(0.06, 0.13, 0.03, seg(3, 1), 0.012), 0.06, 0.385, 0.198, -0.12, 0.1, -0.12), m: 'sash' }, { g: at(ball(0.036, 12), 0.085, 0.465, 0.182, 0, 0, 0, [1.1, 1, 0.8]), m: 'sash' });
    p.push({ g: at(ball(0.2, 32), 0, 0.825, 0, 0, 0, 0, [1, 0.8, 0.92]), m: 'skin' }, { g: at(ball(0.034, 14), 0, 0.822, 0.19, 0, 0, 0, [1.15, 0.9, 0.9]), m: 'skin' });
    p.push({ g: taper([[-0.075, 0.955, 0.075], [-0.02, 1.0, 0.06], [0.07, 0.99, 0.045], [0.145, 0.925, 0.03], [0.185, 0.82, 0.02]], [0.02, 0.06, 0.066, 0.046, 0.006], 26), m: 'hair' });
    return { mats: { ...COMMON, pants: { color: '#ffffff', rough: 0.65, tex: 'pants' }, shirt: { color: '#ffffff', rough: 0.75, tex: 'shirt' }, plain: { color: '#fbf3e2', rough: 0.75 }, skin: { color: '#f6bd86', rough: 0.55 }, hair: { color: '#2c1a11', rough: 0.45 }, boot: { color: '#4a2814', rough: 0.35 }, sash: { color: '#2b7a2c', rough: 0.6 } }, parts: [...base(), ...p] };
  },
  litak: () => {
    const plane: Part[] = [], R: [number, number][] = [[0, -0.52], [0.045, -0.5], [0.1, -0.36], [0.165, -0.12], [0.19, 0.1], [0.175, 0.28], [0.11, 0.41], [0.05, 0.45]], rad = (z: number) => { for (let i = 1; i < R.length; i++) if (z <= R[i][1]) return THREE.MathUtils.lerp(R[i - 1][0], R[i][0], (z - R[i - 1][1]) / (R[i][1] - R[i - 1][1])); return 0.05; };
    plane.push({ g: at(lathe(R, 36), 0, 0, 0, Math.PI / 2), m: 'body' }, { g: at(ball(0.082, 20), 0, -0.02, 0.435), m: 'blue' });
    const flat = (w: number, d: number, sweep: number, tip: number, h: number) => { // крило: товста заокруглена плита
      const sh = new THREE.Shape(); sh.moveTo(0, d / 2); sh.lineTo(w - 0.05, tip / 2 - sweep); sh.quadraticCurveTo(w, tip / 2 - sweep, w, -sweep); sh.quadraticCurveTo(w, -tip / 2 - sweep, w - 0.05, -tip / 2 - sweep); sh.lineTo(0, -d / 2);
      const g = extrude(sh, h, 0.014), P = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < P.count; i++) { const x = P.getX(i), c = -sweep * (x / w), half = THREE.MathUtils.lerp(d, tip, x / w) / 2; uv.setXY(i, 0.5, THREE.MathUtils.clamp((P.getY(i) - c) / half / 2 + 0.5, 0.01, 0.99)); } return g;
    };
    const wing = flat(0.5, 0.25, 0.12, 0.17, 0.032), tail = flat(0.22, 0.15, 0.07, 0.1, 0.022);
    for (const s of [1, -1]) {
      const turn = s > 0 ? 0 : Math.PI; // ліве крило — правий відбиток, перевернутий навколо поздовжньої осі
      plane.push({ g: at(at(wing, 0, 0, 0, Math.PI / 2, 0, 0), 0.1 * s, -0.055, 0.06, 0, 0, turn + 0.05 * s), m: 'wing' }, { g: at(at(tail, 0, 0, 0, Math.PI / 2, 0, 0), 0.04 * s, 0.035, -0.4, 0, 0, turn), m: 'blue' });
      plane.push({ g: at(turned([[0.028, -0.1], [0.055, -0.09], [0.072, 0], [0.07, 0.07], [0.058, 0.085], [0.046, 0.07], [0.044, 0.02]], 22), 0.27 * s, -0.15, 0.06, Math.PI / 2), m: 'gold' }, { g: at(new THREE.CircleGeometry(0.046, seg(18, 8)), 0.27 * s, -0.15, 0.105), m: 'dark' });
      for (let i = 0; i < 4; i++) { const z = 0.15 - i * 0.105; plane.push({ g: at(ball(0.03, 12), (rad(z) - 0.004) * Math.cos(0.32) * s, rad(z) * Math.sin(0.32), z, 0, 0, 0.32 * s, [0.35, 1.1, 1]), m: 'pane' }); }
      for (const a of [0.34, 1.0]) { const z = 0.345, r = rad(z); const nrm = new THREE.Vector3(Math.sin(a) * s, Math.cos(a), 0.75).normalize(), m = new THREE.Matrix4().lookAt(nrm, new THREE.Vector3(), new THREE.Vector3(0, 0, -1)).setPosition(r * Math.sin(a) * s, r * Math.cos(a), z); plane.push({ g: new RoundedBoxGeometry(0.088, 0.085, 0.024, seg(3, 1), 0.01).applyMatrix4(m), m: 'pane' }); }
    }
    const fin = new THREE.Shape(); fin.moveTo(0.16, 0); fin.quadraticCurveTo(0.06, 0.03, -0.04, 0.24); fin.quadraticCurveTo(-0.06, 0.28, -0.1, 0.28); fin.lineTo(-0.15, 0.28); fin.quadraticCurveTo(-0.18, 0.28, -0.17, 0.24); fin.lineTo(-0.12, 0); fin.closePath();
    plane.push({ g: at(extrude(fin, 0.03, 0.014), 0, 0.075, -0.33, 0, -Math.PI / 2, 0), m: 'gold' });
    const pose = new THREE.Matrix4().makeTranslation(0, 0.63, 0).multiply(new THREE.Matrix4().makeRotationX(-0.16));
    for (const x of plane) x.g = x.g.clone().applyMatrix4(pose);
    return { mats: { ...COMMON, body: { color: '#fbf6ea', rough: 0.28 }, wing: { color: '#ffffff', rough: 0.3, tex: 'wing' }, blue: { color: '#1f62c4', rough: 0.28 }, gold: { color: '#f7bd12', rough: 0.32 }, pane: { color: '#2f6fb4', rough: 0.12 }, dark: { color: '#3a2f20', rough: 0.6 } }, parts: [...base(), ...plane, { g: turned([[0.075, 0.08], [0.035, 0.13], [0.028, 0.4], [0.05, 0.5]], 18), m: 'trim' }] };
  },
  kavun: () => {
    const r = 0.345, n = seg(48, 18), p: Part[] = [];
    const whole = new THREE.SphereGeometry(r, n, seg(30, 12)), P = whole.attributes.position; // ледь помітні частки, як у гарбуза
    for (let i = 0; i < P.count; i++) { const a = Math.atan2(P.getZ(i), P.getX(i)), k = 1 - 0.018 * (1 - Math.abs(Math.cos(a * 5))); P.setXYZ(i, P.getX(i) * k, P.getY(i) * 0.98, P.getZ(i) * k); }
    p.push({ g: at(whole, 0, 0.42, -0.06), m: 'melon' }, { g: taper([[0, 0.74, -0.06], [0.005, 0.81, -0.06], [0.05, 0.865, -0.05], [0.115, 0.85, -0.04]], [0.045, 0.03, 0.03, 0.034]), m: 'stem' });
    // Скибка: чверть кулі, сплюснута вглиб; зріз — пів круга з насінням.
    const q = 0.29, slice = (g: THREE.BufferGeometry) => at(g, 0.05, 0.385, 0.335, -0.24, 0.12, 0.07), rind = at(new THREE.SphereGeometry(q, seg(30, 12), seg(16, 7), 0, Math.PI, Math.PI / 2, Math.PI / 2), 0, 0, 0, 0, Math.PI, 0, [1, 1, 0.42]);
    p.push({ g: slice(rind), m: 'melon' }, { g: slice(new THREE.CircleGeometry(q, seg(34, 14), Math.PI, Math.PI)), m: 'flesh' }, { g: slice(at(new THREE.CircleGeometry(q, seg(30, 12), 0, Math.PI), 0, 0, 0, -Math.PI / 2, 0, 0, [1, 0.42, 1])), m: 'flesh' });
    return { mats: { ...COMMON, melon: { color: '#ffffff', rough: 0.3, tex: 'melon' }, flesh: { color: '#ffffff', rough: 0.45, tex: 'flesh', twoSided: true }, stem: { color: '#5c9a2a', rough: 0.6 } }, parts: [...base(), ...p] };
  },
  lihtar: () => {
    const p: Part[] = [{ g: turned([[0.17, 0.08], [0.175, 0.095], [0.175, 0.13], [0.155, 0.15], [0.095, 0.16], [0.085, 0.19], [0.1, 0.205], [0.085, 0.225], [0.072, 0.24], [0.058, 0.38], [0.078, 0.39], [0.078, 0.42], [0.058, 0.43], [0.06, 0.53], [0.088, 0.55], [0.1, 0.58], [0, 0.58]], 28), m: 'iron' }];
    const six = (rt: number, rb: number, h: number) => new THREE.CylinderGeometry(rt, rb, h, 6, 1, false, Math.PI / 6);
    p.push({ g: at(six(0.215, 0.14, 0.3), 0, 0.75, 0), m: 'glow' }, { g: at(six(0.165, 0.155, 0.035), 0, 0.597, 0), m: 'iron' }, { g: at(six(0.285, 0.265, 0.04), 0, 0.915, 0), m: 'iron' }, { g: at(six(0.1, 0.27, 0.12), 0, 0.992, 0), m: 'iron' });
    p.push({ g: at(turned([[0.1, 0], [0.11, 0.012], [0.1, 0.03], [0.05, 0.04], [0.032, 0.055], [0.05, 0.075], [0.052, 0.1], [0.03, 0.13], [0, 0.138]], 20), 0, 1.045, 0), m: 'iron' });
    for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3 + Math.PI / 6; p.push({ g: tube([[0.146 * Math.sin(a), 0.6, 0.146 * Math.cos(a)], [0.222 * Math.sin(a), 0.905, 0.222 * Math.cos(a)]], 0.016, 2), m: 'iron' }); }
    for (const s of [1, -1]) p.push({ g: taper([[0.055 * s, 0.415, 0], [0.12 * s, 0.375, 0], [0.205 * s, 0.4, 0], [0.225 * s, 0.475, 0], [0.165 * s, 0.525, 0], [0.105 * s, 0.49, 0], [0.12 * s, 0.445, 0]], [0.02, 0.022, 0.022, 0.022, 0.02, 0.018, 0.02], 26), m: 'trim' });
    return { mats: { ...COMMON, iron: { color: '#ffffff', metal: 0.45, rough: 0.42, tex: 'iron' }, glow: { color: '#ffffff', rough: 0.3, tex: 'glass', glow: '#a86a00' } }, parts: [...base(), ...p] };
  },
  glechyk: () => {
    const lip = (g: THREE.BufferGeometry) => { const P = g.attributes.position; for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), k = THREE.MathUtils.smoothstep(y, 0.7, 0.9) * Math.max(0, -x) ** 2; P.setX(i, x - k * 1.5); P.setY(i, y + k * 0.35); } g.computeVertexNormals(); return g; };
    return {
      mats: { ...COMMON, jug: { color: '#ffffff', rough: 0.3, tex: 'jug' }, clay: { color: '#b4561c', rough: 0.4, twoSided: true } },
      parts: [...base(), { g: at(painted([[0.215, 0.05], [0.27, 0.12], [0.315, 0.24], [0.3, 0.38], [0.235, 0.52], [0.19, 0.62], [0.195, 0.74], [0.215, 0.8]], 52), 0, 0.085, 0), m: 'jug' },
        { g: at(turned([[0, 0], [0.225, 0], [0.24, 0.015], [0.24, 0.045], [0.222, 0.065], [0.2, 0.07]], 44), 0, 0.085, 0), m: 'clay' }, { g: lip(at(lathe([[0.2, 0.775], [0.235, 0.79], [0.25, 0.83], [0.235, 0.86], [0.205, 0.855], [0.18, 0.8], [0.165, 0.7], [0, 0.62]], 48), 0, 0.085, 0)), m: 'clay' },
        { g: taper([[0.185, 0.78, 0], [0.29, 0.85, 0], [0.4, 0.8, 0], [0.425, 0.66, 0], [0.37, 0.53, 0], [0.285, 0.46, 0]], [0.05, 0.043, 0.043, 0.043, 0.042, 0.05], 30), m: 'clay' }],
    };
  },
  house: () => ({
    fit: false, mats: { wall: { color: '#ffffff', rough: 0.8, tex: 'wall' }, thatch: { color: '#ffffff', rough: 0.9, tex: 'thatch' }, plinth: { color: '#ffffff', rough: 0.6, tex: 'plinth' }, clay: { color: '#f7ead0', rough: 0.8 } },
    parts: [{ g: at(building(0.92, 0.46, 0.62), 0, 0.33, 0), m: 'wall' }, { g: loft([[0, 0.5, 0.35, 0.04], [0.12, 0.5, 0.35, 0.04], [0.145, 0.48, 0.33, 0.03], [0.145, 0.4, 0.25, 0.03]], 2), m: 'plinth' },
      { g: at(loft([[0.52, 0.42, 0.28, 0.06], [0.46, 0.56, 0.42, 0.12], [0.5, 0.6, 0.46, 0.14], [0.56, 0.585, 0.445, 0.14], [0.72, 0.43, 0.29, 0.12], [0.73, 0.415, 0.275, 0.12], [0.88, 0.255, 0.13, 0.08], [0.89, 0.25, 0.12, 0.07], [0.95, 0.24, 0.085, 0.07], [0.975, 0.2, 0.05, 0.045]], 2, [0.05, 0.02, 0.08, 0.2, 0.62, 0.68, 0.9, 0.94, 0.97, 1]), 0, 0.055, 0), m: 'thatch' },
      { g: at(new RoundedBoxGeometry(0.15, 0.34, 0.14, seg(3, 1), 0.02), 0.17, 0.98, 0.02), m: 'clay' }],
  }),
  hotel: () => ({
    fit: false, mats: { front: { color: '#ffffff', rough: 0.65, tex: 'hotel' }, tower: { color: '#ffffff', rough: 0.65, tex: 'tower' }, tiles: { color: '#ffffff', rough: 0.5, tex: 'tiles' }, stone: { color: '#ffffff', rough: 0.85, tex: 'stone' }, trim: { color: '#f5b81c', metal: 0.35, rough: 0.3 }, blue: { color: '#2560b8', rough: 0.4 } },
    parts: [{ g: at(building(1.16, 1.14, 0.72), 0, 0.68, -0.04), m: 'front' }, { g: loft([[0, 0.64, 0.42, 0.04], [0.1, 0.64, 0.42, 0.04], [0.125, 0.6, 0.38, 0.03]], 3), m: 'stone' },
      { g: at(loft([[1.23, 0.55, 0.33, 0.02], [1.23, 0.64, 0.42, 0.03], [1.275, 0.64, 0.42, 0.03], [1.56, 0.4, 0.13, 0.02], [1.58, 0.36, 0.09, 0.02]], 4, [0, 0.02, 0.12, 0.96, 1]), 0, 0, -0.04), m: 'tiles' },
      { g: at(new THREE.CylinderGeometry(0.17, 0.17, 0.13, seg(20, 10), 1, true, -Math.PI / 2, Math.PI), 0, 0.42, 0.32, 0, 0, 0, [1, 0.3, 0.9]), m: 'blue' }, { g: at(new THREE.SphereGeometry(0.17, seg(22, 10), seg(10, 5), 0, Math.PI, 0, Math.PI / 2), 0, 0.43, 0.31, 0, 0, 0, [1, 0.8, 0.95]), m: 'blue' },
      ...[-0.6, 0.6].flatMap(x => [{ g: at(new THREE.CylinderGeometry(0.185, 0.185, 1.24, seg(24, 10), 1, true, Math.PI / 4), x, 0.72, 0.24), m: 'tower' }, { g: at(turned([[0.21, 0], [0.215, 0.1], [0.19, 0.125]], 24), x, 0, 0.24), m: 'stone' },
        { g: at(turned([[0.17, 0.02], [0.245, 0], [0.245, 0.03], [0.1, 0.27], [0.015, 0.47], [0, 0.48]], 24), x, 1.33, 0.24), m: 'tiles' }, { g: at(ball(0.052, 14), x, 1.84, 0.24), m: 'trim' }])],
  }),
};
/** Грані: +Y 1, −Y 6, +X 3, −X 4, +Z 2, −Z 5 (протилежні в сумі дають 7). */
function dice(color: string, pip: string): Model {
  const d = 0.215, at2: Record<number, [number, number][]> = { 1: [[0, 0]], 2: [[-d, -d], [d, d]], 3: [[-d, -d], [0, 0], [d, d]], 4: [[-d, -d], [d, -d], [-d, d], [d, d]], 5: [[-d, -d], [d, -d], [0, 0], [-d, d], [d, d]], 6: [[-d, -d], [d, -d], [-d, 0], [d, 0], [-d, d], [d, d]] };
  const faces: [number, THREE.Euler][] = [[1, new THREE.Euler(-Math.PI / 2, 0, 0)], [6, new THREE.Euler(Math.PI / 2, 0, 0)], [3, new THREE.Euler(0, Math.PI / 2, 0)], [4, new THREE.Euler(0, -Math.PI / 2, 0)], [2, new THREE.Euler()], [5, new THREE.Euler(0, Math.PI, 0)]];
  const p: Part[] = [{ g: new RoundedBoxGeometry(1, 1, 1, seg(6, 3), 0.17), m: 'body' }];
  for (const [n, e] of faces) for (const [x, y] of at2[n]) p.push({ g: at(ball(n === 1 ? 0.125 : 0.094, 18), x, y, 0.5, 0, 0, 0, [1, 1, 0.09]).applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(e)), m: 'pip' });
  return { fit: false, mats: { body: { color, rough: 0.24 }, pip: { color: pip, rough: 0.3 } }, parts: p };
}
MODELS['dice-ivory'] = () => dice('#f6dcaa', '#c3150f');
MODELS['dice-azure'] = () => dice('#124296', '#ffd21a');

async function write(name: string, file: string): Promise<string> {
  const { parts, mats, fit = true } = MODELS[name](), doc = new Document().setLogger(quiet), buf = doc.createBuffer(), scene = doc.createScene(name), node = doc.createNode(name), mesh = doc.createMesh(name);
  scene.addChild(node.setMesh(mesh));
  if (fit) { // однаковий габарит: висота 1,0 або ширина 0,95
    const bb = new THREE.Box3(); parts.forEach(p => { p.g.computeBoundingBox(); bb.union(p.g.boundingBox!); });
    const k = Math.min(1 / bb.max.y, (name === 'litak' ? 1.2 : 0.95) / Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z));
    parts.forEach(p => p.g.scale(k, k, k));
  }
  const f32 = (a: ArrayLike<number>) => Float32Array.from(a) as Float32Array<ArrayBuffer>;
  const lin = (c: string): [number, number, number, number] => { const x = new THREE.Color(c); return [x.r, x.g, x.b, 1]; };
  let tris = 0;
  for (const [m, def] of Object.entries(mats)) {
    const gs = parts.filter(p => p.m === m).map(p => { const g = p.g.index ? p.g.toNonIndexed() : p.g.clone(); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); return g; });
    if (!gs.length) continue;
    const g = mergeGeometries(gs)!, uv = (g.attributes.uv.array as Float32Array).map((v, i) => (i % 2 ? 1 - v : v));
    tris += g.attributes.position.count / 3;
    const mat: Material = doc.createMaterial(m).setBaseColorFactor(lin(def.color)).setMetallicFactor(def.metal ?? 0).setRoughnessFactor(def.rough ?? 0.6).setDoubleSided(!!def.twoSided);
    if (def.glow) { const e = lin(def.glow); mat.setEmissiveFactor([e[0], e[1], e[2]]); }
    if (def.tex) {
      let img = sharp(Buffer.from(TEX[def.tex]));
      if (Q < 1) { const w = (await img.metadata()).width!; img = img.resize(Math.max(64, w >> 1)); }
      mat.setBaseColorTexture(doc.createTexture(def.tex).setImage(new Uint8Array(await img.jpeg({ quality: 86 }).toBuffer())).setMimeType('image/jpeg'));
    }
    const acc = (a: ArrayLike<number>, t: 'VEC3' | 'VEC2') => doc.createAccessor().setType(t).setArray(f32(a)).setBuffer(buf);
    mesh.addPrimitive(doc.createPrimitive().setMaterial(mat).setAttribute('POSITION', acc(g.attributes.position.array, 'VEC3')).setAttribute('NORMAL', acc(g.attributes.normal.array, 'VEC3')).setAttribute('TEXCOORD_0', acc(uv, 'VEC2')));
  }
  await doc.transform(weld(), dedup(), prune(), quantize());
  await new NodeIO().setLogger(quiet).registerExtensions([KHRMeshQuantization]).write(file, doc);
  return `${tris} трикутників, ${(statSync(file).size / 1024).toFixed(0)} КБ`;
}
mkdirSync('assets/models', { recursive: true });
for (const name of Object.keys(MODELS)) {
  Q = 1; const a = await write(name, `assets/models/${name}.glb`);
  Q = 0.42; const b = await write(name, `assets/models/${name}.mobile.glb`);
  console.log(name.padEnd(12), a, '| мобільна:', b);
}
