import { useState } from 'react';
import { playerKey, useCloud } from '@client/game/cloud';
import { type LocalInfo, deleteLocal, resumeLocal, unfinishedLocal } from '@client/game/local';
import { enterRoom, savedRoom } from '@client/game/online';
import type { RoomSummary } from '@shared/types/network';
import { Btn, Sheet } from '@client/components/ui';

export type Unfinished = { kind: 'local'; at: number; g: LocalInfo } | { kind: 'room'; at: number; g: RoomSummary };
/** Усі незавершені партії: з цього пристрою та зі сховища, найновіші — перші. */
export function useUnfinished(): Unfinished[] {
  const { state, saves, rooms } = useCloud(), last = savedRoom();
  // Сервер знає всі незавершені кімнати цього ключа: якщо останньої серед них немає, вона вже дограна.
  const room = last && state === 'ok' && last.secret === playerKey() ? null : last;
  const known: RoomSummary[] = room && !rooms.some(r => r.code === room.code) ? [{ code: room.code, status: 'playing', turn: 0, names: [], at: room.at ?? 0 }, ...rooms] : rooms;
  return [...unfinishedLocal(saves).map(g => ({ kind: 'local' as const, at: g.at, g })), ...known.map(g => ({ kind: 'room' as const, at: g.at, g }))].sort((a, b) => b.at - a.at);
}
export const openUnfinished = (u: Unfinished): void => { if (u.kind === 'local') void resumeLocal(u.g.id); else enterRoom(u.g.code); };
const when = (at: number): string => (at ? new Date(at).toLocaleString('uk-UA', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '');

export function UnfinishedDialog({ onClose }: { onClose: () => void }) {
  const list = useUnfinished(), [ask, setAsk] = useState<string | null>(null);
  return <Sheet title="Незавершені партії" onClose={onClose}>
    <p className="hint">Партія, у якій 30 хвилин нікого немає, видаляється.</p>
    {!list.length && <p>Незавершених партій немає.</p>}
    <ul className="unfinished">{list.map(u => {
      const id = u.kind === 'local' ? u.g.id : u.g.code;
      return <li key={id}>
        <div><b>{u.kind === 'room' ? `Кімната ${u.g.code}` : u.g.humans > 1 ? 'На одному пристрої' : 'Проти комп\'ютера'}</b><small>{[u.kind === 'room' && u.g.status === 'lobby' ? 'партію ще не почато' : u.g.turn ? `хід ${u.g.turn}` : '', when(u.at)].filter(Boolean).join(' · ')}</small>{!!u.g.names.length && <small>{u.g.names.join(', ')}</small>}</div>
        <div className="act-row">{ask === id && u.kind === 'local'
          ? <><Btn kind="danger" onClick={() => { deleteLocal(u.g.id); setAsk(null); }}>Видалити назавжди</Btn><Btn onClick={() => setAsk(null)}>Лишити</Btn></>
          : <><Btn kind="main" onClick={() => openUnfinished(u)}>Продовжити</Btn>{u.kind === 'local' && <Btn onClick={() => setAsk(id)}>Видалити</Btn>}</>}</div>
      </li>;
    })}</ul>
  </Sheet>;
}
