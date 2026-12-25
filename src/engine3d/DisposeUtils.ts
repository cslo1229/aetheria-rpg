import * as THREE from 'three';

/**
 * 深度釋放 Three.js Object3D 樹下所有 Geometry、Material 與動態 Texture，
 * 透過 Set 去重確保共用幾何／材質只會 dispose 一次，避免切換地圖時手機記憶體洩漏與掉幀。
 * 若資源標記了 `userData.__sharedCache = true`（來自 ModelRegistry 快取模板），則保留不釋放以免破壞跨地圖重用。
 */
export function disposeObject3D(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const meshLike = obj as {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (
      meshLike.geometry &&
      typeof meshLike.geometry.dispose === 'function' &&
      !meshLike.geometry.userData?.__sharedCache
    ) {
      geometries.add(meshLike.geometry);
    }
    if (meshLike.material) {
      const mats = Array.isArray(meshLike.material) ? meshLike.material : [meshLike.material];
      for (const mat of mats) {
        if (!mat || mat.userData?.__sharedCache) continue;
        materials.add(mat);
        const std = mat as THREE.MeshStandardMaterial;
        const texCandidates = [
          std.map,
          std.emissiveMap,
          std.normalMap,
          std.roughnessMap,
          std.alphaMap,
        ];
        for (const tex of texCandidates) {
          if (tex && !tex.userData?.__sharedCache) {
            textures.add(tex);
          }
        }
      }
    }
  });

  for (const tex of textures) {
    tex.dispose();
  }
  for (const mat of materials) {
    mat.dispose();
  }
  for (const geo of geometries) {
    geo.dispose();
  }
}
