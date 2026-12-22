import { TEXTURE_KEYS } from '../assets/AssetManifest';
import { ItemConfig, ItemId } from '../types/game';

export const ITEM_CONFIGS: Record<ItemId, ItemConfig> = {
  hp_potion: {
    id: 'hp_potion',
    name: '紅藥水',
    description: '立即回復 45% 最大 HP（最少 60 點）。按 6 鍵或點擊紅水格使用。',
    textureKey: TEXTURE_KEYS.ITEM_POTION,
    healAmount: 60,
    healPct: 0.45,
    color: 0xef4444,
  },
  mp_potion: {
    id: 'mp_potion',
    name: '藍藥水',
    description: '立即回復 45% 最大 MP（最少 45 點）。按 7 鍵或點擊藍水格使用。',
    textureKey: TEXTURE_KEYS.ITEM_MP_POTION,
    mpAmount: 45,
    mpPct: 0.45,
    color: 0x3b82f6,
  },
  hp_potion_lg: {
    id: 'hp_potion_lg',
    name: '高級紅藥水',
    description: '高階特調靈藥，立即回復 65% 最大 HP（最少 240 點）。角色 Lv.10 以上按 6 鍵會自動優先飲用。',
    textureKey: TEXTURE_KEYS.ITEM_POTION,
    healAmount: 240,
    healPct: 0.65,
    color: 0xdc2626,
  },
  mp_potion_lg: {
    id: 'mp_potion_lg',
    name: '高級藍藥水',
    description: '高純度魔力結晶水，立即回復 65% 最大 MP（最少 180 點）。角色 Lv.10 以上按 7 鍵會自動優先飲用。',
    textureKey: TEXTURE_KEYS.ITEM_MP_POTION,
    mpAmount: 180,
    mpPct: 0.65,
    color: 0x2563eb,
  },
  iron_ore: {
    id: 'iron_ore',
    name: '鐵礦石',
    description: '於晨光鎮荒野採集或擊殺怪物取得，用於鍛造 T2–T3 武器與基礎強化。',
    textureKey: TEXTURE_KEYS.ITEM_IRON_ORE,
    color: 0x94a3b8,
  },
  mithril_ore: {
    id: 'mithril_ore',
    name: '秘銀礦石',
    description: '產自「霜風雪原」的淡藍銀光稀礦，用於鍛造 T4 秘銀武器與高階強化。',
    textureKey: TEXTURE_KEYS.ITEM_IRON_ORE,
    color: 0x7dd3fc,
  },
  dragon_crystal: {
    id: 'dragon_crystal',
    name: '龍晶原石',
    description: '蘊含深淵龍息之力的熾紅紫晶，產自「熔岩深淵」，用於鍛造 T5 龍晶傳說武器。',
    textureKey: TEXTURE_KEYS.ITEM_IRON_ORE,
    color: 0xf43f5e,
  },
};
