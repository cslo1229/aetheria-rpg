import {
  ClassId,
  DerivedStats,
  GearId,
  GearSlot,
  OwnedGearRoll,
  OwnedWeapon,
  PlayerStats,
} from '../types/game';
import { CLASS_CONFIGS } from './classes';
import { aggregateEquippedAffixes, EQUIP_QUALITY_ORDER, GEAR_CONFIGS } from './gear';
import { computeWeaponTotalAttack, WEAPON_CONFIGS } from './weapons';

export const GAME_WIDTH = 1280;
export const GAME_HEIGHT = 720;

export const WORLD_WIDTH = 3200;
export const WORLD_HEIGHT = 1800;
export const TILE_SIZE = 40;

export const LEGACY_SAVE_STORAGE_KEY = 'aetheria_rpg_save_v1';
export const SAVE_STORAGE_KEY = LEGACY_SAVE_STORAGE_KEY;
export const SAVE_SLOTS_STORAGE_KEY = 'aetheria_rpg_slots_v4';
export const SAVE_VERSION = 4;

export const RECALL_COOLDOWN_MS = 15000;

export const STAT_POINTS_PER_LEVEL = 5;
export const SKILL_POINTS_PER_LEVEL = 1;

/** 測試除錯開關：設為 false 即可隱藏角色面板中的「+5 級 / +5 SP」除錯按鈕 */
export const ENABLE_DEBUG_TOOLS = true;

export interface ServerEventSettings {
  expMultiplier: number;
  goldMultiplier: number;
  dropMultiplier: number;
  bannerText: string;
}

export const DEFAULT_SERVER_EVENT_SETTINGS: ServerEventSettings = {
  expMultiplier: 1,
  goldMultiplier: 1,
  dropMultiplier: 1,
  bannerText: '',
};

let currentServerEventSettings: ServerEventSettings = { ...DEFAULT_SERVER_EVENT_SETTINGS };

function sanitizeMultiplier(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(num) || num <= 0) return 1;
  return Math.max(0.1, Math.min(20, Math.round(num * 100) / 100));
}

export function sanitizeServerEventSettings(raw?: unknown): ServerEventSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SERVER_EVENT_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  const bannerText =
    typeof obj.bannerText === 'string' ? obj.bannerText.trim().slice(0, 80) : '';
  return {
    expMultiplier: sanitizeMultiplier(obj.expMultiplier),
    goldMultiplier: sanitizeMultiplier(obj.goldMultiplier),
    dropMultiplier: sanitizeMultiplier(obj.dropMultiplier),
    bannerText,
  };
}

export function getServerEventSettings(): ServerEventSettings {
  return currentServerEventSettings;
}

export function setServerEventSettings(next: ServerEventSettings): ServerEventSettings {
  currentServerEventSettings = sanitizeServerEventSettings(next);
  return currentServerEventSettings;
}

export function getExpToNextLevel(level: number): number {
  return Math.floor(100 * Math.pow(level, 1.75) + level * 40);
}

export function getProfessionExpToNext(level: number): number {
  return Math.floor(40 * Math.pow(level, 1.25));
}

export function computeDerivedStats(
  classId: ClassId,
  level: number,
  baseStats: PlayerStats,
  equippedWeapon: OwnedWeapon,
  equippedGear?: Record<GearSlot, GearId | null>,
  gearRolls?: Partial<Record<GearId, OwnedGearRoll>>,
  guildHpBonusPct = 0,
  isAwakened = false,
): DerivedStats {
  const classCfg = CLASS_CONFIGS[classId];
  const weaponCfg = WEAPON_CONFIGS[equippedWeapon.weaponId];
  const weaponAtk = computeWeaponTotalAttack(equippedWeapon);
  const weaponPerk =
    weaponCfg.mythicPerkId && (!weaponCfg.requiredClass || weaponCfg.requiredClass === classId)
      ? weaponCfg.mythicPerkId
      : undefined;
  const affixTotals = aggregateEquippedAffixes(
    equippedWeapon,
    equippedGear,
    gearRolls,
    weaponPerk,
    classId,
  );

  let gearHp = 0;
  let gearMp = 0;
  let gearDef = 0;
  let gearAtk = 0;
  let gearCrit = 0;

  if (equippedGear) {
    for (const slot of ['helm', 'armor', 'accessory'] as GearSlot[]) {
      const gid = equippedGear[slot];
      if (gid && GEAR_CONFIGS[gid]) {
        const g = GEAR_CONFIGS[gid];
        if (g.requiredClass && g.requiredClass !== classId) continue;
        gearHp += g.bonusHp;
        gearMp += g.bonusMp;
        gearDef += g.bonusDef;
        gearAtk += g.bonusAtk;
        gearCrit += g.bonusCrit;
      }
    }
  }

  const awakenStatMult = isAwakened ? 1.12 : 1;
  const totalStr = Math.floor((baseStats.str + (weaponCfg.bonusStat?.str ?? 0)) * awakenStatMult);
  const totalDex = Math.floor((baseStats.dex + (weaponCfg.bonusStat?.dex ?? 0)) * awakenStatMult);
  const totalInt = Math.floor((baseStats.int + (weaponCfg.bonusStat?.int ?? 0)) * awakenStatMult);
  const totalCon = Math.floor((baseStats.con + (weaponCfg.bonusStat?.con ?? 0)) * awakenStatMult);

  const classHpBonus =
    classId === 'warrior' ? 45 : classId === 'priest' ? 20 : classId === 'thief' ? 10 : 0;
  const classMpBonus =
    classId === 'wizard' ? 45 : classId === 'priest' ? 38 : classId === 'archer' ? 10 : 0;

  const baseMaxHp = Math.floor(
    95 + level * 18 + totalCon * 14 + classHpBonus + gearHp + affixTotals.flatHp,
  );
  const clampedGuildHpPct = Math.max(0, Math.min(30, guildHpBonusPct));
  const maxHp = Math.floor(baseMaxHp * (1 + clampedGuildHpPct / 100));
  const maxMp = Math.floor(
    55 + level * 9 + totalInt * 10 + classMpBonus + gearMp + affixTotals.flatMp,
  );

  let physicalAttack: number;
  if (classId === 'archer') {
    physicalAttack = Math.floor(
      10 + totalStr * 1.6 + totalDex * 2.2 + weaponAtk + gearAtk + affixTotals.flatPhysAtk,
    );
  } else if (classId === 'thief') {
    physicalAttack = Math.floor(
      10 + totalStr * 1.9 + totalDex * 2.1 + weaponAtk + gearAtk + affixTotals.flatPhysAtk,
    );
  } else {
    physicalAttack = Math.floor(
      12 + totalStr * 2.8 + totalDex * 0.6 + weaponAtk + gearAtk + affixTotals.flatPhysAtk,
    );
  }

  const magicAttack = Math.floor(
    12 + totalInt * 3.1 + weaponAtk + gearAtk + affixTotals.flatMagicAtk,
  );

  const defense = Math.floor(
    2 +
      totalCon * 0.85 +
      (classId === 'warrior' ? 5 : classId === 'priest' ? 3 : 0) +
      gearDef +
      affixTotals.flatDef,
  );

  const baseCrit = classId === 'thief' ? 0.14 : classId === 'archer' ? 0.1 : 0.06;
  const critChance = Math.min(0.75, baseCrit + totalDex * 0.013 + gearCrit);

  const baseEvasion = classId === 'thief' ? 0.12 : classId === 'archer' ? 0.06 : 0.02;
  const evasionChance = Math.min(0.42, baseEvasion + totalDex * 0.004);

  const speedFactor = Math.max(0.5, 1 - totalDex * 0.013);
  const attackIntervalMs = Math.max(185, Math.floor(classCfg.baseAttackIntervalMs * speedFactor));

  const baseMove = Math.min(355, Math.floor(classCfg.baseMoveSpeed + totalDex * 1.35));
  const moveSpeed = Math.min(440, Math.floor(baseMove * (1 + affixTotals.moveSpeedPct)));

  const hpRegenPerSec = 1.4 + totalCon * 0.24;
  const mpRegenPerSec = 2.6 + totalInt * 0.4;

  return {
    maxHp,
    maxMp,
    physicalAttack,
    magicAttack,
    defense,
    critChance,
    evasionChance,
    attackIntervalMs,
    moveSpeed,
    hpRegenPerSec,
    mpRegenPerSec,
    affixTotals,
  };
}

/** 綜合戰力評分（供角色面板與 Firestore 綜合戰力排行榜使用，納入神話／詞條與強化加權） */
export function computeCombatPower(
  level: number,
  derived: DerivedStats,
  equippedWeapon: OwnedWeapon,
  equippedGear?: Record<GearSlot, GearId | null>,
  gearRolls?: Partial<Record<GearId, OwnedGearRoll>>,
): number {
  const mainAtk = Math.max(derived.physicalAttack, derived.magicAttack);
  const at = derived.affixTotals;

  let qualityScore =
    Math.max(0, EQUIP_QUALITY_ORDER.indexOf(equippedWeapon.quality)) * 90 +
    equippedWeapon.enhanceLevel * 45 +
    equippedWeapon.affixes.length * 35;

  if (equippedGear && gearRolls) {
    for (const slot of ['helm', 'armor', 'accessory'] as GearSlot[]) {
      const gid = equippedGear[slot];
      if (!gid) continue;
      const roll = gearRolls[gid];
      if (roll) {
        qualityScore +=
          Math.max(0, EQUIP_QUALITY_ORDER.indexOf(roll.quality)) * 75 +
          roll.affixes.length * 30;
      }
    }
  }

  const affixScore =
    Math.round(at.lifestealPct * 1200) +
    Math.round(at.cdrPct * 900) +
    Math.round(at.critDamageBonus * 800) +
    Math.round(at.bossDamageBonus * 850) +
    Math.round(at.moveSpeedPct * 400) +
    at.activePerks.length * 320;

  return Math.round(
    level * 30 +
      mainAtk * 5.2 +
      derived.defense * 4.5 +
      derived.maxHp * 0.55 +
      derived.maxMp * 0.35 +
      derived.critChance * 420 +
      qualityScore +
      affixScore,
  );
}
