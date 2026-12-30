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
import { type Clay, type F, type P3, carve, clamp, cross, ell, grow, melt, mesh, mirror, mix, orb, plate, poly, shade, slab, smooth, spin, sweep, tau, turn, union } from './art/sculpt';

type Mat = { color: string; metal?: number; rough?: number; glow?: string; tex?: string; twoSided?: boolean };
interface Part { g: THREE.BufferGeometry; m: string }
interface Model { parts: Part[]; mats: Record<string, Mat>; fit?: boolean; /** Поле всієї моделі для затінення щілин. */ scene?: F }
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
  const c = '#f0d6a2', r = '#c9230f';
  return `<path d="M${x + 79} 118 V394 M${x + 92} 118 V394" stroke="${c}" stroke-width="4.500"/>` + (i % 2
    ? `<path d="M${x - 68} 150 L${x - 40} 172 L${x} 128 L${x + 40} 172 L${x + 68} 150 L${x + 58} 205 L${x + 78} 256 L${x + 58} 307 L${x + 68} 362 L${x + 40} 340 L${x} 384 L${x - 40} 340 L${x - 68} 362 L${x - 58} 307 L${x - 78} 256 L${x - 58} 205Z" fill="${c}"/><path d="M${x} 150 L${x + 58} 256 L${x} 362 L${x - 58} 256Z" fill="${r}"/>${rep(4, k => petal(x, 256, k % 2 ? 46 : 60, 15, k * 90, c, 0))}<circle cx="${x}" cy="256" r="9" fill="#efa41c"/>`
    : `${rep(16, k => petal(x, 256, k % 2 ? 78 : 104, 21, k * 22.5, c, 0))}<circle cx="${x}" cy="256" r="62" fill="${c}"/>${rep(8, k => petal(x, 256, 78, 23, k * 45, r))}${rep(8, k => `<path d="M${x} 256 V186" stroke="${c}" stroke-width="3.500" transform="rotate(${k * 45 + 22.5} ${x} 256)"/>`)}<circle cx="${x}" cy="256" r="13" fill="#efa41c"/>`);
};
const TEX: Record<string, string> = {
  wood: svg(256, 256, `<rect width="256" height="256" fill="#a87444"/>${rep(26, i => `<path d="M0 ${i * 10} C60 ${i * 10 + 6} 120 ${i * 10 - 7} 256 ${i * 10 + 3}" stroke="${i % 3 ? '#8f5f34' : '#bb8752'}" stroke-width="${1.5 + (i % 4)}" fill="none"/>`)}`),
  gold: svg(128, 128, `<rect width="128" height="128" fill="#eeb024"/>${speck(128, 128, 40, '#f9c948', '#d99a15')}`),
  leaf: svg(256, 256, `<rect width="256" height="256" fill="#4f9a2a"/>${speck(256, 256, 40, '#63ad35', '#3f8422')}<path d="M128 0 V256" stroke="#2f6d1b" stroke-width="7"/>${rep(5, i => `<path d="M128 ${70 + i * 44} L${20} ${18 + i * 44} M128 ${70 + i * 44} L236 ${18 + i * 44}" stroke="#2f6d1b" stroke-width="4"/><path d="M128 ${76 + i * 44} L20 ${24 + i * 44} M128 ${76 + i * 44} L236 ${24 + i * 44}" stroke="#86c653" stroke-width="3"/>`)}`),
  egg: svg(1024, 512, `<rect width="1024" height="512" fill="#2a1d17"/>${speck(1024, 512, 60, '#3a2a21', '#1d130f', 0.5)}${rep(7, i => eggPanel(i * 170.667, i))}
    ${[[92, 1], [420, -1]].map(([y, d]) => `<rect y="${d > 0 ? y - 34 : y}" width="1024" height="34" fill="#ee9d1e"/><rect y="${y - (d > 0 ? 0 : 14)}" width="1024" height="14" fill="#cf2a1b"/><rect y="${y + (d > 0 ? 14 : -20)}" width="1024" height="6" fill="#f3dcae"/>${rep(24, i => `<path d="M${i * 42.67} ${y - d * 34} l21.3 ${d * 20} 21.4 ${-d * 20} v${-d * 6} h-42.7Z" fill="#231815"/><path d="M${i * 42.67} ${y - d * 34} l21.3 ${d * 20} 21.4 ${-d * 20}" stroke="#f3dcae" stroke-width="4" fill="none"/>`)}`).join('')}
    ${rep(12, i => `<path d="M${i * 85.33} 40 V0 M${i * 85.33} 472 V512" stroke="#f3dcae" stroke-width="6"/>${i % 2 ? `<path d="M${i * 85.33 + 30} 44 L${i * 85.33 + 42} 4 L${i * 85.33 + 55} 44Z M${i * 85.33 + 30} 468 L${i * 85.33 + 42} 508 L${i * 85.33 + 55} 468Z" fill="#cf2a1b"/>` : ''}`)}`),
  shirt: svg(272, 360, (() => { const c = '#cc2a14', w = '#f6e6c8'; return `<rect width="272" height="360" fill="${w}"/><path d="M96 0 L136 74 L176 0Z" fill="${c}"/><path d="M116 0 L136 40 L156 0Z" fill="#8f1a0c"/>${[-1, 1].map(d => `<g transform="translate(136 0) scale(${d} 1)"><path d="M100 20 Q58 40 66 78 Q74 112 40 122" stroke="${c}" stroke-width="19" fill="none" stroke-linecap="round"/><path d="M104 330 Q62 312 68 270 Q74 236 38 226" stroke="${c}" stroke-width="19" fill="none" stroke-linecap="round"/>${[[98, 58, 11], [102, 96, 9], [92, 130, 12], [58, 158, 12], [98, 174, 10], [60, 196, 10], [94, 218, 12], [102, 256, 9], [98, 294, 11], [36, 44, 9], [40, 318, 10], [36, 82, 8], [36, 276, 9]].map(([x, y, q]) => `<ellipse cx="${x}" cy="${y}" rx="${q * 1.35}" ry="${q * 1.6}" fill="${c}"/>`).join('')}</g>`).join('')}<path d="M136 84 L162 126 L136 168 L110 126Z M136 176 L170 226 L136 276 L102 226Z M136 284 L158 316 L136 348 L114 316Z" fill="${c}"/><circle cx="136" cy="126" r="9" fill="${w}"/><path d="M136 200 L152 226 L136 252 L120 226Z" fill="${w}"/><circle cx="136" cy="226" r="7" fill="${c}"/>`; })()),
  wing: svg(512, 1024, `<rect width="512" height="1024" fill="#1656bd"/><path d="M0 268 L120 268 Q300 330 430 352 Q446 356 446 368 V386 Q446 396 432 396 L0 398Z" fill="#ffb800"/><path d="M0 858 L40 858 Q130 890 178 898 Q186 900 186 908 V922 Q186 930 176 930 L0 930Z" fill="#ffb800"/>`),
  viburnum: svg(600, 460, `<defs><linearGradient id="g" x1="1" x2="0" y2="1"><stop offset="0" stop-color="#286a08"/><stop offset="1" stop-color="#44900f"/></linearGradient></defs><rect width="600" height="460" fill="url(#g)"/><g transform="scale(2) translate(-20 -60)">${`M300 150 C222 166 124 214 40 276|M262 160 C240 128 214 98 194 76|M222 174 C184 140 140 118 100 104|M176 194 C140 180 104 178 70 181|M130 220 C104 212 84 212 66 216|M246 166 Q246 184 236 196|M206 182 Q194 206 174 224|M156 207 Q134 226 102 238`.split('|').map((d, i) => `<path d="${d}" stroke="#2f7a0a" stroke-width="${i ? 5 : 8}" fill="none" stroke-linecap="round"/><path d="${d}" stroke="#83b838" stroke-width="${i ? 1.6 : 3}" fill="none" stroke-linecap="round"/>`).join('')}</g>`),
  melon: svg(1408, 512, `<defs><linearGradient id="l" x2="0" y2="1"><stop offset="0" stop-color="#a9d23a"/><stop offset=".5" stop-color="#9acb35"/><stop offset="1" stop-color="#7fae28"/></linearGradient><linearGradient id="d" x2="0" y2="1"><stop offset="0" stop-color="#3f8a1f"/><stop offset=".45" stop-color="#2f7418"/><stop offset="1" stop-color="#235a12"/></linearGradient></defs><rect width="1408" height="512" fill="url(#l)"/>${speck(1408, 512, 120, '#b8dd4c', '#86b52c', 0.28)}${rep(12, i => { const x = i * 128, e = (j: number, s: number) => s * (31 + 9 * Math.sin(j * 1.15 + i * 1.7 + s) + 4 * Math.sin(j * 2.6 + i)), pts = (s: number) => Array.from({ length: 33 }, (_, j) => `${(x + e(j, s)).toFixed(1)} ${j * 16}`), sm = (q: string[]) => q.map((v, j) => (j % 2 && j < 32 ? `Q${v} ${q[j + 1]}` : '')).join(' '), L = pts(-1), R2 = pts(1).reverse(); return `<path d="M${L[0]} ${sm(L)} L${R2[0]} ${sm(R2)}Z" fill="url(#d)" stroke="#266212" stroke-width="4" stroke-linejoin="round"/><path d="M${x} 0 V512" stroke="#24600f" stroke-width="9" opacity=".45"/>`; })}`),
  flesh: svg(512, 256, `<defs><radialGradient id="f" cx=".5" cy="0" r="1" gradientTransform="translate(0 0) scale(1 1)"><stop offset="0" stop-color="#f53420"/><stop offset="1" stop-color="#e3200f"/></radialGradient></defs><rect width="512" height="256" fill="#f3dc96"/><ellipse cx="256" cy="0" rx="222" ry="222" fill="#f79a6a"/><ellipse cx="256" cy="0" rx="214" ry="214" fill="url(#f)"/><g clip-path="circle(208px at 256px 0)">${speck(512, 256, 60, '#ff5038', '#d41c0c', 0.25)}</g>`),
  iron: svg(128, 128, `<rect width="128" height="128" fill="#4a3f39"/>${speck(128, 128, 40, '#5c5049', '#3a312c')}`),
  glass: svg(256, 128, `<rect width="256" height="128" fill="#f5a800"/>${rep(6, i => `<ellipse cx="${21.3 + i * 42.67}" cy="66" rx="14" ry="42" fill="#fff3a6"/><ellipse cx="${21.3 + i * 42.67}" cy="66" rx="18" ry="54" fill="#ffe25e" opacity=".55"/>`)}`),
  jug: svg(1536, 576, `<defs><linearGradient id="g" x2="0" y2="1"><stop offset="0" stop-color="#e6c792"/><stop offset=".25" stop-color="#f1dcb2"/><stop offset=".7" stop-color="#eed5a6"/><stop offset="1" stop-color="#d9b277"/></linearGradient></defs><rect width="1536" height="576" fill="url(#g)"/>${speck(1536, 576, 90, '#f7e6c2', '#dfc08a', 0.25)}
    ${[768, 330, 1206].map((x, k) => { const R = k ? 112 : 142, y = 268; return `${sprig(x, y - R * 0.72, k ? 74 : 92, [-62, -31, 0, 31, 62])}${sprig(x, 522, k ? 160 : 200, [-86, -64, -42, 42, 64, 86])}<path d="M${x} 522 V${y + R * 0.6}" stroke="#3f7d2c" stroke-width="9"/>${bloom(x, y, R)}${rep(8, i => `<circle cx="${x + R * 0.27 * Math.sin((i * Math.PI) / 4)}" cy="${y + R * 0.27 * Math.cos((i * Math.PI) / 4)}" r="${R * 0.035}" fill="#fff0b0"/>`)}${[-1, 1].map(d => rep(5, i => petal(x + d * (R + 24 + (i % 2) * 24), y - 92 + i * 46, 40, 14, d * (40 + i * 24), ['#e0702a', '#4d8a34', '#cf3a1c'][i % 3]))).join('')}`; }).join('')}
    ${[0, 1536].map(x => `${sprig(x, 520, 236, [-80, -60, -40, -20, 20, 40, 60, 80])}<path d="M${x} 520 V300" stroke="#3f7d2c" stroke-width="13"/>${[-34, 34, 0].map(a => petal(x, 336, 196, 42, a, a ? '#c92f17' : '#d9401f') + petal(x, 336, 172, 22, a, '#f0683f')).join('')}<circle cx="${x}" cy="332" r="17" fill="#ffd34a"/>`).join('')}`),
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
const base = (r = 0.36): Part[] => [{ g: turned([[r * 0.96, 0], [r, 0.008], [r, 0.035], [r * 0.985, 0.05], [r * 0.93, 0.07], [r * 0.87, 0.083], ...Array.from({ length: seg(16, 9) }, (_, i, a = seg(16, 9) - 1) => [r * 0.8 * (1 - i / a), 0.085] as [number, number])], 56), m: 'base' }, { g: at(new THREE.TorusGeometry(r * 0.86, 0.012, seg(8, 4), seg(48, 16)), 0, 0.083, 0, Math.PI / 2), m: 'trim' }];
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
const LIFT = 0.085, stand: F = (x, y, z) => Math.max(Math.hypot(x, z) - 0.35, y - LIFT);
/** Складає фігурку: ліплені форми стоять на y = 0 і піднімаються на підставку. */
function figure(mats: Record<string, Mat>, clay: Record<string, Clay[]>, extra: Part[] = [], also: F[] = []): Model {
  const up = (f: F): F => (x, y, z) => f(x, y - LIFT, z), all = Object.values(clay).flat();
  return { mats: { ...COMMON, ...mats }, scene: union(stand, ...all.map(c => up(c.f)), ...also.map(up)), parts: [...base(), ...Object.entries(clay).flatMap(([m, cs]) => cs.map(c => ({ g: at(mesh(c, Q), 0, LIFT, 0), m }))), ...extra.map(e => ({ ...e, g: at(e.g, 0, LIFT, 0) }))] };
}
/** Точка поверхні просто перед (x, y). */
const facing = (f: F, x: number, y: number, z0 = 0.5): number => { let z = z0; for (let i = 0; i < 60; i++) { const d = f(x, y, z); if (d < 0.0005) break; z -= d * 0.8; } return z; };
const tint = (r: number, g = r, b = r): P3 => [r, g, b];
const MODELS: Record<string, () => Model> = {
  tryzub: () => {
    const bar = (d: string, mirror: boolean, depth: number) => { const [o, ...h] = outline(d).map(q => (mirror ? q.map(v => V(-v.x, v.y)).reverse() : q)), sh = new THREE.Shape(o); sh.holes.push(...h.map(q => new THREE.Path(q))); const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelSize: 2.1, bevelOffset: -0.9, bevelThickness: 3.4, bevelSegments: seg(6, 2), curveSegments: 6 }); g.translate(0, 0, -depth / 2); const P = g.attributes.position, tone: number[] = []; for (let i = 0; i < P.count; i++) { const t = clamp((P.getY(i) + 212) / 200), rim = smooth(depth / 2 - 1, depth / 2 + 3.4, Math.abs(P.getZ(i))); tone.push(mix(0.92, 1.08, t) * mix(0.88, 1.04, rim), mix(0.9, 1.1, t) * mix(0.84, 1.05, rim), mix(0.8, 1.1, t) * mix(0.76, 1.04, rim)); } g.setAttribute('color', new THREE.Float32BufferAttribute(tone, 3)); return at(g, 0, 0.07 + 212.5 * 0.0045, 0, 0, 0, 0, 0.0045); };
    return { mats: { ...COMMON, gold: { color: '#ffffff', metal: 0.55, rough: 0.32, tex: 'gold' } }, scene: stand, parts: [...base(), ...[bar(EMBLEM[0], false, 27), bar(EMBLEM[1], false, 26), bar(EMBLEM[1], true, 26.4), bar(EMBLEM[2], false, 25.5), bar(EMBLEM[2], true, 25.5)].map(g => ({ g, m: 'gold' }))] };
  },
  kalyna: () => {
    const k = 0.00205, X = (px: number) => (px - 300) * k, Y = (py: number) => (442 - py) * k;
    // Ягоди в пікселях малюнка: x, y, радіус; четверте число — глибина.
    const berries: [P3, number][] = ([[180, 287, 52, 0.05], [250, 250, 47, 0.12], [340, 262, 49, 0.13], [432, 278, 44, 0.05], [268, 312, 38, 0.18], [163, 357, 41, 0.03], [222, 352, 47, 0.14], [309, 366, 42, 0.17], [392, 335, 47, 0.13], [418, 364, 38, 0.02], [240, 400, 43, 0.06], [336, 402, 42, 0.07], [330, 318, 36, 0.17],
      [185, 270, 49, -0.07], [280, 258, 47, -0.13], [374, 264, 47, -0.12], [235, 340, 44, -0.15], [326, 328, 44, -0.17], [168, 345, 40, -0.05], [398, 345, 44, -0.1], [215, 398, 38, -0.05], [292, 398, 46, -0.09], [372, 392, 40, -0.03], [300, 250, 40, 0], [280, 330, 60, 0], [350, 330, 60, 0]] as const).map(([x, y, q, z]) => [[X(x), Y(y), z], q * k]);
    // Лівий листок обведено за малюнком; правий — його відбиток.
    const O = [300, 150], half = [[300, 150], [276, 138], [258, 106], [226, 82], [187, 68], [194, 88], [150, 84], [93, 100], [112, 128], [108, 142], [64, 180], [82, 190], [60, 215], [36, 278], [92, 244], [156, 220], [166, 230], [176, 210], [236, 200], [274, 168]].map(([x, y]) => [(x - O[0]) * k, (O[1] - y) * k] as [number, number]), rough0 = poly(half), edge = poly(half.flatMap(([ax, ay], i): [number, number][] => { const [bx, by] = half[(i + 1) % half.length], nx = ay - by, ny = bx - ax, d = rough0((ax + bx) / 2 + nx * 0.01, (ay + by) / 2 + ny * 0.01) > 0 ? 1 : -1; return [0, 1, 2, 3, 4].map(j => { const t = j / 5, h = 0.22 * t * (1 - t) * d; return [mix(ax, bx, t) + nx * h, mix(ay, by, t) + ny * h]; }); }));
    const dir = Math.hypot(264, 128), ux = -264 / dir, uy = -128 / dir; // вісь листка: від черешка до кінчика
    const leaf: F = (x, y, z) => { const a = -Math.abs(x) + 0.035, t = a * ux + y * uy, n = a * -uy + y * ux, bend = 0.075 + 0.16 * Math.sin(t * 5.2) + n * 0.8 - 1.5 * n * n - 0.008 * Math.exp(-((n / 0.03) ** 2)); return plate(edge(a, y) - 0.005, (z - bend) * 0.8, 0.014, 0.013) * 0.75; };
    const lf: F = (x, y, z) => leaf(x, y - Y(150), z);
    const twig = melt(0.03, sweep([[0.03, 0.86, 0], [0.018, 0.74, 0], [0.012, 0.62, 0]], [0.043, 0.034, 0.03]), ...([[-0.1, 0.46, 0.09], [0.06, 0.47, 0.1], [0.14, 0.45, -0.02], [-0.03, 0.46, -0.1], [-0.15, 0.44, -0.02]] as P3[]).map(b => sweep([[0.012, 0.64, 0], [b[0] * 0.45, 0.57, b[2] * 0.5], b], [0.026, 0.017, 0.013], 8)));
    const cut = cross(twig, (_x, y) => y - 0.862, 0.012);
    return figure({ berry: { color: '#d8120c', rough: 0.17 }, leaf: { color: '#ffffff', rough: 0.42, tex: 'viburnum' }, wood: { color: '#bf7426', rough: 0.6 } }, {
      leaf: [{ f: lf, lo: [-0.62, 0.26, -0.42], hi: [0.62, 0.9, 0.42], cell: 0.0065, soft: 0.006, tris: 6500, uv: (x, y) => [clamp(((-Math.abs(x) + 0.035) / k + 280) / 300, 0.01, 0.99), clamp(1 - (90 - (y - Y(150)) / k) / 230, 0.01, 0.99)] }],
      wood: [{ f: cut, lo: [-0.22, 0.36, -0.18], hi: [0.22, 0.9, 0.18], tris: 1500, paint: (x, y, z, n) => { const g = 1 + 0.14 * Math.sin(x * 160 + Math.sin(y * 24) * 2 + z * 90); return n[1] > 0.8 && y > 0.8 ? tint(1.7, 1.75, 1.6) : tint(g, g, g); } }],
    }, berries.map(([c, q]) => ({ g: at(ball(q, 22), ...c), m: 'berry' })), berries.map(([c, q]) => orb(c, q)));
  },
  pysanka: () => {
    const pts: [number, number][] = []; const n = seg(40, 16);
    for (let i = 0; i <= n; i++) { const t = (i / n) * Math.PI, y = -Math.cos(t); pts.push([Math.max(0, 0.35 * Math.sin(t) * (1 - 0.12 * y)), 0.56 + 0.44 * y]); }
    return { mats: { ...COMMON, egg: { color: '#ffffff', rough: 0.28, tex: 'egg' } }, scene: union(stand, ell([0, 0.56, 0], [0.35, 0.44, 0.35])), parts: [...base(), { g: new THREE.LatheGeometry(pts.map(p => V(...p)), seg(60, 22)), m: 'egg' }, { g: turned([[0.17, 0.08], [0.2, 0.1], [0.215, 0.17], [0.235, 0.215], [0.215, 0.22], [0.12, 0.13]], 36), m: 'trim' }] };
  },
  kozak: () => {
    const head = melt(0.05, ell([0, 0.72, 0], [0.172, 0.122, 0.148]), ell([0, 0.685, 0.004], [0.18, 0.1, 0.152]), ell([0, 0.625, 0.085], [0.07, 0.035, 0.05])), on = (x: number, y: number, o = 0): P3 => [x, y, facing(head, x, y) + o];
    const face = melt(0.02, head, ell(on(0, 0.728, 0.006), [0.032, 0.025, 0.026]));
    const torso = melt(0.05, ell([0, 0.475, 0], [0.152, 0.13, 0.128]), ell([0, 0.415, 0], [0.15, 0.09, 0.132]), ell([0, 0.55, 0], [0.12, 0.045, 0.1]));
    const arm = sweep([[0.1, 0.53, 0], [0.2, 0.505, 0], [0.272, 0.44, 0.015], [0.235, 0.385, 0.075], [0.2, 0.372, 0.1]], [0.058, 0.066, 0.068, 0.06, 0.05], 20);
    const shirt = melt(0.035, torso, mirror(arm));
    const hand = mirror(melt(0.018, ell([0.163, 0.355, 0.128], [0.05, 0.047, 0.045]), ...[0, 1, 2, 3].map(i => orb([0.128 + i * 0.006, 0.378 - i * 0.017, 0.158 - i * 0.004], 0.018)), sweep([[0.18, 0.39, 0.15], [0.15, 0.398, 0.16]], [0.02, 0.015], 4)));
    const pleat = (x: number, z: number) => (0.5 - 0.5 * Math.cos(Math.atan2(Math.abs(x) - 0.1, z) * 9)) ** 2.5, puff = ell([0.108, 0.196, 0], [0.137, 0.136, 0.165]), lobe: F = (x, y, z) => puff(x, y, z) + 0.011 * smooth(0.04, 0.13, Math.hypot(x - 0.108, z / 1.2)) * pleat(x, z);
    const pants = melt(0.03, mirror(lobe), ell([0, 0.27, 0], [0.16, 0.06, 0.14]));
    const boot = mirror(melt(0.03, ell([0.146, 0.056, 0.07], [0.068, 0.056, 0.094]), ell([0.13, 0.062, -0.034], [0.06, 0.062, 0.062]), sweep([[0.125, 0.1, -0.012], [0.126, 0.06, -0.016]], [0.055, 0.055], 3))), sole = cross(boot, (_x, y) => 0.004 - y, 0.01), heel: F = (x, y, z) => { const d = Math.abs(z + 0.002) - 0.006; return Math.max(d, y - 0.016); };
    const belt: F = (x, y, z) => Math.hypot(Math.max(Math.abs(y - 0.346) - 0.018, 0), Math.hypot(x, z / 0.88) - 0.148) - 0.017 + 0.003 * Math.cos((y - 0.346) * 190);
    const tail = turn((x, y, z) => plate(poly([[0.075, 0.375], [0.128, 0.375], [0.172, 0.185], [0.098, 0.172]])(x, y) - 0.006, z - 0.166 - 0.004 * Math.cos(x * 170) + (0.3 - y) * 0.05, 0.02, 0.014), [0.1, 0.36, 0.15], 0.02, 0.32, 0.02), knot = ell([0.1, 0.352, 0.136], [0.045, 0.034, 0.034]);
    const mx: [number, number, number][] = [[0.004, 0.709, 0.016], [0.036, 0.718, 0.028], [0.074, 0.697, 0.031], [0.11, 0.655, 0.026], [0.141, 0.65, 0.016], [0.153, 0.68, 0.005]];
    const lip = mirror(sweep(mx.map(([x, y, q]) => (x < 0.12 ? on(x, y, q * 0.35) : [x, y, x < 0.15 ? 0.13 : 0.122])), mx.map(q => q[2]), 26));
    const lock = sweep([[-0.078, 0.842, 0.03], [-0.025, 0.885, 0.026], [0.045, 0.876, -0.004], [0.11, 0.82, -0.034], [0.15, 0.735, -0.06], [0.163, 0.655, -0.075]], [0.024, 0.05, 0.062, 0.056, 0.036, 0.007], 28), hair: F = (x, y, z) => lock(x, y, z) + 0.0016 * Math.sin((z + x * 0.5 - y * 0.35) * 150);
    const line = (pts: [number, number][], q: number[], o = 0.001) => mirror(sweep(pts.map(([x, y]) => on(x, y, o)), q, 10));
    const eyes = union(line([[0.036, 0.746], [0.06, 0.764], [0.086, 0.76], [0.102, 0.745]], [0.003, 0.0075, 0.0075, 0.003]), line([[0.032, 0.796], [0.056, 0.817], [0.086, 0.813], [0.112, 0.793]], [0.003, 0.009, 0.0075, 0.0025]));
    const cuff = [0, 1].flatMap(i => [1, -1].map(s => ({ g: at(new THREE.TorusGeometry(0.054 - i * 0.002, 0.0062, seg(8, 5), seg(24, 10)), 0, 0, 0).applyMatrix4(new THREE.Matrix4().lookAt(new THREE.Vector3(0.235 * s, 0.385, 0.075), new THREE.Vector3(0.163 * s, 0.355, 0.128), new THREE.Vector3(0, 1, 0)).setPosition((0.199 - i * 0.011) * s, 0.371 - i * 0.004, 0.101 + i * 0.008)), m: 'thread' })));
    const B = { lo: [-0.36, 0.28, -0.17] as P3, hi: [0.36, 0.62, 0.2] as P3 };
    return figure({ pants: { color: '#cf1a0d', rough: 0.5 }, shirt: { color: '#ffffff', rough: 0.62, tex: 'shirt' }, skin: { color: '#f2a55e', rough: 0.5 }, hair: { color: '#38200f', rough: 0.38 }, boot: { color: '#5a3015', rough: 0.34 }, sash: { color: '#2f7f1f', rough: 0.5 }, thread: { color: '#c92a14', rough: 0.55 } }, {
      shirt: [{ f: shirt, soft: 0.006, ...B, cell: 0.009, tris: 5200, uv: (x, y, z, n) => (n[2] > 0.15 && z > 0 && Math.abs(x) < 0.066 ? [clamp((x + 0.066) / 0.132, 0.01, 0.99), clamp((y - 0.392) / 0.176, 0.01, 0.99)] : [0.01, 0.01]) }],
      skin: [{ f: face, lo: [-0.21, 0.55, -0.18], hi: [0.21, 0.87, 0.22], tris: 3600, paint: (x, y, z) => { const c = z > 0.05 ? Math.exp(-(((Math.abs(x) - 0.105) / 0.035) ** 2) - ((y - 0.705) / 0.03) ** 2) : 0, m = z > 0.08 ? smooth(0.006, 0, Math.abs(y - (0.634 + 9 * x * x))) * smooth(0.04, 0.02, Math.abs(x)) : 0; return [1.02, (1 - 0.2 * c) * (1 - 0.35 * m), (1 - 0.3 * c) * (1 - 0.4 * m)]; } }, { f: hand, lo: [-0.24, 0.28, 0.05], hi: [0.24, 0.43, 0.2], cell: 0.007, tris: 2200 }],
      pants: [{ f: pants, lo: [-0.28, 0.05, -0.2], hi: [0.28, 0.35, 0.2], tris: 4200, paint: (x, _y, z) => { const c = pleat(x, z); return tint(mix(1.1, 0.72, c), mix(1.25, 0.5, c), mix(1.1, 0.55, c)); } }],
      boot: [{ f: carve(sole, heel, 0.006), lo: [-0.25, -0.02, -0.13], hi: [0.25, 0.18, 0.2], tris: 2200, paint: (_x, y) => tint(mix(0.55, 1.1, smooth(0.012, 0.03, y))) }],
      sash: [{ f: melt(0.012, belt, tail, knot), lo: [-0.2, 0.14, -0.18], hi: [0.22, 0.42, 0.24], cell: 0.007, tris: 2800 }],
      hair: [{ f: hair, soft: 0.006, lo: [-0.13, 0.62, -0.14], hi: [0.22, 0.97, 0.13], tris: 2200 }, { f: lip, soft: 0.005, lo: [-0.2, 0.58, 0.04], hi: [0.2, 0.77, 0.24], cell: 0.007, tris: 1700 }, { f: eyes, lo: [-0.13, 0.72, 0.04], hi: [0.13, 0.84, 0.18], cell: 0.0045, tris: 800 }],
    }, cuff);
  },
  litak: () => {
    // Пікселі бокового вигляду: ніс ліворуч. z — уперед, y — вгору від осі.
    const k = 0.00187, Z = (px: number) => (800 - px) * k, Y = (py: number) => (213 - py) * k, C = 0.5;
    const prof = new THREE.SplineCurve([V(-0.49, 0), V(-0.475, 0.03), V(-0.42, 0.06), V(-0.27, 0.108), V(-0.11, 0.156), V(0.05, 0.188), V(0.18, 0.186), V(0.29, 0.155), V(0.375, 0.1), V(0.41, 0.045), V(0.418, 0)]).getPoints(160), hull: F = (x, y, z) => { let d = Infinity, inside = false; const a = Math.hypot(x, y - mix(0.035, -0.012, smooth(-0.45, 0.35, z))); for (let i = 1; i < prof.length; i++) { const p = prof[i - 1], e = prof[i], dx = e.x - p.x, dy = e.y - p.y, t = clamp(((z - p.x) * dx + (a - p.y) * dy) / (dx * dx + dy * dy)); d = Math.min(d, Math.hypot(z - p.x - dx * t, a - p.y - dy * t)); if (z >= p.x && z < e.x) inside = a < p.y + ((z - p.x) / dx) * dy; } return inside ? -d : d; }, nose = ell([0, Y(247), Z(588)], [0.074, 0.074, 0.05]);
    const skin = grow(hull, 0.006), wingShape = poly([[0.1, Z(702)], [0.36, Z(760)], [0.4, Z(773)], [0.428, Z(793)], [0.434, Z(818)], [0.42, Z(840)], [0.385, Z(853)], [0.1, Z(866)]]), wing: F = (x, y, z) => plate(wingShape(x, z) - 0.03, y + 0.028 - (x - 0.1) * 0.05, 0.042 - x * 0.02, 0.031), tailShape = poly([[0.02, Z(912)], [0.155, Z(960)], [0.18, Z(972)], [0.192, Z(990)], [0.18, Z(1008)], [0.155, Z(1014)], [0.02, Z(1012)]]), tail: F = (x, y, z) => plate(tailShape(x, z) - 0.02, y - Y(196), 0.024, 0.022);
    const finShape = poly([[Z(888), Y(150)], [Z(925), Y(112)], [Z(962), Y(58)], [Z(985), Y(42)], [Z(1024), Y(42)], [Z(1036), Y(58)], [Z(1010), Y(188)], [Z(940), Y(185)]]), fin: F = (x, y, z) => plate(finShape(z, y) - 0.012, x, 0.038 - 0.05 * (y - 0.05), 0.026), rudder = poly([[Z(988), Y(75)], [Z(1008), Y(70)], [Z(988), Y(172)], [Z(966), Y(172)]]), groove: F = (x, y, z) => Math.max(Math.abs(rudder(z, y)) - 0.0045, 0.02 - Math.abs(x));
    const pod: F = (x, y, z) => { const a = Math.hypot(x - 0.24, y + 0.135), b = z - 0.055, rr = 0.074 - 0.018 * smooth(0.02, -0.11, b); return plate(a - rr, b, 0.092, 0.03); }, hole = sweep([[0.24, -0.135, 0.09], [0.24, -0.135, 0.2]], [0.045, 0.049], 3), pods = mirror(carve(pod, hole, 0.018));
    const rect = (pts: [number, number][], q: number) => { const f = poly(pts); return (a: number, b: number) => f(a, b) - q; };
    const glass = rect([[0.017, Y(196)], [0.017, Y(168)], [0.06, Y(170)], [0.092, Y(192)], [0.094, Y(198)]], 0.012), cock: F = (x, y, z) => cross(skin, (a, b) => glass(Math.abs(a), b), 0.006)(x, y, z) > 0.14 - z ? cross(skin, (a, b) => glass(Math.abs(a), b), 0.006)(x, y, z) : 0.14 - z;
    const port: F = (x, y, z) => { let d = Infinity; for (const [px, w, h] of [[712, 13, 17], [762, 16, 16], [811, 16, 16], [858, 15, 15]]) { const a = (z - Z(px)) / (w * k), b = (y - Y(174)) / (h * k); d = Math.min(d, ((px === 712 ? Math.max(Math.abs(a), Math.abs(b)) * 0.55 + Math.hypot(a, b) * 0.5 : Math.hypot(a, b)) - 1) * 0.026); } return Math.max(skin(x, y, z), d, 0.05 - Math.abs(x)); };
    const strut = melt(0.01, slab([0, -0.2, 0.2], [0.028, 0.04, 0.02], 0.01), (x, y, z) => plate(Math.hypot(y + 0.235, z - 0.2) - 0.042, x, 0.02, 0.012));
    const pose = (f: F): F => turn((x, y, z) => f(x, y - C, z), [0, C, 0], -0.12, 0, 0), tilt = (y: number, z: number) => { const c = Math.cos(0.12), q = Math.sin(0.12), b = y - C; return [b * c - z * q, b * q + z * c]; };
    const box3 = (lo: P3, hi: P3) => ({ lo: [lo[0], lo[1] + C, lo[2]] as P3, hi: [hi[0], hi[1] + C, hi[2]] as P3 }), all = box3([-0.52, -0.33, -0.55], [0.52, 0.42, 0.5]);
    const plan = (x: number, y: number, z: number): [number, number] => [clamp(Math.abs(x) / 0.5, 0.002, 0.998), clamp((tilt(y, z)[1] + 0.55) / 0.8, 0.002, 0.998)];
    return figure({ body: { color: '#f7ecd9', rough: 0.36 }, wing: { color: '#ffffff', rough: 0.3, tex: 'wing' }, blue: { color: '#1656bd', rough: 0.3 }, gold: { color: '#ffb200', rough: 0.34 }, dark: { color: '#2c2a26', rough: 0.55 } }, {
      body: [{ f: pose(hull), ...all, cell: 0.012, tris: 3600, paint: (_x, y, z) => { const [h] = tilt(y, z); return tint(mix(0.86, 1.03, smooth(-0.19, 0.02, h)), mix(0.8, 1.03, smooth(-0.19, 0.02, h)), mix(0.72, 1.03, smooth(-0.19, 0.02, h))); } }],
      wing: [{ f: pose(mirror(wing)), ...all, cell: 0.01, tris: 2600, uv: plan }, { f: pose(mirror(tail)), ...all, cell: 0.009, tris: 1500, uv: plan }],
      blue: [{ f: pose(nose), ...box3([-0.1, -0.2, 0.25], [0.1, 0.1, 0.52]), tris: 700 }, { f: pose(cock), ...box3([-0.16, -0.05, 0.1], [0.16, 0.2, 0.46]), cell: 0.0045, tris: 1300, paint: (_x, y) => tint(mix(0.85, 1.9, smooth(0.54, 0.62, y)), mix(0.9, 1.7, smooth(0.54, 0.62, y)), 1.1) }, { f: pose(port), ...box3([-0.22, -0.02, -0.22], [0.22, 0.16, 0.26]), cell: 0.005, tris: 2000, paint: (_x, y) => tint(mix(0.8, 1.8, smooth(0.54, 0.62, y)), mix(0.9, 1.5, smooth(0.54, 0.62, y)), 1.1) }],
      gold: [{ soft: 0.005, f: pose(carve(fin, groove, 0.012)), ...box3([-0.08, -0.02, -0.55], [0.08, 0.4, -0.08]), cell: 0.007, tris: 1700 }, { f: pose(pods), ...box3([-0.35, -0.26, -0.1], [0.35, -0.02, 0.22]), cell: 0.008, tris: 2400 }],
      dark: [{ f: pose(strut), ...box3([-0.08, -0.32, 0.1], [0.08, -0.12, 0.3]), cell: 0.007, tris: 500 }],
    }, [...[1, -1].map(q => ({ g: at(new THREE.CircleGeometry(0.047, seg(22, 10)), 0, 0, 0).applyMatrix4(new THREE.Matrix4().makeTranslation(0, C, 0).multiply(new THREE.Matrix4().makeRotationX(-0.12)).multiply(new THREE.Matrix4().makeTranslation(0.24 * q, -0.135, 0.108))), m: 'dark' })), { g: turned([[0.1, -0.005], [0.06, 0.02], [0.032, 0.07], [0.026, 0.22], [0.045, 0.34]], 22), m: 'trim' }]);
  },
  kavun: () => {
    const R = 0.33, c: P3 = [0, 0.325, -0.07], mel: F = (x, y, z) => { const a = spin(x - c[0], z - c[2]), h = (y - c[1]) / R, rr = Math.hypot(x - c[0], (y - c[1]) * 1.02, z - c[2]), pole = smooth(1.05, 0.55, Math.abs(h)); return rr - R + 0.013 * (0.5 + 0.5 * Math.cos(a * 11)) ** 3 * smooth(1, 0.8, Math.abs(h)) * (pole ? 1 : 0.6) + 0.045 * Math.exp(-((Math.hypot(x - c[0], z - c[2]) / 0.07) ** 2)) * (h > 0 ? 1 : 0); };
    const stem = melt(0.03, sweep([[0, 0.6, -0.07], [0.005, 0.68, -0.07], [0.035, 0.735, -0.06], [0.09, 0.745, -0.045], [0.112, 0.722, -0.04]], [0.05, 0.032, 0.031, 0.034, 0.033], 18), ell([0, 0.6, -0.07], [0.06, 0.02, 0.06]));
    // Скибка: центр зрізу на верхньому краї, похилена назад.
    const q = 0.3, o: P3 = [0.055, 0.318, 0.285], lay = (f: F): F => turn((x, y, z) => f(x - o[0], y - o[1], z - o[2]), o, -0.3, 0.1, 0.06), dome = (e: number): F => ell([0, 0, 0], [q * e, q * e, q * 0.62 * e]);
    const rind = lay(cross(cross(dome(1), (_x, y) => y, 0.012), (_x, _y, z) => z, 0.012)), pulp = lay(cross(cross(dome(0.915), (_x, y) => y - 0.004, 0.012), (_x, _y, z) => z - 0.004, 0.01));
    const seeds = lay(union(...([[187, 263, -0.9], [213, 300, -0.35], [248, 275, -0.1], [273, 322, 0], [305, 274, 0.25], [330, 313, 0.45], [352, 282, 0.6], [370, 247, 1.0]] as const).map(([x, y, a]) => { const px = ((x - 275) / 178) * q * 0.95, py = ((212 - y) / 178) * q * 0.95 + 0.012; return turn(ell([px, py, 0.003], [0.013, 0.021, 0.008]), [px, py, 0.003], 0, 0, a); })));
    const inv = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.3, 0.1, 0.06)).invert(), local = (x: number, y: number, z: number) => new THREE.Vector3(x - o[0], y - o[1], z - o[2]).applyMatrix4(inv);
    const strip = (x: number, y: number, z: number): [number, number] => [spin(x, z) / tau + 0.5, clamp(0.5 + Math.asin(clamp(y / R, -1, 1)) / Math.PI, 0.005, 0.995)];
    return figure({ melon: { color: '#ffffff', rough: 0.34, tex: 'melon' }, rind: { color: '#2b7012', rough: 0.36 }, flesh: { color: '#ffffff', rough: 0.42, tex: 'flesh' }, stem: { color: '#6aa81c', rough: 0.45 }, seed: { color: '#2a120a', rough: 0.25 } }, {
      melon: [{ f: mel, lo: [-0.38, -0.04, -0.44], hi: [0.38, 0.7, 0.3], cell: 0.012, tris: 5600, soft: 0.006, wrap: true, uv: (x, y, z) => strip(x - c[0], y - c[1], z - c[2]) }],
      rind: [{ f: rind, lo: [-0.3, -0.03, 0], hi: [0.41, 0.42, 0.46], cell: 0.009, tris: 2200, paint: (x, y, z) => { const v = local(x, y, z), a = Math.atan2(v.y, v.x), t = smooth(-0.02, -0.035, v.z) * smooth(0.25, 0.6, Math.sin(a * 9 + Math.sin(v.z * 70) * 0.5) * 0.5 + 0.5); return [mix(1, 3.6, t), mix(1, 2.3, t), mix(1, 1.6, t)]; } }],
      flesh: [{ f: pulp, lo: [-0.3, -0.03, 0], hi: [0.41, 0.42, 0.46], cell: 0.008, tris: 2400, uv: (x, y, z) => { const v = local(x, y, z), e = 0.5 / (q * 0.915); return [clamp(0.5 + v.x * e, 0.004, 0.996), clamp(1 + v.y * e * 2, 0.004, 0.996)]; } }],
      stem: [{ f: stem, lo: [-0.1, 0.55, -0.17], hi: [0.17, 0.82, 0.03], tris: 1000, paint: (_x, y) => tint(mix(0.75, 1.25, smooth(0.6, 0.76, y))) }],
      seed: [{ f: seeds, lo: [-0.3, 0, 0.1], hi: [0.41, 0.42, 0.46], cell: 0.0055, tris: 900 }],
    });
  },
  lihtar: () => {
    const p: Part[] = [{ g: turned([[0.17, 0.08], [0.175, 0.095], [0.175, 0.13], [0.155, 0.15], [0.095, 0.16], [0.085, 0.19], [0.1, 0.205], [0.085, 0.225], [0.072, 0.24], [0.058, 0.38], [0.078, 0.39], [0.078, 0.42], [0.058, 0.43], [0.06, 0.53], [0.088, 0.55], [0.1, 0.58], [0, 0.58]], 28), m: 'iron' }];
    const six = (rt: number, rb: number, h: number) => new THREE.CylinderGeometry(rt, rb, h, 6, 1, false, Math.PI / 6);
    p.push({ g: at(six(0.215, 0.14, 0.3), 0, 0.75, 0), m: 'glow' }, { g: at(six(0.165, 0.155, 0.035), 0, 0.597, 0), m: 'iron' }, { g: at(six(0.285, 0.265, 0.04), 0, 0.915, 0), m: 'iron' }, { g: at(six(0.1, 0.27, 0.12), 0, 0.992, 0), m: 'iron' });
    p.push({ g: at(turned([[0.1, 0], [0.11, 0.012], [0.1, 0.03], [0.05, 0.04], [0.032, 0.055], [0.05, 0.075], [0.052, 0.1], [0.03, 0.13], [0, 0.138]], 20), 0, 1.045, 0), m: 'iron' });
    for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3 + Math.PI / 6; p.push({ g: tube([[0.146 * Math.sin(a), 0.6, 0.146 * Math.cos(a)], [0.222 * Math.sin(a), 0.905, 0.222 * Math.cos(a)]], 0.016, 2), m: 'iron' }); }
    for (const s of [1, -1]) p.push({ g: taper([[0.055 * s, 0.415, 0], [0.12 * s, 0.375, 0], [0.205 * s, 0.4, 0], [0.225 * s, 0.475, 0], [0.165 * s, 0.525, 0], [0.105 * s, 0.49, 0], [0.12 * s, 0.445, 0]], [0.02, 0.022, 0.022, 0.022, 0.02, 0.018, 0.02], 26), m: 'trim' });
    return { mats: { ...COMMON, iron: { color: '#ffffff', metal: 0.45, rough: 0.42, tex: 'iron' }, glow: { color: '#ffffff', rough: 0.35, tex: 'glass', glow: '#8a5200' } }, scene: union(stand, sweep([[0, 0.085, 0], [0, 0.12, 0]], [0.17, 0.16], 2), sweep([[0, 0.12, 0], [0, 0.58, 0]], [0.08, 0.06], 2), sweep([[0, 0.6, 0], [0, 0.85, 0]], [0.13, 0.17], 3), ell([0, 0.96, 0], [0.27, 0.05, 0.27])), parts: [...base(), ...p] };
  },
  glechyk: () => {
    const lip = (g: THREE.BufferGeometry) => { const P = g.attributes.position; for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), k = THREE.MathUtils.smoothstep(y, 0.74, 0.92) * Math.max(0, -x) ** 2; P.setX(i, x - k * 1.4); P.setY(i, y + k * 0.35); } return g; };
    return {
      mats: { ...COMMON, jug: { color: '#ffffff', rough: 0.34, tex: 'jug' }, clay: { color: '#a94d14', rough: 0.4, twoSided: true } }, scene: union(stand, melt(0.12, ell([0, 0.36, 0], [0.31, 0.26, 0.31]), sweep([[0, 0.5, 0], [0, 0.86, 0]], [0.2, 0.19], 3)), sweep([[0.185, 0.865, 0], [0.29, 0.935, 0], [0.4, 0.885, 0], [0.425, 0.745, 0], [0.37, 0.615, 0], [0.285, 0.545, 0]], [0.045, 0.045])),
      parts: [...base(), { g: lip(at(painted([[0.215, 0.05], [0.27, 0.12], [0.315, 0.24], [0.3, 0.38], [0.235, 0.52], [0.19, 0.62], [0.195, 0.74], [0.215, 0.8]], 52), 0, 0.085, 0)), m: 'jug' },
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
  const { parts, mats, fit = true, scene: raw = () => 1 } = MODELS[name](), doc = new Document().setLogger(quiet), buf = doc.createBuffer(), root = doc.createScene(name), node = doc.createNode(name), mesh = doc.createMesh(name);
  root.addChild(node.setMesh(mesh));
  let field: F = raw;
  if (fit) { // однаковий габарит: висота 1,0 або ширина 0,95
    const bb = new THREE.Box3(); parts.forEach(p => { p.g.computeBoundingBox(); bb.union(p.g.boundingBox!); });
    const k = Math.min(1 / bb.max.y, ({ litak: 1.2, kalyna: 1.12 }[name] ?? 0.95) / Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z));
    parts.forEach(p => p.g.scale(k, k, k)); field = (x, y, z) => raw(x / k, y / k, z / k) * k;
  }
  const f32 = (a: ArrayLike<number>) => Float32Array.from(a) as Float32Array<ArrayBuffer>;
  const lin = (c: string): [number, number, number, number] => { const x = new THREE.Color(c); return [x.r, x.g, x.b, 1]; };
  let tris = 0;
  for (const [m, def] of Object.entries(mats)) {
    const gs = parts.filter(p => p.m === m).map(p => { const g = p.g.index ? p.g.toNonIndexed() : p.g.clone(); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k); shade(g, field); return g; });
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
    mesh.addPrimitive(doc.createPrimitive().setMaterial(mat).setAttribute('POSITION', acc(g.attributes.position.array, 'VEC3')).setAttribute('NORMAL', acc(g.attributes.normal.array, 'VEC3')).setAttribute('TEXCOORD_0', acc(uv, 'VEC2')).setAttribute('COLOR_0', acc(g.attributes.color.array, 'VEC3')));
  }
  await doc.transform(weld(), dedup(), prune(), quantize());
  await new NodeIO().setLogger(quiet).registerExtensions([KHRMeshQuantization]).write(file, doc);
  return `${tris} трикутників, ${(statSync(file).size / 1024).toFixed(0)} КБ`;
}
const only = process.argv[2] ? process.argv[2].split(',') : null, OUT = process.argv[3] ?? 'assets/models';
mkdirSync(OUT, { recursive: true });
for (const name of Object.keys(MODELS)) {
  if (only && !only.includes(name)) continue;
  Q = 1; const a = await write(name, `${OUT}/${name}.glb`);
  Q = 0.42; const b = await write(name, `${OUT}/${name}.mobile.glb`);
  console.log(name.padEnd(12), a, '| мобільна:', b);
}
