import type { CardEffect, DeckId, PlayerState } from '@shared/types';
import { CARDS, LOCATIONS, cellRef } from '@shared/config';
import { HOTEL_LEVEL } from '@shared/constants';
import { type Ctx, clockwiseAfter, emit } from '@server/game-engine/context';
import { transfer } from '@server/economy/bank';
import { moveBy, moveToIndex, moveToRef, sendToJail } from './movement';
import { ownedBy } from './queries';

/** Картка береться згори; звичайна одразу йде під низ, «Квиток на волю» лишається у гравця. */
export function drawCard(c: Ctx, p: PlayerState, deck: DeckId): void {
  const id = c.s.decks[deck].shift()!;
  const card = CARDS[id];
  if (!card.effects.some(e => e.type === 'jailFree')) c.s.decks[deck].push(id);
  c.s.deckCounts[deck] = c.s.decks[deck].length;
  emit(c, { type: 'card', player: p.id, deck, card: id });
  c.s.steps.unshift(...card.effects.map(effect => ({ type: 'effect' as const, effect, card: id })));
}
export function returnJailCard(c: Ctx, id: string): void {
  const deck = CARDS[id].deck;
  c.s.decks[deck].push(id);
  c.s.deckCounts[deck] = c.s.decks[deck].length;
}

type Handler<T extends CardEffect['type']> = (c: Ctx, p: PlayerState, e: Extract<CardEffect, { type: T }>, card: string) => void;
/** Реєстр типізованих команд: кожен тип ефекту має рівно один обробник. */
const HANDLERS: { [T in CardEffect['type']]: Handler<T> } = {
  gain: (c, p, e, card) => transfer(c, 'bank', p.id, e.amount, 'card', card),
  pay: (c, p, e, card) => { c.s.debts.push({ debtor: p.id, creditor: 'bank', amount: e.amount, kind: 'card', ref: card }); },
  collectFromEach: (c, p, e, card) => {
    for (const o of clockwiseAfter(c.s, p.id)) if (o.id !== p.id) c.s.debts.push({ debtor: o.id, creditor: p.id, amount: e.amount, kind: 'card', ref: card });
  },
  payEach: (c, p, e, card) => {
    for (const o of clockwiseAfter(c.s, p.id)) if (o.id !== p.id) c.s.debts.push({ debtor: p.id, creditor: o.id, amount: e.amount, kind: 'card', ref: card });
  },
  moveBy: (c, p, e) => moveBy(c, p, e.steps),
  moveTo: (c, p, e) => moveToRef(c, p, e.ref),
  moveToNearest: (c, p, e) => {
    for (let i = 1; i <= c.b.size; i++) {
      const idx = (p.pos + i) % c.b.size, ref = cellRef(c.b.cells[idx]);
      if (ref && LOCATIONS[ref].kind === e.kind) return moveToIndex(c, p, idx, e.rentMultiplier);
    }
  },
  goToStart: (c, p) => moveToIndex(c, p, 0),
  goToJail: (c, p) => sendToJail(c, p, 'card'),
  jailFree: (_c, p, _e, card) => { p.jailCards.push(card); },
  payPerBuilding: (c, p, e, card) => {
    let amount = 0;
    for (const r of ownedBy(c.s, p.id)) { const l = c.s.assets[r].level; amount += l === HOTEL_LEVEL ? e.hotel : l * e.house; }
    if (amount) c.s.debts.push({ debtor: p.id, creditor: 'bank', amount, kind: 'card', ref: card });
  },
};
export function applyEffect(c: Ctx, p: PlayerState, effect: CardEffect, card: string): void {
  (HANDLERS[effect.type] as Handler<CardEffect['type']>)(c, p, effect as never, card);
}
