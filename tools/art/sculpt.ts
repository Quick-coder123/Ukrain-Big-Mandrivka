/** Ліплення: поля відстаней → гладка сітка. Форми зливаються, як глина, а затінення заглибин лягає в колір вершин. */
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';

export type F = (x: number, y: number, z: number) => number;
export type P3 = [number, number, number];
const { hypot, max, min, abs } = Math;
export const clamp = (v: number, a = 0, b = 1): number => max(a, min(b, v));
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number): number => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/* ---------- Форми ---------- */
export const ell = (c: P3, r: P3): F => (x, y, z) => { const a = (x - c[0]) / r[0], b = (y - c[1]) / r[1], d = (z - c[2]) / r[2], k = hypot(a, b, d), g = hypot(a / r[0], b / r[1], d / r[2]); return g < 1e-6 ? -min(...r) : (k * (k - 1)) / g; };
export const orb = (c: P3, r: number): F => (x, y, z) => hypot(x - c[0], y - c[1], z - c[2]) - r;
/** Паличка з різною товщиною кінців. */
const cone = (a: P3, b: P3, ra: number, rb: number): F => {
  const d: P3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1e-9;
  return (x, y, z) => { const px = x - a[0], py = y - a[1], pz = z - a[2], t = clamp((px * d[0] + py * d[1] + pz * d[2]) / l2); return hypot(px - d[0] * t, py - d[1] * t, pz - d[2] * t) - mix(ra, rb, t); };
};
/** Пагін крізь точки зі змінною товщиною. */
export function sweep(pts: P3[], radii: number[], n = 44): F {
  const c = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'centripetal').getPoints(n), r = (i: number) => { const f = (i / n) * (radii.length - 1), k = min(radii.length - 2, Math.floor(f)); return mix(radii[k], radii[k + 1], smooth(0, 1, f - k)); };
  return union(...c.slice(1).map((p, i) => cone(c[i].toArray() as P3, p.toArray() as P3, r(i), r(i + 1))));
}
export const slab = (c: P3, h: P3, r: number): F => (x, y, z) => { const a = abs(x - c[0]) - h[0] + r, b = abs(y - c[1]) - h[1] + r, d = abs(z - c[2]) - h[2] + r; return hypot(max(a, 0), max(b, 0), max(d, 0)) + min(max(a, b, d), 0) - r; };
/** Відстань до багатокутника на площині. */
export const poly = (q: [number, number][]) => (x: number, y: number): number => {
  let d = Infinity, s = 1;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const [ax, ay] = q[i], [bx, by] = q[j], ex = bx - ax, ey = by - ay, wx = x - ax, wy = y - ay, t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey)); d = min(d, hypot(wx - ex * t, wy - ey * t));
    const a = y >= ay, b = y < by, c = ex * wy > ey * wx; if ((a && b && c) || (!a && !b && !c)) s = -s;
  }
  return s * d;
};
/** Плита за плоским контуром: d2 — відстань у площині, t — відстань від серединної поверхні. */
export const plate = (d2: number, t: number, half: number, r: number): number => { const a = d2 + r, b = abs(t) - half + r; return hypot(max(a, 0), max(b, 0)) + min(max(a, b), 0) - r; };

/* ---------- Дії ---------- */
export const union = (...f: F[]): F => (x, y, z) => { let d = Infinity; for (const g of f) d = min(d, g(x, y, z)); return d; };
const smin = (a: number, b: number, k: number) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - (h * h * k) / 4; };
export const melt = (k: number, ...f: F[]): F => (x, y, z) => { let d = f[0](x, y, z); for (let i = 1; i < f.length; i++) d = smin(d, f[i](x, y, z), k); return d; };
export const carve = (a: F, b: F, k = 0.01): F => (x, y, z) => -smin(-a(x, y, z), b(x, y, z), k);
export const cross = (a: F, b: F, k = 0.004): F => (x, y, z) => -smin(-a(x, y, z), -b(x, y, z), k);
export const grow = (a: F, r: number): F => (x, y, z) => a(x, y, z) - r;
/** Поворот форми навколо точки: кути Ейлера XYZ. */
export function turn(f: F, c: P3, rx: number, ry: number, rz: number): F {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).invert().elements;
  return (x, y, z) => { const a = x - c[0], b = y - c[1], d = z - c[2]; return f(m[0] * a + m[4] * b + m[8] * d + c[0], m[1] * a + m[5] * b + m[9] * d + c[1], m[2] * a + m[6] * b + m[10] * d + c[2]); };
}
export const mirror = (f: F): F => (x, y, z) => f(abs(x), y, z);

/* ---------- Сітка ---------- */
export interface Clay {
  f: F; lo: P3; hi: P3; cell?: number; tris: number; /** Крок для нормалі: більший — м'якші грані. */ soft?: number;
  /** Множник кольору в точці. */ paint?: (x: number, y: number, z: number, n: P3) => P3;
  uv?: (x: number, y: number, z: number, n: P3) => [number, number]; /** u замикається по колу. */ wrap?: boolean;
}
export const gradient = (f: F, x: number, y: number, z: number, e = 0.003): P3 => { const a = f(x + e, y, z) - f(x - e, y, z), b = f(x, y + e, z) - f(x, y - e, z), c = f(x, y, z + e) - f(x, y, z - e), l = hypot(a, b, c) || 1; return [a / l, b / l, c / l]; };
await MeshoptSimplifier.ready;
export function mesh(c: Clay, Q: number): THREE.BufferGeometry {
  const h = (c.cell ?? 0.008) * (Q < 1 ? 1.5 : 1), n = c.lo.map((v, i) => Math.ceil((c.hi[i] - v) / h) + 1), [nx, ny, nz] = n, val = new Float32Array(nx * ny * nz), at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) val[at(i, j, k)] = c.f(c.lo[0] + i * h, c.lo[1] + j * h, c.lo[2] + k * h);
  const id = new Int32Array(nx * ny * nz).fill(-1), pos: number[] = [], idx: number[] = [], E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const v: number[] = []; let neg = 0; for (let q = 0; q < 8; q++) { const w = val[at(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))]; v.push(w); if (w < 0) neg++; }
    if (!neg || neg === 8) continue;
    let sx = 0, sy = 0, sz = 0, m = 0;
    for (const [a, b] of E) if (v[a] < 0 !== v[b] < 0) { const t = v[a] / (v[a] - v[b]); sx += mix(a & 1, b & 1, t); sy += mix((a >> 1) & 1, (b >> 1) & 1, t); sz += mix(a >> 2, b >> 2, t); m++; }
    id[at(i, j, k)] = pos.length / 3; pos.push(c.lo[0] + (i + sx / m) * h, c.lo[1] + (j + sy / m) * h, c.lo[2] + (k + sz / m) * h);
  }
  const quad = (a: number, b: number, d: number, e: number, flip: boolean) => { if (min(a, b, d, e) < 0) throw new Error('Форма виходить за межі сітки'); if (flip) idx.push(a, d, b, a, e, d); else idx.push(a, b, d, a, d, e); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = val[at(i, j, k)] < 0;
    if (s !== val[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !s);
    if (s !== val[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], !s);
    if (s !== val[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !s);
  }
  if (!idx.length) throw new Error('Порожня форма');
  const src = Float32Array.from(pos), project = (v: number[]) => { for (let r = 0; r < 3; r++) { const d = clamp(c.f(v[0], v[1], v[2]), -h, h), g = gradient(c.f, v[0], v[1], v[2]); v[0] -= g[0] * d; v[1] -= g[1] * d; v[2] -= g[2] * d; } };
  for (let i = 0; i < src.length; i += 3) { const v = [src[i], src[i + 1], src[i + 2]]; project(v); src.set(v, i); }
  const [out] = MeshoptSimplifier.simplify(Uint32Array.from(idx), src, 3, Math.round(c.tris * (Q < 1 ? 0.24 : 1)) * 3, Q < 1 ? 0.02 : 0.0015);
  const T: number[] = [], N: number[] = [], U: number[] = [], C: number[] = [];
  for (let t = 0; t < out.length; t += 3) {
    const us: number[][] = [];
    for (let q = 0; q < 3; q++) {
      const i = out[t + q] * 3, x = src[i], y = src[i + 1], z = src[i + 2], g = gradient(c.f, x, y, z, c.soft); T.push(x, y, z); N.push(...g); us.push(c.uv ? c.uv(x, y, z, g) : [0.5, 0.5]); C.push(...(c.paint ? c.paint(x, y, z, g) : [1, 1, 1]));
    }
    if (c.wrap && max(us[0][0], us[1][0], us[2][0]) - min(us[0][0], us[1][0], us[2][0]) > 0.5) for (const u of us) if (u[0] < 0.5) u[0] += 1;
    U.push(...us.flat());
  }
  const g = new THREE.BufferGeometry(); for (const [k, a, s] of [['position', T, 3], ['normal', N, 3], ['uv', U, 2], ['color', C, 3]] as const) g.setAttribute(k, new THREE.Float32BufferAttribute(a, s));
  return g;
}
/** М'яке затінення щілин: скільки місця над поверхнею займають сусідні форми. */
export function shade(g: THREE.BufferGeometry, scene: F, power = 1): void {
  const P = g.attributes.position, N = g.attributes.normal;
  if (!g.attributes.color) g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(P.count * 3).fill(1), 3));
  const C = g.attributes.color;
  for (let i = 0; i < P.count; i++) {
    let o = 0, w = 1, sum = 0;
    for (const h of [0.012, 0.028, 0.05, 0.08, 0.12]) { o += w * clamp((h - scene(P.getX(i) + N.getX(i) * h, P.getY(i) + N.getY(i) * h, P.getZ(i) + N.getZ(i) * h)) / h); sum += w; w *= 0.8; }
    const a = clamp(1 - (o / sum) * 0.95 * power, 0.12, 1); // тінь тепла: синій гасне швидше за червоний
    C.setXYZ(i, C.getX(i) * a ** 0.85, C.getY(i) * a ** 1.1, C.getZ(i) * a ** 1.2);
  }
}
export const tau = Math.PI * 2, spin = (x: number, z: number): number => Math.atan2(x, z);
