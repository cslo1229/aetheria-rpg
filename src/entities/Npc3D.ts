import * as THREE from 'three';
import { NpcPlacement } from '../config/mapConfig';
import { CharacterModel3D } from '../engine3d/CharacterModel3D';
import { NpcId } from '../types/game';

export class Npc3D {
  public readonly id: NpcId;
  public readonly name: string;
  public readonly title: string;
  public readonly x: number;
  public readonly y: number;
  public readonly model: CharacterModel3D;

  private highlightRing: THREE.Mesh;

  constructor(
    private readonly scene: THREE.Scene,
    placement: NpcPlacement,
  ) {
    this.id = placement.id;
    this.name = placement.name;
    this.title = placement.title;
    this.x = placement.x;
    this.y = placement.y;

    this.model = new CharacterModel3D({ type: 'npc', npcId: placement.id });

    const ringGeo = new THREE.RingGeometry(0.95, 1.25, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const ringColor =
      placement.id === 'healer'
        ? 0x2dd4bf
        : placement.id === 'merchant'
          ? 0xf472b6
          : placement.id === 'glory_monument'
            ? 0xf59e0b
            : placement.id === 'shared_stash'
              ? 0x38bdf8
              : placement.id === 'class_mentor'
                ? 0xfde047
                : 0xfacc15;
    this.highlightRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: ringColor,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.highlightRing.position.y = 0.08;
    this.highlightRing.visible = false;
    this.model.group.add(this.highlightRing);

    this.scene.add(this.model.group);
    this.model.syncTransform(this.x, this.y, Math.PI / 2, 0);
  }

  getPromptLabel(): string {
    if (this.id === 'healer') return '與治療師對話（免費回滿 HP/MP）';
    if (this.id === 'merchant') return '與雜貨防具商交易（買藥水／頭盔披甲飾品）';
    if (this.id === 'glory_monument') return '瞻仰榮耀石碑（查看全服三榜排行榜）';
    if (this.id === 'shared_stash') return '開啟帳號共用倉庫（跨角色互通 24 格）';
    if (this.id === 'class_mentor') return '與轉職導師對話（Lv.20 二轉職業晉升殿堂）';
    return '與鐵匠對話（鍛造／強化／詞條洗鍊）';
  }

  setHighlight(active: boolean): void {
    this.highlightRing.visible = active;
  }

  update(deltaMs: number, _cameraYaw: number): void {
    if (this.highlightRing.visible) {
      this.highlightRing.rotation.z += deltaMs * 0.0025;
    }
    this.model.syncTransform(this.x, this.y, Math.PI / 2, deltaMs, { isMoving: false });
  }

  dispose(): void {
    this.scene.remove(this.model.group);
    this.model.dispose();
    this.highlightRing.geometry.dispose();
    (this.highlightRing.material as THREE.Material).dispose();
  }
}
