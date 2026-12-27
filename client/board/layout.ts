import type { BoardConfig } from '@shared/types';

/** Ширина звичайної клітинки — 1, глибина й кут — CORNER. Поле обертається за годинниковою стрілкою від правого нижнього кута. */
export const CORNER = 1.5;
export type SideIndex = 0 | 1 | 2 | 3;
export interface Slot { x: number; z: number; /** Поворот так, щоб локальна вісь −Z дивилася в центр. */ rot: number; w: number; d: number; side: SideIndex; corner: boolean }
export const boardSize = (b: Pick<BoardConfig, 'size'>): number => b.size / 4 - 1 + 2 * CORNER;

export function slotOf(b: Pick<BoardConfig, 'size'>, i: number): Slot {
  const q = b.size / 4, S = boardSize(b), side = Math.floor(i / q) as SideIndex, k = i % q, corner = k === 0;
  const edge = S / 2 - CORNER / 2, along = corner ? edge : S / 2 - CORNER - (k - 0.5);
  const base = { w: corner ? CORNER : 1, d: CORNER, side, corner };
  // Кути не обертаються: їхні написи завжди читаються прямо.
  if (corner) return { ...base, rot: 0, x: side === 0 || side === 3 ? edge : -edge, z: side < 2 ? edge : -edge };
  switch (side) {
    case 0: return { ...base, x: along, z: edge, rot: 0 };
    case 1: return { ...base, x: -edge, z: along, rot: -Math.PI / 2 };
    case 2: return { ...base, x: -along, z: -edge, rot: Math.PI };
    default: return { ...base, x: edge, z: -along, rot: Math.PI / 2 };
  }
}
/** Локальні координати клітинки → світові. +lz — до зовнішнього краю. */
export function toWorld(s: Slot, lx: number, lz: number): [number, number] {
  const c = Math.cos(s.rot), n = Math.sin(s.rot);
  return [s.x + lx * c + lz * n, s.z - lx * n + lz * c];
}
/** Місце фішки в клітинці з урахуванням сусідів. */
export function tokenSpot(b: BoardConfig, cell: number, index: number, total: number, inJail: boolean): [number, number] {
  const s = slotOf(b, cell);
  if (b.cells[cell].type === 'jail') {
    // В'язень — у камері ближче до центру; відвідувачі — уздовж зовнішнього краю.
    const k = total > 1 ? index / (total - 1) - 0.5 : 0;
    return inJail ? toWorld(s, 0.2 + k * 0.55, -0.22 + (index % 2) * 0.22) : toWorld(s, k * 1.15, 0.56);
  }
  if (total === 1) return toWorld(s, 0, s.corner ? 0.1 : 0.12);
  const cols = total <= 4 ? 2 : s.corner ? 3 : 2, rows = Math.ceil(total / cols), col = index % cols, row = Math.floor(index / cols);
  const gx = s.corner ? 0.44 : 0.42, gz = Math.min(0.42, 0.95 / Math.max(1, rows - 1 || 1));
  return toWorld(s, (col - (cols - 1) / 2) * gx, (row - (rows - 1) / 2) * gz + 0.12);
}
