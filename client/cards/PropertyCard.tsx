import type { BoardConfig, GameView } from '@shared/types';
import { LOCATIONS, assetMortgage, assetPrice, groupOf, money, unmortgageCost } from '@shared/config';
import { ART } from '@shared/constants';
import { ownsGroup, countKind } from '@server/rules/queries';
import { TokenImg } from '@client/components/ui';

const KIND = { property: 'Нерухомість', transport: 'Транспорт', utility: 'Інфраструктура' };
const INK: Record<string, string> = { transport: '#2b3a4a', utility: '#5b4a86' };
/** Колекційна картка з повною фінансовою інформацією. */
export function PropertyCard({ board: b, refId, view: v }: { board: BoardConfig; refId: string; view?: GameView | null }) {
  const l = LOCATIONS[refId], g = groupOf(refId), a = v?.assets[refId], owner = a?.owner ? v!.players.find(p => p.id === a.owner) : null, f = b.properties[refId];
  const full = !!owner && !!v && ownsGroup(v, b, refId, owner.id);
  const rows: [string, string, boolean][] = f
    ? [['Базова оренда', money(f.rents[0]), !!owner && !full && !a!.level], ['Повний кольоровий набір', money(f.rents[1]), full && !a!.level],
      ...[1, 2, 3, 4].map((n): [string, string, boolean] => [n === 1 ? '1 будинок' : `${n} будинки`, money(f.rents[n + 1]), a?.level === n]), ['Готель', money(f.rents[6]), a?.level === 5]]
    : (l.kind === 'transport' ? b.transportRent.map((r, i): [string, string, boolean] => [i === 0 ? '1 об\'єкт' : `${i + 1} об'єкти`, money(r), !!owner && countKind(v!, owner.id, 'transport') === i + 1])
      : b.utilityMultiplier.map((m, i): [string, string, boolean] => [i === 0 ? '1 об\'єкт' : `${i + 1} об'єкти`, `сума кубиків × ${m}`, !!owner && countKind(v!, owner.id, 'utility') === i + 1]));
  return (
    <article className={`pcard${a?.mortgaged ? ' pawned' : ''}`} style={{ '--g': g?.color ?? INK[l.kind], '--gi': g?.ink ?? '#fff' } as React.CSSProperties}>
      <header><small>{g ? `${g.name} група` : KIND[l.kind]}</small><h3>{l.name}</h3></header>
      <div className="pcard-art"><img src={`./cards/places/${refId}.svg`} alt={`Ілюстрація: ${l.name}`} />{a?.mortgaged && <b className="stamp">Заставлено</b>}{!!a?.level && <span className="pcard-build">{a.level === 5 ? <img src={`./icons/tokens/hotel.png?v=${ART}`} alt="Готель" /> : Array.from({ length: a.level }, (_, i) => <img key={i} src={`./icons/tokens/house.png?v=${ART}`} alt={i ? '' : `Будинків: ${a.level}`} />)}</span>}</div>
      <p className="pcard-desc">{l.description}</p>
      <div className="pcard-price"><span>Ціна</span><b>{money(assetPrice(b, refId))}</b></div>
      <table><caption className="sr">Орендна плата</caption><tbody>{rows.map(([n, m, on]) => <tr key={n} className={on && !a?.mortgaged ? 'on' : ''}><th scope="row">{n}</th><td>{m}</td></tr>)}</tbody></table>
      <dl>{f && <div><dt>Будинок або готель</dt><dd>{money(f.houseCost)}</dd></div>}<div><dt>Застава</dt><dd>{money(assetMortgage(b, refId))}</dd></div><div><dt>Погашення застави</dt><dd>{money(unmortgageCost(b, refId))}</dd></div></dl>
      {v && <footer>{owner ? <><TokenImg id={owner.token} color={owner.color} size={28} /><span>{owner.name}</span></> : <span>Власник: банк</span>}</footer>}
    </article>
  );
}
