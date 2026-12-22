import { ItemId } from '../types/game';

export type QuestTriggerType =
  | 'kill_slime'
  | 'mine_ore'
  | 'kill_forest'
  | 'smith_action'
  | 'kill_boss'
  | 'mine_mithril'
  | 'kill_frost_dragon'
  | 'mine_crystal'
  | 'kill_flame_dragon';

export interface QuestDefinition {
  id: string;
  title: string;
  giver: string;
  description: string;
  trigger: QuestTriggerType;
  targetCount: number;
  rewardExp: number;
  rewardGold: number;
  rewardItems?: Partial<Record<ItemId, number>>;
}

export const QUEST_LIST: QuestDefinition[] = [
  {
    id: 'q_slimes',
    title: '草原清道夫',
    giver: '治療師 艾琳',
    description: '前往東門外的微風草原，討伐 3 隻綠史萊姆以確保商路安全。',
    trigger: 'kill_slime',
    targetCount: 3,
    rewardExp: 110,
    rewardGold: 90,
    rewardItems: { hp_potion: 2, mp_potion: 1 },
  },
  {
    id: 'q_mining',
    title: '晶礦見習生',
    giver: '鐵匠 巴隆',
    description: '在晨光鎮野外尋找發光的「晶光鐵礦脈」，使用 [F] 鍵採集 2 次鐵礦石。',
    trigger: 'mine_ore',
    targetCount: 2,
    rewardExp: 120,
    rewardGold: 100,
    rewardItems: { iron_ore: 2, mp_potion: 2 },
  },
  {
    id: 'q_forest',
    title: '山林清剿令',
    giver: '雜貨商 瑪莎',
    description: '深入微風荒野林地，討伐 4 隻荒野暗影狼或荒野哥布林。',
    trigger: 'kill_forest',
    targetCount: 4,
    rewardExp: 240,
    rewardGold: 180,
    rewardItems: { iron_ore: 3, hp_potion: 2 },
  },
  {
    id: 'q_smithing',
    title: '鑄劍匠心試煉',
    giver: '鐵匠 巴隆',
    description: '回到晨光鎮找鐵匠巴隆，強化或鍛造武器 1 次提升戰力。',
    trigger: 'smith_action',
    targetCount: 1,
    rewardExp: 210,
    rewardGold: 160,
    rewardItems: { hp_potion: 2, mp_potion: 2 },
  },
  {
    id: 'q_boss_lich',
    title: '古墓討伐：骸骨魔王',
    giver: '晨光鎮公會',
    description: '前往晨光鎮最東側古墓星壇，擊敗 Lv.10 野外魔王「古墓骸骨魔王」！',
    trigger: 'kill_boss',
    targetCount: 1,
    rewardExp: 650,
    rewardGold: 500,
    rewardItems: { hp_potion: 4, mp_potion: 4, iron_ore: 5 },
  },
  {
    id: 'q_mithril_mining',
    title: '雪原秘銀採掘',
    giver: '鐵匠 巴隆',
    description: '透過世界傳送陣前往「霜風雪原」，採集 3 次發藍銀光的秘銀礦脈。',
    trigger: 'mine_mithril',
    targetCount: 3,
    rewardExp: 580,
    rewardGold: 450,
    rewardItems: { hp_potion_lg: 2, mp_potion_lg: 2, mithril_ore: 2 },
  },
  {
    id: 'q_boss_frost_dragon',
    title: '極北屠龍：寒冰魔龍',
    giver: '晨光鎮公會',
    description: '深入「霜風雪原」東部冰封龍巢，討伐 Lv.20 野外魔王「寒冰魔龍」！',
    trigger: 'kill_frost_dragon',
    targetCount: 1,
    rewardExp: 1600,
    rewardGold: 1150,
    rewardItems: { hp_potion_lg: 3, mp_potion_lg: 3, mithril_ore: 4 },
  },
  {
    id: 'q_crystal_mining',
    title: '深淵龍晶探勘',
    giver: '鐵匠 巴隆',
    description: '透過世界傳送陣進入「熔岩深淵」，採集 3 次熾紅紫光的龍晶礦脈。',
    trigger: 'mine_crystal',
    targetCount: 3,
    rewardExp: 1250,
    rewardGold: 980,
    rewardItems: { hp_potion_lg: 3, mp_potion_lg: 3, dragon_crystal: 2 },
  },
  {
    id: 'q_boss_flame_dragon',
    title: '終極屠龍：深淵炎龍',
    giver: '晨光鎮公會',
    description: '挑戰「熔岩深淵」最深處龍巢，擊敗 Lv.32 終極世界魔王「深淵炎龍」！',
    trigger: 'kill_flame_dragon',
    targetCount: 1,
    rewardExp: 4200,
    rewardGold: 3000,
    rewardItems: { hp_potion_lg: 5, mp_potion_lg: 5, dragon_crystal: 5 },
  },
];

export const QUEST_MAP: Record<string, QuestDefinition> = Object.fromEntries(
  QUEST_LIST.map((q) => [q.id, q]),
);
