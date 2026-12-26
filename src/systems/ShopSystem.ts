import { CLASS_CONFIGS } from '../config/classes';
import {
  EQUIP_QUALITY_META,
  GEAR_CONFIGS,
  rollAffixesForTier,
  rollEquipQuality,
  SHOP_POTION_PRICES,
} from '../config/gear';
import { ITEM_CONFIGS } from '../config/items';
import { MOUNT_CONFIGS, PET_CONFIGS } from '../config/petsAndMounts';
import { GearId, MountId, PetId, SaveData } from '../types/game';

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

  static buyPet(state: SaveData, petId: PetId): { ok: boolean; message: string } {
    const cfg = PET_CONFIGS[petId];
    if (!cfg || !cfg.shopPrice) {
      return { ok: false, message: '此寵物僅能透過冒險掉落取得。' };
    }
    if (!state.unlockedPets) state.unlockedPets = [];
    if (state.unlockedPets.includes(petId)) {
      return { ok: false, message: `你已經擁有寵物「${cfg.name}」了！` };
    }
    if (state.gold < cfg.shopPrice) {
      return { ok: false, message: `銀兩不足（需要 ${cfg.shopPrice} G）。` };
    }
    state.gold -= cfg.shopPrice;
    state.unlockedPets.push(petId);
    state.equippedPetId = petId;
    return { ok: true, message: `已購買並出戰寵物「${cfg.name}」！` };
  }

  static equipPet(state: SaveData, petId: PetId | null): { ok: boolean; message: string } {
    if (!petId) {
      state.equippedPetId = null;
      return { ok: true, message: '已召回寵物。' };
    }
    const cfg = PET_CONFIGS[petId];
    if (!cfg || !(state.unlockedPets ?? []).includes(petId)) {
      return { ok: false, message: '尚未解鎖此寵物。' };
    }
    state.equippedPetId = petId;
    return { ok: true, message: `已出戰寵物「${cfg.name}」（${cfg.summary}）！` };
  }

  static buyMount(state: SaveData, mountId: MountId): { ok: boolean; message: string } {
    const cfg = MOUNT_CONFIGS[mountId];
    if (!cfg) return { ok: false, message: '找不到該坐騎。' };
    if (!state.unlockedMounts) state.unlockedMounts = [];
    if (state.unlockedMounts.includes(mountId)) {
      return { ok: false, message: `你已經擁有坐騎「${cfg.name}」了！` };
    }
    if (state.gold < cfg.shopPrice) {
      return { ok: false, message: `銀兩不足（需要 ${cfg.shopPrice} G）。` };
    }
    state.gold -= cfg.shopPrice;
    state.unlockedMounts.push(mountId);
    state.equippedMountId = mountId;
    return { ok: true, message: `已購買並裝備坐騎「${cfg.name}」！按 V 或點「坐騎」即可騎乘。` };
  }

  static equipMount(state: SaveData, mountId: MountId | null): { ok: boolean; message: string } {
    if (!mountId) {
      state.equippedMountId = null;
      return { ok: true, message: '已卸下坐騎。' };
    }
    const cfg = MOUNT_CONFIGS[mountId];
    if (!cfg || !(state.unlockedMounts ?? []).includes(mountId)) {
      return { ok: false, message: '尚未解鎖此坐騎。' };
    }
    state.equippedMountId = mountId;
    return { ok: true, message: `已裝備坐騎「${cfg.name}」（跑圖移速 +${cfg.speedBonusPct}%）！` };
  }
}
