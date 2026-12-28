import { create } from 'zustand';
import type { GameAction, GameEvent, GameView, PlayerId, Transaction } from '@shared/types';
import type { ChatLine, RoomView } from '@shared/types/network';

export type Screen = 'menu' | 'create' | 'join' | 'lobby' | 'game';
export type Dialog =
  | { type: 'asset'; ref: string } | { type: 'cell'; index: number } | { type: 'manage'; tab: 'all' | 'build' | 'mortgage' } | { type: 'trade'; to?: PlayerId; counter?: boolean } | { type: 'player'; id: PlayerId }
  | { type: 'stats' } | { type: 'history' } | { type: 'chat' } | { type: 'settings'; tab: 'sound' | 'graphics' | 'network' } | { type: 'rules' } | { type: 'exit' } | { type: 'unfinished' };

/** Джерело партії: локальний рушій або сервер. Інтерфейс не знає різниці. */
export interface Session {
  kind: 'local' | 'online';
  send(a: GameAction): void;
  /** Режисер показав усе отримане: локальний хост може запускати бота. */
  idle(): void;
  leave(): void;
}
/** Що показує камера: усе поле, кубики чи фішку. to — клітинка, куди йде фішка. */
export type Shot = { kind: 'board' } | { kind: 'dice' } | { kind: 'token'; player: PlayerId; to: number };
export const WHOLE: Shot = { kind: 'board' };
export interface Popup { id: number; player: PlayerId; amount: number }
export interface CardShow { player: PlayerId; card: string; done: () => void; auto: boolean }

interface Store {
  screen: Screen; createMode: 'bots' | 'local' | 'online'; dialog: Dialog | null; session: Session | null;
  /** Стан, показаний на екрані; може відставати від отриманого, доки триває анімація. */
  view: GameView | null; busy: boolean; pending: boolean;
  events: GameEvent[]; ledger: Transaction[]; room: RoomView | null; roomAt: number; chat: ChatLine[]; unread: number; connection: 'ok' | 'lost' | 'connecting';
  /** Місця, якими керують із цього пристрою. */
  mine: PlayerId[]; viewer: PlayerId | null; hideFinance: boolean; /** Локальний годинник партії, мс. */ timeLeft: number | null;
  shot: Shot; card: CardShow | null; popups: Popup[]; toast: { id: number; text: string; bad: boolean } | null;
  set(p: Partial<Store>): void;
  open(d: Dialog | null): void;
  say(text: string, bad?: boolean): void;
}
let n = 0;
export const useGame = create<Store>()(set => ({
  screen: 'menu', createMode: 'bots', dialog: null, session: null, view: null, busy: false, pending: false, events: [], ledger: [], room: null, roomAt: 0, chat: [], unread: 0, connection: 'ok',
  mine: [], viewer: null, hideFinance: false, timeLeft: null, shot: WHOLE, card: null, popups: [], toast: null,
  set: p => set(p),
  open: dialog => set({ dialog }),
  say: (text, bad = false) => {
    const id = ++n;
    set({ toast: { id, text, bad } });
    setTimeout(() => set(s => (s.toast?.id === id ? { toast: null } : {})), 3600);
  },
}));
export const game = useGame.getState;
export function resetGame(): void {
  game().set({ session: null, view: null, busy: false, pending: false, events: [], ledger: [], room: null, chat: [], unread: 0, mine: [], viewer: null, hideFinance: false, timeLeft: null, shot: WHOLE, card: null, popups: [], dialog: null, connection: 'ok' });
}
