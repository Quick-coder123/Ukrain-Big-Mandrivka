import { useEffect, useState } from 'react';
import { LOCATIONS, assetPrice, groupOf, money } from '@shared/config';
import { MAX_COUNTER_ROUNDS } from '@shared/constants';
import { liquidationValue } from '@server/rules/queries';
import { KIND_TEXT, nameOf, refName } from '@client/game/text';
import { useGame } from '@client/game/store';
import { Btn, Money, TokenImg } from '@client/components/ui';
import { act, useTable } from './table';
import { TradeSummary } from './Trade';

function AssetStrip({ id, note }: { id: string; note: string }) {
  const { board } = useTable(), open = useGame(s => s.open), g = groupOf(id);
  return <button type="button" className="asset-strip" style={{ '--g': g?.color ?? '#5a6472' } as React.CSSProperties} onClick={() => open({ type: 'asset', ref: id })}><img src={`./cards/places/${id}.svg`} alt="" /><span><b>{LOCATIONS[id].name}</b><small>{note} · {money(assetPrice(board, id))}</small></span><em>Картка</em></button>;
}
function Auction() {
  const { v, legal, me, actor, busy, player, sees, board } = useTable(), a = v.auction!, step = board.auctionMinStep;
  const [bid, set] = useState(legal.minBid);
  useEffect(() => set(b => Math.max(b, legal.minBid)), [legal.minBid]);
  useEffect(() => set(legal.minBid), [a.asset]); // eslint-disable-line
  const mine = legal.pass, cash = me?.cash ?? 0, amount = Math.min(Math.max(bid, legal.minBid), Math.max(cash, legal.minBid));
  return (
    <div className="act-block auction">
      <h2>Аукціон</h2>
      <AssetStrip id={a.asset} note="Ціна в банку" />
      <div className="auction-now"><span>{a.leader ? `Найвища ставка: ${nameOf(v, a.leader)}` : 'Ставок ще немає'}</span><Money n={a.bid} /></div>
      <ul className="bidders" aria-label="Учасники аукціону">{v.players.filter(p => !p.bankrupt).map(p => <li key={p.id} className={`${a.active.includes(p.id) ? '' : 'passed'}${a.turn === p.id ? ' now' : ''}`} title={p.name}><TokenImg id={p.token} color={p.color} size={34} /><small>{a.leader === p.id ? 'лідер' : a.active.includes(p.id) ? a.turn === p.id ? 'думає' : 'у грі' : 'пас'}</small></li>)}</ul>
      {mine ? <>
        {legal.bid && <div className="bid-row"><Btn aria-label={`Зменшити на ${step} гривень`} icon="minus" disabled={amount <= legal.minBid} onClick={() => set(Math.max(legal.minBid, amount - step))}>{step}</Btn><output className="bid-amount" aria-live="polite">{money(amount)}</output><Btn aria-label={`Збільшити на ${step} гривень`} icon="plus" disabled={amount + step > cash} onClick={() => set(amount + step)}>{step}</Btn><Btn aria-label="Збільшити на 500 гривень" icon="plus" disabled={amount + 500 > cash} onClick={() => set(amount + 500)}>500</Btn></div>}
        {!legal.bid && <p className="note">Для мінімальної ставки {money(legal.minBid)} бракує коштів.</p>}
        <div className="act-row">{legal.bid && <Btn kind="main" big disabled={busy} onClick={() => act({ type: 'bid', amount })}>Зробити ставку</Btn>}<Btn big disabled={busy} onClick={() => act({ type: 'pass' })}>Пас</Btn></div>
      </> : <p className="note">{actor ? `Вирішує ${player(actor).name}` : ''}{me && !a.active.includes(me.id) ? ' · ви вже спасували' : ''}</p>}
      {me && sees(me.id) && <p className="note">Ваш баланс: <Money n={me.cash} /></p>}
    </div>
  );
}
/** Керування майном: лише ті кнопки, які справді щось роблять. */
function ManageButtons({ debt }: { debt?: boolean }) {
  const { legal: L, busy } = useTable(), open = useGame(s => s.open);
  return (
    <div className="act-grid">
      {!!L.build.length && <Btn icon="hammer" disabled={busy} onClick={() => open({ type: 'manage', tab: 'build' })}>Побудувати</Btn>}
      {!!L.sellGroup.length && <Btn icon="home" disabled={busy} onClick={() => open({ type: 'manage', tab: 'build' })}>Продати будівлі</Btn>}
      {!!L.mortgage.length && <Btn icon="lock" disabled={busy} onClick={() => open({ type: 'manage', tab: 'mortgage' })}>Заставити</Btn>}
      {!!L.unmortgage.length && !debt && <Btn icon="coin" disabled={busy} onClick={() => open({ type: 'manage', tab: 'mortgage' })}>Погасити заставу</Btn>}
      {L.trade && <Btn className="wide" icon="swap" disabled={busy} onClick={() => open({ type: 'trade' })}>Запропонувати угоду</Btn>}
    </div>
  );
}
export function Actions() {
  const t = useTable(), { v, board, legal: L, me, actor, busy, viewer, player } = t, open = useGame(s => s.open), [sure, setSure] = useState(false);
  useEffect(() => setSure(false), [v.version]);
  if (v.phase === 'over') return null;
  if (v.trade) {
    const o = v.trade;
    return (
      <div className="act-block"><h2>{o.to === viewer ? `${nameOf(v, o.from)} пропонує угоду` : o.from === viewer ? `Очікуємо відповідь: ${nameOf(v, o.to)}` : `Угода: ${nameOf(v, o.from)} і ${nameOf(v, o.to)}`}</h2>
        <TradeSummary offer={o} viewer={viewer} />
        {L.answerTrade && <><div className="act-row"><Btn kind="main" big icon="check" disabled={busy} onClick={() => act({ type: 'acceptTrade' })}>Прийняти</Btn><Btn kind="danger" big disabled={busy} onClick={() => act({ type: 'declineTrade' })}>Відхилити</Btn></div>{o.round < MAX_COUNTER_ROUNDS && <Btn icon="swap" disabled={busy} onClick={() => open({ type: 'trade', to: o.from, counter: true })}>Зустрічна пропозиція</Btn>}</>}
        {o.from === viewer && <Btn disabled={busy} onClick={() => act({ type: 'cancelTrade' })}>Скасувати пропозицію</Btn>}
      </div>
    );
  }
  if (v.phase === 'auction' && v.auction) return <Auction />;
  if (actor !== viewer || !me) {
    const p = actor ? player(actor) : null;
    return <div className="act-block waiting">{p && <TokenImg id={p.token} color={p.color} size={52} />}<div><h2>{p ? p.name : ''}</h2><p className="note">{v.phase === 'order' ? 'Кидає кубики за першість' : v.phase === 'debt' ? 'Шукає кошти на борг' : v.phase === 'buy' ? `Вирішує щодо «${LOCATIONS[v.pendingBuy!].name}»` : p?.inJail ? 'У в\'язниці, обирає спосіб виходу' : 'Обмірковує хід'}</p></div></div>;
  }
  if (v.phase === 'order') return <div className="act-block"><h2>Хто ходить першим?</h2><p className="note">Найбільша сума кубиків починає мандрівку.{Object.keys(v.orderRolls).length > 0 && ` Уже кинули: ${Object.entries(v.orderRolls).map(([id, n]) => `${nameOf(v, id)} — ${n}`).join(', ')}.`}</p><Btn kind="main" big icon="dice" disabled={busy} onClick={() => act({ type: 'rollOrder' })}>Кинути кубики</Btn></div>;
  if (v.phase === 'buy') {
    const ref = v.pendingBuy!, price = assetPrice(board, ref);
    return <div className="act-block"><h2>Вільний об'єкт</h2><AssetStrip id={ref} note="Ціна" />
      {!L.buy && <p className="note">Бракує {money(price - me.cash)}. {liquidationValue(v, board, me.id) >= price ? 'Кошти можна зібрати заставою або продажем будівель. ' : ''}Після відмови банк проведе аукціон.</p>}
      <div className="act-row">{L.buy && <Btn kind="main" big disabled={busy} onClick={() => act({ type: 'buy' })}>Придбати за {money(price)}</Btn>}<Btn big disabled={busy} title="Об'єкт піде на аукціон" onClick={() => act({ type: 'decline' })}>Відмовитися</Btn></div>
      <ManageButtons /></div>;
  }
  if (v.phase === 'debt') {
    const d = v.debts[0];
    return <div className="act-block debt"><h2>Борг: {money(d.amount)}</h2>
      <p className="note">{KIND_TEXT[d.kind]}{d.ref ? ` · ${refName(d.ref)}` : ''}. Кому: {nameOf(v, d.creditor)}. Є {money(me.cash)}, бракує <b>{money(Math.max(0, d.amount - me.cash))}</b>.</p>
      <p className="note">{L.bankrupt ? 'Навіть продаж усіх будівель і застава всього майна не покриють борг.' : 'Щойно коштів вистачить, борг буде сплачено автоматично.'}</p>
      <ManageButtons debt />
      {L.bankrupt && (sure ? <div className="act-row"><Btn kind="danger" big disabled={busy} onClick={() => act({ type: 'declareBankruptcy' })}>Так, вийти з гри</Btn><Btn big onClick={() => setSure(false)}>Назад</Btn></div> : <Btn kind="danger" big disabled={busy} onClick={() => setSure(true)}>Оголосити банкрутство</Btn>)}
    </div>;
  }
  if (v.phase === 'preRoll') return (
    <div className="act-block">
      {me.inJail ? <div className="jail"><h2>Ви у в'язниці</h2><p className="note">Спроба {me.jailTries + 1} з {board.jailMaxTries}. Дубль звільняє одразу; після третьої невдалої спроби — штраф {money(board.jailFine)} і рух за цим кидком. Оренда, торгівля й керування майном доступні.</p></div> : <h2>{v.doubles ? 'Дубль! Ще один кидок' : 'Ваш хід'}</h2>}
      <Btn kind="main" big icon="dice" disabled={busy} onClick={() => act({ type: 'roll' })}>{me.inJail ? 'Кинути на дубль' : 'Кинути кубики'}</Btn>
      {(L.payJail || L.useJailCard) && <div className="act-row">{L.payJail && <Btn kind="gold" disabled={busy} onClick={() => act({ type: 'payJail' })}>Сплатити {money(board.jailFine)}</Btn>}{L.useJailCard && <Btn kind="gold" disabled={busy} onClick={() => act({ type: 'useJailCard' })}>«Квиток на волю»</Btn>}</div>}
      <ManageButtons />
    </div>
  );
  return <div className="act-block"><h2>{me.inJail ? 'Ви у в\'язниці' : 'Завершення ходу'}</h2><Btn kind="main" big icon="check" disabled={busy} onClick={() => act({ type: 'endTurn' })}>Завершити хід</Btn><ManageButtons /></div>;
}
