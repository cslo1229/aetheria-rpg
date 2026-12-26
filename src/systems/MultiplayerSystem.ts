import {
  DataSnapshot,
  limitToLast,
  onChildAdded,
  onChildChanged,
  onChildRemoved,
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
  MapId,
  MultiplayerStatusSnapshot,
  NetworkDamageEvent,
  NetworkKillEvent,
  NetworkMonsterState,
  NetworkPlayerState,
  NetworkSupportEvent,
  NetworkVfxEvent,
  OnlinePresencePlayer,
} from '../types/game';
import { AuthSystem } from './AuthSystem';

export interface MultiplayerCallbacks {
  onRemotePlayersChange: (players: Record<string, NetworkPlayerState>) => void;
  onRemoteMonstersChange: (monsters: Record<string, NetworkMonsterState>) => void;
  onDamageQueueEvent: (evt: NetworkDamageEvent) => void;
  onKillEvent: (evt: NetworkKillEvent) => void;
  onVfxEvent: (evt: NetworkVfxEvent) => void;
  onSupportEvent: (evt: NetworkSupportEvent) => void;
  onChatMessages: (messages: ChatMessage[], latestNew?: ChatMessage) => void;
  onStatusChange: (status: MultiplayerStatusSnapshot) => void;
}

const MAX_CHAT_HISTORY = 30;
const PLAYER_SYNC_INTERVAL_MS = 100;
const MONSTER_SYNC_INTERVAL_MS = 150;

/**
 * Firebase Realtime Database 即時多人同圖與共鬥系統（MultiplayerSystem）：
 * - 自動分圖入房：`rooms/{mapId}/players/{uid}`，支援 `onDisconnect().remove()` 防斷線殘影
 * - 全服輕量在線名單：`presence/{uid}`（僅以 child_added/changed/removed 增量同步，零輪詢）
 * - 100ms 玩家節流同步（含髒值比對）＋ 150ms 房主怪物狀態節流同步（保護 Spark 免費額度）
 * - 自動最小 uid 房主選舉（Host Election），原 Host 離開時無縫接管不重置 Boss 血量
 * - 優雅降級：未設定 Firebase、訪客離線或網路斷線時自動以單機模式零報錯運行
 */
export class MultiplayerSystem {
  private currentRoomKey: string | null = null;
  private forcedHostUid: string | null = null;
  private roomUnsubs: Unsubscribe[] = [];
  private presenceUnsubs: Unsubscribe[] = [];
  private connUnsub: Unsubscribe | null = null;
  private chatUnsub: Unsubscribe | null = null;
  private authUnsub: (() => void) | null = null;

  private connectedToRtdb = false;
  private hostUid: string | null = null;
  private onlineCount = 1;
  private joinTimestamp = 0;

  private onlinePlayersMap = new Map<string, OnlinePresencePlayer>();
  private latestPresence: Omit<OnlinePresencePlayer, 'uid' | 'updatedAt'> | null = null;
  private lastPresenceHash = '';

  private lastPlayerSyncMs = 0;
  private lastPlayerPayload: NetworkPlayerState | null = null;
  private lastMonsterSyncMs = 0;
  private lastMonsterHash = new Map<string, string>();
  private latestLocalState: NetworkPlayerState | null = null;

  private chatMessages: ChatMessage[] = [];
  private chatKeys: string[] = [];
  private seenChatIds = new Set<string>();
  private chatInitialized = false;
  private cleanupTimers = new Set<number>();

  constructor(private readonly callbacks: MultiplayerCallbacks) {
    this.authUnsub = AuthSystem.subscribe(() => {
      if (this.currentRoomKey && this.latestLocalState) {
        if (this.canGoOnline()) {
          this.connectRoom(this.currentRoomKey, this.latestLocalState);
        } else {
          this.disconnectAll(false);
          this.emitStatus();
        }
      } else {
        this.emitStatus();
      }
    });
  }

  canGoOnline(): boolean {
    return Boolean(isRealtimeDbAvailable && rtdb && AuthSystem.isSignedIn());
  }

  getMyUid(): string {
    return AuthSystem.getUser()?.uid ?? 'local_guest';
  }

  isOnline(): boolean {
    return this.canGoOnline() && this.connectedToRtdb && this.currentRoomKey !== null;
  }

  getCurrentRoomKey(): string | null {
    return this.currentRoomKey;
  }

  setForcedHostUid(uid: string | null): void {
    this.forcedHostUid = uid;
    this.emitStatus();
  }

  /** 單機離線或自己為指定房主（如小隊隊長）或字典序最小 UID 時即為房主（負責模擬怪物 AI） */
  isHost(): boolean {
    if (!this.isOnline()) return true;
    if (this.forcedHostUid) {
      return this.forcedHostUid === this.getMyUid();
    }
    return !this.hostUid || this.hostUid === this.getMyUid();
  }

  getGlobalOnlineCount(): number {
    if (!this.canGoOnline() || !this.connectedToRtdb) return 1;
    return Math.max(1, this.onlineCount, this.onlinePlayersMap.size);
  }

  getOnlinePlayers(): OnlinePresencePlayer[] {
    if (!this.canGoOnline() || !this.connectedToRtdb) {
      if (!this.latestPresence) return [];
      return [
        {
          ...this.latestPresence,
          uid: this.getMyUid(),
          updatedAt: Date.now(),
        },
      ];
    }
    const myUid = this.getMyUid();
    return Array.from(this.onlinePlayersMap.values()).sort((a, b) => {
      if (a.uid === myUid) return -1;
      if (b.uid === myUid) return 1;
      if (b.level !== a.level) return b.level - a.level;
      return a.name.localeCompare(b.name);
    });
  }

  /** 僅於名稱／公會／職業／二轉／等級／地圖／魔塔層數變更時寫入 presence/{uid}，節省免費額度 */
  syncLocalPresence(info: Omit<OnlinePresencePlayer, 'uid' | 'updatedAt'>, force = false): void {
    this.latestPresence = { ...info };
    const hash = `${info.name}|${info.guildTag ?? ''}|${info.guildColor ?? ''}|${info.classId}|${info.advancedClassId ?? ''}|${info.level}|${info.mapId}|${info.mapName}|${info.towerFloor ?? ''}`;
    if (!force && hash === this.lastPresenceHash) return;
    this.lastPresenceHash = hash;

    if (!this.canGoOnline() || !this.connectedToRtdb || !rtdb) return;
    const myUid = this.getMyUid();
    const payload: OnlinePresencePlayer = {
      ...info,
      uid: myUid,
      advancedClassId: info.advancedClassId ?? null,
      guildTag: info.guildTag ?? null,
      guildColor: info.guildColor ?? null,
      towerFloor: info.towerFloor ?? null,
      updatedAt: Date.now(),
    };
    this.onlinePlayersMap.set(myUid, payload);
    void set(ref(rtdb, `presence/${myUid}`), payload).catch(() => {});
  }

  getStatusSnapshot(): MultiplayerStatusSnapshot {
    if (!this.canGoOnline()) {
      return {
        online: false,
        isHost: true,
        playerCount: 1,
        globalOnlineCount: 1,
        modeLabel: '離線模式（1 人）',
      };
    }
    if (!this.connectedToRtdb) {
      return {
        online: false,
        isHost: true,
        playerCount: 1,
        globalOnlineCount: 1,
        modeLabel: '連線中...',
      };
    }
    const isTowerRoom = Boolean(this.currentRoomKey?.startsWith('tower_'));
    const prefix = isTowerRoom ? '魔塔共鬥' : '同圖';
    const roomCount = Math.max(1, this.onlineCount);
    return {
      online: true,
      isHost: this.isHost(),
      playerCount: roomCount,
      globalOnlineCount: this.getGlobalOnlineCount(),
      modeLabel: this.isHost()
        ? `${prefix} ${roomCount} 人 · 房主`
        : `${prefix} ${roomCount} 人 · 連線`,
    };
  }

  private emitStatus(): void {
    this.callbacks.onStatusChange(this.getStatusSnapshot());
  }

  /** 進入或切換至指定地圖房間 */
  joinMap(mapId: MapId, localState: NetworkPlayerState): void {
    this.joinRoom(mapId, localState, null);
  }

  /** 進入任意房間鍵（野外地圖 `dawn_town` 或小隊魔塔 `tower_{partyId}`） */
  joinRoom(roomKey: string, localState: NetworkPlayerState, forcedHostUid: string | null = null): void {
    this.latestLocalState = { ...localState, uid: this.getMyUid() };
    this.currentRoomKey = roomKey;
    this.forcedHostUid = forcedHostUid;
    this.lastPlayerPayload = null;
    this.lastMonsterHash.clear();

    if (!this.canGoOnline()) {
      this.leaveRoomOnly();
      this.callbacks.onRemotePlayersChange({});
      this.emitStatus();
      return;
    }

    this.connectRoom(roomKey, this.latestLocalState);
  }

  private parsePresenceSnap(snap: DataSnapshot): OnlinePresencePlayer | null {
    const raw = snap.val() as Partial<OnlinePresencePlayer> | null;
    const uid = snap.key ?? raw?.uid;
    if (!raw || !uid || typeof raw.name !== 'string') return null;
    return {
      uid,
      name: raw.name.slice(0, 18) || '冒險者',
      guildTag: typeof raw.guildTag === 'string' && raw.guildTag.trim() ? raw.guildTag.trim().slice(0, 4) : null,
      guildColor: typeof raw.guildColor === 'string' ? raw.guildColor : null,
      classId: (raw.classId as ClassId) ?? 'warrior',
      advancedClassId: (raw.advancedClassId as import('../types/game').AdvancedClassId | null) ?? null,
      level: Math.max(1, Math.floor(Number(raw.level) || 1)),
      mapId: (raw.mapId as MapId) ?? 'dawn_town',
      mapName: typeof raw.mapName === 'string' && raw.mapName.trim() ? raw.mapName : '晨光鎮',
      towerFloor: typeof raw.towerFloor === 'number' && raw.towerFloor > 0 ? Math.floor(raw.towerFloor) : null,
      updatedAt: Number(raw.updatedAt) || 0,
    };
  }

  private ensurePresenceSubscription(): void {
    if (this.presenceUnsubs.length > 0 || !rtdb || !AuthSystem.isSignedIn()) return;
    const presRef = ref(rtdb, 'presence');

    const handleUpsert = (snap: DataSnapshot) => {
      const parsed = this.parsePresenceSnap(snap);
      if (!parsed) return;
      this.onlinePlayersMap.set(parsed.uid, parsed);
      this.emitStatus();
    };
    const handleRemove = (snap: DataSnapshot) => {
      if (!snap.key) return;
      if (this.onlinePlayersMap.delete(snap.key)) {
        this.emitStatus();
      }
    };

    this.presenceUnsubs.push(
      onChildAdded(presRef, handleUpsert, () => {}),
      onChildChanged(presRef, handleUpsert, () => {}),
      onChildRemoved(presRef, handleRemove, () => {}),
    );
  }

  private connectRoom(roomKey: string, localState: NetworkPlayerState): void {
    if (!rtdb || !AuthSystem.isSignedIn()) return;

    this.leaveRoomOnly();
    const myUid = this.getMyUid();
    this.joinTimestamp = Date.now() - 1200;
    this.latestLocalState = { ...localState, uid: myUid };

    // 監聽全域聊天室與全服在線名單（跨地圖常駐，僅訂閱一次）
    this.ensureChatSubscription();
    this.ensurePresenceSubscription();

    // 監聽 RTDB 連線狀態並於每次連線／重連時自動註冊 onDisconnect().remove()
    const connRef = ref(rtdb, '.info/connected');
    this.connUnsub = onValue(connRef, (snap) => {
      const isConn = Boolean(snap.val());
      this.connectedToRtdb = isConn;
      if (isConn && this.currentRoomKey === roomKey && rtdb) {
        const playerRef = ref(rtdb, `rooms/${roomKey}/players/${myUid}`);
        const presRef = ref(rtdb, `presence/${myUid}`);
        try {
          void onDisconnect(playerRef).remove();
          void onDisconnect(presRef).remove();
          const payload: NetworkPlayerState = {
            ...(this.latestLocalState ?? localState),
            uid: myUid,
            updatedAt: Date.now(),
          };
          void set(playerRef, payload);
          this.lastPlayerPayload = payload;
          if (this.latestPresence) {
            this.syncLocalPresence(this.latestPresence, true);
          }
        } catch {
          // ignore transient offline write failure
        }
      }
      this.emitStatus();
    });

    // 1. 監聽同圖在線玩家與自動房主選舉
    const playersRef = ref(rtdb, `rooms/${roomKey}/players`);
    const unsubPlayers = onValue(
      playersRef,
      (snap) => {
        const raw = (snap.val() as Record<string, NetworkPlayerState> | null) ?? {};
        const uids = Object.keys(raw).sort();
        this.onlineCount = Math.max(1, uids.length);
        if (this.forcedHostUid && raw[this.forcedHostUid]) {
          this.hostUid = this.forcedHostUid;
        } else {
          this.hostUid = uids.length > 0 ? uids[0] : myUid;
        }

        const remotes: Record<string, NetworkPlayerState> = {};
        for (const [uid, p] of Object.entries(raw)) {
          if (uid === myUid || !p) continue;
          remotes[uid] = { ...p, uid };
        }
        this.callbacks.onRemotePlayersChange(remotes);
        this.emitStatus();
      },
      () => {
        // 權限或網路錯誤時優雅降級
        this.connectedToRtdb = false;
        this.callbacks.onRemotePlayersChange({});
        this.emitStatus();
      },
    );
    this.roomUnsubs.push(unsubPlayers);

    // 2. 監聽房主同步的怪物／Boss 狀態
    const monstersRef = ref(rtdb, `rooms/${roomKey}/monsters`);
    const unsubMonsters = onValue(
      monstersRef,
      (snap) => {
        if (this.isHost()) return;
        const raw = (snap.val() as Record<string, NetworkMonsterState> | null) ?? {};
        this.callbacks.onRemoteMonstersChange(raw);
      },
      () => {
        // ignore read error
      },
    );
    this.roomUnsubs.push(unsubMonsters);

    // 3. 監聽非房主玩家的命中傷害事件（僅由房主統一結算並清除佇列）
    const dmgRef = ref(rtdb, `rooms/${roomKey}/damage_queue`);
    const unsubDmg = onChildAdded(
      dmgRef,
      (snap: DataSnapshot) => {
        const val = snap.val() as NetworkDamageEvent | null;
        if (!val) return;
        if (!this.isHost()) return;
        if (val.timestamp && val.timestamp < this.joinTimestamp - 4000) {
          void remove(snap.ref).catch(() => {});
          return;
        }
        this.callbacks.onDamageQueueEvent(val);
        void remove(snap.ref).catch(() => {});
      },
      () => {},
    );
    this.roomUnsubs.push(unsubDmg);

    // 4. 監聽共鬥擊殺公平獎勵廣播
    const killRef = ref(rtdb, `rooms/${roomKey}/kill_events`);
    const unsubKill = onChildAdded(
      killRef,
      (snap: DataSnapshot) => {
        const val = snap.val() as NetworkKillEvent | null;
        if (!val || (val.timestamp && val.timestamp < this.joinTimestamp)) return;
        this.callbacks.onKillEvent(val);
      },
      () => {},
    );
    this.roomUnsubs.push(unsubKill);

    // 5. 監聽同圖遠端技能特效廣播
    const vfxRef = ref(rtdb, `rooms/${roomKey}/vfx_events`);
    const unsubVfx = onChildAdded(
      vfxRef,
      (snap: DataSnapshot) => {
        const val = snap.val() as NetworkVfxEvent | null;
        if (!val || val.uid === myUid) return;
        if (val.timestamp && val.timestamp < this.joinTimestamp) return;
        this.callbacks.onVfxEvent(val);
      },
      () => {},
    );
    this.roomUnsubs.push(unsubVfx);

    // 6. 監聽祭司／戰士團隊輔助廣播
    const supRef = ref(rtdb, `rooms/${roomKey}/support_events`);
    const unsubSup = onChildAdded(
      supRef,
      (snap: DataSnapshot) => {
        const val = snap.val() as NetworkSupportEvent | null;
        if (!val || val.uid === myUid) return;
        if (val.timestamp && val.timestamp < this.joinTimestamp) return;
        this.callbacks.onSupportEvent(val);
      },
      () => {},
    );
    this.roomUnsubs.push(unsubSup);
  }

  private ensureChatSubscription(): void {
    if (this.chatUnsub || !rtdb || !AuthSystem.isSignedIn()) return;
    const chatQuery = query(ref(rtdb, 'rooms/global_chat'), limitToLast(MAX_CHAT_HISTORY));
    this.chatUnsub = onValue(
      chatQuery,
      (snap) => {
        const list: ChatMessage[] = [];
        const keys: string[] = [];
        snap.forEach((child) => {
          const val = child.val() as Omit<ChatMessage, 'id'> | null;
          if (!val || !val.text) return;
          const id = child.key ?? `${val.timestamp}_${Math.random()}`;
          keys.push(id);
          list.push({ id, ...val, channel: 'world' });
        });
        list.sort((a, b) => a.timestamp - b.timestamp);

        let latestNew: ChatMessage | undefined;
        if (this.chatInitialized) {
          for (const msg of list) {
            if (!this.seenChatIds.has(msg.id)) {
              latestNew = msg;
            }
          }
        }
        for (const msg of list) this.seenChatIds.add(msg.id);
        this.chatInitialized = true;
        this.chatKeys = keys;
        this.chatMessages = list;
        this.callbacks.onChatMessages(list, latestNew);
      },
      () => {},
    );
  }

  /** 100ms 節流＋髒值比對同步本機玩家座標與裝備外觀 */
  syncLocalPlayer(
    state: Omit<NetworkPlayerState, 'uid' | 'updatedAt'>,
    nowMs: number,
    force = false,
  ): void {
    const myUid = this.getMyUid();
    const fullState: NetworkPlayerState = {
      ...state,
      guildName: state.guildName ?? '',
      guildTag: state.guildTag ?? '',
      guildColor: state.guildColor ?? '',
      uid: myUid,
      updatedAt: nowMs,
    };
    this.latestLocalState = fullState;

    if (!this.isOnline() || !rtdb || !this.currentRoomKey) return;
    if (!force && nowMs - this.lastPlayerSyncMs < PLAYER_SYNC_INTERVAL_MS) return;

    const prev = this.lastPlayerPayload;
    if (!force && prev) {
      const moved = Math.hypot(fullState.x - prev.x, fullState.y - prev.y) > 2;
      const turned = Math.abs(fullState.rotY - prev.rotY) > 0.08;
      const gearChanged =
        fullState.equippedGear.helm !== prev.equippedGear.helm ||
        fullState.equippedGear.armor !== prev.equippedGear.armor ||
        fullState.equippedGear.accessory !== prev.equippedGear.accessory;
      const changed =
        moved ||
        turned ||
        gearChanged ||
        fullState.isMoving !== prev.isMoving ||
        fullState.hp !== prev.hp ||
        fullState.maxHp !== prev.maxHp ||
        fullState.mp !== prev.mp ||
        fullState.maxMp !== prev.maxMp ||
        fullState.level !== prev.level ||
        fullState.name !== prev.name ||
        fullState.advancedClassId !== prev.advancedClassId ||
        fullState.guildName !== prev.guildName ||
        fullState.guildTag !== prev.guildTag ||
        fullState.guildColor !== prev.guildColor;
      if (!changed) return;
    }

    this.lastPlayerSyncMs = nowMs;
    this.lastPlayerPayload = {
      ...fullState,
      equippedGear: { ...fullState.equippedGear },
    };

    const playerRef = ref(rtdb, `rooms/${this.currentRoomKey}/players/${myUid}`);
    void update(playerRef, fullState).catch(() => {});
  }

  /** 房主切換魔塔層數前重置房間怪物節點，避免殘留上一層怪物資料 */
  resetRoomMonsters(): void {
    this.lastMonsterHash.clear();
    if (!this.isOnline() || !this.isHost() || !rtdb || !this.currentRoomKey) return;
    void remove(ref(rtdb, `rooms/${this.currentRoomKey}/monsters`)).catch(() => {});
  }

  /** 房主 150ms 節流同步該地圖有變動的怪物／Boss 狀態 */
  syncHostMonsters(monsters: NetworkMonsterState[], nowMs: number): void {
    if (!this.isOnline() || !this.isHost() || !rtdb || !this.currentRoomKey) return;
    if (nowMs - this.lastMonsterSyncMs < MONSTER_SYNC_INTERVAL_MS) return;
    this.lastMonsterSyncMs = nowMs;

    const patch: Record<string, NetworkMonsterState> = {};
    let hasChanges = false;

    for (const m of monsters) {
      const rx = Math.round(m.x);
      const ry = Math.round(m.y);
      const rhp = Math.round(m.hp);
      const rAngle = Math.round(m.facingAngle * 20) / 20;
      const hash = `${rx}|${ry}|${rhp}|${m.state}|${m.alive ? 1 : 0}|${rAngle}|${m.statuses.join(',')}|${m.castingLabel ?? ''}|${m.castSeq}`;
      if (this.lastMonsterHash.get(m.id) !== hash) {
        this.lastMonsterHash.set(m.id, hash);
        patch[m.id] = {
          ...m,
          x: rx,
          y: ry,
          hp: rhp,
          facingAngle: rAngle,
          updatedAt: nowMs,
        };
        hasChanges = true;
      }
    }

    if (!hasChanges) return;
    const monstersRef = ref(rtdb, `rooms/${this.currentRoomKey}/monsters`);
    void update(monstersRef, patch).catch(() => {});
  }

  /** 遞迴移除物件中的 undefined 欄位，避免 Firebase RTDB set()/update() 同步拋錯中斷後續結算 */
  private stripUndefinedDeep<T>(value: T): T {
    if (Array.isArray(value)) {
      return value.map((item) => this.stripUndefinedDeep(item)).filter((item) => item !== undefined) as unknown as T;
    }
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (v === undefined) continue;
        out[k] = this.stripUndefinedDeep(v);
      }
      return out as T;
    }
    return value;
  }

  /** 非房主玩家發送命中傷害事件至房主佇列 */
  sendDamageEvent(evt: Omit<NetworkDamageEvent, 'attackerUid' | 'timestamp'>): void {
    if (!this.isOnline() || !rtdb || !this.currentRoomKey) return;
    try {
      const dmgRef = ref(rtdb, `rooms/${this.currentRoomKey}/damage_queue`);
      const payload = this.stripUndefinedDeep<NetworkDamageEvent>({
        ...evt,
        attackerUid: this.getMyUid(),
        timestamp: Date.now(),
      });
      const newRef = push(dmgRef);
      void set(newRef, payload).catch(() => {});
      this.scheduleRefCleanup(newRef, 5000);
    } catch {
      // ignore transient RTDB write error
    }
  }

  /** 房主廣播怪物死亡與 15 秒內所有參戰玩家清單（公平獨立獎勵，不搶裝） */
  broadcastKillEvent(evt: Omit<NetworkKillEvent, 'timestamp'>): void {
    if (!this.isOnline() || !rtdb || !this.currentRoomKey) return;
    try {
      const killRef = ref(rtdb, `rooms/${this.currentRoomKey}/kill_events`);
      const payload = this.stripUndefinedDeep({ ...evt, timestamp: Date.now() });
      const newRef = push(killRef);
      void set(newRef, payload).catch(() => {});
      this.scheduleRefCleanup(newRef, 4000);
    } catch {
      // ignore transient RTDB write error
    }
  }

  /** 廣播普攻或 25 招技能的 3D 視覺特效給同圖玩家 */
  broadcastVfxEvent(evt: Omit<NetworkVfxEvent, 'uid' | 'timestamp'>): void {
    if (!this.isOnline() || !rtdb || !this.currentRoomKey) return;
    try {
      const vfxRef = ref(rtdb, `rooms/${this.currentRoomKey}/vfx_events`);
      const payload = this.stripUndefinedDeep({
        ...evt,
        uid: this.getMyUid(),
        timestamp: Date.now(),
      });
      const newRef = push(vfxRef);
      void set(newRef, payload).catch(() => {});
      this.scheduleRefCleanup(newRef, 3200);
    } catch {
      // ignore transient RTDB write error
    }
  }

  /** 祭司／戰士廣播團隊輔助事件 */
  broadcastSupportEvent(evt: Omit<NetworkSupportEvent, 'uid' | 'timestamp'>): void {
    if (!this.isOnline() || !rtdb || !this.currentRoomKey) return;
    try {
      const supRef = ref(rtdb, `rooms/${this.currentRoomKey}/support_events`);
      const payload = this.stripUndefinedDeep({
        ...evt,
        uid: this.getMyUid(),
        timestamp: Date.now(),
      });
      const newRef = push(supRef);
      void set(newRef, payload).catch(() => {});
      this.scheduleRefCleanup(newRef, 3200);
    } catch {
      // ignore transient RTDB write error
    }
  }

  /** 發送世界聊天訊息（連線寫入 `rooms/global_chat` 保留最新 30 則；離線本機即時顯示與氣泡預覽） */
  sendChatMessage(payload: {
    name: string;
    className: string;
    mapId: MapId;
    mapName: string;
    text: string;
  }): ChatMessage | null {
    const cleanText = payload.text.trim().slice(0, 120);
    if (!cleanText) return null;

    const myUid = this.getMyUid();
    const now = Date.now();

    if (this.canGoOnline() && rtdb && this.connectedToRtdb) {
      const chatRef = ref(rtdb, 'rooms/global_chat');
      const newRef = push(chatRef);
      const msgData = {
        uid: myUid,
        name: payload.name,
        className: payload.className,
        mapId: payload.mapId,
        mapName: payload.mapName,
        text: cleanText,
        channel: 'world' as const,
        timestamp: now,
      };
      void set(newRef, msgData).catch(() => {});

      // 自動修剪保留最新 30 則，避免聊天紀錄無限膨脹
      if (this.chatKeys.length >= MAX_CHAT_HISTORY) {
        const overflow = this.chatKeys.slice(0, this.chatKeys.length - MAX_CHAT_HISTORY + 1);
        for (const oldKey of overflow) {
          void remove(ref(rtdb, `rooms/global_chat/${oldKey}`)).catch(() => {});
        }
      }
      return { id: newRef.key ?? `${now}`, ...msgData };
    }

    // 單機離線優雅降級：仍可在本機聊天窗與頭頂對話氣泡完整體驗
    const localMsg: ChatMessage = {
      id: `local_${now}_${Math.random().toString(36).slice(2, 6)}`,
      uid: myUid,
      name: payload.name,
      className: payload.className,
      mapId: payload.mapId,
      mapName: payload.mapName,
      text: cleanText,
      channel: 'world',
      timestamp: now,
      isLocalOffline: true,
    };
    this.chatMessages = [...this.chatMessages, localMsg].slice(-MAX_CHAT_HISTORY);
    this.callbacks.onChatMessages(this.chatMessages, localMsg);
    return localMsg;
  }

  getChatHistory(): ChatMessage[] {
    return this.chatMessages;
  }

  /** 僅於本機聊天視窗插入一行系統賀訊（不寫入 RTDB，避免浪費額度） */
  pushLocalSystemMessage(text: string, mapId: MapId, mapName: string): void {
    const cleanText = text.trim();
    if (!cleanText) return;
    const now = Date.now();
    const sysMsg: ChatMessage = {
      id: `sys_${now}_${Math.random().toString(36).slice(2, 6)}`,
      uid: 'system',
      name: '系統',
      className: '賀訊',
      mapId,
      mapName,
      text: cleanText,
      channel: 'world',
      timestamp: now,
      isLocalOffline: false,
    };
    this.chatMessages = [...this.chatMessages, sysMsg].slice(-MAX_CHAT_HISTORY);
    this.callbacks.onChatMessages(this.chatMessages, sysMsg);
  }

  private scheduleRefCleanup(targetRef: ReturnType<typeof push>, delayMs: number): void {
    const timer = window.setTimeout(() => {
      this.cleanupTimers.delete(timer);
      void remove(targetRef).catch(() => {});
    }, delayMs);
    this.cleanupTimers.add(timer);
  }

  private leaveRoomOnly(): void {
    const prevRoom = this.currentRoomKey;
    if (this.connUnsub) {
      this.connUnsub();
      this.connUnsub = null;
    }
    for (const unsub of this.roomUnsubs) {
      unsub();
    }
    this.roomUnsubs = [];

    if (prevRoom && rtdb && AuthSystem.isSignedIn()) {
      const myUid = this.getMyUid();
      const playerRef = ref(rtdb, `rooms/${prevRoom}/players/${myUid}`);
      void remove(playerRef).catch(() => {});
    }
    this.hostUid = null;
    this.onlineCount = 1;
    this.lastMonsterHash.clear();
  }

  /** 離開野外同圖房間（用於單人魔塔／試煉關卡），但保留全服在線節點 presence/{uid} 與聊天訂閱 */
  leaveRoomKeepPresence(): void {
    this.leaveRoomOnly();
    this.currentRoomKey = null;
    this.forcedHostUid = null;
    this.latestLocalState = null;
    this.callbacks.onRemotePlayersChange({});

    if (this.canGoOnline() && rtdb) {
      this.ensureChatSubscription();
      this.ensurePresenceSubscription();
      const myUid = this.getMyUid();
      const connRef = ref(rtdb, '.info/connected');
      this.connUnsub = onValue(connRef, (snap) => {
        const isConn = Boolean(snap.val());
        this.connectedToRtdb = isConn;
        if (isConn && this.currentRoomKey === null && rtdb) {
          const presRef = ref(rtdb, `presence/${myUid}`);
          try {
            void onDisconnect(presRef).remove();
            if (this.latestPresence) {
              this.syncLocalPresence(this.latestPresence, true);
            }
          } catch {
            // ignore transient offline write failure
          }
        }
        this.emitStatus();
      });
    }
    this.emitStatus();
  }

  disconnectAll(clearMap = true): void {
    this.leaveRoomOnly();
    if (this.chatUnsub) {
      this.chatUnsub();
      this.chatUnsub = null;
    }
    for (const unsub of this.presenceUnsubs) {
      unsub();
    }
    this.presenceUnsubs = [];
    if (rtdb && AuthSystem.isSignedIn()) {
      void remove(ref(rtdb, `presence/${this.getMyUid()}`)).catch(() => {});
    }
    this.onlinePlayersMap.clear();
    this.lastPresenceHash = '';
    this.connectedToRtdb = false;
    this.chatInitialized = false;
    if (clearMap) {
      this.currentRoomKey = null;
      this.forcedHostUid = null;
      this.latestLocalState = null;
      this.latestPresence = null;
    }
    this.callbacks.onRemotePlayersChange({});
    this.emitStatus();
  }

  dispose(): void {
    this.disconnectAll(true);
    if (this.authUnsub) {
      this.authUnsub();
      this.authUnsub = null;
    }
    for (const timer of this.cleanupTimers) {
      window.clearTimeout(timer);
    }
    this.cleanupTimers.clear();
  }
}
