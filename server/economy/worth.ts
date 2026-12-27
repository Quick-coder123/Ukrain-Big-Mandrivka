import type { BoardConfig, GameView, PlayerId, RankEntry } from '@shared/types';
import { assetMortgage, assetPrice } from '@shared/config';

/** Капітал: готівка + власність + будівлі; заставлене — за заставною вартістю. */
export function worthOf(v: Pick<GameView, 'players' | 'assets'>, b: BoardConfig, id: PlayerId): RankEntry {
  const p = v.players.find(x => x.id === id)!;
  let assets = 0, buildings = 0, mortgaged = 0;
  for (const [ref, a] of Object.entries(v.assets)) {
    if (a.owner !== id) continue;
    if (a.mortgaged) mortgaged += assetMortgage(b, ref);
    else assets += assetPrice(b, ref);
    if (a.level) buildings += a.level * b.properties[ref].houseCost;
  }
  return { player: id, cash: p.cash, assets, buildings, mortgaged, total: p.cash + assets + buildings + mortgaged, bankrupt: p.bankrupt };
}
