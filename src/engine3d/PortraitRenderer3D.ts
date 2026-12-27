import * as THREE from 'three';
import { AdvancedClassId, ClassId, Gender } from '../types/game';
import { CharacterModel3D } from './CharacterModel3D';

/**
 * 輕量 3D 頭像定妝照生成器（PortraitRenderer3D）：
 * - 全域共用單一離屏 WebGLRenderer（192×192 透明背景、抗鋸齒、柔和三點打光），避免爆 WebGL Context 上限
 * - 重用現有 CharacterModel3D，自動完整呈現：
 *   * KayKit .glb 真實 3D 角色與原貼圖色彩
 *   * 解除 T-Pose 的自然待機姿勢與手上武器
 *   * 男／女體型微調與女角馬尾無鬍鬚規則（含女弓手 Rogue.glb）
 *   * Lv.20 二轉專屬頭飾、披風、背飾、進階武器與 Barbarian.glb
 * - 以 `${classId}_${gender}_${advancedClassId ?? 'base'}` 為鍵快取 PNG DataURL，同組合絕不重複拍攝
 */
const PORTRAIT_SIZE = 192;

export class PortraitRenderer3D {
  private static renderer: THREE.WebGLRenderer | null = null;
  private static scene: THREE.Scene | null = null;
  private static camera: THREE.PerspectiveCamera | null = null;
  private static webglFailed = false;

  private static cache = new Map<string, string>();
  private static inflight = new Map<string, Promise<string | null>>();
  private static renderQueue: Promise<void> = Promise.resolve();

  public static buildKey(
    classId: ClassId,
    gender: Gender,
    advancedClassId?: AdvancedClassId | null,
    isAwakened = false,
  ): string {
    return `${classId}_${gender}_${advancedClassId || 'base'}${advancedClassId && isAwakened ? '_aw' : ''}`;
  }

  public static getCachedPortrait(
    classId: ClassId,
    gender: Gender,
    advancedClassId?: AdvancedClassId | null,
    isAwakened = false,
  ): string | null {
    return this.cache.get(this.buildKey(classId, gender, advancedClassId, isAwakened)) ?? null;
  }

  private static ensureContext(): boolean {
    if (this.webglFailed) return false;
    if (this.renderer && this.scene && this.camera) return true;
    try {
      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
        powerPreference: 'low-power',
      });
      renderer.setPixelRatio(1);
      renderer.setSize(PORTRAIT_SIZE, PORTRAIT_SIZE, false);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.setClearColor(0x000000, 0);

      const scene = new THREE.Scene();

      // 柔和三點打光：確保 KayKit 原貼圖清晰明亮不發白、不變色
      const hemi = new THREE.HemisphereLight(0xfffbeb, 0x3b2a1e, 1.35);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff6e5, 1.55);
      keyLight.position.set(2.4, 3.8, 3.6);
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0xbae6fd, 0.72);
      rimLight.position.set(-2.8, 2.6, -2.4);
      scene.add(rimLight);

      const camera = new THREE.PerspectiveCamera(31, 1, 0.1, 30);
      camera.position.set(0.08, 1.72, 3.65);
      camera.lookAt(0, 1.38, 0);

      this.renderer = renderer;
      this.scene = scene;
      this.camera = camera;
      return true;
    } catch {
      this.webglFailed = true;
      return false;
    }
  }

  /**
   * 取得或非同步拍攝指定組合的 3D 定妝照 PNG DataURL。
   * 若 WebGL 不可用或載入失敗回傳 null（呼叫端保留 2D 佔位圖）。
   */
  public static getPortraitDataUrl(
    classId: ClassId,
    gender: Gender,
    advancedClassId?: AdvancedClassId | null,
    isAwakened = false,
  ): Promise<string | null> {
    const key = this.buildKey(classId, gender, advancedClassId, isAwakened);
    const cached = this.cache.get(key);
    if (cached) return Promise.resolve(cached);

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const job = new Promise<string | null>((resolve) => {
      this.renderQueue = this.renderQueue
        .then(async () => {
          const hit = this.cache.get(key);
          if (hit) {
            resolve(hit);
            return;
          }
          const url = await this.captureSingle(
            classId,
            gender,
            advancedClassId ?? null,
            Boolean(advancedClassId && isAwakened),
          );
          if (url) {
            this.cache.set(key, url);
          }
          resolve(url);
        })
        .catch(() => {
          resolve(null);
        })
        .finally(() => {
          this.inflight.delete(key);
        });
    });

    this.inflight.set(key, job);
    return job;
  }

  private static async captureSingle(
    classId: ClassId,
    gender: Gender,
    advancedClassId: AdvancedClassId | null,
    isAwakened = false,
  ): Promise<string | null> {
    if (!this.ensureContext() || !this.renderer || !this.scene || !this.camera) {
      return null;
    }

    let model: CharacterModel3D | null = null;
    try {
      model = new CharacterModel3D({
        type: 'player',
        classId,
        gender,
        advancedClassId,
        isAwakened,
      });
      await model.whenReady();

      // 執行一次自然待機姿勢更新（解除 T-Pose 並將雙手與武器自然擺位）
      model.syncTransform(0, 0, Math.PI / 2, 16, {
        isMoving: false,
        walkPhase: 0,
        attackPunch: 0,
      });

      // 重設於原點並微斜 ~16° 英雄角度朝向鏡頭（+Z）
      model.group.position.set(0, 0, 0);
      model.group.rotation.set(0, 0.28, 0);
      model.group.updateMatrixWorld(true);

      // 依角色實際包圍盒微調鏡頭對準中上半身（確保完整拍到臉部、女角馬尾、二轉頭飾與武器）
      const box = new THREE.Box3().setFromObject(model.group);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      if (!box.isEmpty()) {
        box.getSize(size);
        box.getCenter(center);
        const h = Math.max(1.8, Math.min(3.4, size.y));
        const targetY = box.min.y + h * 0.62;
        const dist = Math.max(2.9, h * 1.46);
        this.camera.position.set(0.12, targetY + h * 0.08, dist);
        this.camera.lookAt(center.x, targetY, center.z);
      } else {
        this.camera.position.set(0.08, 1.72, 3.65);
        this.camera.lookAt(0, 1.38, 0);
      }

      this.scene.add(model.group);
      this.renderer.clear(true, true, true);
      this.renderer.render(this.scene, this.camera);
      const dataUrl = this.renderer.domElement.toDataURL('image/png');
      this.scene.remove(model.group);
      model.dispose();
      model = null;
      return dataUrl;
    } catch {
      if (model) {
        try {
          this.scene?.remove(model.group);
          model.dispose();
        } catch {
          // ignore cleanup error
        }
      }
      return null;
    }
  }
}
