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
          (kind === 'ice_arrow' ? 0x38bdf8 : kind === 'pierce_arrow' ? 0xfde047 : 0xfef3c7);
        const shaftLen = kind === 'pierce_arrow' ? 1.8 : 1.3;
        const shaft = new THREE.Mesh(
          new THREE.CylinderGeometry(0.055, 0.055, shaftLen, 6),
          new THREE.MeshBasicMaterial({ color: col }),
        );
        shaft.rotation.z = -Math.PI / 2;
        const tip = new THREE.Mesh(
          new THREE.ConeGeometry(0.14, 0.36, 6),
          new THREE.MeshBasicMaterial({ color: 0xffffff }),
        );
        tip.rotation.z = -Math.PI / 2;
        tip.position.x = shaftLen / 2 + 0.14;
        this.group.add(shaft, tip);
        break;
      }

      case 'fire_wave': {
        const arcGeo = new THREE.RingGeometry(0.75, 1.45, 16, 1, -Math.PI * 0.42, Math.PI * 0.84);
        arcGeo.rotateX(-Math.PI / 2);
        const arc = new THREE.Mesh(
          arcGeo,
          new THREE.MeshBasicMaterial({
            color: 0xf97316,
            transparent: true,
            opacity: 0.92,
            side: THREE.DoubleSide,
          }),
        );
        const innerGeo = new THREE.RingGeometry(0.55, 0.95, 14, 1, -Math.PI * 0.38, Math.PI * 0.76);
        innerGeo.rotateX(-Math.PI / 2);
        const inner = new THREE.Mesh(
          innerGeo,
          new THREE.MeshBasicMaterial({
            color: 0xfef08a,
            transparent: true,
            opacity: 0.95,
            side: THREE.DoubleSide,
          }),
        );
        this.group.add(arc, inner);
        break;
      }

      case 'dagger': {
        const blade = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.32, 0),
          new THREE.MeshStandardMaterial({
            color: 0x4ade80,
            emissive: 0x16a34a,
            emissiveIntensity: 0.95,
          }),
        );
        blade.scale.set(1.9, 0.45, 0.55);
        this.group.add(blade);
        break;
      }

      case 'fireball':
      case 'arcane':
      case 'holy': {
        const coreColor =
          kind === 'fireball' ? 0xf97316 : kind === 'holy' ? 0xfde047 : 0x60a5fa;
        const glowColor =
          kind === 'fireball' ? 0xfef08a : kind === 'holy' ? 0xffffff : 0xc084fc;
        const r = kind === 'fireball' ? 0.44 : 0.34;
        const core = new THREE.Mesh(
          new THREE.SphereGeometry(r, 12, 10),
          new THREE.MeshBasicMaterial({ color: coreColor }),
        );
        const halo = new THREE.Mesh(
          new THREE.SphereGeometry(r * 1.45, 10, 8),
          new THREE.MeshBasicMaterial({
            color: glowColor,
            transparent: true,
            opacity: 0.35,
            depthWrite: false,
          }),
        );
        this.group.add(core, halo);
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
      this.spin += dt * 18;
      this.group.rotation.y = this.spin;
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
    this.vfx.spawnExplosionSphere(this.x, this.y, r * 0.72, col, 320);
    this.vfx.spawnRingWave(this.x, this.y, r, col, 340);
    this.vfx.spawnBurstParticles(this.x, this.y, col, 14, 120, 1.1);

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
