import type { GameEvent, GameView, Transaction } from '@shared/types';
import { CARDS } from '@shared/config';
import { OWN_DICE_MS } from '@shared/constants/pace';
import { audio } from '@client/audio/audio';
import { stage } from '@client/animations/stage';
import { useSettings } from './settings';
import { type Shot, WHOLE, game, useGame } from './store';

interface Batch { view: GameView; events: GameEvent[]; ledger: Transaction[] }
/** Найдовше очікування на камеру, мс. */
const CAMERA_MS = 2800;
const wait = (ms: number) => new Promise<void>(ok => setTimeout(ok, ms));
let popupId = 0;

/** Програє події одна за одною й лише потім показує кінцевий стан. Результати вже визначив рушій. */
class Director {
  private queue: Batch[] = [];
  private running = false;
  private epoch = 0;

  /** Показати стан миттєво: старт, перепідключення, завантаження збереження. */
  reset(view: GameView, events: GameEvent[], ledger: Transaction[]): void {
    this.epoch++;
    this.queue = [];
    game().card?.done();
    game().set({ view, events, ledger, busy: false, pending: false, card: null, popups: [], shot: WHOLE });
    if (!this.running) game().session?.idle();
  }
  stop(): void { this.epoch++; this.queue = []; game().card?.done(); }
  push(b: Batch): void { this.queue.push(b); if (!this.running) void this.run(); }

  private async run(): Promise<void> {
    this.running = true;
    try {
      while (this.queue.length) {
        const b = this.queue.shift()!, epoch = this.epoch;
        game().set({ busy: true });
        for (const e of b.events) {
          if (epoch !== this.epoch) break;
          useGame.setState(s => ({ events: [...s.events, e] }));
          await this.play(e);
        }
        if (epoch !== this.epoch) continue;
        useGame.setState(s => ({ view: b.view, ledger: [...s.ledger, ...b.ledger], pending: false }));
      }
    } finally { this.running = false; }
    game().set({ busy: false });
    game().session?.idle();
  }

  /** Що довша черга, то швидший показ — клієнт не відстає від сервера. */
  private get k(): number {
    const s = useSettings.getState();
    return (s.reducedMotion ? 4 : s.speed) * (this.queue.length > 3 ? 4 : this.queue.length > 1 ? 1.8 : 1) * (document.hidden ? 20 : 1);
  }
  /** Свій хід показуємо зблизька, чужий — з усім полем. */
  private look(player: string, near: Shot): boolean { const own = game().mine.includes(player); game().set({ shot: own ? near : WHOLE }); return own; }
  private patch(f: (v: GameView) => Partial<GameView>): void { useGame.setState(s => (s.view ? { view: { ...s.view, ...f(s.view) } } : {})); }

  private async play(e: GameEvent): Promise<void> {
    const k = this.k, v = game().view!;
    switch (e.type) {
      case 'orderRoll': case 'dice': {
        const own = e.type === 'dice' && this.look(e.player, { kind: 'dice' });
        if (!own) await stage.settle(CAMERA_MS / k); // чужий кидок — на нерухомому полі
        audio.play('dice');
        await stage.roll(e.dice, 1500 / k);
        this.patch(() => ({ dice: e.dice }));
        // Свій кидок тримаємо в кадрі, щоб устигнути прочитати, скільки випало.
        return wait(own && useSettings.getState().autoCamera && !document.hidden ? Math.max(650, OWN_DICE_MS / k) : 260 / k);
      }
      case 'turn': game().set({ shot: WHOLE }); this.patch(() => ({ current: e.player, dice: null })); if (game().mine.includes(e.player)) audio.play('turn'); return wait(180 / k);
      case 'move':
        if (this.look(e.player, { kind: 'token', player: e.player, to: e.to }) && useSettings.getState().autoCamera) await wait(420 / k); // камера рушає від кубиків раніше за фішку
        if (e.jump) await stage.slide(e.player, e.to, 900 / k); else await stage.hop(e.player, e.path, (e.path.length > 12 ? 90 : 190) / k);
        this.patch(x => ({ players: x.players.map(p => (p.id === e.player ? { ...p, pos: e.to } : p)) }));
        audio.play('land'); stage.react(e.player, 'land');
        return wait(220 / k);
      case 'pay': {
        const add = (id: string, amount: number) => { const p = { id: ++popupId, player: id, amount }; useGame.setState(s => ({ popups: [...s.popups, p] })); setTimeout(() => useGame.setState(s => ({ popups: s.popups.filter(x => x.id !== p.id) })), 1800); };
        this.patch(x => ({ players: x.players.map(p => (p.id === e.from ? { ...p, cash: p.cash - e.amount } : p.id === e.to ? { ...p, cash: p.cash + e.amount } : p)) }));
        if (e.from !== 'bank') { add(e.from, -e.amount); if (['rent', 'tax', 'card', 'jailFine'].includes(e.kind)) stage.react(e.from, 'pay'); }
        if (e.to !== 'bank') { add(e.to, e.amount); stage.react(e.to, 'gain'); }
        if (e.kind !== 'purchase' && e.kind !== 'auction' && e.kind !== 'build') audio.play(e.to !== 'bank' && (e.from === 'bank' || game().mine.includes(e.to)) ? 'gain' : 'pay');
        return wait(420 / k);
      }
      case 'bought': this.patch(x => ({ assets: { ...x.assets, [e.asset]: { ...x.assets[e.asset], owner: e.player } } })); audio.play('buy'); stage.react(e.player, 'buy'); return wait(500 / k);
      case 'auctionStart': audio.play('auction'); return wait(400 / k);
      case 'bid': audio.play('bid'); return wait(250 / k);
      case 'card': {
        audio.play('card');
        const auto = !game().mine.includes(e.player);
        await new Promise<void>(ok => {
          let t = 0;
          const done = () => { clearTimeout(t); game().set({ card: null }); ok(); };
          game().set({ card: { player: e.player, card: e.card, done, auto } });
          // Чужу картку показуємо недовго; свою гравець закриває сам, але не довше 20 с.
          t = window.setTimeout(done, auto ? (1500 + CARDS[e.card].text.length * 16) / k : 20000);
        });
        return wait(120 / k);
      }
      case 'jailed': audio.play('jail'); return wait(300 / k);
      case 'built': case 'sold': this.patch(x => ({ assets: { ...x.assets, [e.asset]: { ...x.assets[e.asset], level: e.level } } })); audio.play(e.type === 'built' ? 'build' : 'pay'); return wait(300 / k);
      case 'mortgaged': case 'unmortgaged': this.patch(x => ({ assets: { ...x.assets, [e.asset]: { ...x.assets[e.asset], mortgaged: e.type === 'mortgaged' } } })); return wait(150 / k);
      case 'tradeOffered': audio.play('card'); return;
      case 'tradeAccepted': audio.play('deal'); return wait(400 / k);
      case 'tradeDeclined': if (game().mine.includes(e.offer.from)) game().say(`${v.players.find(p => p.id === e.offer.to)?.name}: угоду відхилено`); return;
      case 'bankrupt': audio.play('bankrupt'); stage.react(e.player, 'bankrupt'); return wait(1500 / k);
      case 'over': game().set({ shot: WHOLE }); audio.play('win'); stage.react(e.winner, 'win'); return wait(1400 / k);
      default: return;
    }
  }
}
export const director = new Director();
