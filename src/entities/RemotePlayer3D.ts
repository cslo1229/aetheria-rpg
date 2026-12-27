import * as THREE from 'three';
import { CharacterModel3D } from '../engine3d/CharacterModel3D';
import { wrapAngle } from '../engine3d/CoordUtils';
import {
  AdvancedClassId,
  ClassId,
  GearId,
  GearSlot,
  Gender,
  MountId,
  NetworkPlayerState,
  PetId,
} from '../types/game';
import { Pet3D } from './Pet3D';

/**
 * 遠端同圖玩家 3D 實體（RemotePlayer3D）：
 * - 直接重用 CharacterModel3D 渲染 5 職業 × 男女 × 二轉 10 進階職業 3D 模型、披風、防具發光與騎乘坐騎
 * - 同步渲染遠端玩家的 3D 跟隨寵物，離開時自動釋放資源
 */
export class RemotePlayer3D {
  public readonly uid: string;
  public name: string;
  public classId: ClassId;
  public advancedClassId: AdvancedClassId | null = null;
  public isAwakened = false;
  public gender: Gender;
  public level: number;
  public hp: number;
  public maxHp: number;
  public equippedGear: Record<GearSlot, GearId | null>;

  public x: number;
  public y: number;
  public facingAngle: number;
  public model: CharacterModel3D;
  public isPartyMember = false;
  public guildName: string | null = null;
  public guildTag: string | null = null;
  public guildColor: string | null = null;
  public equippedPetId: PetId | null = null;
  public activeMountId: MountId | null = null;
  public pet: Pet3D | null = null;

  private targetX: number;
  private targetY: number;
  private targetRotY: number;
  private remoteIsMoving = false;
  private walkPhase = Math.random() * Math.PI * 2;
  private swingTimerMs = 0;
  private lastGearKey = '';
  private allyRing: THREE.Mesh;

  constructor(
    private readonly scene: THREE.Scene,
    initial: NetworkPlayerState,
  ) {
    this.uid = initial.uid;
    this.name = initial.name;
    this.classId = initial.classId;
    this.advancedClassId = initial.advancedClassId ?? null;
    this.isAwakened = Boolean(this.advancedClassId && initial.isAwakened);
    this.gender = initial.gender;
    this.level = initial.level;
    this.hp = initial.hp;
    this.maxHp = Math.max(1, initial.maxHp);
    this.guildName = initial.guildName?.trim() || null;
    this.guildTag = initial.guildTag?.trim() || null;
    this.guildColor = initial.guildColor?.trim() || null;
    this.equippedGear = {
      helm: initial.equippedGear?.helm ?? null,
      armor: initial.equippedGear?.armor ?? null,
      accessory: initial.equippedGear?.accessory ?? null,
    };

    this.x = initial.x;
    this.y = initial.y;
    this.targetX = initial.x;
    this.targetY = initial.y;
    this.facingAngle = initial.rotY ?? Math.PI / 2;
    this.targetRotY = this.facingAngle;
    this.remoteIsMoving = Boolean(initial.isMoving);

    const ringGeo = new THREE.RingGeometry(0.78, 0.98, 24);
    ringGeo.rotateX(-Math.PI / 2);
    this.allyRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: 0x2dd4bf,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.allyRing.position.y = 0.06;

    this.model = this.createModel(this.classId, this.gender, this.advancedClassId, this.isAwakened);
    this.applyGearIfNeeded(this.equippedGear);
    this.syncMountVisual(initial.activeMountId ?? null);
    this.syncPetVisual(initial.equippedPetId ?? null);
    this.model.syncTransform(this.x, this.y, this.facingAngle, 16);
  }

  setPartyMember(isParty: boolean): void {
    if (this.isPartyMember === isParty) return;
    this.isPartyMember = isParty;
    const mat = this.allyRing.material as THREE.MeshBasicMaterial;
    mat.color.setHex(isParty ? 0x10b981 : 0x2dd4bf);
    mat.opacity = isParty ? 0.72 : 0.45;
  }

  private createModel(
    classId: ClassId,
    gender: Gender,
    advancedClassId: AdvancedClassId | null,
    isAwakened = false,
  ): CharacterModel3D {
    const m = new CharacterModel3D({
      type: 'player',
      classId,
      gender,
      advancedClassId,
      isAwakened,
    });
    m.group.add(this.allyRing);
    this.scene.add(m.group);
    return m;
  }

  private applyGearIfNeeded(gear: Record<GearSlot, GearId | null>): void {
    const key = `${gear.helm ?? ''}|${gear.armor ?? ''}|${gear.accessory ?? ''}`;
    if (key === this.lastGearKey) return;
    this.lastGearKey = key;
    this.model.applyGearVisuals(gear);
  }

  private syncMountVisual(nextMountId: MountId | null): void {
    if (this.activeMountId === nextMountId) return;
    this.activeMountId = nextMountId;
    this.model.setActiveMount(nextMountId);
  }

  private syncPetVisual(nextPetId: PetId | null): void {
    if (this.equippedPetId === nextPetId) return;
    this.equippedPetId = nextPetId;
    if (this.pet) {
      this.pet.dispose();
      this.pet = null;
    }
    if (nextPetId) {
      this.pet = new Pet3D(this.scene, nextPetId, this.x - 42, this.y + 30);
    }
  }

  applyNetworkState(state: NetworkPlayerState): void {
    this.name = state.name || '冒險者';
    this.level = Math.max(1, Math.floor(state.level || 1));
    this.hp = Math.max(0, Math.round(state.hp || 0));
    this.maxHp = Math.max(1, Math.round(state.maxHp || 100));
    this.guildName = state.guildName?.trim() || null;
    this.guildTag = state.guildTag?.trim() || null;
    this.guildColor = state.guildColor?.trim() || null;
    this.targetX = state.x;
    this.targetY = state.y;
    this.targetRotY = state.rotY ?? this.targetRotY;
    this.remoteIsMoving = Boolean(state.isMoving);

    // 若遠端玩家剛傳送或位置差距過大，直接貼合避免長距離滑行
    if (Math.hypot(this.targetX - this.x, this.targetY - this.y) > 460) {
      this.x = this.targetX;
      this.y = this.targetY;
      this.facingAngle = this.targetRotY;
      this.pet?.teleportNear(this.x, this.y);
    }

    const nextGear: Record<GearSlot, GearId | null> = {
      helm: state.equippedGear?.helm ?? null,
      armor: state.equippedGear?.armor ?? null,
      accessory: state.equippedGear?.accessory ?? null,
    };
    const nextAdv: AdvancedClassId | null = state.advancedClassId ?? null;
    const nextAwakened = Boolean(nextAdv && state.isAwakened);
    const nextMount: MountId | null = state.activeMountId ?? null;
    const nextPet: PetId | null = state.equippedPetId ?? null;

    if (state.classId !== this.classId || state.gender !== this.gender) {
      this.classId = state.classId;
      this.gender = state.gender;
      this.advancedClassId = nextAdv;
      this.isAwakened = nextAwakened;
      this.model.group.remove(this.allyRing);
      this.scene.remove(this.model.group);
      this.model.dispose();
      this.lastGearKey = '';
      this.model = this.createModel(this.classId, this.gender, this.advancedClassId, this.isAwakened);
      this.activeMountId = null;
    } else if (nextAdv !== this.advancedClassId || nextAwakened !== this.isAwakened) {
      this.advancedClassId = nextAdv;
      this.isAwakened = nextAwakened;
      this.model.applyAdvancedClassVisuals(nextAdv);
      this.model.applyAwakenedVisuals(nextAdv, nextAwakened);
    }

    this.equippedGear = nextGear;
    this.applyGearIfNeeded(nextGear);
    this.syncMountVisual(nextMount);
    this.syncPetVisual(nextPet);
  }

  triggerAttackSwing(): void {
    this.swingTimerMs = this.classId === 'archer' ? 360 : 220;
  }

  update(deltaMs: number): void {
    const dt = deltaMs / 1000;
    const lerpAlpha = Math.min(1, dt * 11);

    const prevX = this.x;
    const prevY = this.y;
    this.x += (this.targetX - this.x) * lerpAlpha;
    this.y += (this.targetY - this.y) * lerpAlpha;

    const angleDiff = wrapAngle(this.targetRotY - this.facingAngle);
    this.facingAngle = wrapAngle(this.facingAngle + angleDiff * Math.min(1, dt * 13));

    const movedDist = Math.hypot(this.x - prevX, this.y - prevY);
    const isMoving = this.remoteIsMoving || movedDist > 0.35;
    if (isMoving) {
      this.walkPhase += deltaMs * 0.016;
    }

    let attackPunch = 0;
    if (this.swingTimerMs > 0) {
      const total = this.classId === 'archer' ? 360 : 220;
      this.swingTimerMs = Math.max(0, this.swingTimerMs - deltaMs);
      const progress = 1 - this.swingTimerMs / total;
      if (this.classId === 'archer') {
        if (progress < 0.4) attackPunch = progress / 0.4;
        else if (progress < 0.72) attackPunch = 1;
        else attackPunch = Math.max(0, 1 - (progress - 0.72) / 0.28);
      } else {
        attackPunch = Math.sin(progress * Math.PI);
      }
    }

    this.model.syncTransform(this.x, this.y, this.facingAngle, deltaMs, {
      isMoving,
      walkPhase: this.walkPhase,
      attackPunch,
    });
    if (this.pet) {
      this.pet.update(deltaMs, this.x, this.y, this.facingAngle);
    }
  }

  dispose(): void {
    if (this.pet) {
      this.pet.dispose();
      this.pet = null;
    }
    this.model.group.remove(this.allyRing);
    this.allyRing.geometry.dispose();
    (this.allyRing.material as THREE.Material).dispose();
    this.scene.remove(this.model.group);
    this.model.dispose();
  }
}
