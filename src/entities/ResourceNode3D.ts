import * as THREE from 'three';
import { getTerrainHeight, WORLD_SCALE } from '../engine3d/CoordUtils';
import { disposeObject3D } from '../engine3d/DisposeUtils';
import { MineableTarget } from '../systems/MiningSystem';
import { OreItemId } from '../types/game';

const ORE_VISUALS: Record<
  OreItemId,
  { label: string; baseRock: number; crystal: number; emissive: number; ring: number }
> = {
  iron_ore: {
    label: '晶光鐵礦脈',
    baseRock: 0x575d66,
    crystal: 0x7dd3fc,
    emissive: 0x0284c7,
    ring: 0x38bdf8,
  },
  mithril_ore: {
    label: '秘銀礦脈',
    baseRock: 0x64748b,
    crystal: 0xe0f2fe,
    emissive: 0x38bdf8,
    ring: 0x7dd3fc,
  },
  dragon_crystal: {
    label: '龍晶礦脈',
    baseRock: 0x271923,
    crystal: 0xfb7185,
    emissive: 0xe11d48,
    ring: 0xf97316,
  },
};

/**
 * 野外立體發光礦脈（支援鐵礦／秘銀礦／龍晶礦脈，具採集耗盡與定時重生）
 */
export class ResourceNode3D implements MineableTarget {
  public readonly id: string;
  public readonly oreType: OreItemId;
  public readonly label: string;
  public readonly x: number;
  public readonly y: number;
  public readonly group = new THREE.Group();

  private available = true;
  private respawnTimerMs = 0;
  private readonly respawnMs = 14000;
  private crystalsGroup = new THREE.Group();
  private crystalMat: THREE.MeshStandardMaterial;
  private highlightRing: THREE.Mesh;
  private phase = Math.random() * Math.PI * 2;

  constructor(
    private readonly scene: THREE.Scene,
    id: string,
    x: number,
    y: number,
    oreType: OreItemId = 'iron_ore',
  ) {
    this.id = id;
    this.oreType = oreType;
    this.x = x;
    this.y = y;

    const vis = ORE_VISUALS[oreType];
    this.label = vis.label;

    const wy = getTerrainHeight(x, y);
    this.group.position.set(x * WORLD_SCALE, wy, y * WORLD_SCALE);

    const baseRock = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.95, 0),
      new THREE.MeshStandardMaterial({ color: vis.baseRock, roughness: 0.92 }),
    );
    baseRock.scale.set(1.2, 0.55, 1.1);
    baseRock.position.y = 0.25;
    baseRock.castShadow = true;
    baseRock.receiveShadow = true;
    this.group.add(baseRock);

    this.crystalMat = new THREE.MeshStandardMaterial({
      color: vis.crystal,
      emissive: vis.emissive,
      emissiveIntensity: oreType === 'dragon_crystal' ? 1.0 : 0.78,
      roughness: 0.18,
      metalness: 0.55,
    });

    const shardGeo = new THREE.OctahedronGeometry(0.38, 0);
    const shards: Array<[number, number, number, number, number, number]> = [
      [0, 0.92, 0, 1.1, 1.9, 0.1],
      [-0.48, 0.74, 0.26, 0.8, 1.45, -0.35],
      [0.46, 0.76, -0.22, 0.85, 1.55, 0.38],
      [0.12, 0.66, 0.48, 0.7, 1.25, 0.28],
    ];
    for (const [cx, cy, cz, sx, sy, tilt] of shards) {
      const shard = new THREE.Mesh(shardGeo, this.crystalMat);
      shard.scale.set(sx, sy, sx);
      shard.position.set(cx, cy, cz);
      shard.rotation.set(tilt, cx * 2, -tilt);
      shard.castShadow = true;
      this.crystalsGroup.add(shard);
    }
    this.group.add(this.crystalsGroup);

    const ringGeo = new THREE.RingGeometry(1.15, 1.45, 28);
    ringGeo.rotateX(-Math.PI / 2);
    this.highlightRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: vis.ring,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.highlightRing.position.y = 0.08;
    this.highlightRing.visible = false;
    this.group.add(this.highlightRing);

    this.scene.add(this.group);
  }

  isAvailable(): boolean {
    return this.available;
  }

  getRespawnRemainingSec(): number {
    return Math.ceil(this.respawnTimerMs / 1000);
  }

  deplete(): void {
    this.available = false;
    this.respawnTimerMs = this.respawnMs;
    this.crystalsGroup.visible = false;
    this.highlightRing.visible = false;
  }

  setHighlight(active: boolean): void {
    this.highlightRing.visible = active && this.available;
  }

  getHeadWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.group.position.x, this.group.position.y + 1.9, this.group.position.z);
  }

  update(deltaMs: number): void {
    this.phase += deltaMs * 0.004;
    if (!this.available) {
      this.respawnTimerMs -= deltaMs;
      if (this.respawnTimerMs <= 0) {
        this.available = true;
        this.crystalsGroup.visible = true;
      }
      return;
    }

    const baseEm = this.oreType === 'dragon_crystal' ? 0.92 : 0.68;
    this.crystalMat.emissiveIntensity = baseEm + Math.sin(this.phase) * 0.28;
    if (this.highlightRing.visible) {
      this.highlightRing.rotation.z += deltaMs * 0.002;
    }
  }

  dispose(): void {
    this.scene.remove(this.group);
    disposeObject3D(this.group);
  }
}
