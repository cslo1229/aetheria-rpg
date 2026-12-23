import { CLASS_CONFIGS } from '../config/classes';
import {
  EQUIP_QUALITY_META,
  GEAR_CONFIGS,
  rollAffixesForTier,
  rollEquipQuality,
  SHOP_POTION_PRICES,
} from '../config/gear';
import { ITEM_CONFIGS } from '../config/items';
import { GearId, SaveData } from '../types/game';

export type ShopPotionKind = keyof typeof SHOP_POTION_PRICES;

export class ShopSystem {
  static buyPotion(
    state: SaveData,
    kind: ShopPotionKind,
    qty = 1,
  ): { ok: boolean; message: string } {
    const unit = SHOP_POTION_PRICES[kind];
    const total = unit * qty;
    if (state.gold < total) {
      return { ok: false, message: `銀兩不足（需要 ${total} G）。` };
    }
    state.gold -= total;
    state.inventory.items[kind] += qty;
    const label = ITEM_CONFIGS[kind].name;
    return { ok: true, message: `已購買 ${label} x${qty}（花費 ${total} G）。` };
  }

  static buyGear(state: SaveData, gearId: GearId): { ok: boolean; message: string } {
    const cfg = GEAR_CONFIGS[gearId];
    if (!cfg) return { ok: false, message: '找不到該裝備。' };
    if (cfg.towerExclusive) {
      return { ok: false, message: '此為無盡魔塔專屬神裝，僅能於試煉之塔掉落！' };
    }
    if (state.ownedGear.includes(gearId)) {
      return { ok: false, message: `你已經擁有「${cfg.name}」了！` };
    }
    if (state.gold < cfg.price) {
      return { ok: false, message: `銀兩不足（需要 ${cfg.price} G）。` };
    }
    state.gold -= cfg.price;
    state.ownedGear.push(gearId);
    const quality = rollEquipQuality('shop');
    const affixes = rollAffixesForTier(cfg.tier, quality);
    state.gearRolls[gearId] = { quality, affixes };
    state.equippedGear[cfg.slot] = gearId;
    const qLabel = EQUIP_QUALITY_META[quality].label;
    return {
      ok: true,
      message: `已購買並自動裝備【${qLabel}】「${cfg.name}」（${affixes.length} 詞條）！`,
    };
  }

  static equipGear(state: SaveData, gearId: GearId): { ok: boolean; message: string } {
    const cfg = GEAR_CONFIGS[gearId];
    if (!cfg || !state.ownedGear.includes(gearId)) {
      return { ok: false, message: '尚未擁有此裝備。' };
    }
    if (cfg.requiredClass && cfg.requiredClass !== state.classId) {
      const reqName = CLASS_CONFIGS[cfg.requiredClass].name;
      return {
        ok: false,
        message: `「${cfg.name}」限定【${reqName}】裝備！可存入「帳號共用倉庫」給其他槽位角色使用。`,
      };
    }
    state.equippedGear[cfg.slot] = gearId;
    return { ok: true, message: `已裝備「${cfg.name}」！` };
  }
}
