import * as THREE from 'three';
import { PortalPlacement } from '../config/mapConfig';
import { getTerrainHeight, WORLD_SCALE } from '../engine3d/CoordUtils';
import { disposeObject3D } from '../engine3d/DisposeUtils';

/**
 * 3D 世界傳送陣實體（Portal3D）：
 * - 雙層反向旋轉青光魔法陣 + 半透明垂直光柱 + 漂浮稜晶
 * - 玩家靠近時顯示高亮外環並可開啟「世界傳送門」視窗
 */
export class Portal3D {
  public readonly placement: PortalPlacement;
  public readonly x: number;
  public readonly y: number;
  public readonly group = new THREE.Group();

  private outerRing: THREE.Mesh;
  private innerRing: THREE.Mesh;
  private beam: THREE.Mesh;
  private crystal: THREE.Mesh;
  private highlightRing: THREE.Mesh;
  private phase = Math.random() * Math.PI * 2;

  constructor(
    private readonly scene: THREE.Scene,
    placement: PortalPlacement,
  ) {
    this.placement = placement;
    this.x = placement.x;
    this.y = placement.y;

    const wy = getTerrainHeight(this.x, this.y);
    this.group.position.set(this.x * WORLD_SCALE, wy, this.y * WORLD_SCALE);

    // 石造傳送基座
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(1.7, 2.0, 0.24, 16),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.72, metalness: 0.25 }),
    );
    base.position.y = 0.12;
    base.receiveShadow = true;
    this.group.add(base);

    const isTower = placement.theme === 'tower';
    const outerColor = isTower ? 0xa855f7 : 0x22d3ee;
    const innerColor = isTower ? 0xe9d5ff : 0xa5f3fc;
    const beamColor = isTower ? 0x9333ea : 0x06b6d4;
    const crystalColor = isTower ? 0xd8b4fe : 0x67e8f9;

    // 外層發光魔法陣
    const outerGeo = new THREE.RingGeometry(1.3, 1.65, 32);
    outerGeo.rotateX(-Math.PI / 2);
    this.outerRing = new THREE.Mesh(
      outerGeo,
      new THREE.MeshBasicMaterial({
        color: outerColor,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.outerRing.position.y = 0.27;
    this.group.add(this.outerRing);

    // 內層星芒六角環
    const innerGeo = new THREE.RingGeometry(0.65, 0.95, 6);
    innerGeo.rotateX(-Math.PI / 2);
    this.innerRing = new THREE.Mesh(
      innerGeo,
      new THREE.MeshBasicMaterial({
        color: innerColor,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.innerRing.position.y = 0.29;
    this.group.add(this.innerRing);

    // 半透明垂直傳送光柱
    this.beam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.32, isTower ? 6.2 : 4.6, 20, 1, true),
      new THREE.MeshBasicMaterial({
        color: beamColor,
        transparent: true,
        opacity: isTower ? 0.28 : 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.beam.position.y = isTower ? 3.2 : 2.4;
    this.group.add(this.beam);

    // 中央浮動傳送水晶
    this.crystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(isTower ? 0.5 : 0.42, 0),
      new THREE.MeshStandardMaterial({
        color: crystalColor,
        emissive: beamColor,
        emissiveIntensity: 1.25,
        roughness: 0.15,
        metalness: 0.4,
      }),
    );
    this.crystal.position.y = 2.1;
    this.group.add(this.crystal);

    // 靠近互動高亮外環
    const hlGeo = new THREE.RingGeometry(1.9, 2.25, 32);
    hlGeo.rotateX(-Math.PI / 2);
    this.highlightRing = new THREE.Mesh(
      hlGeo,
      new THREE.MeshBasicMaterial({
        color: 0xfde047,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.highlightRing.position.y = 0.16;
    this.highlightRing.visible = false;
    this.group.add(this.highlightRing);

    this.scene.add(this.group);
  }

  setHighlight(active: boolean): void {
    this.highlightRing.visible = active;
  }

  getHeadWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.group.position.x, this.group.position.y + 3.4, this.group.position.z);
  }

  update(deltaMs: number): void {
    const dt = deltaMs / 1000;
    this.phase += dt * 2.6;
    this.outerRing.rotation.z += dt * 0.9;
    this.innerRing.rotation.z -= dt * 1.6;
    this.crystal.rotation.y += dt * 2.2;
    this.crystal.position.y = 2.1 + Math.sin(this.phase) * 0.28;
    const mat = this.beam.material as THREE.MeshBasicMaterial;
    mat.opacity = 0.18 + Math.sin(this.phase * 1.3) * 0.07;
    if (this.highlightRing.visible) {
      this.highlightRing.rotation.z -= dt * 1.4;
    }
  }

  dispose(): void {
    this.scene.remove(this.group);
    disposeObject3D(this.group);
  }
}
