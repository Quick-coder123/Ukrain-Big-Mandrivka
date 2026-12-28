import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas, type ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { BoardConfig, GameView, PlayerState } from '@shared/types';
import { Dice } from '@client/animations/Dice';
import { type Graphics, graphicsOf, useSettings } from '@client/game/settings';
import { type Shot, WHOLE, useGame } from '@client/game/store';
import { stage } from '@client/animations/stage';
import { DICE_SPOT } from '@client/animations/Dice';
import { Token } from '@client/tokens/Token';
import { paintBoard } from './boardTexture';
import { boardSize, slotOf } from './layout';
import { Pieces } from './Pieces';

const cache = new Map<string, Promise<HTMLCanvasElement>>();
function useBoardTexture(b: BoardConfig, px: number): THREE.CanvasTexture | null {
  const [tex, set] = useState<THREE.CanvasTexture | null>(null), gl = useThree(s => s.gl);
  useEffect(() => {
    let live = true, t: THREE.CanvasTexture | null = null;
    const size = Math.min(px, gl.capabilities.maxTextureSize), key = `${b.id}/${size}`;
    if (!cache.has(key)) { if (cache.size > 1) cache.clear(); cache.set(key, paintBoard(b, size)); }
    void cache.get(key)!.then(c => {
      if (!live) return;
      t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
      set(t);
    });
    return () => { live = false; t?.dispose(); };
  }, [b, px, gl]);
  return tex;
}

function Board({ b, g, onCell }: { b: BoardConfig; g: Graphics; onCell?: (i: number) => void }) {
  const S = boardSize(b), tex = useBoardTexture(b, g.texture), [hover, setHover] = useState<number | null>(null);
  const cellAt = useCallback((e: ThreeEvent<MouseEvent | PointerEvent>): number | null => {
    const { x, z } = e.point;
    for (let i = 0; i < b.size; i++) { const s = slotOf(b, i), side = s.side % 2 === 1 && !s.corner; if (Math.abs(x - s.x) <= (side ? s.d : s.w) / 2 && Math.abs(z - s.z) <= (side ? s.w : s.d) / 2) return i; }
    return null;
  }, [b]);
  const h = hover !== null ? slotOf(b, hover) : null;
  return (
    <group>
      <mesh position-y={-0.16} receiveShadow castShadow><boxGeometry args={[S + 0.7, 0.3, S + 0.7]} /><meshStandardMaterial color="#5b3620" roughness={0.55} /></mesh>
      <mesh position-y={-0.02}><boxGeometry args={[S + 0.22, 0.05, S + 0.22]} /><meshStandardMaterial color="#3a2314" roughness={0.6} /></mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.018} receiveShadow
        onClick={e => { if (e.delta > 8) return; const i = cellAt(e); if (i !== null) onCell?.(i); }}
        onPointerMove={onCell && !g.mobile ? e => setHover(cellAt(e)) : undefined} onPointerOut={() => setHover(null)}>
        <planeGeometry args={[S, S]} />{tex ? <meshStandardMaterial key="t" map={tex} roughness={0.62} /> : <meshStandardMaterial key="p" color="#1f6b5e" roughness={0.7} />}
      </mesh>
      {h && <mesh position={[h.x, 0.028, h.z]} rotation={[-Math.PI / 2, 0, h.rot]}><planeGeometry args={[h.w, h.d]} /><meshBasicMaterial color="#fff2b0" transparent opacity={0.28} depthWrite={false} /></mesh>}
    </group>
  );
}
/** Стосик карток у центрі поля. */
function Deck({ x, z, color, edge, count }: { x: number; z: number; color: string; edge: string; count: number }) {
  const h = 0.04 + count * 0.008;
  return <group position={[x, 0.02, z]} rotation-y={x < 0 ? 0.32 : -0.32}><mesh position-y={h / 2} castShadow receiveShadow><boxGeometry args={[1.02, h, 0.7]} /><meshStandardMaterial color="#fbf3dc" roughness={0.8} /></mesh><mesh position-y={h + 0.008} castShadow><boxGeometry args={[1.04, 0.016, 0.72]} /><meshStandardMaterial color={color} roughness={0.45} /></mesh><mesh position-y={h + 0.018} rotation-x={-Math.PI / 2} rotation-z={Math.PI / 4}><planeGeometry args={[0.28, 0.28]} /><meshStandardMaterial color={edge} roughness={0.5} /></mesh></group>;
}

/** Ділянка полотна, не закрита панелями, px. Поле вписується саме в неї. */
export interface Inset { left: number; right: number; top: number; bottom: number }
const NO_INSET: Inset = { left: 0, right: 0, top: 0, bottom: 0 };

/** Пружина з критичним згасанням: плавно розганяється, гальмує без коливань і не смикається, якщо ціль змінилася на льоту. */
function spring(x: number, to: number, vel: number[], i: number, time: number, dt: number): number {
  const w = 2 / time, e = Math.exp(-w * dt), d = x - to, t = (vel[i] + w * d) * dt;
  vel[i] = (vel[i] - w * t) * e;
  return to + (d + t) * e;
}
/** Плавність руху камери, с. */
const SMOOTH = 0.36;
/** Частка відстані до всього поля для крупних планів. */
const DICE_VIEW = 0.36, TOKEN_VIEW = 0.46;
function Rig({ S, board, shot, calm, speed, attract, resetKey, inset }: { S: number; board: BoardConfig; shot: Shot; calm: boolean; speed: number; attract: boolean; resetKey: number; inset: Inset }) {
  const { camera, gl, size: full } = useThree(), { left, top } = inset, width = Math.max(80, full.width - left - inset.right), height = Math.max(80, full.height - top - inset.bottom), size = useMemo(() => ({ width, height }), [width, height]), ctl = useRef<OrbitControls | null>(null), touched = useRef(false), goal = useRef(new THREE.Vector3()), eye = useRef(new THREE.Vector3());
  const home = useMemo(() => {
    const cam = camera as THREE.PerspectiveCamera, aspect = size.width / size.height, tilt = aspect < 1.05 ? 0.14 : 0.5; // телефон — погляд майже згори
    const half = (S + 0.9) / 2, dir = new THREE.Vector3(0, Math.cos(tilt), Math.sin(tilt));
    // Найменша відстань, за якої всі чотири кути поля в кадрі.
    let d = 5;
    const probe = cam.clone(); probe.clearViewOffset(); probe.aspect = aspect; probe.updateProjectionMatrix();
    for (; d < 80; d += 0.25) {
      probe.position.copy(dir).multiplyScalar(d); probe.position.z += 0.15; probe.lookAt(0, 0, 0.15); probe.updateMatrixWorld();
      if ([[1, 1], [-1, 1], [1, -1], [-1, -1]].every(([x, z]) => { const p = new THREE.Vector3(x * half, 0.25, z * half).project(probe); return Math.abs(p.x) < 0.985 && Math.abs(p.y) < 0.97; })) break;
    }
    return { pos: dir.multiplyScalar(d).add(new THREE.Vector3(0, 0, 0.15)), target: new THREE.Vector3(0, 0, 0.15), d };
  }, [camera, size.width, size.height, S]);
  useEffect(() => {
    if (attract) return;
    const c = new OrbitControls(camera, gl.domElement);
    c.enableDamping = true; c.dampingFactor = 0.12; c.minPolarAngle = 0.05; c.maxPolarAngle = 1.2; c.minDistance = 4; c.maxDistance = home.d * 1.25; c.screenSpacePanning = false; c.zoomSpeed = 0.8; c.zoomToCursor = true;
    c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE }; c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    c.addEventListener('start', () => { touched.current = true; });
    ctl.current = c;
    return () => { c.dispose(); ctl.current = null; };
  }, [camera, gl, attract, home.d]);
  // Усі числа, з яких складається кадр: положення камери, точка погляду й вільна від панелей ділянка.
  const now = useRef<number[]>([]), vel = useRef<number[]>(new Array(9).fill(0)), fresh = useRef(true), still = useRef(true);
  const frame = useCallback((n: number[]) => {
    const cam = camera as THREE.PerspectiveCamera & { manual?: boolean }, [w, h] = [n[7], n[8]];
    cam.manual = true; // пропорції рахуємо самі, з урахуванням панелей
    cam.setViewOffset(w, h, -n[5], -n[6], full.width, full.height);
    cam.aspect = w / h; cam.updateProjectionMatrix();
  }, [camera, full.width, full.height]);
  // Новий розмір вікна — одразу новий кадр. Зміна панелей чи плану — плавний перехід.
  useLayoutEffect(() => { fresh.current = true; touched.current = false; }, [full.width, full.height, camera]);
  useEffect(() => { touched.current = false; }, [shot, resetKey]); // новий план повертає керування камері; доти гравець рухає поле сам
  useEffect(() => { still.current = false; }, [shot, home, left, top, resetKey]);
  useEffect(() => {
    if (attract) return;
    const actor = { still: () => still.current || touched.current };
    stage.camera = actor;
    return () => { if (stage.camera === actor) stage.camera = null; };
  }, [attract]);
  // Положення камери читають наскрізні перевірки.
  useEffect(() => { if (!attract) (window as { __camera?: unknown }).__camera = () => ({ y: camera.position.y, whole: home.pos.y, kind: shot.kind, rolling: stage.rolling, frame: [...now.current] }); }, [attract, camera, shot, home]);
  useFrame(({ clock }, dt) => {
    if (attract) { if (fresh.current) { fresh.current = false; frame([0, 0, 0, 0, 0, left, top, size.width, size.height]); } const a = Math.sin(clock.elapsedTime * 0.09 + 0.7) * 0.55, wide = size.width > size.height; const d = S * (wide ? THREE.MathUtils.clamp((1.75 * size.height) / size.width, 0.98, 1.3) : 1.25); camera.position.set(Math.sin(a) * d, S * 0.52, Math.cos(a) * d); camera.lookAt(wide ? new THREE.Vector3(Math.sin(a - Math.PI / 2) * S * 0.3, 0, Math.cos(a - Math.PI / 2) * S * 0.3) : new THREE.Vector3(0, -S * 0.12, 0)); return; }
    const c = ctl.current;
    if (!c) return;
    const p = camera.position, n = now.current;
    if (shot.kind === 'board') { goal.current.copy(home.target); eye.current.copy(home.pos); } else {
      let [x, z] = DICE_SPOT, zoom = DICE_VIEW;
      if (shot.kind === 'token') {
        const s = slotOf(board, shot.to);
        [x, z] = (calm ? null : stage.tokens.get(shot.player)?.at()) ?? [s.x, s.z]; x *= 0.86; z *= 0.86; zoom = TOKEN_VIEW;
      }
      goal.current.set(x, 0, z); eye.current.copy(home.pos).sub(home.target).multiplyScalar(zoom).add(goal.current);
    }
    const want = [eye.current.x, eye.current.y, eye.current.z, goal.current.x, goal.current.z, left, top, size.width, size.height];
    if (fresh.current || calm) { fresh.current = false; for (let i = 0; i < 9; i++) { if (i > 4 || !touched.current) n[i] = want[i]; vel.current[i] = 0; } still.current = true; }
    else {
      if (touched.current) { n[0] = p.x; n[1] = p.y; n[2] = p.z; n[3] = c.target.x; n[4] = c.target.z; }
      let off = 0;
      for (let i = touched.current ? 5 : 0; i < 9; i++) { n[i] = spring(n[i], want[i], vel.current, i, SMOOTH / speed, Math.min(dt, 0.1)); off = Math.max(off, Math.abs(want[i] - n[i]) / (i < 5 ? home.d * 0.004 : 1.5)); }
      if (touched.current) vel.current.fill(0, 0, 5);
      still.current = off < 1;
      if (!still.current) pace.until = performance.now() + 400; // доки камера летить, малюємо кожен кадр
    }
    frame(n);
    if (touched.current) { const m = S / 2; c.target.set(THREE.MathUtils.clamp(c.target.x, -m, m), 0, THREE.MathUtils.clamp(c.target.z, -m, m)); c.update(); }
    else { p.set(n[0], n[1], n[2]); c.target.set(n[3], 0, n[4]); camera.lookAt(c.target); }
  });
  return null;
}
/** Повна частота — лише коли щось рухається; у спокої поле малюється рідше й заощаджує батарею. */
const pace = { full: true, until: 0 };
function Ticker({ idleFps }: { idleFps: number }) {
  const invalidate = useThree(s => s.invalidate), el = useThree(s => s.gl.domElement), busy = useGame(s => s.busy), live = useRef(0);
  useEffect(() => { live.current = performance.now() + (busy ? 1e12 : 1800); }, [busy]);
  useEffect(() => {
    let id = 0, last = 0;
    const touch = () => { live.current = Math.max(live.current, performance.now() + 1500); };
    const loop = (t: number) => { id = requestAnimationFrame(loop); pace.full = t < Math.max(live.current, pace.until); if (pace.full || t - last >= 1000 / idleFps - 2) { last = t; invalidate(); } };
    for (const e of ['pointerdown', 'pointermove', 'wheel'] as const) el.addEventListener(e, touch, { passive: true });
    id = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(id); for (const e of ['pointerdown', 'pointermove', 'wheel'] as const) el.removeEventListener(e, touch); };
  }, [invalidate, el, idleFps]);
  return null;
}
/** Якщо кадрів бракує, зменшує роздільність; відновлює, коли запас з'явився. */
function Adaptive({ max }: { max: number }) {
  const set = useThree(s => s.setDpr), info = useThree(s => s.gl.info), st = useRef({ n: 0, t: 0, dpr: max });
  useEffect(() => { st.current = { n: 0, t: 0, dpr: max }; set(max); }, [max, set]);
  // Лічильники рендера читають перевірки продуктивності.
  useEffect(() => { (window as { __render?: unknown }).__render = info; }, [info]);
  useFrame((_, dt) => {
    const s = st.current;
    if (dt > 0.5 || !pace.full) return; // повернення з фону або економний режим
    s.n++; s.t += dt;
    if (s.t < 2) return;
    const fps = s.n / s.t; s.n = s.t = 0;
    const next = fps < 32 ? Math.max(Math.min(1, max), s.dpr * 0.82) : fps > 56 ? Math.min(max, s.dpr * 1.1) : s.dpr;
    if (Math.abs(next - s.dpr) > 0.04) { s.dpr = next; set(next); }
  });
  return null;
}
function Environment() {
  const { gl, scene } = useThree();
  useEffect(() => { const p = new THREE.PMREMGenerator(gl), e = p.fromScene(new RoomEnvironment(), 0.04).texture; scene.environment = e; scene.environmentIntensity = 0.32; p.dispose(); return () => { scene.environment = null; e.dispose(); }; }, [gl, scene]);
  return null;
}
export function supportsWebGL(): boolean { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } }

interface Props { board: BoardConfig; view?: GameView | null; attract?: boolean; players?: PlayerState[]; onCell?: (i: number) => void; resetKey?: number; inset?: Inset }
export function BoardCanvas({ board, view, attract = false, players, onCell, resetKey = 0, inset = NO_INSET }: Props) {
  const { quality, shadows, autoCamera, reducedMotion, speed } = useSettings(), g = useMemo(() => graphicsOf(quality, shadows), [quality, shadows]);
  const S = boardSize(board), list = view?.players ?? players ?? [], shot = useGame(s => s.shot), inner = S / 2 - 1.5;
  const same = (p: PlayerState) => list.filter(o => !o.bankrupt && o.pos === p.pos && o.inJail === p.inJail);
  return (
    <Canvas flat frameloop="demand" key={`${g.antialias}/${g.shadows}`} shadows={g.shadows ? 'percentage' : false} dpr={g.dpr} gl={{ antialias: g.antialias, powerPreference: 'high-performance' }} camera={{ fov: 32, near: 0.5, far: 120, position: [0, 20, 12] }} style={{ touchAction: 'none' }} aria-label="Ігрове поле">
      <color attach="background" args={['#123f33']} />
      <fog attach="fog" args={['#123f33', S * 2.6, S * 5]} />
      <Environment />
      <hemisphereLight args={['#fff6e0', '#2a4a3d', 0.62]} />
      <directionalLight position={[S * 0.45, S * 1.1, S * 0.35]} intensity={1.75} color="#fff0d6" castShadow={g.shadows} shadow-mapSize={g.mobile ? [1024, 1024] : [2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.03}>
        <orthographicCamera attach="shadow-camera" args={[-S * 0.75, S * 0.75, S * 0.75, -S * 0.75, 0.5, S * 3]} />
      </directionalLight>
      <mesh rotation-x={-Math.PI / 2} position-y={-0.32} receiveShadow><planeGeometry args={[S * 9, S * 9]} /><meshStandardMaterial color="#1a5444" roughness={0.95} /></mesh>
      <Board b={board} g={g} onCell={onCell} />
      <Deck x={-inner * 0.62} z={inner * 0.72} color="#f08a24" edge="#ffe08a" count={view?.deckCounts.chance ?? 16} />
      <Deck x={inner * 0.62} z={inner * 0.72} color="#2f7fc4" edge="#cfe9f8" count={view?.deckCounts.chest ?? 16} />
      <Suspense fallback={null}>
        {list.map(p => <Token key={p.id} board={board} player={p} index={Math.max(0, same(p).findIndex(o => o.id === p.id))} total={Math.max(1, same(p).length)} active={!!view && view.phase !== 'over' && view.current === p.id} mobile={g.mobile} calm={reducedMotion} />)}
      </Suspense>
      <Suspense fallback={null}><Dice mobile={g.mobile} shown={!!view?.dice} /></Suspense>
      {view && <Suspense fallback={null}><Pieces board={board} view={view} mobile={g.mobile} /></Suspense>}
      <Rig S={S} board={board} shot={autoCamera ? shot : WHOLE} calm={reducedMotion} speed={speed} attract={attract} resetKey={resetKey} inset={inset} />
      <Ticker idleFps={attract || !g.mobile ? 30 : 20} />
      <Adaptive max={g.dpr} />
    </Canvas>
  );
}
