import * as THREE from 'three';
import { getTerrainHeight, logicToWorld3D, WORLD_SCALE } from './CoordUtils';

interface ActiveVfx {
  elapsedMs: number;
  durationMs: number;
  update: (dtSec: number, progress: number) => void;
  cleanup: () => void;
}

export interface FloatingTextEvent {
  logicX: number;
  logicY: number;
  heightOffset: number;
  text: string;
  color: string;
  fontSize: number;
}

/**
 * 3D 空間化技能特效管理器（VfxManager3D）：
 * 支援 3D 地面魔法陣／預警紅圈、旋風刀光環、高空墜落 3D 隕石、直衝天際 3D 聖光柱、
 * 3D 空間折線連鎖閃電、冰風暴飄雪、流星箭雨與立體爆裂粒子。
 */
export class VfxManager3D {
  private activeEffects: ActiveVfx[] = [];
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

  /** 地面擴張 3D 衝擊環 / 旋風刀光環 */
  spawnRingWave(
    logicX: number,
    logicY: number,
    radiusLogic: number,
    color: number,
    durationMs = 320,
  ): void {
    const r3 = Math.max(0.5, radiusLogic * WORLD_SCALE);
    const group = new THREE.Group();
    const pos = logicToWorld3D(logicX, logicY, 0.14);
    group.position.copy(pos);

    const ringGeo = new THREE.RingGeometry(0.68, 1.0, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);

    const discGeo = new THREE.CircleGeometry(0.95, 28);
    discGeo.rotateX(-Math.PI / 2);
    const discMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.25,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const disc = new THREE.Mesh(discGeo, discMat);

    group.add(ring, disc);
    this.scene.add(group);

    this.activeEffects.push({
      elapsedMs: 0,
      durationMs,
      update: (dt, t) => {
        const ease = 1 - Math.pow(1 - t, 3);
        const s = 0.2 + r3 * ease;
        group.scale.set(s, 1, s);
        group.rotation.y += dt * 7;
        ringMat.opacity = 0.92 * (1 - t);
        discMat.opacity = 0.25 * (1 - t);
      },
      cleanup: () => {
        this.scene.remove(group);
        ringGeo.dispose();
        ringMat.dispose();
        discGeo.dispose();
        discMat.dispose();
      },
    });
  }

  /** 3D 水平弧形刀氣／斬擊波 */
  spawnSlashArc(
    logicX: number,
    logicY: number,
    aimAngle: number,
    color: number,
    scale = 1.0,
    durationMs = 190,
  ): void {
    const geo = new THREE.RingGeometry(0.9 * scale, 1.85 * scale, 18, 1, -Math.PI * 0.45, Math.PI * 0.9);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    const pos = logicToWorld3D(logicX, logicY, 1.15);
    mesh.position.copy(pos);
    // 邏輯 angle: 0=+X, +PI/2=+Z; Three.js rotation.y: 0=+X, -PI/2=+Z
    mesh.rotation.y = -aimAngle;
    this.scene.add(mesh);

    this.activeEffects.push({
      elapsedMs: 0,
      durationMs,
      update: (_dt, t) => {
        const s = 0.9 + t * 0.45;
        mesh.scale.set(s, 1, s);
        mesh.rotation.y = -aimAngle + (t - 0.5) * 0.55;
        mat.opacity = 0.95 * (1 - t);
      },
      cleanup: () => {
        this.scene.remove(mesh);
        geo.dispose();
        mat.dispose();
      },
    });
  }

  /** 3D 空間爆裂粒子群 */
  spawnBurstParticles(
    logicX: number,
    logicY: number,
    color: number,
    count = 10,
    speedLogic = 100,
    heightOffset = 1.0,
  ): void {
    const origin = logicToWorld3D(logicX, logicY, heightOffset);
    const geo = new THREE.OctahedronGeometry(0.16, 0);
    const particles: Array<{
      mesh: THREE.Mesh;
      mat: THREE.MeshBasicMaterial;
      vx: number;
      vy: number;
      vz: number;
    }> = [];

    const speed3 = speedLogic * WORLD_SCALE * 1.4;
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const spd = speed3 * (0.45 + Math.random() * 0.65);
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(origin);
      this.scene.add(mesh);
      particles.push({
        mesh,
        mat,
        vx: Math.cos(a) * spd,
        vy: 2.2 + Math.random() * 3.8,
        vz: Math.sin(a) * spd,
      });
    }

    this.activeEffects.push({
      elapsedMs: 0,
      durationMs: 420,
      update: (dt, t) => {
        for (const p of particles) {
          p.vy -= 12 * dt;
          p.mesh.position.x += p.vx * dt;
          p.mesh.position.y = Math.max(origin.y - heightOffset + 0.08, p.mesh.position.y + p.vy * dt);
          p.mesh.position.z += p.vz * dt;
          p.mesh.rotation.x += dt * 6;
          p.mesh.rotation.y += dt * 5;
          p.mat.opacity = 1 - t;
          const s = Math.max(0.15, 1 - t * 0.85);
          p.mesh.scale.setScalar(s);
        }
      },
      cleanup: () => {
        for (const p of particles) {
          this.scene.remove(p.mesh);
          p.mat.dispose();
        }
        geo.dispose();
      },
    });
  }

  /** 3D 空間折線連鎖閃電 */
  spawnLightningArc(x1: number, y1: number, x2: number, y2: number): void {
    const start = logicToWorld3D(x1, y1, 1.35);
    const end = logicToWorld3D(x2, y2, 1.25);

    const buildJitterPoints = (): THREE.Vector3[] => {
      const pts: THREE.Vector3[] = [start.clone()];
      const segments = 7;
      for (let i = 1; i < segments; i++) {
        const t = i / segments;
        const p = new THREE.Vector3().lerpVectors(start, end, t);
        p.x += (Math.random() - 0.5) * 0.85;
        p.y += (Math.random() - 0.5) * 0.75 + Math.sin(t * Math.PI) * 0.45;
        p.z += (Math.random() - 0.5) * 0.85;
        pts.push(p);
      }
      pts.push(end.clone());
      return pts;
    };

    const geo1 = new THREE.BufferGeometry().setFromPoints(buildJitterPoints());
    const mat1 = new THREE.LineBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 1 });
    const line1 = new THREE.Line(geo1, mat1);

    const geo2 = new THREE.BufferGeometry().setFromPoints(buildJitterPoints());
    const mat2 = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 });
    const line2 = new THREE.Line(geo2, mat2);

    this.scene.add(line1, line2);
    this.spawnBurstParticles(x2, y2, 0x7dd3fc, 8, 80, 1.2);

    this.activeEffects.push({
      elapsedMs: 0,
      durationMs: 260,
      update: (_dt, t) => {
        mat1.opacity = 1 - t;
        mat2.opacity = 0.85 * (1 - t);
      },
      cleanup: () => {
        this.scene.remove(line1, line2);
        geo1.dispose();
        mat1.dispose();
        geo2.dispose();
        mat2.dispose();
      },
    });
  }

  /** 3D 貫穿光束／暗影瞬移殘影線 */
  spawnBeamLine(x1: number, y1: number, x2: number, y2: number, color: number, durationMs = 240): void {
    const start = logicToWorld3D(x1, y1, 1.2);
    const end = logicToWorld3D(x2, y2, 1.2);
    const dist = start.distanceTo(end);
    if (dist < 0.1) return;

    const geo = new THREE.CylinderGeometry(0.11, 0.11, dist, 8);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.88 });
    const mesh = new THREE.Mesh(geo, mat);

    const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
    mesh.position.copy(mid);
    const dir = new THREE.Vector3().subVectors(end, start).normalize();
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    this.scene.add(mesh);

    this.activeEffects.push({
      elapsedMs: 0,
      durationMs,
      update: (_dt, t) => {
        mat.opacity = 0.88 * (1 - t);
        const s = 1 - t * 0.5;
        mesh.scale.set(s, 1, s);
      },
      cleanup: () => {
        this.scene.remove(mesh);
        geo.dispose();
        mat.dispose();
      },
    });
  }

  /** 3D 直衝天際聖光柱（治癒之光 / 天界審判） */
  spawnHolyPillar(
    logicX: number,
    logicY: number,
    radiusLogic: number,
    color: number,
    durationMs = 620,
  ): void {
    const r = Math.max(0.45, radiusLogic * WORLD_SCALE);
    const h = 16;
    const basePos = logicToWorld3D(logicX, logicY, 0);

    const outerGeo = new THREE.CylinderGeometry(r, r * 1.15, h, 18, 1, true);
    const outerMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(outerGeo, outerMat);
    outer.position.set(basePos.x, basePos.y + h / 2, basePos.z);

    const coreGeo = new THREE.CylinderGeometry(r * 0.42, r * 0.48, h, 14, 1, true);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.set(basePos.x, basePos.y + h / 2, basePos.z);

    this.scene.add(outer, core);

    this.activeEffects.push({
      elapsedMs: 0,
      durationMs,
      update: (dt, t) => {
        outer.rotation.y += dt * 3;
        const expand = 0.85 + t * 0.55;
        outer.scale.set(expand, 1, expand);
        core.scale.set(1 - t * 0.5, 1, 1 - t * 0.5);
        outerMat.opacity = 0.45 * (1 - t);
        coreMat.opacity = 0.72 * (1 - t);
      },
      cleanup: () => {
        this.scene.remove(outer, core);
        outerGeo.dispose();
        outerMat.dispose();
        coreGeo.dispose();
        coreMat.dispose();
      },
    });
  }

  /** 裂地星爆：3D 放射狀發光地裂紋 */
  spawnGroundCracks(logicX: number, logicY: number, radiusLogic: number): void {
    const r = radiusLogic * WORLD_SCALE;
    const center = logicToWorld3D(logicX, logicY, 0.12);
    const group = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.92 });
    const geos: THREE.BufferGeometry[] = [];

    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8 + 0.18;
      const g = new THREE.BoxGeometry(r * 0.9, 0.08, 0.16);
      geos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(
        center.x + Math.cos(a) * r * 0.48,
        center.y,
        center.z + Math.sin(a) * r * 0.48,
      );
      m.rotation.y = -a;
      group.add(m);
    }
    this.scene.add(group);

    this.activeEffects.push({
      elapsedMs: 0,
      durationMs: 750,
      update: (_dt, t) => {
        mat.opacity = 0.92 * (1 - t);
      },
      cleanup: () => {
        this.scene.remove(group);
        geos.forEach((g) => g.dispose());
        mat.dispose();
      },
    });
  }

  /** 3D 隕石天降：紅圈預警 + 高空墜落 3D 燃燒巨岩 + 砸地衝擊球 */
  spawnMeteorStrike(
    tx: number,
    ty: number,
    radiusLogic: number,
    delayMs: number,
    onImpact: () => void,
  ): void {
    const r3 = radiusLogic * WORLD_SCALE;
    const impactPos = logicToWorld3D(tx, ty, 0.1);

    // 1. 地面脈動紅圈預警
    const outerGeo = new THREE.RingGeometry(r3 * 0.9, r3, 36);
    outerGeo.rotateX(-Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outerRing = new THREE.Mesh(outerGeo, outerMat);
    outerRing.position.copy(impactPos);

    const fillGeo = new THREE.CircleGeometry(r3, 32);
    fillGeo.rotateX(-Math.PI / 2);
    const fillMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fillDisc = new THREE.Mesh(fillGeo, fillMat);
    fillDisc.position.copy(impactPos);
    fillDisc.scale.setScalar(0.08);

    // 2. 高空墜落的 3D 燃燒巨型隕石球
    const startPos = new THREE.Vector3(impactPos.x - 9, impactPos.y + 22, impactPos.z - 6);
    const meteorGeo = new THREE.DodecahedronGeometry(1.55, 1);
    const meteorMat = new THREE.MeshStandardMaterial({
      color: 0x9a3412,
      emissive: 0xf97316,
      emissiveIntensity: 1.4,
      roughness: 0.65,
    });
    const meteor = new THREE.Mesh(meteorGeo, meteorMat);
    meteor.position.copy(startPos);
    meteor.castShadow = true;

    const haloGeo = new THREE.SphereGeometry(2.1, 14, 14);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    meteor.add(halo);

    this.scene.add(outerRing, fillDisc, meteor);

    this.activeEffects.push({
      elapsedMs: 0,
      durationMs: delayMs,
      update: (dt, t) => {
        const ease = t * t;
        fillDisc.scale.setScalar(0.08 + 0.92 * ease);
        outerRing.rotation.y += dt * 2.5;
        meteor.position.lerpVectors(startPos, new THREE.Vector3(impactPos.x, impactPos.y + 1.0, impactPos.z), ease);
        meteor.rotation.x += dt * 4;
        meteor.rotation.z += dt * 3;
      },
      cleanup: () => {
        this.scene.remove(outerRing, fillDisc, meteor);
        outerGeo.dispose();
        outerMat.dispose();
        fillGeo.dispose();
        fillMat.dispose();
        meteorGeo.dispose();
        meteorMat.dispose();
        haloGeo.dispose();
        haloMat.dispose();

        // 砸地 3D 爆炸球＋雙環＋震屏
        this.spawnExplosionSphere(tx, ty, radiusLogic * 0.72, 0xf97316, 420);
        this.spawnRingWave(tx, ty, radiusLogic, 0xef4444, 480);
        this.spawnRingWave(tx, ty, radiusLogic * 0.65, 0xfacc15, 360);
        this.spawnBurstParticles(tx, ty, 0xf97316, 26, 175, 1.2);
        this.shakeCamera(340, 0.55);
        onImpact();
      },
    });
  }

  /** 3D 膨脹火球／神聖新星穹頂 */
  spawnExplosionSphere(
    logicX: number,
    logicY: number,
    radiusLogic: number,
    color: number,
    durationMs = 360,
  ): void {
    const r3 = Math.max(0.8, radiusLogic * WORLD_SCALE);
    const geo = new THREE.SphereGeometry(1, 16, 12);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(logicToWorld3D(logicX, logicY, 0.6));
    this.scene.add(mesh);

    this.activeEffects.push({
      elapsedMs: 0,
      durationMs,
      update: (_dt, t) => {
        const s = 0.25 + r3 * (1 - Math.pow(1 - t, 3));
        mesh.scale.setScalar(s);
        mat.opacity = 0.55 * (1 - t);
      },
      cleanup: () => {
        this.scene.remove(mesh);
        geo.dispose();
        mat.dispose();
      },
    });
  }

  /** 持續 3D 區域魔法陣（冰風暴飄雪／流星箭雨／隕石燃燒地面） */
  spawnGroundZone(
    tx: number,
    ty: number,
    radiusLogic: number,
    color: number,
    durationMs: number,
    kind: 'frost' | 'arrows' | 'lava',
  ): void {
    const r3 = radiusLogic * WORLD_SCALE;
    const pos = logicToWorld3D(tx, ty, 0.09);

    const ringGeo = new THREE.RingGeometry(r3 * 0.9, r3, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.copy(pos);

    const discGeo = new THREE.CircleGeometry(r3, 32);
    discGeo.rotateX(-Math.PI / 2);
    const discMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.position.copy(pos);

    this.scene.add(ring, disc);

    // 區域內專屬立體元素（冰晶飄雪 / 下墜 3D 箭雨 / 上升火苗）
    const subGeo =
      kind === 'arrows'
        ? new THREE.CylinderGeometry(0.04, 0.04, 1.35, 5)
        : new THREE.OctahedronGeometry(0.14, 0);
    const subMat = new THREE.MeshBasicMaterial({
      color: kind === 'frost' ? 0xe0f2fe : kind === 'arrows' ? 0x5eead4 : 0xfb923c,
      transparent: true,
      opacity: 0.9,
    });
    const drops: Array<{ mesh: THREE.Mesh; ox: number; oz: number; phase: number; speed: number }> = [];
    const count = kind === 'arrows' ? 16 : 20;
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
        phase: Math.random(),
        speed: kind === 'arrows' ? 2.8 : kind === 'frost' ? 0.9 : 1.3,
      });
    }

    this.activeEffects.push({
      elapsedMs: 0,
      durationMs,
      update: (dt, t) => {
        ring.rotation.y += dt * (kind === 'frost' ? 1.2 : 0.8);
        const fadeOut = t > 0.85 ? (1 - t) / 0.15 : 1;
        ringMat.opacity = 0.78 * fadeOut;
        discMat.opacity = 0.18 * fadeOut;
        subMat.opacity = 0.9 * fadeOut;

        for (const d of drops) {
          d.phase = (d.phase + dt * d.speed) % 1;
          const wx = pos.x + d.ox;
          const wz = pos.z + d.oz;
          const groundY = getTerrainHeight(wx / WORLD_SCALE, wz / WORLD_SCALE);
          if (kind === 'lava') {
            d.mesh.position.set(wx, groundY + 0.15 + d.phase * 2.4, wz);
            d.mesh.rotation.y += dt * 4;
          } else if (kind === 'frost') {
            d.mesh.position.set(wx + Math.sin(d.phase * 6) * 0.35, groundY + (1 - d.phase) * 5.8, wz);
            d.mesh.rotation.x += dt * 3;
          } else {
            // 流星箭雨從高空斜落
            d.mesh.position.set(wx - (1 - d.phase) * 1.4, groundY + (1 - d.phase) * 8.5, wz);
          }
        }
      },
      cleanup: () => {
        this.scene.remove(ring, disc);
        ringGeo.dispose();
        ringMat.dispose();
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
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fill = new THREE.Mesh(fillGeo, fillMat);
    fill.position.copy(pos);
    fill.scale.setScalar(0.06);

    this.scene.add(outer, fill);

    this.activeEffects.push({
      elapsedMs: 0,
      durationMs: delayMs,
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
          this.spawnRingWave(tx, ty, radiusLogic, 0xbae6fd, 520);
          this.spawnBurstParticles(tx, ty, 0x38bdf8, 28, 175, 1.35);
          this.shakeCamera(280, 0.48);
        } else if (theme === 'flame') {
          this.spawnHolyPillar(tx, ty, radiusLogic * 0.6, 0xf97316, 720);
          this.spawnExplosionSphere(tx, ty, radiusLogic * 0.82, 0xdc2626, 460);
          this.spawnRingWave(tx, ty, radiusLogic, 0xfacc15, 520);
          this.spawnBurstParticles(tx, ty, 0xf97316, 30, 195, 1.45);
          this.shakeCamera(340, 0.55);
        } else {
          this.spawnHolyPillar(tx, ty, radiusLogic * 0.55, 0xa855f7, 680);
          this.spawnExplosionSphere(tx, ty, radiusLogic * 0.72, 0x9333ea, 420);
          this.spawnRingWave(tx, ty, radiusLogic, 0xc084fc, 480);
          this.spawnBurstParticles(tx, ty, 0xe879f9, 24, 165, 1.3);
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
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const inner = new THREE.Mesh(innerGeo, innerMat);

    group.add(outer, inner);
    this.scene.add(group);

    this.activeEffects.push({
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
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(outerGeo, outerMat);

    // 四角瞄準十字環（分段弧）
    const ticksGeo = new THREE.RingGeometry(1.12, 1.32, 8);
    ticksGeo.rotateX(-Math.PI / 2);
    const ticksMat = new THREE.MeshBasicMaterial({
      color: 0xfca5a5,
      transparent: true,
      opacity: 0.72,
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
    for (let i = this.activeEffects.length - 1; i >= 0; i--) {
      const eff = this.activeEffects[i];
      eff.elapsedMs += deltaMs;
      const t = Math.min(1, eff.elapsedMs / Math.max(1, eff.durationMs));
      eff.update(dt, t);
      if (eff.elapsedMs >= eff.durationMs) {
        eff.cleanup();
        this.activeEffects.splice(i, 1);
      }
    }
  }

  clear(): void {
    this.clearingAll = true;
    for (const eff of this.activeEffects) {
      eff.cleanup();
    }
    this.activeEffects = [];
    if (this.targetLockGroup) {
      this.targetLockGroup.visible = false;
    }
    this.clearingAll = false;
  }
}
