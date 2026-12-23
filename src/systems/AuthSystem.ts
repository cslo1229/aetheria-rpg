import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  User,
} from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  auth,
  firestoreDb,
  isFirebaseConfigured,
  isRealtimeDbAvailable,
} from '../config/firebase';
import { SaveData, SaveSlotStore, SlotId } from '../types/game';
import { SaveSystem } from './SaveSystem';

export interface AuthUserSummary {
  uid: string;
  email: string;
  displayLabel: string;
}

export interface AuthStateSnapshot {
  isConfigured: boolean;
  isRealtimeAvailable: boolean;
  ready: boolean;
  user: AuthUserSummary | null;
}

type AuthListener = (state: AuthStateSnapshot) => void;

function mapFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  switch (code) {
    case 'auth/invalid-email':
      return '電子郵件格式不正確。';
    case 'auth/email-already-in-use':
      return '此電子郵件已被註冊，請直接登入或更換信箱。';
    case 'auth/weak-password':
      return '密碼強度不足，請至少輸入 6 個字元。';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return '帳號或密碼錯誤，請重新確認。';
    case 'auth/too-many-requests':
      return '嘗試次數過多，請稍後再試。';
    case 'auth/network-request-failed':
      return '網路連線異常，已保持離線單機模式。';
    default:
      return '登入／註冊未完成，請確認 Firebase 設定或改用訪客離線模式。';
  }
}

/**
 * 帳號驗證與雲端 3 槽位同步服務（AuthSystem）：
 * - 未設定 Firebase 環境變數時完全不報錯，自動維持「訪客離線模式」。
 * - 已登入時可將 3 槽位存檔同步備份至 Firestore `users/{uid}`，並啟用 RTDB 多人同圖連線。
 */
class AuthSystemService {
  private currentUser: AuthUserSummary | null = null;
  private ready = !isFirebaseConfigured;
  private listeners = new Set<AuthListener>();
  private initialized = false;

  init(): void {
    if (this.initialized) return;
    this.initialized = true;

    if (!auth) {
      this.ready = true;
      this.notify();
      return;
    }

    try {
      onAuthStateChanged(auth, (fbUser: User | null) => {
        if (fbUser) {
          const email = fbUser.email ?? '';
          const displayLabel = email.includes('@') ? email.split('@')[0] : fbUser.uid.slice(0, 8);
          this.currentUser = {
            uid: fbUser.uid,
            email,
            displayLabel,
          };
          void this.pullAndMergeCloudSlots();
          void import('./SharedStashSystem').then((m) => m.SharedStashSystem.pullFromCloud());
        } else {
          this.currentUser = null;
        }
        this.ready = true;
        this.notify();
      });
    } catch {
      this.currentUser = null;
      this.ready = true;
      this.notify();
    }
  }

  getState(): AuthStateSnapshot {
    return {
      isConfigured: isFirebaseConfigured,
      isRealtimeAvailable: isRealtimeDbAvailable,
      ready: this.ready,
      user: this.currentUser ? { ...this.currentUser } : null,
    };
  }

  getUser(): AuthUserSummary | null {
    return this.currentUser;
  }

  isSignedIn(): boolean {
    return Boolean(this.currentUser);
  }

  subscribe(fn: AuthListener): () => void {
    this.listeners.add(fn);
    fn(this.getState());
    return () => {
      this.listeners.delete(fn);
    };
  }

  private notify(): void {
    const snap = this.getState();
    for (const fn of Array.from(this.listeners)) {
      fn(snap);
    }
  }

  async register(email: string, password: string): Promise<{ ok: boolean; message: string }> {
    if (!auth) {
      return {
        ok: false,
        message: '尚未設定 Firebase（.env），目前僅支援訪客離線單機模式。請參閱 FIREBASE_SETUP.md。',
      };
    }
    const cleanEmail = email.trim();
    if (!cleanEmail || password.length < 6) {
      return { ok: false, message: '請輸入有效電子郵件與至少 6 位密碼。' };
    }
    try {
      await createUserWithEmailAndPassword(auth, cleanEmail, password);
      return { ok: true, message: '註冊成功並已自動登入！已啟用雲端同步與多人同圖。' };
    } catch (err) {
      return { ok: false, message: mapFirebaseAuthError(err) };
    }
  }

  async login(email: string, password: string): Promise<{ ok: boolean; message: string }> {
    if (!auth) {
      return {
        ok: false,
        message: '尚未設定 Firebase（.env），目前僅支援訪客離線單機模式。',
      };
    }
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      return { ok: false, message: '請輸入電子郵件與密碼。' };
    }
    try {
      await signInWithEmailAndPassword(auth, cleanEmail, password);
      return { ok: true, message: '登入成功！已啟用多人即時同圖連線。' };
    } catch (err) {
      return { ok: false, message: mapFirebaseAuthError(err) };
    }
  }

  async logout(): Promise<void> {
    if (!auth) return;
    try {
      await signOut(auth);
    } catch {
      // ignore signOut failure when offline
    }
  }

  /** 將目前本地 3 槽位靜默備份至 Firestore（失敗時不影響本地存檔） */
  async pushSlotsToCloud(store?: SaveSlotStore): Promise<void> {
    if (!firestoreDb || !this.currentUser) return;
    try {
      const payload = store ?? SaveSystem.loadStore().store;
      await setDoc(
        doc(firestoreDb, 'users', this.currentUser.uid),
        {
          storeVersion: 4,
          activeSlotId: payload.activeSlotId,
          slots: payload.slots,
          updatedAt: new Date().toISOString(),
        },
        { merge: true },
      );
    } catch {
      // Firestore 未開啟或離線時靜默降級
    }
  }

  /** 從 Firestore 拉取雲端 3 槽位並與本地以最新 savedAt 合併 */
  async pullAndMergeCloudSlots(): Promise<boolean> {
    if (!firestoreDb || !this.currentUser) return false;
    try {
      const snap = await getDoc(doc(firestoreDb, 'users', this.currentUser.uid));
      if (!snap.exists()) {
        await this.pushSlotsToCloud();
        return false;
      }
      const remote = snap.data() as Partial<SaveSlotStore> | undefined;
      if (!remote?.slots) return false;

      const { store: local } = SaveSystem.loadStore();
      let changed = false;

      for (const slotId of [1, 2, 3] as SlotId[]) {
        const remoteRaw = remote.slots[slotId];
        const remoteSlot: SaveData | null = remoteRaw
          ? SaveSystem.normalizeSaveData(remoteRaw, slotId)
          : null;
        const localSlot = local.slots[slotId];

        if (remoteSlot && !localSlot) {
          local.slots[slotId] = remoteSlot;
          changed = true;
        } else if (remoteSlot && localSlot) {
          const rTime = Date.parse(remoteSlot.savedAt) || 0;
          const lTime = Date.parse(localSlot.savedAt) || 0;
          if (rTime > lTime) {
            local.slots[slotId] = remoteSlot;
            changed = true;
          }
        }
      }

      if (changed) {
        SaveSystem.writeStore(local);
        this.notify();
      }
      return changed;
    } catch {
      return false;
    }
  }
}

export const AuthSystem = new AuthSystemService();
