import * as THREE from 'three';
import { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { ClassId, MonsterId } from '../types/game';

/**
 * 外部 3D 模型（.glb / .gltf）載入註冊表。
 * 預留 public/assets/models/*.glb 接口：
 * 只要將檔案放入該目錄並於下方對應表登記，系統即會自動替換對應模型或動作庫。
 */
export const EXTERNAL_MODEL_OVERRIDES: Partial<Record<string, string>> = {};

/** 5 大職業玩家角色 KayKit Adventurers .glb 對應表（Rogue.glb / Barbarian.glb 保留於目錄中預留日後二轉） */
export const PLAYER_CLASS_MODELS: Record<ClassId, string> = {
  warrior: '/assets/models/Knight.glb',
  thief: '/assets/models/Rogue_Hooded.glb',
  archer: '/assets/models/Ranger.glb',
  wizard: '/assets/models/Mage.glb',
  priest: '/assets/models/Mage.glb',
};

/** 全部 11 種怪物與三大世界魔王 .glb 對應表 */
export const MONSTER_MODELS: Record<
  MonsterId,
  { url: string; targetHeight: number; isKayKitSkeleton?: boolean; isFloating?: boolean }
> = {
  slime: { url: '/assets/models/monsters/Green Blob.glb', targetHeight: 1.55 },
  wolf: { url: '/assets/models/monsters/Monkroose.glb', targetHeight: 1.9 },
  goblin: { url: '/assets/models/monsters/Orc.glb', targetHeight: 2.15 },
  skeleton: {
    url: '/assets/models/monsters/Skeleton_Warrior.glb',
    targetHeight: 2.35,
    isKayKitSkeleton: true,
  },
  ice_wolf: { url: '/assets/models/monsters/Blue Demon.glb', targetHeight: 2.0 },
  frost_giant: { url: '/assets/models/monsters/Yeti.glb', targetHeight: 3.25 },
  lava_lizard: { url: '/assets/models/monsters/Dino.glb', targetHeight: 2.4 },
  flame_golem: {
    url: '/assets/models/monsters/Goleling Evolved.glb',
    targetHeight: 3.3,
    isFloating: true,
  },
  boss_lich: {
    url: '/assets/models/monsters/Skeleton_Mage.glb',
    targetHeight: 3.85,
    isKayKitSkeleton: true,
    isFloating: true,
  },
  boss_frost_dragon: {
    url: '/assets/models/monsters/Dragon.glb',
    targetHeight: 4.5,
    isFloating: true,
  },
  boss_flame_dragon: {
    url: '/assets/models/monsters/Dragon Evolved.glb',
    targetHeight: 5.0,
    isFloating: true,
  },
};

export interface WeaponModelConfig {
  url: string;
  scale?: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
}

export interface ClassWeaponModelOverrides {
  leftHand?: WeaponModelConfig;
  rightHand?: WeaponModelConfig;
}

/** 預留外部武器 .glb 對應表 */
export const PLAYER_WEAPON_MODEL_OVERRIDES: Partial<Record<ClassId, ClassWeaponModelOverrides>> = {};

/** 預留外部骨骼動作庫 .glb */
export const EXTERNAL_ANIMATION_LIB_OVERRIDES: Partial<Record<ClassId, string[]>> = {};

export interface LoadedSkinnedModel {
  scene: THREE.Object3D;
  animations: THREE.AnimationClip[];
}

interface CachedGltfAsset {
  gltf: GLTF;
  rawSize: THREE.Vector3;
  rawCenter: THREE.Vector3;
  rawMinY: number;
}

function markSharedResources(root: THREE.Object3D): void {
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (mesh.geometry) {
      mesh.geometry.userData = { ...(mesh.geometry.userData ?? {}), __sharedCache: true };
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      mat.userData = { ...(mat.userData ?? {}), __sharedCache: true };
      const std = mat as THREE.MeshStandardMaterial;
      for (const tex of [std.map, std.emissiveMap, std.normalMap, std.roughnessMap, std.alphaMap]) {
        if (tex) {
          tex.userData = { ...(tex.userData ?? {}), __sharedCache: true };
        }
      }
    }
  });
}

export class ModelRegistry {
  private static loader = new GLTFLoader();
  private static gltfCache = new Map<string, CachedGltfAsset>();
  private static inflight = new Map<string, Promise<CachedGltfAsset>>();

  /** 載入並快取單一 GLTF/GLB（併發請求自動去重，並自動保護共用 Geometry / Texture 不被切圖誤刪） */
  private static loadGltfOnce(url: string): Promise<CachedGltfAsset> {
    const cached = this.gltfCache.get(url);
    if (cached) return Promise.resolve(cached);

    const pending = this.inflight.get(url);
    if (pending) return pending;

    const promise = this.loader
      .loadAsync(encodeURI(url))
      .then((gltf) => {
        markSharedResources(gltf.scene);
        gltf.scene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const rawSize = new THREE.Vector3();
        const rawCenter = new THREE.Vector3();
        box.getSize(rawSize);
        box.getCenter(rawCenter);
        const rawMinY = Number.isFinite(box.min.y) ? box.min.y : 0;

        const clipNames = (gltf.animations ?? []).map((clip) => clip.name);
        console.info(
          `[ModelRegistry] Loaded ${url} (${clipNames.length} animations${clipNames.length > 0 ? `: ${clipNames.slice(0, 6).join(', ')}` : ''})`,
        );

        const asset: CachedGltfAsset = { gltf, rawSize, rawCenter, rawMinY };
        this.gltfCache.set(url, asset);
        this.inflight.delete(url);
        return asset;
      })
      .catch((err) => {
        this.inflight.delete(url);
        throw err;
      });

    this.inflight.set(url, promise);
    return promise;
  }

  /**
   * 載入並以 SkeletonUtils.clone() 複製帶骨架模型，同時獨立複製材質（保留共用 Texture 與 Geometry 省記憶體），
   * 確保多名同職業玩家與多隻同種怪物各自擁有獨立動畫與受擊閃白／狀態染色。
   */
  static async loadSkinnedModel(url: string): Promise<LoadedSkinnedModel> {
    const asset = await this.loadGltfOnce(url);
    const clonedScene = SkeletonUtils.clone(asset.gltf.scene);

    clonedScene.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((m) => {
          const c = m.clone();
          c.userData = { ...(c.userData ?? {}), __sharedCache: false };
          return c;
        });
      } else if (mesh.material) {
        const c = mesh.material.clone();
        c.userData = { ...(c.userData ?? {}), __sharedCache: false };
        mesh.material = c;
      }
    });

    return {
      scene: clonedScene,
      animations: asset.gltf.animations ?? [],
    };
  }

  /**
   * 載入靜態場景環境道具（.gltf / .glb），自動依 BoundingBox 正規化高度並將底部精準貼齊 y = 0。
   * 直接重用快取 Geometry 與 Material（零重複貼圖／零記憶體膨脹）。
   */
  static async loadEnvProp(url: string, targetHeight: number): Promise<THREE.Group | null> {
    try {
      const asset = await this.loadGltfOnce(url);
      const clone = asset.gltf.scene.clone(true);
      const rawH = asset.rawSize.y > 0.01 ? asset.rawSize.y : 1;
      const scale = targetHeight / rawH;
      clone.scale.setScalar(scale);
      clone.position.set(
        -asset.rawCenter.x * scale,
        -asset.rawMinY * scale,
        -asset.rawCenter.z * scale,
      );
      const wrapper = new THREE.Group();
      wrapper.add(clone);
      return wrapper;
    } catch (err) {
      console.warn(`[ModelRegistry] Failed to load env prop ${url}:`, err);
      return null;
    }
  }

  /** 嘗試載入已登記的外部武器 .glb（獨立複製材質）；未登記或失敗回傳 null */
  static async tryLoadWeaponModel(cfg?: WeaponModelConfig): Promise<THREE.Object3D | null> {
    if (!cfg?.url) return null;
    try {
      const asset = await this.loadGltfOnce(cfg.url);
      const clone = asset.gltf.scene.clone(true);
      clone.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((m) => {
            const c = m.clone();
            c.userData = { ...(c.userData ?? {}), __sharedCache: false };
            return c;
          });
        } else if (mesh.material) {
          const c = mesh.material.clone();
          c.userData = { ...(c.userData ?? {}), __sharedCache: false };
          mesh.material = c;
        }
      });
      if (cfg.scale !== undefined) clone.scale.setScalar(cfg.scale);
      if (cfg.position) clone.position.set(...cfg.position);
      if (cfg.rotation) clone.rotation.set(...cfg.rotation);
      return clone;
    } catch (err) {
      console.warn(`[ModelRegistry] Failed to load weapon ${cfg.url}, using procedural weapon.`, err);
      return null;
    }
  }

  /** 載入外部獨立動作庫（如 Rig_Medium_CombatRanged.glb）的動畫剪輯清單 */
  static async loadExtraAnimations(classId: ClassId): Promise<THREE.AnimationClip[]> {
    const urls = EXTERNAL_ANIMATION_LIB_OVERRIDES[classId];
    if (!urls || urls.length === 0) return [];
    const clips: THREE.AnimationClip[] = [];
    for (const url of urls) {
      try {
        const asset = await this.loadGltfOnce(url);
        if (asset.gltf.animations && asset.gltf.animations.length > 0) {
          clips.push(...asset.gltf.animations);
        }
      } catch (err) {
        console.warn(`[ModelRegistry] Failed to load animation library ${url}.`, err);
      }
    }
    return clips;
  }

  static async tryLoadOrFallback(
    key: string,
    createFallback: () => THREE.Object3D,
  ): Promise<THREE.Object3D> {
    const url = EXTERNAL_MODEL_OVERRIDES[key];
    if (url) {
      try {
        const asset = await this.loadGltfOnce(url);
        return asset.gltf.scene.clone(true);
      } catch (err) {
        console.warn(`[ModelRegistry] Failed to load ${url}, using procedural fallback.`, err);
      }
    }
    return createFallback();
  }
}
