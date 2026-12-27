/** Контур України (разом із Кримом) із суспільного надбання Natural Earth. Дані 10m віддають Крим іншій державі, тому полігони об'єднуються. */
import { readFileSync, writeFileSync } from 'node:fs';
import { feature, merge } from 'topojson-client';
const w = JSON.parse(readFileSync('node_modules/world-atlas/countries-10m.json','utf8'));
const gs = w.objects.countries.geometries;
const ua = gs.find((g:any)=>g.id==='804'), ru = gs.find((g:any)=>g.id==='643');
const inBox=(ring:any[])=>ring.every(([x,y])=>x>32.3&&x<36.8&&y>44.2&&y<46.4);
const f:any = feature(w, ru), idx:number[]=[];
f.geometry.coordinates.forEach((p:any,i:number)=>{ if(inBox(p[0])) idx.push(i); });
console.log('parts of RU in Crimea box', idx.map(i=>[i,f.geometry.coordinates[i][0].length]));
const fu:any=feature(w,ua); console.log('UA polys', fu.geometry.type, (fu.geometry.type==='Polygon'?[fu.geometry.coordinates]:fu.geometry.coordinates).map((p:any)=>[p[0].length, Math.min(...p[0].map((c:any)=>c[1])).toFixed(2)]));
const crimea = { type:'MultiPolygon', arcs: idx.map(i=>ru.arcs[i]) };
const m:any = merge(w, [ua, crimea] as any);
console.log('merged', m.coordinates.map((p:any)=>[p.length,p[0].length]));
const k=Math.cos(48.5*Math.PI/180), all=m.coordinates.flatMap((p:any)=>p[0]);
const x0=Math.min(...all.map((c:any)=>c[0])),x1=Math.max(...all.map((c:any)=>c[0])),y1=Math.max(...all.map((c:any)=>c[1])),y0=Math.min(...all.map((c:any)=>c[1]));
const S=1000/((x1-x0)*k); const P=([x,y]:number[])=>[(x-x0)*k*S,(y1-y)*S];
// спрощення Дугласа—Пекера
const dp=(p:number[][],e:number):number[][]=>{if(p.length<3)return p;const[a]=p,b=p[p.length-1];let mi=0,md=0;for(let i=1;i<p.length-1;i++){const dx=b[0]-a[0],dy=b[1]-a[1],L=Math.hypot(dx,dy)||1e-9;const d=(a[0]===b[0]&&a[1]===b[1])?Math.hypot(p[i][0]-a[0],p[i][1]-a[1]):Math.abs(dy*p[i][0]-dx*p[i][1]+b[0]*a[1]-b[1]*a[0])/L;if(d>md){md=d;mi=i}}return md>e?[...dp(p.slice(0,mi+1),e).slice(0,-1),...dp(p.slice(mi),e)]:[a,b]};
const rings=m.coordinates.map((p:any)=>dp(p[0].map(P),1.1)).filter((r:any)=>r.length>8);
const cities:any={chernihiv:[31.29,51.49],poltava:[34.55,49.59],sumy:[34.8,50.91],rivne:[26.25,50.62],ternopil:[25.59,49.55],cherkasy:[32.06,49.44],vinnytsia:[28.47,49.23],zhytomyr:[28.66,50.25],mykolaiv:[31.99,46.97],kherson:[32.61,46.64],zaporizhzhia:[35.14,47.84],khmelnytskyi:[26.99,49.42],chernivtsi:[25.94,48.29],kamianets:[26.58,48.68],frankivsk:[24.71,48.92],uzhhorod:[22.29,48.62],lutsk:[25.33,50.75],dnipro:[35.04,48.46],kharkiv:[36.23,49.99],odesa:[30.72,46.48],lviv:[24.03,49.84],kyiv:[30.52,50.45],bukovel:[24.42,48.36],simferopol:[34.1,44.95],donetsk:[37.8,48.0],luhansk:[39.3,48.57]};
const dn=[[30.55,51.4],[30.5,50.9],[30.56,50.4],[31.0,49.95],[31.5,49.7],[32.1,49.45],[32.9,49.1],[33.5,49.0],[34.3,48.65],[35.05,48.45],[35.15,47.9],[34.6,47.5],[34.2,47.45],[33.4,46.8],[32.6,46.6],[32.2,46.5]];
const r=(a:number[])=>a.map(v=>+v.toFixed(1));
writeFileSync('assets/board/ukraine.json',JSON.stringify({width:1000,height:+((y1-y0)*S).toFixed(1),rings:rings.map((q:any)=>q.map(r)),cities:Object.fromEntries(Object.entries(cities).map(([n,c]:any)=>[n,r(P(c))])),dnipro:dn.map(c=>r(P(c)))}));


