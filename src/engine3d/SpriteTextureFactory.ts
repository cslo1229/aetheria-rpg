import * as THREE from 'three';
import { EXTERNAL_ASSET_OVERRIDES, TEXTURE_KEYS, TextureKey } from '../assets/AssetManifest';

const FALLBACK_PALETTES: Record<string, { primary: string; trim: string; hair: string; label: string }> = {
  [TEXTURE_KEYS.PLAYER_WARRIOR_M]: { primary: '#c83a2e', trim: '#facc15', hair: '#4a2511', label: '戰♂' },
  [TEXTURE_KEYS.PLAYER_WARRIOR_F]: { primary: '#e11d48', trim: '#fde047', hair: '#7c2d12', label: '戰♀' },
  [TEXTURE_KEYS.PLAYER_THIEF_M]: { primary: '#1e293b', trim: '#10b981', hair: '#0f172a', label: '盜♂' },
  [TEXTURE_KEYS.PLAYER_THIEF_F]: { primary: '#312e81', trim: '#34d399', hair: '#1e1b4b', label: '盜♀' },
  [TEXTURE_KEYS.PLAYER_ARCHER_M]: { primary: '#15803d', trim: '#fde047', hair: '#78350f', label: '弓♂' },
  [TEXTURE_KEYS.PLAYER_ARCHER_F]: { primary: '#16a34a', trim: '#fef08a', hair: '#92400e', label: '弓♀' },
  [TEXTURE_KEYS.PLAYER_WIZARD_M]: { primary: '#2563eb', trim: '#93c5fd', hair: '#1e3a8a', label: '法♂' },
  [TEXTURE_KEYS.PLAYER_WIZARD_F]: { primary: '#7c3aed', trim: '#e0e7ff', hair: '#c4b5fd', label: '法♀' },
  [TEXTURE_KEYS.PLAYER_PRIEST_M]: { primary: '#f8fafc', trim: '#f59e0b', hair: '#92400e', label: '祭♂' },
  [TEXTURE_KEYS.PLAYER_PRIEST_F]: { primary: '#fce7f3', trim: '#f59e0b', hair: '#78350f', label: '祭♀' },
  [TEXTURE_KEYS.NPC_HEALER]: { primary: '#14b8a6', trim: '#fef9c3', hair: '#fbbf24', label: '治' },
  [TEXTURE_KEYS.NPC_BLACKSMITH]: { primary: '#92400e', trim: '#f97316', hair: '#3f2e21', label: '鍛' },
  [TEXTURE_KEYS.MONSTER_SLIME]: { primary: '#38bdf8', trim: '#e0f2fe', hair: '#0284c7', label: '史' },
  [TEXTURE_KEYS.MONSTER_GOBLIN]: { primary: '#65a30d', trim: '#b45309', hair: '#365314', label: '妖' },
  [TEXTURE_KEYS.MONSTER_SKELETON]: { primary: '#e2e8f0', trim: '#a855f7', hair: '#94a3b8', label: '骨' },
};

/**
 * 2D 紙片角色貼圖工廠：
 * - 優先從 public/assets/sprites/ 載入高解析立繪並以 Offscreen Canvas 繪製銳利描邊與清晰像素感
 * - 若未配置外部檔案，自動以 Offscreen Canvas 繪製清晰帶描邊的 RO 風格像素佔位圖
 * - 支援替換 public/assets/ 精靈圖檔直接生效
 */
export class SpriteTextureFactory {
  private static textureCache = new Map<string, THREE.CanvasTexture>();
  private static dataUrlCache = new Map<string, string>();
  private static preloaded = false;

  static async preloadAll(): Promise<void> {
    if (this.preloaded) return;
    const keysToLoad: string[] = [
      TEXTURE_KEYS.PLAYER_WARRIOR_M,
      TEXTURE_KEYS.PLAYER_WARRIOR_F,
      TEXTURE_KEYS.PLAYER_THIEF_M,
      TEXTURE_KEYS.PLAYER_THIEF_F,
      TEXTURE_KEYS.PLAYER_ARCHER_M,
      TEXTURE_KEYS.PLAYER_ARCHER_F,
      TEXTURE_KEYS.PLAYER_WIZARD_M,
      TEXTURE_KEYS.PLAYER_WIZARD_F,
      TEXTURE_KEYS.PLAYER_PRIEST_M,
      TEXTURE_KEYS.PLAYER_PRIEST_F,
      TEXTURE_KEYS.NPC_HEALER,
      TEXTURE_KEYS.NPC_BLACKSMITH,
      TEXTURE_KEYS.MONSTER_SLIME,
      TEXTURE_KEYS.MONSTER_GOBLIN,
      TEXTURE_KEYS.MONSTER_SKELETON,
    ];

    await Promise.all(keysToLoad.map((k) => this.loadTexture(k)));
    this.preloaded = true;
  }

  static getTexture(key: string): THREE.CanvasTexture {
    const cached = this.textureCache.get(key);
    if (cached) return cached;
    const fallback = this.buildFallbackTexture(key);
    this.textureCache.set(key, fallback);
    return fallback;
  }

  static getPortraitDataUrl(key: string): string {
    const cached = this.dataUrlCache.get(key);
    if (cached) return cached;
    const url = EXTERNAL_ASSET_OVERRIDES[key as TextureKey];
    if (url) return url;
    const tex = this.getTexture(key);
    const canvas = tex.image as HTMLCanvasElement;
    const dataUrl = canvas.toDataURL('image/png');
    this.dataUrlCache.set(key, dataUrl);
    return dataUrl;
  }

  private static async loadTexture(key: string): Promise<THREE.CanvasTexture> {
    const existing = this.textureCache.get(key);
    if (existing) return existing;

    const url = EXTERNAL_ASSET_OVERRIDES[key as TextureKey];
    if (url) {
      try {
        const img = await this.loadImage(url);
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 288;
        const ctx = canvas.getContext('2d')!;
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // 先繪製極細微深色外輪廓增強 3D 場景中的 2D 紙片辨識度（RO 經典黑邊感）
        const pad = 12;
        const availW = canvas.width - pad * 2;
        const availH = canvas.height - pad * 2;
        const scale = Math.min(availW / img.width, availH / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        const dx = (canvas.width - dw) / 2;
        const dy = canvas.height - dh - 8;

        ctx.save();
        ctx.filter = 'drop-shadow(0px 0px 2px rgba(26, 15, 8, 0.95)) drop-shadow(0px 2px 3px rgba(20, 12, 6, 0.45))';
        ctx.drawImage(img, dx, dy, dw, dh);
        ctx.restore();

        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.LinearFilter;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.needsUpdate = true;

        this.textureCache.set(key, tex);
        this.dataUrlCache.set(key, canvas.toDataURL('image/png'));
        return tex;
      } catch {
        // 外部資源載入失敗時退回 Offscreen Canvas 像素佔位圖
      }
    }

    const fb = this.buildFallbackTexture(key);
    this.textureCache.set(key, fb);
    return fb;
  }

  private static loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = (err) => reject(err);
      img.src = url;
    });
  }

  private static buildFallbackTexture(key: string): THREE.CanvasTexture {
    const pal = FALLBACK_PALETTES[key] ?? {
      primary: '#38bdf8',
      trim: '#fef08a',
      hair: '#334155',
      label: '角',
    };
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 180;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 160, 180);

    // 清晰像素風帶深色描邊的佔位角色
    const drawOutlinedRect = (x: number, y: number, w: number, h: number, fill: string) => {
      ctx.fillStyle = '#1e120a';
      ctx.fillRect(x - 4, y - 4, w + 8, h + 8);
      ctx.fillStyle = fill;
      ctx.fillRect(x, y, w, h);
    };

    if (key === TEXTURE_KEYS.MONSTER_SLIME) {
      ctx.fillStyle = '#164e63';
      ctx.beginPath();
      ctx.arc(80, 128, 48, Math.PI, 0);
      ctx.lineTo(128, 162);
      ctx.lineTo(32, 162);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = pal.primary;
      ctx.beginPath();
      ctx.arc(80, 128, 42, Math.PI, 0);
      ctx.lineTo(122, 158);
      ctx.lineTo(38, 158);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(58, 120, 10, 14);
      ctx.fillRect(92, 120, 10, 14);
    } else {
      // 腿部
      drawOutlinedRect(54, 134, 18, 34, '#334155');
      drawOutlinedRect(88, 134, 18, 34, '#334155');
      // 身體衣甲
      drawOutlinedRect(44, 82, 72, 54, pal.primary);
      ctx.fillStyle = pal.trim;
      ctx.fillRect(44, 114, 72, 10);
      // 頭部與頭髮
      drawOutlinedRect(48, 28, 64, 52, '#fde6c4');
      drawOutlinedRect(44, 18, 72, 22, pal.hair);
      // 雙眼
      ctx.fillStyle = '#1e1b4b';
      ctx.fillRect(62, 52, 8, 12);
      ctx.fillRect(90, 52, 8, 12);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
    this.dataUrlCache.set(key, canvas.toDataURL('image/png'));
    return tex;
  }
}
