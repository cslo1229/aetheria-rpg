import * as THREE from 'three';
import { hitsStaticWall, logicToWorld3D } from '../engine3d/CoordUtils';
import { VfxManager3D } from '../engine3d/VfxManager3D';
import { MonsterStatusType } from '../types/game';
import { Monster3D } from './Monster3D';

export type ProjectileVisualKind =
  | 'arrow'
  | 'ice_arrow'
  | 'pierce_arrow'
  | 'fireball'
  | 'fire_wave'
  | 'dagger'
  | 'arcane'
  | 'holy';

export interface ProjectileHitRequest {
  rawAttack: number;
  critChance: number;
  multiplier: number;
  sourceX: number;
  sourceY: number;
  knockbackForce: number;
  forceCrit?: boolean;
  ignoreDefenseRatio?: number;
  holyBonus?: boolean;
  statusEffect?: {
    type: MonsterStatusType;
    durationMs: number;
    tickDamage?: number;
    strength?: number;
  };
}

export interface Projectile3DOptions {
  x: number;
  y: number;
  angle: number;
  speed: number;
  maxRange: number;
  visualKind: ProjectileVisualKind;
  tintColor?: number;
  attackPower: number;
  critChance: number;
  damageMultiplier: number;
  aoeRadius?: number;
  aoeColor?: number;
  piercing?: boolean;
  ignoreDefenseRatio?: number;
  holyBonus?: boolean;
  forceCrit?: boolean;
  knockbackForce?: number;
  statusEffect?: {
    type: MonsterStatusType;
    durationMs: number;
    tickDamage?: number;
    strength?: number;
  };
  onApplyHit?: (
    monster: Monster3D,
    req: ProjectileHitRequest,
  ) => { killed: boolean; damage: number; isCrit: boolean };
}

/**
 * 3D 空間立體投射物（飛箭、火球、烈焰劍氣、毒匕首、奧術球、聖光彈）
 */
export class Projectile3D {
  public readonly group = new THREE.Group();
  public active = true;
  public x: number;
  public y: number;

  private readonly startX: number;
  private readonly startY: number;
  private readonly vx: number;
  private readonly vy: number;
  private readonly opts: Projectile3DOptions;
  private readonly hitSet = new Set<Monster3D>();
  private spin = 0;
  private trailAccumMs = 0;
  private trailColor = 0xfef3c7;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly vfx: VfxManager3D,
    opts: Projectile3DOptions,
  ) {
    this.opts = opts;
    this.x = opts.x;
    this.y = opts.y;
    this.startX = opts.x;
    this.startY = opts.y;
    this.vx = Math.cos(opts.angle) * opts.speed;
    this.vy = Math.sin(opts.angle) * opts.speed;

    this.buildVisual(opts.visualKind, opts.tintColor);
    this.group.rotation.y = -opts.angle;
    this.group.position.copy(logicToWorld3D(this.x, this.y, 1.25));
    this.scene.add(this.group);
  }

  private buildVisual(kind: ProjectileVisualKind, tintColor?: number): void {
    switch (kind) {
      case 'arrow':
      case 'ice_arrow':
      case 'pierce_arrow': {
        const col =
          tintColor ??
          (kind === 'ice_arrow' ? 0x38bdf8 : kind === 'pierce_arrow' ? 0xfde047 : 0x5eead4);
        this.trailColor = col;
        const shaftLen = kind === 'pierce_arrow' ? 2.1 : 1.45;
        // 純白高光箭芯
        const core = new THREE.Mesh(
          new THREE.CylinderGeometry(0.045, 0.045, shaftLen, 6),
          new THREE.MeshBasicMaterial({
            color: 0xffffff,
            blending: THREE.AdditiveBlending,
            transparent: true,
            opacity: 0.98,
            depthWrite: false,
          }),
        );
        core.rotation.z = -Math.PI / 2;
        // 外層彩色尾焰光帶
        const glowTail = new THREE.Mesh(
          new THREE.ConeGeometry(kind === 'pierce_arrow' ? 0.24 : 0.16, shaftLen * 1.45, 8, 1, true),
          new THREE.MeshBasicMaterial({
            color: col,
            transparent: true,
            opacity: 0.72,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        glowTail.rotation.z = Math.PI / 2;
        glowTail.position.x = -shaftLen * 0.22;
        const tip = new THREE.Mesh(
          new THREE.ConeGeometry(0.15, 0.4, 6),
          new THREE.MeshBasicMaterial({
            color: 0xffffff,
            blending: THREE.AdditiveBlending,
            transparent: true,
            opacity: 0.96,
            depthWrite: false,
          }),
        );
        tip.rotation.z = -Math.PI / 2;
        tip.position.x = shaftLen / 2 + 0.14;
        this.group.add(core, glowTail, tip);
        break;
      }

      case 'fire_wave': {
        this.trailColor = 0xf97316;
        const arcGeo = new THREE.RingGeometry(0.75, 1.65, 18, 1, -Math.PI * 0.44, Math.PI * 0.88);
        arcGeo.rotateX(-Math.PI / 2);
        const arc = new THREE.Mesh(
          arcGeo,
          new THREE.MeshBasicMaterial({
            color: 0xf97316,
            transparent: true,
            opacity: 0.92,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        const innerGeo = new THREE.RingGeometry(1.15, 1.5, 16, 1, -Math.PI * 0.4, Math.PI * 0.8);
        innerGeo.rotateX(-Math.PI / 2);
        const inner = new THREE.Mesh(
          innerGeo,
          new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.96,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        inner.position.y = 0.03;
        this.group.add(arc, inner);
        break;
      }

      case 'dagger': {
        this.trailColor = 0x22c55e;
        const blade = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.34, 0),
          new THREE.MeshBasicMaterial({
            color: 0x4ade80,
            transparent: true,
            opacity: 0.95,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        blade.scale.set(2.0, 0.45, 0.55);
        const core = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.22, 0),
          new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.95,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        core.scale.set(1.8, 0.35, 0.4);
        this.group.add(blade, core);
        break;
      }

      case 'fireball':
      case 'arcane':
      case 'holy': {
        const outerColor =
          kind === 'fireball' ? 0xf97316 : kind === 'holy' ? 0xfacc15 : 0x60a5fa;
        this.trailColor = outerColor;
        const r = kind === 'fireball' ? 0.48 : 0.36;
        // 內層純白高光核心
        const core = new THREE.Mesh(
          new THREE.SphereGeometry(r * 0.65, 12, 10),
          new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.98,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        // 外層高飽和彩色光暈球
        const halo = new THREE.Mesh(
          new THREE.SphereGeometry(r * 1.45, 12, 10),
          new THREE.MeshBasicMaterial({
            color: outerColor,
            transparent: true,
            opacity: 0.62,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        // 飛行尾焰錐
        const tail = new THREE.Mesh(
          new THREE.ConeGeometry(r * 1.05, r * 3.4, 8, 1, true),
          new THREE.MeshBasicMaterial({
            color: outerColor,
            transparent: true,
            opacity: 0.48,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        tail.rotation.z = Math.PI / 2;
        tail.position.x = -r * 1.5;
        this.group.add(core, halo, tail);
        break;
      }
    }
  }

  private applyHitToMonster(m: Monster3D, defaultKnockback: number): { killed: boolean; damage: number; isCrit: boolean } {
    const req: ProjectileHitRequest = {
      rawAttack: this.opts.attackPower,
      critChance: this.opts.critChance,
      multiplier: this.opts.damageMultiplier,
      sourceX: this.x,
      sourceY: this.y,
      knockbackForce: this.opts.knockbackForce ?? defaultKnockback,
      forceCrit: this.opts.forceCrit,
      ignoreDefenseRatio: this.opts.ignoreDefenseRatio,
      holyBonus: this.opts.holyBonus,
      statusEffect: this.opts.statusEffect,
    };

    if (this.opts.onApplyHit) {
      return this.opts.onApplyHit(m, req);
    }

    const res = m.takeDamage(
      req.rawAttack,
      req.critChance,
      req.multiplier,
      req.sourceX,
      req.sourceY,
      {
        knockbackForce: req.knockbackForce,
        forceCrit: req.forceCrit,
        ignoreDefenseRatio: req.ignoreDefenseRatio,
        holyBonus: req.holyBonus,
      },
    );
    if (!res.killed && req.statusEffect) {
      m.applyStatus(req.statusEffect.type, req.statusEffect.durationMs, {
        tickDamage: req.statusEffect.tickDamage,
        strength: req.statusEffect.strength,
      });
    }
    return res;
  }

  update(
    deltaMs: number,
    monsters: Monster3D[],
    onHit: (monster: Monster3D, killed: boolean) => void,
  ): boolean {
    if (!this.active) return false;
    const dt = deltaMs / 1000;
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    if (hitsStaticWall(this.x, this.y, 10)) {
      this.destroy();
      return false;
    }

    const traveled = Math.hypot(this.x - this.startX, this.y - this.startY);
    if (traveled >= this.opts.maxRange) {
      if (this.opts.aoeRadius && this.opts.aoeRadius > 0) {
        this.detonateAoe(monsters, onHit);
      }
      this.destroy();
      return false;
    }

    this.group.position.copy(logicToWorld3D(this.x, this.y, 1.25));
    if (this.opts.visualKind === 'dagger') {
      this.spin += dt * 20;
      this.group.rotation.y = this.spin;
    }

    // 發射發光拖尾微粒殘影
    this.trailAccumMs += deltaMs;
    if (this.trailAccumMs >= 36) {
      this.trailAccumMs = 0;
      const sparkSize =
        this.opts.visualKind === 'fireball' || this.opts.visualKind === 'fire_wave'
          ? 0.82
          : this.opts.visualKind === 'pierce_arrow'
            ? 0.72
            : 0.48;
      this.vfx.spawnTrailSpark(this.x, this.y, this.trailColor, sparkSize, 190, 1.25);
    }

    for (const m of monsters) {
      if (!m.isAlive() || this.hitSet.has(m)) continue;
      const dist = Math.hypot(m.x - this.x, m.y - this.y);
      const hitRadius = m.config.bodyRadius + (this.opts.visualKind === 'fire_wave' ? 32 : 16);
      if (dist <= hitRadius) {
        if (this.opts.aoeRadius && this.opts.aoeRadius > 0) {
          this.detonateAoe(monsters, onHit);
          this.destroy();
          return false;
        }

        this.hitSet.add(m);
        const res = this.applyHitToMonster(m, 140);
        this.vfx.spawnStarburstFlash(this.x, this.y, this.trailColor, res.isCrit ? 2.1 : 1.35, 190, 1.25);
        this.vfx.spawnBurstParticles(this.x, this.y, this.trailColor, res.isCrit ? 8 : 5, 85, 1.2);
        onHit(m, res.killed);

        if (!this.opts.piercing) {
          this.destroy();
          return false;
        }
      }
    }

    return true;
  }

  private detonateAoe(
    monsters: Monster3D[],
    onHit: (monster: Monster3D, killed: boolean) => void,
  ): void {
    const r = this.opts.aoeRadius ?? 90;
    const col = this.opts.aoeColor ?? 0xf97316;
    this.vfx.spawnExplosionSphere(this.x, this.y, r * 0.72, col, 340);
    this.vfx.spawnRingWave(this.x, this.y, r, col, 360);
    this.vfx.spawnRingWave(this.x, this.y, r * 0.6, 0xffffff, 260);
    this.vfx.spawnStarburstFlash(this.x, this.y, col, 2.8, 280, 1.3);
    this.vfx.spawnBurstParticles(this.x, this.y, col, 14, 130, 1.15);
    this.vfx.spawnImpactLight(this.x, this.y, col, 3.2, 15, 300);

    if (this.opts.visualKind === 'ice_arrow') {
      this.vfx.spawnIceSpikeBurst(this.x, this.y, r);
    }

    for (const m of monsters) {
      if (!m.isAlive()) continue;
      if (Math.hypot(m.x - this.x, m.y - this.y) <= r + m.config.bodyRadius) {
        const res = this.applyHitToMonster(m, 180);
        onHit(m, res.killed);
      }
    }
  }

  destroy(): void {
    if (!this.active) return;
    this.active = false;
    this.scene.remove(this.group);
    this.group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    });
  }
}
