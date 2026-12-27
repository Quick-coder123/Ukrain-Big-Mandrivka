/** Спільні типи гри. Не містять логіки. */

export type BoardId = 'b32' | 'b36' | 'b40' | 'b44';
export type GroupId = 'brown' | 'sky' | 'pink' | 'orange' | 'teal' | 'red' | 'yellow' | 'green' | 'navy';
export type AssetKind = 'property' | 'transport' | 'utility';
export type TokenId = 'tryzub' | 'kalyna' | 'pysanka' | 'kozak' | 'litak' | 'kavun' | 'lihtar' | 'glechyk';
export type DeckId = 'chance' | 'chest';
export type TaxId = 'city' | 'luxury';

export interface LocationInfo {
  id: string;
  kind: AssetKind;
  group?: GroupId;
  name: string;
  /** Короткий підпис для клітинки поля. */
  short: string;
  description: string;
}

export interface GroupInfo { id: GroupId; name: string; color: string; ink: string; members: string[] }

export type CellDef =
  | { type: 'start' | 'jail' | 'parking' | 'goToJail' | 'chance' | 'chest' }
  | { type: 'tax'; tax: TaxId }
  | { type: AssetKind; ref: string };

export interface PropertyFinance {
  price: number;
  /** [база, повний набір, 1, 2, 3, 4 будинки, готель] */
  rents: [number, number, number, number, number, number, number];
  houseCost: number;
  mortgage: number;
}
export interface SimpleFinance { price: number; mortgage: number }

export interface BoardConfig {
  id: BoardId;
  name: string;
  size: 32 | 36 | 40 | 44;
  minPlayers: number;
  maxPlayers: number;
  startingCash: number;
  startBonus: number;
  jailFine: number;
  jailMaxTries: number;
  auctionMinStep: number;
  unmortgageFeePercent: number;
  buildingSellPercent: number;
  bank: { houses: number; hotels: number };
  taxes: Record<TaxId, number>;
  transportRent: number[];
  utilityMultiplier: number[];
  cells: CellDef[];
  properties: Record<string, PropertyFinance>;
  transports: Record<string, SimpleFinance>;
  utilities: Record<string, SimpleFinance>;
}

/* ---------- Картки подій ---------- */

export type CardEffect =
  | { type: 'gain'; amount: number }
  | { type: 'pay'; amount: number }
  | { type: 'collectFromEach'; amount: number }
  | { type: 'payEach'; amount: number }
  | { type: 'moveBy'; steps: number }
  | { type: 'moveTo'; ref: string }
  | { type: 'moveToNearest'; kind: 'transport' | 'utility'; rentMultiplier: number }
  | { type: 'goToStart' }
  | { type: 'goToJail' }
  | { type: 'jailFree' }
  | { type: 'payPerBuilding'; house: number; hotel: number };

export interface CardDef {
  id: string;
  deck: DeckId;
  title: string;
  text: string;
  /** Короткий підпис фінансового ефекту для картки. */
  effectLabel: string;
  effects: CardEffect[];
}

/* ---------- Боти ---------- */

export type Difficulty = 'easy' | 'normal' | 'hard' | 'expert';
export type BotStyle = 'aggressive' | 'cautious' | 'trader' | 'builder';
export interface BotProfile { difficulty: Difficulty; style: BotStyle }

/* ---------- Стан ---------- */

export type PlayerId = string;
export type Party = PlayerId | 'bank';

export interface PlayerState {
  id: PlayerId;
  name: string;
  token: TokenId;
  color: string;
  bot: BotProfile | null;
  cash: number;
  pos: number;
  inJail: boolean;
  jailTries: number;
  jailCards: string[];
  bankrupt: boolean;
}

export interface AssetState { owner: PlayerId | null; level: number; mortgaged: boolean }

export type TxKind =
  | 'initial' | 'startBonus' | 'purchase' | 'auction' | 'rent' | 'tax' | 'build' | 'sellBuilding'
  | 'mortgage' | 'unmortgage' | 'jailFine' | 'card' | 'trade' | 'bankruptcy';

export interface Transaction {
  id: number;
  turn: number;
  from: Party;
  to: Party;
  amount: number;
  kind: TxKind;
  /** Ідентифікатор об'єкта або картки. */
  ref?: string;
}

export interface Debt { debtor: PlayerId; creditor: Party; amount: number; kind: TxKind; ref?: string }

export interface AuctionState {
  asset: string;
  bid: number;
  leader: PlayerId | null;
  /** Учасники, що ще не спасували, у порядку ставок. */
  active: PlayerId[];
  turn: PlayerId;
}

export interface TradeSide { cash: number; assets: string[]; jailCards: number }
export interface TradeOffer { from: PlayerId; to: PlayerId; give: TradeSide; get: TradeSide; round: number }

export type Step =
  | { type: 'move'; steps: number }
  | { type: 'effect'; effect: CardEffect; card: string };

export type Phase = 'order' | 'preRoll' | 'buy' | 'auction' | 'debt' | 'postRoll' | 'over';

export type GameEvent = { seq: number; turn: number } & GameEventBody;
export type GameEventBody =
  | { type: 'orderRoll'; player: PlayerId; dice: [number, number] }
  | { type: 'orderDecided'; player: PlayerId }
  | { type: 'turn'; player: PlayerId }
  | { type: 'dice'; player: PlayerId; dice: [number, number]; double: boolean }
  | { type: 'move'; player: PlayerId; from: number; to: number; path: number[]; jump: boolean }
  | { type: 'pay'; from: Party; to: Party; amount: number; kind: TxKind; ref?: string }
  | { type: 'bought'; player: PlayerId; asset: string; price: number; auction: boolean }
  | { type: 'declined'; player: PlayerId; asset: string }
  | { type: 'auctionStart'; asset: string }
  | { type: 'bid'; player: PlayerId; asset: string; amount: number }
  | { type: 'pass'; player: PlayerId; asset: string }
  | { type: 'auctionNoSale'; asset: string }
  | { type: 'card'; player: PlayerId; deck: DeckId; card: string }
  | { type: 'jailed'; player: PlayerId; reason: 'cell' | 'card' | 'doubles' }
  | { type: 'freed'; player: PlayerId; how: 'fine' | 'card' | 'double' | 'forced' }
  | { type: 'jailMiss'; player: PlayerId; tries: number }
  | { type: 'built'; player: PlayerId; asset: string; level: number }
  | { type: 'sold'; player: PlayerId; asset: string; level: number }
  | { type: 'mortgaged'; player: PlayerId; asset: string }
  | { type: 'unmortgaged'; player: PlayerId; asset: string }
  | { type: 'tradeOffered'; offer: TradeOffer }
  | { type: 'tradeAccepted'; offer: TradeOffer }
  | { type: 'tradeDeclined'; offer: TradeOffer }
  | { type: 'tradeCancelled'; offer: TradeOffer }
  | { type: 'debt'; player: PlayerId; creditor: Party; amount: number }
  | { type: 'bankrupt'; player: PlayerId; creditor: Party }
  | { type: 'parking'; player: PlayerId }
  | { type: 'over'; winner: PlayerId; reason: 'lastStanding' | 'time' };

export interface RankEntry {
  player: PlayerId;
  cash: number;
  assets: number;
  buildings: number;
  mortgaged: number;
  total: number;
  bankrupt: boolean;
}

export interface GameOptions {
  boardId: BoardId;
  startingCash: number;
  /** 0 — без обмеження часу. */
  timeLimitMin: 0 | 60 | 90 | 120;
}

/** Публічна частина стану: усе, що дозволено бачити клієнтам і ботам. */
export interface GameView {
  options: GameOptions;
  version: number;
  phase: Phase;
  players: PlayerState[];
  current: PlayerId;
  turn: number;
  round: number;
  /** Гравець, з ходу якого рахуються кола. */
  first: PlayerId;
  orderPending: PlayerId[];
  orderRolls: Record<PlayerId, number>;
  dice: [number, number] | null;
  doubles: number;
  extraRoll: boolean;
  rolled: boolean;
  pendingBuy: string | null;
  assets: Record<string, AssetState>;
  bank: { houses: number; hotels: number };
  auction: AuctionState | null;
  auctionQueue: string[];
  debts: Debt[];
  trade: TradeOffer | null;
  tradesThisTurn: number;
  tradeRefusals: Record<string, number>;
  eliminated: PlayerId[];
  ranking: RankEntry[] | null;
  winner: PlayerId | null;
  endReason: 'lastStanding' | 'time' | null;
  history: { turn: number; worth: Record<PlayerId, number> }[];
  deckCounts: Record<DeckId, number>;
}

/** Повний авторитетний стан. Колоди й черга кроків ніколи не залишають сервер. */
export interface GameState extends GameView {
  steps: Step[];
  decks: Record<DeckId, string[]>;
  ledger: Transaction[];
  events: GameEvent[];
}

/* ---------- Дії ---------- */

export type GameAction =
  | { type: 'rollOrder' }
  | { type: 'roll' }
  | { type: 'payJail' }
  | { type: 'useJailCard' }
  | { type: 'buy' }
  | { type: 'decline' }
  | { type: 'bid'; amount: number }
  | { type: 'pass' }
  | { type: 'build'; asset: string }
  | { type: 'sellBuilding'; asset: string }
  | { type: 'sellGroup'; asset: string }
  | { type: 'mortgage'; asset: string }
  | { type: 'unmortgage'; asset: string }
  | { type: 'offerTrade'; to: PlayerId; give: TradeSide; get: TradeSide }
  | { type: 'acceptTrade' }
  | { type: 'declineTrade' }
  | { type: 'counterTrade'; give: TradeSide; get: TradeSide }
  | { type: 'cancelTrade' }
  | { type: 'declareBankruptcy' }
  | { type: 'endTurn' };

export interface PlayerSetup { id?: PlayerId; name: string; token: TokenId; color: string; bot: BotProfile | null }

export interface Rng { /** Ціле з проміжку [0, max). */ int(max: number): number }
