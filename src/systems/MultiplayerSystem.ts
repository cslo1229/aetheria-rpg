import {
  DataSnapshot,
  limitToLast,
  onChildAdded,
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
  MapId,
  MultiplayerStatusSnapshot,
  NetworkDamageEvent,
  NetworkKillEvent,
  NetworkMonsterState,
  NetworkPlayerState,
  NetworkSupportEvent,
  NetworkVfxEvent,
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
 * - 100ms 玩家節流同步（含髒值比對）＋ 150ms 房主怪物狀態節流同步（保護 Spark 免費額度）
 * - 自動最小 uid 房主選舉（Host Election），原 Host 離開時無縫接管不重置 Boss 血量
 * - 優雅降級：未設定 Firebase、訪客離線或網路斷線時自動以單機模式零報錯運行
 */
export class MultiplayerSystem {
  private currentMapId: MapId | null = null;
  private roomUnsubs: Unsubscribe[] = [];
  private connUnsub: Unsubscribe | null = null;
  private chatUnsub: Unsubscribe | null = null;
  private authUnsub: (() => void) | null = null;

  private connectedToRtdb = false;
  private hostUid: string | null = null;
  private onlineCount = 1;
  private joinTimestamp = 0;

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
      if (this.currentMapId && this.latestLocalState) {
        if (this.canGoOnline()) {
          this.connectRoom(this.currentMapId, this.latestLocalState);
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
    return this.canGoOnline() && this.connectedToRtdb && this.currentMapId !== null;
  }

  /** 單機離線或自己為同圖字典序最小 UID 時即為房主（負責模擬怪物 AI） */
  isHost(): boolean {
    if (!this.isOnline()) return true;
    return !this.hostUid || this.hostUid === this.getMyUid();
  }

  getStatusSnapshot(): MultiplayerStatusSnapshot {
    if (!this.canGoOnline()) {
      return {
        online: false,
        isHost: true,
        playerCount: 1,
        modeLabel: '單機模式',
      };
    }
    if (!this.connectedToRtdb) {
      return {
        online: false,
        isHost: true,
        playerCount: 1,
        modeLabel: '連線中...',
      };
    }
    return {
      online: true,
      isHost: this.isHost(),
      playerCount: Math.max(1, this.onlineCount),
      modeLabel: this.isHost()
        ? `同圖 ${Math.max(1, this.onlineCount)} 人 · 房主`
        : `同圖 ${Math.max(1, this.onlineCount)} 人 · 連線`,
    };
  }

  private emitStatus(): void {
    this.callbacks.onStatusChange(this.getStatusSnapshot());
  }

  /** 進入或切換至指定地圖房間 */
  joinMap(mapId: MapId, localState: NetworkPlayerState): void {
    this.latestLocalState = { ...localState, uid: this.getMyUid() };
    this.currentMapId = mapId;
    this.lastPlayerPayload = null;
    this.lastMonsterHash.clear();

    if (!this.canGoOnline()) {
      this.leaveRoomOnly();
      this.callbacks.onRemotePlayersChange({});
      this.emitStatus();
      return;
    }

    this.connectRoom(mapId, this.latestLocalState);
  }

  private connectRoom(mapId: MapId, localState: NetworkPlayerState): void {
    if (!rtdb || !AuthSystem.isSignedIn()) return;

    this.leaveRoomOnly();
    const myUid = this.getMyUid();
    this.joinTimestamp = Date.now() - 1200;
    this.latestLocalState = { ...localState, uid: myUid };

    // 監聽全域聊天室（跨地圖常駐，僅訂閱一次）
    this.ensureChatSubscription();

    // 監聽 RTDB 連線狀態並於每次連線／重連時自動註冊 onDisconnect().remove()
    const connRef = ref(rtdb, '.info/connected');
    this.connUnsub = onValue(connRef, (snap) => {
      const isConn = Boolean(snap.val());
      this.connectedToRtdb = isConn;
      if (isConn && this.currentMapId === mapId && rtdb) {
        const playerRef = ref(rtdb, `rooms/${mapId}/players/${myUid}`);
        try {
          void onDisconnect(playerRef).remove();
          const payload: NetworkPlayerState = {
            ...(this.latestLocalState ?? localState),
            uid: myUid,
            updatedAt: Date.now(),
          };
          void set(playerRef, payload);
          this.lastPlayerPayload = payload;
        } catch {
          // ignore transient offline write failure
        }
      }
      this.emitStatus();
    });

    // 1. 監聽同圖在線玩家與自動房主選舉
    const playersRef = ref(rtdb, `rooms/${mapId}/players`);
    const unsubPlayers = onValue(
      playersRef,
      (snap) => {
        const raw = (snap.val() as Record<string, NetworkPlayerState> | null) ?? {};
        const uids = Object.keys(raw).sort();
        this.onlineCount = Math.max(1, uids.length);
        this.hostUid = uids.length > 0 ? uids[0] : myUid;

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
    const monstersRef = ref(rtdb, `rooms/${mapId}/monsters`);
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
    const dmgRef = ref(rtdb, `rooms/${mapId}/damage_queue`);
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
    const killRef = ref(rtdb, `rooms/${mapId}/kill_events`);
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
    const vfxRef = ref(rtdb, `rooms/${mapId}/vfx_events`);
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

    // 6. 監聽祭司團隊補血／祝福廣播
    const supRef = ref(rtdb, `rooms/${mapId}/support_events`);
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
          list.push({ id, ...val });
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
  syncLocalPlayer(state: Omit<NetworkPlayerState, 'uid' | 'updatedAt'>, nowMs: number): void {
    const myUid = this.getMyUid();
    const fullState: NetworkPlayerState = {
      ...state,
      uid: myUid,
      updatedAt: nowMs,
    };
    this.latestLocalState = fullState;

    if (!this.isOnline() || !rtdb || !this.currentMapId) return;
    if (nowMs - this.lastPlayerSyncMs < PLAYER_SYNC_INTERVAL_MS) return;

    const prev = this.lastPlayerPayload;
    if (prev) {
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
        fullState.level !== prev.level ||
        fullState.name !== prev.name;
      if (!changed) return;
    }

    this.lastPlayerSyncMs = nowMs;
    this.lastPlayerPayload = {
      ...fullState,
      equippedGear: { ...fullState.equippedGear },
    };

    const playerRef = ref(rtdb, `rooms/${this.currentMapId}/players/${myUid}`);
    void update(playerRef, fullState).catch(() => {});
  }

  /** 房主 150ms 節流同步該地圖有變動的怪物／Boss 狀態 */
  syncHostMonsters(monsters: NetworkMonsterState[], nowMs: number): void {
    if (!this.isOnline() || !this.isHost() || !rtdb || !this.currentMapId) return;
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
    const monstersRef = ref(rtdb, `rooms/${this.currentMapId}/monsters`);
    void update(monstersRef, patch).catch(() => {});
  }

  /** 非房主玩家發送命中傷害事件至房主佇列 */
  sendDamageEvent(evt: Omit<NetworkDamageEvent, 'attackerUid' | 'timestamp'>): void {
    if (!this.isOnline() || !rtdb || !this.currentMapId) return;
    const dmgRef = ref(rtdb, `rooms/${this.currentMapId}/damage_queue`);
    const payload: NetworkDamageEvent = {
      ...evt,
      attackerUid: this.getMyUid(),
      timestamp: Date.now(),
    };
    const newRef = push(dmgRef);
    void set(newRef, payload).catch(() => {});
    this.scheduleRefCleanup(newRef, 5000);
  }

  /** 房主廣播怪物死亡與 15 秒內所有參戰玩家清單（公平獨立獎勵，不搶裝） */
  broadcastKillEvent(evt: Omit<NetworkKillEvent, 'timestamp'>): void {
    if (!this.isOnline() || !rtdb || !this.currentMapId) return;
    const killRef = ref(rtdb, `rooms/${this.currentMapId}/kill_events`);
    const newRef = push(killRef);
    void set(newRef, { ...evt, timestamp: Date.now() }).catch(() => {});
    this.scheduleRefCleanup(newRef, 4000);
  }

  /** 廣播普攻或 25 招技能的 3D 視覺特效給同圖玩家 */
  broadcastVfxEvent(evt: Omit<NetworkVfxEvent, 'uid' | 'timestamp'>): void {
    if (!this.isOnline() || !rtdb || !this.currentMapId) return;
    const vfxRef = ref(rtdb, `rooms/${this.currentMapId}/vfx_events`);
    const newRef = push(vfxRef);
    void set(newRef, {
      ...evt,
      uid: this.getMyUid(),
      timestamp: Date.now(),
    }).catch(() => {});
    this.scheduleRefCleanup(newRef, 3200);
  }

  /** 祭司廣播「治癒之光」／「神聖祝福」團隊輔助事件 */
  broadcastSupportEvent(evt: Omit<NetworkSupportEvent, 'uid' | 'timestamp'>): void {
    if (!this.isOnline() || !rtdb || !this.currentMapId) return;
    const supRef = ref(rtdb, `rooms/${this.currentMapId}/support_events`);
    const newRef = push(supRef);
    void set(newRef, {
      ...evt,
      uid: this.getMyUid(),
      timestamp: Date.now(),
    }).catch(() => {});
    this.scheduleRefCleanup(newRef, 3200);
  }

  /** 發送聊天訊息（連線寫入 `rooms/global_chat` 保留最新 30 則；離線本機即時顯示與氣泡預覽） */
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

  private scheduleRefCleanup(targetRef: ReturnType<typeof push>, delayMs: number): void {
    const timer = window.setTimeout(() => {
      this.cleanupTimers.delete(timer);
      void remove(targetRef).catch(() => {});
    }, delayMs);
    this.cleanupTimers.add(timer);
  }

  private leaveRoomOnly(): void {
    const prevMap = this.currentMapId;
    if (this.connUnsub) {
      this.connUnsub();
      this.connUnsub = null;
    }
    for (const unsub of this.roomUnsubs) {
      unsub();
    }
    this.roomUnsubs = [];

    if (prevMap && rtdb && AuthSystem.isSignedIn()) {
      const myUid = this.getMyUid();
      const playerRef = ref(rtdb, `rooms/${prevMap}/players/${myUid}`);
      void remove(playerRef).catch(() => {});
    }
    this.hostUid = null;
    this.onlineCount = 1;
    this.lastMonsterHash.clear();
  }

  disconnectAll(clearMap = true): void {
    this.leaveRoomOnly();
    if (this.chatUnsub) {
      this.chatUnsub();
      this.chatUnsub = null;
    }
    this.connectedToRtdb = false;
    this.chatInitialized = false;
    if (clearMap) {
      this.currentMapId = null;
      this.latestLocalState = null;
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
