import {
  ADVANCED_CLASS_CONFIGS,
  CLASS_CONFIGS,
  CLASS_LIST,
  getClassTextureKey,
  getGenderLabel,
} from '../config/classes';
import { MAP_CONFIGS } from '../config/mapConfig';
import { PortraitRenderer3D } from '../engine3d/PortraitRenderer3D';
import { SpriteTextureFactory } from '../engine3d/SpriteTextureFactory';
import { AuthStateSnapshot, AuthSystem } from '../systems/AuthSystem';
import { SaveSystem } from '../systems/SaveSystem';
import { AdvancedClassId, ClassId, Gender, SaveData, SaveSlotStore, SlotId } from '../types/game';

type MenuViewMode = 'slots' | 'create' | 'export' | 'import' | 'confirmDelete' | 'auth';

function formatSavedTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '剛剛';
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}/${dd} ${hh}:${mi}`;
  } catch {
    return '剛剛';
  }
}

/**
 * HTML/CSS 主選單覆蓋層（第 4 階段升級）：
 * - 頂部帳號狀態條：支援 Firebase Email／密碼註冊登入（多人同圖＋雲端 3 槽位）與「訪客離線模式」優雅降級
 * - 3 個獨立角色槽位卡片（職業／性別／等級／所在地圖／銀兩／最後存檔時間）
 * - 自動偵測並無損遷移舊版單一存檔至「槽位 1」
 * - 支援自訂角色名稱創角、二次確認刪除彈窗，以及跨裝置 JSON 檔案／Base64 存檔碼匯出匯入
 */
export class MenuOverlay {
  private store!: SaveSlotStore;
  private authState: AuthStateSnapshot = AuthSystem.getState();
  private viewMode: MenuViewMode = 'slots';
  private authTab: 'login' | 'register' = 'login';
  private authEmail = '';
  private authBusy = false;
  private activeSlot: SlotId = 1;
  private selectedClass: ClassId = 'warrior';
  private selectedGender: Gender = 'male';
  private customName = '';
  private createNameFeedback: { state: 'idle' | 'checking' | 'ok' | 'error'; text: string } = {
    state: 'idle',
    text: '',
  };
  private createBusy = false;
  private lastBackfilledUid: string | null = null;
  private importText = '';
  private statusMsg = '';
  private statusError = false;
  private isShown = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly onStartGame: (saveData: SaveData) => void,
  ) {
    AuthSystem.subscribe((snap) => {
      this.authState = snap;
      if (snap.user?.uid && snap.user.uid !== this.lastBackfilledUid) {
        this.lastBackfilledUid = snap.user.uid;
        void SaveSystem.backfillLegacyNamesIfAvailable();
      }
      if (this.isShown) {
        this.reloadStore();
        this.render();
      }
    });
  }

  show(): void {
    this.isShown = true;
    this.authState = AuthSystem.getState();
    const loaded = SaveSystem.loadStore();
    this.store = loaded.store;
    this.viewMode = 'slots';
    this.statusError = false;
    this.statusMsg = loaded.migratedFromLegacy
      ? '✦ 已偵測到舊版冒險進度，並自動無損遷移至「槽位 1」！'
      : '';
    this.container.style.display = 'block';
    this.render();
  }

  hide(): void {
    this.isShown = false;
    this.container.style.display = 'none';
    this.container.innerHTML = '';
  }

  private reloadStore(): void {
    this.store = SaveSystem.loadStore().store;
  }

  private renderAuthBarHtml(): string {
    const { user, isConfigured, isRealtimeAvailable } = this.authState;
    if (user) {
      const rtdbHint = isRealtimeAvailable
        ? '已啟用多人同圖＋即時聊天室'
        : '已啟用帳號雲端（RTDB 未設定）';
      return `
        <div class="menu-auth-strip online">
          <span class="auth-dot online"></span>
          <span><strong>${user.displayLabel}</strong>（${rtdbHint}）</span>
          <button class="btn-classic btn-wood auth-mini-btn" id="btn-auth-logout">登出</button>
        </div>
      `;
    }
    const modeText = isConfigured
      ? '訪客離線單機模式（登入即可與好友多人同圖共鬥 Boss）'
      : '訪客離線單機模式（零設定暢玩 · 詳見 FIREBASE_SETUP.md 開啟多人連線）';
    return `
      <div class="menu-auth-strip">
        <span class="auth-dot"></span>
        <span>${modeText}</span>
        <button class="btn-classic btn-indigo auth-mini-btn" id="btn-open-auth">
          ${isConfigured ? '帳號登入 / 註冊' : '多人連線 / 帳號'}
        </button>
      </div>
    `;
  }

  private render(): void {
    if (this.viewMode === 'create') {
      this.renderCreateView();
      return;
    }

    const slotsHtml = SaveSystem.SLOTS.map((slotId) => {
      const data = this.store.slots[slotId];
      if (!data) {
        return `
          <div class="slot-card empty" data-slot="${slotId}">
            <div class="slot-header">
              <span class="slot-tag">角色槽位 ${slotId}</span>
              <span class="slot-empty-badge">空槽位</span>
            </div>
            <div class="slot-empty-body">
              <div class="slot-plus">＋</div>
              <div style="font-size:13px;font-weight:800;color:#6b4b32">尚未建立冒險者</div>
            </div>
            <div class="slot-actions">
              <button class="btn-classic btn-crimson" data-action="create" data-slot="${slotId}">建立新角色</button>
              <button class="btn-classic btn-indigo" data-action="import" data-slot="${slotId}">匯入存檔</button>
            </div>
          </div>
        `;
      }

      const cls = CLASS_CONFIGS[data.classId];
      const adv = data.advancedClassId ? ADVANCED_CLASS_CONFIGS[data.advancedClassId] : null;
      const awakened = Boolean(adv && data.isAwakened);
      const mapCfg = MAP_CONFIGS[data.mapId] ?? MAP_CONFIGS.dawn_town;
      const texKey = getClassTextureKey(data.classId, data.gender);
      const p3dKey = PortraitRenderer3D.buildKey(data.classId, data.gender, data.advancedClassId, awakened);
      const imgUrl =
        PortraitRenderer3D.getCachedPortrait(data.classId, data.gender, data.advancedClassId, awakened) ??
        SpriteTextureFactory.getPortraitDataUrl(texKey);
      const hex = awakened && adv ? adv.awakenedHex : `#${cls.accentColor.toString(16).padStart(6, '0')}`;
      const roleTitle = adv ? (awakened ? `✦ ${adv.awakenedName}` : adv.name) : cls.title;

      return `
        <div class="slot-card filled" data-slot="${slotId}">
          <div class="class-card-ribbon" style="background:${hex}"></div>
          <div class="slot-header">
            <span class="slot-tag">槽位 ${slotId}</span>
            <span class="slot-lv-pill">Lv.${data.level}</span>
          </div>
          <div class="slot-main-row">
            <img
              class="slot-avatar"
              src="${imgUrl}"
              alt="${data.characterName}"
              data-p3d-key="${p3dKey}"
              data-p3d-class="${data.classId}"
              data-p3d-gender="${data.gender}"
              data-p3d-adv="${data.advancedClassId ?? ''}"
              data-p3d-awakened="${awakened ? '1' : ''}"
            />
            <div class="slot-info">
              <div class="slot-char-name">${data.characterName}</div>
              <div class="slot-char-sub">${cls.name}（${getGenderLabel(data.gender)}）· ${roleTitle}</div>
              <div class="slot-meta">📍 ${mapCfg.shortName} ｜ 💰 ${data.gold} G</div>
              <div class="slot-time">🕒 ${formatSavedTime(data.savedAt)}</div>
            </div>
          </div>
          <div class="slot-actions">
            <button class="btn-classic btn-jade" data-action="play" data-slot="${slotId}">繼續冒險</button>
            <button class="btn-classic btn-gold" data-action="export" data-slot="${slotId}">匯出</button>
            <button class="btn-classic btn-indigo" data-action="import" data-slot="${slotId}">匯入</button>
            <button class="btn-classic btn-wood" data-action="delete" data-slot="${slotId}">刪除</button>
          </div>
        </div>
      `;
    }).join('');

    let dialogHtml = '';
    if (this.viewMode === 'auth') {
      const cfgOk = this.authState.isConfigured;
      dialogHtml = `
        <div class="menu-submodal-bg" id="submodal-bg">
          <div class="scroll-modal" style="max-width:460px">
            <div class="scroll-modal-header">
              <h2>🌐 冒險者帳號（多人同圖與雲端存檔）</h2>
              <button class="btn-classic btn-crimson" id="btn-sub-close">關閉</button>
            </div>
            <div class="scroll-modal-body">
              ${
                !cfgOk
                  ? `<div class="parchment-box" style="background:#fff7ed;border-color:#fb923c">
                      <div style="font-size:13px;font-weight:900;color:#9a3412">⚠ 目前尚未設定 Firebase 連線參數（.env）</div>
                      <div style="font-size:12px;color:#5c3820;line-height:1.5">
                        你現在可以直接使用「訪客離線模式」完整單機遊玩（3 槽位、三大地圖與本機聊天氣泡皆正常運作）。<br/>
                        若想與好友即時同圖共鬥 Boss，請依照專案根目錄的 <code>FIREBASE_SETUP.md</code> 複製 <code>.env.example</code> 為 <code>.env</code> 並填入 <code>VITE_FIREBASE_DATABASE_URL</code>。
                      </div>
                    </div>`
                  : ''
              }
              <div class="parchment-box">
                <div class="tab-row">
                  <button class="btn-classic ${this.authTab === 'login' ? 'btn-indigo' : 'btn-wood'}" id="btn-tab-login">登入帳號</button>
                  <button class="btn-classic ${this.authTab === 'register' ? 'btn-crimson' : 'btn-wood'}" id="btn-tab-register">註冊新帳號</button>
                </div>
                <form id="auth-form" style="display:flex;flex-direction:column;gap:8px;margin-top:4px">
                  <input
                    type="email"
                    id="auth-email"
                    class="auth-input"
                    placeholder="電子郵件（例如 hero@example.com）"
                    value="${this.authEmail.replace(/"/g, '&quot;')}"
                    required
                  />
                  <input
                    type="password"
                    id="auth-password"
                    class="auth-input"
                    placeholder="密碼（至少 6 個字元）"
                    minlength="6"
                    required
                  />
                  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:2px">
                    <button type="submit" class="btn-classic btn-jade" id="btn-auth-submit" ${this.authBusy ? 'disabled' : ''}>
                      ${this.authBusy ? '處理中...' : this.authTab === 'login' ? '✔ 登入並開啟多人連線' : '✦ 註冊並立即登入'}
                    </button>
                    <button type="button" class="btn-classic btn-wood" id="btn-sub-cancel">繼續訪客離線模式</button>
                  </div>
                </form>
                <div id="sub-status" style="font-size:12.5px;font-weight:800;color:${this.statusError ? '#dc2626' : '#1e7d5d'}">${this.statusMsg}</div>
              </div>
            </div>
          </div>
        </div>
      `;
    } else if (this.viewMode === 'confirmDelete') {
      const target = this.store.slots[this.activeSlot];
      dialogHtml = `
        <div class="menu-submodal-bg" id="submodal-bg">
          <div class="scroll-modal" style="max-width:440px">
            <div class="scroll-modal-header">
              <h2>⚠ 確認刪除角色槽位 ${this.activeSlot}？</h2>
              <button class="btn-classic btn-wood" id="btn-sub-close">取消</button>
            </div>
            <div class="scroll-modal-body" style="text-align:center">
              <div style="font-size:14px;font-weight:800;color:#7f1d1d">
                確定要永久刪除「${target?.characterName ?? ''}（Lv.${target?.level ?? 1}）」嗎？<br/>
                建議先匯出存檔碼備份，刪除後無法復原！
              </div>
              <div style="display:flex;justify-content:center;gap:10px;margin-top:8px">
                <button class="btn-classic btn-wood" id="btn-cancel-del">返回保留</button>
                <button class="btn-classic btn-crimson" id="btn-confirm-del">確定永久刪除</button>
              </div>
            </div>
          </div>
        </div>
      `;
    } else if (this.viewMode === 'export') {
      const target = this.store.slots[this.activeSlot];
      const code = target ? SaveSystem.encodeSaveCode(target) : '';
      dialogHtml = `
        <div class="menu-submodal-bg" id="submodal-bg">
          <div class="scroll-modal" style="max-width:580px">
            <div class="scroll-modal-header">
              <h2>📤 匯出存檔（槽位 ${this.activeSlot}：${target?.characterName ?? ''}）</h2>
              <button class="btn-classic btn-crimson" id="btn-sub-close">關閉</button>
            </div>
            <div class="scroll-modal-body">
              <div class="parchment-box">
                <div style="font-size:13px;font-weight:700">
                  可下載 <code>.json</code> 存檔檔案，或複製下方 <strong>Base64 存檔碼</strong> 貼至手機／另一台電腦匯入：
                </div>
                <textarea class="save-code-box" id="export-code-box" readonly>${code}</textarea>
                <div style="display:flex;flex-wrap:wrap;gap:8px">
                  <button class="btn-classic btn-jade" id="btn-copy-code">📋 複製 Base64 存檔碼</button>
                  <button class="btn-classic btn-gold" id="btn-download-json">⬇ 下載 .json 存檔檔</button>
                </div>
                <div id="sub-status" style="font-size:12.5px;font-weight:800;color:#1e7d5d">${this.statusMsg}</div>
              </div>
            </div>
          </div>
        </div>
      `;
    } else if (this.viewMode === 'import') {
      const existing = this.store.slots[this.activeSlot];
      dialogHtml = `
        <div class="menu-submodal-bg" id="submodal-bg">
          <div class="scroll-modal" style="max-width:580px">
            <div class="scroll-modal-header">
              <h2>📥 匯入存檔至「槽位 ${this.activeSlot}」</h2>
              <button class="btn-classic btn-crimson" id="btn-sub-close">關閉</button>
            </div>
            <div class="scroll-modal-body">
              <div class="parchment-box">
                ${
                  existing
                    ? `<div style="font-size:12.5px;font-weight:800;color:#b91c1c">⚠ 槽位 ${this.activeSlot} 目前已有「${existing.characterName} Lv.${existing.level}」，驗證通過後將會覆蓋（若格式錯誤則不會覆蓋）。</div>`
                    : `<div style="font-size:12.5px;font-weight:700;color:#1e7d5d">將匯入至空的槽位 ${this.activeSlot}。</div>`
                }
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                  <label class="btn-classic btn-indigo" style="cursor:pointer">
                    📂 選擇 .json 檔案
                    <input type="file" id="import-file-input" accept=".json,application/json,text/plain" style="display:none" />
                  </label>
                  <span style="font-size:12px;color:#6b4b32">或直接貼上 AETH4: Base64 存檔碼 / JSON：</span>
                </div>
                <textarea class="save-code-box" id="import-code-input" placeholder="貼上 AETH4:... 存檔碼或 JSON 內容">${this.importText}</textarea>
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  <button class="btn-classic btn-jade" id="btn-do-import">✔ 驗證並匯入槽位 ${this.activeSlot}</button>
                  <button class="btn-classic btn-wood" id="btn-sub-cancel">取消</button>
                </div>
                <div id="sub-status" style="font-size:12.5px;font-weight:800;color:${this.statusError ? '#dc2626' : '#1e7d5d'}">${this.statusMsg}</div>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    this.container.innerHTML = `
      <div class="menu-screen">
        <div class="menu-header">
          <div class="menu-banner">
            <h1>艾瑟利亞紀元</h1>
            <div class="menu-seal">RO 3D<br/>奇譚</div>
          </div>
          ${this.renderAuthBarHtml()}
        </div>

        <div class="slot-grid">${slotsHtml}</div>

        <div class="menu-footer">
          <div class="menu-save-strip">
            <div style="color:${this.statusError ? '#fca5a5' : '#fde68a'}">
              ${this.statusMsg || '選擇任一角色槽位繼續冒險、建立新角色，或跨裝置匯出／匯入存檔！'}
            </div>
          </div>
          <div class="menu-controls-hint">
            操作：WASD 移動 ｜ 右鍵拖曳 / Q·E 轉鏡頭 ｜ 左鍵/J 普攻 ｜ 1–5 技能 ｜ 6/7 紅藍水 ｜ F 互動／傳送陣／挖礦 ｜ T 回城 ｜ Enter 聊天 ｜ L 委託 ｜ K 技能樹 ｜ C 角色裝備
          </div>
        </div>

        ${dialogHtml}
      </div>
    `;

    this.container.querySelector('#btn-open-auth')?.addEventListener('click', () => {
      this.statusMsg = '';
      this.statusError = false;
      this.viewMode = 'auth';
      this.render();
    });

    this.container.querySelector('#btn-auth-logout')?.addEventListener('click', async () => {
      await AuthSystem.logout();
      this.statusError = false;
      this.statusMsg = '已登出帳號，切換回訪客離線模式。';
      this.render();
    });

    this.container.querySelector('#btn-tab-login')?.addEventListener('click', () => {
      this.authTab = 'login';
      this.statusMsg = '';
      this.statusError = false;
      this.render();
    });

    this.container.querySelector('#btn-tab-register')?.addEventListener('click', () => {
      this.authTab = 'register';
      this.statusMsg = '';
      this.statusError = false;
      this.render();
    });

    this.container.querySelector('#auth-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const emailEl = this.container.querySelector('#auth-email') as HTMLInputElement | null;
      const passEl = this.container.querySelector('#auth-password') as HTMLInputElement | null;
      const email = emailEl?.value.trim() ?? '';
      const pass = passEl?.value ?? '';
      this.authEmail = email;
      this.authBusy = true;
      this.render();

      const res =
        this.authTab === 'login'
          ? await AuthSystem.login(email, pass)
          : await AuthSystem.register(email, pass);

      this.authBusy = false;
      this.statusError = !res.ok;
      this.statusMsg = res.message;
      if (res.ok) {
        this.viewMode = 'slots';
      }
      this.render();
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slot = Number(btn.dataset.slot) as SlotId;
        const act = btn.dataset.action;
        this.activeSlot = slot;
        this.statusMsg = '';
        this.statusError = false;

        if (act === 'play') {
          const data = this.store.slots[slot];
          if (!data) return;
          SaveSystem.writeSlot(slot, data);
          this.hide();
          this.onStartGame(data);
        } else if (act === 'create') {
          this.customName = '';
          this.viewMode = 'create';
          this.render();
        } else if (act === 'export') {
          this.viewMode = 'export';
          this.render();
        } else if (act === 'import') {
          this.importText = '';
          this.viewMode = 'import';
          this.render();
        } else if (act === 'delete') {
          this.viewMode = 'confirmDelete';
          this.render();
        }
      });
    });

    // 子彈窗綁定
    const closeSub = () => {
      this.viewMode = 'slots';
      this.render();
    };
    this.container.querySelector('#btn-sub-close')?.addEventListener('click', closeSub);
    this.container.querySelector('#btn-sub-cancel')?.addEventListener('click', closeSub);
    this.container.querySelector('#btn-cancel-del')?.addEventListener('click', closeSub);
    this.container.querySelector('#submodal-bg')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeSub();
    });

    this.container.querySelector('#btn-confirm-del')?.addEventListener('click', () => {
      const deletingSlot = this.store.slots[this.activeSlot];
      const deletingName = deletingSlot?.characterName ?? '';
      SaveSystem.deleteSlot(this.activeSlot);
      if (deletingName) {
        void SaveSystem.releaseCharacterName(deletingName, this.activeSlot);
      }
      void AuthSystem.pushSlotsToCloud();
      this.reloadStore();
      this.viewMode = 'slots';
      this.statusError = false;
      this.statusMsg = `已刪除角色槽位 ${this.activeSlot}，並已釋放角色名稱。`;
      this.render();
    });

    this.container.querySelector('#btn-copy-code')?.addEventListener('click', async () => {
      const box = this.container.querySelector('#export-code-box') as HTMLTextAreaElement | null;
      if (!box) return;
      try {
        await navigator.clipboard.writeText(box.value);
        this.statusMsg = '✔ 已複製 Base64 存檔碼至剪貼簿！';
      } catch {
        box.select();
        document.execCommand('copy');
        this.statusMsg = '✔ 已選取存檔碼（請按 Ctrl+C / 複製）！';
      }
      const st = this.container.querySelector('#sub-status');
      if (st) st.textContent = this.statusMsg;
    });

    this.container.querySelector('#btn-download-json')?.addEventListener('click', () => {
      const target = this.store.slots[this.activeSlot];
      if (!target) return;
      SaveSystem.downloadSaveJson(target);
      this.statusMsg = '✔ 已開始下載 .json 存檔檔案！';
      const st = this.container.querySelector('#sub-status');
      if (st) st.textContent = this.statusMsg;
    });

    const importInput = this.container.querySelector('#import-code-input') as HTMLTextAreaElement | null;
    importInput?.addEventListener('input', () => {
      this.importText = importInput.value;
    });

    const fileInput = this.container.querySelector('#import-file-input') as HTMLInputElement | null;
    fileInput?.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        this.importText = typeof reader.result === 'string' ? reader.result : '';
        if (importInput) importInput.value = this.importText;
        this.statusError = false;
        this.statusMsg = `已讀取檔案「${file.name}」，請按「驗證並匯入」完成匯入。`;
        const st = this.container.querySelector('#sub-status');
        if (st) st.textContent = this.statusMsg;
      };
      reader.readAsText(file);
    });

    this.container.querySelector('#btn-do-import')?.addEventListener('click', () => {
      const raw = (importInput?.value ?? this.importText).trim();
      const res = SaveSystem.importIntoSlot(raw, this.activeSlot);
      if (!res.ok) {
        this.statusError = true;
        this.statusMsg = `✖ ${res.error}`;
        this.importText = raw;
        this.render();
        return;
      }
      this.reloadStore();
      this.viewMode = 'slots';
      this.statusError = false;
      this.statusMsg = `✔ 已成功匯入至槽位 ${this.activeSlot}：${res.data.characterName}（Lv.${res.data.level}）！`;
      this.render();
    });

    this.hydrate3DPortraits();
  }

  private renderCreateView(): void {
    const cardsHtml = CLASS_LIST.map((cfg) => {
      const isSelected = cfg.id === this.selectedClass;
      const texKey = getClassTextureKey(cfg.id, this.selectedGender);
      const p3dKey = PortraitRenderer3D.buildKey(cfg.id, this.selectedGender, null);
      const imgUrl =
        PortraitRenderer3D.getCachedPortrait(cfg.id, this.selectedGender, null) ??
        SpriteTextureFactory.getPortraitDataUrl(texKey);
      const hex = `#${cfg.accentColor.toString(16).padStart(6, '0')}`;
      const s = cfg.baseStats;
      return `
        <div class="class-card ${isSelected ? 'selected' : ''}" data-class="${cfg.id}">
          <div class="class-card-ribbon" style="background:${hex}"></div>
          <div class="class-card-badge">已選</div>
          <img
            class="class-card-sprite"
            src="${imgUrl}"
            alt="${cfg.name}"
            data-p3d-key="${p3dKey}"
            data-p3d-class="${cfg.id}"
            data-p3d-gender="${this.selectedGender}"
            data-p3d-adv=""
          />
          <h3>${cfg.name} · ${cfg.title}</h3>
          <p class="class-card-desc">${cfg.description}</p>
          <div class="class-card-stats">力${s.str} 敏${s.dex} 智${s.int} 體${s.con}</div>
          <div class="class-card-skills">5 階技能樹：<br/>${cfg.signatureSkillSummary}</div>
        </div>
      `;
    }).join('');

    this.container.innerHTML = `
      <div class="menu-screen">
        <div class="menu-header">
          <div class="menu-banner">
            <h1>建立新冒險者（槽位 ${this.activeSlot}）</h1>
            <div class="menu-seal">Slot<br/>#${this.activeSlot}</div>
          </div>
          <div class="gender-bar">
            <input
              type="text"
              id="input-char-name"
              class="char-name-input"
              maxlength="12"
              placeholder="輸入角色名稱（2–12 字，全服唯一）"
              value="${this.customName.replace(/"/g, '&quot;')}"
            />
            <button id="btn-gender-male" class="btn-classic ${this.selectedGender === 'male' ? 'btn-indigo' : 'btn-wood'}">男角色</button>
            <button id="btn-gender-female" class="btn-classic ${this.selectedGender === 'female' ? 'btn-crimson' : 'btn-wood'}">女角色</button>
          </div>
          <div
            id="create-name-feedback"
            style="min-height:18px;font-size:12px;font-weight:800;margin-top:2px;text-align:center;color:${
              this.createNameFeedback.state === 'ok'
                ? '#4ade80'
                : this.createNameFeedback.state === 'error'
                  ? '#fca5a5'
                  : '#fde68a'
            }"
          >${this.createNameFeedback.text}</div>
        </div>

        <div class="menu-cards">${cardsHtml}</div>

        <div class="menu-footer">
          <div class="menu-actions">
            <button id="btn-back-slots" class="btn-classic btn-wood">← 返回 3 槽位</button>
            <button id="btn-confirm-create" class="btn-classic btn-crimson" ${this.createBusy ? 'disabled' : ''}>
              ${this.createBusy ? '驗證名稱並建立中...' : '確認建立並進入冒險'}
            </button>
          </div>
        </div>
      </div>
    `;

    const nameInput = this.container.querySelector('#input-char-name') as HTMLInputElement | null;
    const feedbackEl = this.container.querySelector('#create-name-feedback') as HTMLDivElement | null;
    const confirmBtn = this.container.querySelector('#btn-confirm-create') as HTMLButtonElement | null;

    const setFeedback = (state: 'idle' | 'checking' | 'ok' | 'error', text: string) => {
      this.createNameFeedback = { state, text };
      if (!feedbackEl) return;
      feedbackEl.textContent = text;
      feedbackEl.style.color =
        state === 'ok' ? '#4ade80' : state === 'error' ? '#fca5a5' : '#fde68a';
    };

    nameInput?.addEventListener('input', () => {
      this.customName = nameInput.value;
      if (this.createNameFeedback.state !== 'idle') {
        setFeedback('idle', '');
      }
    });

    nameInput?.addEventListener('blur', async () => {
      const val = (nameInput.value ?? '').trim();
      if (!val) {
        setFeedback('idle', '');
        return;
      }
      setFeedback('checking', '🔍 正在檢查名稱是否可用...');
      const res = await SaveSystem.checkNameAvailability(val, this.activeSlot);
      if (nameInput.value.trim() !== val) return;
      if (res.ok) {
        setFeedback('ok', `✅ 名稱「${res.displayName}」可用！`);
      } else {
        setFeedback('error', `❌ ${res.error}`);
      }
    });

    this.container.querySelector('#btn-gender-male')?.addEventListener('click', () => {
      this.selectedGender = 'male';
      this.render();
    });
    this.container.querySelector('#btn-gender-female')?.addEventListener('click', () => {
      this.selectedGender = 'female';
      this.render();
    });
    this.container.querySelectorAll<HTMLElement>('.class-card').forEach((card) => {
      card.addEventListener('click', () => {
        const id = card.dataset.class as ClassId;
        if (id) {
          this.selectedClass = id;
          this.render();
        }
      });
    });

    this.container.querySelector('#btn-back-slots')?.addEventListener('click', () => {
      this.createNameFeedback = { state: 'idle', text: '' };
      this.viewMode = 'slots';
      this.render();
    });

    confirmBtn?.addEventListener('click', async () => {
      if (this.createBusy) return;
      const rawName = (nameInput?.value ?? this.customName).trim();
      const v = SaveSystem.validateCharacterName(rawName);
      if (!v.ok) {
        setFeedback('error', `❌ ${v.error}`);
        nameInput?.focus();
        return;
      }

      this.createBusy = true;
      confirmBtn.disabled = true;
      confirmBtn.textContent = '驗證名稱並建立中...';
      setFeedback('checking', '🔍 正在驗證全服名稱唯一性...');

      const res = await SaveSystem.reserveCharacterName(v.displayName, this.activeSlot);
      this.createBusy = false;

      if (!res.ok) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = '確認建立並進入冒險';
        setFeedback('error', `❌ ${res.error}`);
        nameInput?.focus();
        return;
      }

      this.createNameFeedback = { state: 'idle', text: '' };
      const freshSave = SaveSystem.createNewSave(
        this.selectedClass,
        this.selectedGender,
        this.activeSlot,
        res.displayName,
      );
      SaveSystem.writeSlot(this.activeSlot, freshSave);
      void AuthSystem.pushSlotsToCloud();
      this.hide();
      this.onStartGame(freshSave);
    });

    this.hydrate3DPortraits();
  }

  /** 非同步為畫面中所有角色頭像拍攝並無縫替換為真實 KayKit 3D 定妝照 */
  private hydrate3DPortraits(): void {
    const imgs = this.container.querySelectorAll<HTMLImageElement>('img[data-p3d-class]');
    imgs.forEach((img) => {
      const classId = img.dataset.p3dClass as ClassId | undefined;
      const gender = img.dataset.p3dGender as Gender | undefined;
      const advRaw = img.dataset.p3dAdv;
      const advId = (advRaw ? advRaw : null) as AdvancedClassId | null;
      const awakened = img.dataset.p3dAwakened === '1';
      const key = img.dataset.p3dKey;
      if (!classId || !gender || !key) return;
      if (PortraitRenderer3D.getCachedPortrait(classId, gender, advId, awakened)) return;

      void PortraitRenderer3D.getPortraitDataUrl(classId, gender, advId, awakened).then((url) => {
        if (url && img.isConnected && img.dataset.p3dKey === key) {
          img.src = url;
        }
      });
    });
  }
}
