import * as THREE from 'three';
import { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { ClassId } from '../types/game';

/**
 * 外部 3D 模型（.glb / .gltf）載入註冊表。
 * 預留 public/assets/models/*.glb 接口：
 * 只要將檔案放入該目錄並於 EXTERNAL_MODEL_OVERRIDES / PLAYER_CLASS_MODELS 登記，系統即會自動替換對應模型。
 */
export const EXTERNAL_MODEL_OVERRIDES: Partial<Record<string, string>> = {
  // 預留場景物件與怪物 .glb 覆寫接口：
  // tree_pine: '/assets/models/tree_pine.glb',
  // house_blacksmith: '/assets/models/house_blacksmith.glb',
};

/** 5 大職業玩家角色 KayKit Adventurers .glb 對應表（Rogue.glb / Barbarian.glb 保留於目錄中預留日後二轉） */
export const PLAYER_CLASS_MODELS: Record<ClassId, string> = {
  warrior: '/assets/models/Knight.glb',
  thief: '/assets/models/Rogue_Hooded.glb',
  archer: '/assets/models/Ranger.glb',
  wizard: '/assets/models/Mage.glb',
  priest: '/assets/models/Mage.glb',
};

export interface LoadedSkinnedModel {
  scene: THREE.Object3D;
  animations: THREE.AnimationClip[];
}

interface CachedGltfAsset {
  gltf: GLTF;
  logged: boolean;
}

export class ModelRegistry {
  private static loader = new GLTFLoader();
  private static staticCache = new Map<string, THREE.Object3D>();
  private static gltfCache = new Map<string, CachedGltfAsset>();
  private static inflight = new Map<string, Promise<GLTF>>();

  /** 載入並快取單一 GLTF（併發請求自動去重，避免多個同職業玩家重複下載） */
  private static loadGltfOnce(url: string): Promise<GLTF> {
    const cached = this.gltfCache.get(url);
    if (cached) return Promise.resolve(cached.gltf);

    const pending = this.inflight.get(url);
    if (pending) return pending;

    const promise = this.loader
      .loadAsync(url)
      .then((gltf) => {
        gltf.scene.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });
        const clipNames = (gltf.animations ?? []).map((clip) => clip.name);
        console.info(
          `[ModelRegistry] Loaded ${url} (${clipNames.length} animations${clipNames.length > 0 ? `: ${clipNames.join(', ')}` : ' - using procedural rig fallback'})`,
        );
        this.gltfCache.set(url, { gltf, logged: true });
        this.inflight.delete(url);
        return gltf;
      })
      .catch((err) => {
        this.inflight.delete(url);
        throw err;
      });

    this.inflight.set(url, promise);
    return promise;
  }

  /**
   * 載入並以 SkeletonUtils.clone() 複製帶骨架模型，同時獨立複製材質，
   * 確保多名同職業玩家（含遠端玩家）各自擁有獨立動畫與受擊閃白／染色狀態。
   */
  static async loadSkinnedModel(url: string): Promise<LoadedSkinnedModel> {
    const gltf = await this.loadGltfOnce(url);
    const clonedScene = SkeletonUtils.clone(gltf.scene);

    clonedScene.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((m) => m.clone());
      } else if (mesh.material) {
        mesh.material = mesh.material.clone();
      }
    });

    return {
      scene: clonedScene,
      animations: gltf.animations ?? [],
    };
  }

  static async tryLoadOrFallback(
    key: string,
    createFallback: () => THREE.Object3D,
  ): Promise<THREE.Object3D> {
    const cached = this.staticCache.get(key);
    if (cached) {
      return cached.clone(true);
    }

    const url = EXTERNAL_MODEL_OVERRIDES[key];
    if (url) {
      try {
        const gltf = await this.loadGltfOnce(url);
        this.staticCache.set(key, gltf.scene);
        return gltf.scene.clone(true);
      } catch (err) {
        console.warn(`[ModelRegistry] Failed to load ${url}, using procedural fallback.`, err);
      }
    }

    return createFallback();
  }
}
