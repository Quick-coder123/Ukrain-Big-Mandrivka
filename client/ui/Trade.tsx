import { useMemo, useState } from 'react';
import type { PlayerId, TradeOffer, TradeSide } from '@shared/types';
import { LOCATIONS, assetMortgage, assetPrice, groupOf, money } from '@shared/config';
import { checkTrade, groupHasBuildings, ownedBy } from '@server/rules/queries';
import { nameOf } from '@client/game/text';
import { Btn, IconBtn, Money, Sheet, TokenImg } from '@client/components/ui';
import { act, useTable } from './table';

const order = (a: string, b: string) => `${groupOf(a)?.id ?? 'zz'}`.localeCompare(`${groupOf(b)?.id ?? 'zz'}`);
function SideList({ side, title }: { side: TradeSide; title: string }) {
  const { v, board } = useTable();
  const sum = side.cash + side.assets.reduce((n, r) => n + (v.assets[r].mortgaged ? assetMortgage(board, r) : assetPrice(board, r)), 0);
  return <section><h3>{title}</h3><ul>{side.cash > 0 && <li className="cash"><Money n={side.cash} /></li>}{side.assets.map(r => <li key={r} style={{ '--g': groupOf(r)?.color ?? '#5a6472' } as React.CSSProperties}><i />{LOCATIONS[r].name}{v.assets[r].mortgaged && <small> (у заставі)</small>}</li>)}{side.jailCards > 0 && <li><i />«Квиток на волю» × {side.jailCards}</li>}</ul><small className="nominal">Номінал: {money(sum)}</small></section>;
}
export function TradeSummary({ offer: o, viewer }: { offer: TradeOffer; viewer: PlayerId | null }) {
  const { v } = useTable(), flip = o.to === viewer;
  const [a, b] = flip ? [o.get, o.give] : [o.give, o.get];
  return <div className="trade-sum"><SideList side={b} title={flip || o.from === viewer ? 'Ви отримаєте' : `${nameOf(v, o.from)} отримає`} /><SideList side={a} title={flip || o.from === viewer ? 'Ви віддасте' : `${nameOf(v, o.to)} отримає`} /></div>;
}
const EMPTY: TradeSide = { cash: 0, assets: [], jailCards: 0 };
function SideEdit({ id, side, set, title }: { id: PlayerId; side: TradeSide; set: (s: TradeSide) => void; title: string }) {
  const { v, board, player, sees } = useTable(), p = player(id), refs = ownedBy(v, id).sort(order), known = sees(id);
  const cash = (n: number) => set({ ...side, cash: Math.max(0, Math.min(known ? p.cash : 1e6, Math.round(n) || 0)) });
  return (
    <section className="trade-side" style={{ '--c': p.color } as React.CSSProperties}>
      <h3><TokenImg id={p.token} color={p.color} size={34} />{title}</h3>
      <label className="cash-in"><span>Гроші{known && <small> є {money(p.cash)}</small>}</span><span className="cash-ctl"><IconBtn icon="minus" label="Менше на 100 гривень" disabled={side.cash <= 0} onClick={e => { e.preventDefault(); cash(side.cash - 100); }} /><input type="number" inputMode="numeric" min={0} max={known ? p.cash : undefined} step={50} value={side.cash || ''} placeholder="0" onChange={e => cash(+e.target.value)} /><IconBtn icon="plus" label="Більше на 100 гривень" disabled={known && side.cash >= p.cash} onClick={e => { e.preventDefault(); cash(side.cash + 100); }} /></span></label>
      {p.jailCards.length > 0 && <label className="cash-in"><span>«Квиток на волю»</span><span className="cash-ctl"><IconBtn icon="minus" label="Менше карток" disabled={!side.jailCards} onClick={e => { e.preventDefault(); set({ ...side, jailCards: side.jailCards - 1 }); }} /><output>{side.jailCards}</output><IconBtn icon="plus" label="Більше карток" disabled={side.jailCards >= p.jailCards.length} onClick={e => { e.preventDefault(); set({ ...side, jailCards: side.jailCards + 1 }); }} /></span></label>}
      <ul className="pick-list">{refs.map(r => {
        const blocked = groupHasBuildings(v, board, r), on = side.assets.includes(r), a = v.assets[r];
        return <li key={r}><label className={`${on ? 'on' : ''}${blocked ? ' off' : ''}`} style={{ '--g': groupOf(r)?.color ?? '#5a6472' } as React.CSSProperties}><input type="checkbox" checked={on} disabled={blocked} onChange={() => set({ ...side, assets: on ? side.assets.filter(x => x !== r) : [...side.assets, r] })} /><i /><span>{LOCATIONS[r].name}<small>{blocked ? 'спершу продати будівлі набору' : a.mortgaged ? `у заставі, ${money(assetMortgage(board, r))}` : money(assetPrice(board, r))}</small></span></label></li>;
      })}{!refs.length && <li className="empty">Об'єктів поки немає</li>}</ul>
    </section>
  );
}
export function TradeDialog({ to, counter, onClose }: { to?: PlayerId; counter?: boolean; onClose: () => void }) {
  const { v, board, me, viewer, busy, legal } = useTable(), others = v.players.filter(p => !p.bankrupt && p.id !== viewer);
  const base = counter ? v.trade : null;
  const [who, setWho] = useState<PlayerId>(to ?? others[0]?.id), [give, setGive] = useState<TradeSide>(base?.get ?? EMPTY), [get, setGet] = useState<TradeSide>(base?.give ?? EMPTY);
  const check = useMemo(() => (me && who ? checkTrade(v, board, me.id, who, give, get) : null), [v, board, me, who, give, get]);
  const can = counter ? legal.answerTrade : legal.trade;
  if (!me) return null;
  return (
    <Sheet title={counter ? 'Зустрічна пропозиція' : 'Нова угода'} size="l" onClose={onClose}>
      {!counter && <div className="chips" role="radiogroup" aria-label="З ким торгувати">{others.map(p => <button key={p.id} type="button" role="radio" aria-checked={who === p.id} className={who === p.id ? 'on' : ''} onClick={() => { setWho(p.id); setGet(EMPTY); }}><TokenImg id={p.token} color={p.color} size={30} />{p.name}</button>)}</div>}
      <div className="trade-edit"><SideEdit key={me.id} id={me.id} side={give} set={setGive} title="Ви віддаєте" /><SideEdit key={who} id={who} side={get} set={setGet} title={`${nameOf(v, who)} віддає`} /></div>
      <footer className="sheet-foot"><p className="note">{!can ? 'Зараз угоду запропонувати не можна.' : check && !check.ok ? check.why : `Ваш баланс після угоди: ${money(me.cash - give.cash + get.cash)}`}</p><Btn kind="main" big icon="swap" disabled={busy || !can || !check?.ok} onClick={() => { act(counter ? { type: 'counterTrade', give, get } : { type: 'offerTrade', to: who, give, get }); onClose(); }}>Надіслати пропозицію</Btn></footer>
    </Sheet>
  );
}
