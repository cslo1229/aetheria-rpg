import * as THREE from 'three';
import { ADVANCED_CLASS_CONFIGS } from '../config/classes';
import { GEAR_CONFIGS } from '../config/gear';
import { MOUNT_CONFIGS } from '../config/petsAndMounts';
import { AdvancedClassId, ClassId, GearId, GearSlot, Gender, MonsterId, MountId, NpcId } from '../types/game';
import { getTerrainHeight, WORLD_SCALE } from './CoordUtils';
import { disposeObject3D } from './DisposeUtils';
import {
  ModelRegistry,
  MONSTER_MODELS,
  PLAYER_CLASS_MODELS,
  PLAYER_WEAPON_MODEL_OVERRIDES,
} from './ModelRegistry';

export type CharacterModelKind =
  | {
      type: 'player';
      classId: ClassId;
      gender: Gender;
      advancedClassId?: AdvancedClassId | null;
      isAwakened?: boolean;
    }
  | { type: 'npc'; npcId: NpcId }
  | { type: 'monster'; monsterId: MonsterId };

interface ManagedMaterial {
  mat: THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  baseEmissive: THREE.Color;
  baseEmissiveIntensity: number;
  baseOpacity: number;
}

interface RigBoneBinding {
  bone: THREE.Object3D;
  baseQuat: THREE.Quaternion;
}

interface ExternalRigBindings {
  upperLegL: RigBoneBinding | null;
  upperLegR: RigBoneBinding | null;
  upperArmL: RigBoneBinding | null;
  upperArmR: RigBoneBinding | null;
  lowerArmL: RigBoneBinding | null;
  lowerArmR: RigBoneBinding | null;
  spine: RigBoneBinding | null;
  chest: RigBoneBinding | null;
  head: RigBoneBinding | null;
  handSlotL: THREE.Object3D | null;
  handSlotR: THREE.Object3D | null;
}

type ClipSlot = 'idle' | 'walk' | 'attack' | 'hit' | 'death';

const _tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _tmpQuat = new THREE.Quaternion();

/**
 * 全 3D 關節奇幻角色模型（CharacterModel3D）：
 * - 5 大職業玩家支援 KayKit Adventurers .glb 外部模型非同步載入與骨架克隆（載入中或失敗優雅降級至程序化 3D 模型）
 * - 自動偵測 handslot.l / handslot.r 骨骼掛載職業武器，並為弓箭手實作拉弓射箭＋弓弦發光動畫
 * - Lv.20 二轉 10 進階職業專屬 3D 頭飾／披風／肩甲／背飾／進階武器與地面旋轉魔法陣光環
 * - 動態披風與頭飾／披甲／飾品 3D 冰霜／烈焰發光外觀、祭司專屬聖光環
 * - 治療師／鐵匠／雜貨商／轉職導師 3D NPC
 * - 全 11 種怪物與 3 大世界魔王（古墓骸骨魔王、寒冰魔龍、深淵炎龍）
 */
export class CharacterModel3D {
  public readonly group = new THREE.Group();
  public readonly bodyGroup = new THREE.Group();
  public readonly shadowMesh: THREE.Mesh;
  public readonly baseHeight: number;

  private leftLegPivot: THREE.Group | null = null;
  private rightLegPivot: THREE.Group | null = null;
  private leftArmPivot: THREE.Group | null = null;
  private rightArmPivot: THREE.Group | null = null;
  private headGroup: THREE.Group | null = null;
  private haloMesh: THREE.Mesh | null = null;
  private slimeDome: THREE.Mesh | null = null;

  private capePivot: THREE.Group | null = null;
  private capeMat: THREE.MeshStandardMaterial | null = null;
  private gearCrownMesh: THREE.Mesh | null = null;
  private gearOrbMesh: THREE.Mesh | null = null;
  private wolfLegs: THREE.Group[] = [];
  private dragonWings: Array<{ pivot: THREE.Group; side: -1 | 1 }> = [];
  private bossAuraRing: THREE.Mesh | null = null;
  private isFloatingBoss = false;

  // 外部 .glb 角色模型、武器掛載與動畫控制
  private playerClassId: ClassId | null = null;
  private playerGender: Gender = 'male';
  private advancedClassId: AdvancedClassId | null = null;
  private isAwakened = false;
  private loadedModelUrl: string | null = null;
  private loadSeq = 0;
  private proceduralPlayerChildren: THREE.Object3D[] = [];
  private externalModelGroup: THREE.Group | null = null;
  private priestFeetRing: THREE.Mesh | null = null;
  private femaleHairPivot: THREE.Group | null = null;
  private baseWeaponNodes: THREE.Object3D[] = [];
  private advancedVisualNodes: THREE.Object3D[] = [];
  private advancedSpinners: THREE.Object3D[] = [];
  private advancedAuraRing: THREE.Object3D | null = null;

  // Lv.50 三轉神話覺醒疊加 3D 光翼／神聖光輪、雙層流金星陣與上升星芒
  private awakenedGroup: THREE.Group | null = null;
  private awakenedWings: Array<{ pivot: THREE.Group; side: -1 | 1 }> = [];
  private awakenedHaloOuter: THREE.Object3D | null = null;
  private awakenedHaloInner: THREE.Object3D | null = null;
  private awakenedFootInner: THREE.Object3D | null = null;
  private awakenedFootOuter: THREE.Object3D | null = null;
  private awakenedSparks: Array<{
    mesh: THREE.Mesh;
    angle: number;
    radius: number;
    phase: number;
    speed: number;
  }> = [];

  private bowStringTop: THREE.Mesh | null = null;
  private bowStringBottom: THREE.Mesh | null = null;
  private bowArrowMesh: THREE.Group | null = null;
  private bowStringMat: THREE.MeshStandardMaterial | null = null;
  private baseBowRefs: {
    top: THREE.Mesh | null;
    bottom: THREE.Mesh | null;
    arrow: THREE.Group | null;
    mat: THREE.MeshStandardMaterial | null;
  } = { top: null, bottom: null, arrow: null, mat: null };
  private mixer: THREE.AnimationMixer | null = null;
  private clipActions: Partial<Record<ClipSlot, THREE.AnimationAction>> = {};
  private activeClipSlot: ClipSlot | null = null;
  private lastAttackPunch = 0;
  private rigBones: ExternalRigBindings | null = null;
  private disposed = false;

  // 3D 坐騎模型與動畫參考
  private activeMountId: MountId | null = null;
  private mountGroup: THREE.Group | null = null;
  private mountLegs: THREE.Group[] = [];
  private mountWings: Array<{ pivot: THREE.Group; side: -1 | 1 }> = [];
  private mountTail: THREE.Object3D | null = null;

  private managedMaterials: ManagedMaterial[] = [];
  private currentYaw = 0;
  private hitFlashTimerMs = 0;
  private hitShakeTimerMs = 0;
  private statusTintColor: number | null = null;
  private opacityMultiplier = 1;
  private idleTime = Math.random() * 10;
  private readyPromise: Promise<void> = Promise.resolve();

  public whenReady(): Promise<void> {
    return this.readyPromise;
  }

  constructor(kind: CharacterModelKind) {
    this.group.add(this.bodyGroup);

    let shadowR = 0.78;
    if (kind.type === 'player') {
      this.playerClassId = kind.classId;
      this.playerGender = kind.gender;
      this.advancedClassId = kind.advancedClassId ?? null;
      this.isAwakened = Boolean(this.advancedClassId && kind.isAwakened);
      this.baseHeight = 2.45;
      this.buildHumanoidPlayer(kind.classId, kind.gender);
      this.proceduralPlayerChildren = [...this.bodyGroup.children];
      if (this.isAwakened && this.advancedClassId) {
        this.rebuildAwakenedVisuals();
      }
      this.readyPromise = this.loadExternalPlayerModel(kind.classId, kind.gender, this.advancedClassId);
    } else if (kind.type === 'npc') {
      this.baseHeight = 2.4;
      this.buildNpc(kind.npcId);
    } else if (kind.monsterId === 'slime') {
      this.baseHeight = 1.55;
      shadowR = 0.92;
      this.buildSlime();
    } else if (kind.monsterId === 'wolf') {
      this.baseHeight = 1.65;
      shadowR = 0.96;
      this.buildWolf(false);
    } else if (kind.monsterId === 'ice_wolf') {
      this.baseHeight = 1.75;
      shadowR = 1.02;
      this.buildWolf(true);
    } else if (kind.monsterId === 'goblin') {
      this.baseHeight = 2.15;
      shadowR = 0.72;
      this.buildGoblin();
    } else if (kind.monsterId === 'frost_giant') {
      this.baseHeight = 3.15;
      shadowR = 1.18;
      this.buildFrostGiant();
    } else if (kind.monsterId === 'lava_lizard') {
      this.baseHeight = 2.35;
      shadowR = 0.92;
      this.buildLavaLizard();
    } else if (kind.monsterId === 'flame_golem') {
      this.baseHeight = 3.25;
      shadowR = 1.28;
      this.buildFlameGolem();
    } else if (kind.monsterId === 'boss_lich') {
      this.baseHeight = 3.65;
      shadowR = 1.45;
      this.isFloatingBoss = true;
      this.buildBossLich();
    } else if (kind.monsterId === 'boss_frost_dragon') {
      this.baseHeight = 4.4;
      shadowR = 2.1;
      this.isFloatingBoss = true;
      this.buildDragonBoss('frost');
    } else if (kind.monsterId === 'boss_flame_dragon') {
      this.baseHeight = 4.85;
      shadowR = 2.35;
      this.isFloatingBoss = true;
      this.buildDragonBoss('flame');
    } else {
      this.baseHeight = 2.35;
      shadowR = 0.72;
      this.buildSkeleton();
    }

    if (kind.type === 'monster') {
      this.proceduralPlayerChildren = [...this.bodyGroup.children];
      void this.loadExternalMonsterModel(kind.monsterId);
    }

    const shadowGeo = new THREE.CircleGeometry(shadowR, 22);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x0b101d,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });
    this.shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowMesh.position.y = 0.04;
    this.group.add(this.shadowMesh);
  }

  private makeMat(
    color: number,
    opts: { roughness?: number; metalness?: number; emissive?: number; emissiveIntensity?: number; opacity?: number } = {},
  ): THREE.MeshStandardMaterial {
    const opacity = opts.opacity ?? 1;
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: opts.roughness ?? 0.68,
      metalness: opts.metalness ?? 0.08,
      emissive: new THREE.Color(opts.emissive ?? 0x000000),
      emissiveIntensity: opts.emissiveIntensity ?? 0,
      transparent: opacity < 1,
      opacity,
    });
    this.managedMaterials.push({
      mat,
      baseColor: new THREE.Color(color),
      baseEmissive: new THREE.Color(opts.emissive ?? 0x000000),
      baseEmissiveIntensity: opts.emissiveIntensity ?? 0,
      baseOpacity: opacity,
    });
    return mat;
  }

  private addMesh(
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
    castShadow = true,
  ): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  private buildBaseHumanoidSkeleton(opts: {
    skinColor: number;
    tunicColor: number;
    trimColor: number;
    pantsColor: number;
    bootColor: number;
    isFemale: boolean;
    hasMask?: boolean;
  }): void {
    const skinMat = this.makeMat(opts.skinColor, { roughness: 0.62 });
    const tunicMat = this.makeMat(opts.tunicColor, { roughness: 0.58 });
    const trimMat = this.makeMat(opts.trimColor, { roughness: 0.42, metalness: 0.35 });
    const pantsMat = this.makeMat(opts.pantsColor, { roughness: 0.75 });
    const bootMat = this.makeMat(opts.bootColor, { roughness: 0.72 });
    const eyeMat = this.makeMat(0x16121f, { roughness: 0.25 });
    const shineMat = this.makeMat(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.45 });

    // --- 雙腿關節 ---
    this.leftLegPivot = new THREE.Group();
    this.leftLegPivot.position.set(-0.2, 0.7, 0);
    this.rightLegPivot = new THREE.Group();
    this.rightLegPivot.position.set(0.2, 0.7, 0);
    this.bodyGroup.add(this.leftLegPivot, this.rightLegPivot);

    for (const leg of [this.leftLegPivot, this.rightLegPivot]) {
      this.addMesh(leg, new THREE.CylinderGeometry(0.13, 0.12, 0.48, 8), pantsMat, 0, -0.24, 0);
      this.addMesh(leg, new THREE.BoxGeometry(0.24, 0.24, 0.32), bootMat, 0, -0.56, 0.04);
    }

    // --- 軀幹（男女剪裁區隔） ---
    const torsoW = opts.isFemale ? 0.62 : 0.72;
    this.addMesh(
      this.bodyGroup,
      new THREE.CylinderGeometry(torsoW * 0.44, opts.isFemale ? 0.28 : 0.34, 0.72, 10),
      tunicMat,
      0,
      1.04,
      0,
    );
    // 腰帶＋金扣
    this.addMesh(this.bodyGroup, new THREE.CylinderGeometry(0.35, 0.36, 0.12, 10), trimMat, 0, 0.76, 0);

    if (opts.isFemale) {
      // 女角色百褶裙擺
      this.addMesh(this.bodyGroup, new THREE.ConeGeometry(0.54, 0.56, 12, 1, false), tunicMat, 0, 0.56, 0);
      this.addMesh(
        this.bodyGroup,
        new THREE.TorusGeometry(0.46, 0.035, 6, 16),
        trimMat,
        0,
        0.34,
        0,
      ).rotation.x = Math.PI / 2;
    } else {
      // 男角色肩甲裝飾
      this.addMesh(this.bodyGroup, new THREE.SphereGeometry(0.18, 8, 8), trimMat, -0.44, 1.32, 0);
      this.addMesh(this.bodyGroup, new THREE.SphereGeometry(0.18, 8, 8), trimMat, 0.44, 1.32, 0);
    }

    // --- 雙臂關節 ---
    const armX = opts.isFemale ? 0.39 : 0.45;
    this.leftArmPivot = new THREE.Group();
    this.leftArmPivot.position.set(-armX, 1.3, 0);
    this.rightArmPivot = new THREE.Group();
    this.rightArmPivot.position.set(armX, 1.3, 0);
    this.bodyGroup.add(this.leftArmPivot, this.rightArmPivot);

    for (const arm of [this.leftArmPivot, this.rightArmPivot]) {
      this.addMesh(arm, new THREE.CylinderGeometry(0.11, 0.1, 0.48, 8), tunicMat, 0, -0.22, 0);
      this.addMesh(arm, new THREE.SphereGeometry(0.11, 8, 8), skinMat, 0, -0.48, 0);
    }

    // --- 頭部與五官（朝 +Z 方向為正面） ---
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 1.78, 0);
    this.bodyGroup.add(this.headGroup);

    this.addMesh(this.headGroup, new THREE.SphereGeometry(0.42, 16, 14), skinMat, 0, 0, 0);

    // 雙眼與高光
    for (const sx of [-0.15, 0.15]) {
      const eye = this.addMesh(
        this.headGroup,
        new THREE.SphereGeometry(0.062, 8, 8),
        eyeMat,
        sx,
        0.02,
        0.37,
        false,
      );
      eye.scale.set(0.9, opts.isFemale ? 1.25 : 1.05, 0.5);
      this.addMesh(
        this.headGroup,
        new THREE.SphereGeometry(0.024, 6, 6),
        shineMat,
        sx + 0.02,
        0.045,
        0.4,
        false,
      );
    }

    // 可愛腮紅（女角更明顯）
    if (opts.isFemale) {
      const blushMat = this.makeMat(0xfda4af, { roughness: 0.9 });
      for (const sx of [-0.24, 0.24]) {
        const b = this.addMesh(
          this.headGroup,
          new THREE.SphereGeometry(0.055, 6, 6),
          blushMat,
          sx,
          -0.06,
          0.35,
          false,
        );
        b.scale.set(1.2, 0.65, 0.35);
      }
    }

    if (opts.hasMask) {
      const maskMat = this.makeMat(0x111827, { roughness: 0.8 });
      const mask = this.addMesh(
        this.headGroup,
        new THREE.CylinderGeometry(0.39, 0.37, 0.24, 12),
        maskMat,
        0,
        -0.13,
        0.06,
      );
      mask.scale.set(1, 1, 1.08);
    }
  }

  private buildHumanoidPlayer(classId: ClassId, gender: Gender): void {
    const isFemale = gender === 'female';
    const palettes: Record<
      ClassId,
      { tunic: number; trim: number; pants: number; boot: number; hairM: number; hairF: number }
    > = {
      warrior: {
        tunic: isFemale ? 0xd92638 : 0xb92c24,
        trim: 0xfacc15,
        pants: 0x3b4252,
        boot: 0x5c361d,
        hairM: 0x3f2212,
        hairF: 0x7c2d12,
      },
      thief: {
        tunic: isFemale ? 0x312e81 : 0x1e293b,
        trim: 0x10b981,
        pants: 0x0f172a,
        boot: 0x1f2937,
        hairM: 0x111827,
        hairF: 0x1e1b4b,
      },
      archer: {
        tunic: isFemale ? 0x16a34a : 0x15803d,
        trim: 0xeab308,
        pants: 0x5c4028,
        boot: 0x452c1a,
        hairM: 0x6b3a1c,
        hairF: 0x92400e,
      },
      wizard: {
        tunic: isFemale ? 0x6d28d9 : 0x2563eb,
        trim: 0x93c5fd,
        pants: 0x1e3a8a,
        boot: 0x312e81,
        hairM: 0x1e293b,
        hairF: 0xc4b5fd,
      },
      priest: {
        tunic: isFemale ? 0xf9a8d4 : 0xf1f5f9,
        trim: 0xf59e0b,
        pants: 0xe2e8f0,
        boot: 0x92400e,
        hairM: 0x78350f,
        hairF: 0x5c3317,
      },
    };

    const p = palettes[classId];
    this.buildBaseHumanoidSkeleton({
      skinColor: 0xffe0bd,
      tunicColor: p.tunic,
      trimColor: p.trim,
      pantsColor: p.pants,
      bootColor: p.boot,
      isFemale,
      hasMask: classId === 'thief',
    });

    const hairMat = this.makeMat(isFemale ? p.hairF : p.hairM, { roughness: 0.65 });
    const trimMat = this.makeMat(p.trim, { roughness: 0.35, metalness: 0.45 });
    const steelMat = this.makeMat(0xdbeafe, { roughness: 0.25, metalness: 0.78 });
    const woodMat = this.makeMat(0x7c4a21, { roughness: 0.78 });

    // 基礎頭頂頭髮半球
    const hairCap = this.addMesh(
      this.headGroup!,
      new THREE.SphereGeometry(0.45, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
      hairMat,
      0,
      0.04,
      -0.02,
    );
    hairCap.rotation.x = -0.18;

    // 女角共用長髮或特色髮型，男角短髮／頭帶
    if (classId === 'warrior') {
      if (isFemale) {
        // 女戰士：高馬尾＋紅綢蝴蝶結＋金頭冠
        const pony = this.addMesh(this.headGroup!, new THREE.ConeGeometry(0.18, 0.68, 8), hairMat, 0, 0.08, -0.45);
        pony.rotation.x = -0.55;
        this.addMesh(this.headGroup!, new THREE.BoxGeometry(0.26, 0.1, 0.1), this.makeMat(0xef4444), 0, 0.24, -0.35);
        this.addMesh(this.headGroup!, new THREE.ConeGeometry(0.12, 0.16, 4), trimMat, 0, 0.42, 0.24);
      } else {
        // 男戰士：英氣紅巾頭帶
        const band = this.addMesh(
          this.headGroup!,
          new THREE.TorusGeometry(0.41, 0.055, 8, 18),
          this.makeMat(0xdc2626),
          0,
          0.18,
          0,
        );
        band.rotation.x = Math.PI / 2;
      }
      // 右手闊劍
      const sword = new THREE.Group();
      sword.position.set(0, -0.46, 0.12);
      sword.rotation.x = Math.PI * 0.42;
      this.addMesh(sword, new THREE.BoxGeometry(0.11, 1.05, 0.045), steelMat, 0, 0.56, 0);
      this.addMesh(sword, new THREE.BoxGeometry(0.36, 0.08, 0.1), trimMat, 0, 0.08, 0);
      this.addMesh(sword, new THREE.CylinderGeometry(0.045, 0.045, 0.24, 6), woodMat, 0, -0.06, 0);
      this.rightArmPivot!.add(sword);

      // 左手圓盾
      const shield = this.addMesh(
        this.leftArmPivot!,
        new THREE.CylinderGeometry(0.38, 0.38, 0.09, 14),
        this.makeMat(0x1d4ed8, { metalness: 0.45 }),
        -0.14,
        -0.36,
        0.18,
      );
      shield.rotation.z = Math.PI / 2;
      this.addMesh(shield, new THREE.TorusGeometry(0.36, 0.045, 6, 14), trimMat, 0, 0.04, 0).rotation.x =
        Math.PI / 2;
    } else if (classId === 'thief') {
      if (isFemale) {
        // 女盜賊：雙馬尾＋翡翠髮簪
        for (const sx of [-1, 1]) {
          const tail = this.addMesh(
            this.headGroup!,
            new THREE.ConeGeometry(0.13, 0.62, 8),
            hairMat,
            sx * 0.44,
            -0.02,
            -0.16,
          );
          tail.rotation.z = sx * 0.35;
          this.addMesh(this.headGroup!, new THREE.SphereGeometry(0.08, 8, 8), trimMat, sx * 0.36, 0.24, -0.1);
        }
      } else {
        // 男盜賊：翡翠忍巾
        this.addMesh(this.headGroup!, new THREE.TorusGeometry(0.41, 0.05, 8, 16), trimMat, 0, 0.18, 0).rotation.x =
          Math.PI / 2;
      }
      // 雙手淬毒雙匕首
      const daggerMat = this.makeMat(0x34d399, { emissive: 0x059669, emissiveIntensity: 0.45, metalness: 0.7 });
      for (const pivot of [this.rightArmPivot!, this.leftArmPivot!]) {
        const dg = this.addMesh(pivot, new THREE.ConeGeometry(0.075, 0.56, 4), daggerMat, 0, -0.5, 0.28);
        dg.rotation.x = Math.PI * 0.5;
      }
    } else if (classId === 'archer') {
      if (isFemale) {
        // 女弓手：側馬尾＋綠葉髮飾
        const sideTail = this.addMesh(
          this.headGroup!,
          new THREE.ConeGeometry(0.15, 0.58, 8),
          hairMat,
          0.42,
          -0.06,
          -0.15,
        );
        sideTail.rotation.z = 0.42;
        this.addMesh(this.headGroup!, new THREE.ConeGeometry(0.12, 0.24, 5), this.makeMat(0x4ade80), -0.26, 0.36, 0.14);
      } else {
        // 男弓手：綠色遊俠帽＋金羽
        const cap = this.addMesh(this.headGroup!, new THREE.ConeGeometry(0.42, 0.45, 8), this.makeMat(0x166534), 0, 0.38, -0.04);
        cap.rotation.x = -0.25;
        this.addMesh(this.headGroup!, new THREE.BoxGeometry(0.06, 0.32, 0.1), trimMat, 0.3, 0.44, 0.04);
      }
      // 左手長弓＋背後箭筒
      const bow = this.addMesh(
        this.leftArmPivot!,
        new THREE.TorusGeometry(0.5, 0.045, 6, 16, Math.PI * 1.15),
        woodMat,
        -0.06,
        -0.42,
        0.18,
      );
      bow.rotation.y = Math.PI / 2;
      bow.rotation.z = -Math.PI * 0.57;
      const quiver = this.addMesh(this.bodyGroup, new THREE.CylinderGeometry(0.11, 0.09, 0.58, 8), woodMat, -0.18, 1.18, -0.34);
      quiver.rotation.z = 0.28;
    } else if (classId === 'wizard') {
      if (isFemale) {
        // 女法師：銀紫長直髮＋星月小法師帽
        this.addMesh(this.headGroup!, new THREE.CylinderGeometry(0.36, 0.48, 0.78, 10), hairMat, 0, -0.22, -0.2);
        const hatBrim = this.addMesh(this.headGroup!, new THREE.CylinderGeometry(0.44, 0.48, 0.06, 12), this.makeMat(0x4c1d95), 0, 0.36, 0);
        hatBrim.rotation.z = -0.12;
        const hatTop = this.addMesh(this.headGroup!, new THREE.ConeGeometry(0.28, 0.54, 10), this.makeMat(0x6d28d9), 0.06, 0.62, 0);
        hatTop.rotation.z = -0.18;
      } else {
        // 男法師：經典尖頂大法師帽
        this.addMesh(this.headGroup!, new THREE.CylinderGeometry(0.64, 0.66, 0.07, 16), this.makeMat(0x1d4ed8), 0, 0.32, 0);
        const cone = this.addMesh(this.headGroup!, new THREE.ConeGeometry(0.38, 0.78, 12), this.makeMat(0x1e40af), 0, 0.68, -0.05);
        cone.rotation.x = -0.18;
        this.addMesh(this.headGroup!, new THREE.TorusGeometry(0.37, 0.045, 6, 16), trimMat, 0, 0.37, 0).rotation.x =
          Math.PI / 2;
      }
      // 右手星辰魔杖
      const staff = new THREE.Group();
      staff.position.set(0, -0.44, 0.16);
      staff.rotation.x = Math.PI * 0.16;
      this.addMesh(staff, new THREE.CylinderGeometry(0.045, 0.055, 1.55, 7), woodMat, 0, 0.42, 0);
      this.addMesh(
        staff,
        new THREE.OctahedronGeometry(0.21, 0),
        this.makeMat(0x60a5fa, { emissive: 0x3b82f6, emissiveIntensity: 0.9 }),
        0,
        1.26,
        0,
      );
      this.rightArmPivot!.add(staff);
    } else {
      // 祭司
      if (isFemale) {
        // 女祭司：可愛雙丸子頭＋粉金絲帶
        for (const sx of [-0.34, 0.34]) {
          this.addMesh(this.headGroup!, new THREE.SphereGeometry(0.18, 10, 10), hairMat, sx, 0.32, -0.04);
          this.addMesh(this.headGroup!, new THREE.TorusGeometry(0.16, 0.03, 6, 12), trimMat, sx, 0.28, -0.04);
        }
      } else {
        // 男祭司：聖光金冠箍
        this.addMesh(this.headGroup!, new THREE.TorusGeometry(0.41, 0.05, 8, 18), trimMat, 0, 0.24, 0).rotation.x =
          Math.PI / 2;
      }
      // 漂浮金色聖光天使環
      this.haloMesh = this.addMesh(
        this.headGroup!,
        new THREE.TorusGeometry(0.34, 0.035, 8, 22),
        this.makeMat(0xfef08a, { emissive: 0xfacc15, emissiveIntensity: 0.95 }),
        0,
        0.64,
        0,
        false,
      );
      this.haloMesh.rotation.x = Math.PI / 2;

      // 右手聖光權杖
      const staff = new THREE.Group();
      staff.position.set(0, -0.44, 0.16);
      staff.rotation.x = Math.PI * 0.14;
      this.addMesh(staff, new THREE.CylinderGeometry(0.045, 0.055, 1.5, 7), trimMat, 0, 0.42, 0);
      this.addMesh(
        staff,
        new THREE.TorusGeometry(0.18, 0.045, 6, 14),
        this.makeMat(0xfef08a, { emissive: 0xf59e0b, emissiveIntensity: 0.85 }),
        0,
        1.24,
        0,
      );
      this.rightArmPivot!.add(staff);
    }

    // 動態飄動冒險者披風（隨跑步擺動，穿戴披甲後自動變換光澤與色澤）
    this.capePivot = new THREE.Group();
    this.capePivot.position.set(0, 1.32, -0.28);
    this.capeMat = this.makeMat(p.tunic, { roughness: 0.62 });
    const capeGeo = new THREE.BoxGeometry(0.68, 0.82, 0.06);
    capeGeo.translate(0, -0.41, 0);
    this.addMesh(this.capePivot, capeGeo, this.capeMat, 0, 0, 0);
    this.bodyGroup.add(this.capePivot);

    // 頭飾裝備 3D 光環王冠（裝備頭盔時顯示）
    this.gearCrownMesh = this.addMesh(
      this.headGroup!,
      new THREE.TorusGeometry(0.36, 0.055, 8, 16),
      this.makeMat(0xfacc15, { emissive: 0xeab308, emissiveIntensity: 0.6, metalness: 0.65 }),
      0,
      0.46,
      0,
      false,
    );
    this.gearCrownMesh.rotation.x = Math.PI / 2;
    this.gearCrownMesh.visible = false;

    // 飾品裝備 3D 環繞浮空魔石（裝備飾品時顯示）
    this.gearOrbMesh = this.addMesh(
      this.group,
      new THREE.OctahedronGeometry(0.2, 0),
      this.makeMat(0x2dd4bf, { emissive: 0x14b8a6, emissiveIntensity: 0.95 }),
      0.95,
      1.6,
      0,
      false,
    );
    this.gearOrbMesh.visible = false;
  }

  applyGearVisuals(equippedGear: Record<GearSlot, GearId | null>): void {
    const helmId = equippedGear.helm;
    if (this.gearCrownMesh) {
      if (helmId && GEAR_CONFIGS[helmId]) {
        const g = GEAR_CONFIGS[helmId];
        const m = this.gearCrownMesh.material as THREE.MeshStandardMaterial;
        m.color.setHex(g.color);
        m.emissive.setHex(g.emissiveColor ?? g.color);
        m.emissiveIntensity =
          g.rarity === 'mythic' ? 1.45 : g.rarity === 'legendary' ? 1.15 : g.rarity === 'epic' ? 0.75 : 0.4;
        this.gearCrownMesh.scale.setScalar(
          g.rarity === 'mythic' ? 1.24 : g.rarity === 'legendary' ? 1.16 : 1,
        );
        this.gearCrownMesh.visible = true;
      } else {
        this.gearCrownMesh.visible = false;
      }
    }

    const armorId = equippedGear.armor;
    if (this.capeMat && armorId && GEAR_CONFIGS[armorId]) {
      const g = GEAR_CONFIGS[armorId];
      this.capeMat.color.setHex(g.color);
      this.capeMat.emissive.setHex(g.emissiveColor ?? g.color);
      this.capeMat.emissiveIntensity =
        g.rarity === 'mythic' ? 0.85 : g.rarity === 'legendary' ? 0.62 : g.rarity === 'epic' ? 0.36 : 0.12;
      const managed = this.managedMaterials.find((x) => x.mat === this.capeMat);
      if (managed) {
        managed.baseColor.setHex(g.color);
        managed.baseEmissive.setHex(g.emissiveColor ?? g.color);
        managed.baseEmissiveIntensity = this.capeMat.emissiveIntensity;
      }
    }

    const accId = equippedGear.accessory;
    if (this.gearOrbMesh) {
      if (accId && GEAR_CONFIGS[accId]) {
        const g = GEAR_CONFIGS[accId];
        const m = this.gearOrbMesh.material as THREE.MeshStandardMaterial;
        m.color.setHex(g.color);
        m.emissive.setHex(g.emissiveColor ?? g.color);
        m.emissiveIntensity = g.rarity === 'mythic' ? 1.65 : g.rarity === 'legendary' ? 1.35 : 0.95;
        this.gearOrbMesh.scale.setScalar(
          g.rarity === 'mythic' ? 1.42 : g.rarity === 'legendary' ? 1.3 : 1,
        );
        this.gearOrbMesh.visible = true;
      } else {
        this.gearOrbMesh.visible = false;
      }
    }
  }

  private buildNpc(npcId: NpcId): void {
    if (npcId === 'glory_monument') {
      const stoneMat = this.makeMat(0xd6d3d1, { roughness: 0.72, metalness: 0.15 });
      const goldMat = this.makeMat(0xf59e0b, {
        emissive: 0xd97706,
        emissiveIntensity: 0.55,
        metalness: 0.72,
        roughness: 0.25,
      });
      this.addMesh(this.bodyGroup, new THREE.CylinderGeometry(0.95, 1.15, 0.35, 8), stoneMat, 0, 0.175, 0);
      this.addMesh(this.bodyGroup, new THREE.BoxGeometry(0.92, 2.35, 0.52), stoneMat, 0, 1.45, 0);
      this.addMesh(this.bodyGroup, new THREE.BoxGeometry(0.72, 1.9, 0.56), goldMat, 0, 1.45, 0);
      this.addMesh(this.bodyGroup, new THREE.ConeGeometry(0.68, 0.75, 4), goldMat, 0, 2.95, 0).rotation.y =
        Math.PI / 4;
      this.haloMesh = this.addMesh(
        this.bodyGroup,
        new THREE.TorusGeometry(0.72, 0.06, 8, 20),
        this.makeMat(0xfde047, { emissive: 0xfacc15, emissiveIntensity: 1.0 }),
        0,
        2.75,
        0,
        false,
      );
      this.haloMesh.rotation.x = Math.PI / 2;
      return;
    }

    if (npcId === 'shared_stash') {
      const woodMat = this.makeMat(0x78350f, { roughness: 0.75 });
      const goldMat = this.makeMat(0xf59e0b, {
        emissive: 0xb45309,
        emissiveIntensity: 0.45,
        metalness: 0.78,
        roughness: 0.22,
      });
      const gemMat = this.makeMat(0x38bdf8, { emissive: 0x0284c7, emissiveIntensity: 1.1 });
      this.addMesh(this.bodyGroup, new THREE.BoxGeometry(1.38, 0.72, 0.92), woodMat, 0, 0.38, 0);
      this.addMesh(this.bodyGroup, new THREE.CylinderGeometry(0.46, 0.46, 1.38, 12, 1, false, 0, Math.PI), woodMat, 0, 0.74, 0).rotation.z =
        Math.PI / 2;
      this.addMesh(this.bodyGroup, new THREE.BoxGeometry(1.44, 0.14, 0.98), goldMat, 0, 0.72, 0);
      this.addMesh(this.bodyGroup, new THREE.BoxGeometry(0.22, 0.34, 0.14), goldMat, 0, 0.68, 0.48);
      this.addMesh(this.bodyGroup, new THREE.OctahedronGeometry(0.22, 0), gemMat, 0, 1.48, 0);
      return;
    }
    const isHealer = npcId === 'healer';
    const isMerchant = npcId === 'merchant';
    const isMentor = npcId === 'class_mentor';
    this.buildBaseHumanoidSkeleton({
      skinColor: isHealer || isMerchant || isMentor ? 0xffe2c2 : 0xf1c29b,
      tunicColor: isHealer ? 0x14b8a6 : isMerchant ? 0xe11d48 : isMentor ? 0xf8fafc : 0x78350f,
      trimColor: isHealer ? 0xfef08a : isMerchant ? 0xfacc15 : isMentor ? 0xf59e0b : 0xf97316,
      pantsColor: isHealer ? 0xf8fafc : isMerchant ? 0xfff1f2 : isMentor ? 0xfef3c7 : 0x292524,
      bootColor: isHealer ? 0x0f766e : isMerchant ? 0x881337 : isMentor ? 0xb45309 : 0x1c1917,
      isFemale: isHealer || isMerchant,
    });

    const hairMat = this.makeMat(
      isHealer ? 0xfbbf24 : isMerchant ? 0x7c2d12 : isMentor ? 0xe2e8f0 : 0x3b2a1e,
      { roughness: 0.65 },
    );
    const hairCap = this.addMesh(
      this.headGroup!,
      new THREE.SphereGeometry(0.45, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
      hairMat,
      0,
      0.04,
      -0.02,
    );
    hairCap.rotation.x = -0.18;

    if (isMentor) {
      // 轉職導師 瑟蘭：聖金王冠＋白金披風＋浮空雙聖光環＋太陽權杖
      const goldMat = this.makeMat(0xfacc15, {
        emissive: 0xd97706,
        emissiveIntensity: 0.45,
        metalness: 0.78,
        roughness: 0.22,
      });
      const holyMat = this.makeMat(0xfef08a, {
        emissive: 0xfacc15,
        emissiveIntensity: 1.15,
        roughness: 0.2,
      });
      const crown = this.addMesh(this.headGroup!, new THREE.TorusGeometry(0.42, 0.055, 8, 18), goldMat, 0, 0.26, 0);
      crown.rotation.x = Math.PI / 2;
      this.haloMesh = this.addMesh(
        this.headGroup!,
        new THREE.TorusGeometry(0.44, 0.042, 8, 24),
        holyMat,
        0,
        0.68,
        0,
        false,
      );
      this.haloMesh.rotation.x = Math.PI / 2;

      // 聖金披風
      const cape = this.addMesh(
        this.bodyGroup,
        new THREE.BoxGeometry(0.82, 0.96, 0.07),
        this.makeMat(0xfef3c7, { roughness: 0.45 }),
        0,
        0.88,
        -0.34,
      );
      cape.rotation.x = 0.14;

      // 右手太陽聖杖
      const staff = new THREE.Group();
      staff.position.set(0, -0.42, 0.16);
      staff.rotation.x = 0.18;
      this.addMesh(staff, new THREE.CylinderGeometry(0.045, 0.052, 1.72, 8), goldMat, 0, 0.5, 0);
      this.addMesh(staff, new THREE.TorusGeometry(0.22, 0.04, 8, 16), holyMat, 0, 1.4, 0, false);
      this.addMesh(staff, new THREE.OctahedronGeometry(0.14, 0), holyMat, 0, 1.4, 0, false);
      this.rightArmPivot!.add(staff);

      // 腳底淡金旋轉聖陣
      const feetGeo = new THREE.RingGeometry(0.72, 0.98, 28);
      feetGeo.rotateX(-Math.PI / 2);
      this.priestFeetRing = new THREE.Mesh(
        feetGeo,
        new THREE.MeshBasicMaterial({
          color: 0xfde047,
          transparent: true,
          opacity: 0.65,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      this.priestFeetRing.position.y = 0.06;
      this.group.add(this.priestFeetRing);
    } else if (isHealer) {
      this.addMesh(this.headGroup!, new THREE.CylinderGeometry(0.34, 0.46, 0.7, 10), hairMat, 0, -0.22, -0.2);
      this.haloMesh = this.addMesh(
        this.headGroup!,
        new THREE.TorusGeometry(0.32, 0.032, 8, 20),
        this.makeMat(0x5eead4, { emissive: 0x14b8a6, emissiveIntensity: 0.9 }),
        0,
        0.62,
        0,
        false,
      );
      this.haloMesh.rotation.x = Math.PI / 2;
      const wand = this.addMesh(
        this.rightArmPivot!,
        new THREE.CylinderGeometry(0.04, 0.04, 1.35, 6),
        this.makeMat(0xfef3c7),
        0,
        -0.1,
        0.16,
      );
      wand.rotation.x = 0.25;
      this.addMesh(
        wand,
        new THREE.OctahedronGeometry(0.18, 0),
        this.makeMat(0x2dd4bf, { emissive: 0x14b8a6, emissiveIntensity: 0.95 }),
        0,
        0.74,
        0,
      );
    } else if (isMerchant) {
      // 雜貨防具商瑪莎：紅金貝雷帽＋金色錢袋與藥水瓶
      const beret = this.addMesh(
        this.headGroup!,
        new THREE.CylinderGeometry(0.42, 0.36, 0.18, 12),
        this.makeMat(0xbe123c),
        0.04,
        0.38,
        0,
      );
      beret.rotation.z = -0.16;
      this.addMesh(
        this.rightArmPivot!,
        new THREE.SphereGeometry(0.22, 10, 10),
        this.makeMat(0xfacc15, { emissive: 0xca8a04, emissiveIntensity: 0.3 }),
        0,
        -0.52,
        0.18,
      );
      this.addMesh(
        this.leftArmPivot!,
        new THREE.CylinderGeometry(0.11, 0.14, 0.28, 8),
        this.makeMat(0xef4444, { emissive: 0xdc2626, emissiveIntensity: 0.45 }),
        0,
        -0.5,
        0.16,
      );
    } else {
      // 鐵匠巴隆：濃密鬍鬚＋大鐵鎚
      this.addMesh(this.headGroup!, new THREE.ConeGeometry(0.28, 0.36, 8), hairMat, 0, -0.26, 0.28).rotation.x =
        Math.PI;
      const hammer = new THREE.Group();
      hammer.position.set(0, -0.45, 0.14);
      hammer.rotation.x = Math.PI * 0.38;
      this.addMesh(hammer, new THREE.CylinderGeometry(0.05, 0.05, 0.92, 6), this.makeMat(0x6b3f1d), 0, 0.35, 0);
      this.addMesh(
        hammer,
        new THREE.BoxGeometry(0.46, 0.26, 0.26),
        this.makeMat(0x475569, { metalness: 0.72, roughness: 0.35 }),
        0,
        0.82,
        0,
      );
      this.rightArmPivot!.add(hammer);
    }
  }

  private buildSlime(): void {
    const gelMat = this.makeMat(0x38bdf8, {
      roughness: 0.16,
      metalness: 0.05,
      emissive: 0x0284c7,
      emissiveIntensity: 0.22,
      opacity: 0.86,
    });
    const domeGeo = new THREE.SphereGeometry(0.84, 18, 14);
    domeGeo.scale(1.08, 0.82, 1.04);
    this.slimeDome = this.addMesh(this.bodyGroup, domeGeo, gelMat, 0, 0.66, 0);

    this.addMesh(
      this.slimeDome,
      new THREE.OctahedronGeometry(0.28, 0),
      this.makeMat(0xe0f2fe, { emissive: 0x7dd3fc, emissiveIntensity: 0.75 }),
      0,
      0.04,
      0,
      false,
    );

    const eyeMat = this.makeMat(0x0f172a, { roughness: 0.2 });
    this.addMesh(this.slimeDome, new THREE.SphereGeometry(0.09, 8, 8), eyeMat, -0.26, 0.08, 0.76, false);
    this.addMesh(this.slimeDome, new THREE.SphereGeometry(0.09, 8, 8), eyeMat, 0.26, 0.08, 0.76, false);
    this.addMesh(this.slimeDome, new THREE.ConeGeometry(0.18, 0.36, 8), gelMat, 0, 0.78, 0);
  }

  private buildWolf(isIce = false): void {
    // 3D 四足暗影狼 / 雪原冰狼
    const furMat = this.makeMat(isIce ? 0xe0f2fe : 0x334155, {
      roughness: isIce ? 0.55 : 0.78,
      emissive: isIce ? 0x0284c7 : 0x000000,
      emissiveIntensity: isIce ? 0.16 : 0,
    });
    const maneMat = this.makeMat(isIce ? 0x38bdf8 : 0x1e1b4b, { roughness: 0.7 });
    const eyeMat = this.makeMat(isIce ? 0x67e8f9 : 0xfacc15, {
      emissive: isIce ? 0x06b6d4 : 0xf59e0b,
      emissiveIntensity: 1.2,
    });

    this.addMesh(this.bodyGroup, new THREE.BoxGeometry(0.74, 0.56, 1.38), furMat, 0, 0.78, 0);
    this.addMesh(this.bodyGroup, new THREE.DodecahedronGeometry(0.46, 0), maneMat, 0, 0.96, 0.45);

    const head = new THREE.Group();
    head.position.set(0, 1.08, 0.84);
    this.bodyGroup.add(head);
    this.addMesh(head, new THREE.BoxGeometry(0.52, 0.44, 0.56), furMat, 0, 0, 0);
    this.addMesh(head, new THREE.BoxGeometry(0.3, 0.24, 0.36), furMat, 0, -0.06, 0.38);
    this.addMesh(head, new THREE.ConeGeometry(0.11, 0.32, 5), maneMat, -0.18, 0.32, -0.06);
    this.addMesh(head, new THREE.ConeGeometry(0.11, 0.32, 5), maneMat, 0.18, 0.32, -0.06);
    this.addMesh(head, new THREE.SphereGeometry(0.065, 6, 6), eyeMat, -0.15, 0.06, 0.28, false);
    this.addMesh(head, new THREE.SphereGeometry(0.065, 6, 6), eyeMat, 0.15, 0.06, 0.28, false);

    const tail = this.addMesh(this.bodyGroup, new THREE.ConeGeometry(0.16, 0.68, 7), maneMat, 0, 0.94, -0.86);
    tail.rotation.x = -0.85;

    const legPos: Array<[number, number]> = [
      [-0.26, 0.48],
      [0.26, 0.48],
      [-0.26, -0.48],
      [0.26, -0.48],
    ];
    for (const [lx, lz] of legPos) {
      const pivot = new THREE.Group();
      pivot.position.set(lx, 0.56, lz);
      this.addMesh(pivot, new THREE.CylinderGeometry(0.1, 0.08, 0.56, 7), furMat, 0, -0.28, 0);
      this.bodyGroup.add(pivot);
      this.wolfLegs.push(pivot);
    }
    if (isIce) {
      this.bodyGroup.scale.setScalar(1.08);
    }
  }

  private buildFrostGiant(): void {
    this.buildBaseHumanoidSkeleton({
      skinColor: 0xbae6fd,
      tunicColor: 0x0369a1,
      trimColor: 0x7dd3fc,
      pantsColor: 0x1e3a5f,
      bootColor: 0x0f172a,
      isFemale: false,
    });
    this.bodyGroup.scale.set(1.36, 1.32, 1.36);

    const crystalMat = this.makeMat(0x7dd3fc, {
      emissive: 0x0284c7,
      emissiveIntensity: 0.6,
      roughness: 0.2,
    });
    // 雙肩巨型冰刺與頭頂霜角
    for (const sx of [-1, 1]) {
      const spike = this.addMesh(this.bodyGroup, new THREE.ConeGeometry(0.24, 0.72, 6), crystalMat, sx * 0.58, 1.56, 0);
      spike.rotation.z = -sx * 0.55;
    }
    const club = this.addMesh(
      this.rightArmPivot!,
      new THREE.CylinderGeometry(0.2, 0.09, 1.35, 7),
      crystalMat,
      0,
      -0.55,
      0.32,
    );
    club.rotation.x = Math.PI * 0.45;
  }

  private buildLavaLizard(): void {
    this.buildBaseHumanoidSkeleton({
      skinColor: 0x991b1b,
      tunicColor: 0x450a0a,
      trimColor: 0xf97316,
      pantsColor: 0x291515,
      bootColor: 0x1c1917,
      isFemale: false,
    });
    this.bodyGroup.scale.set(1.05, 1.0, 1.08);
    const magmaMat = this.makeMat(0xf97316, { emissive: 0xea580c, emissiveIntensity: 0.9 });
    // 背鰭熔岩棘與尾巴
    const crest = this.addMesh(this.headGroup!, new THREE.ConeGeometry(0.16, 0.52, 5), magmaMat, 0, 0.44, -0.05);
    crest.rotation.x = -0.35;
    const tail = this.addMesh(this.bodyGroup, new THREE.ConeGeometry(0.2, 1.05, 6), this.makeMat(0x7f1d1d), 0, 0.75, -0.62);
    tail.rotation.x = -1.15;
    const eyeMat = this.makeMat(0xfef08a, { emissive: 0xfacc15, emissiveIntensity: 1.2 });
    this.addMesh(this.headGroup!, new THREE.SphereGeometry(0.075, 6, 6), eyeMat, -0.15, 0.05, 0.39, false);
    this.addMesh(this.headGroup!, new THREE.SphereGeometry(0.075, 6, 6), eyeMat, 0.15, 0.05, 0.39, false);
  }

  private buildFlameGolem(): void {
    const rockMat = this.makeMat(0x272329, { roughness: 0.9, metalness: 0.25 });
    const coreMat = this.makeMat(0xff6b2b, { emissive: 0xea580c, emissiveIntensity: 1.35 });

    // 厚重雙腿
    this.leftLegPivot = new THREE.Group();
    this.leftLegPivot.position.set(-0.38, 0.92, 0);
    this.rightLegPivot = new THREE.Group();
    this.rightLegPivot.position.set(0.38, 0.92, 0);
    this.bodyGroup.add(this.leftLegPivot, this.rightLegPivot);
    for (const leg of [this.leftLegPivot, this.rightLegPivot]) {
      this.addMesh(leg, new THREE.BoxGeometry(0.42, 0.92, 0.48), rockMat, 0, -0.46, 0);
    }

    // 巨岩軀幹與熾熱熔岩核心
    this.addMesh(this.bodyGroup, new THREE.DodecahedronGeometry(0.88, 0), rockMat, 0, 1.58, 0);
    this.addMesh(this.bodyGroup, new THREE.OctahedronGeometry(0.45, 0), coreMat, 0, 1.62, 0.56, false);

    // 巨岩雙臂
    this.leftArmPivot = new THREE.Group();
    this.leftArmPivot.position.set(-1.05, 1.92, 0);
    this.rightArmPivot = new THREE.Group();
    this.rightArmPivot.position.set(1.05, 1.92, 0);
    this.bodyGroup.add(this.leftArmPivot, this.rightArmPivot);
    for (const arm of [this.leftArmPivot, this.rightArmPivot]) {
      this.addMesh(arm, new THREE.BoxGeometry(0.42, 1.08, 0.44), rockMat, 0, -0.52, 0);
      this.addMesh(arm, new THREE.SphereGeometry(0.28, 8, 8), coreMat, 0, -1.04, 0, false);
    }

    // 熔岩頭部
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 2.48, 0.1);
    this.bodyGroup.add(this.headGroup);
    this.addMesh(this.headGroup, new THREE.BoxGeometry(0.68, 0.56, 0.62), rockMat, 0, 0, 0);
    this.addMesh(this.headGroup, new THREE.BoxGeometry(0.46, 0.14, 0.1), coreMat, 0, 0.04, 0.32, false);
    this.bodyGroup.scale.setScalar(1.18);
  }

  private buildDragonBoss(element: 'frost' | 'flame'): void {
    const isFrost = element === 'frost';
    const scaleMat = this.makeMat(isFrost ? 0x0284c7 : 0x7f1d1d, {
      roughness: 0.45,
      metalness: 0.35,
      emissive: isFrost ? 0x0369a1 : 0x991b1b,
      emissiveIntensity: 0.25,
    });
    const bellyMat = this.makeMat(isFrost ? 0xe0f2fe : 0x451a03, { roughness: 0.6 });
    const glowMat = this.makeMat(isFrost ? 0x7dd3fc : 0xf97316, {
      emissive: isFrost ? 0x38bdf8 : 0xea580c,
      emissiveIntensity: 1.35,
    });
    const wingMat = this.makeMat(isFrost ? 0x38bdf8 : 0xdc2626, {
      emissive: isFrost ? 0x0284c7 : 0x991b1b,
      emissiveIntensity: 0.48,
      opacity: 0.9,
    });

    // 巨龍軀幹
    this.addMesh(this.bodyGroup, new THREE.BoxGeometry(1.45, 1.15, 2.35), scaleMat, 0, 1.95, 0);
    this.addMesh(this.bodyGroup, new THREE.BoxGeometry(1.12, 0.35, 2.05), bellyMat, 0, 1.38, 0.06);

    // 龍頸與龍頭＋雙角＋熾熱龍目
    const neck = this.addMesh(this.bodyGroup, new THREE.CylinderGeometry(0.42, 0.56, 1.25, 8), scaleMat, 0, 2.65, 1.15);
    neck.rotation.x = 0.42;

    const head = new THREE.Group();
    head.position.set(0, 3.22, 1.72);
    this.bodyGroup.add(head);
    this.addMesh(head, new THREE.BoxGeometry(0.92, 0.72, 1.15), scaleMat, 0, 0, 0);
    this.addMesh(head, new THREE.BoxGeometry(0.64, 0.42, 0.78), scaleMat, 0, -0.08, 0.76);
    for (const sx of [-1, 1]) {
      const horn = this.addMesh(head, new THREE.ConeGeometry(0.16, 0.95, 6), glowMat, sx * 0.36, 0.54, -0.22);
      horn.rotation.x = -0.55;
      horn.rotation.z = -sx * 0.25;
      this.addMesh(head, new THREE.SphereGeometry(0.12, 8, 8), glowMat, sx * 0.32, 0.14, 0.5, false);
    }

    // 巨龍長尾與背脊晶刺
    const tail = this.addMesh(this.bodyGroup, new THREE.ConeGeometry(0.46, 2.45, 7), scaleMat, 0, 1.65, -2.15);
    tail.rotation.x = -1.25;
    for (let i = 0; i < 4; i++) {
      this.addMesh(this.bodyGroup, new THREE.ConeGeometry(0.18, 0.55, 5), glowMat, 0, 2.68, 0.7 - i * 0.58);
    }

    // 可動巨型雙翼（會在 syncTransform 中扇動）
    for (const side of [-1, 1] as const) {
      const wingPivot = new THREE.Group();
      wingPivot.position.set(side * 0.72, 2.38, 0.15);
      const wingBlade = this.addMesh(
        wingPivot,
        new THREE.BoxGeometry(2.65, 0.12, 1.48),
        wingMat,
        side * 1.35,
        0.1,
        -0.18,
      );
      wingBlade.rotation.y = -side * 0.22;
      const wingTip = this.addMesh(
        wingPivot,
        new THREE.ConeGeometry(0.75, 1.45, 4),
        glowMat,
        side * 2.75,
        0.16,
        -0.38,
      );
      wingTip.rotation.z = -side * Math.PI * 0.5;
      this.bodyGroup.add(wingPivot);
      this.dragonWings.push({ pivot: wingPivot, side });
    }

    // 四足龍爪
    for (const [lx, lz] of [
      [-0.65, 0.75],
      [0.65, 0.75],
      [-0.65, -0.75],
      [0.65, -0.75],
    ]) {
      this.addMesh(this.bodyGroup, new THREE.CylinderGeometry(0.22, 0.18, 1.15, 7), scaleMat, lx, 0.92, lz);
    }

    if (!isFrost) {
      this.bodyGroup.scale.setScalar(1.16);
    }

    // 世界魔王腳底旋轉光陣
    const auraGeo = new THREE.RingGeometry(2.2, 2.75, 40);
    auraGeo.rotateX(-Math.PI / 2);
    this.bossAuraRing = new THREE.Mesh(
      auraGeo,
      new THREE.MeshBasicMaterial({
        color: isFrost ? 0x38bdf8 : 0xf97316,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.bossAuraRing.position.y = 0.11;
    this.group.add(this.bossAuraRing);
  }

  private buildGoblin(): void {
    this.buildBaseHumanoidSkeleton({
      skinColor: 0x65a30d,
      tunicColor: 0x92400e,
      trimColor: 0x78350f,
      pantsColor: 0x451a03,
      bootColor: 0x292524,
      isFemale: false,
    });
    this.bodyGroup.scale.set(0.92, 0.88, 0.92);

    const earMat = this.makeMat(0x65a30d);
    for (const sx of [-1, 1]) {
      const ear = this.addMesh(this.headGroup!, new THREE.ConeGeometry(0.12, 0.42, 6), earMat, sx * 0.48, 0.05, 0);
      ear.rotation.z = -sx * 1.2;
    }
    const glowEye = this.makeMat(0xfef08a, { emissive: 0xeab308, emissiveIntensity: 0.8 });
    this.addMesh(this.headGroup!, new THREE.SphereGeometry(0.065, 6, 6), glowEye, -0.15, 0.03, 0.39, false);
    this.addMesh(this.headGroup!, new THREE.SphereGeometry(0.065, 6, 6), glowEye, 0.15, 0.03, 0.39, false);

    const club = this.addMesh(
      this.rightArmPivot!,
      new THREE.CylinderGeometry(0.14, 0.06, 0.95, 7),
      this.makeMat(0x713f12),
      0,
      -0.46,
      0.28,
    );
    club.rotation.x = Math.PI * 0.44;
  }

  private buildSkeleton(): void {
    const boneMat = this.makeMat(0xe2e8f0, { roughness: 0.55 });
    const cloakMat = this.makeMat(0x3b0764, { roughness: 0.85 });
    const eyeMat = this.makeMat(0xc084fc, { emissive: 0xa855f7, emissiveIntensity: 1.2 });

    this.leftLegPivot = new THREE.Group();
    this.leftLegPivot.position.set(-0.2, 0.72, 0);
    this.rightLegPivot = new THREE.Group();
    this.rightLegPivot.position.set(0.2, 0.72, 0);
    this.bodyGroup.add(this.leftLegPivot, this.rightLegPivot);
    for (const leg of [this.leftLegPivot, this.rightLegPivot]) {
      this.addMesh(leg, new THREE.CylinderGeometry(0.075, 0.065, 0.68, 7), boneMat, 0, -0.34, 0);
    }

    this.addMesh(this.bodyGroup, new THREE.CylinderGeometry(0.1, 0.1, 0.72, 7), boneMat, 0, 1.06, 0);
    for (const ry of [1.24, 1.08, 0.92]) {
      this.addMesh(this.bodyGroup, new THREE.TorusGeometry(0.26, 0.04, 6, 12), boneMat, 0, ry, 0).rotation.x =
        Math.PI / 2;
    }
    const cloak = this.addMesh(this.bodyGroup, new THREE.BoxGeometry(0.68, 0.92, 0.1), cloakMat, 0, 0.96, -0.28);
    cloak.rotation.x = 0.12;

    this.leftArmPivot = new THREE.Group();
    this.leftArmPivot.position.set(-0.42, 1.32, 0);
    this.rightArmPivot = new THREE.Group();
    this.rightArmPivot.position.set(0.42, 1.32, 0);
    this.bodyGroup.add(this.leftArmPivot, this.rightArmPivot);
    for (const arm of [this.leftArmPivot, this.rightArmPivot]) {
      this.addMesh(arm, new THREE.CylinderGeometry(0.06, 0.055, 0.56, 6), boneMat, 0, -0.26, 0);
    }
    const blade = this.addMesh(
      this.rightArmPivot,
      new THREE.BoxGeometry(0.1, 0.92, 0.04),
      this.makeMat(0x94a3b8, { metalness: 0.75 }),
      0,
      -0.46,
      0.38,
    );
    blade.rotation.x = Math.PI * 0.45;

    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 1.76, 0);
    this.bodyGroup.add(this.headGroup);
    this.addMesh(this.headGroup, new THREE.SphereGeometry(0.38, 12, 10), boneMat, 0, 0.04, 0);
    this.addMesh(this.headGroup, new THREE.BoxGeometry(0.28, 0.16, 0.26), boneMat, 0, -0.24, 0.1);
    this.addMesh(this.headGroup, new THREE.SphereGeometry(0.075, 8, 8), eyeMat, -0.14, 0.04, 0.34, false);
    this.addMesh(this.headGroup, new THREE.SphereGeometry(0.075, 8, 8), eyeMat, 0.14, 0.04, 0.34, false);
    this.addMesh(this.headGroup, new THREE.BoxGeometry(0.14, 0.32, 0.03), this.makeMat(0xfacc15), 0, 0.22, 0.38, false);
  }

  private buildBossLich(): void {
    // Lv.10 野外魔王：古墓骸骨魔王（高大威嚴、紫金黑曜石王冠、懸浮魔能披風、深淵死神法杖與地面符文魔環）
    this.buildSkeleton();
    this.bodyGroup.scale.setScalar(1.55);

    const crownMat = this.makeMat(0xfacc15, { emissive: 0xca8a04, emissiveIntensity: 0.65, metalness: 0.7 });
    const voidMat = this.makeMat(0xa855f7, { emissive: 0x9333ea, emissiveIntensity: 1.2 });

    // 魔王雙角金冠
    this.addMesh(this.headGroup!, new THREE.TorusGeometry(0.38, 0.06, 8, 16), crownMat, 0, 0.32, 0).rotation.x =
      Math.PI / 2;
    for (const sx of [-1, 1]) {
      const horn = this.addMesh(this.headGroup!, new THREE.ConeGeometry(0.1, 0.48, 6), crownMat, sx * 0.32, 0.56, 0);
      horn.rotation.z = -sx * 0.4;
    }

    // 右手加裝深淵魔晶長杖
    const staff = new THREE.Group();
    staff.position.set(0, -0.42, 0.25);
    this.addMesh(staff, new THREE.CylinderGeometry(0.055, 0.065, 1.85, 7), this.makeMat(0x1e1b4b), 0, 0.45, 0);
    this.addMesh(staff, new THREE.OctahedronGeometry(0.28, 0), voidMat, 0, 1.48, 0);
    this.rightArmPivot!.add(staff);

    // 魔王專屬腳底紫紅旋轉法陣
    const auraGeo = new THREE.RingGeometry(1.45, 1.85, 36);
    auraGeo.rotateX(-Math.PI / 2);
    this.bossAuraRing = new THREE.Mesh(
      auraGeo,
      new THREE.MeshBasicMaterial({
        color: 0xc084fc,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.bossAuraRing.position.y = 0.09;
    this.group.add(this.bossAuraRing);
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  setOpacity(opacity: number): void {
    this.opacityMultiplier = opacity;
    for (const entry of this.managedMaterials) {
      const next = entry.baseOpacity * this.opacityMultiplier;
      entry.mat.transparent = next < 0.99;
      entry.mat.opacity = next;
    }
  }

  setStatusTint(color: number | null): void {
    this.statusTintColor = color;
    if (this.hitFlashTimerMs <= 0) {
      this.applyTintVisual();
    }
  }

  triggerHitFlash(durationMs = 120): void {
    this.hitFlashTimerMs = durationMs;
    this.hitShakeTimerMs = 150;
    for (const entry of this.managedMaterials) {
      entry.mat.emissive.setHex(0xffffff);
      entry.mat.emissiveIntensity = 0.88;
    }
    if (this.clipActions.hit) {
      this.playOneShotClip('hit');
    }
  }

  private resolvePlayerModelUrl(
    classId: ClassId,
    gender: Gender,
    advancedClassId: AdvancedClassId | null,
  ): string {
    // 男狂戰士切用 Barbarian.glb（女狂戰士保留無鬍鬚 Knight.glb）
    if (advancedClassId === 'berserker' && gender === 'male') {
      return '/assets/models/Barbarian.glb';
    }
    // 暗影刺客切用 Rogue_Hooded.glb
    if (advancedClassId === 'shadow_assassin') {
      return '/assets/models/Rogue_Hooded.glb';
    }
    // 女弓箭手改用無鬍鬚清秀臉孔的 Rogue.glb；男弓箭手維持 Ranger.glb
    if (classId === 'archer' && gender === 'female') {
      return '/assets/models/Rogue.glb';
    }
    return PLAYER_CLASS_MODELS[classId];
  }

  /**
   * 切換／重置 Lv.20 二轉進階職業外觀：
   * - 徹底移除舊分支的頭飾／披風／背飾／武器與地面光環並釋放 Three.js 資源
   * - 若該分支需要切換基礎 .glb（如男狂戰士 Barbarian.glb），自動安全重建外部模型
   * - 絕不修改 KayKit .glb 原始網格材質（維持 color = 0xffffff, emissive = 0x000000）
   */
  public applyAdvancedClassVisuals(advancedClassId: AdvancedClassId | null): void {
    if (!this.playerClassId) return;
    this.advancedClassId = advancedClassId;
    if (!advancedClassId) {
      this.isAwakened = false;
    }
    this.rebuildAwakenedVisuals();

    const desiredUrl = this.resolvePlayerModelUrl(
      this.playerClassId,
      this.playerGender,
      advancedClassId,
    );

    if (this.externalModelGroup && this.loadedModelUrl !== desiredUrl) {
      void this.loadExternalPlayerModel(this.playerClassId, this.playerGender, advancedClassId);
      return;
    }

    if (this.externalModelGroup && this.rigBones) {
      this.mountAdvancedClassAccessories(advancedClassId);
    }
  }

  /**
   * 疊加 Lv.50 三轉神話覺醒 3D 外觀：
   * - 嚴格保留原 KayKit .glb 材質原色與既有二轉配件，僅疊加獨立 AdditiveBlending 光效群組
   * - 背後大型半透明 3D 覺醒光翼或旋轉神聖光輪＋腳底雙層反向旋轉流金星陣＋周身／武器上升星芒粒子
   */
  public applyAwakenedVisuals(advancedClassId: AdvancedClassId | null, isAwakened: boolean): void {
    this.advancedClassId = advancedClassId;
    this.isAwakened = Boolean(advancedClassId && isAwakened);
    this.rebuildAwakenedVisuals();
  }

  private clearAwakenedVisuals(): void {
    if (this.awakenedGroup) {
      this.bodyGroup.remove(this.awakenedGroup);
      disposeObject3D(this.awakenedGroup);
      this.awakenedGroup = null;
    }
    this.awakenedWings = [];
    this.awakenedHaloOuter = null;
    this.awakenedHaloInner = null;
    this.awakenedFootInner = null;
    this.awakenedFootOuter = null;
    this.awakenedSparks = [];
  }

  private rebuildAwakenedVisuals(): void {
    this.clearAwakenedVisuals();
    if (!this.isAwakened || !this.advancedClassId) return;
    const cfg = ADVANCED_CLASS_CONFIGS[this.advancedClassId];
    if (!cfg) return;

    const root = new THREE.Group();
    const colorHex = cfg.awakenedColor;

    const addMat = (color: number, opacity: number) =>
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

    // 1. 背後大型半透明 3D 覺醒光翼 或 旋轉神聖光輪
    if (cfg.awakenedVisualStyle === 'wings') {
      const wingPrimaryMat = addMat(colorHex, 0.56);
      const wingCoreMat = addMat(0xffffff, 0.72);
      const wingFeatherMat = addMat(colorHex, 0.36);

      for (const side of [-1, 1] as const) {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.24, 1.48, -0.34);

        // 主翼（三層漸層羽刃）
        const upperWing = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.55, 4), wingPrimaryMat);
        upperWing.scale.set(0.28, 1, 1.15);
        upperWing.position.set(side * 0.68, 0.42, -0.14);
        upperWing.rotation.z = -side * 1.05;
        upperWing.rotation.y = side * 0.25;
        pivot.add(upperWing);

        const upperCore = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.25, 4), wingCoreMat);
        upperCore.scale.set(0.22, 1, 0.85);
        upperCore.position.set(side * 0.56, 0.38, -0.12);
        upperCore.rotation.z = -side * 1.02;
        upperCore.rotation.y = side * 0.22;
        pivot.add(upperCore);

        const midWing = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.32, 4), wingFeatherMat);
        midWing.scale.set(0.25, 1, 1.1);
        midWing.position.set(side * 0.78, 0.02, -0.18);
        midWing.rotation.z = -side * 1.48;
        midWing.rotation.y = side * 0.3;
        pivot.add(midWing);

        const lowerWing = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.98, 4), wingFeatherMat);
        lowerWing.scale.set(0.24, 1, 0.95);
        lowerWing.position.set(side * 0.52, -0.32, -0.16);
        lowerWing.rotation.z = -side * 2.15;
        lowerWing.rotation.y = side * 0.24;
        pivot.add(lowerWing);

        root.add(pivot);
        this.awakenedWings.push({ pivot, side });
      }
    } else {
      // 旋轉神聖光輪（背後雙環符文光輪＋八芒星尖）
      const haloOuter = new THREE.Group();
      haloOuter.position.set(0, 1.55, -0.44);

      const outerRing = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.045, 8, 36), addMat(colorHex, 0.72));
      haloOuter.add(outerRing);

      const spikeMat = addMat(0xffffff, 0.78);
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.36, 4), i % 2 === 0 ? spikeMat : addMat(colorHex, 0.65));
        spike.position.set(Math.cos(ang) * 1.05, Math.sin(ang) * 1.05, 0);
        spike.rotation.z = ang - Math.PI / 2;
        haloOuter.add(spike);
      }
      root.add(haloOuter);
      this.awakenedHaloOuter = haloOuter;

      const haloInner = new THREE.Group();
      haloInner.position.set(0, 1.55, -0.42);
      const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.032, 8, 24), addMat(0xfef08a, 0.78));
      haloInner.add(innerRing);
      const hexFrame = new THREE.Mesh(new THREE.RingGeometry(0.54, 0.62, 6), addMat(colorHex, 0.5));
      haloInner.add(hexFrame);
      root.add(haloInner);
      this.awakenedHaloInner = haloInner;
    }

    // 2. 腳底雙層反向旋轉流金星陣
    const footInner = new THREE.Group();
    footInner.position.y = 0.09;
    const innerStarRing = new THREE.Mesh(new THREE.RingGeometry(0.76, 0.92, 6), addMat(0xfde047, 0.72));
    innerStarRing.rotation.x = -Math.PI / 2;
    footInner.add(innerStarRing);
    const innerStarRing2 = new THREE.Mesh(new THREE.RingGeometry(0.76, 0.92, 6), addMat(0xffffff, 0.52));
    innerStarRing2.rotation.x = -Math.PI / 2;
    innerStarRing2.rotation.z = Math.PI / 6;
    footInner.add(innerStarRing2);
    root.add(footInner);
    this.awakenedFootInner = footInner;

    const footOuter = new THREE.Group();
    footOuter.position.y = 0.07;
    const outerCircle = new THREE.Mesh(new THREE.RingGeometry(1.18, 1.34, 32), addMat(colorHex, 0.68));
    outerCircle.rotation.x = -Math.PI / 2;
    footOuter.add(outerCircle);
    const outerTicks = new THREE.Mesh(new THREE.RingGeometry(1.02, 1.15, 8), addMat(0xfef08a, 0.45));
    outerTicks.rotation.x = -Math.PI / 2;
    footOuter.add(outerTicks);
    root.add(footOuter);
    this.awakenedFootOuter = footOuter;

    // 3. 周身與武器旁上升星芒粒子（輕量 8 顆）
    const sparkGeo = new THREE.OctahedronGeometry(0.068, 0);
    const sparkGoldMat = addMat(0xfef08a, 0.92);
    const sparkClassMat = addMat(colorHex, 0.88);
    for (let i = 0; i < 8; i++) {
      const mesh = new THREE.Mesh(sparkGeo, i % 2 === 0 ? sparkGoldMat : sparkClassMat);
      root.add(mesh);
      this.awakenedSparks.push({
        mesh,
        angle: (i / 8) * Math.PI * 2,
        radius: 0.62 + (i % 3) * 0.22,
        phase: (i / 8),
        speed: 1.45 + (i % 2) * 0.55,
      });
    }

    this.awakenedGroup = root;
    this.bodyGroup.add(root);
  }

  private async loadExternalPlayerModel(
    classId: ClassId,
    gender: Gender,
    advancedClassId: AdvancedClassId | null = null,
  ): Promise<void> {
    const seq = ++this.loadSeq;
    const url = this.resolvePlayerModelUrl(classId, gender, advancedClassId);
    if (!url) return;

    try {
      const { scene: rawModel, animations } = await ModelRegistry.loadSkinnedModel(url);
      if (this.disposed || seq !== this.loadSeq) {
        disposeObject3D(rawModel);
        return;
      }

      // 若為重載（例如切換男狂戰士 Barbarian.glb），先妥善釋放舊外部模型與二轉配件
      this.clearAdvancedClassAccessories();
      if (this.mixer) {
        this.mixer.stopAllAction();
        this.mixer = null;
        this.clipActions = {};
        this.activeClipSlot = null;
      }
      if (this.externalModelGroup) {
        const oldMats = new Set<THREE.Material>();
        this.externalModelGroup.traverse((c) => {
          const m = (c as THREE.Mesh).material;
          if (!m) return;
          if (Array.isArray(m)) m.forEach((x) => oldMats.add(x));
          else oldMats.add(m);
        });
        this.managedMaterials = this.managedMaterials.filter((e) => !oldMats.has(e.mat));
        this.bodyGroup.remove(this.externalModelGroup);
        disposeObject3D(this.externalModelGroup);
        this.externalModelGroup = null;
      }
      this.baseWeaponNodes = [];
      this.femaleHairPivot = null;
      this.bowStringTop = null;
      this.bowStringBottom = null;
      this.bowArrowMesh = null;
      this.bowStringMat = null;
      this.baseBowRefs = { top: null, bottom: null, arrow: null, mat: null };
      this.loadedModelUrl = url;

      // 1. 計算原始 BoundingBox 並正規化高度至與現有角色一致，腳底精準貼齊 y = 0
      rawModel.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(rawModel);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      const rawHeight = size.y > 0.01 ? size.y : 2.5;
      const isFemale = gender === 'female';
      const targetHeight = isFemale ? this.baseHeight * 0.96 : this.baseHeight;
      const uniformScale = targetHeight / rawHeight;
      // 男角維持標準英挺比例 (1.0)；女角 X/Z 軸略為纖細 (0.91)、Y 軸輕巧 (0.96)
      const widthScale = isFemale ? uniformScale * 0.91 : uniformScale;

      rawModel.scale.set(widthScale, uniformScale, widthScale);
      rawModel.position.set(
        -center.x * widthScale,
        -box.min.y * uniformScale,
        -center.z * widthScale,
      );

      // 2. 註冊所有子網格材質至受擊閃白／隱身／狀態染色管理列表（嚴格保留 .glb 原始貼圖原色，絕不改動 color/emissive）
      const isPriest = classId === 'priest';
      rawModel.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        // 女角隱藏任何鬍鬚／臉部毛髮子網格
        if (isFemale && /beard|mustache|goatee|facial/i.test(mesh.name)) {
          mesh.visible = false;
          return;
        }
        mesh.castShadow = true;
        mesh.receiveShadow = true;

        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!(m instanceof THREE.MeshStandardMaterial)) continue;
          m.color.setHex(0xffffff);
          m.emissive.setHex(0x000000);
          m.emissiveIntensity = 0;
          this.managedMaterials.push({
            mat: m,
            baseColor: m.color.clone(),
            baseEmissive: m.emissive.clone(),
            baseEmissiveIntensity: 0,
            baseOpacity: m.opacity,
          });
        }
      });

      // 3. 祭司額外配置腳底旋轉聖光法環，與法師作明顯視覺區分
      if (isPriest && !this.priestFeetRing) {
        const ringGeo = new THREE.RingGeometry(0.62, 0.84, 28);
        ringGeo.rotateX(-Math.PI / 2);
        this.priestFeetRing = new THREE.Mesh(
          ringGeo,
          new THREE.MeshBasicMaterial({
            color: 0xfef08a,
            transparent: true,
            opacity: 0.62,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        this.priestFeetRing.position.y = 0.08;
        this.group.add(this.priestFeetRing);
      }

      // 4. 保留頭頂聖光環（祭司）與頭飾光環王冠，移至 bodyGroup 頂層避免被隱藏
      if (this.haloMesh) {
        this.haloMesh.position.set(0, targetHeight + 0.22, 0);
        this.bodyGroup.add(this.haloMesh);
      }
      if (this.gearCrownMesh) {
        this.gearCrownMesh.position.set(0, targetHeight + 0.06, 0);
        this.bodyGroup.add(this.gearCrownMesh);
      }

      // 5. 無縫隱藏舊程序化身體並掛載新 .glb 模型
      for (const child of this.proceduralPlayerChildren) {
        child.visible = false;
      }

      const wrapper = new THREE.Group();
      wrapper.add(rawModel);
      this.externalModelGroup = wrapper;
      this.bodyGroup.add(wrapper);

      // 6. 綁定 KayKit 骨骼（含 head / chest / handslot.l / handslot.r）並掛載男女專屬外觀配件與 5 大職業武器
      this.rigBones = this.bindExternalRigBones(rawModel);
      this.attachGenderAccessories(classId, gender, this.rigBones, wrapper, targetHeight);
      await this.attachWeaponsToHandSlots(classId, this.rigBones);
      if (this.disposed || seq !== this.loadSeq) {
        return;
      }

      // 保存基礎弓箭引用，並套用目前二轉職業 3D 專屬換裝外觀
      this.baseBowRefs = {
        top: this.bowStringTop,
        bottom: this.bowStringBottom,
        arrow: this.bowArrowMesh,
        mat: this.bowStringMat,
      };
      if (this.advancedClassId) {
        this.mountAdvancedClassAccessories(this.advancedClassId);
      }

      // 7. 合併角色內建與外部動作庫剪輯（如 Rig_Medium_CombatRanged.glb）；無內建剪輯時自動啟用骨骼動作與拉弓動畫
      const extraClips = await ModelRegistry.loadExtraAnimations(classId);
      if (this.disposed || seq !== this.loadSeq) return;
      const allClips = [...animations, ...extraClips];
      if (allClips.length > 0) {
        this.bindExternalAnimations(rawModel, allClips);
      }

      // 同步目前隱身透明度與異常染色狀態
      if (this.opacityMultiplier !== 1) {
        this.setOpacity(this.opacityMultiplier);
      }
      if (this.hitFlashTimerMs <= 0) {
        this.applyTintVisual();
      }
    } catch (err) {
      console.warn(
        `[CharacterModel3D] 無法載入職業模型 ${url}，維持程序化 3D 模型安全降級：`,
        err,
      );
    }
  }

  /** 非同步載入怪物／三大魔王外部 .glb 模型（自動正規化高度、保留原貼圖原色、套用內建動畫或 KayKit 骨架解除 T-Pose） */
  private async loadExternalMonsterModel(monsterId: MonsterId): Promise<void> {
    const cfg = MONSTER_MODELS[monsterId];
    if (!cfg) return;

    try {
      const { scene: rawModel, animations } = await ModelRegistry.loadSkinnedModel(cfg.url);
      if (this.disposed) {
        disposeObject3D(rawModel);
        return;
      }

      // 1. 自動依 BoundingBox 縮放至合理高度，腳底精準貼齊 y = 0
      rawModel.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(rawModel);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      const rawHeight = size.y > 0.01 ? size.y : 2.0;
      const scale = cfg.targetHeight / rawHeight;
      rawModel.scale.setScalar(scale);
      rawModel.position.set(
        -center.x * scale,
        -box.min.y * scale,
        -center.z * scale,
      );

      // 2. 修正怪物材質（保留貼圖 SRGB 原色＋修復無貼圖 Quaternius 模型被洗白／高 metalness 變灰問題）
      const speciesPalette: Record<MonsterId, { main: number; secondary: number; translucent?: boolean }> = {
        slime: { main: 0x4ade80, secondary: 0x22c55e, translucent: true },
        wolf: { main: 0x3b4b6b, secondary: 0x1e293b },
        goblin: { main: 0x65a30d, secondary: 0x3f6212 },
        skeleton: { main: 0xf1ebd8, secondary: 0xb45309 },
        ice_wolf: { main: 0x38bdf8, secondary: 0x0284c7 },
        frost_giant: { main: 0x60a5fa, secondary: 0x38bdf8 },
        lava_lizard: { main: 0xf97316, secondary: 0xef4444 },
        flame_golem: { main: 0xef4444, secondary: 0xf97316 },
        boss_lich: { main: 0xf1ebd8, secondary: 0xb91c1c },
        boss_frost_dragon: { main: 0x38bdf8, secondary: 0x0369a1 },
        boss_flame_dragon: { main: 0xef4444, secondary: 0xf97316 },
      };
      const palette = speciesPalette[monsterId];

      rawModel.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const hasVertexColors = Boolean(mesh.geometry?.attributes?.color);

        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!(m instanceof THREE.MeshStandardMaterial)) continue;

          // 壓低過高金屬度並提高粗糙度，避免無環境貼圖（IBL）時 PBR 反射呈死灰
          m.metalness = Math.min(m.metalness, 0.12);
          m.roughness = Math.max(0.75, Math.min(0.86, m.roughness < 0.65 ? 0.78 : m.roughness));
          if (hasVertexColors) {
            m.vertexColors = true;
          }

          if (m.map) {
            // 有貼圖（如 KayKit Skeleton_Warrior / Skeleton_Mage）：保持純白乘色與 SRGB 色彩空間
            m.map.colorSpace = THREE.SRGBColorSpace;
            m.color.setHex(0xffffff);
          } else if (!hasVertexColors) {
            // 無貼圖素模（Quaternius 怪物靠 baseColorFactor 上色）：保留眼白／瞳孔／牙齒／角細節，並套用鮮明物種主色
            const matName = (m.name || '').toLowerCase();
            const isDetailPart =
              matName.includes('eye') ||
              matName.includes('pupil') ||
              matName.includes('teeth') ||
              matName.includes('tooth') ||
              matName.includes('horn') ||
              matName.includes('claw') ||
              matName.includes('mouth') ||
              matName.includes('wood');

            if (!isDetailPart && palette) {
              if (matName.includes('main') || matName.includes('body') || matName === '') {
                m.color.setHex(palette.main);
              } else if (matName.includes('secondary') || matName.includes('belly') || matName.includes('ear')) {
                m.color.setHex(palette.secondary);
              } else {
                // 其餘素灰材質保底套用主色，避免呈現死灰
                const isNearGrey =
                  Math.abs(m.color.r - m.color.g) < 0.05 && Math.abs(m.color.g - m.color.b) < 0.05;
                if (isNearGrey) {
                  m.color.setHex(palette.main);
                }
              }
            }

            if (palette?.translucent && !isDetailPart) {
              m.transparent = true;
              m.opacity = 0.88;
            }
          }

          m.emissive.setHex(0x000000);
          m.emissiveIntensity = 0;
          m.needsUpdate = true;

          this.managedMaterials.push({
            mat: m,
            baseColor: m.color.clone(),
            baseEmissive: m.emissive.clone(),
            baseEmissiveIntensity: 0,
            baseOpacity: m.opacity,
          });
        }
      });

      // 3. 隱藏舊程序化身體（保留 this.group 上的 bossAuraRing 與陰影）
      for (const child of this.proceduralPlayerChildren) {
        child.visible = false;
      }

      const wrapper = new THREE.Group();
      wrapper.add(rawModel);
      this.externalModelGroup = wrapper;
      this.bodyGroup.add(wrapper);

      // 4. KayKit 骷髏系掛載專屬武器／魔王王冠並解除 T-Pose；Quaternius 怪物綁定內建 AnimationMixer
      if (cfg.isKayKitSkeleton) {
        this.rigBones = this.bindExternalRigBones(rawModel);
        if (monsterId === 'skeleton') {
          if (this.rigBones.handSlotR) this.rigBones.handSlotR.add(this.buildHandSword());
          if (this.rigBones.handSlotL) this.rigBones.handSlotL.add(this.buildHandShield());
        } else if (monsterId === 'boss_lich') {
          if (this.rigBones.handSlotR) this.rigBones.handSlotR.add(this.buildHandStaff());
          // 古墓骸骨魔王頭頂漂浮紅金王冠光環
          const crownMat = this.makeMat(0xfacc15, {
            emissive: 0xdc2626,
            emissiveIntensity: 0.75,
            metalness: 0.72,
          });
          const crown = this.addMesh(
            wrapper,
            new THREE.TorusGeometry(0.52, 0.075, 8, 20),
            crownMat,
            0,
            cfg.targetHeight + 0.14,
            0,
            false,
          );
          crown.rotation.x = Math.PI / 2;
        }
      }

      if (animations.length > 0) {
        this.bindExternalAnimations(rawModel, animations);
      } else if (!this.rigBones) {
        this.rigBones = this.bindExternalRigBones(rawModel);
      }

      if (this.opacityMultiplier !== 1) {
        this.setOpacity(this.opacityMultiplier);
      }
      if (this.hitFlashTimerMs <= 0) {
        this.applyTintVisual();
      }
    } catch (err) {
      console.warn(
        `[CharacterModel3D] 無法載入怪物模型 ${cfg.url}，維持程序化 3D 模型安全降級：`,
        err,
      );
    }
  }

  /**
   * 男女外觀專屬配件：
   * - 女角：掛載於 head 骨骼（若無則掛在模型頂部）的職業配色高馬尾／雙髮髻＋絲帶蝴蝶結與小花髮飾（隨移動自然擺動）
   * - 男角：保留俐落造型，於 chest 骨骼微幅強化金屬肩甲英氣感
   */
  private attachGenderAccessories(
    classId: ClassId,
    gender: Gender,
    rig: ExternalRigBindings,
    fallbackParent: THREE.Group,
    targetHeight: number,
  ): void {
    const classStyles: Record<
      ClassId,
      { hair: number; ribbon: number; flower: number; metal: number; style: 'ponytail' | 'buns' }
    > = {
      warrior: { hair: 0x991b1b, ribbon: 0xf43f5e, flower: 0xfef08a, metal: 0xf59e0b, style: 'ponytail' },
      thief: { hair: 0x3b0764, ribbon: 0xe879f9, flower: 0x5eead4, metal: 0x34d399, style: 'ponytail' },
      archer: { hair: 0xb45309, ribbon: 0x4ade80, flower: 0xfef08a, metal: 0x22c55e, style: 'ponytail' },
      wizard: { hair: 0x1d4ed8, ribbon: 0x38bdf8, flower: 0xf9a8d4, metal: 0x60a5fa, style: 'buns' },
      priest: { hair: 0xfde68a, ribbon: 0xfb7185, flower: 0xffffff, metal: 0xfacc15, style: 'buns' },
    };
    const pal = classStyles[classId];

    if (gender === 'female') {
      const hairMat = this.makeMat(pal.hair, { roughness: 0.52 });
      const ribbonMat = this.makeMat(pal.ribbon, {
        roughness: 0.35,
        emissive: pal.ribbon,
        emissiveIntensity: 0.32,
      });
      const flowerMat = this.makeMat(pal.flower, {
        roughness: 0.28,
        emissive: pal.flower,
        emissiveIntensity: 0.55,
      });

      const headHost = rig.head?.bone ?? fallbackParent;
      const onHeadBone = Boolean(rig.head?.bone);
      const root = new THREE.Group();
      root.position.set(0, onHeadBone ? 0.54 : targetHeight * 0.72, onHeadBone ? -0.38 : -0.34);
      headHost.add(root);

      // 可隨移動擺動的馬尾／絲帶樞軸
      const hairPivot = new THREE.Group();
      this.femaleHairPivot = hairPivot;
      root.add(hairPivot);

      if (pal.style === 'ponytail') {
        // 飄逸高馬尾（兩段錐體）
        const upperTail = this.addMesh(
          hairPivot,
          new THREE.ConeGeometry(0.18, 0.56, 8),
          hairMat,
          0,
          -0.22,
          -0.14,
        );
        upperTail.rotation.x = Math.PI + 0.38;
        const lowerTail = this.addMesh(
          hairPivot,
          new THREE.ConeGeometry(0.13, 0.44, 7),
          hairMat,
          0,
          -0.56,
          -0.26,
        );
        lowerTail.rotation.x = Math.PI + 0.2;
      } else {
        // 法師／祭司：雙側優雅髮髻＋兩束垂墜髮辮
        for (const sx of [-1, 1]) {
          this.addMesh(root, new THREE.SphereGeometry(0.17, 10, 8), hairMat, sx * 0.36, 0.08, 0.1);
          const lock = this.addMesh(
            hairPivot,
            new THREE.ConeGeometry(0.095, 0.48, 7),
            hairMat,
            sx * 0.34,
            -0.26,
            0.02,
          );
          lock.rotation.x = Math.PI + 0.16;
          lock.rotation.z = sx * 0.12;
        }
      }

      // 精緻絲帶蝴蝶結（左右雙蝶翼＋兩條飄帶）
      for (const sx of [-1, 1]) {
        const wing = this.addMesh(
          root,
          new THREE.ConeGeometry(0.13, 0.24, 5),
          ribbonMat,
          sx * 0.16,
          0.08,
          -0.02,
          false,
        );
        wing.rotation.z = sx * (Math.PI * 0.44);
        wing.rotation.y = sx * 0.25;

        const tail = this.addMesh(
          hairPivot,
          new THREE.BoxGeometry(0.065, 0.42, 0.022),
          ribbonMat,
          sx * 0.09,
          -0.22,
          -0.06,
          false,
        );
        tail.rotation.z = sx * 0.24;
        tail.rotation.x = 0.22;
      }
      // 蝴蝶結中心花朵／珍珠點綴
      this.addMesh(root, new THREE.OctahedronGeometry(0.085, 0), flowerMat, 0, 0.08, -0.04, false);

      // 頭側精緻小花髮飾（從前方／側面俯視一樣清楚可辨女角）
      const sideFlower = new THREE.Group();
      sideFlower.position.set(0.36, 0.16, 0.22);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        this.addMesh(
          sideFlower,
          new THREE.SphereGeometry(0.055, 6, 6),
          ribbonMat,
          Math.cos(a) * 0.055,
          Math.sin(a) * 0.055,
          0,
          false,
        );
      }
      this.addMesh(sideFlower, new THREE.SphereGeometry(0.045, 6, 6), flowerMat, 0, 0, 0.02, false);
      root.add(sideFlower);
    } else {
      // 男角：維持俐落無髮飾造型，於 chest 骨骼加上微幅英氣金屬肩飾
      const chestHost = rig.chest?.bone;
      if (chestHost) {
        const metalMat = this.makeMat(pal.metal, { roughness: 0.32, metalness: 0.72 });
        for (const sx of [-1, 1]) {
          const pauldron = this.addMesh(
            chestHost,
            new THREE.SphereGeometry(0.15, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55),
            metalMat,
            sx * 0.34,
            0.22,
            0,
          );
          pauldron.rotation.z = -sx * 0.35;
        }
      }
    }
  }

  /** 將對應職業武器掛載至 KayKit 骨架 handslot.l / handslot.r（支援 .glb 覆寫與精緻程序化過渡武器） */
  private async attachWeaponsToHandSlots(
    classId: ClassId,
    rig: ExternalRigBindings,
  ): Promise<void> {
    const overrides = PLAYER_WEAPON_MODEL_OVERRIDES[classId];

    const mountToSlot = async (
      slot: THREE.Object3D | null,
      overrideCfg: { url: string; scale?: number; position?: [number, number, number]; rotation?: [number, number, number] } | undefined,
      buildFallback: () => THREE.Object3D,
    ): Promise<void> => {
      if (!slot) return;
      const extWeapon = await ModelRegistry.tryLoadWeaponModel(overrideCfg);
      if (this.disposed) {
        if (extWeapon) disposeObject3D(extWeapon);
        return;
      }
      if (extWeapon) {
        extWeapon.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            if (!(m instanceof THREE.MeshStandardMaterial)) continue;
            this.managedMaterials.push({
              mat: m,
              baseColor: m.color.clone(),
              baseEmissive: m.emissive.clone(),
              baseEmissiveIntensity: m.emissiveIntensity,
              baseOpacity: m.opacity,
            });
          }
        });
        slot.add(extWeapon);
        this.baseWeaponNodes.push(extWeapon);
      } else {
        const fallbackWeapon = buildFallback();
        slot.add(fallbackWeapon);
        this.baseWeaponNodes.push(fallbackWeapon);
      }
    };

    if (classId === 'archer') {
      // 弓箭手：左手持精緻 3D 長弓＋發光弓弦＋箭矢（handslot.l：+Y 為前方、+Z 為上方）
      await mountToSlot(rig.handSlotL, overrides?.leftHand, () => this.buildHandBow());
    } else if (classId === 'warrior') {
      // 戰士：右手長劍、左手騎士盾
      await mountToSlot(rig.handSlotR, overrides?.rightHand, () => this.buildHandSword());
      await mountToSlot(rig.handSlotL, overrides?.leftHand, () => this.buildHandShield());
    } else if (classId === 'thief') {
      // 盜賊：雙手暗影淬毒匕首
      await mountToSlot(rig.handSlotR, overrides?.rightHand, () => this.buildHandDagger(1));
      await mountToSlot(rig.handSlotL, overrides?.leftHand, () => this.buildHandDagger(-1));
    } else if (classId === 'wizard') {
      // 法師：右手奧術星晶法杖
      await mountToSlot(rig.handSlotR, overrides?.rightHand, () => this.buildHandStaff());
    } else if (classId === 'priest') {
      // 祭司：右手聖光日輪權杖
      await mountToSlot(rig.handSlotR, overrides?.rightHand, () => this.buildHandScepter());
    }
  }

  /** 弓箭手左手長弓（於 handslot.l 本地座標：+Z 上下弓臂、+Y 朝前方、含雙段 V 字形拉伸發光弓弦與搭弦光箭） */
  private buildHandBow(): THREE.Group {
    const bow = new THREE.Group();
    const woodMat = this.makeMat(0x8a451e, { roughness: 0.55 });
    const trimMat = this.makeMat(0xfbbf24, { roughness: 0.3, metalness: 0.72, emissive: 0xd97706, emissiveIntensity: 0.25 });
    const gripMat = this.makeMat(0x3b2314, { roughness: 0.85 });

    // 主弓臂弧線（加大至半徑 0.72，45° 俯視角下清晰醒目）
    const arcGeo = new THREE.TorusGeometry(0.72, 0.052, 8, 22, Math.PI * 0.96);
    const arc = this.addMesh(bow, arcGeo, woodMat, 0, -0.04, 0);
    arc.rotation.y = Math.PI / 2;
    arc.rotation.x = -Math.PI * 0.48;

    // 皮革握把與上下金飾弓梢
    const grip = this.addMesh(bow, new THREE.CylinderGeometry(0.062, 0.062, 0.26, 8), gripMat, 0, 0.66, 0);
    grip.rotation.x = Math.PI / 2;
    this.addMesh(bow, new THREE.ConeGeometry(0.068, 0.16, 6), trimMat, 0, -0.02, 0.74);
    const tipBottom = this.addMesh(bow, new THREE.ConeGeometry(0.068, 0.16, 6), trimMat, 0, -0.02, -0.74);
    tipBottom.rotation.x = Math.PI;

    // 雙段 V 字形發光弓弦（拉弓時從上下弓梢向後折成明顯 V 字並強烈發光）
    const stringMat = this.makeMat(0x67e8f9, {
      emissive: 0x22d3ee,
      emissiveIntensity: 0.95,
      roughness: 0.2,
    });
    this.bowStringMat = stringMat;

    // 上弦（樞軸位於上弓梢 z=+0.72，向下延伸至中點 z=0）
    const topGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.72, 6);
    topGeo.rotateX(Math.PI / 2);
    topGeo.translate(0, 0, -0.36);
    this.bowStringTop = this.addMesh(bow, topGeo, stringMat, 0, -0.04, 0.72, false);

    // 下弦（樞軸位於下弓梢 z=-0.72，向上延伸至中點 z=0）
    const botGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.72, 6);
    botGeo.rotateX(Math.PI / 2);
    botGeo.translate(0, 0, 0.36);
    this.bowStringBottom = this.addMesh(bow, botGeo, stringMat, 0, -0.04, -0.72, false);

    // 搭在弓弦上的發光光箭（箭頭指向 +Y 前方，拉弓時向後大幅拉出）
    const arrow = new THREE.Group();
    arrow.position.set(0, 0.34, 0);
    this.addMesh(arrow, new THREE.CylinderGeometry(0.022, 0.022, 1.02, 6), woodMat, 0, 0, 0, false);
    this.addMesh(
      arrow,
      new THREE.ConeGeometry(0.068, 0.2, 6),
      this.makeMat(0x5eead4, { emissive: 0x14b8a6, emissiveIntensity: 1.35, metalness: 0.45 }),
      0,
      0.54,
      0,
      false,
    );
    this.addMesh(
      arrow,
      new THREE.BoxGeometry(0.11, 0.16, 0.025),
      this.makeMat(0xfef08a, { emissive: 0xfacc15, emissiveIntensity: 0.75 }),
      0,
      -0.44,
      0,
      false,
    );
    this.bowArrowMesh = arrow;
    bow.add(arrow);

    // 讓握把正好貼合手掌中心，弓弧自然朝前
    bow.position.set(0, -0.62, 0);
    return bow;
  }

  /** 戰士右手騎士長劍（handslot.r：劍身朝 +Z 上方並微向前傾） */
  private buildHandSword(): THREE.Group {
    const sword = new THREE.Group();
    const bladeMat = this.makeMat(0xe2e8f0, { roughness: 0.22, metalness: 0.82 });
    const guardMat = this.makeMat(0xf59e0b, { roughness: 0.35, metalness: 0.7 });
    const gripMat = this.makeMat(0x451a03, { roughness: 0.8 });

    const grip = this.addMesh(sword, new THREE.CylinderGeometry(0.04, 0.045, 0.24, 8), gripMat, 0, 0, 0);
    grip.rotation.x = Math.PI / 2;
    this.addMesh(sword, new THREE.BoxGeometry(0.32, 0.07, 0.06), guardMat, 0, 0, 0.14);
    this.addMesh(sword, new THREE.BoxGeometry(0.11, 0.04, 0.92), bladeMat, 0, 0, 0.62);
    const tip = this.addMesh(sword, new THREE.ConeGeometry(0.075, 0.2, 4), bladeMat, 0, 0, 1.16);
    tip.rotation.x = Math.PI / 2;

    sword.rotation.x = 0.22;
    return sword;
  }

  /** 戰士左手皇家騎士盾 */
  private buildHandShield(): THREE.Group {
    const shield = new THREE.Group();
    const rimMat = this.makeMat(0xf59e0b, { roughness: 0.35, metalness: 0.72 });
    const faceMat = this.makeMat(0x1d4ed8, { roughness: 0.45, metalness: 0.35 });
    const crestMat = this.makeMat(0xfef08a, { emissive: 0xeab308, emissiveIntensity: 0.55 });

    this.addMesh(shield, new THREE.BoxGeometry(0.56, 0.08, 0.7), rimMat, 0, 0.1, 0);
    this.addMesh(shield, new THREE.BoxGeometry(0.46, 0.09, 0.58), faceMat, 0, 0.12, 0);
    this.addMesh(shield, new THREE.OctahedronGeometry(0.11, 0), crestMat, 0, 0.17, 0.05);
    return shield;
  }

  /** 盜賊雙手暗影淬毒匕首 */
  private buildHandDagger(side: -1 | 1): THREE.Group {
    const dagger = new THREE.Group();
    const bladeMat = this.makeMat(0x334155, {
      roughness: 0.28,
      metalness: 0.78,
      emissive: 0x10b981,
      emissiveIntensity: 0.45,
    });
    const guardMat = this.makeMat(0x1e293b, { roughness: 0.5, metalness: 0.5 });

    const grip = this.addMesh(dagger, new THREE.CylinderGeometry(0.032, 0.035, 0.18, 7), guardMat, 0, 0, 0);
    grip.rotation.x = Math.PI / 2;
    this.addMesh(dagger, new THREE.BoxGeometry(0.16, 0.05, 0.04), guardMat, 0, 0, 0.1);
    const blade = this.addMesh(dagger, new THREE.ConeGeometry(0.052, 0.52, 4), bladeMat, 0, 0, 0.38);
    blade.rotation.x = Math.PI / 2;

    dagger.rotation.x = 0.35;
    dagger.rotation.z = side * 0.15;
    return dagger;
  }

  /** 法師右手奧術星晶法杖 */
  private buildHandStaff(): THREE.Group {
    const staff = new THREE.Group();
    const woodMat = this.makeMat(0x581c87, { roughness: 0.55 });
    const goldMat = this.makeMat(0xf59e0b, { roughness: 0.32, metalness: 0.7 });
    const orbMat = this.makeMat(0x38bdf8, { emissive: 0x6366f1, emissiveIntensity: 1.15, roughness: 0.18 });

    const shaft = this.addMesh(staff, new THREE.CylinderGeometry(0.042, 0.048, 1.55, 8), woodMat, 0, 0, 0.42);
    shaft.rotation.x = Math.PI / 2;
    this.addMesh(staff, new THREE.TorusGeometry(0.14, 0.032, 8, 14), goldMat, 0, 0, 1.2);
    this.addMesh(staff, new THREE.OctahedronGeometry(0.14, 0), orbMat, 0, 0, 1.28, false);
    staff.rotation.x = 0.18;
    return staff;
  }

  /** 祭司右手聖光日輪權杖 */
  private buildHandScepter(): THREE.Group {
    const scepter = new THREE.Group();
    const goldMat = this.makeMat(0xf59e0b, { roughness: 0.3, metalness: 0.78 });
    const holyMat = this.makeMat(0xfef08a, { emissive: 0xfacc15, emissiveIntensity: 1.1, roughness: 0.2 });

    const shaft = this.addMesh(scepter, new THREE.CylinderGeometry(0.04, 0.046, 1.48, 8), goldMat, 0, 0, 0.38);
    shaft.rotation.x = Math.PI / 2;
    this.addMesh(scepter, new THREE.TorusGeometry(0.18, 0.036, 8, 16), holyMat, 0, 0, 1.2, false);
    this.addMesh(scepter, new THREE.OctahedronGeometry(0.1, 0), holyMat, 0, 0, 1.2, false);
    scepter.rotation.x = 0.18;
    return scepter;
  }

  /** 徹底移除並釋放所有二轉 3D 頭飾／披風／背飾／進階武器與地面光環，還原基礎武器 */
  private clearAdvancedClassAccessories(): void {
    for (const node of this.advancedVisualNodes) {
      node.parent?.remove(node);
      disposeObject3D(node);
    }
    this.advancedVisualNodes = [];
    this.advancedSpinners = [];

    if (this.advancedAuraRing) {
      this.advancedAuraRing.parent?.remove(this.advancedAuraRing);
      disposeObject3D(this.advancedAuraRing);
      this.advancedAuraRing = null;
    }

    for (const w of this.baseWeaponNodes) {
      w.visible = true;
    }
    this.bowStringTop = this.baseBowRefs.top;
    this.bowStringBottom = this.baseBowRefs.bottom;
    this.bowArrowMesh = this.baseBowRefs.arrow;
    this.bowStringMat = this.baseBowRefs.mat;
  }

  /** 獨立材質建立（不寫入 managedMaterials，方便切換二轉分支時完整釋放且絕不影響原 .glb 貼圖） */
  private advMat(
    color: number,
    opts: { roughness?: number; metalness?: number; emissive?: number; emissiveIntensity?: number; opacity?: number } = {},
  ): THREE.MeshStandardMaterial {
    const opacity = opts.opacity ?? 1;
    return new THREE.MeshStandardMaterial({
      color,
      roughness: opts.roughness ?? 0.42,
      metalness: opts.metalness ?? 0.35,
      emissive: new THREE.Color(opts.emissive ?? 0x000000),
      emissiveIntensity: opts.emissiveIntensity ?? 0,
      transparent: opacity < 1,
      opacity,
      side: opacity < 1 ? THREE.DoubleSide : THREE.FrontSide,
    });
  }

  /** 建立腳底旋轉二轉魔法陣光環（掛載於 this.group 的 y = 0.05） */
  private createAdvancedGroundAura(
    primaryColor: number,
    accentColor: number,
    style: 'hexagram' | 'cross' | 'ring' | 'tri' | 'bubbles',
  ): THREE.Group {
    const aura = new THREE.Group();
    aura.position.y = 0.055;

    const outerGeo = new THREE.RingGeometry(0.76, 0.94, 32);
    outerGeo.rotateX(-Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({
      color: primaryColor,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    aura.add(new THREE.Mesh(outerGeo, outerMat));

    const innerGeo = new THREE.RingGeometry(0.48, 0.56, 24);
    innerGeo.rotateX(-Math.PI / 2);
    const innerMat = new THREE.MeshBasicMaterial({
      color: accentColor,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    aura.add(new THREE.Mesh(innerGeo, innerMat));

    if (style === 'hexagram') {
      const triMat = new THREE.MeshBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      for (const rotY of [0, Math.PI]) {
        const tri = new THREE.RingGeometry(0.55, 0.76, 3);
        tri.rotateX(-Math.PI / 2);
        const mesh = new THREE.Mesh(tri, triMat);
        mesh.rotation.y = rotY;
        aura.add(mesh);
      }
    } else if (style === 'cross') {
      const barMat = new THREE.MeshBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const b1 = new THREE.Mesh(new THREE.PlaneGeometry(1.56, 0.14), barMat);
      b1.rotation.x = -Math.PI / 2;
      const b2 = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 1.56), barMat);
      b2.rotation.x = -Math.PI / 2;
      aura.add(b1, b2);
    } else if (style === 'tri') {
      const colors = [0x38bdf8, 0xf97316, 0xfacc15];
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const dot = new THREE.Mesh(
          new THREE.CircleGeometry(0.14, 12),
          new THREE.MeshBasicMaterial({
            color: colors[i],
            transparent: true,
            opacity: 0.85,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        dot.rotation.x = -Math.PI / 2;
        dot.position.set(Math.cos(a) * 0.74, 0.01, Math.sin(a) * 0.74);
        aura.add(dot);
      }
    } else if (style === 'bubbles') {
      const bMat = new THREE.MeshBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const b = new THREE.Mesh(new THREE.CircleGeometry(0.09 + (i % 2) * 0.04, 10), bMat);
        b.rotation.x = -Math.PI / 2;
        b.position.set(Math.cos(a) * 0.68, 0.01, Math.sin(a) * 0.68);
        aura.add(b);
      }
    }

    this.group.add(aura);
    this.advancedAuraRing = aura;
    return aura;
  }

  /** 建立進階弓箭（同步綁定雙段 V 字形發光弓弦與搭弦光箭，保留完整拉弓射箭動畫） */
  private buildAdvancedHandBow(opts: {
    limbColor: number;
    trimColor: number;
    stringColor: number;
    arrowColor: number;
    compound: boolean;
  }): THREE.Group {
    const bow = new THREE.Group();
    const limbMat = this.advMat(opts.limbColor, {
      roughness: 0.3,
      metalness: opts.compound ? 0.78 : 0.45,
      emissive: opts.limbColor,
      emissiveIntensity: 0.25,
    });
    const trimMat = this.advMat(opts.trimColor, {
      roughness: 0.25,
      metalness: 0.8,
      emissive: opts.trimColor,
      emissiveIntensity: 0.45,
    });
    const gripMat = this.advMat(0x1e293b, { roughness: 0.75 });

    const arc = this.addMesh(bow, new THREE.TorusGeometry(0.8, 0.056, 8, 24, Math.PI * 0.98), limbMat, 0, -0.04, 0);
    arc.rotation.y = Math.PI / 2;
    arc.rotation.x = -Math.PI * 0.49;

    const grip = this.addMesh(bow, new THREE.CylinderGeometry(0.068, 0.068, 0.28, 8), gripMat, 0, 0.74, 0);
    grip.rotation.x = Math.PI / 2;

    if (opts.compound) {
      // 機械複合長弓：上下滑輪與瞄準星鏡
      for (const sz of [-0.78, 0.78]) {
        const wheel = this.addMesh(bow, new THREE.TorusGeometry(0.11, 0.032, 6, 12), trimMat, 0, -0.02, sz);
        wheel.rotation.y = Math.PI / 2;
      }
      this.addMesh(bow, new THREE.OctahedronGeometry(0.09, 0), trimMat, 0, 0.84, 0.16, false);
    } else {
      // 精靈風旋長弓：上下羽刃弓梢
      this.addMesh(bow, new THREE.ConeGeometry(0.09, 0.24, 5), trimMat, 0, -0.02, 0.82);
      const tipB = this.addMesh(bow, new THREE.ConeGeometry(0.09, 0.24, 5), trimMat, 0, -0.02, -0.82);
      tipB.rotation.x = Math.PI;
    }

    const stringMat = this.advMat(opts.stringColor, {
      emissive: opts.stringColor,
      emissiveIntensity: 1.2,
      roughness: 0.18,
    });
    this.bowStringMat = stringMat;

    const topGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.78, 6);
    topGeo.rotateX(Math.PI / 2);
    topGeo.translate(0, 0, -0.39);
    this.bowStringTop = this.addMesh(bow, topGeo, stringMat, 0, -0.04, 0.78, false);

    const botGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.78, 6);
    botGeo.rotateX(Math.PI / 2);
    botGeo.translate(0, 0, 0.39);
    this.bowStringBottom = this.addMesh(bow, botGeo, stringMat, 0, -0.04, -0.78, false);

    const arrow = new THREE.Group();
    arrow.position.set(0, 0.34, 0);
    this.addMesh(arrow, new THREE.CylinderGeometry(0.024, 0.024, 1.1, 6), trimMat, 0, 0, 0, false);
    this.addMesh(
      arrow,
      new THREE.ConeGeometry(0.08, 0.24, 6),
      this.advMat(opts.arrowColor, { emissive: opts.arrowColor, emissiveIntensity: 1.4 }),
      0,
      0.58,
      0,
      false,
    );
    this.bowArrowMesh = arrow;
    bow.add(arrow);

    bow.position.set(0, -0.66, 0);
    return bow;
  }

  /** 依 10 個二轉職業掛載專屬頭飾／披風／肩甲／背飾／進階武器與地面光環 */
  private mountAdvancedClassAccessories(advId: AdvancedClassId | null): void {
    this.clearAdvancedClassAccessories();
    if (!advId || !this.rigBones || !this.externalModelGroup) return;

    const rig = this.rigBones;
    const headHost = rig.head?.bone ?? this.externalModelGroup;
    const onHead = Boolean(rig.head?.bone);
    const chestHost = rig.chest?.bone ?? rig.spine?.bone ?? this.externalModelGroup;
    const onChest = Boolean(rig.chest?.bone || rig.spine?.bone);
    const handL = rig.handSlotL;
    const handR = rig.handSlotR;

    const mount = (parent: THREE.Object3D | null, node: THREE.Object3D): void => {
      if (!parent) return;
      parent.add(node);
      this.advancedVisualNodes.push(node);
    };

    const hideBaseWeapons = (): void => {
      for (const w of this.baseWeaponNodes) {
        w.visible = false;
      }
    };

    const headBaseY = onHead ? 0.56 : this.baseHeight * 0.84;
    const chestBaseY = onChest ? 0.12 : this.baseHeight * 0.55;

    if (advId === 'paladin') {
      // 1. 聖殿騎士：白金寬大十字肩甲＋白色金邊長披風＋左手大型十字巨盾＋右手聖光長劍＋金色六芒星光環
      const platMat = this.advMat(0xf8fafc, { metalness: 0.72, roughness: 0.24 });
      const goldMat = this.advMat(0xfacc15, { metalness: 0.8, roughness: 0.22, emissive: 0xd97706, emissiveIntensity: 0.35 });
      const holyMat = this.advMat(0xfef08a, { emissive: 0xfacc15, emissiveIntensity: 1.25, roughness: 0.18 });

      const chestGroup = new THREE.Group();
      chestGroup.position.set(0, chestBaseY, 0);
      for (const sx of [-1, 1]) {
        const p = this.addMesh(chestGroup, new THREE.BoxGeometry(0.32, 0.24, 0.36), platMat, sx * 0.44, 0.16, 0);
        p.rotation.z = -sx * 0.22;
        this.addMesh(p, new THREE.BoxGeometry(0.06, 0.18, 0.38), goldMat, 0, 0.04, 0);
        this.addMesh(p, new THREE.BoxGeometry(0.22, 0.06, 0.38), goldMat, 0, 0.04, 0);
      }
      // 白色金邊長披風
      const cape = this.addMesh(chestGroup, new THREE.BoxGeometry(0.84, 1.18, 0.06), platMat, 0, -0.46, -0.34);
      cape.rotation.x = 0.16;
      this.addMesh(cape, new THREE.BoxGeometry(0.88, 0.08, 0.07), goldMat, 0, -0.55, 0);
      this.addMesh(cape, new THREE.BoxGeometry(0.12, 0.52, 0.07), goldMat, 0, 0.04, -0.01);
      this.addMesh(cape, new THREE.BoxGeometry(0.36, 0.12, 0.07), goldMat, 0, 0.12, -0.01);
      mount(chestHost, chestGroup);

      hideBaseWeapons();
      if (handL) {
        const shield = new THREE.Group();
        this.addMesh(shield, new THREE.BoxGeometry(0.76, 0.1, 1.04), goldMat, 0, 0.12, 0);
        this.addMesh(shield, new THREE.BoxGeometry(0.64, 0.11, 0.9), platMat, 0, 0.14, 0);
        this.addMesh(shield, new THREE.BoxGeometry(0.12, 0.13, 0.68), holyMat, 0, 0.16, 0, false);
        this.addMesh(shield, new THREE.BoxGeometry(0.44, 0.13, 0.12), holyMat, 0, 0.16, 0.12, false);
        mount(handL, shield);
      }
      if (handR) {
        const sword = new THREE.Group();
        const grip = this.addMesh(sword, new THREE.CylinderGeometry(0.045, 0.048, 0.26, 8), goldMat, 0, 0, 0);
        grip.rotation.x = Math.PI / 2;
        this.addMesh(sword, new THREE.BoxGeometry(0.42, 0.09, 0.08), goldMat, 0, 0, 0.16);
        this.addMesh(sword, new THREE.BoxGeometry(0.14, 0.045, 1.12), holyMat, 0, 0, 0.74, false);
        const tip = this.addMesh(sword, new THREE.ConeGeometry(0.095, 0.24, 4), holyMat, 0, 0, 1.38, false);
        tip.rotation.x = Math.PI / 2;
        sword.rotation.x = 0.2;
        mount(handR, sword);
      }
      this.createAdvancedGroundAura(0xfacc15, 0xfef08a, 'hexagram');
    } else if (advId === 'berserker') {
      // 2. 狂戰士：暗黑雙角戰盔＋猩紅破邊戰披＋加粗鋸齒烈焰巨劍＋赤紅沸騰光環
      const darkMat = this.advMat(0x1f2937, { metalness: 0.72, roughness: 0.34 });
      const hornMat = this.advMat(0xe5e7eb, { roughness: 0.4 });
      const crimsonMat = this.advMat(0x991b1b, { roughness: 0.62, emissive: 0x7f1d1d, emissiveIntensity: 0.28 });
      const flameMat = this.advMat(0xf97316, { emissive: 0xef4444, emissiveIntensity: 1.35, roughness: 0.2 });

      const headGroup = new THREE.Group();
      headGroup.position.set(0, headBaseY, 0);
      const band = this.addMesh(headGroup, new THREE.TorusGeometry(0.36, 0.065, 8, 16), darkMat, 0, 0.08, 0);
      band.rotation.x = Math.PI / 2;
      for (const sx of [-1, 1]) {
        const horn = this.addMesh(headGroup, new THREE.ConeGeometry(0.09, 0.5, 7), hornMat, sx * 0.36, 0.28, 0.04);
        horn.rotation.z = -sx * 0.58;
        horn.rotation.x = 0.2;
      }
      mount(headHost, headGroup);

      const chestGroup = new THREE.Group();
      chestGroup.position.set(0, chestBaseY, 0);
      const cape = this.addMesh(chestGroup, new THREE.BoxGeometry(0.86, 1.12, 0.06), crimsonMat, 0, -0.44, -0.34);
      cape.rotation.x = 0.22;
      for (const sx of [-0.28, 0, 0.28]) {
        const tat = this.addMesh(cape, new THREE.ConeGeometry(0.14, 0.32, 4), crimsonMat, sx, -0.66, 0);
        tat.rotation.x = Math.PI;
      }
      mount(chestHost, chestGroup);

      hideBaseWeapons();
      if (handR) {
        const gs = new THREE.Group();
        const grip = this.addMesh(gs, new THREE.CylinderGeometry(0.055, 0.055, 0.32, 8), darkMat, 0, 0, -0.02);
        grip.rotation.x = Math.PI / 2;
        this.addMesh(gs, new THREE.BoxGeometry(0.46, 0.1, 0.1), darkMat, 0, 0, 0.16);
        this.addMesh(gs, new THREE.BoxGeometry(0.22, 0.06, 1.28), darkMat, 0, 0, 0.84);
        this.addMesh(gs, new THREE.BoxGeometry(0.12, 0.072, 1.18), flameMat, 0, 0, 0.86, false);
        for (let i = 0; i < 4; i++) {
          this.addMesh(gs, new THREE.ConeGeometry(0.06, 0.16, 4), flameMat, 0.14, 0, 0.42 + i * 0.26, false).rotation.z = -Math.PI / 2;
          this.addMesh(gs, new THREE.ConeGeometry(0.06, 0.16, 4), flameMat, -0.14, 0, 0.42 + i * 0.26, false).rotation.z = Math.PI / 2;
        }
        gs.rotation.x = 0.24;
        mount(handR, gs);
      }
      this.createAdvancedGroundAura(0xef4444, 0xf97316, 'ring');
    } else if (advId === 'venom_master') {
      // 3. 劇毒大師：深綠瘟疫面罩飾件＋背後雙發光翠綠毒液罐＋雙手滴毒翠綠曲刃＋翠綠毒泡光環
      const darkGreen = this.advMat(0x064e3b, { roughness: 0.5 });
      const toxicMat = this.advMat(0x22c55e, { emissive: 0x16a34a, emissiveIntensity: 1.25, roughness: 0.2 });
      const metalMat = this.advMat(0x1f2937, { metalness: 0.72, roughness: 0.3 });

      const headGroup = new THREE.Group();
      headGroup.position.set(0, headBaseY, 0);
      const beak = this.addMesh(headGroup, new THREE.ConeGeometry(0.14, 0.34, 6), darkGreen, 0, -0.12, 0.36);
      beak.rotation.x = Math.PI * 0.56;
      for (const sx of [-0.14, 0.14]) {
        this.addMesh(headGroup, new THREE.SphereGeometry(0.055, 8, 8), toxicMat, sx, -0.02, 0.32, false);
      }
      mount(headHost, headGroup);

      const backGroup = new THREE.Group();
      backGroup.position.set(0, chestBaseY, -0.32);
      for (const sx of [-0.2, 0.2]) {
        this.addMesh(backGroup, new THREE.CylinderGeometry(0.11, 0.11, 0.56, 10), toxicMat, sx, 0.04, 0, false);
        this.addMesh(backGroup, new THREE.CylinderGeometry(0.12, 0.12, 0.08, 10), metalMat, sx, 0.32, 0);
        this.addMesh(backGroup, new THREE.CylinderGeometry(0.12, 0.12, 0.08, 10), metalMat, sx, -0.24, 0);
      }
      mount(chestHost, backGroup);

      hideBaseWeapons();
      for (const [slot, side] of [
        [handR, 1],
        [handL, -1],
      ] as const) {
        if (!slot) continue;
        const blade = new THREE.Group();
        const grip = this.addMesh(blade, new THREE.CylinderGeometry(0.036, 0.036, 0.2, 7), metalMat, 0, 0, 0);
        grip.rotation.x = Math.PI / 2;
        const arc = this.addMesh(blade, new THREE.TorusGeometry(0.28, 0.045, 6, 14, Math.PI * 0.78), toxicMat, 0, 0.06, 0.34, false);
        arc.rotation.y = Math.PI / 2;
        blade.rotation.x = 0.3;
        blade.rotation.z = side * 0.18;
        mount(slot, blade);
      }
      this.createAdvancedGroundAura(0x10b981, 0x4ade80, 'bubbles');
    } else if (advId === 'shadow_assassin') {
      // 4. 暗影刺客：飄逸紫黑長圍巾＋暗影肩飾＋雙手幽紫弧形彎刃＋深紫殘影光環
      const shadowCloth = this.advMat(0x2e1065, { roughness: 0.55, emissive: 0x4c1d95, emissiveIntensity: 0.3 });
      const violetGlow = this.advMat(0xa855f7, { emissive: 0x9333ea, emissiveIntensity: 1.35, roughness: 0.2 });
      const darkMetal = this.advMat(0x1e1b4b, { metalness: 0.8, roughness: 0.25 });

      const chestGroup = new THREE.Group();
      chestGroup.position.set(0, chestBaseY, 0);
      const collar = this.addMesh(chestGroup, new THREE.TorusGeometry(0.32, 0.08, 8, 16), shadowCloth, 0, 0.28, 0);
      collar.rotation.x = Math.PI / 2;
      const scarf1 = this.addMesh(chestGroup, new THREE.BoxGeometry(0.24, 1.1, 0.05), shadowCloth, -0.1, -0.34, -0.36);
      scarf1.rotation.x = 0.28;
      scarf1.rotation.z = -0.12;
      const scarf2 = this.addMesh(chestGroup, new THREE.BoxGeometry(0.18, 0.88, 0.05), violetGlow, 0.14, -0.24, -0.38, false);
      scarf2.rotation.x = 0.34;
      scarf2.rotation.z = 0.16;
      for (const sx of [-1, 1]) {
        const spike = this.addMesh(chestGroup, new THREE.ConeGeometry(0.12, 0.38, 5), darkMetal, sx * 0.44, 0.24, -0.02);
        spike.rotation.z = -sx * 0.65;
      }
      mount(chestHost, chestGroup);

      hideBaseWeapons();
      for (const [slot, side] of [
        [handR, 1],
        [handL, -1],
      ] as const) {
        if (!slot) continue;
        const blade = new THREE.Group();
        const grip = this.addMesh(blade, new THREE.CylinderGeometry(0.036, 0.036, 0.2, 7), darkMetal, 0, 0, 0);
        grip.rotation.x = Math.PI / 2;
        const crescent = this.addMesh(blade, new THREE.TorusGeometry(0.34, 0.042, 6, 16, Math.PI * 0.85), violetGlow, 0, 0.04, 0.38, false);
        crescent.rotation.y = Math.PI / 2;
        blade.rotation.x = 0.32;
        blade.rotation.z = side * 0.22;
        mount(slot, blade);
      }
      this.createAdvancedGroundAura(0x7c3aed, 0xc084fc, 'ring');
    } else if (advId === 'storm_ranger') {
      // 5. 風暴遊俠：插羽青色遊俠帽＋背後半透明青色疾風小羽翼＋青光風旋精靈長弓＋旋轉氣流光環
      const tealHat = this.advMat(0x0f766e, { roughness: 0.5 });
      const windGlow = this.advMat(0x2dd4bf, { emissive: 0x14b8a6, emissiveIntensity: 1.1, opacity: 0.72 });
      const featherMat = this.advMat(0x99f6e4, { emissive: 0x2dd4bf, emissiveIntensity: 0.7 });

      const headGroup = new THREE.Group();
      headGroup.position.set(0, headBaseY, 0);
      this.addMesh(headGroup, new THREE.CylinderGeometry(0.48, 0.5, 0.06, 14), tealHat, 0, 0.14, 0);
      const crown = this.addMesh(headGroup, new THREE.ConeGeometry(0.3, 0.42, 10), tealHat, 0, 0.36, -0.04);
      crown.rotation.x = -0.22;
      const feather = this.addMesh(headGroup, new THREE.ConeGeometry(0.06, 0.46, 5), featherMat, 0.26, 0.42, -0.02, false);
      feather.rotation.z = -0.45;
      mount(headHost, headGroup);

      const wingGroup = new THREE.Group();
      wingGroup.position.set(0, chestBaseY + 0.06, -0.32);
      for (const sx of [-1, 1]) {
        const w1 = this.addMesh(wingGroup, new THREE.BoxGeometry(0.68, 0.22, 0.04), windGlow, sx * 0.46, 0.16, -0.04, false);
        w1.rotation.z = sx * 0.35;
        w1.rotation.y = -sx * 0.32;
        const w2 = this.addMesh(wingGroup, new THREE.BoxGeometry(0.52, 0.16, 0.04), windGlow, sx * 0.38, -0.08, -0.02, false);
        w2.rotation.z = sx * 0.15;
        w2.rotation.y = -sx * 0.28;
      }
      mount(chestHost, wingGroup);

      hideBaseWeapons();
      if (handL) {
        mount(
          handL,
          this.buildAdvancedHandBow({
            limbColor: 0x0d9488,
            trimColor: 0x5eead4,
            stringColor: 0x99f6e4,
            arrowColor: 0x2dd4bf,
            compound: false,
          }),
        );
      }
      this.createAdvancedGroundAura(0x14b8a6, 0x5eead4, 'ring');
    } else if (advId === 'sharpshooter') {
      // 6. 神射手：星藍鷹羽頭冠與單邊瞄準目鏡＋背後星藍能量箭袋＋大型機械星鋼複合長弓＋星藍準星光環
      const steelMat = this.advMat(0x1d4ed8, { metalness: 0.78, roughness: 0.24 });
      const starGlow = this.advMat(0x38bdf8, { emissive: 0x0ea5e9, emissiveIntensity: 1.3, roughness: 0.18 });
      const goldMat = this.advMat(0xfacc15, { metalness: 0.78, roughness: 0.25 });

      const headGroup = new THREE.Group();
      headGroup.position.set(0, headBaseY, 0);
      const circlet = this.addMesh(headGroup, new THREE.TorusGeometry(0.36, 0.045, 8, 16), steelMat, 0, 0.12, 0);
      circlet.rotation.x = Math.PI / 2;
      for (const sx of [-1, 1]) {
        const plume = this.addMesh(headGroup, new THREE.ConeGeometry(0.06, 0.34, 5), starGlow, sx * 0.34, 0.24, 0, false);
        plume.rotation.z = -sx * 0.4;
      }
      // 單邊星藍瞄準目鏡
      this.addMesh(headGroup, new THREE.CylinderGeometry(0.11, 0.11, 0.06, 12), starGlow, 0.16, -0.02, 0.35, false).rotation.x = Math.PI / 2;
      mount(headHost, headGroup);

      const quiverGroup = new THREE.Group();
      quiverGroup.position.set(-0.18, chestBaseY + 0.04, -0.32);
      quiverGroup.rotation.z = 0.28;
      this.addMesh(quiverGroup, new THREE.CylinderGeometry(0.14, 0.11, 0.74, 8), steelMat, 0, 0, 0);
      for (const ox of [-0.05, 0, 0.05]) {
        this.addMesh(quiverGroup, new THREE.ConeGeometry(0.045, 0.18, 5), starGlow, ox, 0.44, 0, false);
      }
      mount(chestHost, quiverGroup);

      hideBaseWeapons();
      if (handL) {
        mount(
          handL,
          this.buildAdvancedHandBow({
            limbColor: 0x1e40af,
            trimColor: 0x38bdf8,
            stringColor: 0x7dd3fc,
            arrowColor: 0xfef08a,
            compound: true,
          }),
        );
      }
      void goldMat;
      this.createAdvancedGroundAura(0x0284c7, 0x38bdf8, 'cross');
    } else if (advId === 'summoner') {
      // 7. 召喚法師：彎角紫金符文王冠＋背後旋轉 2 顆紫金召喚法球＋嵌旋轉魔核的秘術圖騰法杖＋紫金召喚陣
      const goldMat = this.advMat(0xf59e0b, { metalness: 0.8, roughness: 0.22 });
      const runeMat = this.advMat(0xc084fc, { emissive: 0x9333ea, emissiveIntensity: 1.35, roughness: 0.18 });
      const darkWood = this.advMat(0x3b0764, { roughness: 0.45 });

      const headGroup = new THREE.Group();
      headGroup.position.set(0, headBaseY, 0);
      const crown = this.addMesh(headGroup, new THREE.TorusGeometry(0.36, 0.055, 8, 16), goldMat, 0, 0.14, 0);
      crown.rotation.x = Math.PI / 2;
      for (const sx of [-1, 1]) {
        const horn = this.addMesh(headGroup, new THREE.ConeGeometry(0.07, 0.42, 6), goldMat, sx * 0.3, 0.32, 0.08);
        horn.rotation.z = -sx * 0.42;
      }
      this.addMesh(headGroup, new THREE.OctahedronGeometry(0.11, 0), runeMat, 0, 0.34, 0.28, false);
      mount(headHost, headGroup);

      const orbSpinner = new THREE.Group();
      orbSpinner.position.set(0, chestBaseY + 0.12, -0.44);
      for (const sx of [-0.46, 0.46]) {
        this.addMesh(orbSpinner, new THREE.OctahedronGeometry(0.15, 0), runeMat, sx, 0, 0, false);
        const halo = this.addMesh(orbSpinner, new THREE.TorusGeometry(0.2, 0.025, 6, 14), goldMat, sx, 0, 0, false);
        halo.rotation.x = Math.PI / 3;
      }
      this.advancedSpinners.push(orbSpinner);
      mount(chestHost, orbSpinner);

      hideBaseWeapons();
      if (handR) {
        const staff = new THREE.Group();
        const shaft = this.addMesh(staff, new THREE.CylinderGeometry(0.048, 0.054, 1.72, 8), darkWood, 0, 0, 0.46);
        shaft.rotation.x = Math.PI / 2;
        const coreSpin = new THREE.Group();
        coreSpin.position.set(0, 0, 1.38);
        this.addMesh(coreSpin, new THREE.OctahedronGeometry(0.18, 0), runeMat, 0, 0, 0, false);
        this.addMesh(coreSpin, new THREE.TorusGeometry(0.26, 0.032, 8, 16), goldMat, 0, 0, 0, false);
        this.advancedSpinners.push(coreSpin);
        staff.add(coreSpin);
        staff.rotation.x = 0.18;
        mount(handR, staff);
      }
      this.createAdvancedGroundAura(0x9333ea, 0xf59e0b, 'hexagram');
    } else if (advId === 'archmage') {
      // 8. 元素大魔導：高聳星辰尖頂大法師帽＋背後懸浮冰／火／雷三色寶石環＋巨大發光星辰權杖＋三色元素光環
      const hatMat = this.advMat(0x1e3a8a, { roughness: 0.42, emissive: 0x1d4ed8, emissiveIntensity: 0.25 });
      const goldMat = this.advMat(0xfacc15, { metalness: 0.78, roughness: 0.22 });
      const starMat = this.advMat(0x93c5fd, { emissive: 0x38bdf8, emissiveIntensity: 1.35, roughness: 0.18 });

      const headGroup = new THREE.Group();
      headGroup.position.set(0, headBaseY, 0);
      this.addMesh(headGroup, new THREE.CylinderGeometry(0.62, 0.64, 0.07, 16), hatMat, 0, 0.12, 0);
      const cone = this.addMesh(headGroup, new THREE.ConeGeometry(0.34, 0.88, 12), hatMat, 0, 0.56, -0.06);
      cone.rotation.x = -0.18;
      this.addMesh(headGroup, new THREE.TorusGeometry(0.35, 0.042, 6, 16), goldMat, 0, 0.18, 0).rotation.x = Math.PI / 2;
      mount(headHost, headGroup);

      // 背後三色元素寶石環（冰藍／烈焰／雷金）
      const elemRing = new THREE.Group();
      elemRing.position.set(0, chestBaseY + 0.18, -0.44);
      const elemColors = [0x38bdf8, 0xf97316, 0xfacc15];
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const gMat = this.advMat(elemColors[i], { emissive: elemColors[i], emissiveIntensity: 1.35 });
        this.addMesh(elemRing, new THREE.OctahedronGeometry(0.14, 0), gMat, Math.cos(a) * 0.42, Math.sin(a) * 0.42, 0, false);
      }
      this.advancedSpinners.push(elemRing);
      mount(chestHost, elemRing);

      hideBaseWeapons();
      if (handR) {
        const staff = new THREE.Group();
        const shaft = this.addMesh(staff, new THREE.CylinderGeometry(0.048, 0.056, 1.78, 8), goldMat, 0, 0, 0.48);
        shaft.rotation.x = Math.PI / 2;
        this.addMesh(staff, new THREE.OctahedronGeometry(0.22, 0), starMat, 0, 0, 1.44, false);
        const ring = this.addMesh(staff, new THREE.TorusGeometry(0.3, 0.036, 8, 16), goldMat, 0, 0, 1.44, false);
        this.advancedSpinners.push(ring);
        staff.rotation.x = 0.16;
        mount(handR, staff);
      }
      this.createAdvancedGroundAura(0x3b82f6, 0x38bdf8, 'tri');
    } else if (advId === 'high_priest') {
      // 9. 大主教：白金高冠主教帽＋背後展開純白柔光天使雙翼＋發光太陽十字權杖＋暖白聖潔光環
      const whiteMat = this.advMat(0xf8fafc, { roughness: 0.35, emissive: 0xfef3c7, emissiveIntensity: 0.35 });
      const wingMat = this.advMat(0xffffff, { emissive: 0xfef08a, emissiveIntensity: 0.9, opacity: 0.88 });
      const goldMat = this.advMat(0xfacc15, { metalness: 0.8, roughness: 0.2, emissive: 0xd97706, emissiveIntensity: 0.4 });

      const headGroup = new THREE.Group();
      headGroup.position.set(0, headBaseY, 0);
      this.addMesh(headGroup, new THREE.CylinderGeometry(0.28, 0.34, 0.56, 10), whiteMat, 0, 0.36, 0);
      this.addMesh(headGroup, new THREE.BoxGeometry(0.08, 0.34, 0.06), goldMat, 0, 0.4, 0.31);
      this.addMesh(headGroup, new THREE.BoxGeometry(0.24, 0.08, 0.06), goldMat, 0, 0.44, 0.31);
      mount(headHost, headGroup);

      // 純白天使雙翼
      const wings = new THREE.Group();
      wings.position.set(0, chestBaseY + 0.12, -0.34);
      for (const sx of [-1, 1]) {
        const mainW = this.addMesh(wings, new THREE.BoxGeometry(0.86, 0.34, 0.05), wingMat, sx * 0.56, 0.2, -0.06, false);
        mainW.rotation.z = sx * 0.42;
        mainW.rotation.y = -sx * 0.34;
        const subW = this.addMesh(wings, new THREE.BoxGeometry(0.68, 0.24, 0.05), wingMat, sx * 0.46, -0.06, -0.04, false);
        subW.rotation.z = sx * 0.16;
        subW.rotation.y = -sx * 0.28;
        const lowW = this.addMesh(wings, new THREE.BoxGeometry(0.46, 0.18, 0.05), wingMat, sx * 0.34, -0.28, -0.02, false);
        lowW.rotation.z = -sx * 0.12;
        lowW.rotation.y = -sx * 0.24;
      }
      mount(chestHost, wings);

      hideBaseWeapons();
      if (handR) {
        const scepter = new THREE.Group();
        const shaft = this.addMesh(scepter, new THREE.CylinderGeometry(0.045, 0.05, 1.66, 8), goldMat, 0, 0, 0.44);
        shaft.rotation.x = Math.PI / 2;
        this.addMesh(scepter, new THREE.TorusGeometry(0.24, 0.04, 8, 16), wingMat, 0, 0, 1.34, false);
        this.addMesh(scepter, new THREE.BoxGeometry(0.08, 0.06, 0.42), wingMat, 0, 0, 1.34, false);
        this.addMesh(scepter, new THREE.BoxGeometry(0.32, 0.06, 0.08), wingMat, 0, 0, 1.34, false);
        scepter.rotation.x = 0.16;
        mount(handR, scepter);
      }
      this.createAdvancedGroundAura(0xfef08a, 0xffffff, 'ring');
    } else if (advId === 'inquisitor') {
      // 10. 聖光審判官：金邊十字頭環＋緋紅金邊審判披風＋背後懸浮 3 枚微型金色光槍＋長柄聖光槍＋金紅十字光環
      const crimsonMat = this.advMat(0x991b1b, { roughness: 0.5 });
      const goldMat = this.advMat(0xf59e0b, { metalness: 0.82, roughness: 0.22, emissive: 0xd97706, emissiveIntensity: 0.4 });
      const spearGlow = this.advMat(0xfef08a, { emissive: 0xf97316, emissiveIntensity: 1.3, roughness: 0.18 });

      const headGroup = new THREE.Group();
      headGroup.position.set(0, headBaseY, 0);
      this.addMesh(headGroup, new THREE.TorusGeometry(0.37, 0.045, 8, 16), goldMat, 0, 0.12, 0).rotation.x = Math.PI / 2;
      this.addMesh(headGroup, new THREE.BoxGeometry(0.07, 0.28, 0.05), spearGlow, 0, 0.24, 0.34, false);
      this.addMesh(headGroup, new THREE.BoxGeometry(0.2, 0.07, 0.05), spearGlow, 0, 0.28, 0.34, false);
      mount(headHost, headGroup);

      const chestGroup = new THREE.Group();
      chestGroup.position.set(0, chestBaseY, 0);
      const cape = this.addMesh(chestGroup, new THREE.BoxGeometry(0.84, 1.14, 0.06), crimsonMat, 0, -0.44, -0.34);
      cape.rotation.x = 0.18;
      this.addMesh(cape, new THREE.BoxGeometry(0.88, 0.08, 0.07), goldMat, 0, -0.54, 0);

      // 背後懸浮 3 枚微型金色光槍
      const miniSpears = new THREE.Group();
      miniSpears.position.set(0, 0.28, -0.46);
      for (const [ox, oy, rz] of [
        [-0.42, 0.08, 0.26],
        [0, 0.24, 0],
        [0.42, 0.08, -0.26],
      ] as const) {
        const sp = new THREE.Group();
        sp.position.set(ox, oy, 0);
        sp.rotation.z = rz;
        this.addMesh(sp, new THREE.CylinderGeometry(0.025, 0.025, 0.68, 6), goldMat, 0, 0, 0, false);
        this.addMesh(sp, new THREE.ConeGeometry(0.065, 0.22, 4), spearGlow, 0, 0.42, 0, false);
        miniSpears.add(sp);
      }
      chestGroup.add(miniSpears);
      mount(chestHost, chestGroup);

      hideBaseWeapons();
      if (handR) {
        const halberd = new THREE.Group();
        const shaft = this.addMesh(halberd, new THREE.CylinderGeometry(0.042, 0.048, 2.05, 8), goldMat, 0, 0, 0.56);
        shaft.rotation.x = Math.PI / 2;
        const tip = this.addMesh(halberd, new THREE.ConeGeometry(0.11, 0.48, 4), spearGlow, 0, 0, 1.76, false);
        tip.rotation.x = Math.PI / 2;
        this.addMesh(halberd, new THREE.BoxGeometry(0.32, 0.05, 0.1), goldMat, 0, 0, 1.48);
        halberd.rotation.x = 0.16;
        mount(handR, halberd);
      }
      this.createAdvancedGroundAura(0xdc2626, 0xfacc15, 'cross');
    }
  }

  private bindExternalAnimations(
    modelRoot: THREE.Object3D,
    animations: THREE.AnimationClip[],
  ): void {
    const mixer = new THREE.AnimationMixer(modelRoot);
    this.mixer = mixer;
    this.clipActions = {};

    const matchClip = (pattern: RegExp): THREE.AnimationClip | undefined =>
      animations.find((c) => pattern.test(c.name));

    const idleClip = matchClip(/flying_idle|idle|stand|breath/i) ?? animations[0];
    const walkClip = matchClip(/fast_flying|run|walk|move|jog/i);
    const attackClip =
      this.playerClassId === 'archer'
        ? matchClip(/ranged_bow_release|ranged_bow_draw|bow|shoot|attack|cast/i)
        : matchClip(/headbutt|bite|punch|weapon|attack|slice|slash|shoot|cast|spell|swing|melee/i);
    const hitClip = matchClip(/hitreact|hitrecieve|hit|damage|hurt/i);
    const deathClip = matchClip(/death|die/i);

    if (idleClip) {
      this.clipActions.idle = mixer.clipAction(idleClip);
    }
    if (walkClip) {
      this.clipActions.walk = mixer.clipAction(walkClip);
    }
    if (attackClip) {
      const act = mixer.clipAction(attackClip);
      act.setLoop(THREE.LoopOnce, 1);
      act.clampWhenFinished = false;
      this.clipActions.attack = act;
    }
    if (hitClip) {
      const act = mixer.clipAction(hitClip);
      act.setLoop(THREE.LoopOnce, 1);
      act.clampWhenFinished = false;
      this.clipActions.hit = act;
    }
    if (deathClip) {
      const act = mixer.clipAction(deathClip);
      act.setLoop(THREE.LoopOnce, 1);
      act.clampWhenFinished = true;
      this.clipActions.death = act;
    }

    if (this.clipActions.idle) {
      this.clipActions.idle.play();
      this.activeClipSlot = 'idle';
    }
  }

  private playLoopClip(slot: 'idle' | 'walk'): void {
    const target = this.clipActions[slot] ?? this.clipActions.idle;
    if (!target || this.activeClipSlot === slot) return;
    const prev = this.activeClipSlot ? this.clipActions[this.activeClipSlot] : undefined;
    target.reset().setEffectiveWeight(1).play();
    if (prev && prev !== target) {
      prev.crossFadeTo(target, 0.16, false);
    }
    this.activeClipSlot = slot;
  }

  private playOneShotClip(slot: 'attack' | 'hit'): void {
    const target = this.clipActions[slot];
    if (!target) return;
    target.reset().setEffectiveWeight(1).setEffectiveTimeScale(1.25).play();
    const prev = this.activeClipSlot ? this.clipActions[this.activeClipSlot] : undefined;
    if (prev && prev !== target) {
      target.crossFadeFrom(prev, 0.08, false);
    }
    this.activeClipSlot = slot;
  }

  private bindExternalRigBones(root: THREE.Object3D): ExternalRigBindings {
    const bonesByName = new Map<string, THREE.Object3D>();
    const allByName = new Map<string, THREE.Object3D>();
    const boneList: Array<{ lower: string; obj: THREE.Object3D }> = [];
    const allList: Array<{ lower: string; obj: THREE.Object3D }> = [];

    root.traverse((obj) => {
      if (!obj.name) return;
      const lower = obj.name.toLowerCase();
      allByName.set(lower, obj);
      allList.push({ lower, obj });
      if ((obj as THREE.Bone).isBone) {
        bonesByName.set(lower, obj);
        boneList.push({ lower, obj });
      }
    });

    // Three.js GLTFLoader 會透過 PropertyBinding.sanitizeNodeName() 移除節點名稱中的點號（例如 upperarm.l → upperarml、handslot.l → handslotl）
    const findNode = (exactNames: string[], fuzzyPattern?: RegExp): THREE.Object3D | null => {
      for (const name of exactNames) {
        const boneHit = bonesByName.get(name);
        if (boneHit) return boneHit;
      }
      if (fuzzyPattern) {
        const fuzzyBone = boneList.find((e) => fuzzyPattern.test(e.lower));
        if (fuzzyBone) return fuzzyBone.obj;
      }
      for (const name of exactNames) {
        const anyHit = allByName.get(name);
        if (anyHit) return anyHit;
      }
      if (fuzzyPattern) {
        const fuzzyAny = allList.find((e) => fuzzyPattern.test(e.lower) && !(e.obj as THREE.Mesh).isMesh);
        if (fuzzyAny) return fuzzyAny.obj;
      }
      return null;
    };

    const grab = (exactNames: string[], fuzzyPattern?: RegExp): RigBoneBinding | null => {
      const bone = findNode(exactNames, fuzzyPattern);
      return bone ? { bone, baseQuat: bone.quaternion.clone() } : null;
    };

    const handSlotL = findNode(
      ['handslotl', 'handslot.l', 'handl', 'hand.l'],
      /handslot.*(\.l|_l|left|l)$|hand(\.l|_l|left|l)$/i,
    );
    const handSlotR = findNode(
      ['handslotr', 'handslot.r', 'handr', 'hand.r'],
      /handslot.*(\.r|_r|right|r)$|hand(\.r|_r|right|r)$/i,
    );

    return {
      upperLegL: grab(['upperlegl', 'upperleg.l', 'thighl', 'thigh.l'], /(upperleg|thigh).*(\.l|_l|left|l)$/i),
      upperLegR: grab(['upperlegr', 'upperleg.r', 'thighr', 'thigh.r'], /(upperleg|thigh).*(\.r|_r|right|r)$/i),
      upperArmL: grab(['upperarml', 'upperarm.l', 'shoulderl', 'shoulder.l'], /(upperarm|shoulder).*(\.l|_l|left|l)$/i),
      upperArmR: grab(['upperarmr', 'upperarm.r', 'shoulderr', 'shoulder.r'], /(upperarm|shoulder).*(\.r|_r|right|r)$/i),
      lowerArmL: grab(['lowerarml', 'lowerarm.l', 'forearml', 'forearm.l'], /(lowerarm|forearm).*(\.l|_l|left|l)$/i),
      lowerArmR: grab(['lowerarmr', 'lowerarm.r', 'forearmr', 'forearm.r'], /(lowerarm|forearm).*(\.r|_r|right|r)$/i),
      spine: grab(['spine', 'torso'], /^(spine|torso)$/i),
      chest: grab(['chest', 'upperchest'], /^chest$/i),
      head: grab(['head'], /^head$/i),
      handSlotL,
      handSlotR,
    };
  }

  private applyBoneOffset(
    binding: RigBoneBinding | null,
    rx: number,
    ry: number,
    rz: number,
  ): void {
    if (!binding) return;
    _tmpEuler.set(rx, ry, rz, 'XYZ');
    _tmpQuat.setFromEuler(_tmpEuler);
    binding.bone.quaternion.copy(binding.baseQuat).multiply(_tmpQuat);
  }

  private updateExternalPlayerAnimation(
    dt: number,
    isMoving: boolean,
    phase: number,
    punch: number,
  ): void {
    // 女角馬尾／雙髮辮與絲帶飄帶隨移動自然擺動
    if (this.femaleHairPivot) {
      this.femaleHairPivot.rotation.x = isMoving
        ? 0.34 + Math.sin(phase * 1.6) * 0.16
        : 0.06 + Math.sin(this.idleTime * 2.4) * 0.04;
      this.femaleHairPivot.rotation.z = isMoving
        ? Math.sin(phase) * 0.12
        : Math.sin(this.idleTime * 1.9) * 0.03;
    }

    // 雙段 V 字形發光弓弦拉滿＋箭矢大幅後拉特效（45° 俯視角清晰可見）
    if (this.bowStringTop && this.bowStringBottom && this.bowStringMat) {
      const pullBack = punch * 0.56;
      const halfSpan = 0.72;
      const segLen = Math.hypot(halfSpan, pullBack);
      const bendAngle = Math.atan2(pullBack, halfSpan);
      const scaleZ = segLen / halfSpan;

      this.bowStringTop.rotation.x = -bendAngle;
      this.bowStringTop.scale.set(1 + punch * 0.45, 1 + punch * 0.45, scaleZ);
      this.bowStringBottom.rotation.x = bendAngle;
      this.bowStringBottom.scale.set(1 + punch * 0.45, 1 + punch * 0.45, scaleZ);

      if (this.hitFlashTimerMs <= 0 && this.statusTintColor === null) {
        this.bowStringMat.emissiveIntensity = 0.95 + punch * 2.4;
      }
    }
    if (this.bowArrowMesh) {
      this.bowArrowMesh.position.y = 0.34 - punch * 0.54;
      this.bowArrowMesh.scale.setScalar(1 + punch * 0.22);
    }

    // 情況 A：.glb 內建動畫剪輯（透過 THREE.AnimationMixer 驅動）
    if (this.mixer) {
      const attackJustStarted = punch > 0.25 && this.lastAttackPunch <= 0.25;
      this.lastAttackPunch = punch;

      if (attackJustStarted && this.clipActions.attack) {
        this.playOneShotClip('attack');
      } else if (
        this.activeClipSlot !== 'attack' &&
        this.activeClipSlot !== 'hit'
      ) {
        this.playLoopClip(isMoving ? 'walk' : 'idle');
      } else {
        const cur = this.clipActions[this.activeClipSlot];
        if (!cur || !cur.isRunning()) {
          this.playLoopClip(isMoving ? 'walk' : 'idle');
        }
      }

      this.mixer.update(dt);
      const subtleHop = isMoving && !this.clipActions.walk ? Math.abs(Math.sin(phase)) * 0.12 : 0;
      this.bodyGroup.position.y = subtleHop;
      this.bodyGroup.position.z = !this.clipActions.attack ? punch * 0.16 : 0;
      if (this.externalModelGroup) {
        this.externalModelGroup.rotation.x = !this.clipActions.attack ? punch * 0.16 : 0;
      }
      return;
    }

    // 情況 B：無內建剪輯時透過 KayKit 骨架矩陣解除 T-Pose 並驅動待機呼吸／走路擺動／攻擊動作
    // （經實測 KayKit 骨骼：upperarm.l / upperarm.r 皆為 rx = -1.15 ≈ -66° 向下垂放；
    //   rz < 0 讓左臂前擺、rz > 0 讓右臂前擺；upperleg.l / upperleg.r 為 rx < 0 大腿前抬）
    const isArcher = this.playerClassId === 'archer';
    const hop = isMoving ? Math.abs(Math.sin(phase)) * 0.14 : Math.sin(this.idleTime * 2.6) * 0.02;
    this.bodyGroup.position.y = Math.max(0, hop);
    this.bodyGroup.position.z = isArcher ? -punch * 0.14 : punch * 0.16;

    if (this.externalModelGroup) {
      this.externalModelGroup.rotation.x = isArcher
        ? -punch * 0.1 + (isMoving ? 0.05 : 0)
        : punch * 0.18 + (isMoving ? 0.06 : 0);
      this.externalModelGroup.rotation.z = isMoving ? Math.sin(phase) * 0.04 : 0;
    }

    if (this.rigBones) {
      const swing = isMoving ? Math.sin(phase) * 0.58 : 0;
      const breath = Math.sin(this.idleTime * 2.6) * 0.035;
      // 雙腿交替前後擺動（左腿前抬時右腿後擺）
      this.applyBoneOffset(this.rigBones.upperLegL, -swing, 0, 0);
      this.applyBoneOffset(this.rigBones.upperLegR, swing, 0, 0);

      // 待機自然垂放雙臂（約 66° 向下，加上微幅呼吸浮動，徹底解除 T-Pose）
      const armDownBase = -1.15 + breath * 0.8;

      if (isArcher) {
        // 弓箭手：待機時雙臂自然垂放微持弓；拉弓時左手抬起直指正前方 (+Z)、右肘抬高向胸前拉弦
        const leftDown = armDownBase * (1 - punch) - 0.05 * punch;
        const leftFwd = -0.22 * (1 - punch) - 0.88 * punch + (1 - punch) * swing * 0.5;
        this.applyBoneOffset(this.rigBones.upperArmL, leftDown, 0, leftFwd);
        this.applyBoneOffset(this.rigBones.lowerArmL, 0, 0, -0.18 * (1 - punch));

        const rightDown = armDownBase * (1 - punch) - 0.18 * punch;
        const rightFwd = 0.14 * (1 - punch) + 0.55 * punch + (1 - punch) * swing * 0.55;
        this.applyBoneOffset(this.rigBones.upperArmR, rightDown, 0, rightFwd);
        this.applyBoneOffset(this.rigBones.lowerArmR, 0, 0, 0.22 * (1 - punch) + 1.92 * punch);

        this.applyBoneOffset(this.rigBones.spine, breath - punch * 0.06, -punch * 0.35, 0);
        this.applyBoneOffset(this.rigBones.chest, breath * 0.6, -punch * 0.35, 0);
        this.applyBoneOffset(this.rigBones.head, -breath * 0.4, punch * 0.7, 0);
      } else {
        // 戰士／盜賊／法師／祭司：雙臂自然垂放於身體兩側、走路時與雙腿反向擺動、攻擊時右手抬臂揮砍／施法
        const leftDown = armDownBase * (1 - punch * 0.25);
        const leftFwd = -0.14 + swing * 0.55 - punch * 0.22;
        this.applyBoneOffset(this.rigBones.upperArmL, leftDown, 0, leftFwd);
        this.applyBoneOffset(this.rigBones.lowerArmL, 0, 0, -0.24);

        const rightDown = armDownBase * (1 - punch * 0.82);
        const rightFwd = 0.16 + swing * 0.55 + punch * 1.15;
        this.applyBoneOffset(this.rigBones.upperArmR, rightDown, punch * 0.35, rightFwd);
        this.applyBoneOffset(this.rigBones.lowerArmR, 0, 0, 0.24 + punch * 0.58);

        this.applyBoneOffset(this.rigBones.spine, breath + punch * 0.1, punch * 0.24, 0);
        this.applyBoneOffset(this.rigBones.chest, breath * 0.6, punch * 0.18, 0);
        this.applyBoneOffset(this.rigBones.head, -breath * 0.5, -punch * 0.16, 0);
      }
    }
  }

  private applyTintVisual(): void {
    for (const entry of this.managedMaterials) {
      if (this.statusTintColor !== null) {
        entry.mat.color.copy(entry.baseColor).lerp(new THREE.Color(this.statusTintColor), 0.55);
        entry.mat.emissive.setHex(this.statusTintColor);
        entry.mat.emissiveIntensity = 0.28;
      } else {
        entry.mat.color.copy(entry.baseColor);
        entry.mat.emissive.copy(entry.baseEmissive);
        entry.mat.emissiveIntensity = entry.baseEmissiveIntensity;
      }
    }
  }

  syncTransform(
    logicX: number,
    logicY: number,
    facingAngle: number,
    deltaMs: number,
    anim: {
      isMoving?: boolean;
      walkPhase?: number;
      attackPunch?: number;
    } = {},
  ): void {
    const dt = deltaMs / 1000;
    this.idleTime += dt;

    const terrainY = getTerrainHeight(logicX, logicY);
    let shakeX = 0;
    let shakeZ = 0;
    if (this.hitShakeTimerMs > 0) {
      this.hitShakeTimerMs = Math.max(0, this.hitShakeTimerMs - deltaMs);
      const amp = 0.13 * (this.hitShakeTimerMs / 150);
      shakeX = (Math.random() - 0.5) * amp * 2;
      shakeZ = (Math.random() - 0.5) * amp * 2;
    }

    if (this.hitFlashTimerMs > 0) {
      this.hitFlashTimerMs = Math.max(0, this.hitFlashTimerMs - deltaMs);
      if (this.hitFlashTimerMs <= 0) {
        this.applyTintVisual();
      }
    }

    this.group.position.set(
      logicX * WORLD_SCALE + shakeX,
      terrainY,
      logicY * WORLD_SCALE + shakeZ,
    );

    const targetYaw = Math.atan2(Math.cos(facingAngle), Math.sin(facingAngle));
    let diff = targetYaw - this.currentYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.currentYaw += diff * Math.min(1, dt * 16);
    this.bodyGroup.rotation.y = this.currentYaw;

    const isMoving = Boolean(anim.isMoving);
    const phase = anim.walkPhase ?? this.idleTime * 4;
    const punch = anim.attackPunch ?? 0;

    if (this.externalModelGroup) {
      this.updateExternalPlayerAnimation(dt, isMoving, phase, punch);

      if (this.gearOrbMesh && this.gearOrbMesh.visible) {
        const a = this.idleTime * 2.4;
        this.gearOrbMesh.position.set(
          Math.cos(a) * 0.96,
          1.48 + Math.sin(this.idleTime * 4) * 0.16,
          Math.sin(a) * 0.96,
        );
        this.gearOrbMesh.rotation.y += dt * 3;
      }
      if (this.haloMesh) {
        this.haloMesh.position.y = this.baseHeight + 0.22 + Math.sin(this.idleTime * 4) * 0.05;
        this.haloMesh.rotation.z += dt * 1.8;
      }
      if (this.priestFeetRing) {
        this.priestFeetRing.rotation.z += dt * 1.2;
      }
      if (this.advancedAuraRing) {
        this.advancedAuraRing.rotation.y += dt * 1.15;
      }
      for (const sp of this.advancedSpinners) {
        sp.rotation.z += dt * 2.1;
      }
      if (this.bossAuraRing) {
        this.bossAuraRing.rotation.z -= dt * 1.6;
      }

      const sScale = Math.max(0.76, 1 - this.bodyGroup.position.y * 0.32);
      this.shadowMesh.scale.set(sScale, 1, sScale);
    } else if (this.slimeDome) {
      const hop = isMoving ? Math.abs(Math.sin(phase)) * 0.42 : 0;
      const squish = Math.sin(phase * 1.4) * (isMoving ? 0.14 : 0.06);
      this.bodyGroup.position.y = hop;
      this.slimeDome.scale.set(1.08 - squish * 0.6, 0.82 + squish, 1.04 - squish * 0.6);
      const sScale = Math.max(0.68, 1 - hop * 0.45);
      this.shadowMesh.scale.set(sScale, 1, sScale);
    } else if (this.wolfLegs.length === 4) {
      const hop = isMoving ? Math.abs(Math.sin(phase)) * 0.22 : 0;
      this.bodyGroup.position.y = hop;
      const gallop = isMoving ? Math.sin(phase) * 0.75 : 0;
      this.wolfLegs[0].rotation.x = gallop;
      this.wolfLegs[1].rotation.x = -gallop;
      this.wolfLegs[2].rotation.x = -gallop;
      this.wolfLegs[3].rotation.x = gallop;
      const sScale = Math.max(0.76, 1 - hop * 0.35);
      this.shadowMesh.scale.set(sScale, 1, sScale);
    } else {
      const bossHover = this.isFloatingBoss ? 0.34 + Math.sin(this.idleTime * 3.0) * 0.22 : 0;
      const hop = this.isFloatingBoss ? bossHover : isMoving ? Math.abs(Math.sin(phase)) * 0.16 : 0;
      this.bodyGroup.position.y = hop;
      this.bodyGroup.position.z = punch * 0.18;

      if (this.dragonWings.length > 0) {
        const flap = Math.sin(this.idleTime * 5.2) * 0.42;
        for (const w of this.dragonWings) {
          w.pivot.rotation.z = w.side * (0.18 + flap);
        }
      }

      const swing = isMoving ? Math.sin(phase) * 0.65 : 0;
      if (this.leftLegPivot) this.leftLegPivot.rotation.x = swing;
      if (this.rightLegPivot) this.rightLegPivot.rotation.x = -swing;

      if (this.leftArmPivot) {
        this.leftArmPivot.rotation.x = -swing * 0.75 - punch * 0.35;
      }
      if (this.rightArmPivot) {
        this.rightArmPivot.rotation.x = swing * 0.75 - punch * 1.65;
      }

      if (this.capePivot) {
        this.capePivot.rotation.x = isMoving
          ? 0.42 + Math.sin(phase * 1.6) * 0.18
          : 0.1 + Math.sin(this.idleTime * 2.6) * 0.06;
      }

      if (this.gearOrbMesh && this.gearOrbMesh.visible) {
        const a = this.idleTime * 2.4;
        this.gearOrbMesh.position.set(
          Math.cos(a) * 0.96,
          1.48 + Math.sin(this.idleTime * 4) * 0.16,
          Math.sin(a) * 0.96,
        );
        this.gearOrbMesh.rotation.y += dt * 3;
      }

      if (this.headGroup && this.headGroup.position.y < 2.1) {
        this.headGroup.position.y = 1.78 + Math.sin(this.idleTime * 3) * 0.025;
      }
      if (this.haloMesh) {
        this.haloMesh.position.y = 0.64 + Math.sin(this.idleTime * 4) * 0.05;
        this.haloMesh.rotation.z += dt * 1.8;
      }
      if (this.priestFeetRing) {
        this.priestFeetRing.rotation.z += dt * 1.2;
      }
      if (this.bossAuraRing) {
        this.bossAuraRing.rotation.z -= dt * 1.6;
      }

      const sScale = Math.max(0.72, 1 - hop * 0.32);
      this.shadowMesh.scale.set(sScale, 1, sScale);
    }
    if (this.mountGroup && this.activeMountId) {
      const mCfg = MOUNT_CONFIGS[this.activeMountId];
      this.mountGroup.rotation.y = this.currentYaw;
      const mountBob = mCfg.isFlying
        ? 0.28 + Math.sin(this.idleTime * 4.2) * 0.18
        : isMoving
          ? Math.abs(Math.sin(phase * 1.15)) * 0.16
          : Math.sin(this.idleTime * 2.4) * 0.03;
      this.mountGroup.position.y = mCfg.isFlying ? mountBob : 0;

      // 四足奔跑／飛龍振翅
      for (let i = 0; i < this.mountLegs.length; i++) {
        const legPhase = i === 0 || i === 3 ? 0 : Math.PI;
        this.mountLegs[i].rotation.x = isMoving
          ? Math.sin(phase * 1.35 + legPhase) * 0.72
          : Math.sin(this.idleTime * 2 + i) * 0.04;
      }
      for (const w of this.mountWings) {
        const flapFreq = isMoving ? 9.5 : 5.2;
        const flapAmp = isMoving ? 0.56 : 0.34;
        w.pivot.rotation.z = w.side * (0.15 + Math.sin(this.idleTime * flapFreq) * flapAmp);
      }
      if (this.mountTail) {
        this.mountTail.rotation.y = Math.sin(this.idleTime * (isMoving ? 10 : 3.2)) * 0.25;
      }

      this.bodyGroup.position.y = mCfg.riderOffsetY + mountBob * 0.85;
      this.shadowMesh.scale.set(1.45, 1, 1.75);
    }

    // Lv.50 三轉神話覺醒光翼／光輪／雙層星陣與上升星芒即時動畫
    if (this.awakenedGroup) {
      for (const w of this.awakenedWings) {
        const flap = Math.sin(this.idleTime * (isMoving ? 6.2 : 3.1)) * 0.22;
        w.pivot.rotation.y = w.side * (0.18 + flap);
      }
      if (this.awakenedHaloOuter) {
        this.awakenedHaloOuter.rotation.z += dt * 1.1;
      }
      if (this.awakenedHaloInner) {
        this.awakenedHaloInner.rotation.z -= dt * 1.9;
      }
      if (this.awakenedFootInner) {
        this.awakenedFootInner.rotation.y += dt * 1.6;
      }
      if (this.awakenedFootOuter) {
        this.awakenedFootOuter.rotation.y -= dt * 1.15;
      }
      for (const sp of this.awakenedSparks) {
        const cycle = (this.idleTime * 0.42 + sp.phase) % 1;
        const ang = sp.angle + this.idleTime * sp.speed;
        const r = sp.radius * (1 - cycle * 0.25);
        sp.mesh.position.set(Math.cos(ang) * r, 0.22 + cycle * 2.1, Math.sin(ang) * r);
        sp.mesh.rotation.y += dt * 4.5;
        const s = Math.sin(cycle * Math.PI) * 1.15;
        sp.mesh.scale.setScalar(Math.max(0.05, s));
      }
    }
  }

  public setActiveMount(mountId: MountId | null): void {
    if (this.activeMountId === mountId) return;
    if (this.mountGroup) {
      this.group.remove(this.mountGroup);
      disposeObject3D(this.mountGroup);
      this.mountGroup = null;
      this.mountLegs = [];
      this.mountWings = [];
      this.mountTail = null;
    }
    this.activeMountId = mountId;
    if (!mountId) {
      this.bodyGroup.position.y = 0;
      this.shadowMesh.scale.set(1, 1, 1);
      return;
    }

    const cfg = MOUNT_CONFIGS[mountId];
    const mg = new THREE.Group();
    const mainMat = new THREE.MeshStandardMaterial({
      color: cfg.primaryHex,
      roughness: 0.52,
      metalness: 0.12,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: cfg.secondaryHex,
      roughness: 0.4,
      metalness: 0.22,
    });
    const saddleMat = new THREE.MeshStandardMaterial({
      color: 0x7c2d12,
      roughness: 0.65,
      metalness: 0.15,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xca8a04,
      emissiveIntensity: 0.28,
      roughness: 0.28,
      metalness: 0.55,
    });
    const eyeMat = new THREE.MeshBasicMaterial({
      color: mountId === 'abyss_flame_dragon' ? 0xfef08a : mountId === 'frost_wolf_king' ? 0x38bdf8 : 0x111827,
    });

    if (mountId === 'abyss_flame_dragon') {
      // 深淵炎龍坐騎：低空懸浮＋雙翼＋烈焰脊刺
      const dragonBodyMat = new THREE.MeshStandardMaterial({
        color: 0x991b1b,
        emissive: 0x7f1d1d,
        emissiveIntensity: 0.28,
        roughness: 0.42,
      });
      const flameMat = new THREE.MeshStandardMaterial({
        color: 0xf97316,
        emissive: 0xea580c,
        emissiveIntensity: 0.6,
        roughness: 0.25,
      });

      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.72, 1.95), dragonBodyMat);
      torso.position.set(0, 1.18, 0);
      torso.castShadow = true;
      mg.add(torso);

      const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.16, 0.75), goldMat);
      saddle.position.set(0, 1.56, -0.05);
      mg.add(saddle);

      const neck = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.78, 0.52), dragonBodyMat);
      neck.position.set(0, 1.62, 0.96);
      neck.rotation.x = 0.32;
      neck.castShadow = true;
      mg.add(neck);

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.44, 0.78), dragonBodyMat);
      head.position.set(0, 1.95, 1.32);
      head.castShadow = true;
      mg.add(head);

      for (const sx of [-0.22, 0.22]) {
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.5, 5), flameMat);
        horn.position.set(sx, 2.26, 1.06);
        horn.rotation.x = -0.5;
        mg.add(horn);
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), eyeMat);
        eye.position.set(sx * 1.1, 2.02, 1.62);
        mg.add(eye);
      }

      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.65, 6), dragonBodyMat);
      tail.position.set(0, 1.08, -1.62);
      tail.rotation.x = -Math.PI / 2 + 0.16;
      mg.add(tail);
      this.mountTail = tail;

      const wingMembraneMat = new THREE.MeshBasicMaterial({
        color: 0xf97316,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
      });
      for (const side of [-1, 1] as const) {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.46, 1.42, 0.1);
        const wingBone = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.09, 0.12), dragonBodyMat);
        wingBone.position.set(side * 0.85, 0.2, 0);
        pivot.add(wingBone);
        const wingWeb = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.08), wingMembraneMat);
        wingWeb.position.set(side * 0.88, -0.02, -0.35);
        wingWeb.rotation.x = -0.35;
        pivot.add(wingWeb);
        mg.add(pivot);
        this.mountWings.push({ pivot, side });
      }
    } else {
      // 四足地面坐騎：棕色戰馬 / 霜原白狼王 / 星輝獨角獸
      const isWolf = mountId === 'frost_wolf_king';
      const isUnicorn = mountId === 'starlight_unicorn';

      const bodyH = isWolf ? 0.56 : 0.68;
      const bodyY = isWolf ? 0.82 : 0.96;
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.74, bodyH, 1.68), mainMat);
      torso.position.set(0, bodyY, 0);
      torso.castShadow = true;
      mg.add(torso);

      // 馬鞍 / 裝飾鞍座
      const saddle = new THREE.Mesh(
        new THREE.BoxGeometry(0.78, 0.15, 0.68),
        isUnicorn ? goldMat : saddleMat,
      );
      saddle.position.set(0, bodyY + bodyH * 0.52, -0.06);
      mg.add(saddle);

      if (isWolf) {
        // 冰藍毛領與狼頭
        const ruff = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.54, 0.46), accentMat);
        ruff.position.set(0, 0.98, 0.68);
        mg.add(ruff);
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.46, 0.64), mainMat);
        head.position.set(0, 1.18, 1.05);
        head.castShadow = true;
        mg.add(head);
        const snout = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.34), accentMat);
        snout.position.set(0, 1.08, 1.44);
        mg.add(snout);
        for (const sx of [-0.18, 0.18]) {
          const ear = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.28, 4), mainMat);
          ear.position.set(sx, 1.52, 0.98);
          mg.add(ear);
          const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), eyeMat);
          eye.position.set(sx, 1.24, 1.34);
          mg.add(eye);
        }
      } else {
        // 戰馬 / 獨角獸長頸與馬首
        const neck = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.78, 0.46), mainMat);
        neck.position.set(0, 1.42, 0.76);
        neck.rotation.x = 0.28;
        neck.castShadow = true;
        mg.add(neck);

        const mane = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.76, 0.22), isUnicorn ? goldMat : accentMat);
        mane.position.set(0, 1.52, 0.52);
        mane.rotation.x = 0.28;
        mg.add(mane);

        const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.36, 0.72), mainMat);
        head.position.set(0, 1.72, 1.12);
        head.rotation.x = 0.22;
        head.castShadow = true;
        mg.add(head);

        for (const sx of [-0.14, 0.14]) {
          const ear = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.22, 4), mainMat);
          ear.position.set(sx, 1.98, 0.96);
          mg.add(ear);
          const eye = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 6), eyeMat);
          eye.position.set(sx * 1.2, 1.78, 1.26);
          mg.add(eye);
        }

        if (isUnicorn) {
          const horn = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.62, 6), goldMat);
          horn.position.set(0, 2.06, 1.34);
          horn.rotation.x = 0.55;
          mg.add(horn);
        }
      }

      const tail = new THREE.Mesh(
        new THREE.ConeGeometry(isWolf ? 0.18 : 0.14, 0.72, 6),
        isUnicorn ? goldMat : accentMat,
      );
      tail.position.set(0, bodyY + 0.04, -1.04);
      tail.rotation.x = -0.85;
      mg.add(tail);
      this.mountTail = tail;

      const legH = isWolf ? 0.62 : 0.78;
      const legCoords: Array<[number, number]> = [
        [-0.26, 0.56],
        [0.26, 0.56],
        [-0.26, -0.58],
        [0.26, -0.58],
      ];
      for (const [lx, lz] of legCoords) {
        const pivot = new THREE.Group();
        pivot.position.set(lx, legH, lz);
        const legMesh = new THREE.Mesh(new THREE.BoxGeometry(0.18, legH, 0.18), mainMat);
        legMesh.position.y = -legH * 0.5;
        legMesh.castShadow = true;
        pivot.add(legMesh);
        const hoof = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.2), accentMat);
        hoof.position.y = -legH + 0.06;
        pivot.add(hoof);
        mg.add(pivot);
        this.mountLegs.push(pivot);
      }
    }

    this.mountGroup = mg;
    this.mountGroup.rotation.y = this.currentYaw;
    this.group.add(mg);
    this.bodyGroup.position.y = cfg.riderOffsetY;
  }

  getHeadWorldPosition(extraHeight = 0.3, out = new THREE.Vector3()): THREE.Vector3 {
    const mountBoost = this.activeMountId ? MOUNT_CONFIGS[this.activeMountId].riderOffsetY : 0;
    return out.set(
      this.group.position.x,
      this.group.position.y + this.baseHeight + mountBoost + extraHeight,
      this.group.position.z,
    );
  }

  dispose(): void {
    this.disposed = true;
    this.setActiveMount(null);
    this.clearAwakenedVisuals();
    this.clearAdvancedClassAccessories();
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    disposeObject3D(this.group);
  }
}
