import type { RoomSnapshot } from '@server/network/room';
import type { PlayerId } from '@shared/types';
import type { RoomSummary, SaveSummary } from '@shared/types/network';

/** Кімнату тим часом змінив інший процес: треба взяти свіжий стан і повторити. */
export class Conflict extends Error { constructor() { super('Стан кімнати вже змінився'); } }

export interface Seated { code: string; seat: PlayerId; conn: string }
export interface Remote { rev: number; /** Місце → з'єднання, яке зараз на зв'язку в будь-якому процесі. */ online: Map<PlayerId, string> }
/** Узгодження кількох процесів, що ведуть ті самі кімнати (наприклад, екземпляри Vercel). */
export interface Cluster {
  peek(codes: string[]): Promise<Map<string, Remote>>;
  /** Нове з'єднання місця: витісняє попереднє. */
  enter(s: Seated): Promise<void>;
  beat(s: Seated[]): Promise<void>;
  /** Гравець вийшов: від цієї миті рахуємо, скільки кімната порожня. */
  gone(s: Seated): Promise<void>;
}
/** Після стількох мс без сигналу гравця вважаємо відсутнім. */
export const PRESENCE_MS = 35000;

/** Незавершені партії та налаштування гравця. Власника позначає SHA-256 його ключа. */
export interface Profiles {
  me(owner: string): Promise<{ settings: unknown; settingsAt: number; saves: SaveSummary[]; rooms: RoomSummary[] }>;
  putSettings(owner: string, settings: unknown, at: number): Promise<void>;
  /** Старіша версія партії не перезаписує новішу. false — вичерпано ліміт партій. */
  putSave(owner: string, s: SaveSummary, data: Buffer): Promise<boolean>;
  getSave(owner: string, id: string): Promise<Buffer | null>;
  delSave(owner: string, id: string): Promise<void>;
}
export const MAX_SAVES = 40;

/** Сховище кімнат. Запис має завершитися до того, як результат дії побачать гравці. */
export interface Store {
  readonly cluster?: Cluster;
  readonly profiles: Profiles;
  init(): Promise<void>;
  /** Записує room.rev, якщо у сховищі саме попередня версія; інакше — Conflict. */
  save(room: RoomSnapshot): Promise<void>;
  load(code: string): Promise<RoomSnapshot | null>;
  exists(code: string): Promise<boolean>;
  /** Видаляє партії, у яких стільки часу нікого немає: кімнати (крім live — у них зараз є гравці) і збережені партії. Повертає коди видалених кімнат. */
  prune(emptyMs: number, live: string[]): Promise<string[]>;
  close(): Promise<void>;
}
export const ownersOf = (r: RoomSnapshot): string[] => r.seats.filter(s => s.secretHash && !s.left).map(s => s.secretHash!);
export const roomSummary = (r: RoomSnapshot): RoomSummary => ({ code: r.code, status: r.status, turn: r.game?.turn ?? 0, names: r.seats.map(s => s.name), at: r.updatedAt });
