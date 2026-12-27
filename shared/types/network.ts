import type { BotProfile, GameEvent, GameView, PlayerId, TokenId, Transaction } from './index';
import type { RoomSettings } from '@shared/schemas';

export interface SeatView {
  id: PlayerId; name: string; token: TokenId; color: string; ready: boolean; online: boolean;
  bot: BotProfile | null; /** Людину тимчасово або назавжди замінює бот. */ replaced: boolean; votes: number;
}
export interface RoomView {
  code: string; host: PlayerId; status: 'lobby' | 'playing' | 'over'; settings: RoomSettings; seats: SeatView[];
  /** Залишок часу партії та рішення, мс; null — без ліміту. */
  timeLeft: number | null; decisionLeft: number | null;
}
export interface ChatLine { id: number; seat: PlayerId; name: string; text: string; at: number }
/** Незавершені партії гравця в меню. */
export interface SaveSummary { id: string; version: number; turn: number; names: string[]; humans: number; at: number }
export interface RoomSummary { code: string; status: 'lobby' | 'playing' | 'over'; turn: number; names: string[]; at: number }
export type ServerMessage =
  | { t: 'welcome'; code: string; seat: PlayerId; secret: string; room: RoomView; chat: ChatLine[]; /** Через скільки мс клієнтові варто непомітно відкрити нове з'єднання. */ ttl?: number }
  | { t: 'room'; room: RoomView }
  /** Повна синхронізація: під час старту, перепідключення або розриву послідовності. */
  | { t: 'sync'; view: GameView; events: GameEvent[]; ledger: Transaction[]; room: RoomView }
  | { t: 'update'; view: GameView; events: GameEvent[]; ledger: Transaction[]; room: RoomView }
  | { t: 'ack'; id: string; ok: boolean; code?: string; message?: string }
  | { t: 'chat'; line: ChatLine }
  | { t: 'error'; code: string; message: string }
  | { t: 'kicked' }
  | { t: 'pong' };
