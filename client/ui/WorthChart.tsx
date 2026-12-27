import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { GameView, PlayerId } from '@shared/types';
import { BOARDS, money } from '@shared/config';
import { PLAYER_COLORS } from '@shared/constants';
import { worthOf } from '@server/economy/worth';

/** Темніші кроки кольорів гравців: перевірені на контраст і розрізнення при порушеннях кольоросприйняття. */
const LINE: Record<string, string> = Object.fromEntries(['#d9481f', '#1f8a70', '#2f6fde', '#b8860b', '#8e44ad', '#0a8fa3', '#d6336c', '#8a5200'].map((c, i) => [PLAYER_COLORS[i], c]));
export const lineColor = (c: string): string => LINE[c] ?? c;
const short = (n: number) => (n >= 1000 ? `${(n / 1000).toLocaleString('uk', { maximumFractionDigits: 1 })} тис.` : `${n}`);

/** Капітал гравців за ходами. */
export function WorthChart({ view: v, only }: { view: GameView; only: PlayerId[] }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(600), [at, setAt] = useState<number | null>(null), H = 240, L = 58, R = 12, T = 10, B = 26;
  useLayoutEffect(() => { const o = new ResizeObserver(e => setW(Math.max(260, e[0].contentRect.width))); o.observe(box.current!); return () => o.disconnect(); }, []);
  const pts = useMemo(() => { const now = { turn: v.turn, worth: Object.fromEntries(v.players.map(p => [p.id, worthOf(v, BOARDS[v.options.boardId], p.id).total])) }; const h = v.history.filter(x => x.turn < v.turn); return [...h, now]; }, [v]);
  const people = v.players.filter(p => only.includes(p.id));
  const max = Math.max(1000, ...pts.flatMap(p => people.map(q => p.worth[q.id] ?? 0))), unit = 10 ** Math.floor(Math.log10(max / 3)), step = [1, 2, 5, 10].map(k => k * unit).find(s => max / s <= 5)!, top = Math.ceil(max / step) * step;
  const t0 = pts[0].turn, t1 = Math.max(t0 + 1, pts[pts.length - 1].turn), x = (t: number) => L + ((t - t0) / (t1 - t0)) * (w - L - R), y = (n: number) => T + (1 - n / top) * (H - T - B);
  const cur = at !== null ? pts[Math.min(at, pts.length - 1)] : null;
  const move = (cx: number) => { const r = box.current!.getBoundingClientRect(), t = t0 + ((cx - r.left - L) / (w - L - R)) * (t1 - t0); let best = 0; pts.forEach((p, i) => { if (Math.abs(p.turn - t) < Math.abs(pts[best].turn - t)) best = i; }); setAt(best); };
  if (pts.length < 2) return <p className="empty">Графік з'явиться після перших ходів.</p>;
  return (
    <figure className="chart">
      <figcaption>Капітал за ходами</figcaption>
      {people.length > 1 && <ul className="legend">{people.map(p => <li key={p.id}><i style={{ background: lineColor(p.color) }} />{p.name}</li>)}</ul>}
      <div ref={box} className="chart-box" tabIndex={0} aria-label="Графік капіталу; стрілки вибирають хід" onPointerMove={e => move(e.clientX)} onPointerDown={e => move(e.clientX)} onPointerLeave={() => setAt(null)}
        onKeyDown={e => { const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (d) { e.preventDefault(); setAt(a => Math.max(0, Math.min(pts.length - 1, (a ?? pts.length - 1) + d))); } }}>
        <svg width={w} height={H} role="img" aria-label="Лінії капіталу кожного гравця">
          {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step).map(n => <g key={n}><line x1={L} x2={w - R} y1={y(n)} y2={y(n)} className="grid" /><text x={L - 8} y={y(n) + 4} textAnchor="end">{short(n)}</text></g>)}
          <text x={L} y={H - 6}>хід {t0}</text><text x={w - R} y={H - 6} textAnchor="end">хід {t1}</text>
          {cur && <line x1={x(cur.turn)} x2={x(cur.turn)} y1={T} y2={H - B} className="cross" />}
          {people.map(p => <path key={p.id} d={pts.map((q, i) => `${i ? 'L' : 'M'}${x(q.turn).toFixed(1)} ${y(q.worth[p.id] ?? 0).toFixed(1)}`).join('')} fill="none" stroke={lineColor(p.color)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
          {people.map(p => { const q = cur ?? pts[pts.length - 1]; return <circle key={p.id} cx={x(q.turn)} cy={y(q.worth[p.id] ?? 0)} r={4.5} fill={lineColor(p.color)} className="ring" />; })}
        </svg>
        {cur && <div className="tip" style={{ left: Math.min(Math.max(x(cur.turn) + 12, 0), w - 190), top: 8 }}><b>Хід {cur.turn}</b>{[...people].sort((a, b) => (cur.worth[b.id] ?? 0) - (cur.worth[a.id] ?? 0)).map(p => <span key={p.id}><i style={{ background: lineColor(p.color) }} />{p.name}<em>{money(cur.worth[p.id] ?? 0)}</em></span>)}</div>}
      </div>
    </figure>
  );
}
