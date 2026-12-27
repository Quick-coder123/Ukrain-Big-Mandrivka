import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { BoardConfig, GameView } from '@shared/types';
import { cellRef } from '@shared/config';
import { type ModelId, useParts } from '@client/tokens/models';
import { SURFACE } from '@client/tokens/Token';
import { CORNER, slotOf, toWorld } from './layout';

interface Item { x: number; y: number; z: number; rot: number; s: number; color?: string }
const M = new THREE.Matrix4(), Qn = new THREE.Quaternion(), E = new THREE.Euler();
const matrixOf = (i: Item) => M.compose(new THREE.Vector3(i.x, i.y, i.z), Qn.setFromEuler(E.set(0, i.rot, 0)), new THREE.Vector3(i.s, i.s, i.s));

function Buildings({ model, items, max, mobile }: { model: ModelId; items: Item[]; max: number; mobile: boolean }) {
  const parts = useParts(model, mobile), refs = useRef<(THREE.InstancedMesh | null)[]>([]);
  useLayoutEffect(() => {
    parts.forEach((p, k) => {
      const mesh = refs.current[k];
      if (!mesh) return;
      items.forEach((it, i) => mesh.setMatrixAt(i, matrixOf(it).multiply(p.matrix)));
      mesh.count = items.length; mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere();
    });
  }, [items, parts]);
  return <>{parts.map((p, k) => <instancedMesh key={k} ref={m => { refs.current[k] = m; }} args={[p.geometry, p.material, max]} castShadow receiveShadow />)}</>;
}
function labelTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 256; c.height = 384;
  const x = c.getContext('2d')!;
  x.fillStyle = 'rgba(40,28,20,.66)'; x.fillRect(0, 0, 256, 384);
  x.translate(128, 192); x.rotate(-0.5); x.fillStyle = '#c8232c'; x.fillRect(-150, -34, 300, 68); x.fillStyle = '#fff'; x.font = '800 44px "Sofia Sans Extra Condensed", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('ЗАСТАВА', 0, 3);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** Будинки, готелі, маркери власників та позначки застави. */
export function Pieces({ board, view, mobile }: { board: BoardConfig; view: GameView; mobile: boolean }) {
  const flags = useRef<THREE.InstancedMesh>(null), tex = useMemo(labelTexture, []);
  const { houses, hotels, owned, pawned } = useMemo(() => {
    const houses: Item[] = [], hotels: Item[] = [], owned: Item[] = [], pawned: Item[] = [];
    board.cells.forEach((cell, i) => {
      const ref = cellRef(cell), a = ref && view.assets[ref];
      if (!a || !a.owner) return;
      const s = slotOf(board, i), color = view.players.find(p => p.id === a.owner)!.color;
      const put = (lx: number, lz: number, y: number, k: number): Item => { const [x, z] = toWorld(s, lx, lz); return { x, y, z, rot: s.rot, s: k, color }; };
      owned.push(put(0, CORNER / 2 - 0.045, SURFACE, 1));
      if (a.mortgaged) pawned.push(put(0, 0.1, SURFACE + 0.006, 1));
      const band = -CORNER / 2 + 0.135;
      if (a.level === 5) hotels.push(put(0, band, SURFACE, 0.3)); else for (let h = 0; h < a.level; h++) houses.push(put((h - (a.level - 1) / 2) * 0.235, band, SURFACE, 0.215));
    });
    return { houses, hotels, owned, pawned };
  }, [board, view.assets, view.players]);
  useLayoutEffect(() => {
    const f = flags.current;
    if (!f) return;
    owned.forEach((o, i) => { f.setMatrixAt(i, matrixOf(o)); f.setColorAt(i, new THREE.Color(o.color)); });
    f.count = owned.length; f.instanceMatrix.needsUpdate = true; if (f.instanceColor) f.instanceColor.needsUpdate = true; f.computeBoundingSphere();
  }, [owned]);
  return (
    <>
      <Buildings model="house" items={houses} max={32} mobile={mobile} />
      <Buildings model="hotel" items={hotels} max={12} mobile={mobile} />
      <instancedMesh ref={flags} args={[undefined, undefined, 44]} castShadow><boxGeometry args={[0.96, 0.12, 0.09]} /><meshStandardMaterial roughness={0.35} /></instancedMesh>
      {pawned.map((p, i) => <mesh key={i} position={[p.x, p.y, p.z]} rotation={[-Math.PI / 2, 0, p.rot]}><planeGeometry args={[0.98, 1.26]} /><meshBasicMaterial map={tex} transparent depthWrite={false} polygonOffset polygonOffsetFactor={-2} /></mesh>)}
    </>
  );
}
