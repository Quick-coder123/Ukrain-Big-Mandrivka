import type { BoardConfig, CellDef } from '@shared/types';
import { LOCATIONS, assetPrice, groupOf, money } from '@shared/config';
import map from '../../assets/board/ukraine.json';
import { CORNER, boardSize, slotOf } from './layout';

const INK = '#2f2015', GLAZE = '#fcf6e6', LINE = '#4a3322';
const TEXT = '"Sofia Sans Extra Condensed"', DISPLAY = 'Unbounded';
type Ctx = CanvasRenderingContext2D;

const images = new Map<string, Promise<HTMLImageElement | null>>();
function image(url: string): Promise<HTMLImageElement | null> {
  let p = images.get(url);
  if (!p) { p = new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = url; }); images.set(url, p); }
  return p;
}

/** Рядки з м'якими переносами; розмір зменшується, доки текст не вміститься. */
function fitText(c: Ctx, text: string, x: number, y: number, maxW: number, size: number, maxLines: number, color = INK, weight = 700): void {
  const parts = text.split(' ');
  let lines: string[] = [], px = size;
  for (; px > size * 0.5; px -= size * 0.04) {
    c.font = `${weight} ${px}px ${TEXT}`;
    lines = [''];
    for (const word of parts) {
      const plain = word.replace(/\u00ad/g, ''), cur = lines[lines.length - 1], next = cur ? `${cur} ${plain}` : plain;
      if (c.measureText(next).width <= maxW) { lines[lines.length - 1] = next; continue; }
      const [a, b] = word.split('\u00ad');
      if (b && c.measureText(plain).width > maxW) { if (cur) lines.push(`${a}-`); else lines[lines.length - 1] = `${a}-`; lines.push(b); } else if (cur) lines.push(plain); else lines[lines.length - 1] = plain;
    }
    if (lines.length <= maxLines && lines.every(l => c.measureText(l).width <= maxW)) break;
  }
  c.fillStyle = color; c.textAlign = 'center'; c.textBaseline = 'middle';
  const lh = px * 0.92;
  lines.forEach((l, i) => c.fillText(l, x, y + (i - (lines.length - 1) / 2) * lh));
}
function cover(c: Ctx, im: HTMLImageElement | null, x: number, y: number, w: number, h: number): void {
  if (!im) return;
  const k = Math.max(w / im.width, h / im.height), sw = w / k, sh = h / k;
  c.drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, x, y, w, h);
}
function diamondStrip(c: Ctx, x: number, y: number, w: number, s: number, a: string, b: string): void {
  const n = Math.floor(w / (s * 8)), step = w / n;
  for (let i = 0; i < n; i++) for (let u = -3; u <= 3; u++) for (let v = -3; v <= 3; v++) {
    const m = Math.abs(u) + Math.abs(v);
    if (m > 3 || m === 1) continue;
    c.fillStyle = m === 3 ? b : a;
    c.fillRect(x + (i + 0.5) * step + (u - 0.5) * s, y + (v - 0.5) * s, s * 0.9, s * 0.9);
  }
}

const TITLES: Partial<Record<CellDef['type'], string>> = { chance: 'Шанс', chest: 'Громадська скарбниця', parking: 'Безкоштовна стоянка', goToJail: 'До в\'язниці', jail: 'В\'язниця' };
export const cellTitle = (cell: CellDef): string => ('ref' in cell ? LOCATIONS[cell.ref].name : cell.type === 'tax' ? (cell.tax === 'city' ? 'Міський збір' : 'Податок на розкіш') : cell.type === 'start' ? 'Старт' : TITLES[cell.type]!);

function icon(c: Ctx, kind: string, x: number, y: number, s: number): void {
  c.save(); c.translate(x, y); c.scale(s / 100, s / 100); c.lineCap = c.lineJoin = 'round';
  const path = (d: string, f?: string, st?: string, w = 6) => { const p = new Path2D(d); if (f) { c.fillStyle = f; c.fill(p); } if (st) { c.strokeStyle = st; c.lineWidth = w; c.stroke(p); } };
  const disc = (cx: number, cy: number, r: number, f: string) => { c.fillStyle = f; c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fill(); };
  switch (kind) {
    case 'chance': // соняшник із запитанням
      for (let i = 0; i < 14; i++) { c.save(); c.rotate((i / 14) * Math.PI * 2); path('M0 -26 C13 -36 9 -50 0 -52 C-9 -50 -13 -36 0 -26Z', i % 2 ? '#f29a1f' : '#ffc53a'); c.restore(); }
      disc(0, 0, 28, '#8a3f12'); path('M-10 -8 C-10 -22 12 -22 11 -7 C10 3 0 2 0 11 M0 20 V20.500', undefined, '#ffe9b8', 7); break;
    case 'chest': // скриня
      path('M-44 -8 C-44 -40 44 -40 44 -8Z', '#1c5b9e'); path('M-44 -4 H44 V34 H-44Z', '#2f7fc4'); path('M-44 8 H44', undefined, '#bfe3f7', 5); path('M-28 -30 V34 M28 -30 V34', undefined, '#12406f', 6); disc(0, 6, 10, '#ffd84a'); path('M0 6 V14', undefined, '#12406f', 5); break;
    case 'city': path('M-46 34 V-2 H-22 V-26 H4 V-42 H26 V6 H46 V34Z', '#7a4a2a'); for (const [a, b] of [[-36, 8], [-12, -14], [-12, 6], [14, -28], [14, -8], [14, 12], [34, 18]]) { c.fillStyle = '#ffe08a'; c.fillRect(a - 4, b, 8, 9); } break;
    case 'luxury': path('M-40 -12 L-20 -36 H20 L40 -12 L0 38Z', '#58c2dd'); path('M-40 -12 H40 M-20 -36 L-14 -12 L0 38 L14 -12 L20 -36', undefined, '#1c6f8c', 4); break;
  }
  c.restore();
}

async function drawCell(c: Ctx, b: BoardConfig, i: number, u: number): Promise<void> {
  const s = slotOf(b, i), cell = b.cells[i], w = s.w * u, d = s.d * u;
  const art = 'ref' in cell ? await image(`./cards/places/${cell.ref}.svg`) : null;
  c.save();
  c.translate((s.x + boardSize(b) / 2) * u, (s.z + boardSize(b) / 2) * u);
  c.rotate(-s.rot);
  // Верхній ряд читається прямо: текст не догори дриґом, а смуга лишається біля центру.
  const flip = s.side === 2 && !s.corner;
  if (flip) c.rotate(Math.PI);
  const Y = (v: number, h = 0) => (flip ? -v - h : v); // від центру (−) до краю (+)
  c.fillStyle = GLAZE; c.fillRect(-w / 2, -d / 2, w, d);
  if (s.corner) corner(c, cell, w);
  else if ('ref' in cell) {
    const g = groupOf(cell.ref), band = g ? 0.27 * u : 0, info = LOCATIONS[cell.ref];
    if (g) {
      c.fillStyle = g.color; c.fillRect(-w / 2, Y(-d / 2, band), w, band);
      c.fillStyle = 'rgba(255,255,255,.22)'; c.fillRect(-w / 2, Y(-d / 2, band * 0.16), w, band * 0.16);
      c.fillStyle = LINE; c.fillRect(-w / 2, Y(-d / 2 + band, u * 0.018), w, u * 0.018);
    }
    const top = -d / 2 + band, nameH = (g ? 0.3 : 0.42) * u, priceH = 0.23 * u, artH = d - band - nameH - priceH;
    fitText(c, g ? info.short.replace(/\u00ad/g, '').replace(/ /g, '\u00a0') : info.short, 0, Y(top + nameH / 2 + 0.02 * u), w * 0.92, (g ? 0.235 : 0.215) * u, g ? 1 : 2);
    cover(c, art, -w / 2, Y(top + nameH, artH), w, artH);
    fitText(c, money(assetPrice(b, cell.ref)), 0, Y(d / 2 - priceH / 2 + 0.01 * u), w * 0.92, 0.2 * u, 1, INK, 800);
  } else {
    const kind = cell.type === 'tax' ? cell.tax : cell.type, tint = { chance: '#ffe2ab', chest: '#cfe9f8', city: '#eadcc2', luxury: '#d9f0f2' }[kind as 'chance'] ?? GLAZE;
    c.fillStyle = tint; c.fillRect(-w / 2, -d / 2, w, d);
    fitText(c, cellTitle(cell), 0, Y(-d / 2 + 0.27 * u), w * 0.9, 0.21 * u, 3);
    icon(c, kind, 0, Y(0.12 * u), 0.74 * u);
    if (cell.type === 'tax') fitText(c, money(b.taxes[cell.tax]), 0, Y(d / 2 - 0.12 * u), w * 0.92, 0.2 * u, 1, INK, 800);
  }
  c.strokeStyle = LINE; c.lineWidth = u * 0.022; c.strokeRect(-w / 2, -d / 2, w, d);
  c.restore();
}
function corner(c: Ctx, cell: CellDef, w: number): void {
  const p = new Path2D(), label = (t: string, y: number, size: number, col = INK) => fitText(c, t, 0, y, w * 0.92, size, 2, col, 800);
  if (cell.type === 'start') {
    const g = c.createLinearGradient(0, -w / 2, 0, w / 2); g.addColorStop(0, '#3f8fd2'); g.addColorStop(0.5, '#6bb0e6'); g.addColorStop(0.5, '#f7cf3c'); g.addColorStop(1, '#f2b705');
    c.fillStyle = g; c.fillRect(-w / 2, -w / 2, w, w);
    c.font = `800 ${w * 0.17}px ${DISPLAY}`; c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('СТАРТ', 0, -w * 0.24);
    p.moveTo(w * 0.36, w * 0.02); p.lineTo(-w * 0.14, w * 0.02); p.lineTo(-w * 0.14, -w * 0.09); p.lineTo(-w * 0.38, w * 0.09); p.lineTo(-w * 0.14, w * 0.27); p.lineTo(-w * 0.14, w * 0.16); p.lineTo(w * 0.36, w * 0.16); p.closePath();
    c.fillStyle = '#b4302a'; c.fill(p); label('+2 000 ₴', w * 0.38, w * 0.15);
  } else if (cell.type === 'jail') {
    c.fillStyle = '#e9dcc0'; c.fillRect(-w / 2, -w / 2, w, w);
    c.fillStyle = '#6d7f86'; c.fillRect(-w * 0.28, -w / 2, w * 0.78, w * 0.8); c.fillStyle = '#c7d4d6'; c.fillRect(-w * 0.2, -w * 0.42, w * 0.62, w * 0.58);
    c.fillStyle = '#3b4a50'; for (let i = 0; i < 6; i++) c.fillRect(-w * 0.18 + i * w * 0.112, -w * 0.42, w * 0.03, w * 0.58);
    c.fillRect(-w * 0.2, -w * 0.16, w * 0.62, w * 0.035);
    label('В\'язниця', w * 0.235, w * 0.12, '#fff');
    label('Лише відвідини', w * 0.4, w * 0.13);
  } else if (cell.type === 'parking') {
    c.fillStyle = '#d5e8cf'; c.fillRect(-w / 2, -w / 2, w, w); c.fillStyle = '#2f6fae'; c.beginPath(); c.roundRect(-w * 0.24, -w * 0.3, w * 0.48, w * 0.48, w * 0.07); c.fill();
    c.font = `800 ${w * 0.34}px ${DISPLAY}`; c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('P', w * 0.01, -w * 0.045); label('Безкоштовна', -w * 0.39, w * 0.14); label('стоянка', w * 0.31, w * 0.16);
  } else {
    c.fillStyle = '#f3c9a8'; c.fillRect(-w / 2, -w / 2, w, w); label('Прямуйте', -w * 0.36, w * 0.15);
    c.lineWidth = w * 0.055; c.strokeStyle = '#3b4a50'; for (const s of [-1, 1]) { c.beginPath(); c.arc(s * w * 0.17, 0, w * 0.13, 0, 7); c.stroke(); }
    c.lineWidth = w * 0.035; c.beginPath(); c.moveTo(-w * 0.05, 0); c.lineTo(w * 0.05, 0); c.stroke(); label('до в\'язниці', w * 0.32, w * 0.16);
  }
}

function centre(c: Ctx, b: BoardConfig, u: number): void {
  const S = boardSize(b) * u, a = CORNER * u, n = S - 2 * a;
  c.save(); c.translate(a, a);
  const g = c.createRadialGradient(n / 2, n / 2, n * 0.1, n / 2, n / 2, n * 0.75); g.addColorStop(0, '#2c8a78'); g.addColorStop(1, '#1b5f55');
  c.fillStyle = g; c.fillRect(0, 0, n, n);
  // Хвилі кахлю
  c.strokeStyle = 'rgba(255,255,255,.055)'; c.lineWidth = n * 0.004;
  for (let y = 0; y < 22; y++) { c.beginPath(); for (let x = 0; x <= 40; x++) c.lineTo((x / 40) * n, (y / 21) * n + Math.sin(x * 0.8 + y) * n * 0.008); c.stroke(); }
  // Рамка з вишивкою
  const m = n * 0.035; c.strokeStyle = '#f0c75a'; c.lineWidth = n * 0.004; c.strokeRect(m, m, n - 2 * m, n - 2 * m);
  for (let k = 0; k < 4; k++) { c.save(); c.translate(n / 2, n / 2); c.rotate((k * Math.PI) / 2); diamondStrip(c, -n / 2 + m * 1.9, -n / 2 + m * 1.9, n - m * 3.8, n * 0.0042, '#fbf3dc', '#f0b92a'); c.restore(); }
  // Карта
  const mw = n * 0.8, k = mw / map.width, ox = (n - mw) / 2, oy = n * 0.245;
  const land = new Path2D();
  for (const r of map.rings) { r.forEach(([x, y], i) => (i ? land.lineTo(ox + x * k, oy + y * k) : land.moveTo(ox + x * k, oy + y * k))); land.closePath(); }
  c.save(); c.shadowColor = 'rgba(5,40,34,.55)'; c.shadowBlur = n * 0.02; c.shadowOffsetY = n * 0.012; c.fillStyle = '#a8741d'; c.fill(land); c.restore();
  c.save(); c.clip(land);
  const f = c.createLinearGradient(0, oy, 0, oy + map.height * k);
  [[0, '#7fae5b'], [0.3, '#a9c063'], [0.55, '#e6c553'], [0.8, '#f2cd55'], [1, '#d9b04a']].forEach(([p, col]) => f.addColorStop(p as number, col as string));
  c.fillStyle = f; c.fillRect(0, oy - 5, n, map.height * k + 10);
  c.strokeStyle = 'rgba(120,80,10,.16)'; c.lineWidth = n * 0.0025; for (let i = 0; i < 46; i++) { c.beginPath(); c.moveTo(ox + mw * 0.3 + i * mw * 0.018, oy + map.height * k); c.quadraticCurveTo(ox + mw * 0.4 + i * mw * 0.016, oy + map.height * k * 0.7, ox + mw * 0.3 + i * mw * 0.018, oy + map.height * k * 0.45); c.stroke(); }
  const peak = (x: number, y: number, s: number) => { const X = ox + x * k, Y = oy + y * k, q = s * k; c.fillStyle = '#5f8f6b'; c.beginPath(); c.moveTo(X - q, Y); c.lineTo(X, Y - q * 1.3); c.lineTo(X + q, Y); c.fill(); c.fillStyle = '#47755a'; c.beginPath(); c.moveTo(X, Y - q * 1.3); c.lineTo(X + q, Y); c.lineTo(X + q * 0.2, Y); c.fill(); c.fillStyle = '#fff'; c.beginPath(); c.moveTo(X - q * 0.3, Y - q * 0.9); c.lineTo(X, Y - q * 1.3); c.lineTo(X + q * 0.3, Y - q * 0.9); c.lineTo(X, Y - q * 0.75); c.fill(); };
  [[62, 300, 17], [92, 318, 21], [122, 338, 24], [152, 356, 19], [104, 346, 15], [668, 636, 13], [690, 628, 14]].forEach(([x, y, s]) => peak(x, y, s));
  c.lineCap = c.lineJoin = 'round'; c.strokeStyle = '#3f9ad6'; c.lineWidth = n * 0.0105; c.beginPath(); map.dnipro.forEach(([x, y], i) => (i ? c.lineTo(ox + x * k, oy + y * k) : c.moveTo(ox + x * k, oy + y * k))); c.stroke(); c.strokeStyle = '#8fd0f2'; c.lineWidth = n * 0.004; c.stroke();
  c.restore();
  c.strokeStyle = '#fff3cf'; c.lineWidth = n * 0.0042; c.stroke(land);
  const show: [keyof typeof map.cities, string, CanvasTextAlign][] = [['kyiv', 'Київ', 'right'], ['lviv', 'Львів', 'left'], ['odesa', 'Одеса', 'right'], ['kharkiv', 'Харків', 'right'], ['dnipro', 'Дніпро', 'left'], ['simferopol', 'Сімферополь', 'left'], ['donetsk', 'Донецьк', 'right'], ['luhansk', 'Луганськ', 'right'], ['chernihiv', 'Чернігів', 'left'], ['vinnytsia', 'Вінниця', 'left'], ['uzhhorod', 'Ужгород', 'left'], ['zaporizhzhia', 'Запоріжжя', 'right']];
  for (const [id, name, al] of show) {
    const [x, y] = map.cities[id], X = ox + x * k, Y = oy + y * k, cap = id === 'kyiv', r = n * (cap ? 0.0095 : 0.0062);
    c.fillStyle = '#fff'; c.beginPath(); c.arc(X, Y, r * 1.5, 0, 7); c.fill(); c.fillStyle = cap ? '#c8232c' : '#4a3322'; c.beginPath(); c.arc(X, Y, r, 0, 7); c.fill();
    c.font = `${cap ? 800 : 700} ${n * (cap ? 0.034 : 0.026)}px ${TEXT}`; c.textAlign = al; c.textBaseline = 'middle'; c.lineWidth = n * 0.006; c.strokeStyle = 'rgba(255,248,224,.85)'; const tx = X + (al === 'left' ? 1 : -1) * n * 0.015; c.strokeText(name, tx, Y); c.fillStyle = INK; c.fillText(name, tx, Y);
  }
  // Назва
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#ffe08a'; c.font = `800 ${n * 0.083}px ${DISPLAY}`; c.fillText('УКРАЇНА', n / 2, n * 0.128); c.fillStyle = '#fbf3dc'; c.font = `500 ${n * 0.032}px ${DISPLAY}`; c.fillText('ВЕЛИКА МАНДРІВКА', n / 2, n * 0.195);
  c.restore();
}

/** Малює все поле однією текстурою: один виклик відмальовування замість десятків. */
export async function paintBoard(b: BoardConfig, px: number): Promise<HTMLCanvasElement> {
  await Promise.all([`700 40px ${TEXT}`, `800 40px ${TEXT}`, `800 40px ${DISPLAY}`, `500 40px ${DISPLAY}`].map(f => document.fonts.load(f, 'Україна ₴ 0123').catch(() => [])));
  const cv = document.createElement('canvas'); cv.width = cv.height = px;
  const c = cv.getContext('2d')!, u = px / boardSize(b);
  c.imageSmoothingQuality = 'high';
  await Promise.all(b.cells.map(x => ('ref' in x ? image(`./cards/places/${x.ref}.svg`) : null)));
  centre(c, b, u);
  for (let i = 0; i < b.cells.length; i++) await drawCell(c, b, i, u);
  return cv;
}
