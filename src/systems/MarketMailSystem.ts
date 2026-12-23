import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  Unsubscribe,
  where,
} from 'firebase/firestore';
import { firestoreDb } from '../config/firebase';
import {
  EQUIP_QUALITY_META,
  GEAR_CONFIGS,
  isValidAffixType,
  isValidEquipQuality,
} from '../config/gear';
import { ITEM_CONFIGS } from '../config/items';
import { WEAPON_CONFIGS } from '../config/weapons';
import {
  ClassId,
  EquipAffix,
  EquipQuality,
  GearId,
  MailKind,
  MailMessage,
  MarketAttachment,
  MarketCategory,
  MarketListing,
  MarketListingStatus,
  OreItemId,
} from '../types/game';
import { AuthSystem } from './AuthSystem';

export const MARKET_LISTING_FEE = 20;
export const MARKET_MAX_ACTIVE_PER_USER = 5;
export const MARKET_TAX_RATE = 0.05; // 5% 拍賣系統手續費
const MARKET_CACHE_MS = 30_000; // 30 秒拍賣列表快取保護 Spark 免費額度
const MAIL_INBOX_LIMIT = 30;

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

function sanitizeAttachment(raw: unknown): MarketAttachment | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<MarketAttachment>;
  if (obj.kind === 'weapon' && obj.weapon && obj.weapon.weaponId in WEAPON_CONFIGS) {
    const w = obj.weapon;
    return {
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
    };
  }
  if (obj.kind === 'gear' && obj.gearId && obj.gearId in GEAR_CONFIGS) {
    const r = obj.roll;
    return {
      kind: 'gear',
      gearId: obj.gearId as GearId,
      roll: {
        quality: r && isValidEquipQuality(r.quality) ? r.quality : 'common',
        affixes: sanitizeAffixes(r?.affixes),
      },
    };
  }
  if (obj.kind === 'ore' && isValidOreId(obj.oreId)) {
    return {
      kind: 'ore',
      oreId: obj.oreId,
      quantity: Math.max(1, Math.min(999, Math.floor(Number(obj.quantity) || 1))),
    };
  }
  return null;
}

export function describeAttachment(att: MarketAttachment | null): string {
  if (!att) return '無附件';
  if (att.kind === 'weapon') {
    const cfg = WEAPON_CONFIGS[att.weapon.weaponId];
    const q = EQUIP_QUALITY_META[att.weapon.quality]?.label ?? '普通';
    const enh = att.weapon.enhanceLevel > 0 ? `+${att.weapon.enhanceLevel}` : '';
    return `【${q}】${cfg?.name ?? att.weapon.weaponId}${enh}`;
  }
  if (att.kind === 'gear') {
    const cfg = GEAR_CONFIGS[att.gearId];
    const q = EQUIP_QUALITY_META[att.roll.quality]?.label ?? '普通';
    return `【${q}】${cfg?.name ?? att.gearId}`;
  }
  const oreCfg = ITEM_CONFIGS[att.oreId];
  return `${oreCfg?.name ?? att.oreId} × ${att.quantity}`;
}

function deriveListingMeta(att: MarketAttachment): {
  itemCategory: MarketCategory;
  classFilter: ClassId | null;
  itemName: string;
  quality: EquipQuality;
} {
  if (att.kind === 'weapon') {
    const cfg = WEAPON_CONFIGS[att.weapon.weaponId];
    const enh = att.weapon.enhanceLevel > 0 ? ` +${att.weapon.enhanceLevel}` : '';
    return {
      itemCategory: 'weapon',
      classFilter: cfg?.requiredClass ?? cfg?.classId ?? null,
      itemName: `${cfg?.name ?? att.weapon.weaponId}${enh}`,
      quality: att.weapon.quality,
    };
  }
  if (att.kind === 'gear') {
    const cfg = GEAR_CONFIGS[att.gearId];
    return {
      itemCategory: 'gear',
      classFilter: cfg?.requiredClass ?? null,
      itemName: cfg?.name ?? att.gearId,
      quality: att.roll.quality,
    };
  }
  const oreCfg = ITEM_CONFIGS[att.oreId];
  const oreQuality: EquipQuality =
    att.oreId === 'dragon_crystal'
      ? 'legendary'
      : att.oreId === 'mithril_ore'
        ? 'rare'
        : 'common';
  return {
    itemCategory: 'ore',
    classFilter: null,
    itemName: `${oreCfg?.name ?? att.oreId} × ${att.quantity}`,
    quality: oreQuality,
  };
}

function sanitizeMail(id: string, raw: Record<string, unknown>): MailMessage {
  const kind: MailKind =
    raw.kind === 'cod_payout' || raw.kind === 'market_sale' ? raw.kind : 'player';
  return {
    id,
    kind,
    senderUid: typeof raw.senderUid === 'string' ? raw.senderUid : 'system',
    senderName: typeof raw.senderName === 'string' && raw.senderName.trim() ? raw.senderName.trim().slice(0, 20) : '系統',
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 48) : '冒險者郵件',
    body: typeof raw.body === 'string' ? raw.body.slice(0, 200) : '',
    gold: Math.max(0, Math.floor(Number(raw.gold) || 0)),
    codGold: Math.max(0, Math.floor(Number(raw.codGold) || 0)),
    attachment: sanitizeAttachment(raw.attachment),
    claimed: Boolean(raw.claimed),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
  };
}

function sanitizeListing(id: string, raw: Record<string, unknown>): MarketListing | null {
  const att = sanitizeAttachment(raw.attachment);
  if (!att) return null;
  const meta = deriveListingMeta(att);
  const status: MarketListingStatus =
    raw.status === 'sold' || raw.status === 'cancelled' ? raw.status : 'active';
  return {
    id,
    sellerUid: typeof raw.sellerUid === 'string' ? raw.sellerUid : '',
    sellerName: typeof raw.sellerName === 'string' && raw.sellerName.trim() ? raw.sellerName.trim().slice(0, 18) : '匿名賣家',
    itemCategory: meta.itemCategory,
    classFilter: meta.classFilter,
    itemName: typeof raw.itemName === 'string' && raw.itemName.trim() ? raw.itemName.trim().slice(0, 40) : meta.itemName,
    quality: isValidEquipQuality(raw.quality) ? raw.quality : meta.quality,
    attachment: att,
    priceGold: Math.max(1, Math.floor(Number(raw.priceGold) || 1)),
    status,
    buyerUid: typeof raw.buyerUid === 'string' ? raw.buyerUid : null,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
  };
}

export interface MarketMailCallbacks {
  onInboxChange: (mails: MailMessage[], unreadCount: number) => void;
  onNotice: (message: string, color?: string) => void;
}

/**
 * 第 8 階段：好友郵箱（贈送／貨到付款）與全服拍賣行系統（MarketMailSystem）
 * - 收件箱：`users/{uid}/mails/{mailId}`（單一輕量監聽最新 30 封、runTransaction 原子領取防複製）
 * - 拍賣行：`market_listings/{listingId}`（30 秒快取＋手動刷新、runTransaction 防超賣、5% 手續費成交款透過郵箱發放）
 * - 離線／訪客模式優雅降級不報錯
 */
class MarketMailService {
  private callbacks: MarketMailCallbacks | null = null;
  private inbox: MailMessage[] = [];
  private seenMailIds = new Set<string>();
  private inboxInitialized = false;

  private inboxUnsub: Unsubscribe | null = null;
  private authUnsub: (() => void) | null = null;
  private listeningUid: string | null = null;

  private marketCache: { fetchedAt: number; listings: MarketListing[] } | null = null;

  bindCallbacks(callbacks: MarketMailCallbacks): void {
    this.callbacks = callbacks;
    if (!this.authUnsub) {
      this.authUnsub = AuthSystem.subscribe(() => {
        this.refreshInboxSubscription();
      });
    }
    this.refreshInboxSubscription();
  }

  unbindCallbacks(): void {
    this.callbacks = null;
    this.stopInboxSubscription();
    if (this.authUnsub) {
      this.authUnsub();
      this.authUnsub = null;
    }
  }

  canUseOnlineMarketMail(): boolean {
    return Boolean(firestoreDb && AuthSystem.isSignedIn());
  }

  getMyUid(): string {
    return AuthSystem.getUser()?.uid ?? '';
  }

  getInbox(): MailMessage[] {
    return [...this.inbox];
  }

  getUnreadCount(): number {
    return this.inbox.filter((m) => !m.claimed).length;
  }

  getMarketCacheRemainingSec(): number {
    if (!this.marketCache) return 0;
    const rem = MARKET_CACHE_MS - (Date.now() - this.marketCache.fetchedAt);
    return rem > 0 ? Math.ceil(rem / 1000) : 0;
  }

  private refreshInboxSubscription(): void {
    if (!this.canUseOnlineMarketMail() || !firestoreDb) {
      this.stopInboxSubscription();
      return;
    }
    const uid = this.getMyUid();
    if (!uid) {
      this.stopInboxSubscription();
      return;
    }
    if (this.listeningUid === uid && this.inboxUnsub) return;

    this.stopInboxSubscription();
    this.listeningUid = uid;
    const q = query(
      collection(firestoreDb, 'users', uid, 'mails'),
      orderBy('createdAt', 'desc'),
      limit(MAIL_INBOX_LIMIT),
    );
    this.inboxUnsub = onSnapshot(
      q,
      (snap) => {
        const list: MailMessage[] = [];
        snap.forEach((d) => {
          list.push(sanitizeMail(d.id, d.data() as Record<string, unknown>));
        });
        let newestIncoming: MailMessage | null = null;
        for (const m of list) {
          if (!this.seenMailIds.has(m.id)) {
            this.seenMailIds.add(m.id);
            if (this.inboxInitialized && !m.claimed && !newestIncoming) {
              newestIncoming = m;
            }
          }
        }
        this.inboxInitialized = true;
        this.inbox = list;
        this.callbacks?.onInboxChange(this.inbox, this.getUnreadCount());
        if (newestIncoming) {
          this.callbacks?.onNotice(
            `📬 收到新郵件「${newestIncoming.title}」（按 M 開啟郵箱領取）！`,
            '#fde047',
          );
        }
      },
      () => {
        // 規則未發佈或暫時離線時靜默降級
      },
    );
  }

  private stopInboxSubscription(): void {
    if (this.inboxUnsub) {
      this.inboxUnsub();
      this.inboxUnsub = null;
    }
    this.listeningUid = null;
    this.inbox = [];
    this.seenMailIds.clear();
    this.inboxInitialized = false;
    this.callbacks?.onInboxChange([], 0);
  }

  // ==================== 好友郵箱（贈送 / 貨到付款 / 原子領取） ====================

  async sendPlayerMail(params: {
    targetUid: string;
    senderName: string;
    title: string;
    body: string;
    gold: number;
    codGold: number;
    attachment: MarketAttachment | null;
  }): Promise<{ ok: boolean; message: string }> {
    if (!this.canUseOnlineMarketMail() || !firestoreDb) {
      return { ok: false, message: '請先於主選單登入 Firebase 帳號才能寄送郵件！' };
    }
    const myUid = this.getMyUid();
    const targetUid = params.targetUid.trim();
    if (!targetUid) return { ok: false, message: '請選擇或輸入收件人 UID！' };
    if (targetUid === myUid) return { ok: false, message: '無法寄信給自己，跨角色請使用「帳號共用倉庫」。' };

    const gold = Math.max(0, Math.floor(Number(params.gold) || 0));
    const codGold = Math.max(0, Math.floor(Number(params.codGold) || 0));
    if (codGold > 0 && !params.attachment) {
      return { ok: false, message: '設定「貨到付款」時必須附帶 1 件未穿戴裝備或礦石！' };
    }
    if (codGold > 0 && gold > 0) {
      return { ok: false, message: '貨到付款郵件不可同時附帶金幣，請將贈送金幣改為 0。' };
    }
    const cleanBody = params.body.trim().slice(0, 200);
    if (gold === 0 && !params.attachment && !cleanBody) {
      return { ok: false, message: '請輸入信件內容，或附帶金幣／礦石／裝備。' };
    }

    const cleanTitle =
      params.title.trim().slice(0, 48) ||
      (codGold > 0
        ? `貨到付款：${describeAttachment(params.attachment)}`
        : params.attachment
          ? `贈送物品：${describeAttachment(params.attachment)}`
          : gold > 0
            ? `贈送銀兩 ${gold}G`
            : `來自 ${params.senderName} 的信件`);

    const mailId = `mail_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const docPayload: Omit<MailMessage, 'id'> = {
      kind: 'player',
      senderUid: myUid,
      senderName: params.senderName.trim().slice(0, 18) || '冒險者',
      title: cleanTitle,
      body: cleanBody,
      gold,
      codGold,
      attachment: params.attachment ? (JSON.parse(JSON.stringify(params.attachment)) as MarketAttachment) : null,
      claimed: false,
      createdAt: new Date().toISOString(),
    };

    try {
      await setDoc(doc(firestoreDb, 'users', targetUid, 'mails', mailId), docPayload);
      return {
        ok: true,
        message:
          codGold > 0
            ? `📨 已寄出貨到付款郵件（收款 ${codGold}G），對方領取後款項將自動寄回你的信箱！`
            : '📨 郵件已成功寄出！',
      };
    } catch {
      return { ok: false, message: '寄送失敗，請確認已發佈最新版 firestore.rules 與網路狀態。' };
    }
  }

  /** 以 Firestore Transaction 原子標記郵件已領取（防連點複製 Bug；貨到付款自動回寄收款信） */
  async claimMail(
    mailId: string,
    myCurrentGold: number,
    myName: string,
  ): Promise<{ ok: boolean; mail?: MailMessage; paidCodGold?: number; message: string }> {
    if (!this.canUseOnlineMarketMail() || !firestoreDb) {
      return { ok: false, message: '請先登入帳號後再領取郵件。' };
    }
    const myUid = this.getMyUid();
    const mailRef = doc(firestoreDb, 'users', myUid, 'mails', mailId);

    try {
      let claimedMail: MailMessage | undefined;
      await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(mailRef);
        if (!snap.exists()) throw new Error('找不到該封郵件。');
        const m = sanitizeMail(snap.id, snap.data() as Record<string, unknown>);
        if (m.claimed) throw new Error('此郵件已經領取過了！');
        if (m.codGold > 0 && myCurrentGold < m.codGold) {
          throw new Error(`銀兩不足！此郵件為貨到付款，需要 ${m.codGold}G 才能領取。`);
        }
        claimedMail = { ...m, claimed: true };
        tx.update(mailRef, { claimed: true });
      });

      if (!claimedMail) {
        return { ok: false, message: '領取失敗。' };
      }

      // 貨到付款：系統自動回寄「收款郵件」給原寄件者
      if (claimedMail.codGold > 0 && claimedMail.senderUid && claimedMail.senderUid !== myUid) {
        const payoutId = `cod_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const payoutPayload: Omit<MailMessage, 'id'> = {
          kind: 'cod_payout',
          senderUid: myUid,
          senderName: '艾瑟利亞郵政總署',
          title: `💰 貨到付款已收款：${claimedMail.title}`.slice(0, 48),
          body: `玩家「${myName}」已簽收你的貨到付款郵件並支付 ${claimedMail.codGold}G，請領取款項！`,
          gold: claimedMail.codGold,
          codGold: 0,
          attachment: null,
          claimed: false,
          createdAt: new Date().toISOString(),
        };
        await setDoc(doc(firestoreDb, 'users', claimedMail.senderUid, 'mails', payoutId), payoutPayload).catch(
          () => {},
        );
      }

      const parts: string[] = [];
      if (claimedMail.gold > 0) parts.push(`+${claimedMail.gold}G`);
      if (claimedMail.attachment) parts.push(describeAttachment(claimedMail.attachment));
      const paidNote = claimedMail.codGold > 0 ? `（已支付貨到付款 ${claimedMail.codGold}G）` : '';
      return {
        ok: true,
        mail: claimedMail,
        paidCodGold: claimedMail.codGold,
        message:
          parts.length > 0
            ? `📬 領取成功：${parts.join('、')}${paidNote}！`
            : `📬 已標記郵件為已讀${paidNote}！`,
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : '領取郵件失敗。' };
    }
  }

  async deleteClaimedMail(mailId: string): Promise<{ ok: boolean; message: string }> {
    if (!this.canUseOnlineMarketMail() || !firestoreDb) {
      return { ok: false, message: '請先登入帳號。' };
    }
    const target = this.inbox.find((m) => m.id === mailId);
    if (target && !target.claimed && (target.gold > 0 || target.attachment)) {
      return { ok: false, message: '請先領取附件或銀兩後再刪除郵件！' };
    }
    try {
      await deleteDoc(doc(firestoreDb, 'users', this.getMyUid(), 'mails', mailId));
      return { ok: true, message: '🗑 已刪除郵件。' };
    } catch {
      return { ok: false, message: '刪除郵件失敗。' };
    }
  }

  // ==================== 全服拍賣行（30 秒快取、Transaction 防超賣、5% 手續費郵箱發款） ====================

  async fetchListings(forceRefresh = false): Promise<{
    ok: boolean;
    listings: MarketListing[];
    fromCache?: boolean;
    message?: string;
  }> {
    if (!this.canUseOnlineMarketMail() || !firestoreDb) {
      return { ok: false, listings: [], message: '登入帳號後即可瀏覽與使用全服拍賣行。' };
    }
    const now = Date.now();
    if (!forceRefresh && this.marketCache && now - this.marketCache.fetchedAt < MARKET_CACHE_MS) {
      return { ok: true, listings: this.marketCache.listings, fromCache: true };
    }
    try {
      // 僅以單一欄位 where('status', '==', 'active') 查詢，避免需要 Firestore 複合索引
      const q = query(
        collection(firestoreDb, 'market_listings'),
        where('status', '==', 'active'),
        limit(60),
      );
      const snap = await getDocs(q);
      const list: MarketListing[] = [];
      snap.forEach((d) => {
        const parsed = sanitizeListing(d.id, d.data() as Record<string, unknown>);
        if (parsed && parsed.status === 'active') {
          list.push(parsed);
        }
      });
      list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      this.marketCache = { fetchedAt: now, listings: list };
      return { ok: true, listings: list };
    } catch {
      return {
        ok: false,
        listings: this.marketCache?.listings ?? [],
        message: '讀取全服拍賣行失敗，請確認已發佈最新版 firestore.rules。',
      };
    }
  }

  /** 上架商品（驗證每人最多 5 件上架、上架費 20G；成功後由呼叫方扣除物品與上架費） */
  async createListing(params: {
    sellerName: string;
    attachment: MarketAttachment;
    priceGold: number;
  }): Promise<{ ok: boolean; listing?: MarketListing; message: string }> {
    if (!this.canUseOnlineMarketMail() || !firestoreDb) {
      return { ok: false, message: '請先於主選單登入帳號才能在拍賣行上架！' };
    }
    const priceGold = Math.floor(Number(params.priceGold) || 0);
    if (priceGold < 1 || priceGold > 9_999_999) {
      return { ok: false, message: '一口價請設定介於 1G 至 9,999,999G 之間。' };
    }

    const myUid = this.getMyUid();
    try {
      // 檢查個人目前在架數量（單欄位查詢，無需複合索引）
      const mineSnap = await getDocs(
        query(collection(firestoreDb, 'market_listings'), where('sellerUid', '==', myUid), limit(30)),
      );
      let activeCount = 0;
      mineSnap.forEach((d) => {
        const st = (d.data() as { status?: unknown }).status;
        if (st === 'active') activeCount += 1;
      });
      if (activeCount >= MARKET_MAX_ACTIVE_PER_USER) {
        return {
          ok: false,
          message: `每人同時最多只能上架 ${MARKET_MAX_ACTIVE_PER_USER} 件商品（請先下架或等成交）！`,
        };
      }

      const nowIso = new Date().toISOString();
      const listingId = `mkt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const meta = deriveListingMeta(params.attachment);
      const docPayload: Omit<MarketListing, 'id'> = {
        sellerUid: myUid,
        sellerName: params.sellerName.trim().slice(0, 18) || '冒險者',
        itemCategory: meta.itemCategory,
        classFilter: meta.classFilter,
        itemName: meta.itemName,
        quality: meta.quality,
        attachment: JSON.parse(JSON.stringify(params.attachment)) as MarketAttachment,
        priceGold,
        status: 'active',
        buyerUid: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await setDoc(doc(firestoreDb, 'market_listings', listingId), docPayload);
      this.marketCache = null;
      return {
        ok: true,
        listing: { id: listingId, ...docPayload },
        message: `⚖ 已成功上架「${meta.itemName}」（一口價 ${priceGold}G，已扣上架費 ${MARKET_LISTING_FEE}G）！`,
      };
    } catch {
      return { ok: false, message: '上架失敗，請確認已發佈最新版 firestore.rules 與網路狀態。' };
    }
  }

  /** 以 Firestore Transaction 原子購買（防兩人同時搶購複製；成交款扣 5% 手續費後自動寄信給賣家） */
  async buyListing(
    listingId: string,
    buyerCurrentGold: number,
    buyerName: string,
  ): Promise<{ ok: boolean; listing?: MarketListing; message: string }> {
    if (!this.canUseOnlineMarketMail() || !firestoreDb) {
      return { ok: false, message: '請先登入帳號後再購買拍賣商品。' };
    }
    const myUid = this.getMyUid();
    const listRef = doc(firestoreDb, 'market_listings', listingId);
    const nowIso = new Date().toISOString();

    try {
      let bought: MarketListing | undefined;
      await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(listRef);
        if (!snap.exists()) throw new Error('找不到該筆拍賣商品。');
        const item = sanitizeListing(snap.id, snap.data() as Record<string, unknown>);
        if (!item) throw new Error('商品資料異常，無法購買。');
        if (item.status !== 'active') throw new Error('此商品剛被其他玩家搶先買走或已下架！');
        if (item.sellerUid === myUid) throw new Error('無法購買自己上架的商品，請改用「下架取回」。');
        if (buyerCurrentGold < item.priceGold) {
          throw new Error(`銀兩不足（需要 ${item.priceGold}G，目前僅有 ${buyerCurrentGold}G）！`);
        }

        tx.update(listRef, {
          status: 'sold',
          buyerUid: myUid,
          updatedAt: nowIso,
        });
        bought = { ...item, status: 'sold', buyerUid: myUid, updatedAt: nowIso };
      });

      this.marketCache = null;
      if (!bought) return { ok: false, message: '購買失敗。' };

      // 成交款透過郵箱發放給賣家（扣除 5% 系統手續費）
      const tax = Math.floor(bought.priceGold * MARKET_TAX_RATE);
      const netGold = Math.max(1, bought.priceGold - tax);
      const payoutId = `sale_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const saleMail: Omit<MailMessage, 'id'> = {
        kind: 'market_sale',
        senderUid: myUid,
        senderName: '艾瑟利亞拍賣行',
        title: `⚖ 拍賣成交款項：${bought.itemName}`.slice(0, 48),
        body: `玩家「${buyerName}」以 ${bought.priceGold}G 購買了你的「${bought.itemName}」。扣除 5% 系統手續費（-${tax}G），實得 ${netGold}G！`,
        gold: netGold,
        codGold: 0,
        attachment: null,
        claimed: false,
        createdAt: nowIso,
      };
      await setDoc(doc(firestoreDb, 'users', bought.sellerUid, 'mails', payoutId), saleMail).catch(
        () => {},
      );

      return {
        ok: true,
        listing: bought,
        message: `🎉 購買成功！花費 ${bought.priceGold}G 獲得 ${describeAttachment(bought.attachment)}！`,
      };
    } catch (err) {
      this.marketCache = null;
      return { ok: false, message: err instanceof Error ? err.message : '購買商品失敗。' };
    }
  }

  /** 賣家以 Transaction 原子下架商品並取回原物品 */
  async cancelListing(listingId: string): Promise<{ ok: boolean; listing?: MarketListing; message: string }> {
    if (!this.canUseOnlineMarketMail() || !firestoreDb) {
      return { ok: false, message: '請先登入帳號。' };
    }
    const myUid = this.getMyUid();
    const listRef = doc(firestoreDb, 'market_listings', listingId);
    const nowIso = new Date().toISOString();

    try {
      let cancelled: MarketListing | undefined;
      await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(listRef);
        if (!snap.exists()) throw new Error('找不到該筆上架商品。');
        const item = sanitizeListing(snap.id, snap.data() as Record<string, unknown>);
        if (!item) throw new Error('商品資料異常。');
        if (item.sellerUid !== myUid) throw new Error('僅賣家本人可以下架此商品。');
        if (item.status !== 'active') throw new Error('商品已售出或已下架，請前往收件箱領取成交款！');

        tx.update(listRef, {
          status: 'cancelled',
          updatedAt: nowIso,
        });
        cancelled = { ...item, status: 'cancelled', updatedAt: nowIso };
      });

      this.marketCache = null;
      if (!cancelled) return { ok: false, message: '下架失敗。' };
      return {
        ok: true,
        listing: cancelled,
        message: `↩ 已下架「${cancelled.itemName}」，物品已自動退回你的行囊！`,
      };
    } catch (err) {
      this.marketCache = null;
      return { ok: false, message: err instanceof Error ? err.message : '下架商品失敗。' };
    }
  }
}

export const MarketMailSystem = new MarketMailService();
