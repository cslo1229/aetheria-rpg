import { doc, getDoc, setDoc } from 'firebase/firestore';
import { firestoreDb } from '../config/firebase';
import { GEAR_CONFIGS, isValidAffixType, isValidEquipQuality } from '../config/gear';
import { WEAPON_CONFIGS } from '../config/weapons';
import {
  EquipAffix,
  GearId,
  OwnedGearRoll,
  OwnedWeapon,
  StashItem,
} from '../types/game';
import { AuthSystem } from './AuthSystem';

export const SHARED_STASH_MAX_SLOTS = 24;
const LOCAL_STASH_KEY = 'aetheria_shared_stash_v1';

function sanitizeAffixes(raw: unknown): EquipAffix[] {
  if (!Array.isArray(raw)) return [];
  const out: EquipAffix[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as { type?: unknown; value?: unknown };
    if (!isValidAffixType(obj.type)) continue;
    const val = Number(obj.value);
    if (!Number.isFinite(val) || val <= 0) continue;
    out.push({ type: obj.type, value: val });
    if (out.length >= 4) break;
  }
  return out;
}

function sanitizeStashList(raw: unknown): StashItem[] {
  if (!Array.isArray(raw)) return [];
  const out: StashItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<StashItem>;
    const stashId =
      typeof obj.stashId === 'string' && obj.stashId.length > 0
        ? obj.stashId
        : `st_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const storedAt =
      typeof obj.storedAt === 'string' ? obj.storedAt : new Date().toISOString();

    if (obj.kind === 'weapon' && obj.weapon && obj.weapon.weaponId in WEAPON_CONFIGS) {
      const w = obj.weapon;
      out.push({
        stashId,
        kind: 'weapon',
        weapon: {
          uid: typeof w.uid === 'string' ? w.uid : `wp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          weaponId: w.weaponId,
          enhanceLevel: Math.max(0, Math.min(10, Math.floor(Number(w.enhanceLevel) || 0))),
          bonusAttackFromSmithing: Math.max(0, Math.floor(Number(w.bonusAttackFromSmithing) || 0)),
          quality: isValidEquipQuality(w.quality) ? w.quality : 'common',
          affixes: sanitizeAffixes(w.affixes),
        },
        storedAt,
      });
    } else if (obj.kind === 'gear' && obj.gearId && obj.gearId in GEAR_CONFIGS) {
      const roll = obj.roll;
      out.push({
        stashId,
        kind: 'gear',
        gearId: obj.gearId as GearId,
        roll: {
          quality: roll && isValidEquipQuality(roll.quality) ? roll.quality : 'common',
          affixes: sanitizeAffixes(roll?.affixes),
        },
        storedAt,
      });
    }
    if (out.length >= SHARED_STASH_MAX_SLOTS) break;
  }
  return out;
}

/**
 * 帳號共用倉庫系統（SharedStashSystem，最多 24 格）：
 * - 離線存於 localStorage（`aetheria_shared_stash_v1`）
 * - 已登入 Firebase 時同步至 Firestore `users/{uid}/shared_stash/main`
 * - 讓同一帳號的 3 個角色槽位可自由存取跨職業極品與神話裝備
 */
class SharedStashService {
  private items: StashItem[] = [];
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = localStorage.getItem(LOCAL_STASH_KEY);
      if (raw) {
        this.items = sanitizeStashList(JSON.parse(raw));
      }
    } catch {
      this.items = [];
    }
  }

  private persistLocal(): void {
    try {
      localStorage.setItem(LOCAL_STASH_KEY, JSON.stringify(this.items));
    } catch {
      // ignore quota error
    }
  }

  getItems(): StashItem[] {
    this.ensureLoaded();
    return this.items.map((it) => JSON.parse(JSON.stringify(it)) as StashItem);
  }

  getCount(): number {
    this.ensureLoaded();
    return this.items.length;
  }

  isFull(): boolean {
    this.ensureLoaded();
    return this.items.length >= SHARED_STASH_MAX_SLOTS;
  }

  depositWeapon(weapon: OwnedWeapon): { ok: boolean; message: string } {
    this.ensureLoaded();
    if (this.items.length >= SHARED_STASH_MAX_SLOTS) {
      return { ok: false, message: `帳號共用倉庫已滿（${SHARED_STASH_MAX_SLOTS}/${SHARED_STASH_MAX_SLOTS} 格）！` };
    }
    const entry: StashItem = {
      stashId: `st_w_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'weapon',
      weapon: {
        ...weapon,
        affixes: [...(weapon.affixes ?? [])],
      },
      storedAt: new Date().toISOString(),
    };
    this.items.unshift(entry);
    this.persistLocal();
    void this.pushToCloud();
    return { ok: true, message: `已存入帳號共用倉庫（${this.items.length}/${SHARED_STASH_MAX_SLOTS}）` };
  }

  depositGear(gearId: GearId, roll: OwnedGearRoll): { ok: boolean; message: string } {
    this.ensureLoaded();
    if (this.items.length >= SHARED_STASH_MAX_SLOTS) {
      return { ok: false, message: `帳號共用倉庫已滿（${SHARED_STASH_MAX_SLOTS}/${SHARED_STASH_MAX_SLOTS} 格）！` };
    }
    const entry: StashItem = {
      stashId: `st_g_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'gear',
      gearId,
      roll: {
        quality: roll.quality,
        affixes: [...(roll.affixes ?? [])],
      },
      storedAt: new Date().toISOString(),
    };
    this.items.unshift(entry);
    this.persistLocal();
    void this.pushToCloud();
    return { ok: true, message: `已存入帳號共用倉庫（${this.items.length}/${SHARED_STASH_MAX_SLOTS}）` };
  }

  takeItem(stashId: string): StashItem | null {
    this.ensureLoaded();
    const idx = this.items.findIndex((it) => it.stashId === stashId);
    if (idx < 0) return null;
    const [removed] = this.items.splice(idx, 1);
    this.persistLocal();
    void this.pushToCloud();
    return removed;
  }

  async pushToCloud(): Promise<void> {
    this.ensureLoaded();
    const user = AuthSystem.getUser();
    if (!firestoreDb || !user) return;
    try {
      await setDoc(
        doc(firestoreDb, 'users', user.uid, 'shared_stash', 'main'),
        {
          items: this.items,
          updatedAt: new Date().toISOString(),
        },
        { merge: true },
      );
    } catch {
      // 離線或 Firestore 規則未發布時靜默降級
    }
  }

  async pullFromCloud(): Promise<boolean> {
    this.ensureLoaded();
    const user = AuthSystem.getUser();
    if (!firestoreDb || !user) return false;
    try {
      const snap = await getDoc(doc(firestoreDb, 'users', user.uid, 'shared_stash', 'main'));
      if (!snap.exists()) {
        if (this.items.length > 0) {
          await this.pushToCloud();
        }
        return false;
      }
      const data = snap.data() as { items?: unknown } | undefined;
      const remoteItems = sanitizeStashList(data?.items);
      if (remoteItems.length > 0 || this.items.length === 0) {
        this.items = remoteItems;
        this.persistLocal();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
}

export const SharedStashSystem = new SharedStashService();
