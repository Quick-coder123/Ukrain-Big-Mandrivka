import type { TokenId, BotStyle, Difficulty } from '@shared/types';

export const TOKENS: { id: TokenId; name: string }[] = [
  { id: 'tryzub', name: 'Тризуб' }, { id: 'kalyna', name: 'Калина' },
  { id: 'pysanka', name: 'Писанка' }, { id: 'kozak', name: 'Козак' },
  { id: 'litak', name: 'Літак' }, { id: 'kavun', name: 'Кавун' },
  { id: 'lihtar', name: 'Ліхтар' }, { id: 'glechyk', name: 'Глечик' },
];

/** Кольори власників: розрізняються за тоном і світлістю. */
/** Версія графіки: збільшити після заміни моделей чи мініатюр, інакше браузер ще добу показуватиме старі. */
export const ART = 2;
export const PLAYER_COLORS = ['#e4572e', '#1f8a70', '#2f6fde', '#f2b705', '#8e44ad', '#0fb5c9', '#d6336c', '#6b4f2a'];

export const DIFFICULTIES: { id: Difficulty; name: string; hint: string }[] = [
  { id: 'easy', name: 'Легкий', hint: 'Приймає переважно очевидні рішення' },
  { id: 'normal', name: 'Звичайний', hint: 'Оцінює вигідність купівлі, оренди й будівництва' },
  { id: 'hard', name: 'Складний', hint: 'Веде економічну стратегію, зважує ризики, торгує' },
  { id: 'expert', name: 'Експертний', hint: 'Рахує набори, прибутки, ризики банкрутства та шанси суперників' },
];
export const BOT_STYLES: { id: BotStyle; name: string }[] = [
  { id: 'aggressive', name: 'Агресивна купівля' }, { id: 'cautious', name: 'Обережне накопичення' },
  { id: 'trader', name: 'Активна торгівля' }, { id: 'builder', name: 'Стратегія будівництва' },
];
export const BOT_NAMES = ['Оксана', 'Тарас', 'Соломія', 'Богдан', 'Леся', 'Остап', 'Мавка', 'Северин'];
/** Партію, у якій стільки часу нікого немає, видаляємо. */
export const EMPTY_GAME_MS = 30 * 60000;
export const HOTEL_LEVEL = 5;
export const MAX_TRADES_PER_TURN = 5;
export const MAX_COUNTER_ROUNDS = 4;
export const TIME_LIMITS = [0, 60, 90, 120] as const;
