import {
  AffixTotals,
  AffixType,
  ClassId,
  EquipAffix,
  EquipQuality,
  GearConfig,
  GearId,
  GearSlot,
  MythicPerkId,
  OreItemId,
  OwnedGearRoll,
  OwnedWeapon,
} from '../types/game';

export const SHOP_POTION_PRICES = {
  hp_potion: 25,
  mp_potion: 25,
  hp_potion_lg: 75,
  mp_potion_lg: 75,
} as const;

export const GEAR_CONFIGS: Record<GearId, GearConfig> = {
  // === 頭盔 (Helm) ===
  leather_hood: {
    id: 'leather_hood',
    name: '冒險者皮帽',
    slot: 'helm',
    tier: 1,
    rarity: 'common',
    price: 65,
    color: 0xa16207,
    visualStyle: 'standard',
    bonusHp: 25,
    bonusMp: 10,
    bonusDef: 3,
    bonusAtk: 0,
    bonusCrit: 0.02,
    description: '輕便耐用的旅人皮帽，提供基礎防禦與少許暴擊。',
  },
  knight_helm: {
    id: 'knight_helm',
    name: '精鋼騎士盔',
    slot: 'helm',
    tier: 2,
    rarity: 'rare',
    price: 190,
    color: 0x60a5fa,
    visualStyle: 'standard',
    bonusHp: 65,
    bonusMp: 20,
    bonusDef: 8,
    bonusAtk: 3,
    bonusCrit: 0.04,
    description: '以精鋼鍛造的王國頭盔，大幅提升生命與防禦。',
  },
  crown_of_dawn: {
    id: 'crown_of_dawn',
    name: '晨曦王者冠',
    slot: 'helm',
    tier: 3,
    rarity: 'epic',
    price: 440,
    color: 0xfacc15,
    emissiveColor: 0xca8a04,
    visualStyle: 'standard',
    bonusHp: 120,
    bonusMp: 60,
    bonusDef: 14,
    bonusAtk: 9,
    bonusCrit: 0.07,
    description: '閃耀金色晨光的傳奇王冠（古墓魔王有機率直接掉落）。',
  },
  frost_crown: {
    id: 'frost_crown',
    name: '寒冰晶冠',
    slot: 'helm',
    tier: 4,
    rarity: 'epic',
    price: 980,
    color: 0x7dd3fc,
    emissiveColor: 0x0284c7,
    visualStyle: 'frost',
    bonusHp: 230,
    bonusMp: 130,
    bonusDef: 24,
    bonusAtk: 18,
    bonusCrit: 0.09,
    description: '以霜風冰龍冰晶雕琢的寒冰王冠，大幅提升魔力與防禦（寒冰魔龍掉落或於瑪莎商店購買）。',
  },
  dragonlord_helm: {
    id: 'dragonlord_helm',
    name: '炎龍霸主冠',
    slot: 'helm',
    tier: 5,
    rarity: 'legendary',
    price: 2400,
    color: 0xf97316,
    emissiveColor: 0xdc2626,
    visualStyle: 'flame',
    bonusHp: 420,
    bonusMp: 220,
    bonusDef: 42,
    bonusAtk: 34,
    bonusCrit: 0.13,
    description: '深淵炎龍龍角鍛鑄的傳說戰冠，蘊含毀滅烈焰威能（深淵炎龍掉落或於瑪莎商店購買）。',
  },

  // === 鎧甲 (Armor) ===
  traveler_cloak: {
    id: 'traveler_cloak',
    name: '旅人披風甲',
    slot: 'armor',
    tier: 1,
    rarity: 'common',
    price: 85,
    color: 0x16a34a,
    visualStyle: 'standard',
    bonusHp: 40,
    bonusMp: 15,
    bonusDef: 5,
    bonusAtk: 0,
    bonusCrit: 0,
    description: '縫合護胸的翡翠披風，讓角色在野外更有安全感。',
  },
  silver_plate: {
    id: 'silver_plate',
    name: '白銀鎖子甲',
    slot: 'armor',
    tier: 2,
    rarity: 'rare',
    price: 230,
    color: 0x93c5fd,
    visualStyle: 'standard',
    bonusHp: 100,
    bonusMp: 35,
    bonusDef: 12,
    bonusAtk: 4,
    bonusCrit: 0.02,
    description: '亮銀色輕量鎖甲，同時兼顧高防禦與靈活性。',
  },
  aether_mantle: {
    id: 'aether_mantle',
    name: '星輝神聖戰甲',
    slot: 'armor',
    tier: 3,
    rarity: 'epic',
    price: 500,
    color: 0xc084fc,
    emissiveColor: 0x7e22ce,
    visualStyle: 'standard',
    bonusHp: 190,
    bonusMp: 85,
    bonusDef: 20,
    bonusAtk: 10,
    bonusCrit: 0.05,
    description: '蘊含星界魔力的紫色聖甲，大幅增強全能力並散發披風光韻。',
  },
  glacier_mantle: {
    id: 'glacier_mantle',
    name: '霜風冰晶戰甲',
    slot: 'armor',
    tier: 4,
    rarity: 'epic',
    price: 1100,
    color: 0x38bdf8,
    emissiveColor: 0x0369a1,
    visualStyle: 'frost',
    bonusHp: 340,
    bonusMp: 150,
    bonusDef: 36,
    bonusAtk: 20,
    bonusCrit: 0.07,
    description: '凝聚極北寒霜的晶甲披風，提供極高防禦與冰晶流光（寒冰魔龍掉落或瑪莎商店購買）。',
  },
  inferno_dragon_cape: {
    id: 'inferno_dragon_cape',
    name: '熾焰龍鱗聖甲',
    slot: 'armor',
    tier: 5,
    rarity: 'legendary',
    price: 2600,
    color: 0xef4444,
    emissiveColor: 0xb91c1c,
    visualStyle: 'flame',
    bonusHp: 580,
    bonusMp: 240,
    bonusDef: 58,
    bonusAtk: 38,
    bonusCrit: 0.1,
    description: '以深淵炎龍逆鱗編織的傳說披風戰甲，披掛赤紅烈焰光暈，攻防雙絕！',
  },

  // === 飾品 (Accessory) ===
  copper_ring: {
    id: 'copper_ring',
    name: '銅製護身戒',
    slot: 'accessory',
    tier: 1,
    rarity: 'common',
    price: 75,
    color: 0xf59e0b,
    visualStyle: 'standard',
    bonusHp: 15,
    bonusMp: 25,
    bonusDef: 2,
    bonusAtk: 4,
    bonusCrit: 0.03,
    description: '刻有祝福符文的戒環，均衡提升攻擊與魔力。',
  },
  wind_amulet: {
    id: 'wind_amulet',
    name: '疾風翡翠墜飾',
    slot: 'accessory',
    tier: 2,
    rarity: 'rare',
    price: 210,
    color: 0x2dd4bf,
    visualStyle: 'standard',
    bonusHp: 45,
    bonusMp: 50,
    bonusDef: 4,
    bonusAtk: 8,
    bonusCrit: 0.07,
    description: '凝聚微風之力的護符，顯著提高暴擊與輸出。',
  },
  lich_soul_gem: {
    id: 'lich_soul_gem',
    name: '古墓魔核寶石',
    slot: 'accessory',
    tier: 3,
    rarity: 'epic',
    price: 540,
    color: 0xe879f9,
    emissiveColor: 0xa21caf,
    visualStyle: 'standard',
    bonusHp: 90,
    bonusMp: 120,
    bonusDef: 8,
    bonusAtk: 16,
    bonusCrit: 0.1,
    description: '古墓骸骨魔王的魔力結晶，提供驚人的攻防與暴擊增幅！',
  },
  frost_heart_ring: {
    id: 'frost_heart_ring',
    name: '極寒冰心戒',
    slot: 'accessory',
    tier: 4,
    rarity: 'epic',
    price: 950,
    color: 0x67e8f9,
    emissiveColor: 0x0891b2,
    visualStyle: 'frost',
    bonusHp: 165,
    bonusMp: 185,
    bonusDef: 15,
    bonusAtk: 28,
    bonusCrit: 0.12,
    description: '環繞於身側的極冰晶核戒，爆發冰藍寒光與強大魔能。',
  },
  abyssal_heart: {
    id: 'abyssal_heart',
    name: '深淵炎龍魔核',
    slot: 'accessory',
    tier: 5,
    rarity: 'legendary',
    price: 2500,
    color: 0xfb923c,
    emissiveColor: 0xea580c,
    visualStyle: 'flame',
    bonusHp: 300,
    bonusMp: 320,
    bonusDef: 26,
    bonusAtk: 52,
    bonusCrit: 0.16,
    description: '深淵炎龍體內燃燒千年的傳說龍心，雙層烈焰光核環繞守護！',
  },

  // ==================== 第 5B 階段：無盡魔塔 5 職業專屬防具／飾品（T5） ====================
  dragonbone_helm: {
    id: 'dragonbone_helm',
    name: '不屈龍骨戰盔',
    slot: 'helm',
    tier: 5,
    rarity: 'mythic',
    price: 0,
    color: 0xdc2626,
    emissiveColor: 0x991b1b,
    visualStyle: 'flame',
    requiredClass: 'warrior',
    towerExclusive: true,
    mythicPerkId: 'warrior_aoe_25',
    bonusHp: 520,
    bonusMp: 180,
    bonusDef: 52,
    bonusAtk: 42,
    bonusCrit: 0.14,
    description: '【魔塔專屬・限戰士】遠古巨龍頭骨鍛成的猩紅戰盔，增幅旋風斬與裂地星爆範圍 +25%。',
  },
  nightstalker_cloak: {
    id: 'nightstalker_cloak',
    name: '夜行暗影披風',
    slot: 'armor',
    tier: 5,
    rarity: 'mythic',
    price: 0,
    color: 0x991b1b,
    emissiveColor: 0xdc2626,
    visualStyle: 'flame',
    requiredClass: 'thief',
    towerExclusive: true,
    mythicPerkId: 'thief_crit_haste',
    bonusHp: 460,
    bonusMp: 220,
    bonusDef: 44,
    bonusAtk: 48,
    bonusCrit: 0.18,
    description: '【魔塔專屬・限盜賊】暗紅影織披風，暴擊後 2 秒內移速與攻速 +20%。',
  },
  gale_feather: {
    id: 'gale_feather',
    name: '疾風羽飾',
    slot: 'accessory',
    tier: 5,
    rarity: 'mythic',
    price: 0,
    color: 0xf43f5e,
    emissiveColor: 0xbe123c,
    visualStyle: 'flame',
    requiredClass: 'archer',
    towerExclusive: true,
    mythicPerkId: 'archer_multishot_plus2',
    bonusHp: 350,
    bonusMp: 290,
    bonusDef: 30,
    bonusAtk: 58,
    bonusCrit: 0.2,
    description: '【魔塔專屬・限弓箭手】神話鳳羽雕琢的靈飾，多重箭額外 +2 支箭矢。',
  },
  arcane_sage_robe: {
    id: 'arcane_sage_robe',
    name: '奧術賢者袍',
    slot: 'armor',
    tier: 5,
    rarity: 'mythic',
    price: 0,
    color: 0xb91c1c,
    emissiveColor: 0xe11d48,
    visualStyle: 'flame',
    requiredClass: 'wizard',
    towerExclusive: true,
    mythicPerkId: 'wizard_mp_cost_minus20',
    bonusHp: 440,
    bonusMp: 420,
    bonusDef: 40,
    bonusAtk: 54,
    bonusCrit: 0.15,
    description: '【魔塔專屬・限法師】織入紅蓮奧術紋章的賢者長袍，所有技能 MP 消耗 -20%。',
  },
  angelic_halo: {
    id: 'angelic_halo',
    name: '天使光環飾品',
    slot: 'accessory',
    tier: 5,
    rarity: 'mythic',
    price: 0,
    color: 0xfb7185,
    emissiveColor: 0xe11d48,
    visualStyle: 'flame',
    requiredClass: 'priest',
    towerExclusive: true,
    mythicPerkId: 'priest_heal_shield',
    bonusHp: 420,
    bonusMp: 380,
    bonusDef: 36,
    bonusAtk: 50,
    bonusCrit: 0.14,
    description: '【魔塔專屬・限祭司】熾紅聖天使祝福光環，治癒之光與神聖新星額外賦予 3 秒減傷護盾。',
  },
};

export const GEAR_LIST: GearConfig[] = Object.values(GEAR_CONFIGS);
export const SHOP_GEAR_LIST: GearConfig[] = GEAR_LIST.filter((g) => !g.towerExclusive);
export const TOWER_EXCLUSIVE_GEAR_IDS: GearId[] = [
  'dragonbone_helm',
  'nightstalker_cloak',
  'gale_feather',
  'arcane_sage_robe',
  'angelic_halo',
];

export const GEAR_SLOT_LABELS: Record<GearSlot, string> = {
  helm: '頭飾',
  armor: '披甲',
  accessory: '飾品',
};

// ==================== 第 5A / 5B 階段：6 階品質、神話傳奇特效與隨機詞條池 ====================

export const MYTHIC_PERK_META: Record<
  MythicPerkId,
  { label: string; shortLabel: string; classId: ClassId }
> = {
  warrior_aoe_25: {
    label: '【破界戰意】旋風斬與裂地星爆範圍 +25%',
    shortLabel: '旋風／裂地範圍 +25%',
    classId: 'warrior',
  },
  thief_crit_haste: {
    label: '【幽影迅襲】暴擊後 2 秒內移速與攻速 +20%',
    shortLabel: '暴擊極速 +20% (2s)',
    classId: 'thief',
  },
  archer_multishot_plus2: {
    label: '【星殞箭陣】多重箭額外 +2 支箭矢',
    shortLabel: '多重箭 +2 支',
    classId: 'archer',
  },
  wizard_mp_cost_minus20: {
    label: '【虛空節能】所有技能 MP 消耗 -20%',
    shortLabel: '全技能耗魔 -20%',
    classId: 'wizard',
  },
  priest_heal_shield: {
    label: '【聖域庇護】治癒之光與神聖新星賦予 3 秒 25% 減傷護盾',
    shortLabel: '治療附 3s 減傷盾',
    classId: 'priest',
  },
};

export const CLASS_DEFAULT_MYTHIC_PERK: Record<ClassId, MythicPerkId> = {
  warrior: 'warrior_aoe_25',
  thief: 'thief_crit_haste',
  archer: 'archer_multishot_plus2',
  wizard: 'wizard_mp_cost_minus20',
  priest: 'priest_heal_shield',
};

export const EQUIP_QUALITY_ORDER: EquipQuality[] = [
  'common',
  'uncommon',
  'rare',
  'epic',
  'legendary',
  'mythic',
];

export const EQUIP_QUALITY_META: Record<
  EquipQuality,
  { label: string; color: string; bg: string; affixCount: number; beamColor?: number }
> = {
  common: { label: '普通', color: '#475569', bg: '#e2e8f0', affixCount: 0 },
  uncommon: { label: '精良', color: '#15803d', bg: '#dcfce7', affixCount: 1 },
  rare: { label: '稀有', color: '#1d4ed8', bg: '#dbeafe', affixCount: 2 },
  epic: { label: '史詩', color: '#7e22ce', bg: '#f3e8ff', affixCount: 3, beamColor: 0xa855f7 },
  legendary: { label: '傳說', color: '#b45309', bg: '#fef3c7', affixCount: 4, beamColor: 0xfacc15 },
  mythic: { label: '神話', color: '#dc2626', bg: '#fee2e2', affixCount: 4, beamColor: 0xef4444 },
};

export type EquipRollSource = 'mob' | 'shop' | 'craft' | 'boss';

const AFFIX_TYPES: AffixType[] = [
  'lifesteal',
  'cdr',
  'critDamage',
  'bossDamage',
  'moveSpeedPct',
  'flatPhysAtk',
  'flatMagicAtk',
  'flatDef',
  'flatHp',
  'flatMp',
];

export function isValidEquipQuality(v: unknown): v is EquipQuality {
  return typeof v === 'string' && v in EQUIP_QUALITY_META;
}

export function isValidAffixType(v: unknown): v is AffixType {
  return typeof v === 'string' && (AFFIX_TYPES as string[]).includes(v);
}

/** 依來源與打鐵熟練度抽取裝備品質（白→金；神話紅為魔塔限定） */
export function rollEquipQuality(source: EquipRollSource, smithingLevel = 1): EquipQuality {
  const r = Math.random();
  if (source === 'boss') {
    return r < 0.4 ? 'legendary' : 'epic';
  }
  if (source === 'craft') {
    const lvBonus = Math.max(0, smithingLevel - 1);
    const legChance = Math.min(0.45, 0.08 + lvBonus * 0.07);
    const epicChance = Math.min(0.48, 0.28 + lvBonus * 0.05);
    const rareChance = Math.max(0.06, 0.42 - lvBonus * 0.07);
    if (r < legChance) return 'legendary';
    if (r < legChance + epicChance) return 'epic';
    if (r < legChance + epicChance + rareChance) return 'rare';
    return 'uncommon';
  }
  // 野外小怪掉落／瑪莎商店購買：以白～藍為主
  if (r < 0.34) return 'common';
  if (r < 0.74) return 'uncommon';
  if (r < 0.96) return 'rare';
  return 'epic';
}

/** 無盡魔塔（1–50 層）專屬掉落稀有度階梯 */
export function rollTowerFloorQuality(floor: number, isBossFloor: boolean): EquipQuality {
  const f = Math.max(1, Math.min(50, Math.floor(floor)));
  const r = Math.random();

  if (isBossFloor) {
    // 第 30 層起每 10 層頭目保底必出「傳說（金）」或「神話（紅）」
    if (f >= 30 && f % 10 === 0) {
      const mythicChance = Math.min(0.48, 0.32 + ((f - 30) / 20) * 0.16);
      return r < mythicChance ? 'mythic' : 'legendary';
    }
    if (f >= 30) {
      if (r < 0.3) return 'mythic';
      if (r < 0.88) return 'legendary';
      return 'epic';
    }
    if (f >= 15) {
      // 第 15 層起頭目層有機率出神話（紅）
      const mythicChance = f >= 25 ? 0.22 : f >= 20 ? 0.16 : 0.12;
      if (r < mythicChance) return 'mythic';
      if (r < mythicChance + 0.46) return 'legendary';
      return 'epic';
    }
    // 第 5、10 層頭目
    if (r < 0.28) return 'legendary';
    if (r < 0.85) return 'epic';
    return 'rare';
  }

  // 普通層通關掉落階梯
  if (f <= 10) {
    if (r < 0.18) return 'common';
    if (r < 0.5) return 'uncommon';
    if (r < 0.82) return 'rare';
    return 'epic';
  }
  if (f <= 25) {
    const legChance = 0.22 + ((f - 11) / 14) * 0.18;
    const epicChance = 0.48;
    if (r < legChance) return 'legendary';
    if (r < legChance + epicChance) return 'epic';
    return 'rare';
  }
  // 26–50 層：金裝常駐並開放神話紅裝掉落
  const mythicChance = 0.14 + ((f - 26) / 24) * 0.14;
  const legChance = 0.64;
  if (r < mythicChance) return 'mythic';
  if (r < mythicChance + legChance) return 'legendary';
  return 'epic';
}

export function getRandomTowerExclusiveGear(): GearConfig {
  const id =
    TOWER_EXCLUSIVE_GEAR_IDS[Math.floor(Math.random() * TOWER_EXCLUSIVE_GEAR_IDS.length)];
  return GEAR_CONFIGS[id];
}

/** 鐵匠洗鍊品質升階：一般洗鍊最高升至傳說（金），神話紅裝洗鍊則保持神話不降階 */
export function getNextEquipQuality(quality: EquipQuality): EquipQuality {
  if (quality === 'mythic' || quality === 'legendary') return quality;
  const idx = EQUIP_QUALITY_ORDER.indexOf(quality);
  if (idx < 0 || idx >= EQUIP_QUALITY_ORDER.length - 2) return quality;
  return EQUIP_QUALITY_ORDER[idx + 1];
}

function randInt(min: number, max: number): number {
  return Math.floor(min + Math.random() * (max - min + 1));
}

function rollSingleAffixValue(type: AffixType, tier: number, isMythic: boolean): number {
  const t = Math.max(1, Math.min(5, Math.floor(tier)));
  const frac = (t - 1) / 4; // T1=0 -> T5=1
  const mult = isMythic ? 1.25 : 1;

  const rollPct = (minPct: number, maxPct: number): number => {
    const span = maxPct - minPct;
    const lo = Math.round((minPct + span * (isMythic ? 0.7 : frac * 0.45)) * mult);
    const hi = Math.max(lo, Math.round((minPct + span * (0.45 + frac * 0.55)) * mult));
    return randInt(lo, hi) / 100;
  };

  switch (type) {
    case 'lifesteal':
      return rollPct(2, 6);
    case 'cdr':
      return rollPct(4, 12);
    case 'critDamage':
      return rollPct(10, 30);
    case 'bossDamage':
      return rollPct(8, 20);
    case 'moveSpeedPct':
      return rollPct(4, 12);
    case 'flatPhysAtk':
      return Math.round(randInt(3 * t, 6 * t + 3) * mult);
    case 'flatMagicAtk':
      return Math.round(randInt(3 * t, 6 * t + 3) * mult);
    case 'flatDef':
      return Math.round(randInt(2 * t, 4 * t + 2) * mult);
    case 'flatHp':
      return Math.round(randInt(18 * t, 36 * t + 12) * mult);
    case 'flatMp':
      return Math.round(randInt(12 * t, 24 * t + 10) * mult);
  }
}

/** 依裝備階級（T1–T5）與品質生成不重複類型的隨機詞條列表（神話享高數值加成） */
export function rollAffixesForTier(tier: number, quality: EquipQuality): EquipAffix[] {
  const count = EQUIP_QUALITY_META[quality]?.affixCount ?? 0;
  if (count <= 0) return [];
  const isMythic = quality === 'mythic';
  const pool = [...AFFIX_TYPES];
  const picked: EquipAffix[] = [];
  for (let i = 0; i < count && pool.length > 0; i++) {
    const idx = Math.floor(Math.random() * pool.length);
    const type = pool.splice(idx, 1)[0];
    picked.push({
      type,
      value: rollSingleAffixValue(type, tier, isMythic),
    });
  }
  return picked;
}

export function formatAffixLabel(affix: EquipAffix): string {
  switch (affix.type) {
    case 'lifesteal':
      return `吸血 +${Math.round(affix.value * 100)}%`;
    case 'cdr':
      return `技能冷卻 -${Math.round(affix.value * 100)}%`;
    case 'critDamage':
      return `暴擊傷害 +${Math.round(affix.value * 100)}%`;
    case 'bossDamage':
      return `對 Boss 傷害 +${Math.round(affix.value * 100)}%`;
    case 'moveSpeedPct':
      return `移動速度 +${Math.round(affix.value * 100)}%`;
    case 'flatPhysAtk':
      return `物理攻擊 +${Math.round(affix.value)}`;
    case 'flatMagicAtk':
      return `魔法攻擊 +${Math.round(affix.value)}`;
    case 'flatDef':
      return `防禦力 +${Math.round(affix.value)}`;
    case 'flatHp':
      return `最大生命 +${Math.round(affix.value)}`;
    case 'flatMp':
      return `最大法力 +${Math.round(affix.value)}`;
  }
}

export function createEmptyAffixTotals(): AffixTotals {
  return {
    lifestealPct: 0,
    cdrPct: 0,
    critDamageBonus: 0,
    bossDamageBonus: 0,
    moveSpeedPct: 0,
    flatPhysAtk: 0,
    flatMagicAtk: 0,
    flatDef: 0,
    flatHp: 0,
    flatMp: 0,
    activePerks: [],
  };
}

/** 彙總身上裝備中武器與防具（頭飾／披甲／飾品）的全部隨機詞條與神話／專屬特效 */
export function aggregateEquippedAffixes(
  equippedWeapon?: OwnedWeapon,
  equippedGear?: Record<GearSlot, GearId | null>,
  gearRolls?: Partial<Record<GearId, OwnedGearRoll>>,
  weaponMythicPerkId?: MythicPerkId,
  classId?: ClassId,
): AffixTotals {
  const totals = createEmptyAffixTotals();
  const allAffixes: EquipAffix[] = [];
  const perkSet = new Set<MythicPerkId>();

  if (equippedWeapon?.affixes?.length) {
    allAffixes.push(...equippedWeapon.affixes);
  }
  if (weaponMythicPerkId) {
    perkSet.add(weaponMythicPerkId);
  } else if (equippedWeapon?.quality === 'mythic' && classId) {
    perkSet.add(CLASS_DEFAULT_MYTHIC_PERK[classId]);
  }

  if (equippedGear && gearRolls) {
    for (const slot of ['helm', 'armor', 'accessory'] as GearSlot[]) {
      const gid = equippedGear[slot];
      const gCfg = gid ? GEAR_CONFIGS[gid] : undefined;
      const roll = gid ? gearRolls[gid] : undefined;
      if (roll?.affixes?.length) {
        allAffixes.push(...roll.affixes);
      }
      if (gCfg?.mythicPerkId && (!gCfg.requiredClass || !classId || gCfg.requiredClass === classId)) {
        perkSet.add(gCfg.mythicPerkId);
      } else if (roll?.quality === 'mythic' && classId) {
        perkSet.add(CLASS_DEFAULT_MYTHIC_PERK[classId]);
      }
    }
  }

  for (const af of allAffixes) {
    switch (af.type) {
      case 'lifesteal':
        totals.lifestealPct += af.value;
        break;
      case 'cdr':
        totals.cdrPct += af.value;
        break;
      case 'critDamage':
        totals.critDamageBonus += af.value;
        break;
      case 'bossDamage':
        totals.bossDamageBonus += af.value;
        break;
      case 'moveSpeedPct':
        totals.moveSpeedPct += af.value;
        break;
      case 'flatPhysAtk':
        totals.flatPhysAtk += af.value;
        break;
      case 'flatMagicAtk':
        totals.flatMagicAtk += af.value;
        break;
      case 'flatDef':
        totals.flatDef += af.value;
        break;
      case 'flatHp':
        totals.flatHp += af.value;
        break;
      case 'flatMp':
        totals.flatMp += af.value;
        break;
    }
  }

  totals.lifestealPct = Math.min(0.28, Math.round(totals.lifestealPct * 100) / 100);
  totals.cdrPct = Math.min(0.45, Math.round(totals.cdrPct * 100) / 100);
  totals.critDamageBonus = Math.round(totals.critDamageBonus * 100) / 100;
  totals.bossDamageBonus = Math.round(totals.bossDamageBonus * 100) / 100;
  totals.moveSpeedPct = Math.min(0.5, Math.round(totals.moveSpeedPct * 100) / 100);
  totals.activePerks = Array.from(perkSet);
  return totals;
}

/** 依裝備階級（T1–T5）計算鐵匠詞條洗鍊所需礦石與銀兩 */
export function getReforgeCost(tier: number): {
  oreId: OreItemId;
  oreCost: number;
  goldCost: number;
} {
  const t = Math.max(1, Math.min(5, Math.floor(tier)));
  if (t >= 5) {
    return { oreId: 'dragon_crystal', oreCost: 2, goldCost: 360 };
  }
  if (t >= 4) {
    return { oreId: 'mithril_ore', oreCost: 2, goldCost: 180 };
  }
  return {
    oreId: 'iron_ore',
    oreCost: t >= 3 ? 3 : 2,
    goldCost: t >= 3 ? 95 : t === 2 ? 60 : 35,
  };
}

/** 依裝備階級與品質計算分解返還的銀兩與礦石 */
export function getSalvageReward(
  tier: number,
  quality: EquipQuality,
): { gold: number; oreId: OreItemId; oreQty: number } {
  const t = Math.max(1, Math.min(5, Math.floor(tier)));
  const qIdx = Math.max(0, EQUIP_QUALITY_ORDER.indexOf(quality)); // 0..5
  const oreId: OreItemId =
    t >= 5 || qIdx >= 5
      ? 'dragon_crystal'
      : t >= 4 || qIdx >= 4
        ? 'mithril_ore'
        : 'iron_ore';
  const oreQty = Math.max(1, Math.floor(1 + qIdx * 0.75 + (t >= 4 ? 1 : 0)));
  const gold = Math.round((20 + t * 28) * (1 + qIdx * 0.85));
  return { gold, oreId, oreQty };
}

