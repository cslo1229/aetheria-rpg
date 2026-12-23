import {
  get,
  limitToLast,
  onDisconnect,
  onValue,
  push,
  query,
  ref,
  remove,
  set,
  Unsubscribe,
  update,
} from 'firebase/database';
import { isRealtimeDbAvailable, rtdb } from '../config/firebase';
import {
  ChatMessage,
  ClassId,
  Gender,
  MapId,
  PartyHudSnapshot,
  PartyInvite,
  PartyMemberState,
  PartyState,
  PartyTowerSession,
} from '../types/game';
import { AuthSystem } from './AuthSystem';

export const MAX_PARTY_SIZE = 4;
const PARTY_MEMBER_SYNC_MS = 250;
const PARTY_CHAT_LIMIT = 30;
const INVITE_TTL_MS = 15000;
const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export interface PartyCallbacks {
  onPartyChange: (party: PartyState | null) => void;
  onInviteChange: (invite: PartyInvite | null) => void;
  onPartyChatMessages: (messages: ChatMessage[], latestNew?: ChatMessage) => void;
  onTowerSessionUpdate: (session: PartyTowerSession | null) => void;
  onNotice: (message: string, color?: string) => void;
}

export interface LocalMemberProfile {
  name: string;
  classId: ClassId;
  gender: Gender;
  level: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  mapId: MapId;
  x: number;
  y: number;
  guildTag?: string | null;
  guildColor?: string | null;
}

/**
 * 第 6 階段：4 人即時多人組隊系統（PartySystem）
 * - RTDB 路徑：`parties/{partyId}`、`party_codes/{code}`、`party_invites/{targetUid}`
 * - 支援 4 碼簡易組隊碼建立／加入、同圖玩家邀請、15 秒頂部邀請通知條、踢人／轉移隊長／離隊
 * - `onDisconnect().remove()` 自動斷線離隊、隊長斷線無縫移交下一位成員、全員離開自動清除節點
 * - 內建隊伍專屬聊天頻道（最新 30 則）與組隊共闖無盡魔塔同步（`towerSession`）
 * - 訪客／未設定 RTDB 自動優雅降級，絕不報錯
 */
export class PartySystem {
  private party: PartyState | null = null;
  private partyId: string | null = null;
  private joinedPartyFlag = false;

  private partyUnsub: Unsubscribe | null = null;
  private partyChatUnsub: Unsubscribe | null = null;
  private inviteUnsub: Unsubscribe | null = null;
  private connUnsub: Unsubscribe | null = null;
  private authUnsub: (() => void) | null = null;

  private latestProfile: LocalMemberProfile | null = null;
  private lastMemberSyncMs = 0;
  private lastMemberHash = '';

  private incomingInvite: PartyInvite | null = null;
  private inviteDismissTimer: number | null = null;

  private partyChatMessages: ChatMessage[] = [];
  private partyChatKeys: string[] = [];
  private seenPartyChatIds = new Set<string>();
  private partyChatInitialized = false;
  private lastTowerSessionSig = '';

  constructor(private readonly callbacks: PartyCallbacks) {
    this.authUnsub = AuthSystem.subscribe(() => {
      if (this.canUseOnlineParty()) {
        this.startInviteListener();
      } else {
        this.cleanupPartySubscription(false);
        this.stopInviteListener();
        this.setIncomingInvite(null);
      }
    });
    if (this.canUseOnlineParty()) {
      this.startInviteListener();
    }
  }

  canUseOnlineParty(): boolean {
    return Boolean(isRealtimeDbAvailable && rtdb && AuthSystem.isSignedIn());
  }

  getMyUid(): string {
    return AuthSystem.getUser()?.uid ?? 'local_guest';
  }

  getParty(): PartyState | null {
    return this.party;
  }

  getPartyId(): string | null {
    return this.partyId;
  }

  isInParty(): boolean {
    return Boolean(this.party && this.partyId);
  }

  isLeader(): boolean {
    return Boolean(this.party && this.party.leaderUid === this.getMyUid());
  }

  isPartyMember(uid: string): boolean {
    if (!this.party || !uid) return false;
    return Boolean(this.party.members[uid]);
  }

  getMemberUids(): string[] {
    if (!this.party) return [];
    return Object.keys(this.party.members);
  }

  getPartySize(): number {
    if (!this.party) return 1;
    return Math.max(1, Object.keys(this.party.members).length);
  }

  getLeaderMember(): PartyMemberState | null {
    if (!this.party) return null;
    return this.party.members[this.party.leaderUid] ?? null;
  }

  getIncomingInvite(): PartyInvite | null {
    return this.incomingInvite;
  }

  getPartyChatHistory(): ChatMessage[] {
    return this.partyChatMessages;
  }

  /** 依同圖 1000 單位內隊友數量計算經驗加成（2人+10%、3人+20%、4人+30%） */
  getNearbyPartyInfo(myMapId: MapId, myX: number, myY: number, maxDist = 1000): {
    nearbyTeammateCount: number;
    totalNearbyPartyCount: number;
    expBonusPct: number;
  } {
    if (!this.party) {
      return { nearbyTeammateCount: 0, totalNearbyPartyCount: 1, expBonusPct: 0 };
    }
    const myUid = this.getMyUid();
    let teammatesNearby = 0;
    for (const m of Object.values(this.party.members)) {
      if (m.uid === myUid) continue;
      if (m.mapId !== myMapId) continue;
      if (Math.hypot(m.x - myX, m.y - myY) <= maxDist) {
        teammatesNearby += 1;
      }
    }
    const total = Math.min(MAX_PARTY_SIZE, 1 + teammatesNearby);
    const expBonusPct = total >= 2 ? (total - 1) * 10 : 0;
    return {
      nearbyTeammateCount: teammatesNearby,
      totalNearbyPartyCount: total,
      expBonusPct,
    };
  }

  buildHudSnapshot(myMapId: MapId, myX: number, myY: number): PartyHudSnapshot | null {
    if (!this.party) return null;
    const myUid = this.getMyUid();
    const members = Object.values(this.party.members).sort((a, b) => {
      if (a.uid === this.party!.leaderUid) return -1;
      if (b.uid === this.party!.leaderUid) return 1;
      return a.joinedAt - b.joinedAt;
    });
    const nearby = this.getNearbyPartyInfo(myMapId, myX, myY, 1000);
    return {
      id: this.party.id,
      code: this.party.code,
      leaderUid: this.party.leaderUid,
      isLeader: this.party.leaderUid === myUid,
      myUid,
      members,
      maxMembers: MAX_PARTY_SIZE,
      expBonusPct: nearby.expBonusPct,
      nearbyTeammateCount: nearby.nearbyTeammateCount,
      towerSessionActive: Boolean(this.party.towerSession?.active),
    };
  }

  private generateCode(): string {
    let out = '';
    for (let i = 0; i < 4; i++) {
      out += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    return out;
  }

  private toMemberState(profile: LocalMemberProfile, joinedAt?: number): PartyMemberState {
    const now = Date.now();
    return {
      uid: this.getMyUid(),
      name: profile.name,
      classId: profile.classId,
      gender: profile.gender,
      level: profile.level,
      hp: Math.round(profile.hp),
      maxHp: Math.round(profile.maxHp),
      mp: Math.round(profile.mp),
      maxMp: Math.round(profile.maxMp),
      mapId: profile.mapId,
      x: Math.round(profile.x),
      y: Math.round(profile.y),
      guildTag: profile.guildTag ?? null,
      guildColor: profile.guildColor ?? null,
      joinedAt: joinedAt ?? now,
      updatedAt: now,
    };
  }

  /** 建立 4 人小隊並產生 4 碼簡易組隊碼 */
  async createParty(profile: LocalMemberProfile): Promise<{ ok: boolean; message: string; code?: string }> {
    if (!this.canUseOnlineParty() || !rtdb) {
      return { ok: false, message: '請先於主選單登入帳號，即可建立多人小隊與好友組隊！' };
    }
    if (this.partyId) {
      return { ok: false, message: `你已在小隊中（代碼 ${this.party?.code ?? ''}）。` };
    }

    this.latestProfile = profile;
    const myUid = this.getMyUid();
    const now = Date.now();
    let code = this.generateCode();

    try {
      // 最多嘗試 5 次避開重複組隊碼
      for (let attempt = 0; attempt < 5; attempt++) {
        const snap = await get(ref(rtdb, `party_codes/${code}`));
        if (!snap.exists()) break;
        code = this.generateCode();
      }

      const partyRef = push(ref(rtdb, 'parties'));
      const partyId = partyRef.key;
      if (!partyId) return { ok: false, message: '建立小隊失敗，請稍後再試。' };

      const member = this.toMemberState(profile, now);
      const initialParty: PartyState = {
        id: partyId,
        code,
        leaderUid: myUid,
        createdAt: now,
        members: {
          [myUid]: member,
        },
        towerSession: null,
      };

      await set(partyRef, initialParty);
      await set(ref(rtdb, `party_codes/${code}`), { partyId, createdAt: now });
      this.subscribeToParty(partyId, member);
      return { ok: true, message: `✨ 已建立小隊！組隊碼：【${code}】（快分享給朋友加入）`, code };
    } catch {
      return { ok: false, message: '建立小隊失敗，請確認網路與 Realtime Database 規則已發佈。' };
    }
  }

  /** 透過 4 碼組隊碼加入隊伍 */
  async joinByCode(rawCode: string, profile: LocalMemberProfile): Promise<{ ok: boolean; message: string }> {
    if (!this.canUseOnlineParty() || !rtdb) {
      return { ok: false, message: '請先於主選單登入帳號，即可輸入組隊碼加入好友隊伍！' };
    }
    const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 4) {
      return { ok: false, message: '請輸入正確的 4 碼組隊代碼（例如 A7K9）。' };
    }
    if (this.partyId) {
      if (this.party?.code === code) {
        return { ok: false, message: '你已經在該小隊中了！' };
      }
      await this.leaveParty(true);
    }

    try {
      const codeSnap = await get(ref(rtdb, `party_codes/${code}`));
      if (!codeSnap.exists()) {
        return { ok: false, message: `找不到組隊碼「${code}」，請確認是否輸入正確或隊伍已解散。` };
      }
      const { partyId } = codeSnap.val() as { partyId?: string };
      if (!partyId) {
        return { ok: false, message: '組隊碼資料無效。' };
      }
      return await this.joinPartyById(partyId, profile);
    } catch {
      return { ok: false, message: '加入小隊失敗，請確認網路連線。' };
    }
  }

  async joinPartyById(partyId: string, profile: LocalMemberProfile): Promise<{ ok: boolean; message: string }> {
    if (!this.canUseOnlineParty() || !rtdb) {
      return { ok: false, message: '請先於主選單登入帳號，才能加入隊伍。' };
    }
    this.latestProfile = profile;
    const myUid = this.getMyUid();

    try {
      const partySnap = await get(ref(rtdb, `parties/${partyId}`));
      if (!partySnap.exists()) {
        return { ok: false, message: '該小隊已解散或不存在。' };
      }
      const data = partySnap.val() as PartyState;
      const members = data.members ?? {};
      const memberCount = Object.keys(members).length;
      if (memberCount === 0) {
        void remove(ref(rtdb, `parties/${partyId}`)).catch(() => {});
        if (data.code) void remove(ref(rtdb, `party_codes/${data.code}`)).catch(() => {});
        return { ok: false, message: '該小隊已無在線成員。' };
      }
      if (!members[myUid] && memberCount >= MAX_PARTY_SIZE) {
        return { ok: false, message: `小隊人數已滿（上限 ${MAX_PARTY_SIZE} 人）。` };
      }

      if (this.partyId && this.partyId !== partyId) {
        await this.leaveParty(true);
      }

      const member = this.toMemberState(profile, Date.now());
      await set(ref(rtdb, `parties/${partyId}/members/${myUid}`), member);
      this.subscribeToParty(partyId, member);
      return { ok: true, message: `🤝 成功加入小隊【${data.code}】！同圖享組隊經驗加成！` };
    } catch {
      return { ok: false, message: '加入小隊時發生錯誤，請稍後再試。' };
    }
  }

  /** 邀請同圖玩家加入小隊（若自己尚未建隊則自動建立小隊再送出邀請） */
  async sendInvite(
    targetUid: string,
    targetName: string,
    profile: LocalMemberProfile,
  ): Promise<{ ok: boolean; message: string }> {
    if (!this.canUseOnlineParty() || !rtdb) {
      return { ok: false, message: '請先於主選單登入帳號才能發送組隊邀請！' };
    }
    const myUid = this.getMyUid();
    if (!targetUid || targetUid === myUid) {
      return { ok: false, message: '無法邀請自己。' };
    }

    if (!this.partyId) {
      const created = await this.createParty(profile);
      if (!created.ok) return created;
    }

    if (!this.party || !this.partyId) {
      return { ok: false, message: '隊伍尚未就緒，請稍後再試。' };
    }
    if (this.party.members[targetUid]) {
      return { ok: false, message: `${targetName} 已經在你的小隊中了！` };
    }
    if (Object.keys(this.party.members).length >= MAX_PARTY_SIZE) {
      return { ok: false, message: `小隊已滿 ${MAX_PARTY_SIZE} 人，無法再邀請。` };
    }

    try {
      const invRef = push(ref(rtdb, `party_invites/${targetUid}`));
      const invite: PartyInvite = {
        id: invRef.key ?? `${Date.now()}`,
        partyId: this.partyId,
        partyCode: this.party.code,
        fromUid: myUid,
        fromName: profile.name,
        fromClassId: profile.classId,
        fromLevel: profile.level,
        createdAt: Date.now(),
      };
      await set(invRef, invite);
      return { ok: true, message: `📨 已向「${targetName}」送出組隊邀請！` };
    } catch {
      return { ok: false, message: '發送邀請失敗，請確認網路連線。' };
    }
  }

  async acceptIncomingInvite(profile: LocalMemberProfile): Promise<{ ok: boolean; message: string }> {
    const invite = this.incomingInvite;
    if (!invite) return { ok: false, message: '目前沒有待處理的組隊邀請。' };
    this.clearInviteOnServer(invite.id);
    this.setIncomingInvite(null);
    return await this.joinPartyById(invite.partyId, profile);
  }

  declineIncomingInvite(): void {
    const invite = this.incomingInvite;
    if (invite) {
      this.clearInviteOnServer(invite.id);
    }
    this.setIncomingInvite(null);
  }

  private clearInviteOnServer(inviteId: string): void {
    if (!rtdb || !AuthSystem.isSignedIn()) return;
    void remove(ref(rtdb, `party_invites/${this.getMyUid()}/${inviteId}`)).catch(() => {});
  }

  /** 退出隊伍（若為最後一人則清除隊伍；若為隊長則自動移交下一位成員） */
  async leaveParty(silent = false): Promise<{ ok: boolean; message: string }> {
    const curParty = this.party;
    const curId = this.partyId;
    if (!curId) return { ok: false, message: '你目前不在任何小隊中。' };

    const myUid = this.getMyUid();
    this.cleanupPartySubscription(false);

    if (rtdb && AuthSystem.isSignedIn()) {
      try {
        const remainingMembers = Object.values(curParty?.members ?? {})
          .filter((m) => m.uid !== myUid)
          .sort((a, b) => a.joinedAt - b.joinedAt || a.uid.localeCompare(b.uid));

        if (remainingMembers.length === 0) {
          await remove(ref(rtdb, `parties/${curId}`));
          if (curParty?.code) {
            await remove(ref(rtdb, `party_codes/${curParty.code}`));
          }
        } else {
          await remove(ref(rtdb, `parties/${curId}/members/${myUid}`));
          if (curParty?.leaderUid === myUid) {
            await update(ref(rtdb, `parties/${curId}`), {
              leaderUid: remainingMembers[0].uid,
            });
          }
        }
      } catch {
        // ignore network errors on leave
      }
    }

    if (!silent) {
      this.callbacks.onNotice('已退出小隊。', '#cbd5e1');
    }
    return { ok: true, message: '已退出小隊。' };
  }

  /** 隊長踢出成員 */
  async kickMember(targetUid: string): Promise<{ ok: boolean; message: string }> {
    if (!this.party || !this.partyId || !rtdb) {
      return { ok: false, message: '目前不在小隊中。' };
    }
    if (!this.isLeader()) {
      return { ok: false, message: '只有隊長可以踢出成員。' };
    }
    if (targetUid === this.getMyUid()) {
      return { ok: false, message: '無法踢出自己，請使用「離開隊伍」。' };
    }
    const target = this.party.members[targetUid];
    if (!target) return { ok: false, message: '找不到該成員。' };

    try {
      await remove(ref(rtdb, `parties/${this.partyId}/members/${targetUid}`));
      return { ok: true, message: `已將「${target.name}」移出小隊。` };
    } catch {
      return { ok: false, message: '踢出成員失敗。' };
    }
  }

  /** 隊長轉移 */
  async transferLeader(targetUid: string): Promise<{ ok: boolean; message: string }> {
    if (!this.party || !this.partyId || !rtdb) {
      return { ok: false, message: '目前不在小隊中。' };
    }
    if (!this.isLeader()) {
      return { ok: false, message: '只有隊長可以轉移隊長職位。' };
    }
    const target = this.party.members[targetUid];
    if (!target || targetUid === this.getMyUid()) {
      return { ok: false, message: '請選擇另一位隊友轉移隊長。' };
    }

    try {
      await update(ref(rtdb, `parties/${this.partyId}`), { leaderUid: targetUid });
      return { ok: true, message: `👑 已將隊長職位轉移給「${target.name}」！` };
    } catch {
      return { ok: false, message: '轉移隊長失敗。' };
    }
  }

  /** 250ms 節流同步自身血魔／位置／所在圖至隊伍成員節點 */
  syncLocalMemberState(profile: LocalMemberProfile, nowMs: number): void {
    this.latestProfile = profile;
    if (!this.partyId || !this.party || !rtdb || !AuthSystem.isSignedIn()) return;
    if (nowMs - this.lastMemberSyncMs < PARTY_MEMBER_SYNC_MS) return;

    const rx = Math.round(profile.x / 10) * 10;
    const ry = Math.round(profile.y / 10) * 10;
    const rhp = Math.round(profile.hp);
    const rmp = Math.round(profile.mp);
    const hash = `${profile.mapId}|${rx}|${ry}|${rhp}|${Math.round(profile.maxHp)}|${rmp}|${Math.round(profile.maxMp)}|${profile.level}|${profile.name}|${profile.guildTag ?? ''}|${profile.guildColor ?? ''}`;
    if (hash === this.lastMemberHash) return;

    this.lastMemberSyncMs = nowMs;
    this.lastMemberHash = hash;
    const myUid = this.getMyUid();
    const existingJoined = this.party.members[myUid]?.joinedAt ?? nowMs;
    const payload = this.toMemberState(profile, existingJoined);
    void update(ref(rtdb, `parties/${this.partyId}/members/${myUid}`), payload).catch(() => {});
  }

  /** 發送隊伍專屬聊天（存於 `parties/{partyId}/chat`，保留最新 30 則） */
  sendPartyChatMessage(payload: {
    name: string;
    className: string;
    mapId: MapId;
    mapName: string;
    text: string;
  }): ChatMessage | null {
    const cleanText = payload.text.trim().slice(0, 120);
    if (!cleanText) return null;
    if (!this.partyId || !rtdb || !AuthSystem.isSignedIn()) return null;

    const now = Date.now();
    const chatRef = ref(rtdb, `parties/${this.partyId}/chat`);
    const newRef = push(chatRef);
    const msgData = {
      uid: this.getMyUid(),
      name: payload.name,
      className: payload.className,
      mapId: payload.mapId,
      mapName: payload.mapName,
      text: cleanText,
      channel: 'party' as const,
      timestamp: now,
    };
    void set(newRef, msgData).catch(() => {});

    if (this.partyChatKeys.length >= PARTY_CHAT_LIMIT) {
      const overflow = this.partyChatKeys.slice(0, this.partyChatKeys.length - PARTY_CHAT_LIMIT + 1);
      for (const oldKey of overflow) {
        void remove(ref(rtdb, `parties/${this.partyId}/chat/${oldKey}`)).catch(() => {});
      }
    }
    return { id: newRef.key ?? `${now}`, ...msgData };
  }

  // ==================== 組隊共闖無盡魔塔同步（towerSession） ====================

  async startPartyTowerSession(startFloor: number): Promise<{ ok: boolean; message: string; session?: PartyTowerSession }> {
    if (!this.party || !this.partyId || !rtdb) {
      return { ok: false, message: '目前不在小隊中。' };
    }
    if (!this.isLeader()) {
      return { ok: false, message: '請由隊長在試煉之塔傳送門發起「全隊挑戰」！' };
    }
    const now = Date.now();
    const session: PartyTowerSession = {
      active: true,
      nonce: `t_${now}_${Math.random().toString(36).slice(2, 6)}`,
      startFloor,
      floor: startFloor,
      partySize: Math.max(1, Object.keys(this.party.members).length),
      leaderUid: this.getMyUid(),
      status: 'running',
      updatedAt: now,
    };
    try {
      await set(ref(rtdb, `parties/${this.partyId}/towerSession`), session);
      return { ok: true, message: `🗼 全隊出發！挑戰無盡魔塔第 ${startFloor} 層！`, session };
    } catch {
      return { ok: false, message: '發起全隊魔塔挑戰失敗，請確認網路。' };
    }
  }

  markPartyTowerFloorCleared(clearedFloor: number): void {
    if (!this.party?.towerSession || !this.partyId || !rtdb || !this.isLeader()) return;
    const now = Date.now();
    void update(ref(rtdb, `parties/${this.partyId}/towerSession`), {
      status: 'clearing',
      clearedFloor,
      floorClearedNonce: `clr_${clearedFloor}_${now}`,
      updatedAt: now,
    }).catch(() => {});
  }

  advancePartyTowerFloor(nextFloor: number): void {
    if (!this.party?.towerSession || !this.partyId || !rtdb || !this.isLeader()) return;
    const now = Date.now();
    void update(ref(rtdb, `parties/${this.partyId}/towerSession`), {
      status: 'running',
      floor: nextFloor,
      partySize: Math.max(1, Object.keys(this.party.members).length),
      updatedAt: now,
    }).catch(() => {});
  }

  endPartyTowerSession(): void {
    if (!this.partyId || !rtdb || !this.isLeader()) return;
    void set(ref(rtdb, `parties/${this.partyId}/towerSession`), null).catch(() => {});
  }

  // ==================== 內部訂閱管理 ====================

  private subscribeToParty(partyId: string, myInitialMember: PartyMemberState): void {
    this.cleanupPartySubscription(true);
    if (!rtdb) return;

    this.partyId = partyId;
    this.joinedPartyFlag = true;
    this.lastMemberHash = '';
    this.lastTowerSessionSig = '';
    const myUid = this.getMyUid();

    // 每次連線／重連註冊 onDisconnect().remove()，確保斷線自動退隊不留殘影
    const connRef = ref(rtdb, '.info/connected');
    this.connUnsub = onValue(connRef, (snap) => {
      if (Boolean(snap.val()) && this.partyId === partyId && rtdb) {
        const memRef = ref(rtdb, `parties/${partyId}/members/${myUid}`);
        try {
          void onDisconnect(memRef).remove();
          const payload = this.latestProfile
            ? this.toMemberState(this.latestProfile, myInitialMember.joinedAt)
            : myInitialMember;
          void update(memRef, payload);
        } catch {
          // ignore transient offline error
        }
      }
    });

    const partyRef = ref(rtdb, `parties/${partyId}`);
    this.partyUnsub = onValue(
      partyRef,
      (snap) => {
        const val = snap.val() as PartyState | null;
        if (!val || !val.members || Object.keys(val.members).length === 0) {
          if (this.party?.code && rtdb) {
            void remove(ref(rtdb, `party_codes/${this.party.code}`)).catch(() => {});
          }
          this.cleanupPartySubscription(false);
          this.callbacks.onNotice('小隊已解散。', '#cbd5e1');
          return;
        }

        // 若我已被隊長踢出或從成員清單移除
        if (this.joinedPartyFlag && !val.members[myUid]) {
          this.cleanupPartySubscription(false);
          this.callbacks.onNotice('你已離開或被移出小隊。', '#fca5a5');
          return;
        }

        // 隊長斷線自動無縫移交給下一位在線成員（依 joinedAt / uid 排序決定唯一接任者避免競態）
        if (!val.members[val.leaderUid]) {
          const sorted = Object.values(val.members).sort(
            (a, b) => (a.joinedAt ?? 0) - (b.joinedAt ?? 0) || a.uid.localeCompare(b.uid),
          );
          if (sorted.length > 0 && sorted[0].uid === myUid && rtdb) {
            void update(ref(rtdb, `parties/${partyId}`), { leaderUid: myUid }).catch(() => {});
            this.callbacks.onNotice('👑 原隊長已離線，你已自動接任新隊長！', '#fde047');
          }
        }

        const prevLeader = this.party?.leaderUid;
        this.party = { ...val, id: partyId };
        this.callbacks.onPartyChange(this.party);

        if (prevLeader && prevLeader !== val.leaderUid && val.leaderUid === myUid) {
          this.callbacks.onNotice('👑 你現在是本小隊的隊長！', '#fde047');
        }

        const ts = val.towerSession ?? null;
        const tsSig = ts
          ? `${ts.nonce}|${ts.floor}|${ts.status}|${ts.floorClearedNonce ?? ''}|${ts.active ? 1 : 0}`
          : 'none';
        if (tsSig !== this.lastTowerSessionSig) {
          this.lastTowerSessionSig = tsSig;
          this.callbacks.onTowerSessionUpdate(ts);
        }
      },
      () => {},
    );

    // 訂閱隊伍專屬聊天頻道
    const chatQuery = query(ref(rtdb, `parties/${partyId}/chat`), limitToLast(PARTY_CHAT_LIMIT));
    this.partyChatUnsub = onValue(
      chatQuery,
      (snap) => {
        const list: ChatMessage[] = [];
        const keys: string[] = [];
        snap.forEach((child) => {
          const val = child.val() as Omit<ChatMessage, 'id'> | null;
          if (!val || !val.text) return;
          const id = child.key ?? `${val.timestamp}_${Math.random()}`;
          keys.push(id);
          list.push({ id, ...val, channel: 'party' });
        });
        list.sort((a, b) => a.timestamp - b.timestamp);

        let latestNew: ChatMessage | undefined;
        if (this.partyChatInitialized) {
          for (const msg of list) {
            if (!this.seenPartyChatIds.has(msg.id)) {
              latestNew = msg;
            }
          }
        }
        for (const msg of list) this.seenPartyChatIds.add(msg.id);
        this.partyChatInitialized = true;
        this.partyChatKeys = keys;
        this.partyChatMessages = list;
        this.callbacks.onPartyChatMessages(list, latestNew);
      },
      () => {},
    );
  }

  private startInviteListener(): void {
    this.stopInviteListener();
    if (!rtdb || !AuthSystem.isSignedIn()) return;
    const myUid = this.getMyUid();
    const invRef = ref(rtdb, `party_invites/${myUid}`);
    this.inviteUnsub = onValue(
      invRef,
      (snap) => {
        const raw = (snap.val() as Record<string, PartyInvite> | null) ?? {};
        const now = Date.now();
        const valid: PartyInvite[] = [];
        for (const [key, inv] of Object.entries(raw)) {
          if (!inv || !inv.partyId) continue;
          if (now - (inv.createdAt ?? 0) > INVITE_TTL_MS + 15000) {
            this.clearInviteOnServer(key);
            continue;
          }
          if (inv.partyId === this.partyId) {
            this.clearInviteOnServer(key);
            continue;
          }
          valid.push({ ...inv, id: key });
        }
        valid.sort((a, b) => b.createdAt - a.createdAt);
        const newest = valid[0] ?? null;
        if (newest && newest.id !== this.incomingInvite?.id) {
          this.setIncomingInvite(newest);
        } else if (!newest && this.incomingInvite) {
          this.setIncomingInvite(null);
        }
      },
      () => {},
    );
  }

  private stopInviteListener(): void {
    if (this.inviteUnsub) {
      this.inviteUnsub();
      this.inviteUnsub = null;
    }
  }

  private setIncomingInvite(invite: PartyInvite | null): void {
    if (this.inviteDismissTimer !== null) {
      window.clearTimeout(this.inviteDismissTimer);
      this.inviteDismissTimer = null;
    }
    this.incomingInvite = invite;
    this.callbacks.onInviteChange(invite);

    if (invite) {
      this.inviteDismissTimer = window.setTimeout(() => {
        this.inviteDismissTimer = null;
        if (this.incomingInvite?.id === invite.id) {
          this.clearInviteOnServer(invite.id);
          this.incomingInvite = null;
          this.callbacks.onInviteChange(null);
        }
      }, INVITE_TTL_MS);
    }
  }

  private cleanupPartySubscription(silent: boolean): void {
    if (this.connUnsub) {
      this.connUnsub();
      this.connUnsub = null;
    }
    if (this.partyUnsub) {
      this.partyUnsub();
      this.partyUnsub = null;
    }
    if (this.partyChatUnsub) {
      this.partyChatUnsub();
      this.partyChatUnsub = null;
    }
    this.party = null;
    this.partyId = null;
    this.joinedPartyFlag = false;
    this.lastMemberHash = '';
    this.lastTowerSessionSig = '';
    this.partyChatMessages = [];
    this.partyChatKeys = [];
    this.seenPartyChatIds.clear();
    this.partyChatInitialized = false;
    if (!silent) {
      this.callbacks.onPartyChange(null);
      this.callbacks.onPartyChatMessages([]);
    }
  }

  dispose(): void {
    void this.leaveParty(true);
    this.stopInviteListener();
    this.setIncomingInvite(null);
    if (this.authUnsub) {
      this.authUnsub();
      this.authUnsub = null;
    }
  }
}
