import { useEffect } from 'react';
import { audio } from '@client/audio/audio';
import { game, useGame } from '@client/game/store';
import { enterRoom, savedRoom } from '@client/game/online';
import { adoptKey, startCloud } from '@client/game/cloud';
import { UnfinishedDialog } from '@client/screens/Unfinished';
import { useSettings } from '@client/game/settings';
import { MainMenu } from '@client/screens/MainMenu';
import { CreateGame } from '@client/screens/CreateGame';
import { JoinRoom, codeFromLink } from '@client/screens/JoinRoom';
import { Lobby } from '@client/screens/Lobby';
import { GameScreen } from '@client/screens/GameScreen';
import { ExitDialog, RulesDialog, SettingsDialog } from '@client/ui/System';

/** До першого запиту: далі все робиться вже від імені перенесеного ключа. */
const moved = adoptKey();
export function App() {
  const screen = useGame(s => s.screen), dialog = useGame(s => s.dialog), toast = useGame(s => s.toast), view = useGame(s => !!s.view), calm = useSettings(s => s.reducedMotion);
  useEffect(() => {
    const unlock = () => audio.unlock();
    addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);
    if (moved) game().say('Партії та налаштування перенесено на цей пристрій');
    startCloud();
    const code = codeFromLink();
    // Запрошення відкриває вхід; якщо це вже наша кімната — повертає на своє місце.
    if (code) { if (savedRoom()?.code === code) enterRoom(code); else game().set({ screen: 'join' }); }
    return () => { removeEventListener('pointerdown', unlock); removeEventListener('keydown', unlock); };
  }, []);
  useEffect(() => { void audio.track(screen === 'game' ? 'music-game' : 'music-menu'); if (screen !== 'game') scrollTo(0, 0); }, [screen]);
  useEffect(() => { document.documentElement.classList.toggle('calm', calm); }, [calm]);
  const close = () => game().open(null);
  return <>
    {screen === 'menu' && <MainMenu />}{screen === 'create' && <CreateGame />}{screen === 'join' && <JoinRoom />}{screen === 'lobby' && <Lobby />}{screen === 'game' && view && <GameScreen />}
    {dialog?.type === 'settings' && <SettingsDialog tab={dialog.tab} onClose={close} />}{dialog?.type === 'rules' && <RulesDialog onClose={close} />}{dialog?.type === 'unfinished' && <UnfinishedDialog onClose={close} />}{dialog?.type === 'exit' && <ExitDialog onClose={close} />}
    {toast && <div className={`toast${toast.bad ? ' bad' : ''}`} role={toast.bad ? 'alert' : 'status'} popover="manual" ref={e => { if (e && !e.matches(':popover-open')) e.showPopover?.(); }} key={toast.id}>{toast.text}</div>}
  </>;
}
