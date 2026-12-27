import { useEffect, useMemo } from 'react';
import type { PlayerState } from '@shared/types';
import { BOARDS } from '@shared/config';
import { PLAYER_COLORS, TOKENS } from '@shared/constants';
import { BoardCanvas, supportsWebGL } from '@client/board/BoardCanvas';
import { preloadModels } from '@client/tokens/models';
import { graphicsOf, useSettings } from '@client/game/settings';
import { game } from '@client/game/store';
import { syncCloud } from '@client/game/cloud';
import { openUnfinished, useUnfinished } from './Unfinished';
import { Btn, IconBtn } from '@client/components/ui';
import { openSettings } from '@client/ui/System';

const CAST: PlayerState[] = TOKENS.map((t, i) => ({ id: t.id, name: t.name, token: t.id, color: PLAYER_COLORS[i], bot: null, cash: 0, pos: [0, 5, 11, 15, 20, 26, 31, 37][i], inJail: false, jailTries: 0, jailCards: [], bankrupt: false }));
export function MainMenu() {
  const list = useUnfinished(), local = list.find(u => u.kind === 'local'), room = list.find(u => u.kind === 'room'), more = list.length - +!!local - +!!room, muted = useSettings(s => s.muted), set = useSettings(s => s.set), go = game().set, gl = useMemo(supportsWebGL, []);
  useEffect(() => { const q = useSettings.getState(); if (gl) preloadModels(graphicsOf(q.quality, q.shadows).mobile); }, [gl]);
  useEffect(() => { void syncCloud(); }, []);
  return (
    <main className="menu">
      {gl && <div className="menu-scene" aria-hidden><BoardCanvas board={BOARDS.b40} attract players={CAST} /></div>}
      <div className="menu-panel">
        <h1><small>Україна</small>Велика Мандрівка</h1>
        <p className="lead">Настільна економічна гра для 2–8 гравців: міста, вокзали, угоди й готелі.</p>
        <nav aria-label="Головне меню">
          {local && <Btn kind="gold" big icon="clock" onClick={() => openUnfinished(local)}>Продовжити партію, хід {local.g.turn}</Btn>}
          {room && <Btn kind="gold" big icon="globe" onClick={() => openUnfinished(room)}>Повернутися в кімнату {room.g.code}</Btn>}
          {more > 0 && <Btn big icon="list" onClick={() => game().open({ type: 'unfinished' })}>Усі незавершені партії: {list.length}</Btn>}
          <Btn kind={local || room ? 'plain' : 'main'} big icon="bot" onClick={() => go({ screen: 'create', createMode: 'bots' })}>Проти комп'ютера</Btn>
          <Btn big icon="user" onClick={() => go({ screen: 'create', createMode: 'local' })}>Разом на одному пристрої</Btn>
          <Btn big icon="globe" onClick={() => go({ screen: 'create', createMode: 'online' })}>Створити онлайн-кімнату</Btn>
          <Btn big icon="door" onClick={() => go({ screen: 'join' })}>Приєднатися за кодом</Btn>
        </nav>
        <div className="menu-tools"><IconBtn icon={muted ? 'mute' : 'sound'} label={muted ? 'Увімкнути звук' : 'Вимкнути звук'} onClick={() => set({ muted: !muted })} /><IconBtn icon="gear" label="Налаштування" onClick={() => openSettings('sound')} /><Btn kind="ghost" icon="book" onClick={() => game().open({ type: 'rules' })}>Правила</Btn></div>
      </div>
    </main>
  );
}
