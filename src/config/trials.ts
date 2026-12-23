import {
  GEAR_CONFIGS,
  getRandomTowerExclusiveGear,
  rollAffixesForTier,
} from './gear';
import { getClassWeaponForTier, getRandomTowerExclusiveWeapon, WEAPON_CONFIGS } from './weapons';
import { createWeaponUid } from '../systems/SaveSystem';
import {
  ClassId,
  EquipQuality,
  MarketAttachment,
  MonsterId,
  OreItemId,
  TrialId,
  TrialStageConfig,
} from '../types/game';

export const TRIAL_TIME_LIMIT_MS = 120_000; // 120 秒限時
export const TRIAL_STAR_3_MS = 45_000; // ≤45 秒 3 星
export const TRIAL_STAR_2_MS = 75_000; // ≤75 秒 2 星

export const TRIAL_STAGES: TrialStageConfig[] = [
  {
    id: 'trial_10',
    name: 'Lv.10 古墓試煉',
    recommendedLevel: 10,
    subtitle: '骷髏兵 ×4 ＋ 強化古墓骸骨魔王',
    themeColor: '#a855f7',
    timeLimitMs: TRIAL_TIME_LIMIT_MS,
    spawns: [
      { monsterId: 'skeleton', count: 4, hpMult: 1.25, atkMult: 1.1 },
      { monsterId: 'boss_lich', count: 1, hpMult: 1.35, atkMult: 1.15, isBoss: true },
    ],
    rewardGold: 400,
    rewardOreId: 'iron_ore',
    rewardOreQty: 8,
    equipTier: 3,
    rewardEquipSummary: '保底 稀有～史詩 裝備 1 件',
    minQuality: 'rare',
    maxQuality: 'epic',
    mythicChance: 0,
  },
  {
    id: 'trial_20',
    name: 'Lv.20 霜原試煉',
    recommendedLevel: 20,
    subtitle: '雪原冰狼 ×3 ＋ 寒霜巨人 ×2 ＋ 強化寒冰魔龍',
    themeColor: '#0ea5e9',
    timeLimitMs: TRIAL_TIME_LIMIT_MS,
    spawns: [
      { monsterId: 'ice_wolf', count: 3, hpMult: 1.25, atkMult: 1.12 },
      { monsterId: 'frost_giant', count: 2, hpMult: 1.3, atkMult: 1.12 },
      { monsterId: 'boss_frost_dragon', count: 1, hpMult: 1.4, atkMult: 1.15, isBoss: true },
    ],
    rewardGold: 800,
    rewardOreId: 'mithril_ore',
    rewardOreQty: 8,
    equipTier: 4,
    rewardEquipSummary: '保底 史詩～傳說 裝備 1 件',
    minQuality: 'epic',
    maxQuality: 'legendary',
    mythicChance: 0,
  },
  {
    id: 'trial_30',
    name: 'Lv.30 深淵試煉',
    recommendedLevel: 30,
    subtitle: '熔岩蜥蜴人 ×3 ＋ 火焰魔像 ×2 ＋ 強化深淵炎龍',
    themeColor: '#f97316',
    timeLimitMs: TRIAL_TIME_LIMIT_MS,
    spawns: [
      { monsterId: 'lava_lizard', count: 3, hpMult: 1.3, atkMult: 1.15 },
      { monsterId: 'flame_golem', count: 2, hpMult: 1.35, atkMult: 1.15 },
      { monsterId: 'boss_flame_dragon', count: 1, hpMult: 1.35, atkMult: 1.15, isBoss: true },
    ],
    rewardGold: 1500,
    rewardOreId: 'dragon_crystal',
    rewardOreQty: 6,
    equipTier: 5,
    rewardEquipSummary: '保底 傳說 裝備 1 件（20% 出神話紅裝）',
    minQuality: 'legendary',
    maxQuality: 'mythic',
    mythicChance: 0.2,
  },
  {
    id: 'trial_40',
    name: 'Lv.40 冰火雙龍',
    recommendedLevel: 40,
    subtitle: '同時挑戰：強化寒冰魔龍 ＋ 強化深淵炎龍',
    themeColor: '#ec4899',
    timeLimitMs: TRIAL_TIME_LIMIT_MS,
    spawns: [
      { monsterId: 'boss_frost_dragon', count: 1, hpMult: 2.35, atkMult: 1.55, isBoss: true },
      { monsterId: 'boss_flame_dragon', count: 1, hpMult: 1.85, atkMult: 1.35, isBoss: true },
    ],
    rewardGold: 2800,
    rewardOreId: 'dragon_crystal',
    rewardOreQty: 12,
    equipTier: 5,
    rewardEquipSummary: '保底 傳說 以上（55% 高機率出神話紅裝！）',
    minQuality: 'legendary',
    maxQuality: 'mythic',
    mythicChance: 0.55,
  },
  {
    id: 'trial_50',
    name: 'Lv.50 終焉三王',
    recommendedLevel: 50,
    subtitle: '終極亂戰：強化骸骨魔王 ＋ 寒冰魔龍 ＋ 深淵炎龍',
    themeColor: '#dc2626',
    timeLimitMs: TRIAL_TIME_LIMIT_MS,
    spawns: [
      { monsterId: 'boss_lich', count: 1, hpMult: 4.2, atkMult: 2.2, isBoss: true },
      { monsterId: 'boss_frost_dragon', count: 1, hpMult: 3.0, atkMult: 1.85, isBoss: true },
      { monsterId: 'boss_flame_dragon', count: 1, hpMult: 2.35, atkMult: 1.55, isBoss: true },
    ],
    rewardGold: 5000,
    rewardOreId: 'dragon_crystal',
    rewardOreQty: 20,
    equipTier: 5,
    rewardEquipSummary: '100% 保底 隨機職業神話紅裝 1 件！',
    minQuality: 'mythic',
    maxQuality: 'mythic',
    mythicChance: 1.0,
  },
];

export const TRIAL_STAGE_MAP: Record<TrialId, TrialStageConfig> = {
  trial_10: TRIAL_STAGES[0],
  trial_20: TRIAL_STAGES[1],
  trial_30: TRIAL_STAGES[2],
  trial_40: TRIAL_STAGES[3],
  trial_50: TRIAL_STAGES[4],
};

export function computeTrialStars(elapsedMs: number): 1 | 2 | 3 {
  if (elapsedMs <= TRIAL_STAR_3_MS) return 3;
  if (elapsedMs <= TRIAL_STAR_2_MS) return 2;
  return 1;
}

export function formatStarDisplay(stars: number): string {
  const s = Math.max(0, Math.min(3, Math.floor(stars)));
  return '★'.repeat(s) + '☆'.repeat(3 - s);
}

/** 依試煉關卡保底規則擲出 1 件裝備（武器或防具，神話紅裝從全職業專屬魔塔池抽取） */
export function rollTrialEquipmentReward(
  stage: TrialStageConfig,
  playerClassId: ClassId,
): MarketAttachment {
  let quality: EquipQuality = stage.minQuality;
  if (stage.mythicChance >= 1.0) {
    quality = 'mythic';
  } else if (stage.mythicChance > 0 && Math.random() < stage.mythicChance) {
    quality = 'mythic';
  } else if (stage.minQuality !== stage.maxQuality) {
    // rare~epic 或 epic~legendary
    quality = Math.random() < 0.45 ? stage.maxQuality : stage.minQuality;
  }

  // 神話紅裝：100% 隨機抽取全 5 職業專屬神裝（武器或防具）
  if (quality === 'mythic') {
    if (Math.random() < 0.55) {
      const wCfg = getRandomTowerExclusiveWeapon();
      return {
        kind: 'weapon',
        weapon: {
          uid: createWeaponUid(wCfg.id),
          weaponId: wCfg.id,
          enhanceLevel: 0,
          bonusAttackFromSmithing: 0,
          quality: 'mythic',
          affixes: rollAffixesForTier(wCfg.tier, 'mythic'),
        },
      };
    }
    const gCfg = getRandomTowerExclusiveGear();
    return {
      kind: 'gear',
      gearId: gCfg.id,
      roll: {
        quality: 'mythic',
        affixes: rollAffixesForTier(gCfg.tier, 'mythic'),
      },
    };
  }

  // 非神話：60% 給予玩家本職業高階武器，40% 給予同階防具／飾品
  if (Math.random() < 0.6) {
    const wCfg = getClassWeaponForTier(playerClassId, stage.equipTier);
    return {
      kind: 'weapon',
      weapon: {
        uid: createWeaponUid(wCfg.id),
        weaponId: wCfg.id,
        enhanceLevel: 0,
        bonusAttackFromSmithing: 0,
        quality,
        affixes: rollAffixesForTier(wCfg.tier, quality),
      },
    };
  }

  const tierGears = Object.values(GEAR_CONFIGS).filter(
    (g) => g.tier === stage.equipTier && (!g.requiredClass || g.requiredClass === playerClassId),
  );
  const chosenGear =
    tierGears.length > 0
      ? tierGears[Math.floor(Math.random() * tierGears.length)]
      : getRandomTowerExclusiveGear();
  return {
    kind: 'gear',
    gearId: chosenGear.id,
    roll: {
      quality,
      affixes: rollAffixesForTier(chosenGear.tier, quality),
    },
  };
}

export function getTrialOreLabel(oreId: OreItemId): string {
  if (oreId === 'dragon_crystal') return '龍晶原石';
  if (oreId === 'mithril_ore') return '秘銀礦石';
  return '鐵礦石';
}

export function getWeaponNameSafe(weaponId: keyof typeof WEAPON_CONFIGS): string {
  return WEAPON_CONFIGS[weaponId]?.name ?? weaponId;
}

export type { MonsterId };
