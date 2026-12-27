import type { RoomSettings } from '@shared/schemas';
import { BOARDS, BOARD_IDS, boardForPlayers, money } from '@shared/config';
import { TIME_LIMITS } from '@shared/constants';
import { Field, Range, Segmented, Switch } from '@client/components/ui';

export const DEFAULTS: RoomSettings = { seats: 4, board: 'auto', startingCash: 0, timeLimitMin: 0, turnSeconds: 0, onDisconnect: 'bot' };
/** Налаштування партії: спільні для локальної та мережевої гри. */
export function RuleFields({ s, set, count, online, minSeats = 2 }: { s: RoomSettings; set: (p: Partial<RoomSettings>) => void; count: number; online?: boolean; minSeats?: number }) {
  const board = BOARDS[s.board === 'auto' ? boardForPlayers(count) : s.board];
  return <>
    {online && <Range label="Місць у кімнаті" value={s.seats} min={Math.max(2, minSeats)} max={8} onChange={seats => set({ seats })} />}
    <Field label="Поле" hint={s.board === 'auto' ? `Для ${count} гравців: «${board.name}», ${board.size} клітинок.` : `Рекомендовано для ${board.minPlayers === board.maxPlayers ? board.minPlayers : `${board.minPlayers}–${board.maxPlayers}`} гравців.`}>
      <Segmented label="Поле" value={s.board} onChange={b => set({ board: b })} options={[{ id: 'auto' as const, name: 'Авто' }, ...BOARD_IDS.map(id => ({ id, name: `${BOARDS[id].size}` }))]} /></Field>
    <Switch label="Рекомендований капітал" hint={`${money(board.startingCash)} — збалансовано для цього поля`} on={!s.startingCash} onChange={on => set({ startingCash: on ? 0 : board.startingCash })} />
    {!!s.startingCash && <Range label="Стартовий капітал" value={s.startingCash} min={5000} max={30000} step={500} format={money} onChange={startingCash => set({ startingCash })} />}
    <Field label="Тривалість партії" hint={s.timeLimitMin ? 'Після завершення часу перемагає найбільший капітал.' : 'Класична партія: до останнього гравця.'}><Segmented label="Тривалість" value={s.timeLimitMin} onChange={timeLimitMin => set({ timeLimitMin })} options={TIME_LIMITS.map(t => ({ id: t, name: t ? `${t} хв` : 'Без ліміту' }))} /></Field>
    {online && <><Field label="Час на рішення"><Segmented label="Час на рішення" value={s.turnSeconds} onChange={turnSeconds => set({ turnSeconds })} options={([0, 45, 90, 180] as const).map(t => ({ id: t, name: t ? `${t} с` : 'Без ліміту' }))} /></Field>
      <Field label="Якщо гравець зник" hint={{ bot: 'Через 45 секунд за нього грає бот. Повернувшись, гравець забирає місце.', vote: 'Бот замінить гравця, коли погодяться всі присутні.', wait: 'Партія чекає на повернення.' }[s.onDisconnect]}><Segmented label="Якщо гравець зник" value={s.onDisconnect} onChange={onDisconnect => set({ onDisconnect })} options={[{ id: 'bot', name: 'Бот' }, { id: 'vote', name: 'Голосування' }, { id: 'wait', name: 'Чекати' }]} /></Field></>}
  </>;
}
