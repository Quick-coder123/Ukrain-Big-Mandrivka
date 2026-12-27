import { useState } from 'react';
import type { BotProfile, BotStyle, Difficulty, TokenId } from '@shared/types';
import { playerName, type RoomSettings } from '@shared/schemas';
import { BOARDS, boardForPlayers } from '@shared/config';
import { BOT_NAMES, BOT_STYLES, DIFFICULTIES, PLAYER_COLORS, TOKENS } from '@shared/constants';
import { useSettings } from '@client/game/settings';
import { game, useGame } from '@client/game/store';
import { startLocal } from '@client/game/local';
import { createRoom } from '@client/game/online';
import { Btn, Field, IconBtn, Range, Segmented, Sheet, Switch, TokenImg, TokenPicker } from '@client/components/ui';
import { DEFAULTS, RuleFields } from './Setup';

interface Seat { key: number; name: string; token: TokenId; bot: BotProfile | null }
let key = 0;
const freeToken = (l: Seat[]) => TOKENS.find(t => !l.some(s => s.token === t.id))!.id;
function addSeat(l: Seat[], bot: Difficulty | null, name?: string): Seat[] {
  const nb = l.filter(s => s.bot).length, nh = l.length - nb;
  return [...l, { key: ++key, token: freeToken(l), name: name || (bot ? BOT_NAMES.find(n => !l.some(s => s.name === n))! : `Гравець ${nh + 1}`), bot: bot && { difficulty: bot, style: BOT_STYLES[nb % 4].id } }];
}
export function CreateGame() {
  const mode = useGame(s => s.createMode), saved = useSettings(s => s.name), setS = useSettings(s => s.set);
  const [name, setName] = useState(saved), [level, setLevel] = useState<Difficulty>('normal'), [rules, setRules] = useState<RoomSettings>(() => ({ ...DEFAULTS, ...useSettings.getState().rules })), [hide, setHide] = useState(false), [pick, setPick] = useState<number | null>(null);
  const [seats, setSeats] = useState<Seat[]>(() => { let l = addSeat([], null, mode === 'bots' ? saved || 'Гравець' : 'Гравець 1'); if (mode === 'local') l = addSeat(l, null); else for (let i = 0; i < 3; i++) l = addSeat(l, 'normal'); return l; });
  const patch = (k: number, p: Partial<Seat>) => setSeats(l => l.map(s => (s.key === k ? { ...s, ...p } : s)));
  const names = seats.map(s => s.name.trim()), bad = mode === 'online' ? !playerName.safeParse(name).success : names.some(n => !playerName.safeParse(n).success) || new Set(names).size < names.length;
  const setBots = (n: number) => setSeats(l => { let r = l.slice(0, 1 + n); while (r.length < 1 + n) r = addSeat(r, level); return r; });
  const start = () => {
    setS({ rules });
    if (mode === 'online') { setS({ name: name.trim() }); return createRoom(name.trim(), rules); }
    if (mode === 'bots') setS({ name: names[0] });
    const boardId = rules.board === 'auto' ? boardForPlayers(seats.length) : rules.board;
    startLocal({ boardId, startingCash: rules.startingCash || BOARDS[boardId].startingCash, timeLimitMin: rules.timeLimitMin }, seats.map((s, i) => ({ name: names[i], token: s.token, color: PLAYER_COLORS[i], bot: s.bot })), hide);
  };
  const picking = seats.findIndex(s => s.key === pick);
  return (
    <main className="page">
      <header className="page-head"><IconBtn icon="back" label="Назад" onClick={() => game().set({ screen: 'menu' })} /><h1>{{ bots: 'Гра проти комп\'ютера', local: 'Гра на одному пристрої', online: 'Нова онлайн-кімната' }[mode]}</h1></header>
      <div className={`page-grid${mode === 'online' ? ' single' : ''}`}>
        {mode !== 'online' && <section className="panel"><h2>Гравці</h2>
          {mode === 'bots' && <><Range label="Суперників" value={seats.length - 1} min={1} max={7} onChange={setBots} />
            <Field label="Рівень усіх суперників" hint={DIFFICULTIES.find(d => d.id === level)!.hint}><Segmented label="Рівень" value={level} onChange={d => { setLevel(d); setSeats(l => l.map(s => (s.bot ? { ...s, bot: { ...s.bot, difficulty: d } } : s))); }} options={DIFFICULTIES} /></Field></>}
          <ul className="seats">{seats.map((s, i) => (
            <li key={s.key} style={{ '--c': PLAYER_COLORS[i] } as React.CSSProperties}>
              <button type="button" className="seat-token" aria-label={`Фішка гравця ${s.name}: змінити`} onClick={() => setPick(s.key)}><TokenImg id={s.token} color={PLAYER_COLORS[i]} size={54} /><small>змінити</small></button>
              <div className="seat-main"><input className="input" value={s.name} maxLength={18} aria-label={`Ім'я ${i + 1}`} onChange={e => patch(s.key, { name: e.target.value })} />
                {s.bot && <div className="seat-bot"><select aria-label={`Рівень: ${s.name}`} value={s.bot.difficulty} onChange={e => patch(s.key, { bot: { ...s.bot!, difficulty: e.target.value as Difficulty } })}>{DIFFICULTIES.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select><select aria-label={`Стиль: ${s.name}`} value={s.bot.style} onChange={e => patch(s.key, { bot: { ...s.bot!, style: e.target.value as BotStyle } })}>{BOT_STYLES.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>}</div>
              {(mode === 'local' ? seats.length > 2 && (s.bot || seats.filter(x => !x.bot).length > 1) : i > 0 && seats.length > 2) && <IconBtn icon="close" label={`Прибрати: ${s.name}`} onClick={() => setSeats(l => l.filter(x => x.key !== s.key))} />}
            </li>))}</ul>
          {mode === 'local' && seats.length < 8 && <div className="act-row"><Btn icon="plus" onClick={() => setSeats(l => addSeat(l, null))}>Додати гравця</Btn><Btn icon="bot" onClick={() => setSeats(l => addSeat(l, 'normal'))}>Додати бота</Btn></div>}
        </section>}
        <section className="panel"><h2>Налаштування партії</h2>
          {mode === 'online' && <Field label="Ваше ім'я"><input className="input" autoFocus value={name} maxLength={18} aria-label="Ваше ім'я" placeholder="Як вас бачитимуть інші" onChange={e => setName(e.target.value)} /></Field>}
          <RuleFields s={rules} set={p => setRules(r => ({ ...r, ...p }))} count={mode === 'online' ? rules.seats : seats.length} online={mode === 'online'} />
          {mode === 'local' && <Switch label="Приховувати фінанси" hint="Між ходами екран закривається, доки пристрій не передадуть; баланси суперників не показуються" on={hide} onChange={setHide} />}
        </section>
      </div>
      <footer className="page-foot"><p className="note">{bad ? (mode === 'online' ? 'Вкажіть ім\'я, до 18 символів.' : 'Імена мають бути різними й не порожніми.') : ''}</p><Btn kind="main" big disabled={bad} onClick={start}>{mode === 'online' ? 'Створити кімнату' : 'Почати партію'}</Btn></footer>
      {picking >= 0 && <Sheet title={`Фішка: ${seats[picking].name}`} onClose={() => setPick(null)}><TokenPicker value={seats[picking].token} taken={seats.map(s => s.token)} color={PLAYER_COLORS[picking]} onPick={t => { patch(seats[picking].key, { token: t }); setPick(null); }} /></Sheet>}
    </main>
  );
}
