import { ADVANCED_CLASS_CONFIGS, CLASS_CONFIGS, getClassTextureKey, getGenderLabel } from '../config/classes';
import { getServerEventSettings, WORLD_HEIGHT, WORLD_WIDTH } from '../config/gameConfig';
import { MAP_CONFIGS } from '../config/mapConfig';
import { QUEST_LIST } from '../config/quests';
import { PortraitRenderer3D } from '../engine3d/PortraitRenderer3D';
import { SpriteTextureFactory } from '../engine3d/SpriteTextureFactory';
import { EventBus, GAME_EVENTS } from '../systems/EventBus';
import { HudSnapshot, MinimapSnapshot } from '../types/game';
import { ChatOverlay } from './ChatOverlay';
import { getActionIconSvg, getAttackIconSvg, getSkillIconSvg } from './SkillIcons';

/**
 * 遊戲中 HTML/CSS HUD 覆蓋層：
 * - 左上角：角色名稱／頭像、等級、HP/MP/EXP、銀兩／鐵礦／秘銀／龍晶／SP、Buff/Debuff、連擊計數
 * - 左側邊：組隊後顯示隊友狀態卡片（即時 HP/MP、隊長皇冠、所在地圖）與「傳送至隊長身邊」一鍵集合鈕
 * - 中上方：組隊邀請羊皮紙通知條、無盡魔塔狀態列、野外魔王 Boss 專用血條與紅圈大招警告條
 * - 右上角：組隊 (P)、排行、委託 (L)、技能樹 (K)、角色背包 (C)、存檔管理、觸控切換、主選單
 * - 右側邊：RO 鏡頭快控＋日夜切換＋音效開關＋多地圖即時小地圖（亮綠隊友點／青藍路人／青菱傳送陣）＋回城捲軸 (T)＋連線人數徽章
 * - 左下／側邊：可摺疊羊皮紙即時聊天室（世界／隊伍雙頻道 ChatOverlay）
 */
const PC_GUIDE_DISMISSED_KEY = 'aetheria_pc_guide_dismissed_v1';

export class HudOverlay {
  private touchEnabled = false;
  private isModalOpen = false;
  private toastTimer = 0;
  private autoSaveTimer = 0;
  private lastPartyHudHash = '';
  private lastInviteId: string | null = null;
  private pcGuideOpen = false;

  private portraitImg!: HTMLImageElement;
  private lvBadge!: HTMLDivElement;
  private classTitle!: HTMLDivElement;
  private zoneBadge!: HTMLDivElement;
  private hpFill!: HTMLDivElement;
  private hpText!: HTMLDivElement;
  private mpFill!: HTMLDivElement;
  private mpText!: HTMLDivElement;
  private expFill!: HTMLDivElement;
  private expText!: HTMLDivElement;
  private resRow!: HTMLDivElement;
  private buffsRow!: HTMLDivElement;
  private comboEl!: HTMLDivElement;

  private partyHudWrap!: HTMLDivElement;
  private partyHudList!: HTMLDivElement;
  private partyHudHeader!: HTMLDivElement;
  private partyRallyBtn!: HTMLButtonElement;
  private partyInviteBanner!: HTMLDivElement;
  private partyInviteText!: HTMLDivElement;
  private partyBadge!: HTMLSpanElement;
  private guildBadge!: HTMLSpanElement;
  private mailBadge!: HTMLSpanElement;

  private pcGuideBtn!: HTMLButtonElement;
  private pcGuideCard!: HTMLDivElement;
  private tooltipEl!: HTMLDivElement;

  private autoBattleBtn!: HTMLButtonElement;
  private autoBattleGearBtn!: HTMLButtonElement;
  private mountToggleBtn!: HTMLButtonElement;
  private autoBattleStatsEl!: HTMLDivElement;
  private autoBattlePopoverEl!: HTMLDivElement;
  private abOptSkills!: HTMLInputElement;
  private abOptDodge!: HTMLInputElement;
  private abOptHp!: HTMLInputElement;
  private abOptMp!: HTMLInputElement;
  private abHpValEl!: HTMLElement;
  private abMpValEl!: HTMLElement;

  private bossWrap!: HTMLDivElement;
  private bossTitle!: HTMLDivElement;
  private bossHpFill!: HTMLDivElement;
  private bossHpTxt!: HTMLDivElement;
  private bossWarn!: HTMLDivElement;

  private towerWrap!: HTMLDivElement;
  private towerTitle!: HTMLDivElement;
  private towerMeta!: HTMLDivElement;
  private serverEventBannerEl!: HTMLDivElement;

  private questBadge!: HTMLSpanElement;
  private spBadge!: HTMLSpanElement;
  private statBadge!: HTMLSpanElement;
  private touchToggleBtn!: HTMLButtonElement;
  private dayBtn!: HTMLButtonElement;
  private audioBtn!: HTMLButtonElement;
  private minimapTitle!: HTMLDivElement;
  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;
  private recallBtn!: HTMLButtonElement;
  private mpBadge!: HTMLButtonElement;
  private autoSaveEl!: HTMLDivElement;
  private chatOverlay!: ChatOverlay;

  private promptBar!: HTMLButtonElement;
  private miningWrap!: HTMLDivElement;
  private miningTitle!: HTMLDivElement;
  private miningFill!: HTMLDivElement;
  private toastEl!: HTMLDivElement;
  private levelUpBannerEl!: HTMLDivElement;
  private levelUpBannerTimer = 0;

  private desktopBar!: HTMLDivElement;
  private desktopSlots: Array<{
    root: HTMLButtonElement;
    orb: HTMLDivElement;
    sub: HTMLDivElement;
    cd: HTMLDivElement;
  }> = [];
  private desktopUltSlot!: {
    root: HTMLButtonElement;
    orb: HTMLDivElement;
    sub: HTMLDivElement;
    cd: HTMLDivElement;
  };
  private desktopHpLabel!: HTMLDivElement;
  private desktopHpCount!: HTMLDivElement;
  private desktopMpLabel!: HTMLDivElement;
  private desktopMpCount!: HTMLDivElement;

  private touchLayer!: HTMLDivElement;
  private joyZone!: HTMLDivElement;
  private joyKnob!: HTMLDivElement;
  private joyPointerId: number | null = null;
  private touchAtkIconEl!: HTMLDivElement;
  private touchSkillBtns: Array<{
    root: HTMLButtonElement;
    iconEl: HTMLDivElement;
    nameEl: HTMLSpanElement;
    cdEl: HTMLDivElement;
  }> = [];
  private touchUltBtn!: {
    root: HTMLButtonElement;
    iconEl: HTMLDivElement;
    nameEl: HTMLSpanElement;
    cdEl: HTMLDivElement;
  };
  private touchInteractBtn!: HTMLButtonElement;
  private touchHpText!: HTMLSpanElement;
  private touchMpText!: HTMLSpanElement;

  constructor(private readonly container: HTMLElement) {
    this.touchEnabled =
      typeof window !== 'undefined' &&
      ('ontouchstart' in window || navigator.maxTouchPoints > 0);
    this.buildDom();
    this.setupListeners();
    this.hide();
  }

  private isPcGuideDismissed(): boolean {
    try {
      return window.localStorage.getItem(PC_GUIDE_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  }

  private setPcGuideDismissed(dismissed: boolean): void {
    try {
      if (dismissed) window.localStorage.setItem(PC_GUIDE_DISMISSED_KEY, '1');
      else window.localStorage.removeItem(PC_GUIDE_DISMISSED_KEY);
    } catch {
      // ignore storage error
    }
  }

  private setPcGuideOpen(open: boolean, persistDismiss = false): void {
    this.pcGuideOpen = open;
    if (!open && persistDismiss) {
      this.setPcGuideDismissed(true);
    }
    this.applyPcGuideVisibility();
  }

  private applyPcGuideVisibility(): void {
    if (!this.pcGuideCard) return;
    const visible = this.pcGuideOpen && !this.isModalOpen;
    this.pcGuideCard.style.display = visible ? 'flex' : 'none';
    if (this.pcGuideBtn) {
      this.pcGuideBtn.classList.toggle('active-guide', this.pcGuideOpen);
    }
  }

  show(): void {
    this.container.style.display = 'block';
    this.chatOverlay.setVisible(true);
    // 電腦端首次進入遊戲自動展開操作速查卡；手機／觸控裝置不自動彈出
    if (!this.touchEnabled && !this.isPcGuideDismissed()) {
      this.pcGuideOpen = true;
    } else if (this.touchEnabled) {
      this.pcGuideOpen = false;
    }
    this.applyControlMode();
    this.applyPcGuideVisibility();
  }

  hide(): void {
    this.container.style.display = 'none';
    this.chatOverlay.setVisible(false);
    this.hideTooltip();
    this.resetJoystick();
  }

  private buildDom(): void {
    const touchArcCoords: Array<{ right: number; bottom: number }> = [
      { right: 92, bottom: 8 },
      { right: 84, bottom: 68 },
      { right: 18, bottom: 90 },
      { right: 146, bottom: 68 },
      { right: 86, bottom: 128 },
    ];

    this.container.innerHTML = `
      <div class="hud-top-left">
        <div class="hud-portrait-wrap">
          <img class="hud-portrait-img" id="hud-portrait" alt="portrait" />
        </div>
        <div class="hud-lv-badge" id="hud-lv">1</div>
        <div class="hud-status-box">
          <div class="hud-title-row">
            <div class="hud-class-name" id="hud-class">戰士 ♂</div>
            <div class="hud-zone-badge" id="hud-zone">晨光鎮（安全區）</div>
          </div>
          <div class="hud-bar-row">
            <span class="hud-bar-label" style="color:#fecaca">生命</span>
            <div class="hud-bar-track">
              <div class="hud-bar-fill hp" id="hud-hp-fill" style="width:100%"></div>
              <div class="hud-bar-text" id="hud-hp-txt">100 / 100</div>
            </div>
          </div>
          <div class="hud-bar-row">
            <span class="hud-bar-label" style="color:#bfdbfe">法力</span>
            <div class="hud-bar-track">
              <div class="hud-bar-fill mp" id="hud-mp-fill" style="width:100%"></div>
              <div class="hud-bar-text" id="hud-mp-txt">50 / 50</div>
            </div>
          </div>
          <div class="hud-bar-row">
            <span class="hud-bar-label" style="color:#fde68a">經驗</span>
            <div class="hud-bar-track exp">
              <div class="hud-bar-fill exp" id="hud-exp-fill" style="width:0%"></div>
              <div class="hud-bar-text" id="hud-exp-txt" style="font-size:9px">0 / 80</div>
            </div>
          </div>
          <div class="hud-res-row" id="hud-res">銀兩 80 G ｜ 鐵0 銀0 晶0 ｜ SP 0</div>
        </div>
      </div>

      <div class="autobattle-dock" id="autobattle-dock">
        <div class="autobattle-btn-row">
          <button
            type="button"
            class="autobattle-btn"
            id="btn-autobattle-toggle"
            data-tooltip="開啟／關閉自動掛機戰鬥（支援野外、無盡魔塔與試煉關卡）｜快捷鍵 B"
          >
            ⚔ 自動掛機
          </button>
          <button
            type="button"
            class="autobattle-gear-btn"
            id="btn-autobattle-gear"
            data-tooltip="自動掛機設定（技能循環、喝水門檻、紅圈閃避）"
            aria-label="自動掛機設定"
          >
            ⚙
          </button>
          <button
            type="button"
            class="autobattle-btn mount-toggle-btn"
            id="btn-mount-toggle"
            data-tooltip="上馬／下馬（跑圖移速加成，戰鬥或進副本自動下馬）｜快捷鍵 V"
          >
            🐎 坐騎
          </button>
        </div>
        <div class="autobattle-stats-bar" id="autobattle-stats" style="display:none">
          掛機 00:00｜擊殺 0｜+0 EXP｜+0G
        </div>
        <div class="autobattle-popover" id="autobattle-popover" style="display:none">
          <div class="autobattle-pop-title">⚙ 自動掛機設定</div>
          <label class="autobattle-opt-row">
            <input type="checkbox" id="ab-opt-skills" checked />
            <span>自動施放技能與二轉奧義</span>
          </label>
          <label class="autobattle-opt-row">
            <input type="checkbox" id="ab-opt-dodge" checked />
            <span>自動閃避 Boss 紅圈大招</span>
          </label>
          <div class="autobattle-range-row">
            <span>紅水門檻：HP &lt; <strong id="ab-hp-val">50</strong>%</span>
            <input type="range" id="ab-opt-hp" min="20" max="80" step="5" value="50" />
          </div>
          <div class="autobattle-range-row">
            <span>藍水門檻：MP &lt; <strong id="ab-mp-val">30</strong>%</span>
            <input type="range" id="ab-opt-mp" min="15" max="75" step="5" value="30" />
          </div>
        </div>
      </div>

      <div class="hud-buffs" id="hud-buffs"></div>
      <div class="combo-badge" id="hud-combo" style="display:none">2 COMBO!</div>

      <div class="party-hud-wrap" id="party-hud" style="display:none">
        <div class="party-hud-header" id="party-hud-header">🛡 小隊 [----]</div>
        <div class="party-hud-list" id="party-hud-list"></div>
        <button class="party-rally-btn" id="btn-party-rally" style="display:none">🧭 傳送至隊長身邊</button>
      </div>

      <div class="party-invite-banner" id="party-invite-banner" style="display:none">
        <div class="party-invite-text" id="party-invite-text">📨 收到組隊邀請！</div>
        <div class="party-invite-actions">
          <button class="btn-classic btn-jade" id="btn-invite-accept" style="padding:3px 11px;font-size:12px">接受</button>
          <button class="btn-classic btn-crimson" id="btn-invite-decline" style="padding:3px 10px;font-size:12px">拒絕</button>
        </div>
      </div>

      <div
        id="server-event-banner"
        style="display:none;position:absolute;top:max(8px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);z-index:26;pointer-events:none;max-width:min(44vw,380px);padding:3px 13px;border-radius:999px;background:linear-gradient(90deg,rgba(153,27,27,0.92),rgba(180,83,9,0.94),rgba(153,27,27,0.92));border:1.5px solid #fde047;box-shadow:0 0 12px rgba(245,158,11,0.55),0 2px 6px rgba(0,0,0,0.45);color:#fef9c3;font-size:12px;font-weight:900;letter-spacing:0.3px;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 3px rgba(0,0,0,0.85)"
      ></div>

      <div class="tower-hud-banner" id="tower-hud" style="display:none">
        <div class="tower-hud-info">
          <div class="tower-hud-title" id="tower-hud-title">🗼 無盡魔塔 第 1 層</div>
          <div class="tower-hud-meta" id="tower-hud-meta">剩餘魔物 4/4 ｜ ⏱ 90s</div>
        </div>
        <button class="btn-classic btn-gold" id="btn-tower-retreat" style="padding:4px 10px;font-size:11.5px;white-space:nowrap">
          🏆 領獎撤退
        </button>
      </div>

      <div class="boss-hud-wrap" id="boss-hud" style="display:none">
        <div class="boss-hud-title" id="boss-title">Lv.10 古墓骸骨魔王 [BOSS]</div>
        <div class="boss-hp-track">
          <div class="boss-hp-fill" id="boss-hp-fill" style="width:100%"></div>
          <div class="boss-hp-txt" id="boss-hp-txt">1450 / 1450</div>
        </div>
        <div class="boss-warn-bar" id="boss-warn" style="display:none"></div>
      </div>

      <div class="hud-right-stack" id="hud-right-stack">
        <div class="hud-top-right">
          <div class="hud-btn-wrap">
            <button class="btn-classic btn-jade" id="btn-hud-party" data-tooltip="即時 4 人組隊・共享經驗與共闖魔塔｜快捷鍵 P">👥 組隊 (P)</button>
            <span class="hud-badge party" id="badge-party" style="display:none">1/4</span>
          </div>
          <div class="hud-btn-wrap">
            <button class="btn-classic btn-indigo" id="btn-hud-guild" data-tooltip="公會系統・專屬稱號、等級光環、24 格公會倉庫與公會頻道｜快捷鍵 G">🏰 公會 (G)</button>
            <span class="hud-badge sp" id="badge-guild" style="display:none">!</span>
          </div>
          <div class="hud-btn-wrap">
            <button class="btn-classic btn-gold" id="btn-hud-mail" data-tooltip="好友郵箱（送裝／貨到付款）與全服拍賣行｜快捷鍵 M">✉ 郵箱/拍賣 (M)</button>
            <span class="hud-badge sp" id="badge-mail" style="display:none">1</span>
          </div>
          <button class="btn-classic btn-gold hud-secondary-btn" id="btn-hud-rank" data-tooltip="全服榮耀排行榜（魔塔層數／戰力／炎龍速刷）">🏆 排行</button>
          <div class="hud-btn-wrap">
            <button class="btn-classic btn-jade" id="btn-hud-quests" data-tooltip="委託佈告欄・查看進度與領獎｜快捷鍵 L">委託 (L)</button>
            <span class="hud-badge sp" id="badge-quest" style="display:none">!</span>
          </div>
          <div class="hud-btn-wrap">
            <button class="btn-classic btn-crimson" id="btn-hud-skills" data-tooltip="5 階職業技能樹・消耗 SP 升級與配置｜快捷鍵 K">技能樹 (K)</button>
            <span class="hud-badge sp" id="badge-sp" style="display:none">+1</span>
          </div>
          <div class="hud-btn-wrap">
            <button class="btn-classic btn-gold" id="btn-hud-char" data-tooltip="角色屬性配點、裝備詞條、背包與共用倉庫｜快捷鍵 C">角色／背包 (C)</button>
            <span class="hud-badge stat" id="badge-stat" style="display:none">+5</span>
          </div>
          <button class="btn-classic btn-wood hud-secondary-btn" id="btn-hud-save" data-tooltip="手動存檔、雲端同步與匯出／匯入存檔碼">存檔</button>
          <button class="btn-classic btn-wood hud-secondary-btn" id="btn-hud-touch" data-tooltip="切換電腦鍵鼠介面 / 手機觸控介面">觸控: 關</button>
          <button class="btn-classic btn-wood hud-secondary-btn" id="btn-hud-guide" data-tooltip="展開／收合電腦操作速查卡｜快捷鍵 H">? 操作</button>
          <button class="btn-classic btn-indigo hud-secondary-btn" id="btn-hud-menu" data-tooltip="自動存檔並返回主選單（切換角色槽位／帳號）">主選單</button>
          <button class="btn-classic btn-wood hud-more-btn" id="btn-hud-more" type="button">☰ 功能</button>
        </div>

        <div class="camera-dock" aria-label="3D 鏡頭與氛圍控制">
          <button class="cam-btn" id="btn-cam-left" data-tooltip="鏡頭左轉 45°｜快捷鍵 Q（或按住滑鼠右鍵拖曳）">⟲</button>
          <button class="cam-btn" id="btn-cam-right" data-tooltip="鏡頭右轉 45°｜快捷鍵 E（或按住滑鼠右鍵拖曳）">⟳</button>
          <button class="cam-btn" id="btn-cam-in" data-tooltip="拉近 3D 鏡頭｜滑鼠滾輪向上">＋</button>
          <button class="cam-btn" id="btn-cam-out" data-tooltip="拉遠 3D 鏡頭｜滑鼠滾輪向下">－</button>
          <button class="cam-btn cam-wide" id="btn-daytime" data-tooltip="切換日夜光影氛圍（晨光／黃昏／星夜）">☀晨光</button>
          <button class="cam-btn" id="btn-audio" data-tooltip="開關奇幻背景音樂與戰鬥音效">🔊</button>
        </div>

        <div class="minimap-row">
          <div class="minimap-side-col">
            <button type="button" class="mp-status-pill online-pill-btn" id="hud-mp-badge" data-tooltip="點擊查看全服在線玩家名單並快速邀請組隊">
              <span class="pulse-dot"></span>
              <span class="mp-pill-full" id="hud-mp-full">離線模式（1 人）</span>
              <span class="mp-pill-short" id="hud-mp-short">離線 1</span>
            </button>
            <div class="autosave-pill" id="hud-autosave">💾 已存檔</div>
          </div>
          <button class="btn-recall" id="btn-recall" data-tooltip="回城捲軸・立即返回晨光鎮（冷卻 15 秒）｜快捷鍵 T">🌀 回城<br/><span>(T)</span></button>
          <div class="minimap-wrap" id="minimap-wrap" data-tooltip="即時小地圖（金:自己 / 亮綠:隊友 / 青藍:玩家 / 青菱:傳送陣 / 紅:怪物 / 紫星:魔王）">
            <div class="minimap-title" id="minimap-title">🗺 晨光鎮</div>
            <canvas id="hud-minimap" width="136" height="72"></canvas>
          </div>
        </div>

        <div class="pc-guide-card" id="pc-guide-card" style="display:none">
          <div class="pc-guide-header">
            <span>🖱 電腦操作速查卡</span>
            <span class="pc-guide-hotkey">按 H 開關</span>
          </div>
          <div class="pc-guide-body">
            <div class="pc-guide-row"><span class="pc-kbd">左鍵點地</span><span>自動移動（金色光圈）</span></div>
            <div class="pc-guide-row"><span class="pc-kbd">左鍵點怪</span><span>鎖定紅環・走近自動普攻</span></div>
            <div class="pc-guide-row"><span class="pc-kbd">左鍵 NPC/礦</span><span>自動走近對話／採集／傳送</span></div>
            <div class="pc-guide-row"><span class="pc-kbd">右鍵拖曳 / QE</span><span>360° 旋轉視角・滾輪縮放</span></div>
            <div class="pc-guide-row"><span class="pc-kbd">WASD / 方向鍵</span><span>鍵盤自由移動（取消尋路）</span></div>
            <div class="pc-guide-row"><span class="pc-kbd">1–5 / 6–7</span><span>施放技能 ／ 喝紅藍藥水</span></div>
            <div class="pc-guide-row"><span class="pc-kbd">C/K/L/P/G/M</span><span>角色・技能・委託・組隊・公會・郵箱</span></div>
            <div class="pc-guide-row"><span class="pc-kbd">T / Enter / F</span><span>回城・聊天室・就近互動</span></div>
          </div>
          <button class="btn-classic btn-gold pc-guide-dismiss" id="btn-pc-guide-dismiss">
            ✔ 收合 / 記住了
          </button>
        </div>
      </div>

      <div id="chat-mount"></div>

      <button class="prompt-bar" id="hud-prompt" style="display:none">[F] 互動</button>

      <div class="mining-bar-wrap" id="hud-mining" style="display:none">
        <div class="mining-bar-title" id="hud-mining-title">正在採集礦脈... 0%</div>
        <div class="mining-track"><div class="mining-fill" id="hud-mining-fill" style="width:0%"></div></div>
      </div>

      <div class="toast-banner" id="hud-toast"></div>
      <div class="levelup-banner" id="hud-levelup-banner" aria-live="polite"></div>
      <div class="hud-parchment-tooltip" id="hud-tooltip" style="display:none"></div>

      <div class="desktop-hotbar" id="desktop-hotbar">
        ${[0, 1, 2, 3, 4]
          .map(
            (i) => `
          <button class="skill-slot" data-slot="${i}" data-tooltip="技能槽 ${i + 1}（左鍵點擊或按 ${i + 1} 施放）">
            <span class="slot-key">${i + 1}</span>
            <div class="slot-orb">${getActionIconSvg('lock')}</div>
            <div class="slot-sub">T${i + 1}</div>
            <div class="slot-cd-mask" style="--cd-deg:0deg"></div>
          </button>`,
          )
          .join('')}
        <button class="skill-slot ultimate-slot" id="slot-ultimate" style="display:none" data-tooltip="二轉專屬奧義（左鍵點擊或按 R 施放）">
          <span class="slot-key">R</span>
          <div class="slot-orb">${getActionIconSvg('lock')}</div>
          <div class="slot-sub">奧義</div>
          <div class="slot-cd-mask" style="--cd-deg:0deg"></div>
        </button>
        <div class="hotbar-sep"></div>
        <button class="skill-slot potion-slot-hp" id="slot-hp-pot" data-tooltip="飲用補血紅藥水（左鍵點擊或按 6）">
          <span class="slot-key">6</span>
          <div class="slot-orb potion-orb">${getActionIconSvg('hp_potion')}</div>
          <div id="desk-hp-label" class="sr-only">紅藥水</div>
          <div class="slot-sub potion-count-badge" id="desk-hp-count">×3</div>
        </button>
        <button class="skill-slot potion-slot-mp" id="slot-mp-pot" data-tooltip="飲用補魔藍藥水（左鍵點擊或按 7）">
          <span class="slot-key">7</span>
          <div class="slot-orb potion-orb">${getActionIconSvg('mp_potion')}</div>
          <div id="desk-mp-label" class="sr-only">藍藥水</div>
          <div class="slot-sub potion-count-badge" id="desk-mp-count">×3</div>
        </button>
      </div>

      <div class="touch-controls" id="touch-controls" style="display:none">
        <div class="joystick-zone" id="joy-zone">
          <div class="joystick-knob" id="joy-knob"></div>
        </div>

        <div class="touch-right-arc">
          <button class="touch-btn touch-atk" id="touch-atk" aria-label="普通攻擊">
            <div class="touch-icon-wrap" id="touch-atk-icon">${getAttackIconSvg('warrior')}</div>
            <span class="touch-mini-label">普攻</span>
          </button>
          ${touchArcCoords
            .map(
              (p, idx) => `
            <button class="touch-btn touch-skill" data-touch-slot="${idx}" style="right:${p.right}px;bottom:${p.bottom}px">
              <div class="touch-icon-wrap">${getActionIconSvg('lock')}</div>
              <span class="t-name"></span>
              <div class="slot-cd-mask" style="--cd-deg:0deg"></div>
            </button>`,
            )
            .join('')}
          <button class="touch-btn touch-ult" id="touch-ult" style="right:20px;bottom:148px;display:none">
            <div class="touch-icon-wrap">${getActionIconSvg('lock')}</div>
            <span class="t-name">奧義</span>
            <div class="slot-cd-mask" style="--cd-deg:0deg"></div>
          </button>
          <button class="touch-btn touch-interact" id="touch-interact" aria-label="互動／採集">
            <div class="touch-icon-wrap">${getActionIconSvg('interact')}</div>
            <span class="touch-mini-label">互動</span>
          </button>
          <button class="touch-btn touch-pot touch-pot-hp" id="touch-hp" aria-label="紅藥水">
            <div class="touch-icon-wrap">${getActionIconSvg('hp_potion')}</div>
            <span class="touch-pot-cnt" id="touch-hp-cnt">×3</span>
          </button>
          <button class="touch-btn touch-pot touch-pot-mp" id="touch-mp" aria-label="藍藥水">
            <div class="touch-icon-wrap">${getActionIconSvg('mp_potion')}</div>
            <span class="touch-pot-cnt" id="touch-mp-cnt">×3</span>
          </button>
        </div>
      </div>
    `;

    this.portraitImg = this.container.querySelector('#hud-portrait') as HTMLImageElement;
    this.lvBadge = this.container.querySelector('#hud-lv') as HTMLDivElement;
    this.classTitle = this.container.querySelector('#hud-class') as HTMLDivElement;
    this.zoneBadge = this.container.querySelector('#hud-zone') as HTMLDivElement;
    this.hpFill = this.container.querySelector('#hud-hp-fill') as HTMLDivElement;
    this.hpText = this.container.querySelector('#hud-hp-txt') as HTMLDivElement;
    this.mpFill = this.container.querySelector('#hud-mp-fill') as HTMLDivElement;
    this.mpText = this.container.querySelector('#hud-mp-txt') as HTMLDivElement;
    this.expFill = this.container.querySelector('#hud-exp-fill') as HTMLDivElement;
    this.expText = this.container.querySelector('#hud-exp-txt') as HTMLDivElement;
    this.resRow = this.container.querySelector('#hud-res') as HTMLDivElement;
    this.buffsRow = this.container.querySelector('#hud-buffs') as HTMLDivElement;
    this.comboEl = this.container.querySelector('#hud-combo') as HTMLDivElement;

    this.bossWrap = this.container.querySelector('#boss-hud') as HTMLDivElement;
    this.bossTitle = this.container.querySelector('#boss-title') as HTMLDivElement;
    this.bossHpFill = this.container.querySelector('#boss-hp-fill') as HTMLDivElement;
    this.bossHpTxt = this.container.querySelector('#boss-hp-txt') as HTMLDivElement;
    this.bossWarn = this.container.querySelector('#boss-warn') as HTMLDivElement;

    this.partyHudWrap = this.container.querySelector('#party-hud') as HTMLDivElement;
    this.partyHudHeader = this.container.querySelector('#party-hud-header') as HTMLDivElement;
    this.partyHudList = this.container.querySelector('#party-hud-list') as HTMLDivElement;
    this.partyRallyBtn = this.container.querySelector('#btn-party-rally') as HTMLButtonElement;
    this.partyInviteBanner = this.container.querySelector('#party-invite-banner') as HTMLDivElement;
    this.partyInviteText = this.container.querySelector('#party-invite-text') as HTMLDivElement;
    this.partyBadge = this.container.querySelector('#badge-party') as HTMLSpanElement;
    this.guildBadge = this.container.querySelector('#badge-guild') as HTMLSpanElement;
    this.mailBadge = this.container.querySelector('#badge-mail') as HTMLSpanElement;

    this.pcGuideBtn = this.container.querySelector('#btn-hud-guide') as HTMLButtonElement;
    this.pcGuideCard = this.container.querySelector('#pc-guide-card') as HTMLDivElement;
    this.tooltipEl = this.container.querySelector('#hud-tooltip') as HTMLDivElement;

    this.autoBattleBtn = this.container.querySelector('#btn-autobattle-toggle') as HTMLButtonElement;
    this.autoBattleGearBtn = this.container.querySelector('#btn-autobattle-gear') as HTMLButtonElement;
    this.autoBattleStatsEl = this.container.querySelector('#autobattle-stats') as HTMLDivElement;
    this.autoBattlePopoverEl = this.container.querySelector('#autobattle-popover') as HTMLDivElement;
    this.abOptSkills = this.container.querySelector('#ab-opt-skills') as HTMLInputElement;
    this.abOptDodge = this.container.querySelector('#ab-opt-dodge') as HTMLInputElement;
    this.abOptHp = this.container.querySelector('#ab-opt-hp') as HTMLInputElement;
    this.abOptMp = this.container.querySelector('#ab-opt-mp') as HTMLInputElement;
    this.abHpValEl = this.container.querySelector('#ab-hp-val') as HTMLElement;
    this.abMpValEl = this.container.querySelector('#ab-mp-val') as HTMLElement;

    this.autoBattleBtn.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_TOGGLE_AUTO_BATTLE);
    });
    this.mountToggleBtn = this.container.querySelector('#btn-mount-toggle') as HTMLButtonElement;
    this.mountToggleBtn.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_TOGGLE_MOUNT);
    });
    this.autoBattleGearBtn.addEventListener('click', () => {
      const open = this.autoBattlePopoverEl.style.display === 'none';
      this.autoBattlePopoverEl.style.display = open ? 'flex' : 'none';
    });
    this.abOptSkills.addEventListener('change', () => {
      EventBus.emit(GAME_EVENTS.ACTION_UPDATE_AUTO_BATTLE_SETTINGS, {
        autoSkills: this.abOptSkills.checked,
      });
    });
    this.abOptDodge.addEventListener('change', () => {
      EventBus.emit(GAME_EVENTS.ACTION_UPDATE_AUTO_BATTLE_SETTINGS, {
        dodgeBossAoe: this.abOptDodge.checked,
      });
    });
    this.abOptHp.addEventListener('input', () => {
      const v = Number(this.abOptHp.value);
      this.abHpValEl.textContent = `${v}`;
      EventBus.emit(GAME_EVENTS.ACTION_UPDATE_AUTO_BATTLE_SETTINGS, { hpThresholdPct: v });
    });
    this.abOptMp.addEventListener('input', () => {
      const v = Number(this.abOptMp.value);
      this.abMpValEl.textContent = `${v}`;
      EventBus.emit(GAME_EVENTS.ACTION_UPDATE_AUTO_BATTLE_SETTINGS, { mpThresholdPct: v });
    });

    this.towerWrap = this.container.querySelector('#tower-hud') as HTMLDivElement;
    this.towerTitle = this.container.querySelector('#tower-hud-title') as HTMLDivElement;
    this.towerMeta = this.container.querySelector('#tower-hud-meta') as HTMLDivElement;
    this.serverEventBannerEl = this.container.querySelector('#server-event-banner') as HTMLDivElement;

    this.questBadge = this.container.querySelector('#badge-quest') as HTMLSpanElement;
    this.spBadge = this.container.querySelector('#badge-sp') as HTMLSpanElement;
    this.statBadge = this.container.querySelector('#badge-stat') as HTMLSpanElement;
    this.touchToggleBtn = this.container.querySelector('#btn-hud-touch') as HTMLButtonElement;
    this.dayBtn = this.container.querySelector('#btn-daytime') as HTMLButtonElement;
    this.audioBtn = this.container.querySelector('#btn-audio') as HTMLButtonElement;
    this.minimapTitle = this.container.querySelector('#minimap-title') as HTMLDivElement;
    this.minimapCanvas = this.container.querySelector('#hud-minimap') as HTMLCanvasElement;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.recallBtn = this.container.querySelector('#btn-recall') as HTMLButtonElement;
    this.mpBadge = this.container.querySelector('#hud-mp-badge') as HTMLButtonElement;
    this.mpBadge.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.OPEN_ONLINE_PLAYERS);
    });
    this.autoSaveEl = this.container.querySelector('#hud-autosave') as HTMLDivElement;
    const chatMount = this.container.querySelector('#chat-mount') as HTMLElement;
    this.chatOverlay = new ChatOverlay(chatMount, this.touchEnabled);

    this.promptBar = this.container.querySelector('#hud-prompt') as HTMLButtonElement;
    this.miningWrap = this.container.querySelector('#hud-mining') as HTMLDivElement;
    this.miningTitle = this.container.querySelector('#hud-mining-title') as HTMLDivElement;
    this.miningFill = this.container.querySelector('#hud-mining-fill') as HTMLDivElement;
    this.toastEl = this.container.querySelector('#hud-toast') as HTMLDivElement;
    this.levelUpBannerEl = this.container.querySelector('#hud-levelup-banner') as HTMLDivElement;

    this.desktopBar = this.container.querySelector('#desktop-hotbar') as HTMLDivElement;
    this.desktopHpLabel = this.container.querySelector('#desk-hp-label') as HTMLDivElement;
    this.desktopHpCount = this.container.querySelector('#desk-hp-count') as HTMLDivElement;
    this.desktopMpLabel = this.container.querySelector('#desk-mp-label') as HTMLDivElement;
    this.desktopMpCount = this.container.querySelector('#desk-mp-count') as HTMLDivElement;

    this.container.querySelectorAll<HTMLButtonElement>('#desktop-hotbar [data-slot]').forEach((btn) => {
      const idx = Number(btn.dataset.slot);
      btn.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_CAST_SKILL_SLOT, { slotIndex: idx });
      });
      this.desktopSlots.push({
        root: btn,
        orb: btn.querySelector('.slot-orb') as HTMLDivElement,
        sub: btn.querySelector('.slot-sub') as HTMLDivElement,
        cd: btn.querySelector('.slot-cd-mask') as HTMLDivElement,
      });
    });

    const ultRoot = this.container.querySelector('#slot-ultimate') as HTMLButtonElement;
    ultRoot.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_CAST_ULTIMATE);
    });
    this.desktopUltSlot = {
      root: ultRoot,
      orb: ultRoot.querySelector('.slot-orb') as HTMLDivElement,
      sub: ultRoot.querySelector('.slot-sub') as HTMLDivElement,
      cd: ultRoot.querySelector('.slot-cd-mask') as HTMLDivElement,
    };

    const touchUltRoot = this.container.querySelector('#touch-ult') as HTMLButtonElement;
    touchUltRoot.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      EventBus.emit(GAME_EVENTS.ACTION_CAST_ULTIMATE);
    });
    this.touchUltBtn = {
      root: touchUltRoot,
      iconEl: touchUltRoot.querySelector('.touch-icon-wrap') as HTMLDivElement,
      nameEl: touchUltRoot.querySelector('.t-name') as HTMLSpanElement,
      cdEl: touchUltRoot.querySelector('.slot-cd-mask') as HTMLDivElement,
    };

    this.container.querySelector('#slot-hp-pot')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_USE_HP_POTION);
    });
    this.container.querySelector('#slot-mp-pot')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_USE_MP_POTION);
    });

    this.container.querySelector('#btn-tower-retreat')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_RETREAT_TOWER);
    });
    this.container.querySelector('#btn-hud-party')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.TOGGLE_PARTY_PANEL);
    });
    this.container.querySelector('#btn-hud-guild')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.TOGGLE_GUILD_PANEL);
    });
    this.container.querySelector('#btn-hud-mail')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.TOGGLE_MARKET_MAIL);
    });
    this.pcGuideBtn.addEventListener('click', () => {
      this.setPcGuideOpen(!this.pcGuideOpen, false);
    });
    this.container.querySelector('#btn-pc-guide-dismiss')?.addEventListener('click', () => {
      this.setPcGuideOpen(false, true);
      this.showToast('已收合操作速查卡（隨時可按 H 或點右上角「? 操作」重新開啟）', '#fde68a');
    });
    this.partyRallyBtn.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_PARTY_RALLY_TO_LEADER);
    });
    this.container.querySelector('#btn-invite-accept')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_PARTY_ACCEPT_INVITE);
    });
    this.container.querySelector('#btn-invite-decline')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_PARTY_DECLINE_INVITE);
    });
    this.container.querySelector('#btn-hud-rank')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.OPEN_LEADERBOARD);
    });
    this.container.querySelector('#btn-hud-quests')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.TOGGLE_QUEST_PANEL);
    });
    this.container.querySelector('#btn-hud-skills')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.TOGGLE_SKILL_TREE);
    });
    this.container.querySelector('#btn-hud-char')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.TOGGLE_CHAR_PANEL);
    });
    this.container.querySelector('#btn-hud-save')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.OPEN_SAVE_MANAGER);
    });
    const rightStackEl = this.container.querySelector('#hud-right-stack') as HTMLDivElement | null;
    const moreBtnEl = this.container.querySelector('#btn-hud-more') as HTMLButtonElement | null;
    moreBtnEl?.addEventListener('click', () => {
      if (!rightStackEl) return;
      const open = rightStackEl.classList.toggle('mobile-more-open');
      moreBtnEl.textContent = open ? '✕ 收合' : '☰ 功能';
    });
    rightStackEl?.querySelectorAll('.hud-secondary-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (rightStackEl.classList.contains('mobile-more-open')) {
          rightStackEl.classList.remove('mobile-more-open');
          if (moreBtnEl) moreBtnEl.textContent = '☰ 功能';
        }
      });
    });
    this.touchToggleBtn.addEventListener('click', () => {
      this.touchEnabled = !this.touchEnabled;
      if (this.touchEnabled) {
        this.pcGuideOpen = false;
      }
      this.applyControlMode();
      this.applyPcGuideVisibility();
      this.showToast(
        this.touchEnabled ? '已切換為手機雙弧觸控操作介面' : '已切換為電腦鍵鼠＋點控介面',
        '#fff4cf',
      );
    });
    this.container.querySelector('#btn-hud-menu')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_RETURN_MENU);
    });

    this.setupParchmentTooltips();

    this.container.querySelector('#btn-cam-left')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.CAMERA_ROTATE_STEP, { delta: Math.PI / 4 });
    });
    this.container.querySelector('#btn-cam-right')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.CAMERA_ROTATE_STEP, { delta: -Math.PI / 4 });
    });
    this.container.querySelector('#btn-cam-in')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.CAMERA_ZOOM_STEP, { delta: -2.4 });
    });
    this.container.querySelector('#btn-cam-out')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.CAMERA_ZOOM_STEP, { delta: 2.4 });
    });
    this.dayBtn.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_CYCLE_DAYTIME);
    });
    this.audioBtn.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_TOGGLE_AUDIO);
    });
    this.recallBtn.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_RECALL_TOWN);
    });

    this.promptBar.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.TOUCH_INTERACT);
    });

    this.touchLayer = this.container.querySelector('#touch-controls') as HTMLDivElement;
    this.joyZone = this.container.querySelector('#joy-zone') as HTMLDivElement;
    this.joyKnob = this.container.querySelector('#joy-knob') as HTMLDivElement;
    this.touchInteractBtn = this.container.querySelector('#touch-interact') as HTMLButtonElement;
    this.touchAtkIconEl = this.container.querySelector('#touch-atk-icon') as HTMLDivElement;
    this.touchHpText = this.container.querySelector('#touch-hp-cnt') as HTMLSpanElement;
    this.touchMpText = this.container.querySelector('#touch-mp-cnt') as HTMLSpanElement;

    this.container.querySelector('#touch-atk')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      EventBus.emit(GAME_EVENTS.TOUCH_BASIC_ATTACK);
    });
    this.touchInteractBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      EventBus.emit(GAME_EVENTS.TOUCH_INTERACT);
    });
    this.container.querySelector('#touch-hp')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      EventBus.emit(GAME_EVENTS.ACTION_USE_HP_POTION);
    });
    this.container.querySelector('#touch-mp')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      EventBus.emit(GAME_EVENTS.ACTION_USE_MP_POTION);
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-touch-slot]').forEach((btn) => {
      const idx = Number(btn.dataset.touchSlot);
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        EventBus.emit(GAME_EVENTS.ACTION_CAST_SKILL_SLOT, { slotIndex: idx });
      });
      this.touchSkillBtns.push({
        root: btn,
        iconEl: btn.querySelector('.touch-icon-wrap') as HTMLDivElement,
        nameEl: btn.querySelector('.t-name') as HTMLSpanElement,
        cdEl: btn.querySelector('.slot-cd-mask') as HTMLDivElement,
      });
    });

    this.setupJoystick();
  }

  private setupJoystick(): void {
    const maxRadius = 46;
    const updateStick = (clientX: number, clientY: number) => {
      const rect = this.joyZone.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(maxRadius, dist);
      const ang = Math.atan2(dy, dx);
      const ox = Math.cos(ang) * clamped;
      const oy = Math.sin(ang) * clamped;
      this.joyKnob.style.transform = `translate(calc(-50% + ${ox}px), calc(-50% + ${oy}px))`;
      if (dist > 6) {
        EventBus.emit(GAME_EVENTS.TOUCH_MOVE, { x: ox / maxRadius, y: oy / maxRadius });
      } else {
        EventBus.emit(GAME_EVENTS.TOUCH_MOVE, { x: 0, y: 0 });
      }
    };

    this.joyZone.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      this.joyPointerId = e.pointerId;
      this.joyZone.setPointerCapture(e.pointerId);
      updateStick(e.clientX, e.clientY);
    });

    this.joyZone.addEventListener('pointermove', (e: PointerEvent) => {
      if (this.joyPointerId !== e.pointerId) return;
      e.preventDefault();
      updateStick(e.clientX, e.clientY);
    });

    const release = (e: PointerEvent) => {
      if (this.joyPointerId !== e.pointerId) return;
      this.resetJoystick();
    };
    this.joyZone.addEventListener('pointerup', release);
    this.joyZone.addEventListener('pointercancel', release);
  }

  private resetJoystick(): void {
    this.joyPointerId = null;
    if (this.joyKnob) {
      this.joyKnob.style.transform = 'translate(-50%, -50%)';
    }
    EventBus.emit(GAME_EVENTS.TOUCH_MOVE, { x: 0, y: 0 });
  }

  private setupParchmentTooltips(): void {
    const targets = this.container.querySelectorAll<HTMLElement>('[data-tooltip]');
    targets.forEach((el) => {
      el.addEventListener('pointerenter', (e: PointerEvent) => {
        if (e.pointerType === 'touch' || this.touchEnabled || this.isModalOpen) return;
        const text = el.dataset.tooltip;
        if (!text) return;
        this.showTooltip(el, text);
      });
      el.addEventListener('pointerleave', () => this.hideTooltip());
      el.addEventListener('pointerdown', () => this.hideTooltip());
    });
  }

  private showTooltip(anchor: HTMLElement, text: string): void {
    if (!this.tooltipEl) return;
    this.tooltipEl.textContent = text;
    this.tooltipEl.style.display = 'block';
    const rect = anchor.getBoundingClientRect();
    const tipRect = this.tooltipEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = rect.left + rect.width / 2 - tipRect.width / 2;
    left = Math.max(8, Math.min(vw - tipRect.width - 8, left));

    // 下方有空間就貼在下方，否則貼在上方（例如底部快捷列）
    let top = rect.bottom + 8;
    if (top + tipRect.height > vh - 8) {
      top = Math.max(8, rect.top - tipRect.height - 8);
    }
    this.tooltipEl.style.left = `${Math.round(left)}px`;
    this.tooltipEl.style.top = `${Math.round(top)}px`;
  }

  private hideTooltip(): void {
    if (this.tooltipEl) {
      this.tooltipEl.style.display = 'none';
    }
  }

  private applyControlMode(): void {
    this.touchToggleBtn.textContent = `觸控: ${this.touchEnabled ? '開' : '關'}`;
    const showControls = !this.isModalOpen;
    this.desktopBar.style.display = !this.touchEnabled && showControls ? 'flex' : 'none';
    this.touchLayer.style.display = this.touchEnabled && showControls ? 'block' : 'none';
    this.chatOverlay?.setTouchMode(this.touchEnabled);
    this.applyPcGuideVisibility();
    if (!this.touchEnabled || !showControls) {
      this.resetJoystick();
    }
    if (this.touchEnabled || !showControls) {
      this.hideTooltip();
    }
  }

  private setupListeners(): void {
    EventBus.on(GAME_EVENTS.HUD_UPDATE, (payload: unknown) => {
      this.updateSnapshot(payload as HudSnapshot);
    });
    EventBus.on(GAME_EVENTS.TOGGLE_PC_GUIDE, () => {
      if (this.isModalOpen) return;
      this.setPcGuideOpen(!this.pcGuideOpen, false);
    });
    EventBus.on(GAME_EVENTS.TOAST, (payload: unknown) => {
      const { text, color } = payload as { text: string; color?: string };
      this.showToast(text, color);
    });
    EventBus.on(GAME_EVENTS.LEVEL_UP_BANNER, (payload: unknown) => {
      const { level, crossedLv30, gainedLevels } = payload as {
        level: number;
        crossedLv30?: boolean;
        gainedLevels?: number;
      };
      this.showLevelUpBanner(level, Boolean(crossedLv30), gainedLevels ?? 1);
    });
    EventBus.on(GAME_EVENTS.AUTO_SAVED, () => {
      this.autoSaveEl.classList.add('visible');
      window.clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = window.setTimeout(() => {
        this.autoSaveEl.classList.remove('visible');
      }, 1700);
    });
    EventBus.on(GAME_EVENTS.UI_MODAL_STATE, (payload: unknown) => {
      const { open } = payload as { open: boolean };
      this.isModalOpen = open;
      this.applyControlMode();
    });
    EventBus.on(GAME_EVENTS.SKILL_MP_FLASH, (payload: unknown) => {
      const { slotIndex } = payload as { slotIndex: number };
      const desk = this.desktopSlots[slotIndex]?.root;
      if (desk) {
        desk.classList.remove('mp-flash');
        void desk.offsetWidth;
        desk.classList.add('mp-flash');
      }
    });
  }

  private showLevelUpBanner(level: number, crossedLv30: boolean, gainedLevels = 1): void {
    const safeLevels = Math.max(1, Math.floor(gainedLevels));
    const statPts = safeLevels * 5;
    const spPts = safeLevels;
    const promoHtml = crossedLv30
      ? `<div class="levelup-banner-promo">✨ 已達 30 級！可回晨光鎮找「轉職導師 瑟蘭」進行二轉！</div>`
      : '';
    this.levelUpBannerEl.innerHTML = `
      <div class="levelup-banner-title">★ LEVEL UP! Lv.${level} ★</div>
      <div class="levelup-banner-sub">獲得 +${statPts} 屬性點 (C) ｜ +${spPts} 技能點 SP (K)</div>
      ${promoHtml}
    `;
    this.levelUpBannerEl.classList.remove('show');
    void this.levelUpBannerEl.offsetWidth;
    this.levelUpBannerEl.classList.add('show');
    window.clearTimeout(this.levelUpBannerTimer);
    this.levelUpBannerTimer = window.setTimeout(() => {
      this.levelUpBannerEl.classList.remove('show');
    }, crossedLv30 ? 3600 : 2500);
  }

  private showToast(text: string, color = '#fff6d1'): void {
    this.toastEl.textContent = text;
    this.toastEl.style.color = color;
    this.toastEl.classList.add('visible');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('visible');
    }, 2600);
  }

  private drawMinimap(m: MinimapSnapshot): void {
    const ctx = this.minimapCtx;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const sx = w / WORLD_WIDTH;
    const sy = h / WORLD_HEIGHT;
    const mapCfg = MAP_CONFIGS[m.mapId];
    const safeW = mapCfg.safeZoneRightX * sx;

    if (m.mapId === 'endless_tower') {
      ctx.fillStyle = '#140b24';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#3b2c5c';
      ctx.strokeStyle = '#a855f7';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(1600 * sx, 900 * sy, 430 * sy, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (m.mapId === 'frost_plains') {
      ctx.fillStyle = '#bae6fd';
      ctx.fillRect(0, 0, safeW, h);
      ctx.fillStyle = '#dbeafe';
      ctx.fillRect(safeW, 0, w - safeW, h);
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.ellipse(1650 * sx, 900 * sy, 420 * sx, 310 * sy, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#7dd3fc';
      ctx.beginPath();
      ctx.arc(2740 * sx, 900 * sy, 230 * sx, 0, Math.PI * 2);
      ctx.fill();
    } else if (m.mapId === 'molten_abyss') {
      ctx.fillStyle = '#4a3238';
      ctx.fillRect(0, 0, safeW, h);
      ctx.fillStyle = '#291518';
      ctx.fillRect(safeW, 0, w - safeW, h);
      ctx.fillStyle = '#ea580c';
      ctx.beginPath();
      ctx.ellipse(1520 * sx, 440 * sy, 260 * sx, 160 * sy, 0, 0, Math.PI * 2);
      ctx.ellipse(1720 * sx, 1380 * sy, 270 * sx, 160 * sy, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#9a3412';
      ctx.beginPath();
      ctx.arc(2760 * sx, 900 * sy, 260 * sx, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const ruinsX = 2460 * sx;
      ctx.fillStyle = '#c8bca6';
      ctx.fillRect(0, 0, safeW, h);
      ctx.fillStyle = '#4c8444';
      ctx.fillRect(safeW, 0, ruinsX - safeW, h);
      ctx.fillStyle = '#5a566b';
      ctx.fillRect(ruinsX, 0, w - ruinsX, h);

      ctx.strokeStyle = '#5c3820';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(safeW, 0);
      ctx.lineTo(safeW, 760 * sy);
      ctx.moveTo(safeW, 1040 * sy);
      ctx.lineTo(safeW, h);
      ctx.stroke();
    }

    // 礦脈點
    for (const o of m.ores) {
      if (!o.available) continue;
      ctx.fillStyle =
        o.oreType === 'dragon_crystal'
          ? '#fb7185'
          : o.oreType === 'mithril_ore'
            ? '#f0f9ff'
            : '#38bdf8';
      ctx.fillRect(o.x * sx - 1.5, o.y * sy - 1.5, 3, 3);
    }

    // 世界傳送陣（青色菱形）／試煉之塔傳送門（紫色菱形）
    for (const p of m.portals) {
      const px = p.x * sx;
      const py = p.y * sy;
      const isTower = p.id === 'portal_endless_tower';
      ctx.fillStyle = isTower ? '#c084fc' : '#22d3ee';
      ctx.strokeStyle = isTower ? '#3b0764' : '#083344';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, py - 4);
      ctx.lineTo(px + 4, py);
      ctx.lineTo(px, py + 4);
      ctx.lineTo(px - 4, py);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // NPC
    for (const n of m.npcs) {
      ctx.fillStyle = n.id === 'healer' ? '#2dd4bf' : n.id === 'merchant' ? '#f472b6' : '#facc15';
      ctx.beginPath();
      ctx.arc(n.x * sx, n.y * sy, 2.7, 0, Math.PI * 2);
      ctx.fill();
    }

    // 怪物與魔王
    for (const mon of m.monsters) {
      if (!mon.alive) continue;
      if (mon.isBoss) {
        ctx.fillStyle =
          m.mapId === 'molten_abyss' ? '#fb923c' : m.mapId === 'frost_plains' ? '#0284c7' : '#e879f9';
        ctx.beginPath();
        ctx.arc(mon.x * sx, mon.y * sy, 4.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 1.3;
        ctx.stroke();
      } else {
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(mon.x * sx, mon.y * sy, 2.0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 同圖遠端隊友（亮綠色圓點）與其他玩家（青藍色圓點）
    for (const rp of m.remotePlayers) {
      const isMate = Boolean(rp.isPartyMember);
      ctx.fillStyle = isMate ? '#22c55e' : '#2dd4bf';
      ctx.strokeStyle = isMate ? '#052e16' : '#042f2e';
      ctx.lineWidth = isMate ? 1.5 : 1.2;
      ctx.beginPath();
      ctx.arc(rp.x * sx, rp.y * sy, isMate ? 3.5 : 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 玩家自身金點與鏡頭朝向小扇
    const px = m.playerX * sx;
    const py = m.playerY * sy;
    ctx.fillStyle = 'rgba(254, 240, 138, 0.34)';
    ctx.beginPath();
    ctx.moveTo(px, py);
    const lookAngle = Math.atan2(-Math.cos(m.cameraYaw), -Math.sin(m.cameraYaw));
    ctx.arc(px, py, 11, lookAngle - 0.5, lookAngle + 0.5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#fef08a';
    ctx.strokeStyle = '#1f0d06';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(px, py, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  private escapeText(raw: string): string {
    return raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private updateSnapshot(s: HudSnapshot): void {
    const portraitKey = PortraitRenderer3D.buildKey(s.classId, s.gender, s.advancedClassId, s.isAwakened);
    if (this.portraitImg.dataset.tex !== portraitKey) {
      this.portraitImg.dataset.tex = portraitKey;
      const cached3d = PortraitRenderer3D.getCachedPortrait(s.classId, s.gender, s.advancedClassId, s.isAwakened);
      if (cached3d) {
        this.portraitImg.src = cached3d;
      } else {
        const texKey = getClassTextureKey(s.classId, s.gender);
        this.portraitImg.src = SpriteTextureFactory.getPortraitDataUrl(texKey);
        void PortraitRenderer3D.getPortraitDataUrl(s.classId, s.gender, s.advancedClassId, s.isAwakened).then((url) => {
          if (url && this.portraitImg.dataset.tex === portraitKey) {
            this.portraitImg.src = url;
          }
        });
      }
    }

    this.lvBadge.textContent = `${s.level}`;
    const myGuildPrefix = s.guild
      ? `<span style="color:${s.guild.color};font-weight:900">[${this.escapeText(s.guild.tag)}]</span> `
      : '';
    const awakenBadge = s.isAwakened ? `<span style="color:#fde047;font-weight:900">✦</span> ` : '';
    this.classTitle.innerHTML = `${myGuildPrefix}${awakenBadge}${this.escapeText(s.characterName)} · ${this.escapeText(s.className)}(${getGenderLabel(s.gender)})`;
    this.zoneBadge.textContent = s.zoneName;
    this.zoneBadge.classList.toggle('wild', s.zone === 'wilderness');

    this.hpFill.style.width = `${Math.max(0, Math.min(100, (s.hp / Math.max(1, s.maxHp)) * 100))}%`;
    this.hpText.textContent = `${s.hp} / ${s.maxHp}`;
    this.mpFill.style.width = `${Math.max(0, Math.min(100, (s.mp / Math.max(1, s.maxMp)) * 100))}%`;
    this.mpText.textContent = `${s.mp} / ${s.maxMp}`;
    const safeExp = Number.isFinite(s.exp) ? Math.max(0, Math.floor(s.exp)) : 0;
    const safeExpToNext = Number.isFinite(s.expToNext) ? Math.max(1, Math.floor(s.expToNext)) : 100;
    this.expFill.style.width = `${Math.max(0, Math.min(100, (safeExp / safeExpToNext) * 100))}%`;
    this.expText.textContent = `${safeExp} / ${safeExpToNext}`;
    this.resRow.textContent = `銀兩 ${s.gold}G ｜ 鐵${s.inventory.items.iron_ore} 銀${s.inventory.items.mithril_ore} 晶${s.inventory.items.dragon_crystal} ｜ SP ${s.skillPoints}`;

    // 自動掛機按鈕狀態、即時統計條與設定同步
    const ab = s.autoBattle;
    this.autoBattleBtn.classList.toggle('active', ab.enabled);
    this.autoBattleBtn.textContent = ab.enabled
      ? ab.pausedByManual
        ? '⚔ 掛機(手動)'
        : '⚔ 掛機中'
      : '⚔ 自動掛機';
    if (ab.enabled) {
      this.autoBattleStatsEl.style.display = 'block';
      if (ab.inSafeZone) {
        this.autoBattleStatsEl.textContent = '安全區待機・離開安全區或進入魔塔／試煉自動開打';
      } else {
        const mm = String(Math.floor(ab.elapsedSec / 60)).padStart(2, '0');
        const ss = String(ab.elapsedSec % 60).padStart(2, '0');
        this.autoBattleStatsEl.textContent = `掛機 ${mm}:${ss}｜擊殺 ${ab.kills}｜+${ab.expGained.toLocaleString()} EXP｜+${ab.goldGained.toLocaleString()}G`;
      }
    } else {
      this.autoBattleStatsEl.style.display = 'none';
    }
    if (this.abOptSkills.checked !== ab.settings.autoSkills) {
      this.abOptSkills.checked = ab.settings.autoSkills;
    }
    if (this.abOptDodge.checked !== ab.settings.dodgeBossAoe) {
      this.abOptDodge.checked = ab.settings.dodgeBossAoe;
    }
    if (Number(this.abOptHp.value) !== ab.settings.hpThresholdPct) {
      this.abOptHp.value = `${ab.settings.hpThresholdPct}`;
      this.abHpValEl.textContent = `${ab.settings.hpThresholdPct}`;
    }
    if (Number(this.abOptMp.value) !== ab.settings.mpThresholdPct) {
      this.abOptMp.value = `${ab.settings.mpThresholdPct}`;
      this.abMpValEl.textContent = `${ab.settings.mpThresholdPct}`;
    }

    // 坐騎按鈕狀態同步
    this.mountToggleBtn.classList.toggle('active', s.isMounted);
    this.mountToggleBtn.textContent = s.isMounted ? '🐎 騎乘中' : '🐎 坐騎';

    // 右上角公會徽章（會長／副會長顯示待審核人數；其餘成員不干擾）
    if (s.guild && (s.guild.myRole === 'leader' || s.guild.myRole === 'officer') && s.guild.pendingCount > 0) {
      this.guildBadge.style.display = 'inline-block';
      this.guildBadge.textContent = `${s.guild.pendingCount}`;
    } else {
      this.guildBadge.style.display = 'none';
    }

    // 右上角郵箱／拍賣未領取紅點徽章
    if (s.unreadMailCount > 0) {
      this.mailBadge.style.display = 'inline-block';
      this.mailBadge.textContent = s.unreadMailCount > 9 ? '9+' : `${s.unreadMailCount}`;
    } else {
      this.mailBadge.style.display = 'none';
    }

    // 右上角組隊人數徽章與左側隊友狀態欄
    if (s.party) {
      this.partyBadge.style.display = 'inline-block';
      this.partyBadge.textContent = `${s.party.members.length}/${s.party.maxMembers}`;
      this.partyHudWrap.style.display = 'flex';
      const bonusStr = s.party.expBonusPct > 0 ? ` · EXP+${s.party.expBonusPct}%` : '';
      this.partyHudHeader.textContent = `🛡 小隊 [${s.party.code}] (${s.party.members.length}/${s.party.maxMembers})${bonusStr}`;

      const teammates = s.party.members.filter((m) => m.uid !== s.party!.myUid);
      const partyHash = JSON.stringify(
        teammates.map((m) => [
          m.uid,
          m.name,
          m.level,
          m.hp,
          m.maxHp,
          m.mp,
          m.maxMp,
          m.mapId,
          m.guildTag ?? '',
          m.uid === s.party!.leaderUid,
        ]),
      );
      if (partyHash !== this.lastPartyHudHash) {
        this.lastPartyHudHash = partyHash;
        if (teammates.length === 0) {
          this.partyHudList.innerHTML = `<div class="party-hud-empty">代碼 <strong>${s.party.code}</strong> · 等待隊友加入...</div>`;
        } else {
          this.partyHudList.innerHTML = teammates
            .map((m) => {
              const cls = CLASS_CONFIGS[m.classId];
              const mapLabel = MAP_CONFIGS[m.mapId]?.shortName ?? m.mapId;
              const isLeader = m.uid === s.party!.leaderUid;
              const hpPct = Math.max(0, Math.min(100, Math.round((m.hp / Math.max(1, m.maxHp)) * 100)));
              const mpPct = Math.max(0, Math.min(100, Math.round((m.mp / Math.max(1, m.maxMp)) * 100)));
              const gTagHtml = m.guildTag
                ? `<span style="color:${m.guildColor || '#fbbf24'};font-weight:900;margin-right:2px">[${this.escapeText(m.guildTag)}]</span>`
                : '';
              return `
                <div class="party-member-card">
                  <div class="pm-top">
                    <span class="pm-name">${isLeader ? '👑 ' : ''}${gTagHtml}${this.escapeText(m.name)}</span>
                    <span class="pm-meta" style="color:${cls?.accentHex ?? '#86efac'}">${cls?.name ?? ''} Lv.${m.level}</span>
                  </div>
                  <div class="pm-bars">
                    <div class="pm-bar-track"><div class="pm-bar-fill hp" style="width:${hpPct}%"></div></div>
                    <div class="pm-bar-track"><div class="pm-bar-fill mp" style="width:${mpPct}%"></div></div>
                  </div>
                  <div class="pm-bottom">
                    <span>HP ${m.hp}/${m.maxHp}</span>
                    <span class="pm-map">📍 ${this.escapeText(mapLabel)}</span>
                  </div>
                </div>
              `;
            })
            .join('');
        }
      }

      if (!s.party.isLeader) {
        this.partyRallyBtn.style.display = 'block';
        if (s.rallyCooldownMs > 0) {
          const sec = Math.ceil(s.rallyCooldownMs / 1000);
          this.partyRallyBtn.disabled = true;
          this.partyRallyBtn.textContent = `🧭 集合冷卻 (${sec}s)`;
        } else {
          this.partyRallyBtn.disabled = false;
          this.partyRallyBtn.textContent = '🧭 傳送至隊長身邊';
        }
      } else {
        this.partyRallyBtn.style.display = 'none';
      }
    } else {
      this.partyBadge.style.display = 'none';
      this.partyHudWrap.style.display = 'none';
      this.lastPartyHudHash = '';
    }

    // 頂部組隊邀請通知條（15 秒自動消失）
    const inv = s.incomingInvite;
    if (inv) {
      this.partyInviteBanner.style.display = 'flex';
      if (this.lastInviteId !== inv.id) {
        this.lastInviteId = inv.id;
        const clsName = CLASS_CONFIGS[inv.fromClassId]?.name ?? inv.fromClassId;
        this.partyInviteText.innerHTML = `📨 <strong>${this.escapeText(inv.fromName)}</strong>（${clsName} Lv.${inv.fromLevel}）邀請你加入小隊 <strong>[${inv.partyCode}]</strong>！`;
      }
    } else {
      this.partyInviteBanner.style.display = 'none';
      this.lastInviteId = null;
    }

    const readyQuests = QUEST_LIST.filter((q) => {
      const p = s.quests[q.id];
      return p && !p.claimed && p.progress >= q.targetCount;
    }).length;
    this.questBadge.style.display = readyQuests > 0 ? 'inline-block' : 'none';
    this.questBadge.textContent = `${readyQuests}`;

    this.spBadge.style.display = s.skillPoints > 0 ? 'inline-block' : 'none';
    this.spBadge.textContent = `+${s.skillPoints}`;
    this.statBadge.style.display = s.statPoints > 0 ? 'inline-block' : 'none';
    this.statBadge.textContent = `+${s.statPoints}`;

    const dayIcon = s.dayTimeLabel === '星夜' ? '🌙' : s.dayTimeLabel === '黃昏' ? '🌇' : '☀';
    this.dayBtn.textContent = `${dayIcon}${s.dayTimeLabel}`;
    this.audioBtn.textContent = s.audioMuted ? '🔇' : '🔊';

    const inArenaInstance = Boolean(s.tower?.active || s.trial?.active);
    const nextRecallState = inArenaInstance
      ? 'tower_retreat'
      : s.recallCooldownMs > 0
        ? `cd_${Math.ceil(s.recallCooldownMs / 1000)}`
        : 'ready';
    if (this.recallBtn.dataset.state !== nextRecallState) {
      this.recallBtn.dataset.state = nextRecallState;
      if (inArenaInstance) {
        this.recallBtn.disabled = false;
        this.recallBtn.innerHTML = `🏆 撤退<br/><span>(T)</span>`;
      } else if (s.recallCooldownMs > 0) {
        const sec = Math.ceil(s.recallCooldownMs / 1000);
        this.recallBtn.disabled = true;
        this.recallBtn.innerHTML = `<span class="recall-svg-mini">${getActionIconSvg('recall')}</span><span>${sec}s</span>`;
      } else {
        this.recallBtn.disabled = false;
        this.recallBtn.innerHTML = `<span class="recall-svg-mini">${getActionIconSvg('recall')}</span><span>回城(T)</span>`;
      }
    }

    if (s.tower?.active) {
      this.towerWrap.style.display = 'flex';
      const coopTag = s.tower.isPartyCoop ? `【${s.tower.partyMemberCount ?? 2}人共鬥】` : '';
      const bossTag = s.tower.isBossFloor ? '【頭目層・必掉專屬神裝】' : '';
      this.towerTitle.textContent = `🗼 無盡魔塔${coopTag} 第 ${s.tower.floor} / ${s.tower.maxFloor} 層 ${bossTag}`;
      if (s.tower.clearingCountdownMs !== null) {
        const nextSec = Math.max(1, Math.ceil(s.tower.clearingCountdownMs / 1000));
        this.towerMeta.textContent =
          s.tower.floor >= s.tower.maxFloor
            ? `👑 50 層通關！${nextSec} 秒後凱旋回城`
            : `✨ 通關！${nextSec} 秒後進第 ${s.tower.floor + 1} 層 ｜ 戰利品 ${s.tower.sessionDropsCount} 件`;
      } else {
        const remSec = Math.ceil(s.tower.remainingMs / 1000);
        this.towerMeta.textContent = `剩餘魔物 ${s.tower.monstersRemaining}/${s.tower.monstersTotal} ｜ ⏱ ${remSec}s ｜ 已掉裝備 ${s.tower.sessionDropsCount} 件`;
      }
    } else if (s.trial?.active) {
      this.towerWrap.style.display = 'flex';
      const remSec = Math.ceil(s.trial.remainingMs / 1000);
      const elapsedSec = Math.max(0, Math.round((s.trial.totalMs - s.trial.remainingMs) / 1000));
      const curStarHint = elapsedSec <= 45 ? '★★★' : elapsedSec <= 75 ? '★★☆' : '★☆☆';
      this.towerTitle.textContent = `⚔ 試煉關卡：${s.trial.name}`;
      this.towerMeta.textContent = `剩餘目標 ${s.trial.monstersRemaining}/${s.trial.monstersTotal} ｜ ⏱ 剩餘 ${remSec}s ｜ 預期評價 ${curStarHint}`;
    } else {
      this.towerWrap.style.display = 'none';
    }

    if (s.comboCount >= 2) {
      this.comboEl.style.display = 'block';
      this.comboEl.textContent = `${s.comboCount} COMBO!`;
    } else {
      this.comboEl.style.display = 'none';
    }

    if (s.activeBoss) {
      this.bossWrap.style.display = 'flex';
      this.bossTitle.textContent = `Lv.${s.activeBoss.level} ${s.activeBoss.name} · ${s.activeBoss.title}`;
      const pct = Math.max(0, Math.min(100, (s.activeBoss.hp / Math.max(1, s.activeBoss.maxHp)) * 100));
      this.bossHpFill.style.width = `${pct}%`;
      this.bossHpTxt.textContent = `${s.activeBoss.hp} / ${s.activeBoss.maxHp}`;
      if (s.activeBoss.castingLabel) {
        this.bossWarn.style.display = 'block';
        this.bossWarn.textContent = s.activeBoss.castingLabel;
      } else {
        this.bossWarn.style.display = 'none';
      }
    } else {
      this.bossWrap.style.display = 'none';
    }

    // 雲端全服倍率活動橫幅（僅在倍率 > 1 或自訂 bannerText 有字時顯示，避開頂部 Boss／魔塔列）
    const srvEvt = getServerEventSettings();
    const hasEventBanner =
      srvEvt.expMultiplier > 1 ||
      srvEvt.goldMultiplier > 1 ||
      srvEvt.dropMultiplier > 1 ||
      srvEvt.bannerText.length > 0;
    if (hasEventBanner) {
      let bannerLabel = srvEvt.bannerText;
      if (!bannerLabel) {
        const parts: string[] = [];
        if (srvEvt.expMultiplier > 1) parts.push(`經驗 ×${srvEvt.expMultiplier}`);
        if (srvEvt.goldMultiplier > 1) parts.push(`金幣 ×${srvEvt.goldMultiplier}`);
        if (srvEvt.dropMultiplier > 1) parts.push(`掉寶 ×${srvEvt.dropMultiplier}`);
        bannerLabel = `🔥 限時活動：${parts.join('｜')}`;
      }
      if (this.serverEventBannerEl.textContent !== bannerLabel) {
        this.serverEventBannerEl.textContent = bannerLabel;
      }
      const topOccupied = Boolean(s.activeBoss || inArenaInstance || inv);
      this.serverEventBannerEl.style.top = topOccupied
        ? 'calc(max(10px, env(safe-area-inset-top)) + 64px)'
        : 'max(8px, env(safe-area-inset-top))';
      this.serverEventBannerEl.style.display = 'block';
    } else {
      this.serverEventBannerEl.style.display = 'none';
    }

    const mpFull = this.mpBadge.querySelector('#hud-mp-full') as HTMLSpanElement | null;
    const mpShort = this.mpBadge.querySelector('#hud-mp-short') as HTMLSpanElement | null;
    if (s.multiplayer.online) {
      if (mpFull) {
        mpFull.textContent = `在線 ${s.multiplayer.globalOnlineCount}（本圖 ${s.multiplayer.playerCount}）`;
      }
      if (mpShort) {
        mpShort.textContent = `在線 ${s.multiplayer.globalOnlineCount}`;
      }
    } else {
      if (mpFull) {
        mpFull.textContent = s.multiplayer.modeLabel;
      }
      if (mpShort) {
        mpShort.textContent = '離線 1';
      }
    }
    this.mpBadge.classList.toggle('online', s.multiplayer.online);
    this.chatOverlay.setOnlineMode(s.multiplayer.online);
    this.chatOverlay.setInParty(Boolean(s.party));
    this.chatOverlay.setInGuild(Boolean(s.guild));

    this.minimapTitle.textContent = `🗺 ${s.minimap.mapName}`;
    this.drawMinimap(s.minimap);

    this.buffsRow.innerHTML = s.activeBuffs
      .map(
        (b) => `<div class="buff-pill" style="color:${b.color}">【${b.label} ${b.remainingSec.toFixed(1)}s】</div>`,
      )
      .join('');

    // 手機端普攻鍵依職業切換專屬武器 SVG 圖示
    if (this.touchAtkIconEl.dataset.iconKey !== s.classId) {
      this.touchAtkIconEl.dataset.iconKey = s.classId;
      this.touchAtkIconEl.innerHTML = getAttackIconSvg(s.classId);
    }

    s.skillSlots.forEach((slot, idx) => {
      const ratio =
        slot.cooldownTotalMs > 0
          ? Math.max(0, Math.min(1, slot.cooldownRemainingMs / slot.cooldownTotalMs))
          : 0;
      const deg = Math.round(ratio * 360);
      const onCd = slot.cooldownRemainingMs > 50;
      const lowMp = slot.unlocked && s.mp < slot.mpCost;
      const cdStr = onCd ? `${(slot.cooldownRemainingMs / 1000).toFixed(1)}` : '';
      const iconKey = slot.unlocked && slot.skillId ? slot.skillId : 'lock';
      const iconSvg = slot.unlocked && slot.skillId ? getSkillIconSvg(slot.skillId) : getActionIconSvg('lock');

      const desk = this.desktopSlots[idx];
      if (desk) {
        desk.root.classList.toggle('locked', !slot.unlocked);
        desk.root.classList.toggle('low-mp', lowMp);
        if (desk.orb.dataset.iconKey !== iconKey) {
          desk.orb.dataset.iconKey = iconKey;
          desk.orb.innerHTML = iconSvg;
        }
        desk.sub.textContent = slot.unlocked ? `${slot.mpCost} MP` : `T${slot.tier}`;
        desk.sub.style.color = lowMp ? '#7dd3fc' : slot.unlocked ? '#fde68a' : '#a89074';
        desk.cd.style.setProperty('--cd-deg', `${deg}deg`);
        desk.cd.textContent = cdStr;
        desk.root.dataset.tooltip = slot.unlocked
          ? `${slot.name} Lv.${slot.level}（耗魔 ${slot.mpCost} MP）｜左鍵點擊或按 ${idx + 1} 施放`
          : `${slot.name}（尚未解鎖・按 K 開啟技能樹）`;
      }

      const touch = this.touchSkillBtns[idx];
      if (touch) {
        touch.root.classList.toggle('locked', !slot.unlocked);
        touch.root.classList.toggle('low-mp', lowMp);
        if (touch.iconEl.dataset.iconKey !== iconKey) {
          touch.iconEl.dataset.iconKey = iconKey;
          touch.iconEl.innerHTML = iconSvg;
        }
        touch.nameEl.textContent = slot.unlocked ? slot.shortName : '';
        touch.cdEl.style.setProperty('--cd-deg', `${deg}deg`);
        touch.cdEl.textContent = cdStr;
      }
    });

    // 第 6 格二轉專屬奧義槽（R 鍵／手機奧義圓鈕）
    if (s.ultimateSlot && s.ultimateSlot.unlocked) {
      const ult = s.ultimateSlot;
      const ratio =
        ult.cooldownTotalMs > 0
          ? Math.max(0, Math.min(1, ult.cooldownRemainingMs / ult.cooldownTotalMs))
          : 0;
      const deg = Math.round(ratio * 360);
      const onCd = ult.cooldownRemainingMs > 50;
      const lowMp = s.mp < ult.mpCost;
      const cdStr = onCd ? `${(ult.cooldownRemainingMs / 1000).toFixed(1)}` : '';
      const ultIconId = ult.advancedClassId ? ADVANCED_CLASS_CONFIGS[ult.advancedClassId]?.ultimateId ?? 'lock' : 'lock';
      const ultSvg = getSkillIconSvg(ultIconId);

      const isAwk = Boolean(ult.isAwakened);
      this.desktopUltSlot.root.style.display = 'flex';
      this.desktopUltSlot.root.classList.toggle('low-mp', lowMp);
      this.desktopUltSlot.root.classList.toggle('awakened', isAwk);
      if (this.desktopUltSlot.orb.dataset.iconKey !== ultIconId) {
        this.desktopUltSlot.orb.dataset.iconKey = ultIconId;
        this.desktopUltSlot.orb.innerHTML = ultSvg;
      }
      this.desktopUltSlot.sub.textContent = `${ult.mpCost} MP`;
      this.desktopUltSlot.sub.style.color = lowMp ? '#7dd3fc' : isAwk ? '#fda4af' : '#fde047';
      this.desktopUltSlot.cd.style.setProperty('--cd-deg', `${deg}deg`);
      this.desktopUltSlot.cd.textContent = cdStr;
      this.desktopUltSlot.root.dataset.tooltip = `${isAwk ? '🔥 覺醒神話奧義' : '★ 二轉奧義'}【${ult.name}】（耗魔 ${ult.mpCost} MP）｜${ult.description}｜左鍵點擊或按 R 施放`;

      this.touchUltBtn.root.style.display = 'flex';
      this.touchUltBtn.root.classList.toggle('low-mp', lowMp);
      this.touchUltBtn.root.classList.toggle('awakened', isAwk);
      if (this.touchUltBtn.iconEl.dataset.iconKey !== ultIconId) {
        this.touchUltBtn.iconEl.dataset.iconKey = ultIconId;
        this.touchUltBtn.iconEl.innerHTML = ultSvg;
      }
      this.touchUltBtn.nameEl.textContent = ult.shortName;
      this.touchUltBtn.cdEl.style.setProperty('--cd-deg', `${deg}deg`);
      this.touchUltBtn.cdEl.textContent = cdStr;
    } else {
      this.desktopUltSlot.root.style.display = 'none';
      this.touchUltBtn.root.style.display = 'none';
    }

    const hpTotal = s.inventory.items.hp_potion + s.inventory.items.hp_potion_lg;
    const mpTotal = s.inventory.items.mp_potion + s.inventory.items.mp_potion_lg;
    const usingLgHp = s.level >= 10 && s.inventory.items.hp_potion_lg > 0;
    const usingLgMp = s.level >= 10 && s.inventory.items.mp_potion_lg > 0;
    this.desktopHpLabel.textContent = usingLgHp ? '高級紅藥水' : '紅藥水';
    this.desktopMpLabel.textContent = usingLgMp ? '高級藍藥水' : '藍藥水';
    this.desktopHpCount.textContent = `×${hpTotal}`;
    this.desktopMpCount.textContent = `×${mpTotal}`;
    this.touchHpText.textContent = `×${hpTotal}`;
    this.touchMpText.textContent = `×${mpTotal}`;
    this.touchInteractBtn.classList.toggle('active', Boolean(s.nearbyPrompt));

    if (s.miningProgress !== null && !this.isModalOpen) {
      this.miningWrap.style.display = 'block';
      this.miningTitle.textContent = `正在採集礦脈... ${Math.round(s.miningProgress * 100)}%`;
      this.miningFill.style.width = `${Math.round(s.miningProgress * 100)}%`;
      this.promptBar.style.display = 'none';
    } else {
      this.miningWrap.style.display = 'none';
      if (s.nearbyPrompt && !this.isModalOpen) {
        this.promptBar.style.display = 'block';
        this.promptBar.textContent = s.nearbyPrompt;
      } else {
        this.promptBar.style.display = 'none';
      }
    }
  }
}
