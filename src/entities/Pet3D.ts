import * as THREE from 'three';
import { PET_CONFIGS } from '../config/petsAndMounts';
import { getTerrainHeight, logicToWorld3D, WORLD_SCALE } from '../engine3d/CoordUtils';
import { PetId } from '../types/game';
import { LootDrop3D } from './LootDrop3D';

export class Pet3D {
  public readonly petId: PetId;
  public readonly group = new THREE.Group();
  public x: number;
  public y: number;
  public facingAngle = Math.PI / 2;

  private readonly bodyGroup = new THREE.Group();
  private readonly shadowMesh: THREE.Mesh;
  private readonly wings: Array<{ pivot: THREE.Group; side: -1 | 1 }> = [];
  private readonly legs: THREE.Group[] = [];
  private readonly embers: Array<{ mesh: THREE.Mesh; angle: number; radius: number; height: number; speed: number }> = [];
  private lidPivot: THREE.Group | null = null;
  private animTime = Math.random() * 8;
  private isFloating = false;
  private disposed = false;

  // 自動撿裝目標（僅本機玩家寵物啟用）
  private targetLoot: LootDrop3D | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    petId: PetId,
    startX: number,
    startY: number,
  ) {
    this.petId = petId;
    this.x = startX;
    this.y = startY;

    const shadowGeo = new THREE.CircleGeometry(0.42, 16);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowMesh.position.y = 0.04;
    this.group.add(this.shadowMesh);
    this.group.add(this.bodyGroup);

    this.buildPetMesh(petId);
    this.syncWorldPosition();
    this.scene.add(this.group);
  }

  private buildPetMesh(petId: PetId): void {
    const cfg = PET_CONFIGS[petId];
    const primaryMat = new THREE.MeshStandardMaterial({
      color: cfg.primaryHex,
      roughness: 0.45,
      metalness: 0.12,
    });
    const secondaryMat = new THREE.MeshStandardMaterial({
      color: cfg.secondaryHex,
      roughness: 0.38,
      metalness: 0.18,
    });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x111827 });
    const glowEyeMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });

    if (petId === 'sprout_slime') {
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(0.44, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.65),
        new THREE.MeshStandardMaterial({
          color: 0x4ade80,
          emissive: 0x15803d,
          emissiveIntensity: 0.2,
          roughness: 0.25,
          transparent: true,
          opacity: 0.9,
        }),
      );
      dome.position.y = 0.16;
      dome.scale.set(1.08, 0.88, 1.05);
      dome.castShadow = true;
      this.bodyGroup.add(dome);

      // 可愛萌芽小嫩葉
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.22, 6), secondaryMat);
      stem.position.y = 0.56;
      this.bodyGroup.add(stem);
      const leafL = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), secondaryMat);
      leafL.scale.set(1.4, 0.4, 0.7);
      leafL.position.set(-0.1, 0.66, 0);
      leafL.rotation.z = 0.35;
      this.bodyGroup.add(leafL);
      const leafR = leafL.clone();
      leafR.position.x = 0.1;
      leafR.rotation.z = -0.35;
      this.bodyGroup.add(leafR);

      for (const sx of [-0.14, 0.14]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), eyeMat);
        eye.position.set(sx, 0.34, 0.36);
        this.bodyGroup.add(eye);
      }
    } else if (petId === 'forest_sprite') {
      this.isFloating = true;
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(0.28, 14, 12),
        new THREE.MeshStandardMaterial({
          color: 0x34d399,
          emissive: 0x10b981,
          emissiveIntensity: 0.55,
          roughness: 0.2,
        }),
      );
      core.position.y = 1.05;
      core.castShadow = true;
      this.bodyGroup.add(core);

      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(0.24, 0.03, 8, 18),
        new THREE.MeshBasicMaterial({ color: 0xfef08a }),
      );
      halo.rotation.x = Math.PI / 2;
      halo.position.y = 1.38;
      this.bodyGroup.add(halo);

      const wingMat = new THREE.MeshBasicMaterial({
        color: 0xa7f3d0,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
      });
      for (const side of [-1, 1] as const) {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.2, 1.08, -0.08);
        const wing = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.34), wingMat);
        wing.position.set(side * 0.26, 0.08, 0);
        pivot.add(wing);
        this.bodyGroup.add(pivot);
        this.wings.push({ pivot, side });
      }
    } else if (petId === 'frost_wolf_cub') {
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.32, 0.68), primaryMat);
      torso.position.set(0, 0.42, 0);
      torso.castShadow = true;
      this.bodyGroup.add(torso);

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.3, 0.34), secondaryMat);
      head.position.set(0, 0.62, 0.34);
      head.castShadow = true;
      this.bodyGroup.add(head);

      const snout = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.18), primaryMat);
      snout.position.set(0, 0.56, 0.54);
      this.bodyGroup.add(snout);

      for (const sx of [-0.11, 0.11]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.16, 4), primaryMat);
        ear.position.set(sx, 0.83, 0.32);
        this.bodyGroup.add(ear);
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.036, 6, 6), glowEyeMat);
        eye.position.set(sx * 0.85, 0.66, 0.5);
        this.bodyGroup.add(eye);
      }

      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.36, 6), secondaryMat);
      tail.position.set(0, 0.52, -0.44);
      tail.rotation.x = -0.8;
      this.bodyGroup.add(tail);

      const legPositions: Array<[number, number]> = [
        [-0.14, 0.22],
        [0.14, 0.22],
        [-0.14, -0.22],
        [0.14, -0.22],
      ];
      for (const [lx, lz] of legPositions) {
        const pivot = new THREE.Group();
        pivot.position.set(lx, 0.3, lz);
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.3, 0.11), secondaryMat);
        leg.position.y = -0.15;
        leg.castShadow = true;
        pivot.add(leg);
        this.bodyGroup.add(pivot);
        this.legs.push(pivot);
      }
    } else if (petId === 'golden_mimic') {
      const boxBase = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.32, 0.44), primaryMat);
      boxBase.position.y = 0.22;
      boxBase.castShadow = true;
      this.bodyGroup.add(boxBase);

      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.08, 0.48), secondaryMat);
      trim.position.y = 0.36;
      this.bodyGroup.add(trim);

      const lidPivot = new THREE.Group();
      lidPivot.position.set(0, 0.38, -0.22);
      const lid = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.18, 0.44), secondaryMat);
      lid.position.set(0, 0.09, 0.22);
      lid.castShadow = true;
      lidPivot.add(lid);
      this.bodyGroup.add(lidPivot);
      this.lidPivot = lidPivot;

      // 閃亮金眼與金幣
      for (const sx of [-0.13, 0.13]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), glowEyeMat);
        eye.position.set(sx, 0.34, 0.23);
        this.bodyGroup.add(eye);
      }
      const coinPile = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.18, 0.09, 10),
        new THREE.MeshBasicMaterial({ color: 0xfef08a }),
      );
      coinPile.position.set(0, 0.39, 0.04);
      this.bodyGroup.add(coinPile);
    } else {
      // mini_frost_dragon & abyss_mini_dragon
      this.isFloating = true;
      const isFire = petId === 'abyss_mini_dragon';
      const bodyMat = new THREE.MeshStandardMaterial({
        color: cfg.primaryHex,
        emissive: isFire ? 0x9a3412 : 0x0369a1,
        emissiveIntensity: 0.35,
        roughness: 0.38,
      });
      const bellyMat = new THREE.MeshStandardMaterial({
        color: cfg.secondaryHex,
        emissive: isFire ? 0xea580c : 0x38bdf8,
        emissiveIntensity: 0.45,
        roughness: 0.3,
      });

      const torso = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 10), bodyMat);
      torso.scale.set(0.95, 0.85, 1.3);
      torso.position.set(0, 1.02, 0);
      torso.castShadow = true;
      this.bodyGroup.add(torso);

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.24, 0.36), bodyMat);
      head.position.set(0, 1.24, 0.36);
      head.castShadow = true;
      this.bodyGroup.add(head);

      for (const sx of [-0.1, 0.1]) {
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.2, 5), bellyMat);
        horn.position.set(sx, 1.42, 0.24);
        horn.rotation.x = -0.35;
        this.bodyGroup.add(horn);
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 6), glowEyeMat);
        eye.position.set(sx, 1.26, 0.54);
        this.bodyGroup.add(eye);
      }

      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.58, 6), bellyMat);
      tail.position.set(0, 0.94, -0.54);
      tail.rotation.x = -Math.PI / 2 + 0.25;
      this.bodyGroup.add(tail);

      const wingMat = new THREE.MeshBasicMaterial({
        color: cfg.secondaryHex,
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
      });
      for (const side of [-1, 1] as const) {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.22, 1.12, -0.02);
        const wing = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.44), wingMat);
        wing.position.set(side * 0.36, 0.08, -0.04);
        pivot.add(wing);
        this.bodyGroup.add(pivot);
        this.wings.push({ pivot, side });
      }

      // 神話炎龍環繞火星粒子
      if (cfg.hasFireEmbers) {
        const emberGeo = new THREE.OctahedronGeometry(0.065, 0);
        const emberMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });
        for (let i = 0; i < 6; i++) {
          const mesh = new THREE.Mesh(emberGeo, emberMat);
          this.bodyGroup.add(mesh);
          this.embers.push({
            mesh,
            angle: (i / 6) * Math.PI * 2,
            radius: 0.62 + (i % 2) * 0.14,
            height: 0.85 + (i % 3) * 0.22,
            speed: 2.6 + (i % 2) * 0.9,
          });
        }
      }
    }
  }

  public teleportNear(ownerX: number, ownerY: number): void {
    this.x = ownerX - 48;
    this.y = ownerY + 34;
    this.targetLoot = null;
    this.syncWorldPosition();
  }

  public update(
    deltaMs: number,
    ownerX: number,
    ownerY: number,
    ownerFacing: number,
    lootDrops?: LootDrop3D[],
    onAutoPickup?: (drop: LootDrop3D) => void,
  ): void {
    if (this.disposed) return;
    const dt = Math.min(0.05, deltaMs / 1000);
    this.animTime += dt;

    // 1. 本機寵物自動撿裝：索敵 380 邏輯單位內最近掉落光球
    let desiredX = ownerX - Math.cos(ownerFacing) * 44 - Math.sin(ownerFacing) * 34;
    let desiredY = ownerY - Math.sin(ownerFacing) * 44 + Math.cos(ownerFacing) * 34;
    let speed = 340;

    if (lootDrops && onAutoPickup) {
      if (this.targetLoot && (this.targetLoot.collected || Math.hypot(this.targetLoot.x - ownerX, this.targetLoot.y - ownerY) > 460)) {
        this.targetLoot = null;
      }
      if (!this.targetLoot && lootDrops.length > 0) {
        let best: LootDrop3D | null = null;
        let bestDist = 380;
        for (const drop of lootDrops) {
          if (drop.collected) continue;
          const dOwner = Math.hypot(drop.x - ownerX, drop.y - ownerY);
          if (dOwner <= bestDist) {
            bestDist = dOwner;
            best = drop;
          }
        }
        this.targetLoot = best;
      }

      if (this.targetLoot) {
        desiredX = this.targetLoot.x;
        desiredY = this.targetLoot.y;
        speed = 480;
        const dLoot = Math.hypot(desiredX - this.x, desiredY - this.y);
        if (dLoot <= 30) {
          const picked = this.targetLoot;
          this.targetLoot = null;
          if (!picked.collected) {
            onAutoPickup(picked);
          }
        }
      }
    }

    // 2. 平滑插值跟隨（過遠直接瞬移回主人身邊）
    const dx = desiredX - this.x;
    const dy = desiredY - this.y;
    const dist = Math.hypot(dx, dy);
    let isMoving = false;

    if (dist > 620) {
      this.x = desiredX;
      this.y = desiredY;
    } else if (dist > 6) {
      const step = Math.min(dist, Math.max(speed * dt, dist * Math.min(1, dt * 6.5)));
      this.x += (dx / dist) * step;
      this.y += (dy / dist) * step;
      this.facingAngle = Math.atan2(dy, dx);
      isMoving = dist > 14;
    }

    // 3. 寵物姿態動畫（振翅／蹦跳／四足奔跑／火星環繞）
    if (this.isFloating) {
      this.bodyGroup.position.y = Math.sin(this.animTime * 3.8) * 0.14;
      for (const w of this.wings) {
        w.pivot.rotation.y = w.side * (0.32 + Math.sin(this.animTime * 13) * 0.55);
      }
    } else {
      const bounceFreq = isMoving ? 12 : 4.2;
      const bounceAmp = isMoving ? 0.2 : 0.07;
      this.bodyGroup.position.y = Math.abs(Math.sin(this.animTime * bounceFreq)) * bounceAmp;
      for (let i = 0; i < this.legs.length; i++) {
        const phase = i % 2 === 0 ? 0 : Math.PI;
        this.legs[i].rotation.x = isMoving ? Math.sin(this.animTime * 13 + phase) * 0.65 : 0;
      }
      if (this.lidPivot) {
        this.lidPivot.rotation.x = isMoving
          ? -0.25 - Math.abs(Math.sin(this.animTime * 10)) * 0.45
          : -0.08 - Math.max(0, Math.sin(this.animTime * 2.4)) * 0.18;
      }
    }

    for (const ember of this.embers) {
      ember.angle += dt * ember.speed;
      ember.mesh.position.set(
        Math.cos(ember.angle) * ember.radius,
        ember.height + Math.sin(ember.angle * 2) * 0.12,
        Math.sin(ember.angle) * ember.radius,
      );
      ember.mesh.rotation.y += dt * 4;
    }

    this.syncWorldPosition();
  }

  private syncWorldPosition(): void {
    const wx = this.x * WORLD_SCALE;
    const wz = this.y * WORLD_SCALE;
    const wy = getTerrainHeight(wx, wz);
    this.group.position.set(wx, wy, wz);
    this.bodyGroup.rotation.y = Math.PI / 2 - this.facingAngle;
  }

  public getHeadWorldPosition(): THREE.Vector3 {
    const pos = logicToWorld3D(this.x, this.y, this.isFloating ? 1.85 : 1.25);
    return pos;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.group);
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && !disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose();
          }
        }
      }
    });
  }
}
