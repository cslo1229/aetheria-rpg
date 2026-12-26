import { EquipQuality, ItemId, MountConfig, MountId, PetBonusStats, PetConfig, PetId } from '../types/game';

export const PET_LIST: PetConfig[] = [
  {
    id: 'sprout_slime',
    name: '萌芽史萊姆',
    quality: 'common',
    icon: '🟢',
    accentColor: '#4ade80',
    primaryHex: 0x4ade80,
    secondaryHex: 0xa3e635,
    sourceLabel: '雜貨商瑪莎商店購買（300G）',
    shopPrice: 300,
    summary: '最大 HP +50｜自動撿裝',
    bonuses: {
      maxHpFlat: 50,
    },
    duplicateReward: {
      gold: 180,
      itemId: 'iron_ore',
      itemQty: 3,
    },
  },
  {
    id: 'forest_sprite',
    name: '森林小精靈',
    quality: 'uncommon',
    icon: '🧚',
    accentColor: '#34d399',
    primaryHex: 0x34d399,
    secondaryHex: 0xfef08a,
    sourceLabel: '草原／古墓怪物機率掉落',
    summary: 'MP 回復 +30%｜經驗 +6%｜自動撿裝',
    bonuses: {
      mpRegenPct: 30,
      expPct: 6,
    },
    duplicateReward: {
      gold: 260,
      itemId: 'iron_ore',
      itemQty: 5,
    },
  },
  {
    id: 'frost_wolf_cub',
    name: '雪原冰狼崽',
    quality: 'rare',
    icon: '🐺',
    accentColor: '#38bdf8',
    primaryHex: 0x60a5fa,
    secondaryHex: 0xe0f2fe,
    sourceLabel: '霜風雪原怪物／寒冰魔龍掉落',
    summary: '移速 +8%｜暴擊率 +4%｜自動撿裝',
    bonuses: {
      moveSpeedPct: 8,
      critChancePct: 4,
    },
    duplicateReward: {
      gold: 420,
      itemId: 'mithril_ore',
      itemQty: 4,
    },
  },
  {
    id: 'golden_mimic',
    name: '黃金招財寶箱怪',
    quality: 'epic',
    icon: '🪙',
    accentColor: '#fbbf24',
    primaryHex: 0xd97706,
    secondaryHex: 0xfde047,
    sourceLabel: '試煉關卡／無盡魔塔 15 層+ 掉落',
    summary: '金幣 +18%｜掉寶率 +10%｜自動撿裝',
    bonuses: {
      goldPct: 18,
      dropRatePct: 10,
    },
    duplicateReward: {
      gold: 680,
      itemId: 'mithril_ore',
      itemQty: 6,
    },
  },
  {
    id: 'mini_frost_dragon',
    name: '迷你寒冰幼龍',
    quality: 'legendary',
    icon: '❄️',
    accentColor: '#60a5fa',
    primaryHex: 0x38bdf8,
    secondaryHex: 0xbae6fd,
    sourceLabel: '寒冰魔龍／無盡魔塔 25 層+ 掉落',
    summary: '物／魔攻 +10%｜技能冷卻 -6%｜自動撿裝',
    bonuses: {
      attackPct: 10,
      cooldownReducePct: 6,
    },
    duplicateReward: {
      gold: 1100,
      itemId: 'dragon_crystal',
      itemQty: 4,
    },
  },
  {
    id: 'abyss_mini_dragon',
    name: '深淵迷你炎龍',
    quality: 'mythic',
    icon: '🔥',
    accentColor: '#fb7185',
    primaryHex: 0xef4444,
    secondaryHex: 0xf97316,
    sourceLabel: '深淵炎龍／魔塔 35 層+／Lv.50 試煉掉落',
    summary: '物／魔攻 +16%｜暴傷 +18%｜對 Boss 傷 +12%｜自動撿裝',
    bonuses: {
      attackPct: 16,
      critDamagePct: 18,
      bossDamagePct: 12,
    },
    hasFireEmbers: true,
    duplicateReward: {
      gold: 1800,
      itemId: 'dragon_crystal',
      itemQty: 8,
    },
  },
];

export const PET_CONFIGS: Record<PetId, PetConfig> = PET_LIST.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<PetId, PetConfig>,
);

export const MOUNT_LIST: MountConfig[] = [
  {
    id: 'brown_warhorse',
    name: '棕色戰馬',
    quality: 'uncommon',
    icon: '🐎',
    accentColor: '#d97706',
    primaryHex: 0x8b5a2b,
    secondaryHex: 0x451a03,
    trailHex: 0xd6b88c,
    speedBonusPct: 35,
    riderOffsetY: 1.02,
    isFlying: false,
    shopPrice: 800,
    sourceLabel: '雜貨商瑪莎商店購買（800G）',
    summary: '跑圖移速 +35%（攻擊／受擊／進副本自動下馬）',
  },
  {
    id: 'frost_wolf_king',
    name: '霜原白狼王',
    quality: 'rare',
    icon: '🐺',
    accentColor: '#38bdf8',
    primaryHex: 0xe2e8f0,
    secondaryHex: 0x38bdf8,
    trailHex: 0x7dd3fc,
    speedBonusPct: 42,
    riderOffsetY: 0.92,
    isFlying: false,
    shopPrice: 2500,
    unlockTrialId: 'trial_20',
    sourceLabel: '瑪莎商店（2,500G）或通關 Lv.20 霜原試煉解鎖',
    summary: '跑圖移速 +42%｜冰藍足跡特效',
  },
  {
    id: 'starlight_unicorn',
    name: '星輝獨角獸',
    quality: 'epic',
    icon: '🦄',
    accentColor: '#fde047',
    primaryHex: 0xf8fafc,
    secondaryHex: 0xfacc15,
    trailHex: 0xfef08a,
    speedBonusPct: 46,
    riderOffsetY: 1.06,
    isFlying: false,
    shopPrice: 5000,
    sourceLabel: '雜貨商瑪莎商店購買（5,000G）',
    summary: '跑圖移速 +46%｜金白星光拖尾',
  },
  {
    id: 'abyss_flame_dragon',
    name: '深淵炎龍坐騎',
    quality: 'mythic',
    icon: '🐉',
    accentColor: '#f97316',
    primaryHex: 0x991b1b,
    secondaryHex: 0xf97316,
    trailHex: 0xfb923c,
    speedBonusPct: 50,
    riderOffsetY: 1.48,
    isFlying: true,
    shopPrice: 12000,
    unlockTrialId: 'trial_40',
    sourceLabel: '瑪莎商店（12,000G）或通關 Lv.40 冰火雙龍解鎖',
    summary: '跑圖移速 +50%｜低空懸浮滑翔＋烈焰尾焰',
  },
];

export const MOUNT_CONFIGS: Record<MountId, MountConfig> = MOUNT_LIST.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<MountId, MountConfig>,
);

export const VALID_PET_IDS = new Set<string>(PET_LIST.map((p) => p.id));
export const VALID_MOUNT_IDS = new Set<string>(MOUNT_LIST.map((m) => m.id));

export function isValidPetId(val: unknown): val is PetId {
  return typeof val === 'string' && VALID_PET_IDS.has(val);
}

export function isValidMountId(val: unknown): val is MountId {
  return typeof val === 'string' && VALID_MOUNT_IDS.has(val);
}

export function getPetBonuses(petId: PetId | null | undefined): PetBonusStats {
  if (!petId || !PET_CONFIGS[petId]) return {};
  return PET_CONFIGS[petId].bonuses;
}

export function getMountSpeedMultiplier(mountId: MountId | null | undefined): number {
  if (!mountId || !MOUNT_CONFIGS[mountId]) return 1;
  return 1 + MOUNT_CONFIGS[mountId].speedBonusPct / 100;
}

export function getPetQualityLabel(q: EquipQuality): string {
  switch (q) {
    case 'uncommon':
      return '精良';
    case 'rare':
      return '稀有';
    case 'epic':
      return '史詩';
    case 'legendary':
      return '傳說';
    case 'mythic':
      return '神話';
    default:
      return '普通';
  }
}

export function getItemDisplayNameForPetReward(itemId: ItemId): string {
  switch (itemId) {
    case 'iron_ore':
      return '鐵礦石';
    case 'mithril_ore':
      return '秘銀礦石';
    case 'dragon_crystal':
      return '龍晶';
    default:
      return itemId;
  }
}
