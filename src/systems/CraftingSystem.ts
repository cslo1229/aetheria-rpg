import { getProfessionExpToNext } from '../config/gameConfig';
import {
  EQUIP_QUALITY_META,
  GEAR_CONFIGS,
  getNextEquipQuality,
  getReforgeCost,
  getSalvageReward,
  rollAffixesForTier,
  rollEquipQuality,
} from '../config/gear';
import { ITEM_CONFIGS } from '../config/items';
import {
  computeWeaponTotalAttack,
  getEnhanceAttackGainPerLevel,
  getWeaponEnhanceCost,
  getWeaponEnhanceSuccessRate,
  MAX_ENHANCE_LEVEL,
  WEAPON_CONFIGS,
} from '../config/weapons';
import {
  CraftResult,
  EquipQuality,
  GearId,
  OwnedWeapon,
  ReforgeProposal,
  SaveData,
  WeaponId,
} from '../types/game';
import { createWeaponUid } from './SaveSystem';

export class CraftingSystem {
  private static addSmithingExp(state: SaveData, expGain: number): boolean {
    const smithing = state.professions.smithing;
    smithing.exp += expGain;
    let leveledUp = false;
    while (smithing.exp >= getProfessionExpToNext(smithing.level)) {
      smithing.exp -= getProfessionExpToNext(smithing.level);
      smithing.level += 1;
      leveledUp = true;
    }
    return leveledUp;
  }

  static craftWeapon(state: SaveData, weaponId: WeaponId): CraftResult {
    const cfg = WEAPON_CONFIGS[weaponId];
    if (!cfg) {
      return { success: false, message: '找不到該武器配方。' };
    }
    if (cfg.classId !== state.classId) {
      return { success: false, message: '此武器不適用於您目前的職業。' };
    }

    const smithingLevel = state.professions.smithing.level;
    if (smithingLevel < cfg.requiredSmithingLevel) {
      return {
        success: false,
        message: `需要打鐵熟練度 Lv.${cfg.requiredSmithingLevel} 才可鍛造！`,
      };
    }

    const ironNeed = cfg.craftIronCost ?? 0;
    const mithrilNeed = cfg.craftMithrilCost ?? 0;
    const crystalNeed = cfg.craftCrystalCost ?? 0;

    if (ironNeed > 0 && state.inventory.items.iron_ore < ironNeed) {
      return { success: false, message: `鐵礦石不足（需要 ${ironNeed} 個）。` };
    }
    if (mithrilNeed > 0 && state.inventory.items.mithril_ore < mithrilNeed) {
      return { success: false, message: `秘銀礦石不足（需要 ${mithrilNeed} 個）。` };
    }
    if (crystalNeed > 0 && state.inventory.items.dragon_crystal < crystalNeed) {
      return { success: false, message: `龍晶原石不足（需要 ${crystalNeed} 個）。` };
    }

    if (state.gold < cfg.craftGoldCost) {
      return {
        success: false,
        message: `銀兩不足（需要 ${cfg.craftGoldCost} G）。`,
      };
    }

    // 扣除材料與金幣
    state.inventory.items.iron_ore -= ironNeed;
    state.inventory.items.mithril_ore -= mithrilNeed;
    state.inventory.items.dragon_crystal -= crystalNeed;
    state.gold -= cfg.craftGoldCost;

    // 打鐵熟練度越高，新打造的武器附帶額外攻擊加成與更高紫／金品質機率
    const smithingBonusAtk = Math.max(0, (smithingLevel - 1) * 2);
    const quality = rollEquipQuality('craft', smithingLevel);
    const affixes = rollAffixesForTier(cfg.tier, quality);
    const newWeapon: OwnedWeapon = {
      uid: createWeaponUid(weaponId),
      weaponId,
      enhanceLevel: 0,
      bonusAttackFromSmithing: smithingBonusAtk,
      quality,
      affixes,
    };

    state.inventory.weapons.push(newWeapon);

    // 若新武器攻擊力更高則自動裝備
    const currentWeapon = state.inventory.weapons.find((w) => w.uid === state.equippedWeaponUid);
    let autoEquipped = false;
    if (!currentWeapon || computeWeaponTotalAttack(newWeapon) >= computeWeaponTotalAttack(currentWeapon)) {
      state.equippedWeaponUid = newWeapon.uid;
      autoEquipped = true;
    }

    const expGain = cfg.tier >= 5 ? 80 : cfg.tier >= 4 ? 52 : 28;
    const leveledUp = this.addSmithingExp(state, expGain);
    const qMeta = EQUIP_QUALITY_META[quality];
    const bonusText = smithingBonusAtk > 0 ? `（熟練 +${smithingBonusAtk} 攻）` : '';
    const equipText = autoEquipped ? '並已自動裝備' : '已存入背包';

    return {
      success: true,
      smithingLeveledUp: leveledUp,
      message: `鍛造成功！獲得【${qMeta.label}】「${cfg.name}」（${affixes.length} 詞條）${bonusText}，${equipText}。`,
    };
  }

  static enhanceEquippedWeapon(state: SaveData): CraftResult {
    const weapon = state.inventory.weapons.find((w) => w.uid === state.equippedWeaponUid);
    if (!weapon) {
      return { success: false, message: '目前沒有裝備任何武器。' };
    }

    if (weapon.enhanceLevel >= MAX_ENHANCE_LEVEL) {
      return { success: false, message: `武器已達最高強化上限（+${MAX_ENHANCE_LEVEL}）！` };
    }

    const cfg = WEAPON_CONFIGS[weapon.weaponId];
    const cost = getWeaponEnhanceCost(weapon.enhanceLevel, cfg.tier);
    const oreName = ITEM_CONFIGS[cost.oreId].name;

    if (state.inventory.items[cost.oreId] < cost.oreCost) {
      return { success: false, message: `${oreName}不足（需要 ${cost.oreCost} 個）。` };
    }
    if (state.gold < cost.goldCost) {
      return { success: false, message: `銀兩不足（需要 ${cost.goldCost} G）。` };
    }

    state.inventory.items[cost.oreId] -= cost.oreCost;
    state.gold -= cost.goldCost;

    const smithingLevel = state.professions.smithing.level;
    const successRate = getWeaponEnhanceSuccessRate(weapon.enhanceLevel, smithingLevel);

    if (Math.random() <= successRate) {
      weapon.enhanceLevel += 1;
      const extraFromSmithing = Math.max(0, smithingLevel - 1);
      weapon.bonusAttackFromSmithing += extraFromSmithing;
      const totalGain = getEnhanceAttackGainPerLevel(smithingLevel, cfg.tier);
      const expGain = cfg.tier >= 5 ? 45 : cfg.tier >= 4 ? 32 : 22;
      const leveledUp = this.addSmithingExp(state, expGain);

      return {
        success: true,
        smithingLeveledUp: leveledUp,
        message: `強化成功！「${cfg.name} +${weapon.enhanceLevel}」攻擊力 +${totalGain}！`,
      };
    }

    // 失敗不爆裝，仍給予少量打鐵熟練經驗
    const leveledUp = this.addSmithingExp(state, 12);
    return {
      success: false,
      smithingLeveledUp: leveledUp,
      message: `強化失敗（武器未損壞），累積打鐵經驗 +12！`,
    };
  }

  /**
   * 鐵匠「詞條洗鍊／重鑄」：
   * - 消耗對應階級礦石（鐵礦／秘銀／龍晶）與銀兩
   * - 保留原有強化等級（+0~+10），不降品質且有機會微幅升階
   * - 回傳 ReforgeProposal 供玩家比對「舊詞條 vs 新詞條」後決定是否保留
   */
  static rollReforgePreview(
    state: SaveData,
    targetKind: 'weapon' | 'gear',
    targetKey: string,
  ): CraftResult {
    let tier = 1;
    let itemName = '';
    let enhanceLevel = 0;
    let oldQuality: EquipQuality = 'common';
    let oldAffixes = [] as ReforgeProposal['oldAffixes'];

    if (targetKind === 'weapon') {
      const wp = state.inventory.weapons.find((w) => w.uid === targetKey);
      if (!wp) return { success: false, message: '找不到欲洗鍊的武器。' };
      const cfg = WEAPON_CONFIGS[wp.weaponId];
      tier = cfg.tier;
      itemName = cfg.name;
      enhanceLevel = wp.enhanceLevel;
      oldQuality = wp.quality ?? 'common';
      oldAffixes = [...(wp.affixes ?? [])];
    } else {
      const gid = targetKey as GearId;
      if (!state.ownedGear.includes(gid) || !GEAR_CONFIGS[gid]) {
        return { success: false, message: '尚未擁有該件防具／飾品。' };
      }
      const cfg = GEAR_CONFIGS[gid];
      const roll = state.gearRolls[gid] ?? { quality: 'common', affixes: [] };
      tier = cfg.tier;
      itemName = cfg.name;
      oldQuality = roll.quality ?? 'common';
      oldAffixes = [...(roll.affixes ?? [])];
    }

    const cost = getReforgeCost(tier);
    const oreName = ITEM_CONFIGS[cost.oreId].name;
    if (state.inventory.items[cost.oreId] < cost.oreCost) {
      return { success: false, message: `${oreName}不足（洗鍊需要 ${cost.oreCost} 個）。` };
    }
    if (state.gold < cost.goldCost) {
      return { success: false, message: `銀兩不足（洗鍊需要 ${cost.goldCost} G）。` };
    }

    state.inventory.items[cost.oreId] -= cost.oreCost;
    state.gold -= cost.goldCost;

    const smithingLevel = state.professions.smithing.level;
    const upgradeChance = Math.min(0.42, 0.18 + Math.max(0, smithingLevel - 1) * 0.04);
    let newQuality: EquipQuality = oldQuality;
    let upgradedQuality = false;

    if (oldQuality === 'common') {
      // 普通白裝洗鍊必定至少升至精良（綠），讓洗鍊必有詞條回饋
      newQuality = Math.random() < upgradeChance ? 'rare' : 'uncommon';
      upgradedQuality = true;
    } else if (oldQuality !== 'legendary' && oldQuality !== 'mythic' && Math.random() < upgradeChance) {
      newQuality = getNextEquipQuality(oldQuality);
      upgradedQuality = newQuality !== oldQuality;
    }

    const newAffixes = rollAffixesForTier(tier, newQuality);
    const leveledUp = this.addSmithingExp(state, 16 + tier * 4);

    const proposal: ReforgeProposal = {
      targetKind,
      targetKey,
      itemName,
      tier,
      enhanceLevel,
      oldQuality,
      oldAffixes,
      newQuality,
      newAffixes,
      upgradedQuality,
    };

    const qLabel = EQUIP_QUALITY_META[newQuality].label;
    return {
      success: true,
      smithingLeveledUp: leveledUp,
      proposal,
      message: upgradedQuality
        ? `✨ 洗鍊大成功！品質晉升為【${qLabel}】！請比較新舊詞條後選擇保留或放棄。`
        : `⚒ 洗鍊完成（【${qLabel}】${newAffixes.length} 條詞條），請選擇「保留新詞條」或「維持原樣」。`,
    };
  }

  static applyReforgeProposal(state: SaveData, proposal: ReforgeProposal): CraftResult {
    if (proposal.targetKind === 'weapon') {
      const wp = state.inventory.weapons.find((w) => w.uid === proposal.targetKey);
      if (!wp) return { success: false, message: '找不到對應武器，套用失敗。' };
      wp.quality = proposal.newQuality;
      wp.affixes = proposal.newAffixes.map((a) => ({ ...a }));
      return {
        success: true,
        message: `✔ 已保留「${proposal.itemName}」的新詞條（【${EQUIP_QUALITY_META[proposal.newQuality].label}】）！`,
      };
    }

    const gid = proposal.targetKey as GearId;
    if (!state.ownedGear.includes(gid)) {
      return { success: false, message: '找不到對應防具，套用失敗。' };
    }
    state.gearRolls[gid] = {
      quality: proposal.newQuality,
      affixes: proposal.newAffixes.map((a) => ({ ...a })),
    };
    return {
      success: true,
      message: `✔ 已保留「${proposal.itemName}」的新詞條（【${EQUIP_QUALITY_META[proposal.newQuality].label}】）！`,
    };
  }

  /** 分解單件未穿戴武器，返還銀兩與對應礦石 */
  static salvageWeapon(state: SaveData, uid: string): CraftResult {
    if (uid === state.equippedWeaponUid) {
      return { success: false, message: '無法分解正在裝備中的武器！' };
    }
    const idx = state.inventory.weapons.findIndex((w) => w.uid === uid);
    if (idx < 0) return { success: false, message: '找不到該武器。' };
    const wp = state.inventory.weapons[idx];
    const cfg = WEAPON_CONFIGS[wp.weaponId];
    const reward = getSalvageReward(cfg.tier, wp.quality ?? 'common');
    state.inventory.weapons.splice(idx, 1);
    state.gold += reward.gold;
    state.inventory.items[reward.oreId] = (state.inventory.items[reward.oreId] ?? 0) + reward.oreQty;
    const oreName = ITEM_CONFIGS[reward.oreId].name;
    return {
      success: true,
      message: `♻ 已分解「${cfg.name}」，獲得 ${reward.gold} G 與 ${oreName} x${reward.oreQty}！`,
    };
  }

  /** 分解單件未穿戴防具／飾品，返還銀兩與對應礦石 */
  static salvageGear(state: SaveData, gearId: GearId): CraftResult {
    const cfg = GEAR_CONFIGS[gearId];
    if (!cfg) return { success: false, message: '找不到該防具。' };
    if (state.equippedGear[cfg.slot] === gearId) {
      return { success: false, message: '無法分解正在裝備中的防具／飾品！' };
    }
    const idx = state.ownedGear.indexOf(gearId);
    if (idx < 0) return { success: false, message: '尚未擁有該防具。' };
    const roll = state.gearRolls[gearId];
    const reward = getSalvageReward(cfg.tier, roll?.quality ?? 'common');
    state.ownedGear.splice(idx, 1);
    delete state.gearRolls[gearId];
    state.gold += reward.gold;
    state.inventory.items[reward.oreId] = (state.inventory.items[reward.oreId] ?? 0) + reward.oreQty;
    const oreName = ITEM_CONFIGS[reward.oreId].name;
    return {
      success: true,
      message: `♻ 已分解「${cfg.name}」，獲得 ${reward.gold} G 與 ${oreName} x${reward.oreQty}！`,
    };
  }

  /** 一鍵分解所有未穿戴的藍裝以下（普通／精良／稀有）武器與防具 */
  static salvageBlueAndBelow(state: SaveData): CraftResult {
    const isBlueOrBelow = (q: EquipQuality | undefined): boolean =>
      !q || q === 'common' || q === 'uncommon' || q === 'rare';

    let count = 0;
    let totalGold = 0;
    const oreGains: Record<string, number> = { iron_ore: 0, mithril_ore: 0, dragon_crystal: 0 };

    // 過濾未穿戴的藍裝以下武器
    const keptWeapons = [];
    for (const wp of state.inventory.weapons) {
      if (wp.uid !== state.equippedWeaponUid && isBlueOrBelow(wp.quality)) {
        const cfg = WEAPON_CONFIGS[wp.weaponId];
        const r = getSalvageReward(cfg.tier, wp.quality ?? 'common');
        totalGold += r.gold;
        oreGains[r.oreId] += r.oreQty;
        count += 1;
      } else {
        keptWeapons.push(wp);
      }
    }
    state.inventory.weapons = keptWeapons;

    // 過濾未穿戴的藍裝以下防具
    const equippedSet = new Set(Object.values(state.equippedGear).filter(Boolean));
    const keptGear: GearId[] = [];
    for (const gid of state.ownedGear) {
      const roll = state.gearRolls[gid];
      if (!equippedSet.has(gid) && isBlueOrBelow(roll?.quality)) {
        const cfg = GEAR_CONFIGS[gid];
        const r = getSalvageReward(cfg.tier, roll?.quality ?? 'common');
        totalGold += r.gold;
        oreGains[r.oreId] += r.oreQty;
        delete state.gearRolls[gid];
        count += 1;
      } else {
        keptGear.push(gid);
      }
    }
    state.ownedGear = keptGear;

    if (count === 0) {
      return { success: false, message: '行囊中沒有可分解的藍裝以下（未穿戴）裝備。' };
    }

    state.gold += totalGold;
    state.inventory.items.iron_ore += oreGains.iron_ore;
    state.inventory.items.mithril_ore += oreGains.mithril_ore;
    state.inventory.items.dragon_crystal += oreGains.dragon_crystal;

    const parts: string[] = [`${totalGold} G`];
    if (oreGains.iron_ore > 0) parts.push(`鐵礦 x${oreGains.iron_ore}`);
    if (oreGains.mithril_ore > 0) parts.push(`秘銀 x${oreGains.mithril_ore}`);
    if (oreGains.dragon_crystal > 0) parts.push(`龍晶 x${oreGains.dragon_crystal}`);

    return {
      success: true,
      message: `♻ 一鍵分解 ${count} 件藍裝以下裝備，獲得 ${parts.join('、')}！`,
    };
  }
}
