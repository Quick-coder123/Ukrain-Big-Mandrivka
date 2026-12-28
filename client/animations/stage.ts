import type { PlayerId } from '@shared/types';

export type Reaction = 'land' | 'buy' | 'gain' | 'pay' | 'bankrupt' | 'win';
/** Те, чим сцена вміє рухати на прохання режисера. */
export interface TokenActor { hop(path: number[], stepMs: number): Promise<void>; slide(cell: number, ms: number): Promise<void>; react(r: Reaction): void; /** Де фішка просто зараз. */ at(): [number, number] | null }
export interface DiceActor { roll(dice: [number, number], ms: number): Promise<void> }

/** Місток між логікою показу та 3D-сценою. Без сцени анімації просто пропускаються. */
class Stage {
  tokens = new Map<PlayerId, TokenActor>();
  dice: DiceActor | null = null;
  private race(p: Promise<void> | undefined, ms: number): Promise<void> {
    if (!p) return Promise.resolve();
    // Якщо вкладка прихована, кадри не малюються — не блокуємо гру.
    return Promise.race([p, new Promise<void>(ok => setTimeout(ok, ms * 1.6 + 400))]);
  }
  hop(id: PlayerId, path: number[], stepMs: number) { return this.race(this.tokens.get(id)?.hop(path, stepMs), stepMs * path.length); }
  slide(id: PlayerId, cell: number, ms: number) { return this.race(this.tokens.get(id)?.slide(cell, ms), ms); }
  react(id: PlayerId, r: Reaction) { this.tokens.get(id)?.react(r); }
  roll(d: [number, number], ms: number) { return this.race(this.dice?.roll(d, ms), ms); }
}
export const stage = new Stage();
