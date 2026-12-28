import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { BoardConfig, PlayerState } from '@shared/types';
import { audio } from '@client/audio/audio';
import { type Reaction, type TokenActor, stage } from '@client/animations/stage';
import { slotOf, tokenSpot } from '@client/board/layout';
import { useModel } from './models';

export const SURFACE = 0.02;
const SCALE = 0.74;
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const R_TIME: Record<Reaction, number> = { land: 0.45, buy: 0.9, gain: 0.6, pay: 0.55, bankrupt: 1.3, win: 2.4 };
/** Фішка дивиться за напрямком руху й трохи до глядача. */
const facing = (b: BoardConfig, cell: number): number => [-0.5, Math.PI - 0.6, 0.6, 0.35][slotOf(b, cell).side];

interface Props { board: BoardConfig; player: PlayerState; index: number; total: number; active: boolean; mobile: boolean; calm: boolean }
export function Token({ board, player, index, total, active, mobile, calm }: Props) {
  const model = useModel(player.token, mobile, player.color);
  const root = useRef<THREE.Group>(null), body = useRef<THREE.Group>(null), ring = useRef<THREE.Mesh>(null);
  const [sx, sz] = tokenSpot(board, player.pos, index, total, player.inJail);
  const st = useMemo(() => ({
    legs: [] as { x: number; z: number; ms: number; high: number; cell: number }[], from: { x: sx, z: sz }, t: 0, done: null as (() => void) | null,
    react: null as Reaction | null, rt: 0, gone: player.bankrupt, target: { x: sx, z: sz }, cell: player.pos,
  }), []); // eslint-disable-line
  st.target = { x: sx, z: sz };

  useEffect(() => {
    const actor: TokenActor = {
      hop: (path, ms) => new Promise(ok => {
        st.done?.();
        st.legs = path.map(c => { const s = slotOf(board, c); return { x: s.x, z: s.z, ms, high: 0.34, cell: c }; });
        st.from = { x: root.current!.position.x, z: root.current!.position.z }; st.t = 0; st.done = ok;
      }),
      slide: (cell, ms) => new Promise(ok => {
        st.done?.();
        const [x, z] = tokenSpot(board, cell, 0, 1, board.cells[cell].type === 'jail');
        st.legs = [{ x, z, ms, high: 2.4, cell }]; st.from = { x: root.current!.position.x, z: root.current!.position.z }; st.t = 0; st.done = ok;
      }),
      at: () => (root.current ? [root.current.position.x, root.current.position.z] : null),
      react: r => { st.react = r; st.rt = 0; },
    };
    stage.tokens.set(player.id, actor);
    return () => { st.done?.(); if (stage.tokens.get(player.id) === actor) stage.tokens.delete(player.id); };
  }, [board, player.id, st]);

  useFrame(({ clock }, raw) => {
    const g = root.current, b = body.current;
    if (!g || !b) return;
    const dt = Math.min(raw, 0.1);
    let y = 0, sq = 1, rx = 0, rz = 0, turn = 0;
    const leg = st.legs[0];
    if (leg) {
      st.t += dt * 1000;
      const t = Math.min(1, st.t / leg.ms);
      g.position.x = THREE.MathUtils.lerp(st.from.x, leg.x, ease(t));
      g.position.z = THREE.MathUtils.lerp(st.from.z, leg.z, ease(t));
      y = leg.high * 4 * t * (1 - t);
      sq = 1 + 0.12 * Math.sin(t * Math.PI);
      if (t >= 1) {
        st.from = { x: leg.x, z: leg.z }; st.t = 0; st.cell = leg.cell; st.legs.shift();
        if (st.legs.length) audio.play('step', 0.9 + (st.legs.length % 3) * 0.08); else { const d = st.done; st.done = null; d?.(); }
      }
    } else if (!st.done) {
      st.cell = player.pos;
      const f = 1 - Math.exp(-dt * 9);
      g.position.x += (st.target.x - g.position.x) * f; g.position.z += (st.target.z - g.position.z) * f;
    }
    const want = facing(board, st.cell);
    g.rotation.y += Math.atan2(Math.sin(want - g.rotation.y), Math.cos(want - g.rotation.y)) * (1 - Math.exp(-dt * 7));
    if (st.react) {
      st.rt += dt;
      const t = Math.min(1, st.rt / R_TIME[st.react]), w = Math.sin(t * Math.PI);
      if (st.react === 'land') { y += 0.16 * Math.abs(Math.sin(t * Math.PI * 2)) * (1 - t); sq *= 1 - 0.14 * Math.sin(t * Math.PI * 3) * (1 - t); }
      if (st.react === 'buy') { y += 0.3 * w; turn = ease(t) * Math.PI * 2; }
      if (st.react === 'gain') y += 0.2 * Math.abs(Math.sin(t * Math.PI * 2));
      if (st.react === 'pay') rz = Math.sin(t * Math.PI * 6) * 0.16 * (1 - t);
      if (st.react === 'win') { y += 0.4 * Math.abs(Math.sin(t * Math.PI * 4)) * (1 - t * 0.5); turn = t * Math.PI * 6; }
      if (st.react === 'bankrupt') { rx = -ease(t) * 1.45; y += 0.06 * w; }
      if (t >= 1) { if (st.react === 'bankrupt') st.gone = true; st.react = null; }
    } else if (active && !leg && !calm) { y += 0.035 + 0.035 * Math.sin(clock.elapsedTime * 3.4); turn = Math.sin(clock.elapsedTime * 1.2) * 0.18; }
    if (player.bankrupt && !st.react) st.gone = true;
    const hide = st.gone && player.bankrupt;
    const s = THREE.MathUtils.damp(g.scale.x, hide ? 0.0001 : 1, 5, dt);
    g.scale.setScalar(s); g.visible = s > 0.01;
    b.position.y = y; b.rotation.set(rx, turn, rz); b.scale.set(SCALE / Math.sqrt(sq), SCALE * sq, SCALE / Math.sqrt(sq));
    if (ring.current) { ring.current.visible = active && !player.bankrupt; const k = 1 + (calm ? 0 : 0.08 * Math.sin(clock.elapsedTime * 3.4)); ring.current.scale.setScalar(k); }
  });
  return (
    <group ref={root} position={[sx, SURFACE, sz]} rotation-y={facing(board, player.pos)}>
      <group ref={body} scale={SCALE}><primitive object={model} /></group>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position-y={0.012}><ringGeometry args={[0.25, 0.33, 40]} /><meshBasicMaterial color={player.color} transparent opacity={0.85} depthWrite={false} /></mesh>
    </group>
  );
}
