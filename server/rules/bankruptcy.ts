import type { Party, PlayerId } from '@shared/types';
import { type Ctx, alive, emit, playerOf } from '@server/game-engine/context';
import { transfer } from '@server/economy/bank';
import { ownedBy } from './queries';
import { liquidateGroup } from './property';
import { returnJailCard } from './cards';

export function bankrupt(c: Ctx, id: PlayerId, creditor: Party): void {
  const p = playerOf(c.s, id);
  for (const ref of ownedBy(c.s, id)) if (c.s.assets[ref].level) liquidateGroup(c, id, ref);
  const assets = ownedBy(c.s, id);
  transfer(c, id, creditor, p.cash, 'bankruptcy');
  if (creditor === 'bank') {
    for (const ref of assets) c.s.assets[ref] = { owner: null, level: 0, mortgaged: false };
    p.jailCards.forEach(card => returnJailCard(c, card));
  } else {
    // Кредитор отримує майно як є: застави залишаються активними.
    for (const ref of assets) c.s.assets[ref].owner = creditor;
    playerOf(c.s, creditor).jailCards.push(...p.jailCards);
  }
  p.jailCards = [];
  p.bankrupt = true;
  p.inJail = false;
  c.s.eliminated.push(id);
  c.s.debts = c.s.debts.filter(d => d.debtor !== id && d.creditor !== id);
  if (c.s.current === id) { c.s.steps = []; c.s.pendingBuy = null; c.s.extraRoll = false; c.s.rolled = true; }
  emit(c, { type: 'bankrupt', player: id, creditor });
  if (creditor === 'bank' && alive(c.s).length > 1) c.s.auctionQueue.push(...assets);
}
