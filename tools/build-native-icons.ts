/** Іконки та заставки для Android та iOS з єдиного джерела — assets/icons. */
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const BG = '#123f33', ICON = 'assets/icons/icon-1024.png', MASK = 'assets/icons/maskable-512.png';
const files = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : p.endsWith('.png') ? [p] : []; });
for (const f of [...files('mobile/android/app/src/main/res'), ...files('mobile/ios/App/App/Assets.xcassets')]) {
  const { width: w = 0, height: h = 0 } = await sharp(f).metadata();
  let out: Buffer;
  if (/splash/i.test(f)) { const s = Math.round(Math.min(w, h) * 0.34); out = await sharp({ create: { width: w, height: h, channels: 3, background: BG } }).composite([{ input: await sharp(ICON).resize(s, s).toBuffer() }]).png().toBuffer(); }
  else if (/foreground/.test(f)) out = await sharp(MASK).resize(w, h).png().toBuffer();
  else if (/round/.test(f)) out = await sharp(MASK).resize(w, h).composite([{ input: Buffer.from(`<svg width="${w}" height="${h}"><circle cx="${w / 2}" cy="${h / 2}" r="${w / 2}"/></svg>`), blend: 'dest-in' }]).png().toBuffer();
  else if (/AppIcon/.test(f)) out = await sharp(MASK).resize(w, h).flatten({ background: BG }).png().toBuffer(); // iOS не приймає прозорість
  else out = await sharp(ICON).resize(w, h).png().toBuffer();
  writeFileSync(f, out);
}
writeFileSync('mobile/android/app/src/main/res/values/ic_launcher_background.xml', `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BG}</color>\n</resources>\n`);
