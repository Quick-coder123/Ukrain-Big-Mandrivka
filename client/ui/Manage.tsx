import { useState } from 'react';
import type { PlayerId } from '@shared/types';
import { GROUPS, LOCATIONS, assetMortgage, assetPrice, cellRef, groupOf, money, unmortgageCost } from '@shared/config';
import { checkBuild, checkMortgage, checkSell, checkUnmortgage, groupHasBuildings, groupRefs, ownedBy, ownsGroup, rentOf, sellPrice, countKind } from '@server/rules/queries';
import { useGame } from '@client/game/store';
import { Btn, Money, Segmented, Sheet, TokenImg } from '@client/components/ui';
import { act, buildingsText, useTable } from './table';

type Table = ReturnType<typeof useTable>;
export const rentText = ({ v, board }: Pick<Table, 'v' | 'board'>, r: string): string => {
  const a = v.assets[r];
  if (!a.owner) return 'у банку';
  if (a.mortgaged) return 'застава, оренди немає';
  return LOCATIONS[r].kind === 'utility' ? `кубики × ${board.utilityMultiplier[countKind(v, a.owner, 'utility') - 1]}` : money(rentOf(v, board, r, 7));
};
export function AssetRow({ id, children }: { id: string; children?: React.ReactNode }) {
  const t = useTable(), a = t.v.assets[id], open = useGame(s => s.open);
  return <li className={`arow${a.mortgaged ? ' pawned' : ''}`} style={{ '--g': groupOf(id)?.color ?? '#5a6472' } as React.CSSProperties}>
    <button type="button" className="arow-main" onClick={() => open({ type: 'asset', ref: id })}><img src={`./cards/places/${id}.svg`} alt="" loading="lazy" /><span><b>{LOCATIONS[id].name}</b><small>Ціна {money(assetPrice(t.board, id))} · оренда {rentText(t, id)}{a.level ? ` · ${buildingsText(a.level)}` : ''}</small></span></button>
    {children && <div className="arow-act">{children}</div>}
  </li>;
}
/** Групи в порядку поля. */
function sections(t: Table, refs: string[]): { key: string; name: string; refs: string[] }[] {
  const map = new Map<string, string[]>();
  for (const c of t.board.cells) { const r = cellRef(c); if (r && refs.includes(r)) { const k = groupOf(r)?.id ?? LOCATIONS[r].kind; map.set(k, [...(map.get(k) ?? []), r]); } }
  return [...map].map(([key, list]) => ({ key, refs: list, name: key === 'transport' ? 'Транспорт' : key === 'utility' ? 'Інфраструктура' : `${GROUPS[key as keyof typeof GROUPS].name} група` }));
}
export function ManageDialog({ tab: first, onClose }: { tab: 'all' | 'build' | 'mortgage'; onClose: () => void }) {
  const t = useTable(), { v, board, me, viewer, busy } = t, [tab, setTab] = useState(first), [who, setWho] = useState<PlayerId | 'bank'>(viewer ?? 'bank');
  const all = Object.keys(v.assets), mine = viewer ? ownedBy(v, viewer) : [];
  const list = tab === 'all' ? (who === 'bank' ? all.filter(r => !v.assets[r].owner) : ownedBy(v, who)) : tab === 'build' ? mine.filter(r => board.properties[r] && ownsGroup(v, board, r, viewer!)) : mine;
  return (
    <Sheet title="Власність" size="l" onClose={onClose}>
      <Segmented label="Розділ" value={tab} onChange={setTab} options={[{ id: 'all', name: 'Огляд' }, { id: 'build', name: 'Будівництво' }, { id: 'mortgage', name: 'Застава' }]} />
      {tab === 'all' && <div className="chips" role="radiogroup" aria-label="Чия власність">{v.players.filter(p => !p.bankrupt).map(p => <button key={p.id} type="button" role="radio" aria-checked={who === p.id} className={who === p.id ? 'on' : ''} onClick={() => setWho(p.id)}><TokenImg id={p.token} color={p.color} size={28} />{p.id === viewer ? 'Моя' : p.name}</button>)}<button type="button" role="radio" aria-checked={who === 'bank'} className={who === 'bank' ? 'on' : ''} onClick={() => setWho('bank')}>Банк</button></div>}
      {me && tab !== 'all' && <p className="balance">Баланс <Money n={me.cash} />{tab === 'build' && <span>У банку: будинків {v.bank.houses}, готелів {v.bank.hotels}</span>}</p>}
      {!list.length && <p className="empty">{tab === 'build' ? 'Щоб будувати, зберіть усі ділянки одного кольору: купівлею, на аукціоні або угодою.' : tab === 'mortgage' ? 'У вас ще немає власності для застави.' : who === 'bank' ? 'Усі об\'єкти вже мають власників.' : 'Об\'єктів поки немає.'}</p>}
      {sections(t, list).map(s => {
        const total = groupRefs(board, s.refs[0]).length || all.filter(r => LOCATIONS[r].kind === s.key).length, any = s.refs[0];
        return (
          <section key={s.key} className="asec"><h3>{s.name}<small>{s.refs.length} з {total}</small>
            {tab === 'build' && groupHasBuildings(v, board, any) && <Btn kind="danger" disabled={busy || !t.legal.sellGroup.includes(any)} onClick={() => act({ type: 'sellGroup', asset: any })}>Продати всі: +{money(s.refs.reduce((n, r) => n + v.assets[r].level * sellPrice(board, r), 0))}</Btn>}</h3>
            <ul>{s.refs.map(r => {
              if (tab === 'all') return <AssetRow key={r} id={r} />;
              if (tab === 'build') {
                const b = checkBuild(v, board, viewer!, r), sell = checkSell(v, board, viewer!, r);
                return <AssetRow key={r} id={r}>{b.ok ? <Btn kind="main" icon="plus" disabled={busy} onClick={() => act({ type: 'build', asset: r })}>{v.assets[r].level === 4 ? 'Готель' : 'Будинок'}, {money(board.properties[r].houseCost)}</Btn> : <small className="why">{b.why}</small>}{sell.ok ? <Btn icon="minus" disabled={busy} onClick={() => act({ type: 'sellBuilding', asset: r })}>Продати, +{money(sellPrice(board, r))}</Btn> : v.assets[r].level > 0 && sell.code !== 'not_now' && <small className="why">{sell.why}</small>}</AssetRow>;
              }
              const a = v.assets[r], c = a.mortgaged ? checkUnmortgage(v, board, viewer!, r) : checkMortgage(v, board, viewer!, r);
              return <AssetRow key={r} id={r}>{c.ok ? (a.mortgaged ? <Btn kind="main" disabled={busy} onClick={() => act({ type: 'unmortgage', asset: r })}>Погасити, {money(unmortgageCost(board, r))}</Btn> : <Btn disabled={busy} onClick={() => act({ type: 'mortgage', asset: r })}>Заставити, +{money(assetMortgage(board, r))}</Btn>) : <small className="why">{c.why}</small>}</AssetRow>;
            })}</ul>
          </section>
        );
      })}
    </Sheet>
  );
}
