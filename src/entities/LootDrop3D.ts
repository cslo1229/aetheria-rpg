import * as THREE from 'three';
import { EQUIP_QUALITY_META } from '../config/gear';
import { logicToWorld3D } from '../engine3d/CoordUtils';
import { disposeObject3D } from '../engine3d/DisposeUtils';
import { EquipQuality, GearId, ItemId, OwnedGearRoll, OwnedWeapon } from '../types/game';

export type LootDropPayload =
  | { kind: 'item'; itemId: ItemId; quantity: number }
  | { kind: 'weapon'; weapon: OwnedWeapon }
  | { kind: 'gear'; gearId: GearId; roll: OwnedGearRoll };

/**
 * 地面旋轉漂浮的 3D 掉落物實體（LootDrop3D）：
 * - 支援消耗品／礦石與實體武器／防具掉落
 * - 史詩（紫）、傳說（金）、神話（暗紅／熾紅）自動附帶對應高度的沖天 3D 光柱與地面光環
 */
export class LootDrop3D {
  public readonly payload: LootDropPayload;
  public readonly itemId: ItemId | null;
  public readonly quantity: number;
  public readonly quality: EquipQuality | null;
  public readonly group = new THREE.Group();
  public x: number;
  public y: number;
  public collected = false;

  private readonly coreMesh: THREE.Mesh;
  private beamMesh: THREE.Mesh | null = null;
  private ringMesh: THREE.Mesh | null = null;
  private lifeMs = 36000;
  private phase = Math.random() * Math.PI * 2;

  constructor(
    private readonly scene: THREE.Scene,
    x: number,
    y: number,
    itemOrPayload: ItemId | LootDropPayload,
    quantity = 1,
  ) {
    if (typeof itemOrPayload === 'string') {
      this.payload = { kind: 'item', itemId: itemOrPayload, quantity };
      this.itemId = itemOrPayload;
      this.quantity = quantity;
      this.quality = null;
    } else {
      this.payload = itemOrPayload;
      this.itemId = itemOrPayload.kind === 'item' ? itemOrPayload.itemId : null;
      this.quantity = itemOrPayload.kind === 'item' ? itemOrPayload.quantity : 1;
      this.quality =
        itemOrPayload.kind === 'weapon'
          ? itemOrPayload.weapon.quality
          : itemOrPayload.kind === 'gear'
            ? itemOrPayload.roll.quality
            : null;
    }

    this.x = x + (Math.random() - 0.5) * 42;
    this.y = y + (Math.random() - 0.5) * 42;

    let color = 0x7dd3fc;
    if (this.payload.kind === 'item') {
      color =
        this.payload.itemId === 'hp_potion' || this.payload.itemId === 'hp_potion_lg'
          ? 0xef4444
          : this.payload.itemId === 'mp_potion' || this.payload.itemId === 'mp_potion_lg'
            ? 0x3b82f6
            : this.payload.itemId === 'dragon_crystal'
              ? 0xf43f5e
              : this.payload.itemId === 'mithril_ore'
                ? 0x38bdf8
                : 0x94a3b8;
    } else if (this.quality) {
      const qColorHex: Record<EquipQuality, number> = {
        common: 0xe2e8f0,
        uncommon: 0x22c55e,
        rare: 0x3b82f6,
        epic: 0xa855f7,
        legendary: 0xfacc15,
        mythic: 0xef4444,
      };
      color = qColorHex[this.quality] ?? 0xffffff;
      // 高品質裝備停留時間更長，避免玩家來不及撿取
      this.lifeMs = this.quality === 'mythic' || this.quality === 'legendary' ? 75000 : 50000;
    }

    const coreRadius = this.quality === 'mythic' ? 0.52 : this.quality ? 0.44 : 0.36;
    this.coreMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(coreRadius, 0),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: this.quality === 'mythic' ? 1.35 : 0.72,
        roughness: 0.2,
        metalness: 0.35,
      }),
    );
    this.coreMesh.castShadow = true;
    this.coreMesh.position.y = 0.6;
    this.group.add(this.coreMesh);

    // 史詩（紫）、傳說（金）、神話（紅）3D 沖天光柱
    const beamColor = this.quality ? EQUIP_QUALITY_META[this.quality]?.beamColor : undefined;
    if (beamColor !== undefined) {
      const isMythic = this.quality === 'mythic';
      const isLegend = this.quality === 'legendary';
      const beamHeight = isMythic ? 12.5 : isLegend ? 8.6 : 5.8;
      const beamRadius = isMythic ? 0.48 : isLegend ? 0.36 : 0.26;

      this.beamMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(beamRadius * 0.45, beamRadius, beamHeight, 14, 1, true),
        new THREE.MeshBasicMaterial({
          color: beamColor,
          transparent: true,
          opacity: isMythic ? 0.5 : isLegend ? 0.38 : 0.3,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      this.beamMesh.position.y = beamHeight * 0.5;
      this.group.add(this.beamMesh);

      const ringGeo = new THREE.RingGeometry(
        isMythic ? 0.85 : 0.65,
        isMythic ? 1.25 : 0.92,
        24,
      );
      ringGeo.rotateX(-Math.PI / 2);
      this.ringMesh = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          color: beamColor,
          transparent: true,
          opacity: isMythic ? 0.9 : 0.72,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      this.ringMesh.position.y = 0.08;
      this.group.add(this.ringMesh);
    }

    this.group.position.copy(logicToWorld3D(this.x, this.y, 0));
    this.scene.add(this.group);
  }

  update(deltaMs: number, playerX: number, playerY: number): boolean {
    if (this.collected) return false;
    this.lifeMs -= deltaMs;
    if (this.lifeMs <= 0) {
      this.dispose();
      return false;
    }

    const dt = deltaMs / 1000;
    this.phase += dt * 4;
    const dx = playerX - this.x;
    const dy = playerY - this.y;
    const dist = Math.hypot(dx, dy);

    if (dist <= 34) {
      this.collected = true;
      this.dispose();
      return true;
    }

    const pullRadius = this.quality ? 165 : 115;
    if (dist <= pullRadius) {
      const pullSpeed = this.quality ? 360 : 290;
      this.x += (dx / dist) * pullSpeed * dt;
      this.y += (dy / dist) * pullSpeed * dt;
    }

    this.group.position.copy(logicToWorld3D(this.x, this.y, 0));
    this.coreMesh.position.y = 0.6 + Math.sin(this.phase) * 0.16;
    this.coreMesh.rotation.y += dt * 3.2;
    if (this.beamMesh) {
      const mat = this.beamMesh.material as THREE.MeshBasicMaterial;
      const baseOp = this.quality === 'mythic' ? 0.48 : this.quality === 'legendary' ? 0.36 : 0.28;
      mat.opacity = baseOp + Math.sin(this.phase * 1.4) * 0.1;
    }
    if (this.ringMesh) {
      this.ringMesh.rotation.z += dt * 2.2;
    }
    return false;
  }

  dispose(): void {
    this.collected = true;
    this.scene.remove(this.group);
    disposeObject3D(this.group);
  }
}
