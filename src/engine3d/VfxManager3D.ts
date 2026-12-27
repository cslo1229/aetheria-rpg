import * as THREE from 'three';
import { getTerrainHeight, logicToWorld3D, WORLD_SCALE } from './CoordUtils';

interface ActiveVfx {
  elapsedMs: number;
  durationMs: number;
  critical?: boolean;
  particleCount?: number;
  update: (dtSec: number, progress: number) => void;
  cleanup: () => void;
}

interface DynamicLightSlot {
  light: THREE.PointLight;
  elapsedMs: number;
  durationMs: number;
  maxIntensity: number;
  active: boolean;
}

export interface FloatingTextEvent {
  logicX: number;
  logicY: number;
  heightOffset: number;
  text: string;
  color: string;
  fontSize: number;
  style?: 'default' | 'levelUp';
}

interface VfxTextureCache {
  softGlow: THREE.CanvasTexture;
  starburst: THREE.CanvasTexture;
  slashArc: THREE.CanvasTexture;
  runeCircle: THREE.CanvasTexture;
  groundCrack: THREE.CanvasTexture;
}

const MAX_ACTIVE_VFX = 72;
const MAX_ACTIVE_PARTICLES = 260;
const MAX_DYNAMIC_LIGHTS = 3;

/** 生成一次並全域重用的程序化發光貼圖組（Offscreen Canvas） */
function createProceduralVfxTextures(): VfxTextureCache {
  const makeTex = (size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      draw(ctx, size);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  };

  // 1. 柔和光球（Soft Glow）
  const softGlow = makeTex(128, (ctx, s) => {
    const half = s / 2;
    const g = ctx.createRadialGradient(half, half, 0, half, half, half);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.28, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.62, 'rgba(255,255,255,0.28)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });

  // 2. 八芒星芒閃光（Starburst）
  const starburst = makeTex(128, (ctx, s) => {
    const c = s / 2;
    const bg = ctx.createRadialGradient(c, c, 0, c, c, c * 0.65);
    bg.addColorStop(0, 'rgba(255,255,255,1)');
    bg.addColorStop(0.35, 'rgba(255,255,255,0.55)');
    bg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, s, s);

    ctx.save();
    ctx.translate(c, c);
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 4);
      const len = i % 2 === 0 ? c * 0.94 : c * 0.68;
      const w = i % 2 === 0 ? 5.5 : 3.5;
      const ray = ctx.createLinearGradient(-len, 0, len, 0);
      ray.addColorStop(0, 'rgba(255,255,255,0)');
      ray.addColorStop(0.42, 'rgba(255,255,255,0.85)');
      ray.addColorStop(0.5, 'rgba(255,255,255,1)');
      ray.addColorStop(0.58, 'rgba(255,255,255,0.85)');
      ray.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = ray;
      ctx.beginPath();
      ctx.ellipse(0, 0, len, w, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  });

  // 3. 銳利月牙刀光弧（Slash Arc）
  const slashArc = makeTex(256, (ctx, s) => {
    const cx = s / 2;
    const cy = s / 2;
    ctx.save();
    ctx.translate(cx, cy);
    for (let i = 0; i < 16; i++) {
      const f = i / 15;
      const r = s * (0.46 - f * 0.22);
      const alpha = Math.pow(1 - f, 1.8) * 0.32;
      ctx.strokeStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
      ctx.lineWidth = 4 + (1 - f) * 5;
      ctx.beginPath();
      ctx.arc(0, 0, r, -Math.PI * 0.44 + f * 0.14, Math.PI * 0.44 - f * 0.14);
      ctx.stroke();
    }
    // 最外緣純白銳利劍刃
    ctx.strokeStyle = 'rgba(255,255,255,0.98)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.46, -Math.PI * 0.45, Math.PI * 0.45);
    ctx.stroke();
    ctx.restore();
  });

  // 4. 魔法符文圓陣（Magic Rune Circle）
  const runeCircle = makeTex(256, (ctx, s) => {
    const c = s / 2;
    ctx.save();
    ctx.translate(c, c);
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';

    // 外雙環
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(0, 0, c * 0.92, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, c * 0.8, 0, Math.PI * 2);
    ctx.stroke();

    // 內環
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, c * 0.48, 0, Math.PI * 2);
    ctx.stroke();

    // 外環 24 刻度符文
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const r1 = c * 0.81;
      const r2 = c * (i % 2 === 0 ? 0.91 : 0.87);
      ctx.lineWidth = i % 2 === 0 ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      ctx.stroke();
    }

    // 六芒星幾何陣紋
    const drawPoly = (sides: number, radius: number, rot: number, lw: number) => {
      ctx.lineWidth = lw;
      ctx.beginPath();
      for (let i = 0; i <= sides; i++) {
        const a = rot + (i / sides) * Math.PI * 2;
        const x = Math.cos(a) * radius;
        const y = Math.sin(a) * radius;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    drawPoly(3, c * 0.78, -Math.PI / 2, 2.8);
    drawPoly(3, c * 0.78, Math.PI / 2, 2.8);
    drawPoly(6, c * 0.48, 0, 1.8);

    // 中心柔光核心
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, c * 0.46);
    g.addColorStop(0, 'rgba(255,255,255,0.45)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, c * 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  // 5. 地面放射狀裂紋／焦痕（Ground Crack）
  const groundCrack = makeTex(256, (ctx, s) => {
    const c = s / 2;
    ctx.save();
    ctx.translate(c, c);

    // 中心焦灼發光核
    const core = ctx.createRadialGradient(0, 0, 0, 0, 0, c * 0.42);
    core.addColorStop(0, 'rgba(255,255,255,0.95)');
    core.addColorStop(0.5, 'rgba(255,255,255,0.38)');
    core.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(0, 0, c * 0.42, 0, Math.PI * 2);
    ctx.fill();

    // 10 條放射狀鋸齒裂紋
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    for (let i = 0; i < 10; i++) {
      const baseA = (i / 10) * Math.PI * 2 + (i % 2) * 0.12;
      ctx.lineWidth = i % 2 === 0 ? 4.2 : 2.6;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      let r = 0;
      for (let step = 1; step <= 5; step++) {
        r = (step / 5) * c * 0.92;
        const jitter = ((i * 37 + step * 19) % 11 - 5) * 0.04;
        ctx.lineTo(Math.cos(baseA + jitter) * r, Math.sin(baseA + jitter) * r);
      }
      ctx.stroke();
    }
    ctx.restore();
  });

  return { softGlow, starburst, slashArc, runeCircle, groundCrack };
}

/**
 * 3D 空間化技能特效管理器（VfxManager3D）：
 * - 內建 Offscreen Canvas 程序化發光貼圖快取（柔和光球／星芒／刀光月牙／符文圓陣／地裂焦痕）
 * - 全面採用 AdditiveBlending 雙層高光核心＋外層彩暈渲染管線
 * - 內建動態 PointLight 空間光照池（最多 3 盞自動回收）與全域特效／粒子預算上限保護
 */
export class VfxManager3D {
  private activeEffects: ActiveVfx[] = [];
  private activeParticleCount = 0;
  private textures: VfxTextureCache;
  private lightPool: DynamicLightSlot[] = [];
  private onFloatingText: (evt: FloatingTextEvent) => void;
  private onCameraShake: (durationMs: number, intensity: number) => void;

  constructor(
    private readonly scene: THREE.Scene,
    callbacks: {
      onFloatingText: (evt: FloatingTextEvent) => void;
      onCameraShake: (durationMs: number, intensity: number) => void;
    },
  ) {
    this.onFloatingText = callbacks.onFloatingText;
    this.onCameraShake = callbacks.onCameraShake;
    this.textures = createProceduralVfxTextures();

    // 預先建立 3 盞循環復用的動態空間點光源（避免即時增刪光源造成 Shader 重編譯）
    for (let i = 0; i < MAX_DYNAMIC_LIGHTS; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 14, 1.8);
      light.visible = false;
      this.scene.add(light);
      this.lightPool.push({
        light,
        elapsedMs: 0,
        durationMs: 300,
        maxIntensity: 0,
        active: false,
      });
    }
  }

  public getSoftGlowTexture(): THREE.CanvasTexture {
    return this.textures.softGlow;
  }

  private pushEffect(eff: ActiveVfx): void {
    // 若超出全域特效上限，回收最舊的非關鍵（無回呼）視覺特效
    while (this.activeEffects.length >= MAX_ACTIVE_VFX) {
      const victimIdx = this.activeEffects.findIndex((e) => !e.critical);
      if (victimIdx === -1) break;
      const [victim] = this.activeEffects.splice(victimIdx, 1);
      if (victim.particleCount) {
        this.activeParticleCount = Math.max(0, this.activeParticleCount - victim.particleCount);
      }
      victim.cleanup();
    }
    if (eff.particleCount) {
      this.activeParticleCount += eff.particleCount;
    }
    this.activeEffects.push(eff);
  }

  /** 於技能落點觸發短暫彩色動態點光源（上限 3 盞自動回收最舊） */
  spawnImpactLight(
    logicX: number,
    logicY: number,
    color: number,
    intensity = 3.2,
    distance = 15,
    durationMs = 340,
  ): void {
    let slot = this.lightPool.find((s) => !s.active);
    if (!slot) {
      // 回收已播放進度最老的一盞
      slot = this.lightPool.reduce((oldest, cur) =>
        cur.elapsedMs / Math.max(1, cur.durationMs) >
        oldest.elapsedMs / Math.max(1, oldest.durationMs)
          ? cur
          : oldest,
      );
    }
    const pos = logicToWorld3D(logicX, logicY, 1.8);
    slot.light.position.copy(pos);
    slot.light.color.setHex(color);
    slot.light.distance = distance;
    slot.light.intensity = intensity;
    slot.light.visible = true;
    slot.maxIntensity = intensity;
    slot.elapsedMs = 0;
    slot.durationMs = durationMs;
    slot.active = true;
  }

  shakeCamera(durationMs: number, intensity = 0.35): void {
    this.onCameraShake(durationMs, intensity);
  }

  spawnFloatingText(
    logicX: number,
    logicY: number,
    text: string,
    color: string,
    fontSize = 18,
    heightOffset = 2.4,
  ): void {
    this.onFloatingText({
      logicX: logicX + (Math.random() - 0.5) * 20,
      logicY,
      heightOffset,
      text,
      color,
      fontSize,
    });
  }

  /** 單顆發光星芒閃光（用於暴擊、聖光、命中高光） */
  spawnStarburstFlash(
    logicX: number,
    logicY: number,
    color: number,
    scale = 2.2,
    durationMs = 260,
    heightOffset = 1.25,
  ): void {
    const pos = logicToWorld3D(logicX, logicY, heightOffset);
    const outerMat = new THREE.SpriteMaterial({
      map: this.textures.starburst,
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outer = new THREE.Sprite(outerMat);
    outer.position.copy(pos);

    const coreMat = new THREE.SpriteMaterial({
      map: this.textures.starburst,
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const core = new THREE.Sprite(coreMat);
    core.position.copy(pos);

    this.scene.add(outer, core);
    this.pushEffect({
      elapsedMs: 0,
      durationMs,
      update: (dt, t) => {
        const s = scale * (0.4 + Math.sin(t * Math.PI) * 0.95);
        outer.scale.set(s, s, 1);
        core.scale.set(s * 0.55, s * 0.55, 1);
        outerMat.rotation += dt * 3.5;
        coreMat.rotation -= dt * 4.2;
        outerMat.opacity = 0.95 * (1 - t);
        coreMat.opacity = 1 - t;
      },
      cleanup: () => {
        this.scene.remove(outer, core);
        outerMat.dispose();
        coreMat.dispose();
      },
    });
  }

  /** 地面旋轉魔法符文圓陣（所有高階技與二轉奧義專屬） */
  spawnMagicRuneCircle(
    logicX: number,
    logicY: number,
    radiusLogic: number,
    color: number,
    durationMs = 1100,
    spinSpeed = 1.8,
  ): void {
    const r3 = Math.max(0.8, radiusLogic * WORLD_SCALE);
    const pos = logicToWorld3D(logicX, logicY, 0.11);

    const geo = new THREE.PlaneGeometry(r3 * 2.1, r3 * 2.1);
    geo.rotateX(-Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({
      map: this.textures.runeCircle,
      color,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(geo, outerMat);
    outer.position.copy(pos);

    const innerGeo = new THREE.PlaneGeometry(r3 * 1.45, r3 * 1.45);
    innerGeo.rotateX(-Math.PI / 2);
    const innerMat = new THREE.MeshBasicMaterial({
      map: this.textures.runeCircle,
      color: 0xffffff,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const inner = new THREE.Mesh(innerGeo, innerMat);
    inner.position.set(pos.x, pos.y + 0.02, pos.z);

    this.scene.add(outer, inner);
    this.pushEffect({
      elapsedMs: 0,
      durationMs,
      update: (dt, t) => {
        const popIn = Math.min(1, t / 0.14);
        const fadeOut = t > 0.72 ? (1 - t) / 0.28 : 1;
        const s = 0.35 + 0.65 * popIn;
        outer.scale.set(s, 1, s);
        inner.scale.set(s, 1, s);
        outer.rotation.y += dt * spinSpeed;
        inner.rotation.y -= dt * spinSpeed * 1.45;
        outerMat.opacity = 0.92 * fadeOut;
        innerMat.opacity = 0.52 * fadeOut;
      },
      cleanup: () => {
        this.scene.remove(outer, inner);
        geo.dispose();
        outerMat.dispose();
        innerGeo.dispose();
        innerMat.dispose();
      },
    });
  }

  /** 地面雙層 AdditiveBlending 擴張衝擊環 / 旋風氣旋刃環 */
  spawnRingWave(
    logicX: number,
    logicY: number,
    radiusLogic: number,
    color: number,
    durationMs = 320,
  ): void {
    const r3 = Math.max(0.5, radiusLogic * WORLD_SCALE);
    const group = new THREE.Group();
    const pos = logicToWorld3D(logicX, logicY, 0.15);
    group.position.copy(pos);

    const ringGeo = new THREE.RingGeometry(0.62, 1.0, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);

    // 內層純白高光核心環
    const coreGeo = new THREE.RingGeometry(0.84, 0.97, 32);
    coreGeo.rotateX(-Math.PI / 2);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.y = 0.02;

    const glowGeo = new THREE.PlaneGeometry(2.1, 2.1);
    glowGeo.rotateX(-Math.PI / 2);
    const glowMat = new THREE.MeshBasicMaterial({
      map: this.textures.softGlow,
      color,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const glow = new THREE.Mesh(glowGeo, glowMat);

    group.add(ring, core, glow);
    this.scene.add(group);

    this.pushEffect({
      elapsedMs: 0,
      durationMs,
      update: (dt, t) => {
        const ease = 1 - Math.pow(1 - t, 3);
        const s = 0.22 + r3 * ease;
        group.scale.set(s, 1, s);
        group.rotation.y += dt * 8.5;
        ringMat.opacity = 0.95 * (1 - t);
        coreMat.opacity = 0.88 * (1 - t);
        glowMat.opacity = 0.42 * (1 - t);
      },
      cleanup: () => {
        this.scene.remove(group);
        ringGeo.dispose();
        ringMat.dispose();
        coreGeo.dispose();
        coreMat.dispose();
        glowGeo.dispose();
        glowMat.dispose();
      },
    });
  }

  /** 雙層高光月牙刀光弧（外層彩暈＋內層純白刀刃，支援斜向斬擊傾角） */
  spawnSlashArc(
    logicX: number,
    logicY: number,
    aimAngle: number,
    color: number,
    scale = 1.0,
    durationMs = 200,
    tiltZ = 0,
  ): void {
    const size = 3.8 * scale;
    const group = new THREE.Group();
    const pos = logicToWorld3D(logicX, logicY, 1.2);
    group.position.copy(pos);
    group.rotation.y = -aimAngle;
    group.rotation.z = tiltZ;

    const geo = new THREE.PlaneGeometry(size, size);
    geo.rotateX(-Math.PI / 2);

    const outerMat = new THREE.MeshBasicMaterial({
      map: this.textures.slashArc,
      color,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(geo, outerMat);

    const coreMat = new THREE.MeshBasicMaterial({
      map: this.textures.slashArc,
      color: 0xffffff,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const core = new THREE.Mesh(geo, coreMat);
    core.scale.setScalar(0.92);
    core.position.y = 0.04;

    group.add(outer, core);
    this.scene.add(group);

    this.pushEffect({
      elapsedMs: 0,
      durationMs,
      update: (_dt, t) => {
        const s = 0.88 + t * 0.5;
        group.scale.set(s, 1, s);
        group.rotation.y = -aimAngle + (t - 0.45) * 0.65;
        outerMat.opacity = 0.96 * (1 - t);
        coreMat.opacity = 0.88 * Math.max(0, 1 - t * 1.2);
      },
      cleanup: () => {
        this.scene.remove(group);
        geo.dispose();
        outerMat.dispose();
        coreMat.dispose();
      },
    });
  }

  /** 狂戰士血怒狂斬：交錯猩紅「X 字」雙層巨型光刃連斬＋動態紅光 */
  spawnXSlashBurst(logicX: number, logicY: number, aimAngle: number, color = 0xef4444, scale = 1.55): void {
    this.spawnSlashArc(logicX, logicY, aimAngle - 0.18, color, scale, 220, 0.52);
    this.spawnSlashArc(logicX, logicY, aimAngle + 0.18, 0xf97316, scale * 0.96, 220, -0.52);
    this.spawnStarburstFlash(logicX, logicY, color, 2.8, 220, 1.35);
    this.spawnImpactLight(logicX, logicY, color, 3.0, 14, 240);
  }

  /** 單顆輕量發光拖尾微粒（供 Projectile3D 飛行尾焰殘影使用） */
  spawnTrailSpark(
    logicX: number,
    logicY: number,
    color: number,
    size = 0.55,
    durationMs = 200,
    heightOffset = 1.25,
  ): void {
    if (this.activeParticleCount >= MAX_ACTIVE_PARTICLES) return;
    const pos = logicToWorld3D(logicX, logicY, heightOffset);
    const mat = new THREE.SpriteMaterial({
      map: this.textures.softGlow,
      color,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(pos);
    sprite.scale.set(size, size, 1);
    this.scene.add(sprite);

    this.pushEffect({
      elapsedMs: 0,
      durationMs,
      particleCount: 1,
      update: (dt, t) => {
        sprite.position.y += dt * 0.4;
        const s = size * (1 - t * 0.8);
        sprite.scale.set(s, s, 1);
        mat.opacity = 0.85 * (1 - t);
      },
      cleanup: () => {
        this.scene.remove(sprite);
        mat.dispose();
      },
    });
  }

  /** 3D 空間高能發光爆散粒子群（啟用 AdditiveBlending 與全域粒子上限預算控制） */
  spawnBurstParticles(
    logicX: number,
    logicY: number,
    color: number,
    count = 10,
    speedLogic = 100,
    heightOffset = 1.0,
  ): void {
    const remainingBudget = Math.max(0, MAX_ACTIVE_PARTICLES - this.activeParticleCount);
    const actualCount = Math.min(count, Math.max(4, Math.min(24, remainingBudget)));
    if (actualCount <= 0) return;

    const origin = logicToWorld3D(logicX, logicY, heightOffset);
    const particles: Array<{
      sprite: THREE.Sprite;
      mat: THREE.SpriteMaterial;
      vx: number;
      vy: number;
      vz: number;
      baseSize: number;
    }> = [];

    const speed3 = speedLogic * WORLD_SCALE * 1.45;
    for (let i = 0; i < actualCount; i++) {
      const a = (Math.PI * 2 * i) / actualCount + (Math.random() - 0.5) * 0.55;
      const spd = speed3 * (0.42 + Math.random() * 0.7);
      const isWhiteCore = i % 3 === 0;
      const baseSize = isWhiteCore ? 0.34 + Math.random() * 0.2 : 0.48 + Math.random() * 0.28;
      const mat = new THREE.SpriteMaterial({
        map: this.textures.softGlow,
        color: isWhiteCore ? 0xffffff : color,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.copy(origin);
      sprite.scale.set(baseSize, baseSize, 1);
      this.scene.add(sprite);
      particles.push({
        sprite,
        mat,
        vx: Math.cos(a) * spd,
        vy: 2.4 + Math.random() * 4.2,
        vz: Math.sin(a) * spd,
        baseSize,
      });
    }

    this.pushEffect({
      elapsedMs: 0,
      durationMs: 440,
      particleCount: actualCount,
      update: (dt, t) => {
        for (const p of particles) {
          p.vy -= 11.5 * dt;
          p.sprite.position.x += p.vx * dt;
          p.sprite.position.y = Math.max(
            origin.y - heightOffset + 0.1,
            p.sprite.position.y + p.vy * dt,
          );
          p.sprite.position.z += p.vz * dt;
          p.mat.opacity = 0.96 * (1 - t);
          const s = p.baseSize * Math.max(0.18, 1 - t * 0.78);
          p.sprite.scale.set(s, s, 1);
        }
      },
      cleanup: () => {
        for (const p of particles) {
          this.scene.remove(p.sprite);
          p.mat.dispose();
        }
      },
    });
  }

  /** 多分支高亮藍白鋸齒連鎖閃電＋接點電火花＋空間藍光閃照 */
  spawnLightningArc(x1: number, y1: number, x2: number, y2: number): void {
    const start = logicToWorld3D(x1, y1, 1.38);
    const end = logicToWorld3D(x2, y2, 1.25);

    const buildJitterPoints = (jitterAmp: number, segments = 8): THREE.Vector3[] => {
      const pts: THREE.Vector3[] = [start.clone()];
      for (let i = 1; i < segments; i++) {
        const t = i / segments;
        const p = new THREE.Vector3().lerpVectors(start, end, t);
        p.x += (Math.random() - 0.5) * jitterAmp;
        p.y += (Math.random() - 0.5) * jitterAmp * 0.85 + Math.sin(t * Math.PI) * 0.55;
        p.z += (Math.random() - 0.5) * jitterAmp;
        pts.push(p);
      }
      pts.push(end.clone());
      return pts;
    };

    const mainPts = buildJitterPoints(0.82, 8);
    const geoCore = new THREE.BufferGeometry().setFromPoints(mainPts);
    const matCore = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
    });
    const lineCore = new THREE.Line(geoCore, matCore);

    const geoGlow = new THREE.BufferGeometry().setFromPoints(buildJitterPoints(1.05, 8));
    const matGlow = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
    });
    const lineGlow = new THREE.Line(geoGlow, matGlow);

    // 額外 2 條分叉電弧分支
    const midPt = mainPts[Math.floor(mainPts.length / 2)];
    const forkEnd1 = midPt.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2.2, 0.8, (Math.random() - 0.5) * 2.2));
    const forkEnd2 = midPt.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2.2, -0.5, (Math.random() - 0.5) * 2.2));
    const geoFork1 = new THREE.BufferGeometry().setFromPoints([midPt.clone(), forkEnd1]);
    const geoFork2 = new THREE.BufferGeometry().setFromPoints([midPt.clone(), forkEnd2]);
    const lineFork1 = new THREE.Line(geoFork1, matGlow);
    const lineFork2 = new THREE.Line(geoFork2, matGlow);

    this.scene.add(lineCore, lineGlow, lineFork1, lineFork2);
    this.spawnStarburstFlash(x2, y2, 0x38bdf8, 2.2, 220, 1.3);
    this.spawnBurstParticles(x2, y2, 0x7dd3fc, 8, 95, 1.2);
    this.spawnImpactLight(x2, y2, 0x38bdf8, 3.0, 14, 240);

    this.pushEffect({
      elapsedMs: 0,
      durationMs: 260,
      update: (_dt, t) => {
        const flicker = 0.7 + Math.random() * 0.3;
        matCore.opacity = (1 - t) * flicker;
        matGlow.opacity = 0.92 * (1 - t);
      },
      cleanup: () => {
        this.scene.remove(lineCore, lineGlow, lineFork1, lineFork2);
        geoCore.dispose();
        matCore.dispose();
        geoGlow.dispose();
        matGlow.dispose();
        geoFork1.dispose();
        geoFork2.dispose();
      },
    });
  }

  /** 雙層高光貫穿光束／次元斬光線／暗影瞬移殘影線 */
  spawnBeamLine(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: number,
    durationMs = 260,
    radiusScale = 1.0,
  ): void {
    const start = logicToWorld3D(x1, y1, 1.25);
    const end = logicToWorld3D(x2, y2, 1.25);
    const dist = start.distanceTo(end);
    if (dist < 0.1) return;

    const group = new THREE.Group();
    const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
    group.position.copy(mid);
    const dir = new THREE.Vector3().subVectors(end, start).normalize();
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

    const outerGeo = new THREE.CylinderGeometry(0.18 * radiusScale, 0.18 * radiusScale, dist, 10, 1, true);
    const outerMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(outerGeo, outerMat);

    const coreGeo = new THREE.CylinderGeometry(0.075 * radiusScale, 0.075 * radiusScale, dist, 8);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const core = new THREE.Mesh(coreGeo, coreMat);

    group.add(outer, core);
    this.scene.add(group);

    this.pushEffect({
      elapsedMs: 0,
      durationMs,
      update: (_dt, t) => {
        outerMat.opacity = 0.78 * (1 - t);
        coreMat.opacity = 0.96 * (1 - t);
        const s = 1 + t * 0.45;
        outer.scale.set(s, 1, s);
        core.scale.set(Math.max(0.2, 1 - t * 0.6), 1, Math.max(0.2, 1 - t * 0.6));
      },
      cleanup: () => {
        this.scene.remove(group);
        outerGeo.dispose();
        outerMat.dispose();
        coreGeo.dispose();
        coreMat.dispose();
      },
    });
  }

  /** 神射手貫星一擊：聚能收縮光環 → 貫穿全場粗壯星藍光柱＋多層音爆氣環＋強藍光閃照 */
  spawnStarPierceBeam(
    logicX: number,
    logicY: number,
    aimAngle: number,
    lengthLogic = 700,
    color = 0x38bdf8,
  ): void {
    const endX = logicX + Math.cos(aimAngle) * lengthLogic;
    const endY = logicY + Math.sin(aimAngle) * lengthLogic;
    this.spawnStarburstFlash(logicX, logicY, color, 3.4, 340, 1.3);
    this.spawnBeamLine(logicX, logicY, endX, endY, color, 460, 2.4);
    this.spawnImpactLight(logicX, logicY, color, 4.2, 18, 380);

    // 沿途 5 個星藍音爆氣環
    for (let i = 1; i <= 5; i++) {
      const dist = (lengthLogic * i) / 5.5;
      const rx = logicX + Math.cos(aimAngle) * dist;
      const ry = logicY + Math.sin(aimAngle) * dist;
      const pos = logicToWorld3D(rx, ry, 1.25);

      const ringGeo = new THREE.TorusGeometry(0.65 + i * 0.08, 0.06, 6, 18);
      const ringMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xffffff : color,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.copy(pos);
      ring.rotation.y = -aimAngle + Math.PI / 2;
      this.scene.add(ring);

      this.pushEffect({
        elapsedMs: 0,
        durationMs: 360 + i * 35,
        update: (_dt, t) => {
          const s = 0.6 + t * 1.45;
          ring.scale.setScalar(s);
          ringMat.opacity = 0.9 * (1 - t);
        },
        cleanup: () => {
          this.scene.remove(ring);
          ringGeo.dispose();
          ringMat.dispose();
        },
      });
    }
  }

  /** 雙層直衝天際聖光柱（附帶地面旋轉符文圓陣、螺旋上升光絲與空間點光源） */
  spawnHolyPillar(
    logicX: number,
    logicY: number,
    radiusLogic: number,
    color: number,
    durationMs = 640,
  ): void {
    const r = Math.max(0.45, radiusLogic * WORLD_SCALE);
    const h = 17;
    const basePos = logicToWorld3D(logicX, logicY, 0);

    const outerGeo = new THREE.CylinderGeometry(r, r * 1.18, h, 20, 1, true);
    const outerMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(outerGeo, outerMat);
    outer.position.set(basePos.x, basePos.y + h / 2, basePos.z);

    const coreGeo = new THREE.CylinderGeometry(r * 0.42, r * 0.5, h, 14, 1, true);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.set(basePos.x, basePos.y + h / 2, basePos.z);

    // 兩條螺旋上升能量環
    const spiralGeo = new THREE.TorusGeometry(r * 1.15, 0.055, 6, 22);
    spiralGeo.rotateX(Math.PI / 2);
    const spiralMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const spiral1 = new THREE.Mesh(spiralGeo, spiralMat);
    const spiral2 = new THREE.Mesh(spiralGeo, spiralMat);
    spiral1.position.set(basePos.x, basePos.y + 0.3, basePos.z);
    spiral2.position.set(basePos.x, basePos.y + 1.8, basePos.z);

    this.scene.add(outer, core, spiral1, spiral2);
    this.spawnMagicRuneCircle(logicX, logicY, radiusLogic * 1.35, color, durationMs + 220, 2.2);
    this.spawnImpactLight(logicX, logicY, color, 3.2, 16, Math.min(440, durationMs));

    this.pushEffect({
      elapsedMs: 0,
      durationMs,
      update: (dt, t) => {
        outer.rotation.y += dt * 3.5;
        const expand = 0.82 + t * 0.6;
        outer.scale.set(expand, 1, expand);
        core.scale.set(Math.max(0.15, 1 - t * 0.55), 1, Math.max(0.15, 1 - t * 0.55));
        spiral1.position.y = basePos.y + 0.2 + t * 8.5;
        spiral2.position.y = basePos.y + 1.6 + t * 10.5;
        spiral1.rotation.y += dt * 5;
        spiral2.rotation.y -= dt * 5;
        outerMat.opacity = 0.5 * (1 - t);
        coreMat.opacity = 0.85 * (1 - t);
        spiralMat.opacity = 0.85 * (1 - t);
      },
      cleanup: () => {
        this.scene.remove(outer, core, spiral1, spiral2);
        outerGeo.dispose();
        outerMat.dispose();
        coreGeo.dispose();
        coreMat.dispose();
        spiralGeo.dispose();
        spiralMat.dispose();
      },
    });
  }

  /** 聖殿騎士聖盾領域：金色六芒星大法陣＋半透明蜂巢能量穹頂金盾＋升騰金色光羽 */
  spawnShieldDome(
    logicX: number,
    logicY: number,
    radiusLogic: number,
    color = 0xfacc15,
    durationMs = 1400,
  ): void {
    const r3 = Math.max(2.2, radiusLogic * WORLD_SCALE * 0.55);
    const pos = logicToWorld3D(logicX, logicY, 0.1);

    const domeGeo = new THREE.IcosahedronGeometry(r3, 2);
    const domeMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const dome = new THREE.Mesh(domeGeo, domeMat);
    dome.position.set(pos.x, pos.y + 0.4, pos.z);

    const wireMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.72,
      wireframe: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const wire = new THREE.Mesh(domeGeo, wireMat);
    wire.position.copy(dome.position);
    wire.scale.setScalar(1.015);

    this.scene.add(dome, wire);
    this.spawnMagicRuneCircle(logicX, logicY, radiusLogic, color, durationMs, 1.4);
    this.spawnImpactLight(logicX, logicY, color, 3.8, 18, 450);

    this.pushEffect({
      elapsedMs: 0,
      durationMs,
      update: (dt, t) => {
        const pop = Math.min(1, t / 0.18);
        const fade = t > 0.65 ? (1 - t) / 0.35 : 1;
        const s = 0.25 + 0.75 * pop;
        dome.scale.setScalar(s);
        wire.scale.setScalar(s * 1.015);
        wire.rotation.y += dt * 0.9;
        domeMat.opacity = 0.24 * fade;
        wireMat.opacity = 0.72 * fade;
      },
      cleanup: () => {
        this.scene.remove(dome, wire);
        domeGeo.dispose();
        domeMat.dispose();
        wireMat.dispose();
      },
    });
  }

  /** 盜賊暗影步／影分身絕殺：原地消散紫黑分身殘影＋暗影煙霧 */
  spawnShadowCloneFade(logicX: number, logicY: number, color = 0x7c3aed): void {
    const pos = logicToWorld3D(logicX, logicY, 0);
    const group = new THREE.Group();
    group.position.copy(pos);

    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const bodyGeo = new THREE.CylinderGeometry(0.32, 0.42, 1.45, 8);
    const headGeo = new THREE.SphereGeometry(0.34, 10, 8);
    const body = new THREE.Mesh(bodyGeo, mat);
    body.position.y = 0.95;
    const head = new THREE.Mesh(headGeo, mat);
    head.position.y = 1.95;
    group.add(body, head);
    this.scene.add(group);

    this.spawnBurstParticles(logicX, logicY, color, 8, 70, 1.1);
    this.pushEffect({
      elapsedMs: 0,
      durationMs: 420,
      update: (dt, t) => {
        group.position.y += dt * 0.85;
        group.scale.set(1 + t * 0.35, 1 + t * 0.15, 1 + t * 0.35);
        mat.opacity = 0.72 * (1 - t);
      },
      cleanup: () => {
        this.scene.remove(group);
        bodyGeo.dispose();
        headGeo.dispose();
        mat.dispose();
      },
    });
  }

  /** 弓箭手寒冰箭：3D 結晶冰刺爆破＋冰霧 */
  spawnIceSpikeBurst(logicX: number, logicY: number, radiusLogic = 96): void {
    const center = logicToWorld3D(logicX, logicY, 0.08);
    const r3 = Math.max(0.9, radiusLogic * WORLD_SCALE * 0.65);
    const group = new THREE.Group();
    group.position.copy(center);

    const spikeGeo = new THREE.ConeGeometry(0.24, 1.55, 5);
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const spike = new THREE.Mesh(spikeGeo, i % 2 === 0 ? coreMat : outerMat);
      spike.position.set(Math.cos(a) * r3 * 0.48, 0.55, Math.sin(a) * r3 * 0.48);
      spike.rotation.z = -Math.cos(a) * 0.42;
      spike.rotation.x = Math.sin(a) * 0.42;
      group.add(spike);
    }
    this.scene.add(group);
    this.spawnImpactLight(logicX, logicY, 0x38bdf8, 2.8, 13, 300);

    this.pushEffect({
      elapsedMs: 0,
      durationMs: 460,
      update: (_dt, t) => {
        const pop = Math.min(1, t / 0.16);
        const fade = t > 0.55 ? (1 - t) / 0.45 : 1;
        group.scale.set(pop, pop, pop);
        outerMat.opacity = 0.88 * fade;
        coreMat.opacity = 0.95 * fade;
      },
      cleanup: () => {
        this.scene.remove(group);
        spikeGeo.dispose();
        outerMat.dispose();
        coreMat.dispose();
      },
    });
  }

  /** 大主教聖光奇蹟：全場發光天使金羽與暖白聖光雨 */
  spawnHolyFeatherRain(logicX: number, logicY: number, radiusLogic = 240, durationMs = 1500): void {
    const center = logicToWorld3D(logicX, logicY, 0);
    const r3 = Math.max(3.5, radiusLogic * WORLD_SCALE);
    const count = Math.min(18, Math.max(6, MAX_ACTIVE_PARTICLES - this.activeParticleCount));
    const featherGeo = new THREE.PlaneGeometry(0.24, 0.62);
    const feathers: Array<{
      mesh: THREE.Mesh;
      mat: THREE.MeshBasicMaterial;
      ox: number;
      oz: number;
      startY: number;
      speed: number;
      sway: number;
    }> = [];

    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * r3;
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xfef08a : 0xffffff,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(featherGeo, mat);
      const ox = Math.cos(a) * d;
      const oz = Math.sin(a) * d;
      const startY = 5.5 + Math.random() * 5.0;
      mesh.position.set(center.x + ox, center.y + startY, center.z + oz);
      this.scene.add(mesh);
      feathers.push({
        mesh,
        mat,
        ox,
        oz,
        startY,
        speed: 2.2 + Math.random() * 1.4,
        sway: Math.random() * Math.PI * 2,
      });
    }

    this.spawnMagicRuneCircle(logicX, logicY, radiusLogic, 0xfef08a, durationMs, 1.1);
    this.spawnImpactLight(logicX, logicY, 0xfef08a, 3.8, 20, 450);

    this.pushEffect({
      elapsedMs: 0,
      durationMs,
      particleCount: count,
      update: (dt, t) => {
        const fade = t > 0.72 ? (1 - t) / 0.28 : 1;
        for (const f of feathers) {
          f.sway += dt * 3.8;
          f.mesh.position.y = Math.max(center.y + 0.15, f.mesh.position.y - f.speed * dt);
          f.mesh.position.x = center.x + f.ox + Math.sin(f.sway) * 0.45;
          f.mesh.rotation.y += dt * 2.5;
          f.mesh.rotation.z = Math.sin(f.sway) * 0.55;
          f.mat.opacity = 0.92 * fade;
        }
      },
      cleanup: () => {
        for (const f of feathers) {
          this.scene.remove(f.mesh);
          f.mat.dispose();
        }
        featherGeo.dispose();
      },
    });
  }

  /** 聖光審判官天罰光槍陣：高空金色審判圓陣 → 巨型聖光長槍急速墜落貫穿地面＋十字神聖光爆 */
  spawnLightSpearDrop(
    tx: number,
    ty: number,
    color = 0xf59e0b,
    delayMs = 240,
    onImpact?: () => void,
  ): void {
    const impactPos = logicToWorld3D(tx, ty, 0.1);
    const startPos = new THREE.Vector3(impactPos.x, impactPos.y + 18, impactPos.z);

    // 巨型聖光長槍
    const spear = new THREE.Group();
    const shaftGeo = new THREE.CylinderGeometry(0.16, 0.16, 6.2, 8);
    const tipGeo = new THREE.ConeGeometry(0.38, 1.4, 6);
    const outerMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const shaft = new THREE.Mesh(shaftGeo, outerMat);
    const coreShaft = new THREE.Mesh(shaftGeo, coreMat);
    coreShaft.scale.set(0.45, 1, 0.45);
    const tip = new THREE.Mesh(tipGeo, coreMat);
    tip.rotation.x = Math.PI;
    tip.position.y = -3.7;
    spear.add(shaft, coreShaft, tip);
    spear.position.copy(startPos);
    this.scene.add(spear);

    this.spawnMagicRuneCircle(tx, ty, 115, color, delayMs + 420, 2.8);

    this.pushEffect({
      elapsedMs: 0,
      durationMs: delayMs,
      critical: Boolean(onImpact),
      update: (_dt, t) => {
        const ease = t * t * t;
        spear.position.lerpVectors(startPos, new THREE.Vector3(impactPos.x, impactPos.y + 3.2, impactPos.z), ease);
      },
      cleanup: () => {
        this.scene.remove(spear);
        shaftGeo.dispose();
        tipGeo.dispose();
        outerMat.dispose();
        coreMat.dispose();

        if (this.clearingAll) return;
        this.spawnHolyPillar(tx, ty, 58, color, 580);
        this.spawnRingWave(tx, ty, 135, 0xfef08a, 360);
        this.spawnStarburstFlash(tx, ty, 0xfde047, 3.6, 300, 1.3);
        this.spawnBurstParticles(tx, ty, 0xfde047, 14, 135, 1.25);
        this.spawnImpactLight(tx, ty, color, 4.0, 18, 360);
        onImpact?.();
      },
    });
  }

  /** 裂地星爆／隕石砸地：發光地裂焦痕貼圖＋立體碎石飛散＋強光點光源 */
  spawnGroundCracks(logicX: number, logicY: number, radiusLogic: number, color = 0xfde047): void {
    const r = radiusLogic * WORLD_SCALE;
    const center = logicToWorld3D(logicX, logicY, 0.13);
    const planeGeo = new THREE.PlaneGeometry(r * 2.15, r * 2.15);
    planeGeo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: this.textures.groundCrack,
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(planeGeo, mat);
    mesh.position.copy(center);
    this.scene.add(mesh);
    this.spawnImpactLight(logicX, logicY, color, 3.6, 16, 360);

    this.pushEffect({
      elapsedMs: 0,
      durationMs: 920,
      update: (_dt, t) => {
        const pop = Math.min(1, t / 0.12);
        mesh.scale.set(0.5 + 0.5 * pop, 1, 0.5 + 0.5 * pop);
        mat.opacity = 0.95 * (1 - t);
      },
      cleanup: () => {
        this.scene.remove(mesh);
        planeGeo.dispose();
        mat.dispose();
      },
    });
  }

  /** 3D 隕石天降：火紅旋轉魔法陣＋帶炙熱焰尾的 3D 燃燒巨岩斜墜＋沖天火柱＋雙層衝擊波＋強紅光閃照 */
  spawnMeteorStrike(
    tx: number,
    ty: number,
    radiusLogic: number,
    delayMs: number,
    onImpact: () => void,
  ): void {
    const r3 = radiusLogic * WORLD_SCALE;
    const impactPos = logicToWorld3D(tx, ty, 0.11);

    // 1. 地面旋轉火紅符文魔法陣預警
    const runeGeo = new THREE.PlaneGeometry(r3 * 2.15, r3 * 2.15);
    runeGeo.rotateX(-Math.PI / 2);
    const runeMat = new THREE.MeshBasicMaterial({
      map: this.textures.runeCircle,
      color: 0xef4444,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const runeMesh = new THREE.Mesh(runeGeo, runeMat);
    runeMesh.position.copy(impactPos);

    const fillGeo = new THREE.CircleGeometry(r3, 32);
    fillGeo.rotateX(-Math.PI / 2);
    const fillMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fillDisc = new THREE.Mesh(fillGeo, fillMat);
    fillDisc.position.copy(impactPos);
    fillDisc.scale.setScalar(0.08);

    // 2. 高空斜墜的 3D 燃燒巨型隕石＋炙熱尾焰錐
    const startPos = new THREE.Vector3(impactPos.x - 10, impactPos.y + 23, impactPos.z - 6.5);
    const meteorGeo = new THREE.DodecahedronGeometry(1.65, 1);
    const meteorMat = new THREE.MeshStandardMaterial({
      color: 0x7c2d12,
      emissive: 0xf97316,
      emissiveIntensity: 1.8,
      roughness: 0.55,
    });
    const meteor = new THREE.Mesh(meteorGeo, meteorMat);
    meteor.position.copy(startPos);
    meteor.castShadow = true;

    const haloGeo = new THREE.SphereGeometry(2.35, 14, 12);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    meteor.add(halo);

    const tailGeo = new THREE.ConeGeometry(1.45, 7.2, 10, 1, true);
    const tailMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const tail = new THREE.Mesh(tailGeo, tailMat);
    tail.position.set(-1.8, 3.6, -1.1);
    tail.rotation.z = -0.45;
    tail.rotation.x = 0.28;
    meteor.add(tail);

    this.scene.add(runeMesh, fillDisc, meteor);

    let trailAccum = 0;
    this.pushEffect({
      elapsedMs: 0,
      durationMs: delayMs,
      critical: true,
      update: (dt, t) => {
        const ease = t * t;
        fillDisc.scale.setScalar(0.08 + 0.92 * ease);
        runeMesh.rotation.y += dt * 3.2;
        meteor.position.lerpVectors(
          startPos,
          new THREE.Vector3(impactPos.x, impactPos.y + 1.0, impactPos.z),
          ease,
        );
        meteor.rotation.x += dt * 4.5;
        meteor.rotation.z += dt * 3.2;
        trailAccum += dt;
        if (trailAccum >= 0.055) {
          trailAccum = 0;
          this.spawnTrailSpark(
            meteor.position.x / WORLD_SCALE,
            meteor.position.z / WORLD_SCALE,
            0xf97316,
            1.4,
            240,
            Math.max(0.6, meteor.position.y - impactPos.y),
          );
        }
      },
      cleanup: () => {
        this.scene.remove(runeMesh, fillDisc, meteor);
        runeGeo.dispose();
        runeMat.dispose();
        fillGeo.dispose();
        fillMat.dispose();
        meteorGeo.dispose();
        meteorMat.dispose();
        haloGeo.dispose();
        haloMat.dispose();
        tailGeo.dispose();
        tailMat.dispose();

        if (this.clearingAll) return;
        // 砸地沖天火柱＋雙層爆炸球＋多層衝擊波＋地裂焦土＋強紅光閃照＋強震屏
        this.spawnHolyPillar(tx, ty, radiusLogic * 0.45, 0xf97316, 600);
        this.spawnExplosionSphere(tx, ty, radiusLogic * 0.78, 0xf97316, 440);
        this.spawnRingWave(tx, ty, radiusLogic, 0xef4444, 500);
        this.spawnRingWave(tx, ty, radiusLogic * 0.65, 0xfef08a, 380);
        this.spawnGroundCracks(tx, ty, radiusLogic * 0.95, 0xf97316);
        this.spawnStarburstFlash(tx, ty, 0xfef08a, 4.2, 340, 1.5);
        this.spawnBurstParticles(tx, ty, 0xf97316, 22, 185, 1.3);
        this.spawnImpactLight(tx, ty, 0xef4444, 4.8, 22, 440);
        this.shakeCamera(360, 0.58);
        onImpact();
      },
    });
  }

  /** 雙層 AdditiveBlending 膨脹火球／神聖新星穹頂 */
  spawnExplosionSphere(
    logicX: number,
    logicY: number,
    radiusLogic: number,
    color: number,
    durationMs = 360,
  ): void {
    const r3 = Math.max(0.8, radiusLogic * WORLD_SCALE);
    const pos = logicToWorld3D(logicX, logicY, 0.65);

    const geo = new THREE.SphereGeometry(1, 16, 12);
    const outerMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(geo, outerMat);
    outer.position.copy(pos);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const core = new THREE.Mesh(geo, coreMat);
    core.position.copy(pos);

    this.scene.add(outer, core);

    this.pushEffect({
      elapsedMs: 0,
      durationMs,
      update: (_dt, t) => {
        const s = 0.25 + r3 * (1 - Math.pow(1 - t, 3));
        outer.scale.setScalar(s);
        core.scale.setScalar(s * 0.56);
        outerMat.opacity = 0.62 * (1 - t);
        coreMat.opacity = 0.78 * Math.max(0, 1 - t * 1.25);
      },
      cleanup: () => {
        this.scene.remove(outer, core);
        geo.dispose();
        outerMat.dispose();
        coreMat.dispose();
      },
    });
  }

  /** 持續 3D 區域符文魔法陣（冰風暴龍捲／流星箭雨／隕石燃燒焦土／萬毒氣泡沼澤） */
  spawnGroundZone(
    tx: number,
    ty: number,
    radiusLogic: number,
    color: number,
    durationMs: number,
    kind: 'frost' | 'arrows' | 'lava' | 'poison',
  ): void {
    const r3 = radiusLogic * WORLD_SCALE;
    const pos = logicToWorld3D(tx, ty, 0.1);

    const runeGeo = new THREE.PlaneGeometry(r3 * 2.1, r3 * 2.1);
    runeGeo.rotateX(-Math.PI / 2);
    const runeMat = new THREE.MeshBasicMaterial({
      map: kind === 'lava' ? this.textures.groundCrack : this.textures.runeCircle,
      color,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const rune = new THREE.Mesh(runeGeo, runeMat);
    rune.position.copy(pos);

    const discGeo = new THREE.CircleGeometry(r3, 32);
    discGeo.rotateX(-Math.PI / 2);
    const discMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.position.copy(pos);

    // 箭雨額外在高空開啟青金風陣
    let skyRune: THREE.Mesh | null = null;
    if (kind === 'arrows') {
      skyRune = new THREE.Mesh(runeGeo, runeMat);
      skyRune.position.set(pos.x - 1.2, pos.y + 8.6, pos.z);
      this.scene.add(skyRune);
    }

    this.scene.add(rune, disc);

    // 區域內專屬立體元素
    const subGeo =
      kind === 'arrows'
        ? new THREE.CylinderGeometry(0.045, 0.045, 1.55, 5)
        : kind === 'poison'
          ? new THREE.SphereGeometry(0.24, 10, 8)
          : new THREE.OctahedronGeometry(0.16, 0);
    const subMat = new THREE.MeshBasicMaterial({
      color:
        kind === 'frost'
          ? 0xe0f2fe
          : kind === 'arrows'
            ? 0x5eead4
            : kind === 'poison'
              ? 0x4ade80
              : 0xfb923c,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const drops: Array<{
      mesh: THREE.Mesh;
      ox: number;
      oz: number;
      angle: number;
      rad: number;
      phase: number;
      speed: number;
    }> = [];
    const count = kind === 'arrows' ? 16 : 18;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * r3 * 0.9;
      const m = new THREE.Mesh(subGeo, subMat);
      if (kind === 'arrows') {
        m.rotation.z = 0.22;
      }
      this.scene.add(m);
      drops.push({
        mesh: m,
        ox: Math.cos(a) * rr,
        oz: Math.sin(a) * rr,
        angle: a,
        rad: rr,
        phase: Math.random(),
        speed: kind === 'arrows' ? 3.1 : kind === 'frost' ? 1.05 : kind === 'poison' ? 1.15 : 1.45,
      });
    }

    this.pushEffect({
      elapsedMs: 0,
      durationMs,
      particleCount: count,
      update: (dt, t) => {
        rune.rotation.y += dt * (kind === 'frost' ? 1.8 : kind === 'poison' ? -1.1 : 1.0);
        if (skyRune) skyRune.rotation.y -= dt * 2.2;
        const fadeOut = t > 0.85 ? (1 - t) / 0.15 : 1;
        runeMat.opacity = 0.88 * fadeOut;
        discMat.opacity = 0.22 * fadeOut;
        subMat.opacity = 0.92 * fadeOut;

        for (const d of drops) {
          const prevPhase = d.phase;
          d.phase = (d.phase + dt * d.speed) % 1;
          const groundY = getTerrainHeight((pos.x + d.ox) / WORLD_SCALE, (pos.z + d.oz) / WORLD_SCALE);
          if (kind === 'lava') {
            d.mesh.position.set(pos.x + d.ox, groundY + 0.18 + d.phase * 2.8, pos.z + d.oz);
            d.mesh.rotation.y += dt * 4.5;
          } else if (kind === 'poison') {
            // 毒氣泡膨脹上升並於頂點爆裂縮小
            const popScale = d.phase < 0.82 ? 0.4 + d.phase * 1.1 : Math.max(0.1, (1 - d.phase) * 5);
            d.mesh.position.set(pos.x + d.ox, groundY + 0.15 + d.phase * 1.9, pos.z + d.oz);
            d.mesh.scale.setScalar(popScale);
          } else if (kind === 'frost') {
            // 旋轉雪花龍捲＋冰晶從天旋轉降落
            d.angle += dt * 2.8;
            const wx = pos.x + Math.cos(d.angle) * d.rad;
            const wz = pos.z + Math.sin(d.angle) * d.rad;
            d.mesh.position.set(wx, groundY + (1 - d.phase) * 6.2, wz);
            d.mesh.rotation.x += dt * 4;
            d.mesh.rotation.y += dt * 3;
          } else {
            // 流星箭雨從高空風陣斜落插地
            d.mesh.position.set(
              pos.x + d.ox - (1 - d.phase) * 1.5,
              groundY + (1 - d.phase) * 8.6,
              pos.z + d.oz,
            );
            if (d.phase < prevPhase && Math.random() < 0.35) {
              this.spawnTrailSpark((pos.x + d.ox) / WORLD_SCALE, (pos.z + d.oz) / WORLD_SCALE, 0x5eead4, 0.75, 160, 0.25);
            }
          }
        }
      },
      cleanup: () => {
        this.scene.remove(rune, disc);
        if (skyRune) this.scene.remove(skyRune);
        runeGeo.dispose();
        runeMat.dispose();
        discGeo.dispose();
        discMat.dispose();
        for (const d of drops) this.scene.remove(d.mesh);
        subGeo.dispose();
        subMat.dispose();
      },
    });
  }

  /** 野外魔王 Boss 紅圈蓄力預警 → 依屬性（void/frost/flame）引爆 */
  spawnBossWarningZone(
    tx: number,
    ty: number,
    radiusLogic: number,
    delayMs: number,
    onDetonate: () => void,
    theme: 'void' | 'frost' | 'flame' = 'void',
  ): void {
    const r3 = radiusLogic * WORLD_SCALE;
    const pos = logicToWorld3D(tx, ty, 0.11);

    const outerGeo = new THREE.RingGeometry(r3 * 0.9, r3, 40);
    outerGeo.rotateX(-Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({
      color: theme === 'frost' ? 0x38bdf8 : 0xef4444,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(outerGeo, outerMat);
    outer.position.copy(pos);

    const fillGeo = new THREE.CircleGeometry(r3, 36);
    fillGeo.rotateX(-Math.PI / 2);
    const fillMat = new THREE.MeshBasicMaterial({
      color: theme === 'frost' ? 0x0284c7 : 0xdc2626,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fill = new THREE.Mesh(fillGeo, fillMat);
    fill.position.copy(pos);
    fill.scale.setScalar(0.06);

    this.scene.add(outer, fill);

    this.pushEffect({
      elapsedMs: 0,
      durationMs: delayMs,
      critical: true,
      update: (dt, t) => {
        outer.rotation.y += dt * 3;
        fill.scale.setScalar(0.06 + 0.94 * t);
        outerMat.opacity = 0.65 + Math.sin(t * Math.PI * 8) * 0.3;
      },
      cleanup: () => {
        this.scene.remove(outer, fill);
        outerGeo.dispose();
        outerMat.dispose();
        fillGeo.dispose();
        fillMat.dispose();

        if (this.clearingAll) return;

        if (theme === 'frost') {
          this.spawnHolyPillar(tx, ty, radiusLogic * 0.55, 0x38bdf8, 720);
          this.spawnExplosionSphere(tx, ty, radiusLogic * 0.78, 0x7dd3fc, 450);
          this.spawnIceSpikeBurst(tx, ty, radiusLogic * 0.85);
          this.spawnRingWave(tx, ty, radiusLogic, 0xbae6fd, 520);
          this.spawnBurstParticles(tx, ty, 0x38bdf8, 22, 175, 1.35);
          this.shakeCamera(280, 0.48);
        } else if (theme === 'flame') {
          this.spawnHolyPillar(tx, ty, radiusLogic * 0.6, 0xf97316, 720);
          this.spawnExplosionSphere(tx, ty, radiusLogic * 0.82, 0xdc2626, 460);
          this.spawnGroundCracks(tx, ty, radiusLogic * 0.85, 0xf97316);
          this.spawnRingWave(tx, ty, radiusLogic, 0xfacc15, 520);
          this.spawnBurstParticles(tx, ty, 0xf97316, 22, 195, 1.45);
          this.shakeCamera(340, 0.55);
        } else {
          this.spawnHolyPillar(tx, ty, radiusLogic * 0.55, 0xa855f7, 680);
          this.spawnExplosionSphere(tx, ty, radiusLogic * 0.72, 0x9333ea, 420);
          this.spawnRingWave(tx, ty, radiusLogic, 0xc084fc, 480);
          this.spawnBurstParticles(tx, ty, 0xe879f9, 20, 165, 1.3);
          this.shakeCamera(280, 0.45);
        }
        onDetonate();
      },
    });
  }

  /** 電腦滑鼠左鍵點地移動：0.5 秒金色雙環擴散光圈標記 */
  spawnClickMoveMarker(logicX: number, logicY: number): void {
    const group = new THREE.Group();
    const pos = logicToWorld3D(logicX, logicY, 0.14);
    group.position.copy(pos);

    const outerGeo = new THREE.RingGeometry(0.45, 0.65, 28);
    outerGeo.rotateX(-Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(outerGeo, outerMat);

    const innerGeo = new THREE.RingGeometry(0.12, 0.28, 20);
    innerGeo.rotateX(-Math.PI / 2);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const inner = new THREE.Mesh(innerGeo, innerMat);

    group.add(outer, inner);
    this.scene.add(group);

    this.pushEffect({
      elapsedMs: 0,
      durationMs: 500,
      update: (dt, t) => {
        const ease = 1 - Math.pow(1 - t, 3);
        const sOuter = 0.45 + ease * 1.45;
        outer.scale.set(sOuter, 1, sOuter);
        outer.rotation.y += dt * 4.5;
        outerMat.opacity = 0.95 * (1 - t);

        const sInner = Math.max(0.2, 1.15 - ease * 0.75);
        inner.scale.set(sInner, 1, sInner);
        innerMat.opacity = 0.92 * (1 - t * 0.9);
      },
      cleanup: () => {
        this.scene.remove(group);
        outerGeo.dispose();
        outerMat.dispose();
        innerGeo.dispose();
        innerMat.dispose();
      },
    });
  }

  private targetLockGroup: THREE.Group | null = null;
  private targetLockOuter: THREE.Mesh | null = null;
  private targetLockTicks: THREE.Mesh | null = null;
  private targetLockPhase = 0;

  private ensureTargetLockRing(): THREE.Group {
    if (this.targetLockGroup) return this.targetLockGroup;

    const group = new THREE.Group();
    const outerGeo = new THREE.RingGeometry(0.86, 1.06, 32);
    outerGeo.rotateX(-Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(outerGeo, outerMat);

    const ticksGeo = new THREE.RingGeometry(1.12, 1.32, 8);
    ticksGeo.rotateX(-Math.PI / 2);
    const ticksMat = new THREE.MeshBasicMaterial({
      color: 0xfca5a5,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ticks = new THREE.Mesh(ticksGeo, ticksMat);

    group.add(outer, ticks);
    group.visible = false;
    this.scene.add(group);

    this.targetLockGroup = group;
    this.targetLockOuter = outer;
    this.targetLockTicks = ticks;
    return group;
  }

  /** 更新滑鼠左鍵鎖定怪物的腳底紅色旋轉鎖定光環 */
  updateTargetLockRing(
    target: { x: number; y: number; bodyRadius: number } | null,
    deltaMs: number,
  ): void {
    if (!target) {
      if (this.targetLockGroup) this.targetLockGroup.visible = false;
      return;
    }

    const group = this.ensureTargetLockRing();
    group.visible = true;
    const pos = logicToWorld3D(target.x, target.y, 0.13);
    group.position.copy(pos);

    this.targetLockPhase += deltaMs * 0.004;
    const baseScale = Math.max(0.95, target.bodyRadius * WORLD_SCALE * 1.45);
    const pulse = 1 + Math.sin(this.targetLockPhase * 2.2) * 0.07;
    group.scale.set(baseScale * pulse, 1, baseScale * pulse);

    if (this.targetLockOuter) {
      this.targetLockOuter.rotation.y = this.targetLockPhase;
    }
    if (this.targetLockTicks) {
      this.targetLockTicks.rotation.y = -this.targetLockPhase * 1.4;
    }
  }

  private clearingAll = false;

  update(deltaMs: number): void {
    const dt = deltaMs / 1000;

    // 更新動態點光源池衰減
    for (const slot of this.lightPool) {
      if (!slot.active) continue;
      slot.elapsedMs += deltaMs;
      const t = Math.min(1, slot.elapsedMs / Math.max(1, slot.durationMs));
      slot.light.intensity = slot.maxIntensity * Math.pow(1 - t, 2);
      if (slot.elapsedMs >= slot.durationMs) {
        slot.active = false;
        slot.light.intensity = 0;
        slot.light.visible = false;
      }
    }

    for (let i = this.activeEffects.length - 1; i >= 0; i--) {
      const eff = this.activeEffects[i];
      eff.elapsedMs += deltaMs;
      const t = Math.min(1, eff.elapsedMs / Math.max(1, eff.durationMs));
      eff.update(dt, t);
      if (eff.elapsedMs >= eff.durationMs) {
        if (eff.particleCount) {
          this.activeParticleCount = Math.max(0, this.activeParticleCount - eff.particleCount);
        }
        eff.cleanup();
        this.activeEffects.splice(i, 1);
      }
    }
  }

  /**
   * 史詩級 3D 升級光柱演出（約 2.2 秒，支援本機與遠端朋友同步觀看）：
   * 1. 沖天雙層聖金光柱（純白高光核心＋外層流金能量柱，爆發衝高後收束消散）
   * 2. 雙重反向旋轉黃金魔法陣＋2 道金色衝擊波擴散環
   * 3. 36 顆螺旋升騰金白星芒與光羽粒子（自動遵守粒子池預算）
   * 4. 0.85 秒暖金動態 PointLight 空間照亮＋本機微震＋頭頂立體金字
   */
  playLevelUpEffect(logicX: number, logicY: number, level: number, isLocal = true): void {
    const durationMs = 2200;
    const basePos = logicToWorld3D(logicX, logicY, 0);

    // 1. 空間暖金照亮與本機輕微爽感微震
    this.spawnImpactLight(logicX, logicY, 0xfde047, 4.6, 18, 850);
    if (isLocal) {
      this.shakeCamera(260, 0.24);
    }

    // 2. 雙重反向旋轉黃金符文魔法陣＋2 道金色擴散衝擊波環
    this.spawnMagicRuneCircle(logicX, logicY, 125, 0xfacc15, durationMs, 2.2);
    this.spawnMagicRuneCircle(logicX, logicY, 82, 0xfef08a, durationMs - 200, -3.4);
    this.spawnRingWave(logicX, logicY, 150, 0xfde047, 680);
    this.spawnRingWave(logicX, logicY, 210, 0xf59e0b, 1050);

    // 3. 沖天雙層聖金光柱（內層純白高光核心＋外層流金能量柱）
    const pillarGroup = new THREE.Group();
    pillarGroup.position.copy(basePos);

    const coreGeo = new THREE.CylinderGeometry(0.42, 0.56, 18, 16, 1, true);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    coreMesh.position.y = 9;
    pillarGroup.add(coreMesh);

    const outerGeo = new THREE.CylinderGeometry(1.05, 1.38, 17, 20, 1, true);
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outerMesh = new THREE.Mesh(outerGeo, outerMat);
    outerMesh.position.y = 8.5;
    pillarGroup.add(outerMesh);

    const haloGeo = new THREE.PlaneGeometry(4.2, 4.2);
    const haloMat = new THREE.MeshBasicMaterial({
      map: this.textures.softGlow,
      color: 0xfef08a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    haloMesh.rotation.x = -Math.PI / 2;
    haloMesh.position.y = 0.14;
    pillarGroup.add(haloMesh);

    this.scene.add(pillarGroup);
    this.pushEffect({
      elapsedMs: 0,
      durationMs,
      critical: true,
      update: (dt, t) => {
        // 前 12% 急速衝高，中段穩定流轉，後段由粗轉細收束消散
        const rise = Math.min(1, t / 0.12);
        const fade = t < 0.25 ? 1 : Math.max(0, 1 - (t - 0.25) / 0.75);
        const radiusScale = t < 0.18 ? 0.65 + (t / 0.18) * 0.55 : Math.max(0.08, 1.2 - (t - 0.18) * 1.15);
        coreMesh.scale.set(radiusScale * 0.9, Math.max(0.05, rise), radiusScale * 0.9);
        outerMesh.scale.set(radiusScale, Math.max(0.05, rise), radiusScale);
        outerMesh.rotation.y += dt * 3.8;
        coreMesh.rotation.y -= dt * 2.4;
        coreMat.opacity = 0.92 * fade;
        outerMat.opacity = 0.52 * fade;
        haloMat.opacity = 0.9 * fade;
        haloMesh.scale.setScalar(0.8 + t * 0.9);
      },
      cleanup: () => {
        this.scene.remove(pillarGroup);
        coreGeo.dispose();
        coreMat.dispose();
        outerGeo.dispose();
        outerMat.dispose();
        haloGeo.dispose();
        haloMat.dispose();
      },
    });

    // 4. 36 顆螺旋升騰金芒與光羽粒子（依粒子預算自動縮放）
    const remainingBudget = Math.max(12, MAX_ACTIVE_PARTICLES - this.activeParticleCount);
    const count = Math.min(36, remainingBudget);
    if (count > 0) {
      const pGroup = new THREE.Group();
      pGroup.position.copy(basePos);

      const sprites: Array<{
        sprite: THREE.Sprite;
        mat: THREE.SpriteMaterial;
        baseAngle: number;
        spinSpeed: number;
        radiusStart: number;
        radiusExpand: number;
        riseSpeed: number;
        baseScale: number;
        delay: number;
      }> = [];

      for (let i = 0; i < count; i++) {
        const isStar = i % 2 === 0;
        const mat = new THREE.SpriteMaterial({
          map: isStar ? this.textures.starburst : this.textures.softGlow,
          color: i % 3 === 0 ? 0xffffff : i % 3 === 1 ? 0xfef08a : 0xf59e0b,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const sprite = new THREE.Sprite(mat);
        const baseScale = isStar ? 0.52 + Math.random() * 0.42 : 0.36 + Math.random() * 0.34;
        sprite.scale.setScalar(baseScale);
        pGroup.add(sprite);
        sprites.push({
          sprite,
          mat,
          baseAngle: (i / count) * Math.PI * 2 + Math.random() * 0.4,
          spinSpeed: (i % 2 === 0 ? 1 : -1) * (2.6 + Math.random() * 1.8),
          radiusStart: 0.55 + Math.random() * 0.85,
          radiusExpand: 0.9 + Math.random() * 1.3,
          riseSpeed: 3.4 + Math.random() * 3.8,
          baseScale,
          delay: Math.random() * 0.22,
        });
      }

      this.scene.add(pGroup);
      this.pushEffect({
        elapsedMs: 0,
        durationMs,
        particleCount: count,
        update: (_dt, t) => {
          for (const p of sprites) {
            const localT = Math.max(0, (t - p.delay) / Math.max(0.1, 1 - p.delay));
            if (localT <= 0) {
              p.sprite.visible = false;
              continue;
            }
            p.sprite.visible = true;
            const ang = p.baseAngle + localT * p.spinSpeed * 2.2;
            const rad = p.radiusStart + localT * p.radiusExpand;
            const y = 0.2 + localT * p.riseSpeed * 1.65;
            p.sprite.position.set(Math.cos(ang) * rad, y, Math.sin(ang) * rad);
            const alpha = localT < 0.15 ? localT / 0.15 : Math.max(0, 1 - (localT - 0.15) / 0.85);
            p.mat.opacity = alpha * 0.95;
            const sc = p.baseScale * (0.7 + Math.sin(localT * Math.PI) * 0.55);
            p.sprite.scale.setScalar(sc);
          }
        },
        cleanup: () => {
          this.scene.remove(pGroup);
          for (const p of sprites) {
            p.mat.dispose();
          }
        },
      });
    }

    // 5. 頭頂發光立體金字（所有同圖玩家皆可見）
    this.onFloatingText({
      logicX,
      logicY,
      heightOffset: 3.35,
      text: `★ LEVEL UP! Lv.${level} ★`,
      color: '#fde047',
      fontSize: 24,
      style: 'levelUp',
    });
  }

  /**
   * Lv.50 三轉神話覺醒儀式演出（約 2.8 秒）：
   * - 金紅雙層沖天神話光柱＋三道擴散星爆光環＋雙重反向旋轉符文陣
   * - 45 顆熾金／緋紅螺旋星芒粒子＋暖金紅動態點光源＋強震屏＋頭頂史詩稱號字樣
   */
  playAwakeningEffect(
    logicX: number,
    logicY: number,
    awakenedTitle: string,
    isLocal = true,
  ): void {
    const durationMs = 2800;
    const basePos = logicToWorld3D(logicX, logicY, 0.08);

    this.spawnImpactLight(logicX, logicY, 0xf97316, 6.2, 24, 1250);
    if (isLocal) {
      this.shakeCamera(520, 0.52);
    }

    this.spawnMagicRuneCircle(logicX, logicY, 175, 0xfde047, durationMs, 2.8);
    this.spawnMagicRuneCircle(logicX, logicY, 245, 0xef4444, durationMs, -2.1);
    this.spawnRingWave(logicX, logicY, 220, 0xfef08a, 780);
    this.spawnRingWave(logicX, logicY, 320, 0xf43f5e, 1180);
    this.spawnRingWave(logicX, logicY, 150, 0xffffff, 520);

    const pillarGroup = new THREE.Group();
    pillarGroup.position.copy(basePos);

    const coreGeo = new THREE.CylinderGeometry(0.62, 0.85, 24, 18, 1, true);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    coreMesh.position.y = 12;
    pillarGroup.add(coreMesh);

    const midGeo = new THREE.CylinderGeometry(1.25, 1.65, 22, 20, 1, true);
    const midMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const midMesh = new THREE.Mesh(midGeo, midMat);
    midMesh.position.y = 11;
    pillarGroup.add(midMesh);

    const outerGeo = new THREE.CylinderGeometry(1.85, 2.3, 20, 22, 1, true);
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outerMesh = new THREE.Mesh(outerGeo, outerMat);
    outerMesh.position.y = 10;
    pillarGroup.add(outerMesh);

    this.scene.add(pillarGroup);
    this.pushEffect({
      elapsedMs: 0,
      durationMs,
      critical: true,
      update: (dt, t) => {
        const rise = Math.min(1, t / 0.1);
        const fade = t < 0.3 ? 1 : Math.max(0, 1 - (t - 0.3) / 0.7);
        const rad = t < 0.2 ? 0.65 + (t / 0.2) * 0.6 : Math.max(0.08, 1.25 - (t - 0.2) * 1.15);
        coreMesh.scale.set(rad * 0.85, Math.max(0.05, rise), rad * 0.85);
        midMesh.scale.set(rad, Math.max(0.05, rise), rad);
        outerMesh.scale.set(rad * 1.05, Math.max(0.05, rise), rad * 1.05);
        midMesh.rotation.y += dt * 4.2;
        outerMesh.rotation.y -= dt * 3.1;
        coreMat.opacity = 0.96 * fade;
        midMat.opacity = 0.62 * fade;
        outerMat.opacity = 0.42 * fade;
      },
      cleanup: () => {
        this.scene.remove(pillarGroup);
        coreGeo.dispose();
        coreMat.dispose();
        midGeo.dispose();
        midMat.dispose();
        outerGeo.dispose();
        outerMat.dispose();
      },
    });

    const remainingBudget = Math.max(16, MAX_ACTIVE_PARTICLES - this.activeParticleCount);
    const count = Math.min(45, remainingBudget);
    if (count > 0) {
      const pGroup = new THREE.Group();
      pGroup.position.copy(basePos);
      const sprites: Array<{
        sprite: THREE.Sprite;
        mat: THREE.SpriteMaterial;
        baseAngle: number;
        spin: number;
        r0: number;
        rExp: number;
        riseSpd: number;
        sc: number;
        delay: number;
      }> = [];
      for (let i = 0; i < count; i++) {
        const isStar = i % 2 === 0;
        const mat = new THREE.SpriteMaterial({
          map: isStar ? this.textures.starburst : this.textures.softGlow,
          color: i % 3 === 0 ? 0xfde047 : i % 3 === 1 ? 0xf43f5e : 0xffffff,
          transparent: true,
          opacity: 0.96,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const sprite = new THREE.Sprite(mat);
        const sc = isStar ? 0.62 + Math.random() * 0.48 : 0.45 + Math.random() * 0.36;
        sprite.scale.setScalar(sc);
        pGroup.add(sprite);
        sprites.push({
          sprite,
          mat,
          baseAngle: (i / count) * Math.PI * 2 + Math.random() * 0.35,
          spin: (i % 2 === 0 ? 1 : -1) * (2.8 + Math.random() * 2.1),
          r0: 0.7 + Math.random() * 1.1,
          rExp: 1.4 + Math.random() * 1.8,
          riseSpd: 4.2 + Math.random() * 4.5,
          sc,
          delay: Math.random() * 0.2,
        });
      }
      this.scene.add(pGroup);
      this.pushEffect({
        elapsedMs: 0,
        durationMs,
        particleCount: count,
        update: (_dt, t) => {
          for (const p of sprites) {
            const lt = Math.max(0, (t - p.delay) / Math.max(0.1, 1 - p.delay));
            if (lt <= 0) {
              p.sprite.visible = false;
              continue;
            }
            p.sprite.visible = true;
            const ang = p.baseAngle + lt * p.spin * 2.4;
            const rad = p.r0 + lt * p.rExp;
            p.sprite.position.set(Math.cos(ang) * rad, 0.25 + lt * p.riseSpd * 1.8, Math.sin(ang) * rad);
            const alpha = lt < 0.14 ? lt / 0.14 : Math.max(0, 1 - (lt - 0.14) / 0.86);
            p.mat.opacity = alpha * 0.96;
            p.sprite.scale.setScalar(p.sc * (0.75 + Math.sin(lt * Math.PI) * 0.6));
          }
        },
        cleanup: () => {
          this.scene.remove(pGroup);
          for (const p of sprites) p.mat.dispose();
        },
      });
    }

    this.onFloatingText({
      logicX,
      logicY,
      heightOffset: 3.7,
      text: `✦ 神話覺醒・${awakenedTitle} ✦`,
      color: '#fde047',
      fontSize: 26,
      style: 'levelUp',
    });
  }

  clear(): void {
    this.clearingAll = true;
    for (const eff of this.activeEffects) {
      eff.cleanup();
    }
    this.activeEffects = [];
    this.activeParticleCount = 0;
    for (const slot of this.lightPool) {
      slot.active = false;
      slot.light.intensity = 0;
      slot.light.visible = false;
    }
    if (this.targetLockGroup) {
      this.targetLockGroup.visible = false;
    }
    this.clearingAll = false;
  }
}
