import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * 外部 3D 模型（.glb / .gltf）載入註冊表。
 * 預留 public/assets/models/*.glb 接口：
 * 只要將檔案放入該目錄並於 EXTERNAL_MODEL_OVERRIDES 登記，系統即會自動替換對應的程序化低多邊形物件。
 */
export const EXTERNAL_MODEL_OVERRIDES: Partial<Record<string, string>> = {
  // 範例：
  // tree_pine: '/assets/models/tree_pine.glb',
  // house_blacksmith: '/assets/models/house_blacksmith.glb',
  // ore_crystal: '/assets/models/ore_crystal.glb',
};

export class ModelRegistry {
  private static loader = new GLTFLoader();
  private static cache = new Map<string, THREE.Object3D>();

  static async tryLoadOrFallback(
    key: string,
    createFallback: () => THREE.Object3D,
  ): Promise<THREE.Object3D> {
    const cached = this.cache.get(key);
    if (cached) {
      return cached.clone(true);
    }

    const url = EXTERNAL_MODEL_OVERRIDES[key];
    if (url) {
      try {
        const gltf = await this.loader.loadAsync(url);
        gltf.scene.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });
        this.cache.set(key, gltf.scene);
        return gltf.scene.clone(true);
      } catch {
        // 找不到外部 .glb 時優雅退回程序化低多邊形 3D 幾何
      }
    }

    return createFallback();
  }
}
