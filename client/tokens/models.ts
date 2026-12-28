import { useMemo } from 'react';
import { useLoader } from '@react-three/fiber';
import * as THREE from 'three';
import { ART } from '@shared/constants';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type ModelId = 'tryzub' | 'kalyna' | 'pysanka' | 'kozak' | 'litak' | 'kavun' | 'lihtar' | 'glechyk' | 'house' | 'hotel' | 'dice-ivory' | 'dice-azure';
const url = (id: ModelId, mobile: boolean) => `./models/${id}${mobile ? '.mobile' : ''}.glb?v=${ART}`;

/** Копія моделі; матеріал base фарбується в колір гравця. */
export function useModel(id: ModelId, mobile: boolean, tint?: string): THREE.Group {
  const gltf = useLoader(GLTFLoader, url(id, mobile));
  return useMemo(() => {
    const g = gltf.scene.clone(true);
    g.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = true; m.receiveShadow = true;
      if (tint && (m.material as THREE.MeshStandardMaterial).name === 'base') {
        const mat = (m.material as THREE.MeshStandardMaterial).clone();
        mat.color.set(tint); mat.map = null; mat.roughness = 0.35;
        m.material = mat;
      }
    });
    return g;
  }, [gltf, tint]);
}
/** Геометрії будинку чи готелю для інстансингу: один виклик на матеріал, хоч скільки будівель на полі. */
export function useParts(id: ModelId, mobile: boolean): { geometry: THREE.BufferGeometry; material: THREE.Material; matrix: THREE.Matrix4 }[] {
  const gltf = useLoader(GLTFLoader, url(id, mobile));
  return useMemo(() => {
    const out: { geometry: THREE.BufferGeometry; material: THREE.Material; matrix: THREE.Matrix4 }[] = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) out.push({ geometry: m.geometry, material: m.material as THREE.Material, matrix: m.matrixWorld.clone() }); });
    return out;
  }, [gltf]);
}
/** Моделі партії починають вантажитися ще в меню, щоб поле з'являлося одразу цілим. */
export function preloadModels(mobile: boolean): void { for (const id of ['house', 'hotel', 'dice-ivory', 'dice-azure'] as const) useLoader.preload(GLTFLoader, url(id, mobile)); }
