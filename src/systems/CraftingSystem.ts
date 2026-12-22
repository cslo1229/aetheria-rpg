import { getProfessionExpToNext } from '../config/gameConfig';
import { ITEM_CONFIGS } from '../config/items';
import {
  computeWeaponTotalAttack,
  getEnhanceAttackGainPerLevel,
  getWeaponEnhanceCost,
  getWeaponEnhanceSuccessRate,
  MAX_ENHANCE_LEVEL,
  WEAPON_CONFIGS,
} from '../config/weapons';
import { CraftResult, OwnedWeapon, SaveData, WeaponId } from '../types/game';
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

    // 打鐵熟練度越高，新打造的武器附帶額外鍛造攻擊加成
    const smithingBonusAtk = Math.max(0, (smithingLevel - 1) * 2);
    const newWeapon: OwnedWeapon = {
      uid: createWeaponUid(weaponId),
      weaponId,
      enhanceLevel: 0,
      bonusAttackFromSmithing: smithingBonusAtk,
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
    const bonusText = smithingBonusAtk > 0 ? `（熟練加成 +${smithingBonusAtk} 攻）` : '';
    const equipText = autoEquipped ? '並已自動裝備' : '已存入背包';

    return {
      success: true,
      smithingLeveledUp: leveledUp,
      message: `鍛造成功！獲得「${cfg.name}」${bonusText}，${equipText}。`,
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
}
