import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LOCATIONS, cellRef } from '@shared/config';
import { BoardCanvas, type Inset, supportsWebGL } from '@client/board/BoardCanvas';
import { cellTitle } from '@client/board/boardTexture';
import { EventCard } from '@client/cards/EventCard';
import { nameOf } from '@client/game/text';
import { WHOLE, game, useGame } from '@client/game/store';
import { Btn, IconBtn, TokenImg, clock } from '@client/components/ui';
import { Icon } from '@client/components/Icon';
import { Players } from '@client/ui/Players';
import { Actions } from '@client/ui/Actions';
import { AssetDialog, CellDialog, Chat, History, PlayerDialog, StatsDialog, openCell } from '@client/ui/Info';
import { ManageDialog } from '@client/ui/Manage';
import { TradeDialog } from '@client/ui/Trade';
import { Sheet } from '@client/components/ui';
import { useTable } from '@client/ui/table';
import { Results } from './Results';

/** Таймери: партії та рішення. Між повідомленнями сервера час дораховується на пристрої. */
function Timers() {
  const room = useGame(s => s.room), at = useGame(s => s.roomAt), local = useGame(s => s.timeLeft), [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 500); return () => clearInterval(t); }, []);
  const left = room?.timeLeft != null ? Math.max(0, room.timeLeft - (Date.now() - at)) : local, dec = room?.decisionLeft != null ? Math.max(0, room.decisionLeft - (Date.now() - at)) : null;
  return <>{left !== null && <span className={`timer${left < 60000 ? ' low' : ''}`} title="До кінця партії"><Icon name="clock" size={18} />{clock(left)}</span>}{dec !== null && <span className={`timer${dec < 10000 ? ' low' : ''}`} title="На рішення">{clock(dec)}</span>}</>;
}
function Dialogs() {
  const d = useGame(s => s.dialog), close = () => game().open(null);
  if (!d) return null;
  switch (d.type) {
    case 'asset': return <AssetDialog key={d.ref} id={d.ref} onClose={close} />;
    case 'cell': return <CellDialog key={d.index} index={d.index} onClose={close} />;
    case 'manage': return <ManageDialog key={d.tab} tab={d.tab} onClose={close} />;
    case 'trade': return <TradeDialog to={d.to} counter={d.counter} onClose={close} />;
    case 'player': return <PlayerDialog key={d.id} id={d.id} onClose={close} />;
    case 'stats': return <StatsDialog onClose={close} />;
    case 'history': return <Sheet title="Історія ходів" onClose={close}><History /></Sheet>;
    case 'chat': return <Sheet title="Чат" onClose={close}><Chat /></Sheet>;
    default: return null;
  }
}
/** Поле без 3D: якщо пристрій не підтримує WebGL, гра все одно працює. */
function FlatBoard() {
  const { v, board } = useTable();
  return <div className="flat"><p>Пристрій не підтримує 3D-графіку, тому поле показано списком.</p><ol>{board.cells.map((c, i) => { const r = cellRef(c), here = v.players.filter(p => !p.bankrupt && p.pos === i); return <li key={i}><button type="button" onClick={() => openCell(i)}>{cellTitle(c)}{r && v.assets[r].owner && <small> · {nameOf(v, v.assets[r].owner!)}</small>}{here.map(p => <TokenImg key={p.id} id={p.token} color={p.color} size={24} />)}</button></li>; })}</ol></div>;
}
export function GameScreen() {
  const { v, board, actor, player, viewer, hide, mine, busy } = useTable(), local = useGame(s => s.session?.kind === 'local'), lost = useGame(s => s.connection !== 'ok'), unread = useGame(s => s.unread), card = useGame(s => s.card), open = useGame(s => s.open);
  const [reset, setReset] = useState(0), [look, setLook] = useState(false), [inset, setInset] = useState<Inset>({ left: 0, right: 0, top: 0, bottom: 0 }), gl = useMemo(supportsWebGL, []);
  const root = useRef<HTMLDivElement>(null), slot = useRef<HTMLDivElement>(null);
  // Поле вписується в клітинку сітки, вільну від панелей.
  const measure = useCallback(() => {
    const r = root.current?.getBoundingClientRect(), s = slot.current?.getBoundingClientRect();
    if (!r || !s) return;
    const n = { left: Math.round(s.left - r.left), top: Math.round(s.top - r.top), right: Math.round(r.right - s.right), bottom: Math.round(r.bottom - s.bottom) };
    setInset(o => ((Object.keys(n) as (keyof Inset)[]).every(k => Math.abs(o[k] - n[k]) < 2) ? o : n));
  }, []);
  useLayoutEffect(() => { measure(); const o = new ResizeObserver(measure); o.observe(root.current!); o.observe(slot.current!); return () => o.disconnect(); }, [measure]);

  // Локальна гра: керування переходить до того, хто має вирішувати.
  const human = local && actor && mine.includes(actor) && actor !== viewer && v.phase !== 'over', handoff = human && hide && !busy;
  useEffect(() => { if (human && !busy) { if (hide) game().set({ viewer: null, dialog: null }); else game().set({ viewer: actor, dialog: null }); } }, [human, hide, busy, actor]);
  const over = v.phase === 'over' && !busy;
  return (
    <div className="game" ref={root}>
      <div className="stage">{gl ? <BoardCanvas board={board} view={v} onCell={openCell} resetKey={reset} inset={inset} /> : null}</div>
      <aside className="g-players"><Players /></aside>
      <div className="g-board" ref={slot}>{!gl && <FlatBoard />}</div>
      <header className="g-tools">
        <span className="round">Хід {Math.max(1, v.turn)}</span><Timers />
        {gl && <IconBtn icon="target" label="Показати все поле" onClick={() => { game().set({ shot: WHOLE }); setReset(n => n + 1); }} />}
        <IconBtn icon="home" label="Власність" onClick={() => open({ type: 'manage', tab: 'all' })} />
        <IconBtn icon="chart" label="Фінансова статистика" onClick={() => open({ type: 'stats' })} />
        <IconBtn icon="list" label="Історія ходів" className="only-small" onClick={() => open({ type: 'history' })} />
        {!local && <IconBtn icon="chat" label="Чат" badge={unread} onClick={() => open({ type: 'chat' })} />}
        <IconBtn icon="gear" label="Налаштування" onClick={() => open({ type: 'settings', tab: 'sound' })} />
        <IconBtn icon="book" label="Правила" className="only-wide" onClick={() => open({ type: 'rules' })} />
        <IconBtn icon="door" label="Вийти" onClick={() => open({ type: 'exit' })} />
      </header>
      <section className="g-actions" aria-label="Дії"><Actions />{v.phase === 'over' && <div className="act-block"><h2>Партію завершено</h2><Btn kind="main" big onClick={() => setLook(false)}>Підсумки</Btn></div>}<div className="only-small"><History limit={3} /></div></section>
      <section className="g-history"><h2>Історія</h2><History /></section>
      {lost && <div className="banner" role="status">З'єднання втрачено. Відновлюємо, партію збережено на сервері…</div>}
      {!handoff && <Dialogs />}
      {card && <EventCard key={`${card.card}${card.player}`} id={card.card} who={nameOf(v, card.player)} auto={card.auto} onDone={card.done} />}
      {handoff && <div className="handoff" role="dialog" aria-modal="true" aria-label="Передача пристрою"><div className="panel"><TokenImg id={player(actor!).token} color={player(actor!).color} size={120} /><h2>Передайте пристрій: {player(actor!).name}</h2><p>Фінанси приховано, доки гравець не підтвердить.</p><Btn kind="main" big autoFocus onClick={() => game().set({ viewer: actor })}>Це я, продовжити</Btn></div></div>}
      {over && !look && <Results onLook={() => setLook(true)} />}
      <p className="sr" aria-live="polite">{actor && !busy ? (actor === viewer ? 'Ваше рішення' : `Вирішує ${nameOf(v, actor)}`) : ''}{v.pendingBuy ? `. ${LOCATIONS[v.pendingBuy].name}` : ''}</p>
    </div>
  );
}
