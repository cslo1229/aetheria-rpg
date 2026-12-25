import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  Unsubscribe as FirestoreUnsubscribe,
} from 'firebase/firestore';
import {
  limitToLast,
  onValue,
  push,
  query as rtdbQuery,
  ref as rtdbRef,
  remove as rtdbRemove,
  set as rtdbSet,
  Unsubscribe as RtdbUnsubscribe,
} from 'firebase/database';
import { firestoreDb, isRealtimeDbAvailable, rtdb } from '../config/firebase';
import {
  EQUIP_QUALITY_META,
  GEAR_CONFIGS,
  isValidAffixType,
  isValidEquipQuality,
} from '../config/gear';
import { ITEM_CONFIGS } from '../config/items';
import { WEAPON_CONFIGS } from '../config/weapons';
import {
  ChatMessage,
  ClassId,
  EquipAffix,
  EquipQuality,
  GearId,
  GuildAuraBonus,
  GuildData,
  GuildDonateKind,
  GuildHudSnapshot,
  GuildJoinMode,
  GuildJoinRequest,
  GuildMember,
  GuildRole,
  GuildSummary,
  GuildVaultItem,
  GuildVaultLog,
  GuildVaultState,
  MapId,
  OreItemId,
  OwnedGearRoll,
  OwnedWeapon,
} from '../types/game';
import { AuthSystem } from './AuthSystem';

export const GUILD_CREATE_COST = 500;
export const GUILD_MAX_MEMBERS = 20;
export const GUILD_MAX_LEVEL = 10;
export const GUILD_VAULT_MAX_SLOTS = 24;
export const GUILD_VAULT_MAX_LOGS = 20;
export const GUILD_CHAT_LIMIT = 40;

const GUILD_LIST_CACHE_MS = 60_000;
const GUILD_VAULT_CACHE_MS = 45_000;

export const GUILD_COLOR_PALETTE: Array<{ hex: string; name: string }> = [
  { hex: '#f59e0b', name: '晨曦金' },
  { hex: '#ef4444', name: '赤焰紅' },
  { hex: '#3b82f6', name: '蒼穹藍' },
  { hex: '#10b981', name: '翡翠綠' },
  { hex: '#a855f7', name: '秘法紫' },
  { hex: '#ec4899', name: '薔薇粉' },
  { hex: '#06b6d4', name: '冰晶青' },
  { hex: '#f97316', name: '炎龍橙' },
];

export interface GuildDonateConfig {
  kind: GuildDonateKind;
  label: string;
  goldCost: number;
  oreId?: OreItemId;
  oreQty?: number;
  guildExp: number;
  contribution: number;
}

export const GUILD_DONATE_CONFIGS: Record<GuildDonateKind, GuildDonateConfig> = {
  gold_100: {
    kind: 'gold_100',
    label: '捐獻 100G',
    goldCost: 100,
    guildExp: 40,
    contribution: 40,
  },
  gold_500: {
    kind: 'gold_500',
    label: '捐獻 500G',
    goldCost: 500,
    guildExp: 220,
    contribution: 220,
  },
  iron_5: {
    kind: 'iron_5',
    label: '捐獻 鐵礦石×5',
    goldCost: 0,
    oreId: 'iron_ore',
    oreQty: 5,
    guildExp: 60,
    contribution: 60,
  },
  mithril_3: {
    kind: 'mithril_3',
    label: '捐獻 秘銀礦石×3',
    goldCost: 0,
    oreId: 'mithril_ore',
    oreQty: 3,
    guildExp: 140,
    contribution: 140,
  },
  crystal_1: {
    kind: 'crystal_1',
    label: '捐獻 龍晶原石×1',
    goldCost: 0,
    oreId: 'dragon_crystal',
    oreQty: 1,
    guildExp: 240,
    contribution: 240,
  },
};

export function getGuildExpToNext(level: number): number {
  const lv = Math.max(1, Math.min(GUILD_MAX_LEVEL, Math.floor(level)));
  return lv * 500;
}

export function computeGuildAura(level: number): GuildAuraBonus {
  const lv = Math.max(0, Math.min(GUILD_MAX_LEVEL, Math.floor(level)));
  return {
    level: lv,
    expBonusPct: lv * 3,
    goldBonusPct: lv * 3,
    hpBonusPct: lv * 2,
  };
}

export function isRareEquipQuality(quality: EquipQuality): boolean {
  return quality === 'epic' || quality === 'legendary' || quality === 'mythic';
}

export function getGuildRoleLabel(role: GuildRole): string {
  if (role === 'leader') return '會長';
  if (role === 'officer') return '副會長';
  return '成員';
}

function isValidOreId(v: unknown): v is OreItemId {
  return v === 'iron_ore' || v === 'mithril_ore' || v === 'dragon_crystal';
}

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

function sanitizeVaultItems(raw: unknown): GuildVaultItem[] {
  if (!Array.isArray(raw)) return [];
  const out: GuildVaultItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Partial<GuildVaultItem>;
    const vaultId =
      typeof obj.vaultId === 'string' && obj.vaultId.length > 0
        ? obj.vaultId
        : `gv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const depositedBy = typeof obj.depositedBy === 'string' ? obj.depositedBy.slice(0, 16) : '公會成員';
    const depositedByUid = typeof obj.depositedByUid === 'string' ? obj.depositedByUid : '';
    const storedAt = typeof obj.storedAt === 'string' ? obj.storedAt : new Date().toISOString();

    if (obj.kind === 'weapon' && obj.weapon && obj.weapon.weaponId in WEAPON_CONFIGS) {
      const w = obj.weapon;
      out.push({
        vaultId,
        kind: 'weapon',
        weapon: {
          uid:
            typeof w.uid === 'string' && w.uid.length > 0
              ? w.uid
              : `wp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          weaponId: w.weaponId,
          enhanceLevel: Math.max(0, Math.min(10, Math.floor(Number(w.enhanceLevel) || 0))),
          bonusAttackFromSmithing: Math.max(0, Math.floor(Number(w.bonusAttackFromSmithing) || 0)),
          quality: isValidEquipQuality(w.quality) ? w.quality : 'common',
          affixes: sanitizeAffixes(w.affixes),
        },
        depositedBy,
        depositedByUid,
        storedAt,
      });
    } else if (obj.kind === 'gear' && obj.gearId && obj.gearId in GEAR_CONFIGS) {
      const r = obj.roll;
      out.push({
        vaultId,
        kind: 'gear',
        gearId: obj.gearId as GearId,
        roll: {
          quality: r && isValidEquipQuality(r.quality) ? r.quality : 'common',
          affixes: sanitizeAffixes(r?.affixes),
        },
        depositedBy,
        depositedByUid,
        storedAt,
      });
    } else if (obj.kind === 'ore' && isValidOreId(obj.oreId)) {
      const qty = Math.max(1, Math.min(999, Math.floor(Number(obj.quantity) || 1)));
      out.push({
        vaultId,
        kind: 'ore',
        oreId: obj.oreId,
        quantity: qty,
        depositedBy,
        depositedByUid,
        storedAt,
      });
    }
    if (out.length >= GUILD_VAULT_MAX_SLOTS) break;
  }
  return out;
}

function sanitizeVaultLogs(raw: unknown): GuildVaultLog[] {
  if (!Array.isArray(raw)) return [];
  const out: GuildVaultLog[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Partial<GuildVaultLog>;
    if (obj.action !== 'deposit' && obj.action !== 'withdraw') continue;
    out.push({
      id: typeof obj.id === 'string' ? obj.id : `log_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      actorName: typeof obj.actorName === 'string' ? obj.actorName.slice(0, 16) : '成員',
      action: obj.action,
      itemSummary: typeof obj.itemSummary === 'string' ? obj.itemSummary.slice(0, 60) : '物品',
      timestamp: typeof obj.timestamp === 'string' ? obj.timestamp : new Date().toISOString(),
    });
    if (out.length >= GUILD_VAULT_MAX_LOGS) break;
  }
  return out;
}

function sanitizeGuildData(id: string, raw: Record<string, unknown>): GuildData {
  const membersRaw = (raw.members && typeof raw.members === 'object' ? raw.members : {}) as Record<
    string,
    Partial<GuildMember>
  >;
  const members: Record<string, GuildMember> = {};
  for (const [uid, m] of Object.entries(membersRaw)) {
    if (!m || typeof m !== 'object') continue;
    const role: GuildRole =
      m.role === 'leader' || m.role === 'officer' || m.role === 'member' ? m.role : 'member';
    members[uid] = {
      uid,
      name: typeof m.name === 'string' && m.name.trim() ? m.name.trim().slice(0, 16) : '冒險者',
      classId: (m.classId as ClassId) ?? 'warrior',
      level: Math.max(1, Math.floor(Number(m.level) || 1)),
      role,
      contribution: Math.max(0, Math.floor(Number(m.contribution) || 0)),
      joinedAt: typeof m.joinedAt === 'string' ? m.joinedAt : new Date().toISOString(),
      lastActiveAt: typeof m.lastActiveAt === 'string' ? m.lastActiveAt : new Date().toISOString(),
    };
  }

  const pendingRaw = (
    raw.pendingRequests && typeof raw.pendingRequests === 'object' ? raw.pendingRequests : {}
  ) as Record<string, Partial<GuildJoinRequest>>;
  const pendingRequests: Record<string, GuildJoinRequest> = {};
  for (const [uid, req] of Object.entries(pendingRaw)) {
    if (!req || typeof req !== 'object') continue;
    pendingRequests[uid] = {
      uid,
      name: typeof req.name === 'string' && req.name.trim() ? req.name.trim().slice(0, 16) : '冒險者',
      classId: (req.classId as ClassId) ?? 'warrior',
      level: Math.max(1, Math.floor(Number(req.level) || 1)),
      requestedAt: typeof req.requestedAt === 'string' ? req.requestedAt : new Date().toISOString(),
    };
  }

  const memberUids = Array.isArray(raw.memberUids)
    ? raw.memberUids.filter((u): u is string => typeof u === 'string' && u in members)
    : Object.keys(members);

  const leaderUid =
    typeof raw.leaderUid === 'string' && raw.leaderUid in members
      ? raw.leaderUid
      : memberUids[0] ?? '';

  const level = Math.max(1, Math.min(GUILD_MAX_LEVEL, Math.floor(Number(raw.level) || 1)));
  const exp = Math.max(0, Math.floor(Number(raw.exp) || 0));

  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 14) : '無名公會',
    tag: typeof raw.tag === 'string' && raw.tag.trim() ? raw.tag.trim().slice(0, 4) : '公會',
    color: typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color) ? raw.color : '#f59e0b',
    notice: typeof raw.notice === 'string' ? raw.notice.slice(0, 120) : '',
    joinMode: raw.joinMode === 'approval' ? 'approval' : 'open',
    allowMemberTakeRare: raw.allowMemberTakeRare !== false,
    level,
    exp,
    leaderUid,
    memberUids,
    members,
    pendingRequests,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
  };
}

function applyGuildExpGain(
  curLevel: number,
  curExp: number,
  addExp: number,
): { level: number; exp: number; leveledUp: boolean } {
  let lv = Math.max(1, Math.min(GUILD_MAX_LEVEL, Math.floor(curLevel)));
  let exp = Math.max(0, Math.floor(curExp)) + Math.max(0, Math.floor(addExp));
  let leveledUp = false;
  while (lv < GUILD_MAX_LEVEL) {
    const need = getGuildExpToNext(lv);
    if (exp < need) break;
    exp -= need;
    lv += 1;
    leveledUp = true;
  }
  if (lv >= GUILD_MAX_LEVEL) {
    exp = 0;
  }
  return { level: lv, exp, leveledUp };
}

function describeVaultItem(item: GuildVaultItem): string {
  if (item.kind === 'weapon') {
    const cfg = WEAPON_CONFIGS[item.weapon.weaponId];
    const qLabel = EQUIP_QUALITY_META[item.weapon.quality].label;
    const enh = item.weapon.enhanceLevel > 0 ? `+${item.weapon.enhanceLevel}` : '';
    return `【${qLabel}】${cfg?.name ?? item.weapon.weaponId}${enh}`;
  }
  if (item.kind === 'gear') {
    const cfg = GEAR_CONFIGS[item.gearId];
    const qLabel = EQUIP_QUALITY_META[item.roll.quality].label;
    return `【${qLabel}】${cfg?.name ?? item.gearId}`;
  }
  const oreCfg = ITEM_CONFIGS[item.oreId];
  return `${oreCfg?.name ?? item.oreId}×${item.quantity}`;
}

export interface GuildCallbacks {
  onGuildChange: (guild: GuildData | null) => void;
  onGuildChatMessages: (messages: ChatMessage[], latestNew?: ChatMessage) => void;
  onNotice: (message: string, color?: string) => void;
}

export interface LocalGuildActor {
  name: string;
  classId: ClassId;
  level: number;
}

/**
 * 第 7 階段：公會系統（GuildSystem）
 * - Firestore `guilds/{guildId}`：公會資料、成員職位、加入審核、捐獻與等級光環（Lv.1–10）
 * - Firestore `guilds/{guildId}/vault/main`：24 格公會倉庫（全程 `runTransaction` 防複製）與 20 筆紀錄
 * - RTDB `guild_chats/{guildId}`：公會跨圖持久聊天頻道（最新 40 則）
 * - 內建列表（60s）與倉庫（45s）快取保護 Spark 免費額度，訪客／離線自動降級不報錯
 */
class GuildSystemService {
  private callbacks: GuildCallbacks | null = null;
  private guild: GuildData | null = null;
  private guildId: string | null = null;

  private guildUnsub: FirestoreUnsubscribe | null = null;
  private chatUnsub: RtdbUnsubscribe | null = null;
  private authUnsub: (() => void) | null = null;

  private guildListCache: { data: GuildSummary[]; fetchedAt: number } | null = null;
  private vaultCache: { guildId: string; data: GuildVaultState; fetchedAt: number } | null = null;

  private chatMessages: ChatMessage[] = [];
  private chatKeys: string[] = [];
  private seenChatIds = new Set<string>();
  private chatInitialized = false;
  private lastMemberProfileSyncMs = 0;

  bindCallbacks(callbacks: GuildCallbacks): void {
    this.callbacks = callbacks;
    if (!this.authUnsub) {
      this.authUnsub = AuthSystem.subscribe(() => {
        if (this.canUseOnlineGuild()) {
          void this.loadMyGuild();
        } else {
          this.detachGuild();
        }
      });
    }
    if (this.canUseOnlineGuild()) {
      void this.loadMyGuild();
    } else {
      this.detachGuild();
    }
  }

  unbindCallbacks(): void {
    this.callbacks = null;
    this.detachGuild(true);
    if (this.authUnsub) {
      this.authUnsub();
      this.authUnsub = null;
    }
  }

  canUseOnlineGuild(): boolean {
    return Boolean(firestoreDb && AuthSystem.isSignedIn());
  }

  getMyUid(): string {
    return AuthSystem.getUser()?.uid ?? 'local_guest';
  }

  getGuild(): GuildData | null {
    return this.guild;
  }

  getGuildId(): string | null {
    return this.guildId;
  }

  getCurrentAura(): GuildAuraBonus {
    return computeGuildAura(this.guild?.level ?? 0);
  }

  getMyGuildMeta(): {
    guildId: string | null;
    guildName: string | null;
    guildTag: string | null;
    guildColor: string | null;
  } {
    if (!this.guild) {
      return { guildId: null, guildName: null, guildTag: null, guildColor: null };
    }
    return {
      guildId: this.guild.id,
      guildName: this.guild.name,
      guildTag: this.guild.tag,
      guildColor: this.guild.color,
    };
  }

  getGuildChatHistory(): ChatMessage[] {
    return [...this.chatMessages];
  }

  buildHudSnapshot(): GuildHudSnapshot | null {
    if (!this.guild) return null;
    const myUid = this.getMyUid();
    const myMember = this.guild.members[myUid];
    if (!myMember) return null;

    const roleRank: Record<GuildRole, number> = { leader: 0, officer: 1, member: 2 };
    const members = Object.values(this.guild.members).sort((a, b) => {
      const rDiff = roleRank[a.role] - roleRank[b.role];
      if (rDiff !== 0) return rDiff;
      if (b.contribution !== a.contribution) return b.contribution - a.contribution;
      return a.joinedAt.localeCompare(b.joinedAt);
    });
    const pendingRequests = Object.values(this.guild.pendingRequests).sort((a, b) =>
      a.requestedAt.localeCompare(b.requestedAt),
    );

    return {
      id: this.guild.id,
      name: this.guild.name,
      tag: this.guild.tag,
      color: this.guild.color,
      notice: this.guild.notice,
      joinMode: this.guild.joinMode,
      allowMemberTakeRare: this.guild.allowMemberTakeRare,
      level: this.guild.level,
      exp: this.guild.exp,
      expToNext: getGuildExpToNext(this.guild.level),
      leaderUid: this.guild.leaderUid,
      myUid,
      myRole: myMember.role,
      myContribution: myMember.contribution,
      memberCount: members.length,
      maxMembers: GUILD_MAX_MEMBERS,
      pendingCount: pendingRequests.length,
      aura: computeGuildAura(this.guild.level),
      members,
      pendingRequests,
    };
  }

  /** 載入目前登入帳號所屬公會（先讀 users/{uid}.guildId） */
  async loadMyGuild(hintGuildId?: string | null): Promise<GuildData | null> {
    if (!this.canUseOnlineGuild() || !firestoreDb) {
      this.detachGuild();
      return null;
    }
    const uid = this.getMyUid();
    try {
      let targetGuildId = hintGuildId ?? null;
      const userSnap = await getDoc(doc(firestoreDb, 'users', uid));
      if (userSnap.exists()) {
        const uData = userSnap.data() as { guildId?: unknown };
        if (typeof uData.guildId === 'string' && uData.guildId.trim().length > 0) {
          targetGuildId = uData.guildId.trim();
        } else if (uData.guildId === null) {
          targetGuildId = null;
        }
      }

      if (!targetGuildId) {
        this.detachGuild();
        return null;
      }

      if (this.guildId === targetGuildId && this.guildUnsub) {
        return this.guild;
      }

      const guildSnap = await getDoc(doc(firestoreDb, 'guilds', targetGuildId));
      if (!guildSnap.exists()) {
        await this.writeUserGuildId(null);
        this.detachGuild();
        return null;
      }

      const parsed = sanitizeGuildData(guildSnap.id, guildSnap.data() as Record<string, unknown>);
      if (!parsed.memberUids.includes(uid)) {
        await this.writeUserGuildId(null);
        this.detachGuild();
        return null;
      }

      this.attachGuild(targetGuildId, parsed);
      return parsed;
    } catch {
      return this.guild;
    }
  }

  private async writeUserGuildId(guildId: string | null): Promise<void> {
    if (!firestoreDb || !AuthSystem.isSignedIn()) return;
    try {
      await setDoc(
        doc(firestoreDb, 'users', this.getMyUid()),
        { guildId, updatedAt: new Date().toISOString() },
        { merge: true },
      );
    } catch {
      // ignore offline error
    }
  }

  private attachGuild(guildId: string, initialData?: GuildData): void {
    this.detachGuild(true);
    this.guildId = guildId;
    if (initialData) {
      this.guild = initialData;
      this.callbacks?.onGuildChange(this.guild);
    }

    if (!firestoreDb) return;
    const myUid = this.getMyUid();
    const gRef = doc(firestoreDb, 'guilds', guildId);

    this.guildUnsub = onSnapshot(
      gRef,
      (snap) => {
        if (!snap.exists()) {
          const prevName = this.guild?.name;
          void this.writeUserGuildId(null);
          this.detachGuild();
          if (prevName) {
            this.callbacks?.onNotice(`公會「${prevName}」已解散。`, '#fca5a5');
          }
          return;
        }
        const parsed = sanitizeGuildData(snap.id, snap.data() as Record<string, unknown>);
        if (!parsed.memberUids.includes(myUid)) {
          const prevName = this.guild?.name ?? parsed.name;
          void this.writeUserGuildId(null);
          this.detachGuild();
          this.callbacks?.onNotice(`你已離開或被移出公會「${prevName}」。`, '#fca5a5');
          return;
        }
        const prevLevel = this.guild?.level ?? parsed.level;
        this.guild = parsed;
        this.callbacks?.onGuildChange(this.guild);
        if (parsed.level > prevLevel) {
          const aura = computeGuildAura(parsed.level);
          this.callbacks?.onNotice(
            `🏰 公會升級至 Lv.${parsed.level}！全體光環：經驗+${aura.expBonusPct}%、銀兩+${aura.goldBonusPct}%、HP+${aura.hpBonusPct}%`,
            '#fde047',
          );
        }
      },
      () => {
        // ignore transient snapshot errors
      },
    );

    this.startGuildChatListener(guildId);
  }

  private detachGuild(silent = false): void {
    if (this.guildUnsub) {
      this.guildUnsub();
      this.guildUnsub = null;
    }
    this.stopGuildChatListener();
    const hadGuild = this.guild !== null || this.guildId !== null;
    this.guild = null;
    this.guildId = null;
    this.vaultCache = null;
    if (!silent && hadGuild) {
      this.callbacks?.onGuildChange(null);
    }
  }

  /** 定期將角色最新名稱／等級／職業同步到公會成員名冊（節流 60s） */
  async syncMemberProfile(actor: LocalGuildActor): Promise<void> {
    if (!this.canUseOnlineGuild() || !firestoreDb || !this.guild || !this.guildId) return;
    const now = Date.now();
    if (now - this.lastMemberProfileSyncMs < 60_000) return;

    const myUid = this.getMyUid();
    const cur = this.guild.members[myUid];
    if (!cur) return;
    if (cur.name === actor.name && cur.level === actor.level && cur.classId === actor.classId) {
      this.lastMemberProfileSyncMs = now;
      return;
    }
    this.lastMemberProfileSyncMs = now;

    const gRef = doc(firestoreDb, 'guilds', this.guildId);
    try {
      await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(gRef);
        if (!snap.exists()) return;
        const g = sanitizeGuildData(snap.id, snap.data() as Record<string, unknown>);
        const mem = g.members[myUid];
        if (!mem) return;
        g.members[myUid] = {
          ...mem,
          name: actor.name.trim().slice(0, 16) || mem.name,
          classId: actor.classId,
          level: Math.max(1, Math.floor(actor.level)),
          lastActiveAt: new Date().toISOString(),
        };
        tx.update(gRef, {
          members: g.members,
          updatedAt: new Date().toISOString(),
        });
      });
    } catch {
      // silent
    }
  }

  /** 讀取公會列表（60s 快取保護 Spark 免費額度） */
  async fetchGuildList(forceRefresh = false): Promise<{
    ok: boolean;
    guilds: GuildSummary[];
    fromCache?: boolean;
    message?: string;
  }> {
    if (!this.canUseOnlineGuild() || !firestoreDb) {
      return { ok: false, guilds: [], message: '登入帳號後即可瀏覽與加入公會。' };
    }
    const now = Date.now();
    if (!forceRefresh && this.guildListCache && now - this.guildListCache.fetchedAt < GUILD_LIST_CACHE_MS) {
      return { ok: true, guilds: this.guildListCache.data, fromCache: true };
    }
    try {
      const q = query(collection(firestoreDb, 'guilds'), limit(40));
      const snap = await getDocs(q);
      const myUid = this.getMyUid();
      const list: GuildSummary[] = [];
      snap.forEach((docSnap) => {
        const g = sanitizeGuildData(docSnap.id, docSnap.data() as Record<string, unknown>);
        const leader = g.members[g.leaderUid];
        list.push({
          id: g.id,
          name: g.name,
          tag: g.tag,
          color: g.color,
          notice: g.notice,
          joinMode: g.joinMode,
          level: g.level,
          memberCount: g.memberUids.length,
          maxMembers: GUILD_MAX_MEMBERS,
          leaderName: leader?.name ?? '會長',
          hasApplied: Boolean(g.pendingRequests[myUid]),
        });
      });
      list.sort((a, b) => b.level - a.level || b.memberCount - a.memberCount || a.name.localeCompare(b.name));
      this.guildListCache = { data: list, fetchedAt: now };
      return { ok: true, guilds: list };
    } catch {
      return {
        ok: false,
        guilds: this.guildListCache?.data ?? [],
        message: '讀取公會列表失敗，請確認已發佈最新版 firestore.rules。',
      };
    }
  }

  /** 建立公會（呼叫方已驗證銀兩 >= 500G，成功後才扣銀兩） */
  async createGuild(
    params: { name: string; tag: string; color: string; notice: string; joinMode?: GuildJoinMode },
    actor: LocalGuildActor,
  ): Promise<{ ok: boolean; message: string; guild?: GuildData }> {
    if (!this.canUseOnlineGuild() || !firestoreDb) {
      return { ok: false, message: '請先於主選單登入帳號才能建立公會！' };
    }
    if (this.guild) {
      return { ok: false, message: '你目前已在公會中，無法重複建立。' };
    }

    const cleanName = params.name.trim();
    const cleanTag = params.tag.trim();
    const cleanNotice = params.notice.trim().slice(0, 120) || '歡迎加入我們，一起討伐深淵炎龍與攻略無盡魔塔！';
    const cleanColor = /^#[0-9a-fA-F]{6}$/.test(params.color) ? params.color : '#f59e0b';
    const joinMode: GuildJoinMode = params.joinMode === 'approval' ? 'approval' : 'open';

    if (cleanName.length < 2 || cleanName.length > 14) {
      return { ok: false, message: '公會名稱需為 2–14 個字元。' };
    }
    if (cleanTag.length < 2 || cleanTag.length > 4) {
      return { ok: false, message: '公會簡稱（TAG）需為 2–4 個字元。' };
    }

    const uid = this.getMyUid();
    const nowIso = new Date().toISOString();
    const guildId = `g_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    const newGuild: GuildData = {
      id: guildId,
      name: cleanName,
      tag: cleanTag,
      color: cleanColor,
      notice: cleanNotice,
      joinMode,
      allowMemberTakeRare: true,
      level: 1,
      exp: 0,
      leaderUid: uid,
      memberUids: [uid],
      members: {
        [uid]: {
          uid,
          name: actor.name.trim().slice(0, 16) || '冒險者',
          classId: actor.classId,
          level: Math.max(1, Math.floor(actor.level)),
          role: 'leader',
          contribution: 0,
          joinedAt: nowIso,
          lastActiveAt: nowIso,
        },
      },
      pendingRequests: {},
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    try {
      await setDoc(doc(firestoreDb, 'guilds', guildId), newGuild);
      await setDoc(doc(firestoreDb, 'guilds', guildId, 'vault', 'main'), {
        items: [],
        logs: [],
        updatedAt: nowIso,
      });
      await this.writeUserGuildId(guildId);
      this.guildListCache = null;
      this.attachGuild(guildId, newGuild);
      return { ok: true, message: `🏰 公會「${cleanName} [${cleanTag}]」成立成功！`, guild: newGuild };
    } catch {
      return { ok: false, message: '建立公會失敗，請確認已發佈最新版 firestore.rules 與網路狀態。' };
    }
  }

  /** 加入公開公會，或向審核制公會提交入會申請 */
  async joinOrApplyGuild(
    targetGuildId: string,
    actor: LocalGuildActor,
  ): Promise<{ ok: boolean; joined?: boolean; message: string }> {
    if (!this.canUseOnlineGuild() || !firestoreDb) {
      return { ok: false, message: '請先於主選單登入帳號才能加入公會！' };
    }
    if (this.guild) {
      return { ok: false, message: '你目前已有公會，請先退出再加入其他公會。' };
    }

    const uid = this.getMyUid();
    const gRef = doc(firestoreDb, 'guilds', targetGuildId);
    const nowIso = new Date().toISOString();

    try {
      let joinedData: GuildData | null = null;
      let outcomeMsg = '';

      await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(gRef);
        if (!snap.exists()) throw new Error('找不到該公會，可能已解散。');
        const g = sanitizeGuildData(snap.id, snap.data() as Record<string, unknown>);
        if (g.memberUids.includes(uid)) {
          joinedData = g;
          outcomeMsg = `你已經是「${g.name}」的成員！`;
          return;
        }
        if (g.memberUids.length >= GUILD_MAX_MEMBERS) {
          throw new Error(`該公會已達人數上限（${GUILD_MAX_MEMBERS} 人）。`);
        }

        if (g.joinMode === 'open') {
          const nextMembers = {
            ...g.members,
            [uid]: {
              uid,
              name: actor.name.trim().slice(0, 16) || '冒險者',
              classId: actor.classId,
              level: Math.max(1, Math.floor(actor.level)),
              role: 'member' as GuildRole,
              contribution: 0,
              joinedAt: nowIso,
              lastActiveAt: nowIso,
            },
          };
          const nextPending = { ...g.pendingRequests };
          delete nextPending[uid];
          const nextUids = Array.from(new Set([...g.memberUids, uid]));
          tx.update(gRef, {
            memberUids: nextUids,
            members: nextMembers,
            pendingRequests: nextPending,
            updatedAt: nowIso,
          });
          joinedData = { ...g, memberUids: nextUids, members: nextMembers, pendingRequests: nextPending };
          outcomeMsg = `🏰 已加入公會「${g.name} [${g.tag}]」！`;
        } else {
          if (g.pendingRequests[uid]) {
            throw new Error('你已送出過申請，請等待會長或副會長審核。');
          }
          const nextPending: Record<string, GuildJoinRequest> = {
            ...g.pendingRequests,
            [uid]: {
              uid,
              name: actor.name.trim().slice(0, 16) || '冒險者',
              classId: actor.classId,
              level: Math.max(1, Math.floor(actor.level)),
              requestedAt: nowIso,
            },
          };
          tx.update(gRef, {
            pendingRequests: nextPending,
            updatedAt: nowIso,
          });
          outcomeMsg = `📨 已向「${g.name}」送出入會申請，待會長／副會長審核！`;
        }
      });

      this.guildListCache = null;
      if (joinedData) {
        await this.writeUserGuildId(targetGuildId);
        this.attachGuild(targetGuildId, joinedData);
        return { ok: true, joined: true, message: outcomeMsg };
      }
      return { ok: true, joined: false, message: outcomeMsg };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '申請加入公會失敗，請稍後再試。';
      return { ok: false, message: msg };
    }
  }

  /** 會長／副會長審核入會申請 */
  async reviewJoinRequest(
    targetUid: string,
    approve: boolean,
  ): Promise<{ ok: boolean; message: string }> {
    if (!this.canUseOnlineGuild() || !firestoreDb || !this.guild || !this.guildId) {
      return { ok: false, message: '目前不在公會中。' };
    }
    const myUid = this.getMyUid();
    const myRole = this.guild.members[myUid]?.role;
    if (myRole !== 'leader' && myRole !== 'officer') {
      return { ok: false, message: '只有會長或副會長可以審核入會申請。' };
    }

    const gRef = doc(firestoreDb, 'guilds', this.guildId);
    const nowIso = new Date().toISOString();
    try {
      let targetName = '玩家';
      await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(gRef);
        if (!snap.exists()) throw new Error('公會資料不存在。');
        const g = sanitizeGuildData(snap.id, snap.data() as Record<string, unknown>);
        const req = g.pendingRequests[targetUid];
        if (!req) throw new Error('該申請已不存在或已處理。');
        targetName = req.name;

        const nextPending = { ...g.pendingRequests };
        delete nextPending[targetUid];

        if (!approve) {
          tx.update(gRef, { pendingRequests: nextPending, updatedAt: nowIso });
          return;
        }
        if (g.memberUids.length >= GUILD_MAX_MEMBERS) {
          throw new Error(`公會已滿 ${GUILD_MAX_MEMBERS} 人，無法核准。`);
        }
        const nextMembers = {
          ...g.members,
          [targetUid]: {
            uid: targetUid,
            name: req.name,
            classId: req.classId,
            level: req.level,
            role: 'member' as GuildRole,
            contribution: 0,
            joinedAt: nowIso,
            lastActiveAt: nowIso,
          },
        };
        const nextUids = Array.from(new Set([...g.memberUids, targetUid]));
        tx.update(gRef, {
          memberUids: nextUids,
          members: nextMembers,
          pendingRequests: nextPending,
          updatedAt: nowIso,
        });
      });

      this.guildListCache = null;
      return {
        ok: true,
        message: approve
          ? `✅ 已核准「${targetName}」加入公會！（對方重整或開啟公會視窗後生效）`
          : `已婉拒「${targetName}」的入會申請。`,
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : '審核失敗。' };
    }
  }

  /** 若曾申請審核制公會並已被核准，主動檢查是否有公會已包含自己 */
  async checkApprovedApplication(): Promise<boolean> {
    if (!this.canUseOnlineGuild() || !firestoreDb || this.guild) return false;
    const uid = this.getMyUid();
    try {
      const q = query(collection(firestoreDb, 'guilds'), limit(40));
      const snap = await getDocs(q);
      for (const docSnap of snap.docs) {
        const g = sanitizeGuildData(docSnap.id, docSnap.data() as Record<string, unknown>);
        if (g.memberUids.includes(uid)) {
          await this.writeUserGuildId(g.id);
          this.attachGuild(g.id, g);
          this.callbacks?.onNotice(`🎉 你的入會申請已獲核准，歡迎加入「${g.name} [${g.tag}]」！`, '#86efac');
          return true;
        }
      }
    } catch {
      // ignore
    }
    return false;
  }

  /** 更新公會公告、加入模式與倉庫稀有物權限（會長／副會長） */
  async updateSettings(patch: {
    notice?: string;
    joinMode?: GuildJoinMode;
    allowMemberTakeRare?: boolean;
  }): Promise<{ ok: boolean; message: string }> {
    if (!this.canUseOnlineGuild() || !firestoreDb || !this.guild || !this.guildId) {
      return { ok: false, message: '目前不在公會中。' };
    }
    const myRole = this.guild.members[this.getMyUid()]?.role;
    if (myRole !== 'leader' && myRole !== 'officer') {
      return { ok: false, message: '只有會長或副會長可修改公會設定。' };
    }
    if (patch.allowMemberTakeRare !== undefined && myRole !== 'leader') {
      return { ok: false, message: '只有會長可以調整公會倉庫稀有裝領取權限。' };
    }

    const gRef = doc(firestoreDb, 'guilds', this.guildId);
    const nowIso = new Date().toISOString();
    try {
      await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(gRef);
        if (!snap.exists()) throw new Error('公會資料不存在。');
        const g = sanitizeGuildData(snap.id, snap.data() as Record<string, unknown>);
        tx.update(gRef, {
          notice: patch.notice !== undefined ? patch.notice.trim().slice(0, 120) : g.notice,
          joinMode: patch.joinMode ?? g.joinMode,
          allowMemberTakeRare:
            patch.allowMemberTakeRare !== undefined ? patch.allowMemberTakeRare : g.allowMemberTakeRare,
          updatedAt: nowIso,
        });
      });
      this.guildListCache = null;
      return { ok: true, message: '✅ 已更新公會公告與設定。' };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : '更新設定失敗。' };
    }
  }

  /** 會長升降副會長 */
  async setMemberRole(targetUid: string, role: 'officer' | 'member'): Promise<{ ok: boolean; message: string }> {
    if (!this.canUseOnlineGuild() || !firestoreDb || !this.guild || !this.guildId) {
      return { ok: false, message: '目前不在公會中。' };
    }
    const myUid = this.getMyUid();
    if (this.guild.leaderUid !== myUid) {
      return { ok: false, message: '只有會長可以任命或撤除副會長。' };
    }
    if (targetUid === myUid) {
      return { ok: false, message: '無法調整會長自己的職位。' };
    }

    const gRef = doc(firestoreDb, 'guilds', this.guildId);
    try {
      let targetName = '成員';
      await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(gRef);
        if (!snap.exists()) throw new Error('公會資料不存在。');
        const g = sanitizeGuildData(snap.id, snap.data() as Record<string, unknown>);
        const target = g.members[targetUid];
        if (!target) throw new Error('找不到該成員。');
        targetName = target.name;
        const nextMembers = {
          ...g.members,
          [targetUid]: { ...target, role },
        };
        tx.update(gRef, { members: nextMembers, updatedAt: new Date().toISOString() });
      });
      return {
        ok: true,
        message:
          role === 'officer'
            ? `👑 已任命「${targetName}」為副會長。`
            : `已將「${targetName}」調整為一般成員。`,
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : '調整職位失敗。' };
    }
  }

  /** 會長轉移給另一名成員 */
  async transferLeadership(targetUid: string): Promise<{ ok: boolean; message: string }> {
    if (!this.canUseOnlineGuild() || !firestoreDb || !this.guild || !this.guildId) {
      return { ok: false, message: '目前不在公會中。' };
    }
    const myUid = this.getMyUid();
    if (this.guild.leaderUid !== myUid) {
      return { ok: false, message: '只有會長可以轉移會長職位。' };
    }
    if (targetUid === myUid) return { ok: false, message: '你已經是會長了。' };

    const gRef = doc(firestoreDb, 'guilds', this.guildId);
    try {
      let targetName = '成員';
      await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(gRef);
        if (!snap.exists()) throw new Error('公會資料不存在。');
        const g = sanitizeGuildData(snap.id, snap.data() as Record<string, unknown>);
        const target = g.members[targetUid];
        const me = g.members[myUid];
        if (!target || !me) throw new Error('找不到該成員。');
        targetName = target.name;
        const nextMembers = {
          ...g.members,
          [myUid]: { ...me, role: 'officer' as GuildRole },
          [targetUid]: { ...target, role: 'leader' as GuildRole },
        };
        tx.update(gRef, {
          leaderUid: targetUid,
          members: nextMembers,
          updatedAt: new Date().toISOString(),
        });
      });
      this.guildListCache = null;
      return { ok: true, message: `👑 已將會長轉移給「${targetName}」。` };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : '轉移會長失敗。' };
    }
  }

  /** 踢出公會成員（會長可踢所有人，副會長僅可踢一般成員） */
  async kickMember(targetUid: string): Promise<{ ok: boolean; message: string }> {
    if (!this.canUseOnlineGuild() || !firestoreDb || !this.guild || !this.guildId) {
      return { ok: false, message: '目前不在公會中。' };
    }
    const myUid = this.getMyUid();
    const myRole = this.guild.members[myUid]?.role;
    if (myRole !== 'leader' && myRole !== 'officer') {
      return { ok: false, message: '只有會長或副會長可以踢出成員。' };
    }
    if (targetUid === myUid) {
      return { ok: false, message: '無法踢出自己，請使用「退出公會」。' };
    }

    const gRef = doc(firestoreDb, 'guilds', this.guildId);
    try {
      let targetName = '成員';
      await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(gRef);
        if (!snap.exists()) throw new Error('公會資料不存在。');
        const g = sanitizeGuildData(snap.id, snap.data() as Record<string, unknown>);
        const target = g.members[targetUid];
        if (!target) throw new Error('找不到該成員。');
        if (target.role === 'leader') throw new Error('無法踢出會長。');
        if (myRole === 'officer' && target.role === 'officer') {
          throw new Error('副會長無法踢出其他副會長。');
        }
        targetName = target.name;
        const nextMembers = { ...g.members };
        delete nextMembers[targetUid];
        const nextUids = g.memberUids.filter((u) => u !== targetUid);
        tx.update(gRef, {
          memberUids: nextUids,
          members: nextMembers,
          updatedAt: new Date().toISOString(),
        });
      });
      this.guildListCache = null;
      return { ok: true, message: `已將「${targetName}」移出公會。` };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : '移出成員失敗。' };
    }
  }

  /** 退出公會（會長若尚有其他成員需先轉移會長，若只剩一人則直接解散） */
  async leaveGuild(): Promise<{ ok: boolean; message: string }> {
    if (!this.canUseOnlineGuild() || !firestoreDb || !this.guild || !this.guildId) {
      return { ok: false, message: '你目前不在任何公會中。' };
    }
    const myUid = this.getMyUid();
    if (this.guild.leaderUid === myUid) {
      if (this.guild.memberUids.length <= 1) {
        return await this.disbandGuild();
      }
      return { ok: false, message: '會長離開前請先將「會長職位轉移」給其他成員，或選擇解散公會。' };
    }

    const curId = this.guildId;
    const gName = this.guild.name;
    const gRef = doc(firestoreDb, 'guilds', curId);
    try {
      await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(gRef);
        if (!snap.exists()) return;
        const g = sanitizeGuildData(snap.id, snap.data() as Record<string, unknown>);
        const nextMembers = { ...g.members };
        delete nextMembers[myUid];
        const nextUids = g.memberUids.filter((u) => u !== myUid);
        tx.update(gRef, {
          memberUids: nextUids,
          members: nextMembers,
          updatedAt: new Date().toISOString(),
        });
      });
      await this.writeUserGuildId(null);
      this.guildListCache = null;
      this.detachGuild();
      return { ok: true, message: `已退出公會「${gName}」。` };
    } catch {
      return { ok: false, message: '退出公會失敗，請稍後再試。' };
    }
  }

  /** 會長解散公會（清除倉庫、公會主檔與 RTDB 公會聊天室） */
  async disbandGuild(): Promise<{ ok: boolean; message: string }> {
    if (!this.canUseOnlineGuild() || !firestoreDb || !this.guild || !this.guildId) {
      return { ok: false, message: '目前不在公會中。' };
    }
    const myUid = this.getMyUid();
    if (this.guild.leaderUid !== myUid) {
      return { ok: false, message: '只有會長可以解散公會。' };
    }
    const curId = this.guildId;
    const gName = this.guild.name;

    try {
      try {
        await deleteDoc(doc(firestoreDb, 'guilds', curId, 'vault', 'main'));
      } catch {
        // ignore if vault doc not created yet
      }
      await deleteDoc(doc(firestoreDb, 'guilds', curId));
      if (isRealtimeDbAvailable && rtdb) {
        await rtdbRemove(rtdbRef(rtdb, `guild_chats/${curId}`)).catch(() => {});
      }
      await this.writeUserGuildId(null);
      this.guildListCache = null;
      this.detachGuild();
      return { ok: true, message: `已解散公會「${gName}」。` };
    } catch {
      return { ok: false, message: '解散公會失敗，請稍後再試。' };
    }
  }

  /** 成員捐獻金幣或礦石（runTransaction 累加公會 EXP 與個人貢獻度） */
  async donate(
    kind: GuildDonateKind,
    actorName: string,
  ): Promise<{ ok: boolean; leveledUp?: boolean; newLevel?: number; message: string }> {
    if (!this.canUseOnlineGuild() || !firestoreDb || !this.guild || !this.guildId) {
      return { ok: false, message: '請先加入公會後再進行捐獻。' };
    }
    const cfg = GUILD_DONATE_CONFIGS[kind];
    if (!cfg) return { ok: false, message: '無效的捐獻項目。' };

    const myUid = this.getMyUid();
    const gRef = doc(firestoreDb, 'guilds', this.guildId);
    const nowIso = new Date().toISOString();

    try {
      let leveledUp = false;
      let newLevel = this.guild.level;
      await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(gRef);
        if (!snap.exists()) throw new Error('公會資料不存在。');
        const g = sanitizeGuildData(snap.id, snap.data() as Record<string, unknown>);
        const me = g.members[myUid];
        if (!me) throw new Error('你已不在該公會中。');

        const prog = applyGuildExpGain(g.level, g.exp, cfg.guildExp);
        leveledUp = prog.leveledUp;
        newLevel = prog.level;

        const nextMembers = {
          ...g.members,
          [myUid]: {
            ...me,
            name: actorName.trim().slice(0, 16) || me.name,
            contribution: me.contribution + cfg.contribution,
            lastActiveAt: nowIso,
          },
        };
        tx.update(gRef, {
          level: prog.level,
          exp: prog.exp,
          members: nextMembers,
          updatedAt: nowIso,
        });
      });

      this.guildListCache = null;
      const lvlNote = leveledUp ? ` 🎉 公會升至 Lv.${newLevel}！` : '';
      return {
        ok: true,
        leveledUp,
        newLevel,
        message: `🏰 ${cfg.label}成功！公會 EXP +${cfg.guildExp}、個人貢獻 +${cfg.contribution}${lvlNote}`,
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : '捐獻失敗，請稍後再試。' };
    }
  }

  /** 擊殺野外 Boss 或通關魔塔每 5 層頭目時自動為公會貢獻經驗 */
  async contributeBossKillExp(amount: number, actorName: string, reasonLabel: string): Promise<void> {
    if (!this.canUseOnlineGuild() || !firestoreDb || !this.guild || !this.guildId || amount <= 0) return;
    const myUid = this.getMyUid();
    const gRef = doc(firestoreDb, 'guilds', this.guildId);
    const nowIso = new Date().toISOString();

    try {
      await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(gRef);
        if (!snap.exists()) return;
        const g = sanitizeGuildData(snap.id, snap.data() as Record<string, unknown>);
        const me = g.members[myUid];
        if (!me) return;

        const prog = applyGuildExpGain(g.level, g.exp, amount);
        const nextMembers = {
          ...g.members,
          [myUid]: {
            ...me,
            name: actorName.trim().slice(0, 16) || me.name,
            contribution: me.contribution + amount,
            lastActiveAt: nowIso,
          },
        };
        tx.update(gRef, {
          level: prog.level,
          exp: prog.exp,
          members: nextMembers,
          updatedAt: nowIso,
        });
      });
      this.callbacks?.onNotice(`🏰 ${reasonLabel}：為公會貢獻 +${amount} EXP！`, '#fde68a');
    } catch {
      // silent
    }
  }

  // ==================== 24 格公會倉庫（Firestore Transaction 防複製） ====================

  async fetchVault(forceRefresh = false): Promise<{
    ok: boolean;
    vault: GuildVaultState;
    fromCache?: boolean;
    message?: string;
  }> {
    const empty: GuildVaultState = { items: [], logs: [], updatedAt: '' };
    if (!this.canUseOnlineGuild() || !firestoreDb || !this.guildId) {
      return { ok: false, vault: empty, message: '尚未加入公會。' };
    }
    const now = Date.now();
    if (
      !forceRefresh &&
      this.vaultCache &&
      this.vaultCache.guildId === this.guildId &&
      now - this.vaultCache.fetchedAt < GUILD_VAULT_CACHE_MS
    ) {
      return { ok: true, vault: this.vaultCache.data, fromCache: true };
    }

    try {
      const snap = await getDoc(doc(firestoreDb, 'guilds', this.guildId, 'vault', 'main'));
      if (!snap.exists()) {
        this.vaultCache = { guildId: this.guildId, data: empty, fetchedAt: now };
        return { ok: true, vault: empty };
      }
      const data = snap.data() as { items?: unknown; logs?: unknown; updatedAt?: unknown };
      const parsed: GuildVaultState = {
        items: sanitizeVaultItems(data.items),
        logs: sanitizeVaultLogs(data.logs),
        updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : '',
      };
      this.vaultCache = { guildId: this.guildId, data: parsed, fetchedAt: now };
      return { ok: true, vault: parsed };
    } catch {
      return {
        ok: false,
        vault: this.vaultCache?.data ?? empty,
        message: '讀取公會倉庫失敗，請確認已發佈最新版 firestore.rules。',
      };
    }
  }

  async depositWeaponToVault(
    weapon: OwnedWeapon,
    actorName: string,
  ): Promise<{ ok: boolean; message: string; vault?: GuildVaultState }> {
    const item: GuildVaultItem = {
      vaultId: `gv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      kind: 'weapon',
      weapon: JSON.parse(JSON.stringify(weapon)) as OwnedWeapon,
      depositedBy: actorName.trim().slice(0, 16) || '成員',
      depositedByUid: this.getMyUid(),
      storedAt: new Date().toISOString(),
    };
    return this.runDepositTransaction(item, actorName);
  }

  async depositGearToVault(
    gearId: GearId,
    roll: OwnedGearRoll,
    actorName: string,
  ): Promise<{ ok: boolean; message: string; vault?: GuildVaultState }> {
    const item: GuildVaultItem = {
      vaultId: `gv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      kind: 'gear',
      gearId,
      roll: JSON.parse(JSON.stringify(roll)) as OwnedGearRoll,
      depositedBy: actorName.trim().slice(0, 16) || '成員',
      depositedByUid: this.getMyUid(),
      storedAt: new Date().toISOString(),
    };
    return this.runDepositTransaction(item, actorName);
  }

  async depositOreToVault(
    oreId: OreItemId,
    quantity: number,
    actorName: string,
  ): Promise<{ ok: boolean; message: string; vault?: GuildVaultState }> {
    const qty = Math.max(1, Math.min(999, Math.floor(quantity)));
    const item: GuildVaultItem = {
      vaultId: `gv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      kind: 'ore',
      oreId,
      quantity: qty,
      depositedBy: actorName.trim().slice(0, 16) || '成員',
      depositedByUid: this.getMyUid(),
      storedAt: new Date().toISOString(),
    };
    return this.runDepositTransaction(item, actorName);
  }

  private async runDepositTransaction(
    newItem: GuildVaultItem,
    actorName: string,
  ): Promise<{ ok: boolean; message: string; vault?: GuildVaultState }> {
    if (!this.canUseOnlineGuild() || !firestoreDb || !this.guildId) {
      return { ok: false, message: '請先加入公會後再使用公會倉庫。' };
    }
    const guildId = this.guildId;
    const vaultRef = doc(firestoreDb, 'guilds', guildId, 'vault', 'main');
    const nowIso = new Date().toISOString();
    const summary = describeVaultItem(newItem);

    try {
      let nextState: GuildVaultState = { items: [], logs: [], updatedAt: nowIso };
      await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(vaultRef);
        const raw = snap.exists() ? (snap.data() as { items?: unknown; logs?: unknown }) : {};
        const items = sanitizeVaultItems(raw.items);
        const logs = sanitizeVaultLogs(raw.logs);

        let stacked = false;
        if (newItem.kind === 'ore') {
          const existing = items.find(
            (it) => it.kind === 'ore' && it.oreId === newItem.oreId && it.quantity + newItem.quantity <= 999,
          );
          if (existing && existing.kind === 'ore') {
            existing.quantity += newItem.quantity;
            existing.depositedBy = newItem.depositedBy;
            existing.storedAt = nowIso;
            stacked = true;
          }
        }

        if (!stacked) {
          if (items.length >= GUILD_VAULT_MAX_SLOTS) {
            throw new Error(`公會倉庫已滿（${GUILD_VAULT_MAX_SLOTS}/${GUILD_VAULT_MAX_SLOTS} 格）！`);
          }
          items.unshift(newItem);
        }

        const logEntry: GuildVaultLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          actorName: actorName.trim().slice(0, 16) || '成員',
          action: 'deposit',
          itemSummary: summary,
          timestamp: nowIso,
        };
        const nextLogs = [logEntry, ...logs].slice(0, GUILD_VAULT_MAX_LOGS);
        nextState = { items, logs: nextLogs, updatedAt: nowIso };
        tx.set(vaultRef, nextState);
      });

      this.vaultCache = { guildId, data: nextState, fetchedAt: Date.now() };
      return { ok: true, message: `📦 已將 ${summary} 存入公會倉庫！`, vault: nextState };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : '存入公會倉庫失敗。' };
    }
  }

  /** 以 Firestore Transaction 原子領取公會倉庫物品（防兩人同時領取複製 Bug） */
  async withdrawFromVault(
    vaultId: string,
    actorName: string,
  ): Promise<{ ok: boolean; item?: GuildVaultItem; vault?: GuildVaultState; message: string }> {
    if (!this.canUseOnlineGuild() || !firestoreDb || !this.guildId) {
      return { ok: false, message: '請先加入公會後再領取倉庫物品。' };
    }
    const guildId = this.guildId;
    const myUid = this.getMyUid();
    const guildRef = doc(firestoreDb, 'guilds', guildId);
    const vaultRef = doc(firestoreDb, 'guilds', guildId, 'vault', 'main');
    const nowIso = new Date().toISOString();

    try {
      let takenItem: GuildVaultItem | undefined;
      let nextState: GuildVaultState = { items: [], logs: [], updatedAt: nowIso };

      await runTransaction(firestoreDb, async (tx) => {
        const [guildSnap, vaultSnap] = await Promise.all([tx.get(guildRef), tx.get(vaultRef)]);
        if (!guildSnap.exists()) throw new Error('公會資料不存在。');
        const g = sanitizeGuildData(guildSnap.id, guildSnap.data() as Record<string, unknown>);
        const me = g.members[myUid];
        if (!me) throw new Error('你已不在該公會中。');

        if (!vaultSnap.exists()) throw new Error('公會倉庫目前是空的。');
        const raw = vaultSnap.data() as { items?: unknown; logs?: unknown };
        const items = sanitizeVaultItems(raw.items);
        const logs = sanitizeVaultLogs(raw.logs);

        const idx = items.findIndex((it) => it.vaultId === vaultId);
        if (idx < 0) {
          throw new Error('該物品剛被其他公會成員領走了！');
        }
        const target = items[idx];

        // 權限檢查：若會長關閉一般成員領取紫／金／神話裝
        if (!g.allowMemberTakeRare && me.role === 'member') {
          const rareLocked =
            (target.kind === 'weapon' && isRareEquipQuality(target.weapon.quality)) ||
            (target.kind === 'gear' && isRareEquipQuality(target.roll.quality));
          if (rareLocked) {
            throw new Error('會長已設定「僅會長／副會長可領取紫／金／神話裝」。');
          }
        }

        takenItem = target;
        items.splice(idx, 1);

        const summary = describeVaultItem(target);
        const logEntry: GuildVaultLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          actorName: actorName.trim().slice(0, 16) || '成員',
          action: 'withdraw',
          itemSummary: summary,
          timestamp: nowIso,
        };
        const nextLogs = [logEntry, ...logs].slice(0, GUILD_VAULT_MAX_LOGS);
        nextState = { items, logs: nextLogs, updatedAt: nowIso };
        tx.set(vaultRef, nextState);
      });

      this.vaultCache = { guildId, data: nextState, fetchedAt: Date.now() };
      const summary = takenItem ? describeVaultItem(takenItem) : '物品';
      return {
        ok: true,
        item: takenItem,
        vault: nextState,
        message: `🎒 已從公會倉庫領取 ${summary}！`,
      };
    } catch (err) {
      // 若剛被領走，清快取方便 UI 重新刷新
      this.vaultCache = null;
      return { ok: false, message: err instanceof Error ? err.message : '領取公會倉庫物品失敗。' };
    }
  }

  // ==================== 公會專屬聊天頻道（RTDB guild_chats/{guildId}） ====================

  private startGuildChatListener(guildId: string): void {
    this.stopGuildChatListener();
    if (!isRealtimeDbAvailable || !rtdb || !AuthSystem.isSignedIn()) return;

    const q = rtdbQuery(rtdbRef(rtdb, `guild_chats/${guildId}`), limitToLast(GUILD_CHAT_LIMIT));
    this.chatUnsub = onValue(
      q,
      (snap) => {
        const val = (snap.val() ?? {}) as Record<string, Partial<ChatMessage>>;
        const entries = Object.entries(val)
          .map(([id, m]) => ({
            id,
            uid: typeof m.uid === 'string' ? m.uid : '',
            name: typeof m.name === 'string' ? m.name : '公會成員',
            className: typeof m.className === 'string' ? m.className : '',
            mapId: (m.mapId as MapId) ?? 'dawn_town',
            mapName: typeof m.mapName === 'string' ? m.mapName : '',
            text: typeof m.text === 'string' ? m.text : '',
            timestamp: Number(m.timestamp) || 0,
            channel: 'guild' as const,
            guildTag: typeof m.guildTag === 'string' ? m.guildTag : this.guild?.tag ?? null,
          }))
          .sort((a, b) => a.timestamp - b.timestamp);

        let latestNew: ChatMessage | undefined;
        for (const msg of entries) {
          if (!this.seenChatIds.has(msg.id)) {
            this.seenChatIds.add(msg.id);
            if (this.chatInitialized) {
              latestNew = msg;
            }
          }
        }
        this.chatInitialized = true;
        this.chatMessages = entries;
        this.chatKeys = entries.map((m) => m.id);
        this.callbacks?.onGuildChatMessages(this.chatMessages, latestNew);
      },
      () => {
        // ignore permission / offline error
      },
    );
  }

  private stopGuildChatListener(): void {
    if (this.chatUnsub) {
      this.chatUnsub();
      this.chatUnsub = null;
    }
    this.chatMessages = [];
    this.chatKeys = [];
    this.seenChatIds.clear();
    this.chatInitialized = false;
    this.callbacks?.onGuildChatMessages([]);
  }

  async sendGuildChatMessage(payload: {
    name: string;
    className: string;
    mapId: MapId;
    mapName: string;
    text: string;
  }): Promise<ChatMessage | null> {
    const clean = payload.text.trim().slice(0, 80);
    if (!clean) return null;
    if (!this.guildId || !this.guild) {
      this.callbacks?.onNotice('你尚未加入公會，無法使用公會頻道。', '#fde68a');
      return null;
    }
    if (!isRealtimeDbAvailable || !rtdb || !AuthSystem.isSignedIn()) {
      this.callbacks?.onNotice('尚未連線至即時伺服器，無法發送公會訊息。', '#fde68a');
      return null;
    }

    const myUid = this.getMyUid();
    try {
      const chatBase = rtdbRef(rtdb, `guild_chats/${this.guildId}`);
      const msgRef = push(chatBase);
      const msg: ChatMessage = {
        id: msgRef.key ?? `${Date.now()}`,
        uid: myUid,
        name: payload.name,
        className: payload.className,
        mapId: payload.mapId,
        mapName: payload.mapName,
        text: clean,
        timestamp: Date.now(),
        channel: 'guild',
        guildTag: this.guild.tag,
      };
      await rtdbSet(msgRef, msg);

      // 保留最新 40 則
      const allKeys = [...this.chatKeys, msg.id];
      if (allKeys.length > GUILD_CHAT_LIMIT) {
        const toDelete = allKeys.slice(0, allKeys.length - GUILD_CHAT_LIMIT);
        for (const k of toDelete) {
          void rtdbRemove(rtdbRef(rtdb, `guild_chats/${this.guildId}/${k}`)).catch(() => {});
        }
      }
      return msg;
    } catch {
      this.callbacks?.onNotice('發送公會訊息失敗，請確認已發佈最新版 database.rules.json。', '#fca5a5');
      return null;
    }
  }
}

export const GuildSystem = new GuildSystemService();
