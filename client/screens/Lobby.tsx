import { useState } from 'react';
import type { Difficulty } from '@shared/types';
import { DIFFICULTIES } from '@shared/constants';
import { game, useGame } from '@client/game/store';
import { online } from '@client/game/online';
import { serverUrl } from '@client/game/settings';
import { levelName } from '@client/ui/table';
import { Chat } from '@client/ui/Info';
import { Btn, IconBtn, Segmented, TokenImg, TokenPicker } from '@client/components/ui';
import { BOARDS, boardForPlayers, money } from '@shared/config';
import { RuleFields } from './Setup';

/** Посилання веде на сервер кімнати — тож правильне й у застосунках, де власної вебадреси немає. */
const inviteLink = (code: string): string => {
  const base = serverUrl().replace(/^ws/, 'http').replace(/\/ws$/, '') || location.origin;
  return `${base}/?room=${code}`;
};
async function copy(text: string, ok: string): Promise<void> { try { await navigator.clipboard.writeText(text); game().say(ok); } catch { game().say(`Скопіюйте вручну: ${text}`); } }
export function Lobby() {
  const room = useGame(s => s.room), me = useGame(s => s.viewer), lost = useGame(s => s.connection !== 'ok'), [level, setLevel] = useState<Difficulty>('normal');
  if (!room) return null;
  const host = room.host === me, seat = room.seats.find(s => s.id === me)!, req = online()!, count = Math.max(2, room.seats.length), link = inviteLink(room.code), s = room.settings, b = BOARDS[s.board === 'auto' ? boardForPlayers(count) : s.board];
  const waiting = room.seats.filter(x => !x.ready && x.id !== room.host), free = s.seats - room.seats.length;
  return (
    <main className="page">
      <header className="page-head"><IconBtn icon="back" label="Вийти з кімнати" onClick={() => game().session?.leave()} /><h1>Кімната <span className="room-code">{room.code}</span></h1></header>
      <div className="invite"><Btn kind="gold" icon="copy" onClick={() => void copy(link, 'Посилання скопійовано')}>Скопіювати запрошення</Btn><Btn icon="copy" onClick={() => void copy(room.code, 'Код скопійовано')}>Скопіювати код</Btn>{'share' in navigator && <Btn icon="send" onClick={() => void navigator.share({ title: 'Україна: Велика Мандрівка', url: link }).catch(() => undefined)}>Надіслати</Btn>}</div>
      <div className="page-grid">
        <section className="panel"><h2>Гравці, {room.seats.length} з {s.seats}</h2>
          <ul className="seats">{room.seats.map(p => <li key={p.id} style={{ '--c': p.color } as React.CSSProperties}><TokenImg id={p.token} color={p.color} size={54} /><div className="seat-main"><b>{p.name}{p.id === me && ' (ви)'}</b><small>{p.id === room.host ? 'Господар кімнати' : p.bot ? `Бот · ${levelName(p.bot.difficulty)}` : !p.online ? 'Не в мережі' : p.ready ? 'Готовий до гри' : 'Ще не готовий'}</small></div><span className={`ready${p.ready ? ' yes' : ''}`} aria-hidden />{host && p.id !== me && <IconBtn icon="close" label={`Вилучити: ${p.name}`} onClick={() => req.request({ t: 'kick', seat: p.id })} />}</li>)}
            {Array.from({ length: Math.max(0, free) }, (_, i) => <li key={i} className="free">Вільне місце</li>)}</ul>
          {host && free > 0 && <div className="add-bot"><Segmented label="Рівень бота" value={level} onChange={setLevel} options={DIFFICULTIES} /><Btn icon="bot" onClick={() => req.request({ t: 'addBot', difficulty: level })}>Додати бота</Btn></div>}
          <h2>Ваша фішка</h2><TokenPicker value={seat.token} taken={room.seats.map(x => x.token)} color={seat.color} onPick={token => req.request({ t: 'token', token })} />
        </section>
        <div className="col"><section className="panel"><h2>Правила кімнати</h2>{host ? <RuleFields s={s} set={p => req.request({ t: 'settings', settings: { ...s, ...p } })} count={count} online minSeats={room.seats.length} />
          : <dl className="stats"><div><dt>Поле</dt><dd>{b.name}, {b.size}</dd></div><div><dt>Капітал</dt><dd>{money(s.startingCash || b.startingCash)}</dd></div><div><dt>Тривалість</dt><dd>{s.timeLimitMin ? `${s.timeLimitMin} хв` : 'без ліміту'}</dd></div><div><dt>Час на рішення</dt><dd>{s.turnSeconds ? `${s.turnSeconds} с` : 'без ліміту'}</dd></div><div><dt>Якщо гравець зник</dt><dd>{{ bot: 'грає бот', vote: 'голосування', wait: 'чекаємо' }[s.onDisconnect]}</dd></div></dl>}</section>
          <section className="panel"><h2>Чат</h2><Chat /></section></div>
      </div>
      <footer className="page-foot"><p className="note">{lost ? 'Відновлюємо з\'єднання…' : host ? (room.seats.length < 2 ? 'Запросіть друзів або додайте бота.' : waiting.length ? `Чекаємо на готовність: ${waiting.map(x => x.name).join(', ')}` : 'Усі готові.') : seat.ready ? 'Господар розпочне партію.' : 'Позначте готовність, коли правила підходять.'}</p>
        {host ? <Btn kind="main" big disabled={lost || room.seats.length < 2 || waiting.length > 0} onClick={() => req.request({ t: 'start' })}>Почати партію</Btn> : <Btn kind={seat.ready ? 'plain' : 'main'} big icon="check" disabled={lost} onClick={() => req.request({ t: 'ready', ready: !seat.ready })}>{seat.ready ? 'Скасувати готовність' : 'Готовність'}</Btn>}</footer>
    </main>
  );
}
