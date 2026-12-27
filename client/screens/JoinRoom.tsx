import { useState } from 'react';
import { playerName, roomCode } from '@shared/schemas';
import { useSettings } from '@client/game/settings';
import { game, useGame } from '@client/game/store';
import { joinRoom } from '@client/game/online';
import { Btn, Field, IconBtn } from '@client/components/ui';

export const codeFromLink = (): string => new URLSearchParams(location.search).get('room')?.toUpperCase().slice(0, 6) ?? '';
export function JoinRoom() {
  const s = useSettings(), wait = useGame(x => x.connection === 'connecting'), [name, setName] = useState(s.name), [code, setCode] = useState(codeFromLink);
  const okCode = roomCode.safeParse(code).success, okName = playerName.safeParse(name).success;
  return (
    <main className="page narrow">
      <header className="page-head"><IconBtn icon="back" label="Назад" onClick={() => { history.replaceState(null, '', location.pathname); game().set({ screen: 'menu' }); }} /><h1>Приєднатися до кімнати</h1></header>
      <form className="panel" onSubmit={e => { e.preventDefault(); if (okCode && okName) { s.set({ name: name.trim() }); joinRoom(code, name.trim()); } }}>
        <Field label="Код кімнати" hint="Шість символів. Його бачить господар кімнати; у запрошенні за посиланням код уже вписано."><input className="input code-input" autoFocus={!code} value={code} maxLength={6} autoCapitalize="characters" autoComplete="off" spellCheck={false} aria-label="Код кімнати" onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} /></Field>
        <Field label="Ваше ім'я"><input className="input" autoFocus={!!code} value={name} maxLength={18} aria-label="Ваше ім'я" onChange={e => setName(e.target.value)} /></Field>
        <Btn type="submit" kind="main" big disabled={!okCode || !okName || wait}>{wait ? 'З\'єднуємося…' : 'Приєднатися'}</Btn>
      </form>
    </main>
  );
}
