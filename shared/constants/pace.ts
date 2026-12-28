import type { GameEvent } from '@shared/types';

/** Скільки кубики лишаються в кадрі після свого кидка, мс. */
export const OWN_DICE_MS = 1000;
/** Приблизна тривалість показу подій у клієнті, мс. Сервер чекає на неї, щоб бот не випереджав анімації. */
export function showTime(events: GameEvent[]): number {
  let ms = 0;
  for (const e of events) switch (e.type) {
    case 'dice': case 'orderRoll': ms += 1760; break;
    case 'move': ms += e.jump ? 1120 : e.path.length * (e.path.length > 12 ? 90 : 190) + 220; break;
    case 'pay': ms += 420; break;
    case 'card': ms += 3000; break;
    case 'bought': case 'tradeAccepted': case 'auctionStart': ms += 450; break;
    case 'bankrupt': case 'over': ms += 1500; break;
    case 'turn': case 'bid': case 'built': case 'sold': case 'jailed': ms += 250; break;
    default: break;
  }
  return Math.min(ms, 9000);
}
