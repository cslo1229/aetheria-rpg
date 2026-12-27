import { deleteDoc, doc, getDoc, runTransaction } from 'firebase/firestore';
import { CLASS_CONFIGS, isAdvancedClassForBase } from '../config/classes';
import { auth, firestoreDb as db, isFirebaseConfigured } from '../config/firebase';
import {
  computeDerivedStats,
  DEFAULT_SERVER_EVENT_SETTINGS,
  LEGACY_SAVE_STORAGE_KEY,
  sanitizeServerEventSettings,
  SAVE_SLOTS_STORAGE_KEY,
  SAVE_VERSION,
  ServerEventSettings,
  setServerEventSettings,
} from '../config/gameConfig';
import { GEAR_CONFIGS, isValidAffixType, isValidEquipQuality } from '../config/gear';
import { isValidMapId, MAP_CONFIGS, PLAYER_SPAWN } from '../config/mapConfig';
import { isValidMountId, isValidPetId } from '../config/petsAndMounts';
import { QUEST_LIST } from '../config/quests';
import { getSkillsForClass, SKILL_MAP } from '../config/skills';
import { WEAPON_CONFIGS } from '../config/weapons';
import {
  ClassId,
  EquipAffix,
  EquipQuality,
  GearId,
  GearSlot,
  Gender,
  MapId,
  MountId,
  OwnedGearRoll,
  OwnedWeapon,
  PetId,
  QuestProgress,
  SaveData,
  SaveSlotStore,
  SlotId,
  WeaponId,
} from '../types/game';

const EXPORT_PREFIX = 'AETH4:';

function sanitizeAffixes(raw: unknown): EquipAffix[] {
  if (!Array.isArray(raw)) return [];
  const out: EquipAffix[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === 'object' &&
      isValidAffixType((item as { type?: unknown }).type) &&
      typeof (item as { value?: unknown }).value === 'number' &&
      Number.isFinite((item as { value: number }).value) &&
      (item as { value: number }).value > 0
    ) {
      out.push({
        type: (item as { type: EquipAffix['type'] }).type,
        value: (item as { value: number }).value,
      });
    }
  }
  return out.slice(0, 4);
}

export function createWeaponUid(weaponId: WeaponId): string {
  return `${weaponId}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function buildDefaultSkillsForClass(classId: ClassId): {
  skillLevels: Record<string, number>;
  skillSlots: Array<string | null>;
} {
  const classSkills = getSkillsForClass(classId);
  const skillLevels: Record<string, number> = {};
  for (const s of classSkills) {
    skillLevels[s.id] = s.tier === 1 ? 1 : 0;
  }
  const skillSlots: Array<string | null> = [
    classSkills[0]?.id ?? null,
    classSkills[1]?.id ?? null,
    classSkills[2]?.id ?? null,
    classSkills[3]?.id ?? null,
    classSkills[4]?.id ?? null,
  ];
  return { skillLevels, skillSlots };
}

function buildDefaultQuests(): Record<string, QuestProgress> {
  const quests: Record<string, QuestProgress> = {};
  for (const q of QUEST_LIST) {
    quests[q.id] = { progress: 0, claimed: false };
  }
  return quests;
}

function defaultCharacterName(classId: ClassId, gender: Gender): string {
  const cls = CLASS_CONFIGS[classId];
  return `${cls.name}${gender === 'female' ? '少女' : '勇者'}`;
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUtf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export class SaveSystem {
  static readonly SLOTS: SlotId[] = [1, 2, 3];

  static createNewSave(
    classId: ClassId,
    gender: Gender = 'male',
    slotId: SlotId = 1,
    characterName?: string,
  ): SaveData {
    const classCfg = CLASS_CONFIGS[classId];
    const starterWeaponId = classCfg.starterWeaponId;
    const starterWeapon: OwnedWeapon = {
      uid: createWeaponUid(starterWeaponId),
      weaponId: starterWeaponId,
      enhanceLevel: 0,
      bonusAttackFromSmithing: 0,
      quality: 'common',
      affixes: [],
    };

    const stats = { ...classCfg.baseStats };
    const equippedGear: Record<GearSlot, GearId | null> = {
      helm: null,
      armor: null,
      accessory: null,
    };
    const gearRolls: Partial<Record<GearId, OwnedGearRoll>> = {};
    const derived = computeDerivedStats(classId, 1, stats, starterWeapon, equippedGear, gearRolls);
    const { skillLevels, skillSlots } = buildDefaultSkillsForClass(classId);
    const cleanName = (characterName ?? '').trim().slice(0, 14) || defaultCharacterName(classId, gender);

    return {
      version: SAVE_VERSION,
      slotId,
      characterName: cleanName,
      mapId: 'dawn_town',
      classId,
      gender,
      level: 1,
      exp: 0,
      hp: derived.maxHp,
      mp: derived.maxMp,
      statPoints: 0,
      skillPoints: 0,
      stats,
      skillLevels,
      skillSlots,
      gold: 80,
      equippedWeaponUid: starterWeapon.uid,
      equippedGear,
      ownedGear: [],
      gearRolls,
      quests: buildDefaultQuests(),
      inventory: {
        items: {
          hp_potion: 3,
          mp_potion: 3,
          hp_potion_lg: 0,
          mp_potion_lg: 0,
          iron_ore: 0,
          mithril_ore: 0,
          dragon_crystal: 0,
        },
        weapons: [starterWeapon],
      },
      professions: {
        mining: { level: 1, exp: 0 },
        smithing: { level: 1, exp: 0 },
      },
      position: {
        x: PLAYER_SPAWN.x,
        y: PLAYER_SPAWN.y,
      },
      highestTowerFloor: 0,
      trialBestStars: {},
      advancedClassId: null,
      isAwakened: false,
      unlockedPets: [],
      equippedPetId: null,
      unlockedMounts: [],
      equippedMountId: null,
      savedAt: new Date().toISOString(),
    };
  }

  /**
   * 嚴格驗證並正規化任意版本（v1 / v2 / v3 / v4）的存檔物件至最新格式。
   * 舊裝備無損保留原本強化值並自動補上預設品質與空詞條陣列。
   */
  static normalizeSaveData(rawObj: unknown, fallbackSlotId: SlotId = 1): SaveData | null {
    if (!rawObj || typeof rawObj !== 'object') return null;
    const parsed = rawObj as Partial<SaveData> & { classId?: string };

    if (
      (parsed.version !== 1 &&
        parsed.version !== 2 &&
        parsed.version !== 3 &&
        parsed.version !== SAVE_VERSION) ||
      !parsed.classId ||
      typeof parsed.level !== 'number' ||
      !Number.isFinite(parsed.level) ||
      !parsed.stats ||
      !parsed.inventory ||
      !Array.isArray(parsed.inventory.weapons) ||
      parsed.inventory.weapons.length === 0
    ) {
      return null;
    }

    const rawClassId = String(parsed.classId);
    const normalizedClassId = (rawClassId === 'mage' ? 'wizard' : rawClassId) as ClassId;
    if (!(normalizedClassId in CLASS_CONFIGS)) {
      return null;
    }

    const gender: Gender =
      parsed.gender === 'male' || parsed.gender === 'female'
        ? parsed.gender
        : normalizedClassId === 'priest'
          ? 'female'
          : 'male';

    const validWeapons: OwnedWeapon[] = parsed.inventory.weapons
      .filter((w) => w && typeof w.uid === 'string' && w.weaponId in WEAPON_CONFIGS)
      .map((w) => {
        const quality: EquipQuality = isValidEquipQuality(w.quality) ? w.quality : 'common';
        return {
          uid: w.uid,
          weaponId: w.weaponId,
          enhanceLevel: Math.max(0, Math.min(10, Math.floor(Number(w.enhanceLevel) || 0))),
          bonusAttackFromSmithing: Math.max(0, Math.floor(Number(w.bonusAttackFromSmithing) || 0)),
          quality,
          affixes: sanitizeAffixes(w.affixes),
        };
      });
    if (validWeapons.length === 0) return null;

    const equippedUid = validWeapons.some((w) => w.uid === parsed.equippedWeaponUid)
      ? (parsed.equippedWeaponUid as string)
      : validWeapons[0].uid;

    const level = Math.max(1, Math.min(99, Math.floor(parsed.level)));
    const defaults = buildDefaultSkillsForClass(normalizedClassId);

    const skillLevels: Record<string, number> = { ...defaults.skillLevels };
    if (parsed.skillLevels && typeof parsed.skillLevels === 'object') {
      for (const [sid, slv] of Object.entries(parsed.skillLevels)) {
        if ((sid in skillLevels || sid.startsWith('ult_')) && typeof slv === 'number') {
          skillLevels[sid] = Math.max(0, Math.min(5, Math.floor(slv)));
        }
      }
    }
    const classSkills = getSkillsForClass(normalizedClassId);
    if (classSkills[0] && (skillLevels[classSkills[0].id] ?? 0) < 1) {
      skillLevels[classSkills[0].id] = 1;
    }

    let skillSlots = [...defaults.skillSlots];
    if (Array.isArray(parsed.skillSlots) && parsed.skillSlots.length === 5) {
      skillSlots = parsed.skillSlots.map((sid) => {
        if (typeof sid === 'string' && SKILL_MAP[sid]?.classId === normalizedClassId) {
          return sid;
        }
        return null;
      });
    }

    const skillPoints =
      typeof parsed.skillPoints === 'number' && Number.isFinite(parsed.skillPoints)
        ? Math.max(0, Math.floor(parsed.skillPoints))
        : Math.max(0, level - 1);

    const ownedGear: GearId[] = Array.isArray(parsed.ownedGear)
      ? Array.from(
          new Set(
            parsed.ownedGear.filter((g): g is GearId => typeof g === 'string' && g in GEAR_CONFIGS),
          ),
        )
      : [];

    const gearRolls: Partial<Record<GearId, OwnedGearRoll>> = {};
    const rawRolls =
      parsed.gearRolls && typeof parsed.gearRolls === 'object' ? parsed.gearRolls : {};
    for (const gid of ownedGear) {
      const existing = rawRolls[gid];
      if (existing && typeof existing === 'object') {
        gearRolls[gid] = {
          quality: isValidEquipQuality(existing.quality) ? existing.quality : 'common',
          affixes: sanitizeAffixes(existing.affixes),
        };
      } else {
        gearRolls[gid] = { quality: 'common', affixes: [] };
      }
    }

    const equippedGear: Record<GearSlot, GearId | null> = {
      helm: null,
      armor: null,
      accessory: null,
    };
    if (parsed.equippedGear && typeof parsed.equippedGear === 'object') {
      for (const slot of ['helm', 'armor', 'accessory'] as GearSlot[]) {
        const gid = parsed.equippedGear[slot];
        if (gid && gid in GEAR_CONFIGS && ownedGear.includes(gid)) {
          equippedGear[slot] = gid;
        }
      }
    }

    const quests = buildDefaultQuests();
    if (parsed.quests && typeof parsed.quests === 'object') {
      for (const q of QUEST_LIST) {
        const prev = parsed.quests[q.id];
        if (prev && typeof prev.progress === 'number') {
          quests[q.id] = {
            progress: Math.max(0, Math.floor(prev.progress)),
            claimed: Boolean(prev.claimed),
          };
        }
      }
    }

    const mapId: MapId = isValidMapId(parsed.mapId) ? parsed.mapId : 'dawn_town';
    const mapDefaultSpawn = MAP_CONFIGS[mapId].spawn;
    const slotId: SlotId =
      parsed.slotId === 1 || parsed.slotId === 2 || parsed.slotId === 3
        ? parsed.slotId
        : fallbackSlotId;

    const characterName =
      typeof parsed.characterName === 'string' && parsed.characterName.trim().length > 0
        ? parsed.characterName.trim().slice(0, 14)
        : defaultCharacterName(normalizedClassId, gender);

    const rawItems = parsed.inventory.items as Partial<Record<string, number>> | undefined;
    const highestTowerFloor =
      typeof parsed.highestTowerFloor === 'number' && Number.isFinite(parsed.highestTowerFloor)
        ? Math.max(0, Math.floor(parsed.highestTowerFloor))
        : 0;
    const bestBossClearMs =
      typeof parsed.bestBossClearMs === 'number' &&
      Number.isFinite(parsed.bestBossClearMs) &&
      parsed.bestBossClearMs > 0
        ? Math.floor(parsed.bestBossClearMs)
        : undefined;

    const trialBestStars: Record<string, number> = {};
    if (parsed.trialBestStars && typeof parsed.trialBestStars === 'object') {
      for (const [tid, st] of Object.entries(parsed.trialBestStars)) {
        const n = Math.floor(Number(st) || 0);
        if (n >= 1 && n <= 3) {
          trialBestStars[tid] = n;
        }
      }
    }

    const safeNonNeg = (v: unknown, fallback = 0): number =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : fallback;

    const normalized: SaveData = {
      version: SAVE_VERSION,
      slotId,
      characterName,
      mapId,
      classId: normalizedClassId,
      gender,
      level,
      exp: safeNonNeg(parsed.exp, 0),
      hp: Math.max(1, safeNonNeg(parsed.hp, 100)),
      mp: safeNonNeg(parsed.mp, 50),
      statPoints: safeNonNeg(parsed.statPoints, 0),
      skillPoints,
      stats: {
        str: Math.max(1, safeNonNeg(parsed.stats.str, 5)),
        dex: Math.max(1, safeNonNeg(parsed.stats.dex, 5)),
        int: Math.max(1, safeNonNeg(parsed.stats.int, 5)),
        con: Math.max(1, safeNonNeg(parsed.stats.con, 5)),
      },
      skillLevels,
      skillSlots,
      gold: safeNonNeg(parsed.gold, 0),
      equippedWeaponUid: equippedUid,
      equippedGear,
      ownedGear,
      gearRolls,
      quests,
      inventory: {
        items: {
          hp_potion: safeNonNeg(rawItems?.hp_potion, 3),
          mp_potion: safeNonNeg(rawItems?.mp_potion, 3),
          hp_potion_lg: safeNonNeg(rawItems?.hp_potion_lg, 0),
          mp_potion_lg: safeNonNeg(rawItems?.mp_potion_lg, 0),
          iron_ore: safeNonNeg(rawItems?.iron_ore, 0),
          mithril_ore: safeNonNeg(rawItems?.mithril_ore, 0),
          dragon_crystal: safeNonNeg(rawItems?.dragon_crystal, 0),
        },
        weapons: validWeapons,
      },
      professions: {
        mining: {
          level: Math.max(1, safeNonNeg(parsed.professions?.mining?.level, 1)),
          exp: safeNonNeg(parsed.professions?.mining?.exp, 0),
        },
        smithing: {
          level: Math.max(1, safeNonNeg(parsed.professions?.smithing?.level, 1)),
          exp: safeNonNeg(parsed.professions?.smithing?.exp, 0),
        },
      },
      position: {
        x:
          typeof parsed.position?.x === 'number' && Number.isFinite(parsed.position.x)
            ? parsed.position.x
            : mapDefaultSpawn.x,
        y:
          typeof parsed.position?.y === 'number' && Number.isFinite(parsed.position.y)
            ? parsed.position.y
            : mapDefaultSpawn.y,
      },
      highestTowerFloor,
      trialBestStars,
      ...(() => {
        const validAdv = isAdvancedClassForBase(normalizedClassId, parsed.advancedClassId)
          ? parsed.advancedClassId
          : null;
        return {
          advancedClassId: validAdv,
          isAwakened: Boolean(validAdv && parsed.isAwakened === true),
        };
      })(),
      ...(() => {
        const unlockedPets: PetId[] = Array.isArray(parsed.unlockedPets)
          ? Array.from(new Set(parsed.unlockedPets.filter((id): id is PetId => isValidPetId(id))))
          : [];
        const equippedPetId: PetId | null =
          isValidPetId(parsed.equippedPetId) && unlockedPets.includes(parsed.equippedPetId)
            ? parsed.equippedPetId
            : null;
        const unlockedMounts: MountId[] = Array.isArray(parsed.unlockedMounts)
          ? Array.from(new Set(parsed.unlockedMounts.filter((id): id is MountId => isValidMountId(id))))
          : [];
        const equippedMountId: MountId | null =
          isValidMountId(parsed.equippedMountId) && unlockedMounts.includes(parsed.equippedMountId)
            ? parsed.equippedMountId
            : null;
        return { unlockedPets, equippedPetId, unlockedMounts, equippedMountId };
      })(),
      ...(bestBossClearMs !== undefined ? { bestBossClearMs } : {}),
      ...(typeof parsed.guildId === 'string' && parsed.guildId.length > 0
        ? { guildId: parsed.guildId }
        : {}),
      ...(typeof parsed.guildTag === 'string' && parsed.guildTag.length > 0
        ? { guildTag: parsed.guildTag.slice(0, 4) }
        : {}),
      ...(typeof parsed.guildColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.guildColor)
        ? { guildColor: parsed.guildColor }
        : {}),
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
    };

    return normalized;
  }

  /**
   * 讀取 3 角色槽位儲存庫。
   * 若尚未建立 v4 儲存庫但偵測到舊版單槽位存檔 `aetheria_rpg_save_v1`，自動無損遷移至「槽位 1」。
   */
  static loadStore(): { store: SaveSlotStore; migratedFromLegacy: boolean } {
    const emptyStore: SaveSlotStore = {
      storeVersion: 4,
      activeSlotId: 1,
      slots: { 1: null, 2: null, 3: null },
    };

    try {
      const rawStore = window.localStorage.getItem(SAVE_SLOTS_STORAGE_KEY);
      if (rawStore) {
        const parsed = JSON.parse(rawStore) as Partial<SaveSlotStore>;
        if (parsed && parsed.slots && typeof parsed.slots === 'object') {
          const store: SaveSlotStore = {
            storeVersion: 4,
            activeSlotId:
              parsed.activeSlotId === 1 || parsed.activeSlotId === 2 || parsed.activeSlotId === 3
                ? parsed.activeSlotId
                : 1,
            slots: {
              1: parsed.slots[1] ? this.normalizeSaveData(parsed.slots[1], 1) : null,
              2: parsed.slots[2] ? this.normalizeSaveData(parsed.slots[2], 2) : null,
              3: parsed.slots[3] ? this.normalizeSaveData(parsed.slots[3], 3) : null,
            },
          };
          return { store, migratedFromLegacy: false };
        }
      }

      // 無損自動遷移舊版單槽存檔至槽位 1
      const legacyRaw = window.localStorage.getItem(LEGACY_SAVE_STORAGE_KEY);
      if (legacyRaw) {
        const legacyObj = JSON.parse(legacyRaw);
        const migrated = this.normalizeSaveData(legacyObj, 1);
        if (migrated) {
          const migratedStore: SaveSlotStore = {
            storeVersion: 4,
            activeSlotId: 1,
            slots: { 1: migrated, 2: null, 3: null },
          };
          window.localStorage.setItem(SAVE_SLOTS_STORAGE_KEY, JSON.stringify(migratedStore));
          return { store: migratedStore, migratedFromLegacy: true };
        }
      }
    } catch {
      // ignore corrupted storage
    }

    return { store: emptyStore, migratedFromLegacy: false };
  }

  static writeStore(store: SaveSlotStore): boolean {
    try {
      window.localStorage.setItem(SAVE_SLOTS_STORAGE_KEY, JSON.stringify(store));
      return true;
    } catch {
      return false;
    }
  }

  static loadSlot(slotId: SlotId): SaveData | null {
    return this.loadStore().store.slots[slotId];
  }

  static writeSlot(slotId: SlotId, data: SaveData): boolean {
    const { store } = this.loadStore();
    const payload: SaveData = {
      ...data,
      version: SAVE_VERSION,
      slotId,
      savedAt: new Date().toISOString(),
    };
    store.slots[slotId] = payload;
    store.activeSlotId = slotId;
    return this.writeStore(store);
  }

  static deleteSlot(slotId: SlotId): boolean {
    const { store } = this.loadStore();
    store.slots[slotId] = null;
    return this.writeStore(store);
  }

  // 相容舊 API：預設操作 activeSlotId
  static hasSave(): boolean {
    const { store } = this.loadStore();
    return Boolean(store.slots[1] || store.slots[2] || store.slots[3]);
  }

  static loadSave(): SaveData | null {
    const { store } = this.loadStore();
    return store.slots[store.activeSlotId] ?? store.slots[1] ?? store.slots[2] ?? store.slots[3];
  }

  static writeSave(data: SaveData): boolean {
    return this.writeSlot(data.slotId || 1, data);
  }

  static clearSave(): void {
    const { store } = this.loadStore();
    store.slots[store.activeSlotId] = null;
    this.writeStore(store);
  }

  // ==================== 跨裝置匯出 / 匯入 ====================

  static buildExportObject(data: SaveData): {
    format: 'aetheria_save_export';
    version: number;
    exportedAt: string;
    data: SaveData;
  } {
    return {
      format: 'aetheria_save_export',
      version: SAVE_VERSION,
      exportedAt: new Date().toISOString(),
      data: {
        ...data,
        version: SAVE_VERSION,
      },
    };
  }

  static encodeSaveCode(data: SaveData): string {
    const json = JSON.stringify(this.buildExportObject(data));
    return `${EXPORT_PREFIX}${utf8ToBase64(json)}`;
  }

  static buildExportJsonString(data: SaveData): string {
    return JSON.stringify(this.buildExportObject(data), null, 2);
  }

  static downloadSaveJson(data: SaveData): void {
    const json = this.buildExportJsonString(data);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = (data.characterName || data.classId).replace(/[^\w\u4e00-\u9fa5-]/g, '_');
    a.href = url;
    a.download = `aetheria_slot${data.slotId}_${safeName}_Lv${data.level}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /**
   * 同時支援解析 `.json` 檔案內容或 `AETH4:...` Base64 存檔碼。
   * 驗證失敗時回傳明確錯誤訊息，絕不覆蓋原有槽位。
   */
  static parseImportPayload(
    rawInput: string,
    targetSlotId: SlotId,
  ): { ok: true; data: SaveData } | { ok: false; error: string } {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      return { ok: false, error: '匯入內容不能為空，請貼上存檔碼或選擇 .json 檔案。' };
    }

    let jsonText = trimmed;
    if (trimmed.startsWith(EXPORT_PREFIX)) {
      try {
        jsonText = base64ToUtf8(trimmed.slice(EXPORT_PREFIX.length).replace(/\s+/g, ''));
      } catch {
        return { ok: false, error: '存檔碼 Base64 解碼失敗，請確認已完整複製整段代碼。' };
      }
    } else if (!trimmed.startsWith('{')) {
      // 嘗試當成無前綴 Base64 解碼
      try {
        jsonText = base64ToUtf8(trimmed.replace(/\s+/g, ''));
      } catch {
        return { ok: false, error: '無法辨識存檔格式，請貼上 AETH4: 存檔碼或上傳正確的 .json 存檔。' };
      }
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      return { ok: false, error: '存檔 JSON 結構已損毀，已中止匯入（未覆蓋原有槽位）。' };
    }

    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: '無效的存檔物件結構。' };
    }

    const wrapper = parsed as { format?: string; data?: unknown };
    const candidate =
      wrapper.format === 'aetheria_save_export' && wrapper.data ? wrapper.data : parsed;

    const normalized = this.normalizeSaveData(candidate, targetSlotId);
    if (!normalized) {
      return {
        ok: false,
        error: '存檔版本或核心欄位驗證失敗（缺少有效職業／武器／屬性），已拒絕覆蓋。',
      };
    }

    normalized.slotId = targetSlotId;
    normalized.savedAt = new Date().toISOString();
    return { ok: true, data: normalized };
  }

  static importIntoSlot(
    rawInput: string,
    targetSlotId: SlotId,
  ): { ok: true; data: SaveData } | { ok: false; error: string } {
    const res = this.parseImportPayload(rawInput, targetSlotId);
    if (!res.ok) return res;
    const saved = this.writeSlot(targetSlotId, res.data);
    if (!saved) {
      return { ok: false, error: '瀏覽器 localStorage 寫入失敗（空間可能已滿）。' };
    }
    return res;
  }

  // ==================== 全服帳號／角色名稱唯一性檢查（usernames/{normalizedName}） ====================

  static normalizeCharacterName(raw: string): string {
    return raw.trim().toLowerCase();
  }

  static validateCharacterName(
    raw: string,
  ): { ok: true; displayName: string; normalizedName: string } | { ok: false; error: string } {
    const displayName = raw.trim();
    if (!displayName) {
      return { ok: false, error: '請輸入角色名稱（2–12 個字元）' };
    }
    const charLen = Array.from(displayName).length;
    if (charLen < 2 || charLen > 12) {
      return { ok: false, error: '角色名稱長度須為 2–12 個字元' };
    }
    // 禁止 Firestore 路徑與特殊控制符號（/ \ . # $ [ ] 等）
    if (/[/.\\#$[\]\x00-\x1f\x7f]/.test(displayName)) {
      return { ok: false, error: '名稱不可包含 / . # $ [ ] 等特殊符號' };
    }
    const normalizedName = this.normalizeCharacterName(displayName);
    if (!normalizedName || normalizedName === '__proto__' || normalizedName === 'constructor') {
      return { ok: false, error: '無效的角色名稱，請換一個名稱' };
    }
    return { ok: true, displayName, normalizedName };
  }

  static isLocalNameTaken(rawName: string, excludeSlotId?: SlotId): boolean {
    const norm = this.normalizeCharacterName(rawName);
    if (!norm) return false;
    const store = this.loadStore().store;
    for (const sid of [1, 2, 3] as SlotId[]) {
      if (excludeSlotId && sid === excludeSlotId) continue;
      const slot = store.slots[sid];
      if (slot && this.normalizeCharacterName(slot.characterName) === norm) {
        return true;
      }
    }
    return false;
  }

  /** 即時檢查名稱是否可用（已登入查 Firestore usernames/；離線查本機槽位） */
  static async checkNameAvailability(
    rawName: string,
    excludeSlotId?: SlotId,
  ): Promise<{ ok: true; displayName: string; normalizedName: string } | { ok: false; error: string }> {
    const v = this.validateCharacterName(rawName);
    if (!v.ok) return v;

    if (this.isLocalNameTaken(v.displayName, excludeSlotId)) {
      return { ok: false, error: '此名稱與你其他槽位角色重複，請換一個名稱' };
    }

    const user = auth?.currentUser;
    if (isFirebaseConfigured && db && user) {
      try {
        const snap = await getDoc(doc(db, 'usernames', v.normalizedName));
        if (snap.exists()) {
          const data = snap.data() as { uid?: string; slotId?: number };
          const isSameSlot = data.uid === user.uid && excludeSlotId && data.slotId === excludeSlotId;
          if (!isSameSlot) {
            return { ok: false, error: '此名稱已被使用，請換一個名稱' };
          }
        }
      } catch {
        // 網路或權限短暫異常時不誤判，交由建立時 Transaction 把關
      }
    }

    return v;
  }

  /**
   * 建立新角色時原子預留全服唯一名稱：
   * - 已登入：使用 Firestore runTransaction 確保不撞名後寫入 usernames/{normalizedName}
   * - 離線訪客：檢查本機其餘槽位不重複
   */
  static async reserveCharacterName(
    rawName: string,
    slotId: SlotId,
  ): Promise<{ ok: true; displayName: string } | { ok: false; error: string }> {
    const v = this.validateCharacterName(rawName);
    if (!v.ok) return v;

    if (this.isLocalNameTaken(v.displayName, slotId)) {
      return { ok: false, error: '此名稱與你其他槽位角色重複，請換一個名稱' };
    }

    const user = auth?.currentUser;
    if (!isFirebaseConfigured || !db || !user) {
      return { ok: true, displayName: v.displayName };
    }

    const nameRef = doc(db, 'usernames', v.normalizedName);
    try {
      const result = await runTransaction(db, async (tx) => {
        const snap = await tx.get(nameRef);
        if (snap.exists()) {
          const existing = snap.data() as { uid?: string; slotId?: number };
          if (!(existing.uid === user.uid && existing.slotId === slotId)) {
            return { ok: false as const, error: '此名稱已被使用，請換一個名稱' };
          }
          return { ok: true as const, displayName: v.displayName };
        }
        tx.set(nameRef, {
          uid: user.uid,
          slotId,
          displayName: v.displayName,
          createdAt: Date.now(),
        });
        return { ok: true as const, displayName: v.displayName };
      });
      return result;
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'permission-denied') {
        return {
          ok: false,
          error: '名稱檢查權限不足（請確認已發佈最新版 firestore.rules）',
        };
      }
      return { ok: false, error: '雲端名稱驗證失敗，請檢查網路後再試' };
    }
  }

  /** 刪除角色槽位時釋放屬於自己的名稱索引 */
  static async releaseCharacterName(rawName: string, slotId: SlotId): Promise<void> {
    const v = this.validateCharacterName(rawName);
    if (!v.ok) return;
    const user = auth?.currentUser;
    if (!isFirebaseConfigured || !db || !user) return;

    const nameRef = doc(db, 'usernames', v.normalizedName);
    try {
      const snap = await getDoc(nameRef);
      if (!snap.exists()) return;
      const data = snap.data() as { uid?: string; slotId?: number };
      if (data.uid === user.uid && (!data.slotId || data.slotId === slotId)) {
        await deleteDoc(nameRef);
      }
    } catch {
      // ignore cleanup error
    }
  }

  /** 舊存檔溫和相容：登入後若舊角色名稱尚未被他人佔用，自動靜默補登錄至 usernames/ */
  static async backfillLegacyNamesIfAvailable(store?: SaveSlotStore): Promise<void> {
    const user = auth?.currentUser;
    if (!isFirebaseConfigured || !db || !user) return;
    const targetStore = store ?? this.loadStore().store;

    for (const sid of [1, 2, 3] as SlotId[]) {
      const slot = targetStore.slots[sid];
      if (!slot) continue;
      const v = this.validateCharacterName(slot.characterName);
      if (!v.ok) continue;

      const nameRef = doc(db, 'usernames', v.normalizedName);
      try {
        const snap = await getDoc(nameRef);
        if (snap.exists()) continue;
        await runTransaction(db, async (tx) => {
          const latest = await tx.get(nameRef);
          if (latest.exists()) return;
          tx.set(nameRef, {
            uid: user.uid,
            slotId: sid,
            displayName: v.displayName,
            createdAt: Date.now(),
          });
        });
      } catch {
        // 舊角色絕不因補登錄失敗而被鎖死
      }
    }
  }

  private static serverSettingsPromise: Promise<ServerEventSettings> | null = null;

  /**
   * 啟動時讀取一次 Firestore `config/server_settings`（全服倍率活動設定）。
   * 離線、未設定 Firebase 或文件不存在時安全預設為 1 倍且不報錯，全程最多只讀 1 次節省免費額度。
   */
  static fetchServerEventSettingsOnce(): Promise<ServerEventSettings> {
    if (this.serverSettingsPromise) return this.serverSettingsPromise;

    this.serverSettingsPromise = (async () => {
      if (!isFirebaseConfigured || !db) {
        return setServerEventSettings(DEFAULT_SERVER_EVENT_SETTINGS);
      }
      try {
        const snap = await getDoc(doc(db, 'config', 'server_settings'));
        if (!snap.exists()) {
          return setServerEventSettings(DEFAULT_SERVER_EVENT_SETTINGS);
        }
        return setServerEventSettings(sanitizeServerEventSettings(snap.data()));
      } catch {
        return setServerEventSettings(DEFAULT_SERVER_EVENT_SETTINGS);
      }
    })();

    return this.serverSettingsPromise;
  }
}
