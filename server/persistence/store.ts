import type { RoomSnapshot } from '@server/network/room';

/** Сховище кімнат. Запис має завершитися до того, як результат дії побачать гравці. */
export interface Store {
  init(): Promise<void>;
  save(room: RoomSnapshot): Promise<void>;
  load(code: string): Promise<RoomSnapshot | null>;
  exists(code: string): Promise<boolean>;
  /** Незавершені кімнати для відновлення після перезапуску сервера. */
  active(): Promise<string[]>;
  prune(olderThanMs: number): Promise<number>;
  close(): Promise<void>;
}
