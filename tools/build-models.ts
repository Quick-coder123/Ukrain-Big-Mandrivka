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
const star8 = (x: number, y: number, r: number, c: string) => rep(8, i => `<path d="M${x} ${y} l${-r * 0.22} ${-r * 0.55} L${x} ${y - r} l${r * 0.22} ${r * 0.45}Z" fill="${c}" transform="rotate(${i * 45} ${x} ${y})"/>`);
const flower = (x: number, y: number, r: number, c: string, mid = '#f2b705') => rep(6, i => `<ellipse cx="${x}" cy="${y - r * 0.6}" rx="${r * 0.3}" ry="${r * 0.48}" fill="${c}" transform="rotate(${i * 60} ${x} ${y})"/>`) + `<circle cx="${x}" cy="${y}" r="${r * 0.26}" fill="${mid}"/>`;
const TEX: Record<string, string> = {
  wood: svg(256, 256, `<rect width="256" height="256" fill="#a87444"/>${rep(26, i => `<path d="M0 ${i * 10} C60 ${i * 10 + 6} 120 ${i * 10 - 7} 256 ${i * 10 + 3}" stroke="${i % 3 ? '#8f5f34' : '#bb8752'}" stroke-width="${1.5 + (i % 4)}" fill="none"/>`)}`),
  gold: svg(128, 128, `<rect width="128" height="128" fill="#f0bb33"/>${rep(60, i => `<circle cx="${(i * 47) % 128}" cy="${(i * 29) % 128}" r="${2 + (i % 4)}" fill="${i % 2 ? '#f7cc55' : '#e0a820'}" opacity=".5"/>`)}`),
  leaf: svg(128, 128, `<rect width="128" height="128" fill="#3f8a45"/><path d="M64 0 V128 M64 30 L20 10 M64 30 L108 10 M64 64 L10 40 M64 64 L118 40 M64 98 L14 74 M64 98 L114 74" stroke="#2c6a33" stroke-width="4" fill="none"/>`),
  berry: svg(64, 64, `<rect width="64" height="64" fill="#cf1f2b"/><circle cx="20" cy="16" r="9" fill="#f0545a"/><rect y="52" width="64" height="12" fill="#5a1015"/>`),
  egg: svg(1024, 512, `<rect width="1024" height="512" fill="#7a1420"/><rect y="0" width="1024" height="96" fill="#1c1414"/><rect y="416" width="1024" height="96" fill="#1c1414"/>
    <rect y="96" width="1024" height="12" fill="#f6c437"/><rect y="404" width="1024" height="12" fill="#f6c437"/><rect y="186" width="1024" height="140" fill="#f7efdc"/><rect y="180" width="1024" height="8" fill="#f6c437"/><rect y="324" width="1024" height="8" fill="#f6c437"/>
    ${rep(8, i => star8(64 + i * 128, 256, 62, i % 2 ? '#c8232c' : '#1f6f5c') + `<circle cx="${64 + i * 128}" cy="256" r="11" fill="#f6c437"/><path d="M${i * 128} 206 l14 50 -14 50 -14 -50Z" fill="#1c1414"/>`)}
    ${rep(32, i => `<path d="M${i * 32} 178 l16 -44 16 44Z" fill="${i % 2 ? '#f6c437' : '#f7efdc'}"/><path d="M${i * 32} 334 l16 44 16 -44Z" fill="${i % 2 ? '#f6c437' : '#f7efdc'}"/>`)}${rep(16, i => `<circle cx="${32 + i * 64}" cy="62" r="13" fill="#c8232c"/><circle cx="${32 + i * 64}" cy="450" r="13" fill="#c8232c"/><circle cx="${32 + i * 64}" cy="62" r="5" fill="#f6c437"/><circle cx="${32 + i * 64}" cy="450" r="5" fill="#f6c437"/>`)}`),
  shirt: svg(256, 256, `<rect width="256" height="256" fill="#fbf7ec"/>${rep(16, j => `<path d="M128 ${j * 16} l9 8 -9 8 -9 -8Z M64 ${j * 16} l7 8 -7 8 -7 -8Z M192 ${j * 16} l7 8 -7 8 -7 -8Z" fill="${j % 2 ? '#c8232c' : '#1c1414'}"/>`)}`),
  pants: svg(128, 128, `<rect width="128" height="128" fill="#b3202a"/>${rep(8, i => `<rect x="${i * 16}" width="5" height="128" fill="#941722"/>`)}`),
  plane: svg(512, 128, `<rect width="512" height="128" fill="#fdfaf2"/><rect y="0" width="512" height="128" fill="#fdfaf2"/>${rep(2, k => `<rect y="${k * 64 + 20}" width="512" height="9" fill="${k ? '#f2b705' : '#2f6fde'}"/>`)}${rep(22, i => `<circle cx="${60 + i * 18}" cy="10" r="4.500" fill="#33506b"/><circle cx="${60 + i * 18}" cy="74" r="4.500" fill="#33506b"/>`)}`),
  melon: svg(1024, 256, `<rect width="1024" height="256" fill="#3f9448"/>${rep(12, i => `<path d="M${i * 85 + 20} 0 ${rep(8, j => `L${i * 85 + 20 + (j % 2 ? 20 : 4)} ${(j + 1) * 32}`)} L${i * 85 + 52} 256 ${rep(8, j => `L${i * 85 + 52 + (j % 2 ? -8 : 12)} ${256 - (j + 1) * 32}`)}Z" fill="#1c5429"/>`)}`),
  flesh: svg(256, 256, `<rect width="256" height="256" fill="#2f7a3d"/><circle cx="128" cy="128" r="120" fill="#f3f1d0"/><circle cx="128" cy="128" r="111" fill="#e8434a"/><circle cx="128" cy="128" r="60" fill="#f0585c"/>${rep(16, i => `<ellipse cx="${128 + 82 * Math.cos(i * 0.3927)}" cy="${128 + 82 * Math.sin(i * 0.3927)}" rx="5" ry="8" fill="#2b1a12" transform="rotate(${i * 22.5 + 90} ${128 + 82 * Math.cos(i * 0.3927)} ${128 + 82 * Math.sin(i * 0.3927)})"/>`)}`),
  iron: svg(128, 128, `<rect width="128" height="128" fill="#26383c"/>${rep(50, i => `<circle cx="${(i * 53) % 128}" cy="${(i * 31) % 128}" r="${1 + (i % 3)}" fill="${i % 2 ? '#31474c' : '#1c2b2e'}"/>`)}`),
  jug: svg(1024, 512, `<rect width="1024" height="512" fill="#f3e7c9"/><rect y="0" width="1024" height="70" fill="#2f7d4f"/><rect y="440" width="1024" height="72" fill="#7a4524"/><rect y="70" width="1024" height="10" fill="#7a4524"/><rect y="424" width="1024" height="10" fill="#e0a526"/><rect y="150" width="1024" height="8" fill="#7a4524"/><rect y="364" width="1024" height="8" fill="#7a4524"/>
    ${rep(8, i => flower(64 + i * 128, 258, 58, i % 2 ? '#c8532a' : '#2f7d4f') + `<path d="M${i * 128} 330 C${i * 128 - 34} 290 ${i * 128 - 20} 220 ${i * 128} 186 C${i * 128 + 20} 220 ${i * 128 + 34} 290 ${i * 128} 330Z" fill="#e0a526"/><path d="M${i * 128} 322 V200" stroke="#7a4524" stroke-width="5"/>`)}${rep(32, i => `<path d="M${i * 32} 150 q16 -40 32 0" stroke="#2f7d4f" stroke-width="7" fill="none"/><circle cx="${16 + i * 32}" cy="396" r="9" fill="${i % 2 ? '#c8532a' : '#2f7d4f'}"/>`)}`),
  thatch: svg(256, 256, `<rect width="256" height="256" fill="#d3a043"/>${rep(90, i => `<path d="M${(i * 37) % 256} ${(i * 61) % 256} v${20 + (i % 5) * 9}" stroke="${i % 2 ? '#b27f28' : '#e8be66'}" stroke-width="3"/>`)}`),
  wall: svg(256, 256, `<rect width="256" height="256" fill="#fbf6e8"/><rect y="214" width="256" height="42" fill="#2f6fa8"/><rect x="26" y="78" width="62" height="70" fill="#2f6fa8"/><rect x="33" y="85" width="48" height="56" fill="#9fd4ee"/><path d="M57 85 v56 M33 113 h48" stroke="#fff" stroke-width="5"/><rect x="168" y="78" width="62" height="70" fill="#2f6fa8"/><rect x="175" y="85" width="48" height="56" fill="#9fd4ee"/><path d="M199 85 v56 M175 113 h48" stroke="#fff" stroke-width="5"/><rect x="104" y="92" width="48" height="122" fill="#c8532a"/><circle cx="143" cy="156" r="4" fill="#f2b705"/>${flower(57, 180, 18, '#c8232c')}${flower(199, 180, 18, '#c8232c')}`),
  hotel: svg(256, 384, `<rect width="256" height="384" fill="#e9c9a0"/><rect y="0" width="256" height="16" fill="#b34a30"/>${rep(4, j => `<rect y="${88 + j * 78}" width="256" height="7" fill="#c98f5a"/>${rep(4, i => `<rect x="${20 + i * 58}" y="${32 + j * 78}" width="40" height="48" fill="#fff6dd"/><rect x="${25 + i * 58}" y="${37 + j * 78}" width="30" height="38" fill="${(i + j) % 3 ? '#ffd97a' : '#5f8fae'}"/>`)}`)}<rect x="98" y="330" width="60" height="54" fill="#5a2f1a"/><rect x="104" y="336" width="22" height="48" fill="#9fd4ee"/><rect x="130" y="336" width="22" height="48" fill="#9fd4ee"/>`),
  tiles: svg(128, 128, `<rect width="128" height="128" fill="#b8402c"/>${rep(8, j => rep(9, i => `<path d="M${i * 16 - (j % 2) * 8} ${j * 16} a8 9 0 0 0 16 0" fill="none" stroke="#8f2d1e" stroke-width="3"/>`))}`),
  ivory: svg(128, 128, `<rect width="128" height="128" fill="#fbf4e2"/>${rep(12, i => `<path d="M0 ${i * 11} C40 ${i * 11 + 5} 90 ${i * 11 - 5} 128 ${i * 11 + 2}" stroke="#f1e6cc" stroke-width="3" fill="none"/>`)}`),
  azure: svg(128, 128, `<rect width="128" height="128" fill="#1f5fbf"/>${rep(12, i => `<path d="M0 ${i * 11} C40 ${i * 11 + 5} 90 ${i * 11 - 5} 128 ${i * 11 + 2}" stroke="#2a6fd2" stroke-width="3" fill="none"/>`)}`),
};

/* ---------- Моделі ---------- */
/** Точена основа; матеріал base гра фарбує в колір гравця. */
const base = (r = 0.36): Part[] => [{ g: turned([[0, 0], [r, 0], [r, 0.035], [r * 0.93, 0.07], [r * 0.8, 0.085], [0, 0.085]], 48), m: 'base' }, { g: at(new THREE.TorusGeometry(r * 0.86, 0.012, seg(8, 4), seg(48, 16)), 0, 0.083, 0, Math.PI / 2), m: 'trim' }];
const COMMON: Record<string, Mat> = { base: { color: '#ffffff', rough: 0.45, tex: 'wood' }, trim: { color: '#ffffff', metal: 0.85, rough: 0.3, tex: 'gold' } };

function ribbon(pts: [number, number][], w: number): THREE.Shape {
  const c = pts.length > 2 ? new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[1], 0)), false, 'centripetal').getPoints(seg(24, 10)) : pts.map(p => new THREE.Vector3(p[0], p[1], 0));
  const l: THREE.Vector2[] = [], r: THREE.Vector2[] = [];
  c.forEach((p, i) => { const a = c[Math.max(0, i - 1)], b = c[Math.min(c.length - 1, i + 1)], d = b.clone().sub(a).normalize(); l.push(V(p.x - d.y * w / 2, p.y + d.x * w / 2)); r.push(V(p.x + d.y * w / 2, p.y - d.x * w / 2)); });
  return new THREE.Shape([...l, ...r.reverse()]);
}
const MODELS: Record<string, () => Model> = {
  tryzub: () => {
    const shapes: THREE.Shape[] = [];
    const blade = new THREE.Shape(); blade.moveTo(0, 160); blade.bezierCurveTo(4, 150, 11, 140, 11, 124); blade.bezierCurveTo(11, 108, 5, 98, 4.5, 78); blade.lineTo(-4.5, 78); blade.bezierCurveTo(-5, 98, -11, 108, -11, 124); blade.bezierCurveTo(-11, 140, -4, 150, 0, 160); shapes.push(blade);
    const foot = new THREE.Shape(); foot.moveTo(-10, 28); foot.lineTo(0, 2); foot.lineTo(10, 28); foot.closePath(); shapes.push(foot);
    for (const s of [1, -1]) {
      const wing = new THREE.Shape(); wing.moveTo(-50 * s, 152); wing.bezierCurveTo(-37 * s, 142, -28 * s, 126, -28 * s, 104); wing.lineTo(-28 * s, 96); wing.lineTo(-50 * s, 96); wing.closePath(); shapes.push(wing);
      shapes.push(ribbon([[-46.2 * s, 100], [-46.2 * s, 26]], 7.6), ribbon([[-50 * s, 29.8], [0, 29.8]], 7.6), ribbon([[-46 * s, 62], [-28 * s, 62]], 7.6), ribbon([[-31.8 * s, 100], [-31.8 * s, 58]], 7.6),
        ribbon([[0, 84], [-5 * s, 74], [-15 * s, 63], [-18 * s, 50], [-11 * s, 38], [0, 26]], 7.6), ribbon([[-31.8 * s, 62], [-26 * s, 50], [-14 * s, 45], [0, 45]], 7));
    }
    return { mats: { ...COMMON, gold: { color: '#ffffff', metal: 0.9, rough: 0.28, tex: 'gold' } }, parts: [...base(), ...shapes.map(s => ({ g: at(extrude(s, 13, 1.6), 0, 0.075, 0, 0, 0, 0, 0.0057), m: 'gold' }))] };
  },
  kalyna: () => {
    const p: Part[] = [], g = ball(0.082, 16);
    let k = 0;
    for (const [y, r, n] of [[0.2, 0.2, 9], [0.32, 0.25, 11], [0.44, 0.22, 9], [0.55, 0.13, 6], [0.3, 0.09, 4], [0.61, 0, 1]]) for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + y * 9; p.push({ g: at(g, r * Math.cos(a), y + 0.018 * Math.sin(k++ * 2.3), r * Math.sin(a), Math.PI + 0.5 * Math.sin(a), 0, 0.5 * Math.cos(a)), m: 'berry' }); }
    const lf = new THREE.Shape(); lf.moveTo(0, 0); lf.bezierCurveTo(0.12, 0.02, 0.1, 0.1, 0.19, 0.13); lf.bezierCurveTo(0.12, 0.17, 0.12, 0.2, 0.13, 0.27); lf.bezierCurveTo(0.06, 0.25, 0.04, 0.3, 0, 0.38); lf.bezierCurveTo(-0.04, 0.3, -0.06, 0.25, -0.13, 0.27); lf.bezierCurveTo(-0.12, 0.2, -0.12, 0.17, -0.19, 0.13); lf.bezierCurveTo(-0.1, 0.1, -0.12, 0.02, 0, 0);
    const leaf = extrude(lf, 0.008, 0.006);
    for (let i = 0; i < 3; i++) { const a = (i * Math.PI * 2) / 3 + 0.4; p.push({ g: at(at(leaf, 0, 0, 0, 1.15, 0, 0, 1.05), 0.03 * Math.sin(a), 0.68, 0.03 * Math.cos(a), 0, a), m: 'leaf' }); }
    p.push({ g: tube([[0, 0.05, 0], [0.02, 0.4, 0], [0, 0.7, 0], [0.05, 0.92, 0.02]], 0.022), m: 'wood' });
    return { mats: { ...COMMON, berry: { color: '#ffffff', rough: 0.18, tex: 'berry' }, leaf: { color: '#ffffff', rough: 0.6, tex: 'leaf', twoSided: true }, wood: { color: '#ffffff', rough: 0.8, tex: 'wood' } }, parts: [...base(), ...p] };
  },
  pysanka: () => {
    const pts: [number, number][] = []; const n = seg(36, 14);
    for (let i = 0; i <= n; i++) { const t = (i / n) * Math.PI, y = -Math.cos(t); pts.push([Math.max(0, 0.29 * Math.sin(t) * (1 - 0.13 * y)), 0.55 + 0.4 * y]); }
    return { mats: { ...COMMON, egg: { color: '#ffffff', rough: 0.22, tex: 'egg' } }, parts: [...base(), { g: new THREE.LatheGeometry(pts.map(p => V(...p)), seg(56, 18)), m: 'egg' }, { g: turned([[0.1, 0.08], [0.14, 0.09], [0.1, 0.13], [0.15, 0.2], [0.19, 0.245], [0.17, 0.25], [0.08, 0.17]], 36), m: 'trim' }] };
  },
  kozak: () => {
    const leg = lathe([[0.05, 0], [0.06, 0.02], [0.11, 0.08], [0.135, 0.17], [0.11, 0.27], [0.06, 0.33]], 24), p: Part[] = [];
    for (const s of [1, -1]) {
      p.push({ g: at(leg, 0.095 * s, 0.13, 0), m: 'pants' }, { g: at(ball(0.07, 16), 0.1 * s, 0.115, 0.045, 0, 0, 0, [0.85, 0.65, 1.45]), m: 'boot' });
      p.push({ g: tube(s > 0 ? [[0.15, 0.66, 0], [0.25, 0.56, 0.03], [0.2, 0.44, 0.12]] : [[-0.15, 0.66, 0], [-0.27, 0.56, 0.02], [-0.18, 0.45, 0.1]], 0.05), m: 'shirt' }, { g: at(ball(0.047, 12), 0.2 * s, 0.44, 0.13), m: 'skin' });
      p.push({ g: tube([[0.006 * s, 0.805, 0.118], [0.05 * s, 0.8, 0.12], [0.075 * s, 0.755, 0.1], [0.07 * s, 0.7, 0.1]], 0.014), m: 'hair' }, { g: at(ball(0.014, 8), 0.04 * s, 0.865, 0.112), m: 'hair' });
    }
    p.push({ g: at(lathe([[0.12, 0], [0.165, 0.05], [0.17, 0.16], [0.15, 0.27], [0.06, 0.32]], 28), 0, 0.42, 0), m: 'shirt' }, { g: at(new THREE.CylinderGeometry(0.17, 0.165, 0.075, seg(28, 12)), 0, 0.455, 0), m: 'sash' }, { g: at(box(0.05, 0.16, 0.02), 0.09, 0.38, 0.165, -0.1, 0, 0.12), m: 'sash' });
    p.push({ g: at(ball(0.125, 26), 0, 0.84, 0), m: 'skin' }, { g: at(ball(0.026, 10), 0, 0.835, 0.127), m: 'skin' });
    p.push({ g: tube([[0, 0.955, 0.01], [0.03, 1.0, 0.03], [0.1, 0.99, 0.06], [0.145, 0.91, 0.07], [0.15, 0.82, 0.06]], 0.021), m: 'hair' });
    p.push({ g: tube([[-0.19, 0.5, 0.15], [-0.24, 0.36, 0.1], [-0.27, 0.22, 0.0], [-0.26, 0.12, -0.12]], 0.014), m: 'trim' }, { g: at(ball(0.03, 10), -0.18, 0.53, 0.16), m: 'trim' });
    return { mats: { ...COMMON, pants: { color: '#ffffff', rough: 0.75, tex: 'pants' }, shirt: { color: '#ffffff', rough: 0.8, tex: 'shirt' }, skin: { color: '#f0c196', rough: 0.6 }, hair: { color: '#2b1d16', rough: 0.7 }, boot: { color: '#3a2418', rough: 0.4 }, sash: { color: '#2f7d4f', rough: 0.7 } }, parts: [...base(), ...p] };
  },
  litak: () => {
    const p: Part[] = [], T = 0.68;
    const body = at(lathe([[0, -0.5], [0.045, -0.44], [0.085, -0.28], [0.095, 0], [0.095, 0.26], [0.075, 0.4], [0, 0.5]], 28), 0, T, 0, Math.PI / 2, 0, 0);
    p.push({ g: body, m: 'body' });
    const wing = new THREE.Shape([V(0, 0.13), V(0.5, -0.1), V(0.5, -0.17), V(0, -0.1)]);
    const fin = new THREE.Shape([V(0, 0.06), V(0.2, -0.05), V(0.2, -0.1), V(0, -0.08)]);
    for (const s of [1, -1]) {
      p.push({ g: at(extrude(wing, 0.018, 0.006), 0.03 * s, T - 0.01, 0, Math.PI / 2, 0, 0, [s, 1, 1]), m: 'blue' }, { g: at(extrude(fin, 0.012, 0.004), 0.02 * s, T + 0.03, -0.4, Math.PI / 2, 0, 0, [s, 1, 1]), m: 'blue' });
      for (const x of [0.17, 0.31]) p.push({ g: at(new THREE.CapsuleGeometry(0.034, 0.09, seg(5, 2), seg(14, 7)), x * s, T - 0.055, 0.07 - x * 0.35, Math.PI / 2), m: 'gold' });
    }
    p.push({ g: at(extrude(new THREE.Shape([V(-0.1, 0), V(0.08, 0), V(-0.04, 0.22), V(-0.11, 0.22)]), 0.014, 0.005), 0, T + 0.05, -0.37, 0, -Math.PI / 2, 0), m: 'gold' });
    p.push({ g: at(ball(0.06, 14), 0, T + 0.052, 0.36, 0, 0, 0, [0.9, 0.5, 1]), m: 'glass' }, { g: turned([[0.05, 0.08], [0.02, 0.14], [0.018, 0.55], [0.035, 0.6]], 16), m: 'trim' });
    for (const x of p) if (x.m === 'blue' || x.m === 'body' || x.m === 'gold' || x.m === 'glass') x.g.applyMatrix4(new THREE.Matrix4().makeTranslation(0, T, 0).multiply(new THREE.Matrix4().makeRotationX(-0.2)).multiply(new THREE.Matrix4().makeTranslation(0, -T, 0)));
    const fixed = p.map(x => (x.m === 'blue' ? { ...x, g: x.g } : x));
    return { mats: { ...COMMON, body: { color: '#ffffff', rough: 0.3, tex: 'plane' }, blue: { color: '#2f6fde', rough: 0.35, twoSided: true }, gold: { color: '#f2b705', rough: 0.35, metal: 0.2 }, glass: { color: '#24455e', rough: 0.1 } }, parts: [...base(), ...fixed] };
  },
  kavun: () => {
    const r = 0.36, cy = 0.44, cut = Math.PI * 0.42, n = seg(44, 16);
    const shell = new THREE.SphereGeometry(r, n, seg(26, 10), cut, Math.PI * 2 - cut), p: Part[] = [{ g: at(shell, 0, cy, 0, 0, 0.95, 0), m: 'melon' }];
    for (const a of [0, cut]) p.push({ g: at(at(new THREE.CircleGeometry(r * 0.995, n, -Math.PI / 2, Math.PI), 0, 0, 0, 0, Math.PI + a, 0), 0, cy, 0, 0, 0.95, 0), m: 'flesh' });
    p.push({ g: tube([[0, cy + r - 0.01, 0], [0.02, cy + r + 0.06, 0], [0.08, cy + r + 0.09, 0.02], [0.1, cy + r + 0.05, 0.05]], 0.016), m: 'stem' });
    return { mats: { ...COMMON, melon: { color: '#ffffff', rough: 0.35, tex: 'melon' }, flesh: { color: '#ffffff', rough: 0.5, tex: 'flesh', twoSided: true }, stem: { color: '#6b7a35', rough: 0.8 } }, parts: [...base(), ...p] };
  },
  lihtar: () => {
    const p: Part[] = [{ g: turned([[0.17, 0.08], [0.17, 0.12], [0.1, 0.16], [0.07, 0.24], [0.045, 0.28], [0.04, 0.5], [0.06, 0.52], [0.04, 0.54], [0.035, 0.62], [0.09, 0.66], [0.09, 0.68], [0, 0.68]], 24), m: 'iron' }];
    const four = (rt: number, rb: number, h: number) => new THREE.CylinderGeometry(rt, rb, h, 4, 1, false, Math.PI / 4);
    p.push({ g: at(four(0.165, 0.11, 0.24), 0, 0.8, 0), m: 'glow' }, { g: at(four(0.03, 0.22, 0.12), 0, 0.98, 0), m: 'iron' }, { g: at(ball(0.032, 12), 0, 1.06, 0), m: 'trim' }, { g: at(four(0.19, 0.18, 0.02), 0, 0.92, 0), m: 'iron' });
    for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2 + Math.PI / 4; p.push({ g: tube([[0.11 * Math.cos(a), 0.68, 0.11 * Math.sin(a)], [0.168 * Math.cos(a), 0.92, 0.168 * Math.sin(a)]], 0.011, 2), m: 'iron' }); }
    for (const s of [1, -1]) p.push({ g: tube([[0.04 * s, 0.46, 0], [0.16 * s, 0.46, 0], [0.18 * s, 0.55, 0], [0.11 * s, 0.57, 0], [0.12 * s, 0.51, 0]], 0.013), m: 'trim' });
    return { mats: { ...COMMON, iron: { color: '#ffffff', metal: 0.55, rough: 0.45, tex: 'iron' }, glow: { color: '#ffe6a0', rough: 0.3, glow: '#ffc348' } }, parts: [...base(), ...p] };
  },
  glechyk: () => ({
    mats: { ...COMMON, jug: { color: '#ffffff', rough: 0.25, tex: 'jug', twoSided: true }, clay: { color: '#7a4524', rough: 0.5 } },
    parts: [...base(), { g: at(lathe([[0.15, 0], [0.2, 0.05], [0.29, 0.2], [0.28, 0.36], [0.19, 0.5], [0.125, 0.6], [0.125, 0.7], [0.175, 0.8], [0.165, 0.8], [0.11, 0.7]], 48), 0, 0.085, 0), m: 'jug' }, { g: tube([[0.14, 0.82, 0], [0.27, 0.82, 0], [0.36, 0.7, 0], [0.34, 0.54, 0], [0.25, 0.45, 0]], 0.03), m: 'clay' }],
  }),
  house: () => {
    const roof = new THREE.CylinderGeometry(0.16, 0.74, 0.42, 4, seg(3, 1), false, Math.PI / 4);
    return { fit: false, mats: { wall: { color: '#ffffff', rough: 0.85, tex: 'wall' }, thatch: { color: '#ffffff', rough: 0.95, tex: 'thatch' }, clay: { color: '#efe4cc', rough: 0.9 } }, parts: [{ g: at(box(0.84, 0.5, 0.7), 0, 0.25, 0), m: 'wall' }, { g: at(roof, 0, 0.69, 0, 0, 0, 0, [1.02, 1, 0.88]), m: 'thatch' }, { g: at(box(0.12, 0.28, 0.12), 0.22, 0.88, 0.05), m: 'clay' }] };
  },
  hotel: () => ({
    fit: false, mats: { front: { color: '#ffffff', rough: 0.7, tex: 'hotel' }, tiles: { color: '#ffffff', rough: 0.6, tex: 'tiles' }, trim: COMMON.trim, stone: { color: '#d8c7a4', rough: 0.9 } },
    parts: [{ g: at(box(1.3, 1.2, 0.8), 0, 0.66, 0), m: 'front' }, { g: at(box(1.42, 0.08, 0.92), 0, 0.04, 0), m: 'stone' }, { g: at(box(1.4, 0.07, 0.9), 0, 1.28, 0), m: 'stone' },
      { g: at(new THREE.CylinderGeometry(0.42, 1, 0.34, 4, 1, false, Math.PI / 4), 0, 1.48, 0, 0, 0, 0, [0.96, 1, 0.6]), m: 'tiles' },
      ...[-0.58, 0.58].flatMap(x => [{ g: at(new THREE.CylinderGeometry(0.17, 0.17, 1.42, seg(16, 8)), x, 0.75, 0.3), m: 'stone' }, { g: at(new THREE.ConeGeometry(0.23, 0.4, seg(16, 8)), x, 1.64, 0.3), m: 'tiles' }, { g: at(ball(0.045, 10), x, 1.86, 0.3), m: 'trim' }])],
  }),
};
/** Грані: +Y 1, −Y 6, +X 3, −X 4, +Z 2, −Z 5 (протилежні в сумі дають 7). */
function dice(tex: string, pip: string): Model {
  const d = 0.23, at2: Record<number, [number, number][]> = { 1: [[0, 0]], 2: [[-d, -d], [d, d]], 3: [[-d, -d], [0, 0], [d, d]], 4: [[-d, -d], [d, -d], [-d, d], [d, d]], 5: [[-d, -d], [d, -d], [0, 0], [-d, d], [d, d]], 6: [[-d, -d], [d, -d], [-d, 0], [d, 0], [-d, d], [d, d]] };
  const faces: [number, THREE.Euler][] = [[1, new THREE.Euler(-Math.PI / 2, 0, 0)], [6, new THREE.Euler(Math.PI / 2, 0, 0)], [3, new THREE.Euler(0, Math.PI / 2, 0)], [4, new THREE.Euler(0, -Math.PI / 2, 0)], [2, new THREE.Euler()], [5, new THREE.Euler(0, Math.PI, 0)]];
  const p: Part[] = [{ g: new RoundedBoxGeometry(1, 1, 1, seg(5, 2), 0.13), m: 'body' }];
  for (const [n, e] of faces) for (const [x, y] of at2[n]) p.push({ g: at(ball(n === 1 ? 0.13 : 0.092, 16), x, y, 0.5, 0, 0, 0, [1, 1, 0.12]).applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(e)), m: 'pip' });
  return { fit: false, mats: { body: { color: '#ffffff', rough: 0.25, tex }, pip: { color: pip, rough: 0.35 } }, parts: p };
}
MODELS['dice-ivory'] = () => dice('ivory', '#a3202a');
MODELS['dice-azure'] = () => dice('azure', '#ffd84a');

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
