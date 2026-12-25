import { MapId, MonsterId, NpcId, OreItemId } from '../types/game';

export interface ZoneRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MonsterSpawnPoint {
  monsterId: MonsterId;
  x: number;
  y: number;
}

export interface OreSpawnPoint {
  id: string;
  oreType: OreItemId;
  x: number;
  y: number;
}

export interface NpcPlacement {
  id: NpcId;
  name: string;
  title: string;
  x: number;
  y: number;
}

export interface PortalPlacement {
  id: string;
  label: string;
  x: number;
  y: number;
  theme?: 'world' | 'tower';
}

export const TOWER_ARENA_CENTER = { x: 1600, y: 900 };
export const TOWER_ARENA_RADIUS = 430;

export interface MapConfig {
  id: MapId;
  name: string;
  shortName: string;
  subtitle: string;
  recommendedMinLv: number;
  recommendedMaxLv: number;
  themeColor: string;
  safeZoneLabel: string;
  wildZoneLabel: string;
  safeZoneRect: ZoneRect;
  safeZoneRightX: number;
  spawn: { x: number; y: number };
  npcs: NpcPlacement[];
  portals: PortalPlacement[];
  monsters: MonsterSpawnPoint[];
  ores: OreSpawnPoint[];
}

// 晨光鎮固定結構常數（保留給城鎮建築與城門邏輯使用）
export const SAFE_ZONE_RECT: ZoneRect = {
  x: 40,
  y: 40,
  width: 1000,
  height: 1720,
};
export const SAFE_ZONE_RIGHT_X = SAFE_ZONE_RECT.x + SAFE_ZONE_RECT.width; // 1040
export const TOWN_GATE_Y_MIN = 760;
export const TOWN_GATE_Y_MAX = 1040;
export const PLAYER_SPAWN = { x: 540, y: 900 };

export const NPC_PLACEMENTS: NpcPlacement[] = [
  {
    id: 'healer',
    name: '治療師 艾琳',
    title: '免費回復 HP/MP',
    x: 420,
    y: 740,
  },
  {
    id: 'merchant',
    name: '雜貨防具商 瑪莎',
    title: '藥水補給／防具飾品',
    x: 572,
    y: 748,
  },
  {
    id: 'blacksmith',
    name: '鐵匠 巴隆',
    title: '鍛造／強化／詞條洗鍊',
    x: 730,
    y: 740,
  },
  {
    id: 'shared_stash',
    name: '帳號共用倉庫',
    title: '跨角色互通裝備（24 格）',
    x: 860,
    y: 830,
  },
  {
    id: 'glory_monument',
    name: '榮耀石碑',
    title: '全服三榜排行榜',
    x: 410,
    y: 960,
  },
  {
    id: 'class_mentor',
    name: '轉職導師 瑟蘭',
    title: 'Lv.20 二轉職業晉升殿堂',
    x: 575,
    y: 1030,
  },
];

export const MONSTER_SPAWNS: MonsterSpawnPoint[] = [
  // 近郊草地：史萊姆
  { monsterId: 'slime', x: 1270, y: 810 },
  { monsterId: 'slime', x: 1330, y: 1010 },
  { monsterId: 'slime', x: 1470, y: 610 },
  { monsterId: 'slime', x: 1520, y: 1220 },
  { monsterId: 'slime', x: 1640, y: 880 },

  // 草原與森林交界：暗影狼
  { monsterId: 'wolf', x: 1730, y: 680 },
  { monsterId: 'wolf', x: 1780, y: 1120 },
  { monsterId: 'wolf', x: 1860, y: 880 },

  // 林間荒野：哥布林
  { monsterId: 'goblin', x: 1960, y: 520 },
  { monsterId: 'goblin', x: 2080, y: 900 },
  { monsterId: 'goblin', x: 1990, y: 1320 },
  { monsterId: 'goblin', x: 2260, y: 700 },
  { monsterId: 'goblin', x: 2300, y: 1140 },

  // 東側古墓遺跡：骷髏兵
  { monsterId: 'skeleton', x: 2600, y: 560 },
  { monsterId: 'skeleton', x: 2620, y: 1220 },
  { monsterId: 'skeleton', x: 2960, y: 660 },
  { monsterId: 'skeleton', x: 2960, y: 1140 },

  // 東側古墓星壇中央：Lv.10 野外魔王（古墓骸骨魔王）
  { monsterId: 'boss_lich', x: 2780, y: 880 },
];

export const ORE_SPAWNS: OreSpawnPoint[] = [
  { id: 'ore_1', oreType: 'iron_ore', x: 1230, y: 650 },
  { id: 'ore_2', oreType: 'iron_ore', x: 1310, y: 1170 },
  { id: 'ore_3', oreType: 'iron_ore', x: 1750, y: 480 },
  { id: 'ore_4', oreType: 'iron_ore', x: 1810, y: 1360 },
  { id: 'ore_5', oreType: 'iron_ore', x: 2240, y: 500 },
  { id: 'ore_6', oreType: 'iron_ore', x: 2420, y: 1380 },
  { id: 'ore_7', oreType: 'iron_ore', x: 2820, y: 520 },
  { id: 'ore_8', oreType: 'iron_ore', x: 2920, y: 940 },
];

export const MAP_CONFIGS: Record<MapId, MapConfig> = {
  dawn_town: {
    id: 'dawn_town',
    name: '晨光鎮與微風荒野',
    shortName: '晨光鎮',
    subtitle: '新手城鎮、微風草原與東側古墓星壇（古墓骸骨魔王 Lv.10）',
    recommendedMinLv: 1,
    recommendedMaxLv: 10,
    themeColor: '#22c55e',
    safeZoneLabel: '晨光鎮（安全區）',
    wildZoneLabel: '微風荒野（練功區）',
    safeZoneRect: SAFE_ZONE_RECT,
    safeZoneRightX: SAFE_ZONE_RIGHT_X,
    spawn: PLAYER_SPAWN,
    npcs: NPC_PLACEMENTS,
    portals: [
      { id: 'portal_town_square', label: '世界傳送陣（晨光廣場）', x: 695, y: 990, theme: 'world' },
      { id: 'portal_endless_tower', label: '試煉之塔傳送門（無盡魔塔 1–50 層）', x: 430, y: 1125, theme: 'tower' },
      { id: 'portal_ruins_east', label: '世界傳送陣（古墓東壇）', x: 3020, y: 880, theme: 'world' },
    ],
    monsters: MONSTER_SPAWNS,
    ores: ORE_SPAWNS,
  },

  frost_plains: {
    id: 'frost_plains',
    name: '霜風雪原',
    shortName: '霜風雪原',
    subtitle: '極北冰封湖畔、秘銀礦脈與冰晶龍巢（寒冰魔龍 Lv.20 BOSS）',
    recommendedMinLv: 10,
    recommendedMaxLv: 20,
    themeColor: '#38bdf8',
    safeZoneLabel: '雪原營地（安全區）',
    wildZoneLabel: '霜風雪原（高階冰原）',
    safeZoneRect: { x: 40, y: 40, width: 520, height: 1720 },
    safeZoneRightX: 560,
    spawn: { x: 320, y: 900 },
    npcs: [],
    portals: [
      { id: 'portal_frost_camp', label: '世界傳送陣（雪原營地）', x: 220, y: 900, theme: 'world' },
    ],
    monsters: [
      // 西部雪丘：雪原冰狼 Lv.12
      { monsterId: 'ice_wolf', x: 860, y: 640 },
      { monsterId: 'ice_wolf', x: 920, y: 1120 },
      { monsterId: 'ice_wolf', x: 1180, y: 820 },
      { monsterId: 'ice_wolf', x: 1340, y: 540 },
      { monsterId: 'ice_wolf', x: 1390, y: 1260 },
      // 中部冰湖與松林：寒霜巨人 Lv.15
      { monsterId: 'frost_giant', x: 1720, y: 660 },
      { monsterId: 'frost_giant', x: 1800, y: 1120 },
      { monsterId: 'frost_giant', x: 2040, y: 860 },
      { monsterId: 'frost_giant', x: 2220, y: 560 },
      { monsterId: 'frost_giant', x: 2240, y: 1240 },
      // 東部冰晶祭壇：Lv.20 寒冰魔龍 BOSS
      { monsterId: 'boss_frost_dragon', x: 2740, y: 900 },
    ],
    ores: [
      { id: 'mithril_1', oreType: 'mithril_ore', x: 760, y: 520 },
      { id: 'mithril_2', oreType: 'mithril_ore', x: 820, y: 1300 },
      { id: 'mithril_3', oreType: 'mithril_ore', x: 1460, y: 460 },
      { id: 'mithril_4', oreType: 'mithril_ore', x: 1580, y: 1360 },
      { id: 'mithril_5', oreType: 'mithril_ore', x: 2120, y: 460 },
      { id: 'mithril_6', oreType: 'mithril_ore', x: 2380, y: 1340 },
      { id: 'mithril_7', oreType: 'mithril_ore', x: 2880, y: 580 },
    ],
  },

  molten_abyss: {
    id: 'molten_abyss',
    name: '熔岩深淵',
    shortName: '熔岩深淵',
    subtitle: '黑曜石裂谷、龍晶礦脈與炎龍火山祭壇（深淵炎龍 Lv.32 終極 BOSS）',
    recommendedMinLv: 20,
    recommendedMaxLv: 35,
    themeColor: '#f97316',
    safeZoneLabel: '黑曜石庇護陣（安全區）',
    wildZoneLabel: '熔岩深淵（終極險境）',
    safeZoneRect: { x: 40, y: 40, width: 520, height: 1720 },
    safeZoneRightX: 560,
    spawn: { x: 320, y: 900 },
    npcs: [],
    portals: [
      { id: 'portal_abyss_camp', label: '世界傳送陣（深淵石陣）', x: 220, y: 900, theme: 'world' },
    ],
    monsters: [
      // 西側黑曜石坡地：熔岩蜥蜴人 Lv.22
      { monsterId: 'lava_lizard', x: 860, y: 660 },
      { monsterId: 'lava_lizard', x: 940, y: 1140 },
      { monsterId: 'lava_lizard', x: 1220, y: 840 },
      { monsterId: 'lava_lizard', x: 1380, y: 540 },
      { monsterId: 'lava_lizard', x: 1420, y: 1260 },
      // 中段岩漿裂縫區：火焰魔像 Lv.26
      { monsterId: 'flame_golem', x: 1760, y: 620 },
      { monsterId: 'flame_golem', x: 1840, y: 1180 },
      { monsterId: 'flame_golem', x: 2060, y: 890 },
      { monsterId: 'flame_golem', x: 2240, y: 580 },
      { monsterId: 'flame_golem', x: 2280, y: 1220 },
      // 東部熔岩龍巢高台：Lv.32 深淵炎龍 終極世界 BOSS
      { monsterId: 'boss_flame_dragon', x: 2760, y: 900 },
    ],
    ores: [
      { id: 'crystal_1', oreType: 'dragon_crystal', x: 780, y: 500 },
      { id: 'crystal_2', oreType: 'dragon_crystal', x: 840, y: 1320 },
      { id: 'crystal_3', oreType: 'dragon_crystal', x: 1520, y: 460 },
      { id: 'crystal_4', oreType: 'dragon_crystal', x: 1600, y: 1380 },
      { id: 'crystal_5', oreType: 'dragon_crystal', x: 2140, y: 480 },
      { id: 'crystal_6', oreType: 'dragon_crystal', x: 2420, y: 1360 },
      { id: 'crystal_7', oreType: 'dragon_crystal', x: 2920, y: 600 },
    ],
  },

  endless_tower: {
    id: 'endless_tower',
    name: '無盡魔塔（1–50 層試煉擂台）',
    shortName: '無盡魔塔',
    subtitle: '單人無盡試煉副本，每 5 層強化頭目必掉全職業專屬裝備與神話紅裝！',
    recommendedMinLv: 8,
    recommendedMaxLv: 50,
    themeColor: '#9333ea',
    safeZoneLabel: '魔塔擂台',
    wildZoneLabel: '無盡魔塔（試煉擂台）',
    safeZoneRect: { x: 0, y: 0, width: 0, height: 0 },
    safeZoneRightX: 0,
    spawn: { x: TOWER_ARENA_CENTER.x, y: TOWER_ARENA_CENTER.y + 180 },
    npcs: [],
    portals: [],
    monsters: [],
    ores: [],
  },
};

export const MAP_LIST: MapConfig[] = [
  MAP_CONFIGS.dawn_town,
  MAP_CONFIGS.frost_plains,
  MAP_CONFIGS.molten_abyss,
];

export function isValidMapId(value: unknown): value is MapId {
  return value === 'dawn_town' || value === 'frost_plains' || value === 'molten_abyss';
}

export function isInsideSafeZone(x: number, y: number, mapId: MapId = 'dawn_town'): boolean {
  const rect = MAP_CONFIGS[mapId].safeZoneRect;
  return (
    x >= rect.x &&
    x <= rect.x + rect.width &&
    y >= rect.y &&
    y <= rect.y + rect.height
  );
}
