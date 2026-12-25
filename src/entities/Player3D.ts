import * as THREE from 'three';
import { CLASS_CONFIGS } from '../config/classes';
import {
  computeDerivedStats,
  getExpToNextLevel,
  SKILL_POINTS_PER_LEVEL,
  STAT_POINTS_PER_LEVEL,
} from '../config/gameConfig';
import { ITEM_CONFIGS } from '../config/items';
import { isInsideSafeZone, PLAYER_SPAWN } from '../config/mapConfig';
import { WEAPON_CONFIGS } from '../config/weapons';
import { CharacterModel3D } from '../engine3d/CharacterModel3D';
import { resolveWorldCollision } from '../engine3d/CoordUtils';
import { VfxManager3D } from '../engine3d/VfxManager3D';
import { CombatSystem } from '../systems/CombatSystem';
import {
  ActiveBuffSnapshot,
  ClassConfig,
  DerivedStats,
  ItemId,
  OwnedWeapon,
  PlayerBuffType,
  SaveData,
  StatKey,
} from '../types/game';

interface ActivePlayerBuff {
  type: PlayerBuffType;
  label: string;
  color: string;
  remainingMs: number;
  level: number;
}

export class Player3D {
  public readonly model: CharacterModel3D;
  public readonly state: SaveData;
  public readonly classConfig: ClassConfig;
  public derived: DerivedStats;

  public x: number;
  public y: number;
  public vx = 0;
  public vy = 0;
  public facingAngle = Math.PI / 2;
  public basicAttackCooldownMs = 0;
  public guildHpBonusPct = 0;
  public guildTag: string | null = null;
  public guildColor: string | null = null;

  private readonly bodyRadius = 24;
  private enhanceAuraRing: THREE.Mesh;
  private buffAuraRing: THREE.Mesh;
  private shieldSphere: THREE.Mesh;
  private aimArrow: THREE.Mesh;

  private buffs = new Map<PlayerBuffType, ActivePlayerBuff>();
  private walkPhase = 0;
  private isMoving = false;
  private swingTimerMs = 0;
  private swingDurationMs = 220;
  private knockbackTimerMs = 0;
  private knockVx = 0;
  private knockVy = 0;
  private invulnTimerMs = 0;
  private regenAccumulator = 0;
  private lastLifestealTextMs = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly vfx: VfxManager3D,
    saveData: SaveData,
  ) {
    this.state = JSON.parse(JSON.stringify(saveData)) as SaveData;
    this.classConfig = CLASS_CONFIGS[this.state.classId];
    this.derived = this.recalculateDerivedStats();

    this.state.hp = Math.min(this.derived.maxHp, Math.max(1, this.state.hp));
    this.state.mp = Math.min(this.derived.maxMp, Math.max(0, this.state.mp));

    this.x = this.state.position.x;
    this.y = this.state.position.y;

    this.model = new CharacterModel3D({
      type: 'player',
      classId: this.state.classId,
      gender: this.state.gender,
    });

    // 武器強化腳底靈光環
    const enhGeo = new THREE.RingGeometry(0.75, 0.96, 28);
    enhGeo.rotateX(-Math.PI / 2);
    this.enhanceAuraRing = new THREE.Mesh(
      enhGeo,
      new THREE.MeshBasicMaterial({
        color: this.classConfig.accentColor,
        transparent: true,
        opacity: 0.35,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.enhanceAuraRing.position.y = 0.06;
    this.model.group.add(this.enhanceAuraRing);

    // 角色 Buff 地面光環
    const buffGeo = new THREE.RingGeometry(1.05, 1.28, 32);
    buffGeo.rotateX(-Math.PI / 2);
    this.buffAuraRing = new THREE.Mesh(
      buffGeo,
      new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.buffAuraRing.position.y = 0.09;
    this.buffAuraRing.visible = false;
    this.model.group.add(this.buffAuraRing);

    // 法師 T4 魔力護盾：半透明發光 3D 球體
    this.shieldSphere = new THREE.Mesh(
      new THREE.SphereGeometry(1.55, 20, 14),
      new THREE.MeshStandardMaterial({
        color: 0x60a5fa,
        emissive: 0x3b82f6,
        emissiveIntensity: 0.75,
        transparent: true,
        opacity: 0.28,
        wireframe: false,
        depthWrite: false,
      }),
    );
    this.shieldSphere.position.y = 1.25;
    this.shieldSphere.visible = false;
    const shieldWire = new THREE.Mesh(
      new THREE.SphereGeometry(1.58, 12, 10),
      new THREE.MeshBasicMaterial({
        color: 0xbae6fd,
        transparent: true,
        opacity: 0.38,
        wireframe: true,
        depthWrite: false,
      }),
    );
    this.shieldSphere.add(shieldWire);
    this.model.group.add(this.shieldSphere);

    // 面向指標小金箭（貼地指示瞄準方向）
    const arrowGeo = new THREE.ConeGeometry(0.24, 0.55, 3);
    arrowGeo.rotateZ(-Math.PI / 2);
    this.aimArrow = new THREE.Mesh(
      arrowGeo,
      new THREE.MeshBasicMaterial({ color: this.classConfig.accentColor, transparent: true, opacity: 0.85 }),
    );
    this.aimArrow.position.set(1.1, 0.14, 0);
    this.model.group.add(this.aimArrow);

    this.scene.add(this.model.group);
    this.redrawWeaponVisual();
    this.refreshGearVisuals();
  }

  refreshGearVisuals(): void {
    this.model.applyGearVisuals(this.state.equippedGear);
  }

  getEquippedWeapon(): OwnedWeapon {
    const found = this.state.inventory.weapons.find(
      (w) => w.uid === this.state.equippedWeaponUid,
    );
    return found ?? this.state.inventory.weapons[0];
  }

  setGuildAuraAndTag(
    hpBonusPct: number,
    guildId: string | null,
    guildTag: string | null,
    guildColor: string | null,
  ): void {
    const prevHpPct = this.guildHpBonusPct;
    this.guildHpBonusPct = Math.max(0, Math.min(30, hpBonusPct));
    this.guildTag = guildTag;
    this.guildColor = guildColor;
    this.state.guildId = guildId;
    this.state.guildTag = guildTag;
    this.state.guildColor = guildColor;
    if (prevHpPct !== this.guildHpBonusPct) {
      const prevMax = this.derived.maxHp;
      this.recalculateDerivedStats();
      if (this.derived.maxHp > prevMax) {
        this.state.hp = Math.min(this.derived.maxHp, this.state.hp + (this.derived.maxHp - prevMax));
      }
    }
  }

  recalculateDerivedStats(): DerivedStats {
    this.derived = computeDerivedStats(
      this.state.classId,
      this.state.level,
      this.state.stats,
      this.getEquippedWeapon(),
      this.state.equippedGear,
      this.state.gearRolls,
      this.guildHpBonusPct,
    );
    this.state.hp = Math.min(this.state.hp, this.derived.maxHp);
    this.state.mp = Math.min(this.state.mp, this.derived.maxMp);
    return this.derived;
  }

  applyLifesteal(damageDealt: number): number {
    const pct = this.derived.affixTotals.lifestealPct;
    if (pct <= 0 || damageDealt <= 0 || this.state.hp >= this.derived.maxHp) return 0;
    const gain = Math.max(1, Math.round(damageDealt * pct));
    const before = this.state.hp;
    this.state.hp = Math.min(this.derived.maxHp, this.state.hp + gain);
    const actual = Math.round(this.state.hp - before);
    if (actual > 0) {
      const now = performance.now();
      if (now - this.lastLifestealTextMs >= 450) {
        this.lastLifestealTextMs = now;
        this.vfx.spawnFloatingText(this.x, this.y, `+${actual} 吸血`, '#4ade80', 13, 2.75);
      }
    }
    return actual;
  }

  setPosition(nx: number, ny: number): void {
    const resolved = resolveWorldCollision(nx, ny, this.bodyRadius);
    this.x = resolved.x;
    this.y = resolved.y;
  }

  applyBuff(type: PlayerBuffType, label: string, color: string, durationMs: number, level: number): void {
    this.buffs.set(type, { type, label, color, remainingMs: durationMs, level });
  }

  hasBuff(type: PlayerBuffType): boolean {
    return this.buffs.has(type);
  }

  getBuffLevel(type: PlayerBuffType): number {
    return this.buffs.get(type)?.level ?? 0;
  }

  consumeStealth(): boolean {
    if (!this.buffs.has('stealth')) return false;
    this.buffs.delete('stealth');
    this.model.setOpacity(1);
    return true;
  }

  isStealthed(): boolean {
    return this.buffs.has('stealth');
  }

  getEffectivePhysicalAttack(): number {
    let mult = 1;
    const wc = this.getBuffLevel('warCry');
    if (wc > 0) mult += 0.22 + wc * 0.06;
    const hb = this.getBuffLevel('holyBlessing');
    if (hb > 0) mult += 0.18 + hb * 0.05;
    return Math.round(this.derived.physicalAttack * mult);
  }

  getEffectiveMagicAttack(): number {
    let mult = 1;
    const hb = this.getBuffLevel('holyBlessing');
    if (hb > 0) mult += 0.18 + hb * 0.05;
    return Math.round(this.derived.magicAttack * mult);
  }

  getEffectiveDefense(): number {
    let mult = 1;
    const hb = this.getBuffLevel('holyBlessing');
    if (hb > 0) mult += 0.25 + hb * 0.06;
    return Math.round(this.derived.defense * mult);
  }

  hasMythicPerk(perkId: import('../types/game').MythicPerkId): boolean {
    return this.derived.affixTotals.activePerks.includes(perkId);
  }

  getEffectiveAttackIntervalMs(): number {
    const wc = this.getBuffLevel('warCry');
    let speedFactor = wc > 0 ? Math.max(0.55, 1 - (0.18 + wc * 0.04)) : 1;
    if (this.hasBuff('critHaste')) {
      speedFactor *= 0.8;
    }
    return Math.max(140, Math.round(this.derived.attackIntervalMs * speedFactor));
  }

  getEffectiveMoveSpeed(): number {
    let mult = 1;
    if (this.hasBuff('stealth')) mult += 0.28;
    if (this.hasBuff('bladeDance')) mult += 0.18;
    if (this.hasBuff('critHaste')) mult += 0.2;
    if (this.hasBuff('chilled')) mult *= 0.65;
    return Math.round(this.derived.moveSpeed * mult);
  }

  getEffectiveEvasion(): number {
    const bd = this.getBuffLevel('bladeDance');
    const bonus = bd > 0 ? 0.55 + bd * 0.05 : 0;
    return Math.min(0.88, this.derived.evasionChance + bonus);
  }

  getActiveBuffSnapshots(): ActiveBuffSnapshot[] {
    const list: ActiveBuffSnapshot[] = [];
    for (const b of this.buffs.values()) {
      list.push({
        type: b.type,
        label: b.label,
        remainingSec: Math.max(0.1, b.remainingMs / 1000),
        color: b.color,
      });
    }
    return list;
  }

  redrawWeaponVisual(): void {
    const enh = this.getEquippedWeapon().enhanceLevel;
    const mat = this.enhanceAuraRing.material as THREE.MeshBasicMaterial;
    if (enh <= 0) {
      mat.color.setHex(this.classConfig.accentColor);
      mat.opacity = 0.24;
    } else if (enh <= 3) {
      mat.color.setHex(0x60a5fa);
      mat.opacity = 0.45;
    } else if (enh <= 6) {
      mat.color.setHex(0xfacc15);
      mat.opacity = 0.62;
    } else {
      mat.color.setHex(0xf97316);
      mat.opacity = 0.8;
    }
  }

  triggerWeaponSwing(): void {
    this.swingDurationMs = this.state.classId === 'archer' ? 360 : 220;
    this.swingTimerMs = this.swingDurationMs;
  }

  setMovement(worldDirX: number, worldDirY: number, _screenRightDot = 0): void {
    if (this.knockbackTimerMs > 0) return;
    const len = Math.hypot(worldDirX, worldDirY);
    if (len > 0.05) {
      const nx = worldDirX / len;
      const ny = worldDirY / len;
      const speed = this.getEffectiveMoveSpeed();
      this.vx = nx * speed;
      this.vy = ny * speed;
      this.facingAngle = Math.atan2(ny, nx);
      this.isMoving = true;
    } else {
      this.vx = 0;
      this.vy = 0;
      this.isMoving = false;
    }
  }

  stopMovement(): void {
    this.vx = 0;
    this.vy = 0;
    this.isMoving = false;
  }

  aimAt(angle: number, _cameraYaw = 0): void {
    this.facingAngle = angle;
  }

  update(deltaMs: number, _cameraYaw = 0): void {
    const dt = deltaMs / 1000;
    const activeMap = this.state.mapId;

    if (this.basicAttackCooldownMs > 0) {
      this.basicAttackCooldownMs = Math.max(0, this.basicAttackCooldownMs - deltaMs);
    }
    if (this.swingTimerMs > 0) {
      this.swingTimerMs = Math.max(0, this.swingTimerMs - deltaMs);
    }
    if (this.invulnTimerMs > 0) {
      this.invulnTimerMs = Math.max(0, this.invulnTimerMs - deltaMs);
    }

    if (this.knockbackTimerMs > 0) {
      this.knockbackTimerMs = Math.max(0, this.knockbackTimerMs - deltaMs);
      this.setPosition(this.x + this.knockVx * dt, this.y + this.knockVy * dt);
    } else if (this.isMoving) {
      this.setPosition(this.x + this.vx * dt, this.y + this.vy * dt);
    }

    // 更新所有 Buff / Debuff
    for (const [key, buff] of this.buffs.entries()) {
      buff.remainingMs -= deltaMs;
      if (buff.remainingMs <= 0) {
        this.buffs.delete(key);
      }
    }

    this.model.setOpacity(this.hasBuff('stealth') ? 0.42 : 1);

    this.shieldSphere.visible = this.hasBuff('manaShield') || this.hasBuff('sanctuaryShield');
    if (this.shieldSphere.visible) {
      this.shieldSphere.rotation.y += dt * 1.4;
      this.shieldSphere.rotation.x += dt * 0.5;
    }

    const buffMat = this.buffAuraRing.material as THREE.MeshBasicMaterial;
    if (this.hasBuff('warCry')) {
      this.buffAuraRing.visible = true;
      buffMat.color.setHex(0xef4444);
    } else if (this.hasBuff('sanctuaryShield')) {
      this.buffAuraRing.visible = true;
      buffMat.color.setHex(0xfb7185);
    } else if (this.hasBuff('holyBlessing')) {
      this.buffAuraRing.visible = true;
      buffMat.color.setHex(0xfacc15);
    } else if (this.hasBuff('critHaste')) {
      this.buffAuraRing.visible = true;
      buffMat.color.setHex(0xf43f5e);
    } else if (this.hasBuff('bladeDance')) {
      this.buffAuraRing.visible = true;
      buffMat.color.setHex(0x14b8a6);
    } else if (this.hasBuff('burning')) {
      this.buffAuraRing.visible = true;
      buffMat.color.setHex(0xf97316);
    } else if (this.hasBuff('chilled')) {
      this.buffAuraRing.visible = true;
      buffMat.color.setHex(0x38bdf8);
    } else {
      this.buffAuraRing.visible = false;
    }
    if (this.buffAuraRing.visible) {
      this.buffAuraRing.rotation.z += dt * 2.2;
    }

    const dirX = Math.cos(this.facingAngle);
    const dirY = Math.sin(this.facingAngle);
    this.aimArrow.position.set(dirX * 1.15, 0.14, dirY * 1.15);
    this.aimArrow.rotation.y = -this.facingAngle;

    // 自然回血回魔與灼燒持續扣血
    this.regenAccumulator += deltaMs;
    if (this.regenAccumulator >= 500) {
      const sec = this.regenAccumulator / 1000;
      this.regenAccumulator = 0;
      const inSafe = isInsideSafeZone(this.x, this.y, activeMap);
      const safeBonus = inSafe ? 2.5 : 1;
      const mpBlessingMult = this.hasBuff('holyBlessing') ? 2.2 : 1;

      if (!inSafe && this.hasBuff('burning')) {
        const burnLv = this.getBuffLevel('burning');
        const burnDmg = Math.max(4, Math.round(this.derived.maxHp * (0.014 * burnLv)));
        this.state.hp = Math.max(1, this.state.hp - burnDmg);
        this.vfx.spawnFloatingText(this.x, this.y, `🔥-${burnDmg}`, '#fb923c', 15, 2.75);
      } else if (this.state.hp < this.derived.maxHp) {
        this.state.hp = Math.min(
          this.derived.maxHp,
          this.state.hp + this.derived.hpRegenPerSec * sec * safeBonus,
        );
      }

      if (this.state.mp < this.derived.maxMp) {
        this.state.mp = Math.min(
          this.derived.maxMp,
          this.state.mp + this.derived.mpRegenPerSec * sec * safeBonus * mpBlessingMult,
        );
      }
    }

    this.walkPhase += deltaMs * (this.isMoving ? 0.017 : 0.0035);
    let attackPunch = 0;
    if (this.swingTimerMs > 0) {
      const progress = 1 - this.swingTimerMs / Math.max(1, this.swingDurationMs);
      if (this.state.classId === 'archer') {
        // 弓箭手三段式：快速拉弓 (0~40%) → 滿弓定格 (40~72%) → 鬆弦回彈 (72~100%)
        if (progress < 0.4) {
          attackPunch = progress / 0.4;
        } else if (progress < 0.72) {
          attackPunch = 1;
        } else {
          attackPunch = Math.max(0, 1 - (progress - 0.72) / 0.28);
        }
      } else {
        attackPunch = Math.sin(progress * Math.PI);
      }
    }

    this.model.syncTransform(this.x, this.y, this.facingAngle, deltaMs, {
      isMoving: this.isMoving,
      walkPhase: this.walkPhase,
      attackPunch,
    });
  }

  takeDamage(
    rawAttack: number,
    sourceX: number,
    sourceY: number,
  ): { tookDamage: boolean; died: boolean; damage: number } {
    if (this.invulnTimerMs > 0 || isInsideSafeZone(this.x, this.y, this.state.mapId)) {
      return { tookDamage: false, died: false, damage: 0 };
    }

    if (Math.random() < this.getEffectiveEvasion()) {
      this.invulnTimerMs = 260;
      this.vfx.spawnFloatingText(this.x, this.y, 'MISS!', '#5eead4', 18, 2.7);
      return { tookDamage: false, died: false, damage: 0 };
    }

    let damage = CombatSystem.rollMonsterDamage(rawAttack, this.getEffectiveDefense());

    const wc = this.getBuffLevel('warCry');
    if (wc > 0) {
      damage = Math.max(1, Math.round(damage * (1 - (0.2 + wc * 0.04))));
    }

    if (this.hasBuff('sanctuaryShield')) {
      damage = Math.max(1, Math.round(damage * 0.75));
    }

    const ms = this.getBuffLevel('manaShield');
    if (ms > 0 && this.state.mp > 0) {
      const dmgPerMp = 1.8 + (ms - 1) * 0.35;
      const desiredAbsorb = Math.round(damage * 0.8);
      const mpNeeded = Math.ceil(desiredAbsorb / dmgPerMp);
      const mpSpent = Math.min(Math.floor(this.state.mp), mpNeeded);
      const absorbed = Math.min(damage, Math.round(mpSpent * dmgPerMp));
      this.state.mp = Math.max(0, this.state.mp - mpSpent);
      damage = Math.max(0, damage - absorbed);
      this.vfx.spawnFloatingText(this.x, this.y, `護盾 -${mpSpent} MP`, '#93c5fd', 14, 3.0);
      if (this.state.mp <= 0) {
        this.buffs.delete('manaShield');
      }
    }

    this.state.hp = Math.max(0, Math.floor(this.state.hp) - damage);
    this.invulnTimerMs = 400;

    if (damage > 0) {
      this.model.triggerHitFlash(130);
      const angle = Math.atan2(this.y - sourceY, this.x - sourceX);
      this.knockVx = Math.cos(angle) * 195;
      this.knockVy = Math.sin(angle) * 195;
      this.knockbackTimerMs = 140;

      this.vfx.spawnFloatingText(this.x, this.y, `-${damage}`, '#f87171', 20, 2.7);
      this.vfx.shakeCamera(110, 0.22);
    }

    if (this.state.hp <= 0) {
      return { tookDamage: true, died: true, damage };
    }
    return { tookDamage: damage > 0, died: false, damage };
  }

  healHp(amount: number, showText = true): number {
    const actual = Math.min(this.derived.maxHp - Math.floor(this.state.hp), Math.round(amount));
    this.state.hp = Math.min(this.derived.maxHp, this.state.hp + amount);
    if (showText && actual > 0) {
      this.vfx.spawnFloatingText(this.x, this.y, `+${actual} HP`, '#4ade80', 18, 2.8);
    }
    return actual;
  }

  respawnInTown(): void {
    this.buffs.clear();
    this.recalculateDerivedStats();
    this.state.mapId = 'dawn_town';
    this.state.hp = this.derived.maxHp;
    this.state.mp = this.derived.maxMp;
    this.x = PLAYER_SPAWN.x;
    this.y = PLAYER_SPAWN.y;
    this.stopMovement();
    this.invulnTimerMs = 1200;
    this.vfx.spawnBurstParticles(this.x, this.y, 0x2dd4bf, 14, 95, 1.1);
    this.vfx.spawnFloatingText(this.x, this.y, '已於晨光鎮復活', '#5eead4', 18, 3.0);
  }

  fullHeal(): void {
    this.buffs.delete('chilled');
    this.buffs.delete('burning');
    this.recalculateDerivedStats();
    this.state.hp = this.derived.maxHp;
    this.state.mp = this.derived.maxMp;
    this.vfx.spawnBurstParticles(this.x, this.y, 0x2dd4bf, 14, 90, 1.1);
    this.vfx.spawnRingWave(this.x, this.y, 75, 0x2dd4bf, 360);
    this.vfx.spawnFloatingText(this.x, this.y, 'HP / MP 已全滿！', '#4ade80', 18, 2.9);
  }

  useHpPotion(forceLarge?: boolean): { used: boolean; message: string } {
    const items = this.state.inventory.items;
    const preferLarge = forceLarge ?? this.state.level >= 10;
    let useId: 'hp_potion' | 'hp_potion_lg' | null = null;
    if (preferLarge && items.hp_potion_lg > 0) useId = 'hp_potion_lg';
    else if (items.hp_potion > 0) useId = 'hp_potion';
    else if (items.hp_potion_lg > 0) useId = 'hp_potion_lg';

    if (!useId) {
      return { used: false, message: '背包中沒有紅藥水！' };
    }
    if (this.state.hp >= this.derived.maxHp) {
      return { used: false, message: '目前生命值已滿。' };
    }

    const cfg = ITEM_CONFIGS[useId];
    const baseMin = cfg.healAmount ?? 60;
    const pct = cfg.healPct ?? 0.45;
    const heal = Math.max(baseMin, Math.round(this.derived.maxHp * pct));
    items[useId] -= 1;
    this.state.hp = Math.min(this.derived.maxHp, this.state.hp + heal);
    this.vfx.spawnBurstParticles(this.x, this.y, 0x4ade80, 10, 65, 1.1);
    this.vfx.spawnFloatingText(this.x, this.y, `+${heal} HP`, '#4ade80', 18, 2.8);
    return { used: true, message: `飲用${cfg.name}，回復 ${heal} HP。` };
  }

  useMpPotion(forceLarge?: boolean): { used: boolean; message: string } {
    const items = this.state.inventory.items;
    const preferLarge = forceLarge ?? this.state.level >= 10;
    let useId: 'mp_potion' | 'mp_potion_lg' | null = null;
    if (preferLarge && items.mp_potion_lg > 0) useId = 'mp_potion_lg';
    else if (items.mp_potion > 0) useId = 'mp_potion';
    else if (items.mp_potion_lg > 0) useId = 'mp_potion_lg';

    if (!useId) {
      return { used: false, message: '背包中沒有藍藥水！' };
    }
    if (this.state.mp >= this.derived.maxMp) {
      return { used: false, message: '目前魔力值已滿。' };
    }

    const cfg = ITEM_CONFIGS[useId];
    const baseMin = cfg.mpAmount ?? 45;
    const pct = cfg.mpPct ?? 0.45;
    const restore = Math.max(baseMin, Math.round(this.derived.maxMp * pct));
    items[useId] -= 1;
    this.state.mp = Math.min(this.derived.maxMp, this.state.mp + restore);
    this.vfx.spawnBurstParticles(this.x, this.y, 0x3b82f6, 10, 65, 1.1);
    this.vfx.spawnFloatingText(this.x, this.y, `+${restore} MP`, '#60a5fa', 18, 2.8);
    return { used: true, message: `飲用${cfg.name}，回復 ${restore} MP。` };
  }

  addItem(itemId: ItemId, qty: number): void {
    this.state.inventory.items[itemId] = (this.state.inventory.items[itemId] ?? 0) + qty;
  }

  addGold(amount: number): void {
    this.state.gold += amount;
  }

  addExp(amount: number): boolean {
    this.state.exp += amount;
    let leveledUp = false;
    while (this.state.exp >= getExpToNextLevel(this.state.level)) {
      this.state.exp -= getExpToNextLevel(this.state.level);
      this.state.level += 1;
      this.state.statPoints += STAT_POINTS_PER_LEVEL;
      this.state.skillPoints += SKILL_POINTS_PER_LEVEL;
      this.recalculateDerivedStats();
      this.state.hp = this.derived.maxHp;
      this.state.mp = this.derived.maxMp;
      leveledUp = true;
    }
    if (leveledUp) this.playLevelUpEffect();
    return leveledUp;
  }

  debugGrantLevels(levels = 5): void {
    this.state.level += levels;
    this.state.statPoints += levels * STAT_POINTS_PER_LEVEL;
    this.state.skillPoints += levels * SKILL_POINTS_PER_LEVEL;
    this.state.inventory.items.hp_potion += 3;
    this.state.inventory.items.mp_potion += 5;
    this.state.inventory.items.hp_potion_lg += 3;
    this.state.inventory.items.mp_potion_lg += 3;
    this.state.inventory.items.mithril_ore += 4;
    this.state.inventory.items.dragon_crystal += 4;
    this.recalculateDerivedStats();
    this.state.hp = this.derived.maxHp;
    this.state.mp = this.derived.maxMp;
    this.playLevelUpEffect();
  }

  private playLevelUpEffect(): void {
    this.vfx.spawnHolyPillar(this.x, this.y, 48, 0xfacc15, 700);
    this.vfx.spawnRingWave(this.x, this.y, 110, 0xfacc15, 450);
    this.vfx.spawnBurstParticles(this.x, this.y, 0xfacc15, 22, 130, 1.3);
    this.vfx.spawnFloatingText(this.x, this.y, `LEVEL UP! Lv.${this.state.level}`, '#fde047', 22, 3.2);
  }

  allocateStat(stat: StatKey): boolean {
    if (this.state.statPoints <= 0) return false;
    const prevMaxHp = this.derived.maxHp;
    const prevMaxMp = this.derived.maxMp;
    this.state.statPoints -= 1;
    this.state.stats[stat] += 1;
    this.recalculateDerivedStats();
    if (this.derived.maxHp > prevMaxHp) {
      this.state.hp = Math.min(this.derived.maxHp, this.state.hp + (this.derived.maxHp - prevMaxHp));
    }
    if (this.derived.maxMp > prevMaxMp) {
      this.state.mp = Math.min(this.derived.maxMp, this.state.mp + (this.derived.maxMp - prevMaxMp));
    }
    return true;
  }

  equipWeapon(uid: string): boolean {
    const found = this.state.inventory.weapons.find((w) => w.uid === uid);
    if (!found) return false;
    const cfg = WEAPON_CONFIGS[found.weaponId];
    if (!cfg || (cfg.requiredClass ?? cfg.classId) !== this.state.classId) {
      return false;
    }
    this.state.equippedWeaponUid = found.uid;
    this.recalculateDerivedStats();
    this.redrawWeaponVisual();
    return true;
  }

  exportSaveData(): SaveData {
    const cloned = JSON.parse(JSON.stringify(this.state)) as SaveData;
    const inTower = cloned.mapId === 'endless_tower';
    return {
      ...cloned,
      mapId: inTower ? 'dawn_town' : cloned.mapId,
      hp: Math.max(1, Math.round(this.state.hp)),
      mp: Math.max(0, Math.round(this.state.mp)),
      position: inTower
        ? { x: PLAYER_SPAWN.x, y: PLAYER_SPAWN.y }
        : {
            x: Math.round(this.x),
            y: Math.round(this.y),
          },
      savedAt: new Date().toISOString(),
    };
  }

  dispose(): void {
    this.scene.remove(this.model.group);
    this.model.dispose();
    this.enhanceAuraRing.geometry.dispose();
    (this.enhanceAuraRing.material as THREE.Material).dispose();
    this.buffAuraRing.geometry.dispose();
    (this.buffAuraRing.material as THREE.Material).dispose();
    this.shieldSphere.geometry.dispose();
    (this.shieldSphere.material as THREE.Material).dispose();
    this.aimArrow.geometry.dispose();
    (this.aimArrow.material as THREE.Material).dispose();
  }
}
