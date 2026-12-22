import * as THREE from 'three';
import { logicToWorld3D } from '../engine3d/CoordUtils';
import { ItemId } from '../types/game';

/**
 * 地面旋轉漂浮的 3D 掉落物光晶（紅水／藍水／鐵礦石），靠近自動磁吸拾取
 */
export class LootDrop3D {
  public readonly itemId: ItemId;
  public readonly quantity: number;
  public readonly mesh: THREE.Mesh;
  public x: number;
  public y: number;
  public collected = false;

  private lifeMs = 26000;
  private phase = Math.random() * Math.PI * 2;

  constructor(
    private readonly scene: THREE.Scene,
    x: number,
    y: number,
    itemId: ItemId,
    quantity: number,
  ) {
    this.itemId = itemId;
    this.quantity = quantity;
    this.x = x + (Math.random() - 0.5) * 32;
    this.y = y + (Math.random() - 0.5) * 32;

    const color =
      itemId === 'hp_potion' ? 0xef4444 : itemId === 'mp_potion' ? 0x3b82f6 : 0x7dd3fc;

    this.mesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.36, 0),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.65,
        roughness: 0.25,
      }),
    );
    this.mesh.castShadow = true;
    this.mesh.position.copy(logicToWorld3D(this.x, this.y, 0.55));
    this.scene.add(this.mesh);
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

    if (dist <= 30) {
      this.collected = true;
      this.dispose();
      return true;
    }

    if (dist <= 110) {
      const pullSpeed = 290;
      this.x += (dx / dist) * pullSpeed * dt;
      this.y += (dy / dist) * pullSpeed * dt;
    }

    this.mesh.position.copy(logicToWorld3D(this.x, this.y, 0.55 + Math.sin(this.phase) * 0.14));
    this.mesh.rotation.y += dt * 3;
    return false;
  }

  dispose(): void {
    this.collected = true;
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
