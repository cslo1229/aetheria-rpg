import { QUEST_LIST, QUEST_MAP, QuestTriggerType } from '../config/quests';
import { ItemId, SaveData } from '../types/game';

export class QuestSystem {
  static recordEvent(
    state: SaveData,
    trigger: QuestTriggerType,
    amount = 1,
  ): string[] {
    const newlyReady: string[] = [];
    for (const q of QUEST_LIST) {
      if (q.trigger !== trigger) continue;
      const cur = state.quests[q.id] ?? { progress: 0, claimed: false };
      if (cur.claimed) continue;
      const wasReady = cur.progress >= q.targetCount;
      cur.progress = Math.min(q.targetCount, cur.progress + amount);
      state.quests[q.id] = cur;
      if (!wasReady && cur.progress >= q.targetCount) {
        newlyReady.push(q.title);
      }
    }
    return newlyReady;
  }

  static getReadyCount(state: SaveData): number {
    let count = 0;
    for (const q of QUEST_LIST) {
      const cur = state.quests[q.id];
      if (cur && !cur.claimed && cur.progress >= q.targetCount) {
        count += 1;
      }
    }
    return count;
  }

  static claimQuest(
    state: SaveData,
    questId: string,
  ): {
    ok: boolean;
    message: string;
    rewardExp: number;
    rewardGold: number;
    rewardItems?: Partial<Record<ItemId, number>>;
  } {
    const def = QUEST_MAP[questId];
    if (!def) {
      return { ok: false, message: '找不到該委託任務。', rewardExp: 0, rewardGold: 0 };
    }
    const cur = state.quests[questId];
    if (!cur || cur.claimed) {
      return { ok: false, message: '此任務已經領取過獎勵。', rewardExp: 0, rewardGold: 0 };
    }
    if (cur.progress < def.targetCount) {
      return { ok: false, message: `任務尚未完成（${cur.progress}/${def.targetCount}）。`, rewardExp: 0, rewardGold: 0 };
    }

    cur.claimed = true;
    state.quests[questId] = cur;
    return {
      ok: true,
      message: `完成委託「${def.title}」！獲得 ${def.rewardExp} EXP 與 ${def.rewardGold} G！`,
      rewardExp: def.rewardExp,
      rewardGold: def.rewardGold,
      rewardItems: def.rewardItems,
    };
  }
}
