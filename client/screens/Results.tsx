import { money } from '@shared/config';
import { Btn, TokenImg } from '@client/components/ui';
import { game, useGame } from '@client/game/store';
import { startLocal } from '@client/game/local';
import { WorthChart } from '@client/ui/WorthChart';
import { useTable } from '@client/ui/table';

export function Results({ onLook }: { onLook: () => void }) {
  const { v, player } = useTable(), ses = useGame(s => s.session), hide = useGame(s => s.hideFinance), rank = v.ranking ?? [], win = player(v.winner!);
  const again = () => { const { options, players } = v; ses!.leave(); startLocal(options, players.map(p => ({ name: p.name, token: p.token, color: p.color, bot: p.bot })), hide); };
  return (
    <div className="results" role="dialog" aria-modal="true" aria-label="Підсумки партії"><div className="results-in">
      <header style={{ '--c': win.color } as React.CSSProperties}><TokenImg id={win.token} color={win.color} size={132} /><div><small>{v.endReason === 'time' ? 'Час вичерпано, найбільший капітал' : 'Останній гравець у мандрівці'}</small><h1>Перемагає {win.name}</h1><p>Ходів: {v.turn}, кіл: {v.round}</p></div></header>
      <div className="scroll-x"><table className="tbl"><caption className="sr">Підсумкова таблиця</caption><thead><tr><th>Місце</th><th>Гравець</th><th>Капітал</th><th>Готівка</th><th>Власність</th><th>Будівлі</th><th>Застави</th></tr></thead><tbody>{rank.map((r, i) => { const p = player(r.player); return <tr key={r.player}><td>{i + 1}</td><th scope="row"><span className="who"><TokenImg id={p.token} color={p.color} size={30} />{p.name}</span></th>{r.bankrupt ? <td>Банкрут</td> : <><td><b>{money(r.total)}</b></td><td>{money(r.cash)}</td><td>{money(r.assets)}</td><td>{money(r.buildings)}</td><td>{money(r.mortgaged)}</td></>}</tr>; })}</tbody></table></div>
      <WorthChart view={v} only={v.players.map(p => p.id)} />
      <footer className="act-row">{ses?.kind === 'local' && <Btn kind="main" big onClick={again}>Зіграти ще раз</Btn>}<Btn big kind={ses?.kind === 'local' ? 'plain' : 'main'} onClick={() => ses?.leave()}>До головного меню</Btn><Btn big onClick={onLook}>Оглянути поле</Btn><Btn big icon="chart" onClick={() => game().open({ type: 'stats' })}>Рух коштів</Btn></footer>
    </div></div>
  );
}
