import type { BoardConfig, BoardId, CardDef, CellDef, GroupId, GroupInfo, LocationInfo } from '@shared/types';
import b32 from './boards/b32.json';
import b36 from './boards/b36.json';
import b40 from './boards/b40.json';
import b44 from './boards/b44.json';
import loc from './locations.json';
import cards from './cards.json';

export const BOARDS = { b32, b36, b40, b44 } as unknown as Record<BoardId, BoardConfig>;
export const BOARD_IDS: BoardId[] = ['b32', 'b36', 'b40', 'b44'];
export const LOCATIONS = Object.fromEntries((loc.locations as LocationInfo[]).map(l => [l.id, l])) as Record<string, LocationInfo>;
export const GROUPS = Object.fromEntries((loc.groups as GroupInfo[]).map(g => [g.id, g])) as Record<GroupId, GroupInfo>;
export const CARDS = Object.fromEntries((cards as CardDef[]).map(c => [c.id, c])) as Record<string, CardDef>;
export const CARD_LIST = cards as CardDef[];

export function boardForPlayers(count: number): BoardId {
  const id = BOARD_IDS.find(b => count >= BOARDS[b].minPlayers && count <= BOARDS[b].maxPlayers);
  if (!id) throw new Error(`Немає поля для ${count} гравців`);
  return id;
}
export const cellRef = (c: CellDef): string | null => ('ref' in c ? c.ref : null);
export const cellIndexOf = (b: BoardConfig, ref: string): number => b.cells.findIndex(c => cellRef(c) === ref);
export const assetPrice = (b: BoardConfig, ref: string): number => (b.properties[ref] ?? b.transports[ref] ?? b.utilities[ref]).price;
export const assetMortgage = (b: BoardConfig, ref: string): number => (b.properties[ref] ?? b.transports[ref] ?? b.utilities[ref]).mortgage;
/** Погашення: сума застави + 10 %, округлення вгору до цілої гривні. */
export const unmortgageCost = (b: BoardConfig, ref: string): number =>
  Math.ceil((assetMortgage(b, ref) * (100 + b.unmortgageFeePercent)) / 100);
export const groupOf = (ref: string): GroupInfo | null => {
  const g = LOCATIONS[ref]?.group;
  return g ? GROUPS[g] : null;
};
export const money = (n: number): string => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}\u00a0₴`;
