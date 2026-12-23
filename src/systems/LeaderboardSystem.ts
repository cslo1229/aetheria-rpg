import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
} from 'firebase/firestore';
import { firestoreDb } from '../config/firebase';
import { ClassId, LeaderboardBoardId, LeaderboardEntry } from '../types/game';
import { AuthSystem } from './AuthSystem';

const CACHE_TTL_MS = 60_000; // 60 秒讀取快取，節省 Spark 免費額度
const BOARD_LIMIT = 20;

interface CachedBoard {
  fetchedAt: number;
  entries: LeaderboardEntry[];
  error?: string;
}

/**
 * Firestore 全服排行榜服務（LeaderboardSystem，省額度設計）：
 * - 3 大榜單（各取前 20 名）：
 *   1. `tower_floor`：魔塔層數榜（score = 最高層數，同層比 clearTimeMs 越快越前）
 *   2. `combat_power`：綜合戰力榜（score = 綜合戰力）
 *   3. `flame_dragon_speed`：深淵炎龍速刷榜（score = 最快擊殺毫秒數，越低越前）
 * - 節流策略：僅於刷新個人最佳成績時才寫入 Firestore；每榜讀取快取 60 秒；離線訪客模式友善提示不報錯。
 */
class LeaderboardService {
  private cache = new Map<LeaderboardBoardId, CachedBoard>();
  private lastSubmitted = new Map<string, number>();

  async fetchBoard(
    boardId: LeaderboardBoardId,
    forceRefresh = false,
  ): Promise<{ entries: LeaderboardEntry[]; fromCache: boolean; offline: boolean; error?: string }> {
    if (!firestoreDb || !AuthSystem.isSignedIn()) {
      return {
        entries: [],
        fromCache: false,
        offline: true,
      };
    }

    const now = Date.now();
    const cached = this.cache.get(boardId);
    if (!forceRefresh && cached && now - cached.fetchedAt < CACHE_TTL_MS) {
      return {
        entries: cached.entries,
        fromCache: true,
        offline: false,
        error: cached.error,
      };
    }

    try {
      const colRef = collection(firestoreDb, 'leaderboards', boardId, 'entries');
      const dir = boardId === 'flame_dragon_speed' ? 'asc' : 'desc';
      const q = query(colRef, orderBy('score', dir), limit(BOARD_LIMIT));
      const snap = await getDocs(q);
      const entries: LeaderboardEntry[] = [];

      snap.forEach((docSnap) => {
        const d = docSnap.data() as Partial<LeaderboardEntry>;
        if (typeof d.score !== 'number' || !Number.isFinite(d.score)) return;
        entries.push({
          uid: docSnap.id,
          characterName: typeof d.characterName === 'string' ? d.characterName : '冒險者',
          classId: (d.classId as ClassId) || 'warrior',
          level: Math.max(1, Math.floor(Number(d.level) || 1)),
          score: d.score,
          clearTimeMs:
            typeof d.clearTimeMs === 'number' && Number.isFinite(d.clearTimeMs)
              ? d.clearTimeMs
              : undefined,
          guildTag: typeof d.guildTag === 'string' && d.guildTag.trim() ? d.guildTag.trim().slice(0, 4) : null,
          guildColor: typeof d.guildColor === 'string' ? d.guildColor : null,
          updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : '',
        });
      });

      // 魔塔層數榜：同層時比單層通關耗時越短越前
      if (boardId === 'tower_floor') {
        entries.sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          return (a.clearTimeMs ?? 999_999) - (b.clearTimeMs ?? 999_999);
        });
      }

      this.cache.set(boardId, { fetchedAt: now, entries });
      return { entries, fromCache: false, offline: false };
    } catch {
      const msg = '無法讀取全服排行榜，請確認已於 Firebase 發布新版 firestore.rules。';
      this.cache.set(boardId, { fetchedAt: now, entries: [], error: msg });
      return { entries: [], fromCache: false, offline: false, error: msg };
    }
  }

  /**
   * 僅於刷新個人最佳紀錄時才寫入 Firestore（保護免費額度）
   */
  async submitBestScore(params: {
    boardId: LeaderboardBoardId;
    characterName: string;
    classId: ClassId;
    level: number;
    score: number;
    clearTimeMs?: number;
    guildTag?: string | null;
    guildColor?: string | null;
  }): Promise<boolean> {
    const user = AuthSystem.getUser();
    if (!firestoreDb || !user) return false;
    if (!Number.isFinite(params.score) || params.score <= 0) return false;

    const key = `${user.uid}:${params.boardId}`;
    const prev = this.lastSubmitted.get(key);
    const isBetter =
      prev === undefined ||
      (params.boardId === 'flame_dragon_speed'
        ? params.score < prev
        : params.score > prev);

    if (!isBetter) return false;

    try {
      const payload: Record<string, unknown> = {
        uid: user.uid,
        characterName: params.characterName.slice(0, 16),
        classId: params.classId,
        level: Math.max(1, Math.floor(params.level)),
        score: Math.round(params.score),
        guildTag: params.guildTag ?? null,
        guildColor: params.guildColor ?? null,
        updatedAt: new Date().toISOString(),
      };
      if (typeof params.clearTimeMs === 'number' && Number.isFinite(params.clearTimeMs)) {
        payload.clearTimeMs = Math.round(params.clearTimeMs);
      }

      await setDoc(
        doc(firestoreDb, 'leaderboards', params.boardId, 'entries', user.uid),
        payload,
        { merge: true },
      );
      this.lastSubmitted.set(key, params.score);
      // 刷新該榜快取以便下次開啟即看到新名次
      this.cache.delete(params.boardId);
      return true;
    } catch {
      return false;
    }
  }

  getCacheRemainingSec(boardId: LeaderboardBoardId): number {
    const cached = this.cache.get(boardId);
    if (!cached) return 0;
    const rem = CACHE_TTL_MS - (Date.now() - cached.fetchedAt);
    return rem > 0 ? Math.ceil(rem / 1000) : 0;
  }

  /** 零額度：從已快取的排行榜取出已知玩家清單（供寄信下拉選單選擇收件人） */
  getKnownPlayers(): Array<{ uid: string; name: string; classId: ClassId; level: number }> {
    const map = new Map<string, { uid: string; name: string; classId: ClassId; level: number }>();
    for (const cached of this.cache.values()) {
      for (const e of cached.entries) {
        if (!e.uid || map.has(e.uid)) continue;
        map.set(e.uid, {
          uid: e.uid,
          name: e.characterName,
          classId: e.classId,
          level: e.level,
        });
      }
    }
    return Array.from(map.values());
  }
}

export const LeaderboardSystem = new LeaderboardService();
