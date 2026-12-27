import { useEffect, useMemo, useRef, useState } from 'react';
import type { PlayerId, TxKind } from '@shared/types';
import { BOARDS, LOCATIONS, cellRef, money } from '@shared/config';
import { ownedBy } from '@server/rules/queries';
import { worthOf } from '@server/economy/worth';
import { PropertyCard } from '@client/cards/PropertyCard';
import { cellTitle } from '@client/board/boardTexture';
import { KIND_TEXT, eventText, nameOf, refName } from '@client/game/text';
import { game, useGame } from '@client/game/store';
import { online } from '@client/game/online';
import { Btn, Money, Sheet, TokenImg } from '@client/components/ui';
import { AssetRow } from './Manage';
import { WorthChart } from './WorthChart';
import { buildingsText, levelName, useTable, visibleEvent } from './table';

export function AssetDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { v, board, viewer, legal: L } = useTable(), open = useGame(s => s.open), a = v.assets[id];
  return <Sheet title={LOCATIONS[id].name} size="s" bare onClose={onClose}><PropertyCard board={board} refId={id} view={v} />
    <div className="card-foot">{a.owner && a.owner === viewer && (L.build.includes(id) || L.sell.includes(id)) && <Btn kind="main" icon="hammer" onClick={() => open({ type: 'manage', tab: 'build' })}>Будівлі{a.level ? `: ${buildingsText(a.level)}` : ''}</Btn>}{a.owner === viewer && viewer && (L.mortgage.includes(id) || L.unmortgage.includes(id)) && <Btn icon="lock" onClick={() => open({ type: 'manage', tab: 'mortgage' })}>Застава</Btn>}{a.owner && a.owner !== viewer && L.trade && <Btn icon="swap" onClick={() => open({ type: 'trade', to: a.owner! })}>Запропонувати угоду</Btn>}<Btn onClick={onClose}>Закрити</Btn></div></Sheet>;
}
export function CellDialog({ index, onClose }: { index: number; onClose: () => void }) {
  const { v, board } = useTable(), c = board.cells[index], here = v.players.filter(p => !p.bankrupt && p.pos === index);
  const text: Record<string, string> = {
    start: `За кожне проходження або зупинку банк виплачує ${money(board.startBonus)}.`, parking: 'Нейтральна клітинка: без виплат і штрафів.', goToJail: 'Гравець одразу прямує до в\'язниці й не отримує винагороди за Старт.',
    jail: `Вихід: штраф ${money(board.jailFine)}, картка «Квиток на волю» або дубль. На кидок є ${board.jailMaxTries} спроби. Хто просто зупинився тут — відвідувач.`,
    chance: 'Візьміть верхню картку колоди «Шанс».', chest: 'Візьміть верхню картку колоди «Громадська скарбниця».', tax: c.type === 'tax' ? `Сплатіть банку ${money(board.taxes[c.tax])}.` : '',
  };
  return <Sheet title={cellTitle(c)} size="s" onClose={onClose}><p>{text[c.type]}</p>{here.length > 0 && <p className="note">Зараз тут: {here.map(p => p.name + (p.inJail ? ' (ув\'язнення)' : '')).join(', ')}</p>}</Sheet>;
}
export function openCell(i: number): void { const v = game().view; if (!v) return; const r = cellRef(BOARDS[v.options.boardId].cells[i]); game().open(r ? { type: 'asset', ref: r } : { type: 'cell', index: i }); }

export function PlayerDialog({ id, onClose }: { id: PlayerId; onClose: () => void }) {
  const t = useTable(), { v, board, player, sees, viewer, legal } = t, p = player(id), w = worthOf(v, board, id), refs = ownedBy(v, id), room = useGame(s => s.room), open = useGame(s => s.open), seat = room?.seats.find(s => s.id === id);
  const vote = room?.settings.onDisconnect === 'vote' && room.status === 'playing' && seat && !seat.online && !seat.replaced && !seat.bot;
  return (
    <Sheet title={p.name} onClose={onClose}>
      <div className="pl-head"><TokenImg id={p.token} color={p.color} size={84} /><dl className="stats">{sees(id) ? <><div><dt>Готівка</dt><dd>{money(w.cash)}</dd></div><div><dt>Загальна вартість</dt><dd>{money(w.total)}</dd></div></> : <div><dt>Фінанси</dt><dd>Приховано</dd></div>}<div><dt>Об'єктів</dt><dd>{refs.length}</dd></div><div><dt>Квитків на волю</dt><dd>{p.jailCards.length}</dd></div></dl></div>
      {p.bot && <p className="note">Комп'ютерний суперник, рівень «{levelName(p.bot.difficulty)}».</p>}
      {vote && <div className="callout"><p>Гравець не в мережі. Якщо всі присутні погодяться, місце займе бот; гравець зможе повернутися.</p><Btn kind="gold" icon="bot" onClick={() => online()?.request({ t: 'voteBot', seat: id })}>Замінити ботом{seat.votes ? ` (голосів: ${seat.votes})` : ''}</Btn></div>}
      {legal.trade && id !== viewer && !p.bankrupt && <Btn kind="main" icon="swap" onClick={() => open({ type: 'trade', to: id })}>Запропонувати угоду</Btn>}
      <ul className="asec-list">{refs.map(r => <AssetRow key={r} id={r} />)}</ul>{!refs.length && <p className="empty">{p.bankrupt ? 'Гравець вибув із партії.' : 'Об\'єктів поки немає.'}</p>}
    </Sheet>
  );
}
export function StatsDialog({ onClose }: { onClose: () => void }) {
  const { v, board, sees, viewer, player } = useTable(), ledger = useGame(s => s.ledger), vis = v.players.filter(p => sees(p.id)), [who, setWho] = useState<PlayerId>(viewer ?? vis[0]?.id ?? v.players[0].id);
  const own = useMemo(() => ledger.filter(t => t.from === who || t.to === who), [ledger, who]);
  const sums = useMemo(() => { const m = new Map<TxKind, { plus: number; minus: number }>(); for (const t of own) { const x = m.get(t.kind) ?? { plus: 0, minus: 0 }; if (t.to === who) x.plus += t.amount; else x.minus += t.amount; m.set(t.kind, x); } return [...m].sort((a, b) => b[1].plus + b[1].minus - a[1].plus - a[1].minus); }, [own, who]);
  return (
    <Sheet title="Фінансова статистика" size="l" onClose={onClose}>
      <WorthChart view={v} only={vis.map(p => p.id)} />
      <div className="scroll-x"><table className="tbl"><caption className="sr">Капітал гравців</caption><thead><tr><th>Гравець</th><th>Готівка</th><th>Власність</th><th>Будівлі</th><th>Застави</th><th>Разом</th></tr></thead><tbody>{vis.map(p => ({ p, w: worthOf(v, board, p.id) })).sort((a, b) => b.w.total - a.w.total).map(({ p, w }) => <tr key={p.id}><th scope="row">{p.name}{p.bankrupt && ' (банкрут)'}</th><td>{money(w.cash)}</td><td>{money(w.assets)}</td><td>{money(w.buildings)}</td><td>{money(w.mortgaged)}</td><td><b>{money(w.total)}</b></td></tr>)}</tbody></table></div>
      {vis.length < v.players.length && <p className="note">Дані суперників приховано налаштуванням партії.</p>}
      <h3>Рух коштів</h3>
      <div className="chips" role="radiogroup" aria-label="Гравець">{vis.map(p => <button key={p.id} type="button" role="radio" aria-checked={who === p.id} className={who === p.id ? 'on' : ''} onClick={() => setWho(p.id)}><TokenImg id={p.token} color={p.color} size={28} />{p.name}</button>)}</div>
      {vis.some(p => p.id === who) && <><div className="scroll-x"><table className="tbl"><caption className="sr">Доходи й витрати: {player(who).name}</caption><thead><tr><th>Стаття</th><th>Надходження</th><th>Витрати</th></tr></thead><tbody>{sums.map(([k, s]) => <tr key={k}><th scope="row">{KIND_TEXT[k]}</th><td>{s.plus ? money(s.plus) : '—'}</td><td>{s.minus ? money(s.minus) : '—'}</td></tr>)}</tbody></table></div>
        <h3>Останні операції</h3><ul className="ledger">{own.slice(-60).reverse().map(t => <li key={t.id}><small>хід {t.turn}</small><span>{KIND_TEXT[t.kind]}{t.ref && refName(t.ref) ? ` · ${refName(t.ref)}` : ''}<small> {t.to === who ? `від: ${nameOf(v, t.from)}` : `кому: ${nameOf(v, t.to)}`}</small></span><Money n={t.to === who ? t.amount : -t.amount} sign /></li>)}</ul></>}
    </Sheet>
  );
}
export function History({ limit }: { limit?: number }) {
  const { v, hide, viewer } = useTable(), events = useGame(s => s.events), box = useRef<HTMLOListElement>(null), stick = useRef(true);
  const rows = useMemo(() => { const out: { k: number; text: string; turn: boolean; who?: string }[] = []; for (let i = events.length - 1; i >= 0 && out.length < (limit ?? 400); i--) { const e = events[i]; if (!visibleEvent(e, hide, viewer, v.phase === 'over')) continue; const text = eventText(e, v); if (text) out.push({ k: e.seq, text, turn: e.type === 'turn' && !limit, who: 'player' in e ? e.player : undefined }); } return out.reverse(); }, [events, hide, viewer, v, limit]);
  useEffect(() => { const b = box.current; if (b && stick.current) b.scrollTop = b.scrollHeight; }, [rows]);
  return <ol className={limit ? 'ticker' : 'history'} ref={box} onScroll={e => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40; }} aria-label="Історія ходів" tabIndex={limit ? undefined : 0}>{rows.map(r => <li key={r.k} className={r.turn ? 'sep' : ''} style={{ '--c': v.players.find(p => p.id === r.who)?.color ?? 'transparent' } as React.CSSProperties}>{r.text}</li>)}</ol>;
}
export function Chat() {
  const chat = useGame(s => s.chat), mine = useGame(s => s.mine), room = useGame(s => s.room), box = useRef<HTMLUListElement>(null), [text, set] = useState('');
  useEffect(() => { game().set({ unread: 0 }); box.current?.scrollTo(0, box.current.scrollHeight); }, [chat.length]);
  return <div className="chat"><ul ref={box} aria-live="polite">{chat.map(l => <li key={l.id} className={mine.includes(l.seat) ? 'me' : ''}><b style={{ '--c': room?.seats.find(s => s.id === l.seat)?.color ?? '#888' } as React.CSSProperties}>{l.name}</b><span>{l.text}</span></li>)}{!chat.length && <li className="empty">Напишіть перше повідомлення.</li>}</ul>
    <form onSubmit={e => { e.preventDefault(); const t = text.trim(); if (t) { online()?.request({ t: 'chat', text: t }); set(''); } }}><input value={text} maxLength={240} placeholder="Повідомлення" aria-label="Повідомлення" onChange={e => set(e.target.value)} /><Btn type="submit" kind="main" icon="send" disabled={!text.trim()}>Надіслати</Btn></form></div>;
}
