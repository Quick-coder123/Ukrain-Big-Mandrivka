import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useModel } from '@client/tokens/models';
import { stage } from './stage';

const SIZE = 0.78;
/** Де зупиняються кубики: сюди дивиться камера. */
export const DICE_SPOT: [number, number] = [0, 0.9];
/** Нормаль грані для кожного значення — як у моделі. */
const FACE: Record<number, [number, number, number]> = { 1: [0, 1, 0], 6: [0, -1, 0], 3: [1, 0, 0], 4: [-1, 0, 0], 2: [0, 0, 1], 5: [0, 0, -1] };
const UP = new THREE.Vector3(0, 1, 0);
const settle = (v: number, yaw: number) => new THREE.Quaternion().setFromAxisAngle(UP, yaw).multiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...FACE[v]), UP));
/** Висота з трьома відскоками, t ∈ [0, 1]. */
function bounce(t: number): number {
  const seg = [[0, 0.38, 3.2], [0.38, 0.66, 1.05], [0.66, 0.84, 0.36], [0.84, 0.94, 0.1]] as const;
  for (const [i, [a, b, h]] of seg.entries()) if (t < b) { const k = (t - a) / (b - a); return i === 0 ? h * (1 - k * k) : h * 4 * k * (1 - k); }
  return 0;
}
interface Die { to: THREE.Quaternion; axis: THREE.Vector3; spin: number; from: THREE.Vector3; rest: THREE.Vector3 }

/** Кубики: результат уже визначено, анімація лише приводить до нього. */
export function Dice({ mobile, shown }: { mobile: boolean; shown: boolean }) {
  const a = useModel('dice-ivory', mobile), b = useModel('dice-azure', mobile), refs = [useRef<THREE.Group>(null), useRef<THREE.Group>(null)];
  const st = useMemo(() => ({ dice: [] as Die[], t: 1, ms: 1, done: null as (() => void) | null, q: new THREE.Quaternion() }), []);
  useEffect(() => {
    const actor = {
      roll: (d: [number, number], ms: number) => new Promise<void>(ok => {
        st.done?.();
        st.dice = d.map((v, i) => ({
          to: settle(v, Math.random() * 1.2 - 0.6), axis: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(), spin: 12 + Math.random() * 6,
          from: new THREE.Vector3((i ? 1 : -1) * 0.8 + 2.4, 0, 3.4), rest: new THREE.Vector3((i ? 0.72 : -0.72) + Math.random() * 0.16, 0, DICE_SPOT[1] + (Math.random() - 0.5) * 0.7),
        }));
        st.t = 0; st.ms = ms; st.done = ok;
      }),
    };
    stage.dice = actor;
    return () => { st.done?.(); if (stage.dice === actor) stage.dice = null; };
  }, [st]);
  useFrame((_, dt) => {
    if (st.t < 1) st.t = Math.min(1, st.t + (Math.min(dt, 0.1) * 1000) / st.ms);
    const t = st.t, e = 1 - (1 - t) ** 2.4;
    st.dice.forEach((d, i) => {
      const g = refs[i].current;
      if (!g) return;
      g.position.lerpVectors(d.from, d.rest, e); g.position.y = SIZE / 2 + 0.02 + bounce(t);
      g.quaternion.copy(d.to).premultiply(st.q.setFromAxisAngle(d.axis, d.spin * (1 - e)));
    });
    refs.forEach(r => { if (r.current) r.current.visible = st.dice.length > 0 && (shown || t < 1); });
    if (t >= 1 && st.done) { const f = st.done; st.done = null; f(); }
  });
  return <>{[a, b].map((m, i) => <group key={i} ref={refs[i]} scale={SIZE} visible={false}><primitive object={m} /></group>)}</>;
}
