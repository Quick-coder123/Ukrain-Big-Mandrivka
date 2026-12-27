/** Генерує авторські ілюстрації (SVG) локацій і карток та іконки застосунку. */
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { EVENTS, PLACES } from './art/scenes';
import { CARD_LIST, LOCATIONS } from '../shared/config';

const wrap = (b: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="800" height="600">${b.replace(/(\d+\.\d{2})\d+/g, '$1')}</svg>`;
mkdirSync('assets/cards/places', { recursive: true });
mkdirSync('assets/cards/events', { recursive: true });
mkdirSync('assets/icons', { recursive: true });
for (const id of Object.keys(LOCATIONS)) { if (!PLACES[id]) throw new Error(`Немає ілюстрації: ${id}`); writeFileSync(`assets/cards/places/${id}.svg`, wrap(PLACES[id]())); }
for (const { id } of CARD_LIST) { if (!EVENTS[id]) throw new Error(`Немає ілюстрації: ${id}`); writeFileSync(`assets/cards/events/${id}.svg`, wrap(EVENTS[id]())); }

/* Іконка: дорога між полями під сонцем у ромбі клітинки. */
const icon = (pad: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="${pad ? 0 : 112}" fill="#174f45"/>
<g transform="translate(256 256) scale(${pad ? 0.8 : 1}) translate(-256 -256)"><rect x="92" y="92" width="328" height="328" rx="58" fill="#f6efdc"/><rect x="112" y="112" width="288" height="288" rx="42" fill="#3f8fd2"/>
<circle cx="256" cy="222" r="56" fill="#ffd84a"/><path d="M112 262 C180 226 250 292 400 244 V358 A42 42 0 0 1 358 400 H154 A42 42 0 0 1 112 358Z" fill="#f2b705"/><path d="M262 268 C232 302 300 318 262 350 C240 370 214 380 206 400 H312 C318 372 352 356 330 328 C314 306 290 292 284 266Z" fill="#f6efdc"/>
<g fill="#c8402c"><rect x="244" y="60" width="24" height="24"/><rect x="220" y="60" width="16" height="16"/><rect x="276" y="60" width="16" height="16"/><rect x="244" y="428" width="24" height="24"/><rect x="220" y="436" width="16" height="16"/><rect x="276" y="436" width="16" height="16"/></g></g></svg>`;
writeFileSync('assets/icons/icon.svg', icon(0));
for (const s of [180, 192, 512, 1024]) await sharp(Buffer.from(icon(0)), { density: 200 }).resize(s, s).png().toFile(`assets/icons/icon-${s}.png`);
await sharp(Buffer.from(icon(1)), { density: 200 }).resize(512, 512).png().toFile('assets/icons/maskable-512.png');
console.log('Ілюстрації:', Object.keys(LOCATIONS).length + CARD_LIST.length);
