import type { Party, TxKind } from '@shared/types';
import { type Ctx, emit, ensure, playerOf } from '@server/game-engine/context';

/**
 * Єдина точка руху грошей. Кожна операція потрапляє до журналу,
 * тож баланс будь-якого гравця відтворюється з журналу транзакцій.
 */
export function transfer(c: Ctx, from: Party, to: Party, amount: number, kind: TxKind, ref?: string): void {
  ensure(Number.isSafeInteger(amount) && amount >= 0, 'bad_amount', 'Некоректна сума');
  ensure(from !== to, 'bad_party', 'Некоректний переказ');
  if (amount === 0) return;
  if (from !== 'bank') {
    const p = playerOf(c.s, from);
    ensure(p.cash >= amount, 'no_cash', 'Недостатньо коштів');
    p.cash -= amount;
  }
  if (to !== 'bank') playerOf(c.s, to).cash += amount;
  c.s.ledger.push({ id: c.s.ledger.length + 1, turn: c.s.turn, from, to, amount, kind, ref });
  if (kind !== 'initial') emit(c, { type: 'pay', from, to, amount, kind, ref });
}
