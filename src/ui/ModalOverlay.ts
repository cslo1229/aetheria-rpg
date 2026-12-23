import { CLASS_CONFIGS, getGenderLabel } from '../config/classes';
import { ENABLE_DEBUG_TOOLS, getProfessionExpToNext } from '../config/gameConfig';
import {
  EQUIP_QUALITY_META,
  formatAffixLabel,
  GEAR_CONFIGS,
  GEAR_SLOT_LABELS,
  getReforgeCost,
  MYTHIC_PERK_META,
  SHOP_GEAR_LIST,
  SHOP_POTION_PRICES,
} from '../config/gear';
import { ITEM_CONFIGS } from '../config/items';
import { MAP_CONFIGS, MAP_LIST } from '../config/mapConfig';
import { QUEST_LIST } from '../config/quests';
import { getSkillsForClass, getSkillUnlockCheck, MAX_SKILL_LEVEL } from '../config/skills';
import {
  computeWeaponTotalAttack,
  getCraftableWeaponsForClass,
  getEnhanceAttackGainPerLevel,
  getWeaponEnhanceCost,
  getWeaponEnhanceSuccessRate,
  MAX_ENHANCE_LEVEL,
  WEAPON_CONFIGS,
} from '../config/weapons';
import { EventBus, GAME_EVENTS } from '../systems/EventBus';
import { LeaderboardSystem } from '../systems/LeaderboardSystem';
import { SaveSystem } from '../systems/SaveSystem';
import { SHARED_STASH_MAX_SLOTS, SharedStashSystem } from '../systems/SharedStashSystem';
import {
  EquipAffix,
  EquipQuality,
  GearId,
  GearSlot,
  HudSnapshot,
  ItemId,
  LeaderboardBoardId,
  LeaderboardEntry,
  MapId,
  MythicPerkId,
  SaveData,
  StatKey,
  WeaponId,
} from '../types/game';

type ActiveModal =
  | 'none'
  | 'character'
  | 'skillTree'
  | 'blacksmith'
  | 'shop'
  | 'quests'
  | 'portal'
  | 'towerEntry'
  | 'sharedStash'
  | 'leaderboard'
  | 'saveManager'
  | 'party';
type BlacksmithTab = 'enhance' | 'craft' | 'reforge';
type ShopTab = 'potions' | 'gear';

const RARITY_BADGE: Record<string, { label: string; color: string }> = {
  common: { label: '普通', color: '#475569' },
  rare: { label: '精良', color: '#2563eb' },
  epic: { label: '史詩', color: '#9333ea' },
  legendary: { label: '傳說', color: '#ea580c' },
  mythic: { label: '神話', color: '#dc2626' },
};

/**
 * 清晰銳利的 HTML/CSS 彈窗系統：
 * 1. 角色冊（四維配點、戰力與總詞條加成、神話特效、一鍵分解、頭飾／披甲／飾品、行囊武器、[DEV] +5 級）
 * 2. 5 階連線技能樹（T1–T5 升級與裝備）
 * 3. 鐵匠巴隆的鑄劍坊（T1–T5 武器強化、秘銀／龍晶鍛造、裝備詞條洗鍊／重鑄）
 * 4. 雜貨防具商瑪莎（普／高級藥水與 15 件防具飾品）
 * 5. 晨光鎮委託佈告欄（9 大成長委託進度與領獎）
 * 6. 世界傳送門 & 無盡魔塔入口（單人／4 人組隊全隊挑戰 1–50 層）
 * 7. 24 格帳號共用倉庫（跨角色槽位互通裝備）
 * 8. Firestore 全服三榜排行榜（魔塔層數／綜合戰力／深淵炎龍速刷）
 * 9. 4 人即時小隊管理視窗（4 碼組隊碼、同圖邀請、轉移隊長、踢出與一鍵集合）
 * 10. 存檔與跨裝置同步管理
 */
export class ModalOverlay {
  private snapshot: HudSnapshot | null = null;
  private activeModal: ActiveModal = 'none';
  private blacksmithTab: BlacksmithTab = 'enhance';
  private shopTab: ShopTab = 'potions';
  private leaderboardTab: LeaderboardBoardId = 'tower_floor';
  private leaderboardState: {
    loading: boolean;
    offline: boolean;
    error?: string;
    entries: LeaderboardEntry[];
  } = { loading: false, offline: false, entries: [] };
  private selectedSkillTier = 1;
  private selectedReforgeTarget: { kind: 'weapon' | 'gear'; key: string } | null = null;
  private lastHash = '';

  constructor(
    private readonly container: HTMLElement,
    private readonly getSaveSnapshot?: () => SaveData | null,
  ) {
    this.setupListeners();
  }

  private renderQualityPill(quality: EquipQuality): string {
    const meta = EQUIP_QUALITY_META[quality] ?? EQUIP_QUALITY_META.common;
    return `<span class="quality-pill" style="background:${meta.bg};color:${meta.color};border-color:${meta.color}">${meta.label}</span>`;
  }

  private renderMythicPerkPill(perkId?: MythicPerkId): string {
    if (!perkId || !MYTHIC_PERK_META[perkId]) return '';
    return `<div class="mythic-perk-pill">🔥 ${MYTHIC_PERK_META[perkId].label}</div>`;
  }

  private renderAffixChips(affixes: EquipAffix[]): string {
    if (!affixes || affixes.length === 0) {
      return `<div class="affix-empty">無附加詞條（可至鐵匠巴隆「詞條洗鍊」重鑄）</div>`;
    }
    return `<div class="affix-list">${affixes
      .map((a) => `<span class="affix-chip">${formatAffixLabel(a)}</span>`)
      .join('')}</div>`;
  }

  private setupListeners(): void {
    EventBus.on(GAME_EVENTS.HUD_UPDATE, (payload: unknown) => {
      this.snapshot = payload as HudSnapshot;
      if (
        this.activeModal !== 'none' &&
        this.activeModal !== 'saveManager' &&
        this.activeModal !== 'leaderboard'
      ) {
        this.render(false);
      }
    });
    EventBus.on(GAME_EVENTS.TOGGLE_CHAR_PANEL, () => this.toggle('character'));
    EventBus.on(GAME_EVENTS.TOGGLE_SKILL_TREE, () => this.toggle('skillTree'));
    EventBus.on(GAME_EVENTS.TOGGLE_QUEST_PANEL, () => this.toggle('quests'));
    EventBus.on(GAME_EVENTS.TOGGLE_PARTY_PANEL, () => this.toggle('party'));
    EventBus.on(GAME_EVENTS.OPEN_BLACKSMITH, () => this.open('blacksmith'));
    EventBus.on(GAME_EVENTS.OPEN_SHOP, () => this.open('shop'));
    EventBus.on(GAME_EVENTS.OPEN_PORTAL, () => this.open('portal'));
    EventBus.on(GAME_EVENTS.OPEN_TOWER_ENTRY, () => this.open('towerEntry'));
    EventBus.on(GAME_EVENTS.OPEN_SHARED_STASH, () => this.open('sharedStash'));
    EventBus.on(GAME_EVENTS.OPEN_LEADERBOARD, () => {
      this.open('leaderboard');
      void this.loadLeaderboardTab(this.leaderboardTab, false);
    });
    EventBus.on(GAME_EVENTS.OPEN_SAVE_MANAGER, () => this.open('saveManager'));
    EventBus.on(GAME_EVENTS.CLOSE_MODALS, () => this.close());
    EventBus.on(GAME_EVENTS.ACTION_RETURN_MENU, () => this.close());
  }

  private async loadLeaderboardTab(boardId: LeaderboardBoardId, forceRefresh: boolean): Promise<void> {
    this.leaderboardTab = boardId;
    this.leaderboardState = { loading: true, offline: false, entries: [] };
    if (this.activeModal === 'leaderboard') this.render(true);

    const res = await LeaderboardSystem.fetchBoard(boardId, forceRefresh);
    if (this.leaderboardTab !== boardId) return;
    this.leaderboardState = {
      loading: false,
      offline: res.offline,
      error: res.error,
      entries: res.entries,
    };
    if (this.activeModal === 'leaderboard') this.render(true);
  }

  private toggle(target: ActiveModal): void {
    if (this.activeModal === target) this.close();
    else this.open(target);
  }

  private open(target: ActiveModal): void {
    this.activeModal = target;
    this.lastHash = '';
    EventBus.emit(GAME_EVENTS.UI_MODAL_STATE, { open: true });
    this.render(true);
  }

  close(): void {
    if (this.activeModal === 'none') return;
    this.activeModal = 'none';
    this.container.innerHTML = '';
    EventBus.emit(GAME_EVENTS.UI_MODAL_STATE, { open: false });
  }

  private render(force: boolean): void {
    if (!this.snapshot || this.activeModal === 'none') return;
    const s = this.snapshot;

    const hash =
      this.activeModal === 'party'
        ? JSON.stringify({
            modal: 'party',
            online: s.multiplayer.online,
            rallyCdSec: Math.ceil(s.rallyCooldownMs / 1000),
            party: s.party
              ? {
                  id: s.party.id,
                  code: s.party.code,
                  leaderUid: s.party.leaderUid,
                  expBonusPct: s.party.expBonusPct,
                  members: s.party.members.map((m) => [
                    m.uid,
                    m.name,
                    m.level,
                    m.mapId,
                    Math.round(m.hp / 25),
                    Math.round(m.mp / 25),
                  ]),
                }
              : null,
            sameMapPlayers: s.sameMapPlayers,
          })
        : JSON.stringify({
            modal: this.activeModal,
            bTab: this.blacksmithTab,
            sTab: this.shopTab,
            lbTab: this.leaderboardTab,
            lbLoading: this.leaderboardState.loading,
            lbLen: this.leaderboardState.entries.length,
            tier: this.selectedSkillTier,
            reforgeTarget: this.selectedReforgeTarget,
            pendingReforge: s.pendingReforge,
            mapId: s.mapId,
            gender: s.gender,
            level: s.level,
            maxHp: s.maxHp,
            maxMp: s.maxMp,
            hpNotFull: s.hp < s.maxHp,
            mpNotFull: s.mp < s.maxMp,
            gold: s.gold,
            combatPower: s.combatPower,
            highestTowerFloor: s.highestTowerFloor,
            stashCount: s.stashCount,
            statPoints: s.statPoints,
            skillPoints: s.skillPoints,
            stats: s.stats,
            affixTotals: s.derived.affixTotals,
            skillLevels: s.skillLevels,
            slots: s.skillSlots.map((sl) => sl.skillId),
            eq: s.equippedWeapon,
            gear: s.equippedGear,
            ownedGear: s.ownedGear,
            gearRolls: s.gearRolls,
            quests: s.quests,
            items: s.inventory.items,
            weapons: s.inventory.weapons,
            prof: s.professions,
            inParty: Boolean(s.party),
            isPartyLeader: Boolean(s.party?.isLeader),
            partySize: s.party?.members.length ?? 0,
          });
    if (!force && hash === this.lastHash) return;
    this.lastHash = hash;

    // 保留目前捲動位置，避免裝備／操作刷新列表時彈回頂部或中斷手指滑動
    const prevBody = this.container.querySelector('.scroll-modal-body') as HTMLElement | null;
    const prevScrollTop = prevBody ? prevBody.scrollTop : 0;

    if (this.activeModal === 'character') this.renderCharacter(s);
    else if (this.activeModal === 'skillTree') this.renderSkillTree(s);
    else if (this.activeModal === 'blacksmith') this.renderBlacksmith(s);
    else if (this.activeModal === 'shop') this.renderShop(s);
    else if (this.activeModal === 'quests') this.renderQuests(s);
    else if (this.activeModal === 'portal') this.renderPortal(s);
    else if (this.activeModal === 'towerEntry') this.renderTowerEntry(s);
    else if (this.activeModal === 'sharedStash') this.renderSharedStash(s);
    else if (this.activeModal === 'leaderboard') this.renderLeaderboard(s);
    else if (this.activeModal === 'saveManager') this.renderSaveManager(s);
    else if (this.activeModal === 'party') this.renderParty(s);

    if (prevScrollTop > 0) {
      const nextBody = this.container.querySelector('.scroll-modal-body') as HTMLElement | null;
      if (nextBody) {
        nextBody.scrollTop = prevScrollTop;
      }
    }
  }

  private renderPortal(s: HudSnapshot): void {
    const cardsHtml = MAP_LIST.map((m) => {
      const isHere = s.mapId === m.id;
      const underLevel = s.level < m.recommendedMinLv;
      return `
        <div class="craft-row portal-card-row" style="border-left:5px solid ${m.themeColor}">
          <div style="flex:1">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <strong style="font-size:16px;color:#9e2219">${m.name}</strong>
              <span style="background:${m.themeColor};color:#fff;font-size:11px;padding:1px 7px;border-radius:6px;font-weight:900">
                建議 Lv.${m.recommendedMinLv}–${m.recommendedMaxLv}
              </span>
              ${isHere ? `<span style="color:#1e7d5d;font-size:12px;font-weight:900">📍 目前所在地</span>` : ''}
              ${
                underLevel
                  ? `<span class="portal-warn-pill">⚠ 高難度警告（等級低於建議）</span>`
                  : ''
              }
            </div>
            <div style="font-size:12.5px;color:#381e10;margin-top:4px">${m.subtitle}</div>
          </div>
          <button
            class="btn-classic ${isHere ? 'btn-wood' : underLevel ? 'btn-crimson' : 'btn-jade'}"
            id="btn-tp-${m.id}"
            data-tp-map="${m.id}"
            ${isHere ? 'disabled' : ''}
          >
            ${isHere ? '目前地圖' : underLevel ? '強行傳送' : '立即傳送'}
          </button>
        </div>
      `;
    }).join('');

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card" style="max-width:740px">
          <div class="scroll-modal-header">
            <h2>🌀 世界傳送門（目前等級 Lv.${s.level} · 所在：${s.mapName}）</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            <div class="parchment-box">
              <div style="font-size:12.5px;font-weight:700;color:#1f4b87">
                選擇目標世界立即跨圖傳送（切換地圖會自動保存進度並清理舊地圖 3D 記憶體；在野外隨時可按 <strong>T 鍵</strong> 或點擊回城捲軸返回晨光鎮）。
              </div>
              ${cardsHtml}
              <div class="craft-row portal-card-row" style="border-left:5px solid #9333ea;background:linear-gradient(90deg,rgba(147,51,234,0.12),rgba(255,250,235,0.92))">
                <div style="flex:1">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                    <strong style="font-size:16px;color:#6b21a8">🗼 無盡魔塔（1–50 層試煉副本）</strong>
                    <span style="background:#9333ea;color:#fff;font-size:11px;padding:1px 7px;border-radius:6px;font-weight:900">
                      最高紀錄：第 ${s.highestTowerFloor} 層
                    </span>
                  </div>
                  <div style="font-size:12.5px;color:#381e10;margin-top:4px">
                    單人圓形 3D 遺跡擂台！每 5 層頭目 100% 必掉全職業專屬神裝，15 層起開放<strong>神話（紅裝）</strong>掉落！
                  </div>
                </div>
                <button class="btn-classic btn-crimson" id="btn-portal-open-tower">
                  選擇層數進入
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelector('#btn-portal-open-tower')?.addEventListener('click', () => {
      this.open('towerEntry');
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-tp-map]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mapId = btn.dataset.tpMap as MapId;
        EventBus.emit(GAME_EVENTS.ACTION_TELEPORT_MAP, { mapId });
      });
    });
  }

  private renderSaveManager(s: HudSnapshot): void {
    const liveData = this.getSaveSnapshot?.() ?? SaveSystem.loadSlot(s.slotId);
    const code = liveData ? SaveSystem.encodeSaveCode(liveData) : '';

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card" style="max-width:640px">
          <div class="scroll-modal-header">
            <h2>💾 存檔管理與跨裝置匯出／匯入（槽位 ${s.slotId}：${s.characterName}）</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            <div class="parchment-box">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
                <div style="font-size:13.5px;font-weight:800;color:#1e7d5d">
                  槽位 ${s.slotId} · ${s.characterName} Lv.${s.level}（${s.mapName}｜${s.gold} G）
                </div>
                <button class="btn-classic btn-jade" id="btn-save-now">💾 立即手動存檔</button>
              </div>
              <div style="font-size:12px;color:#6b4b32">
                系統已啟用自動存檔：切換地圖、升級、鍛造強化、購買裝備、完成任務、每 30 秒及關閉分頁前皆會自動寫入槽位 ${s.slotId}。
              </div>
            </div>

            <div class="parchment-box">
              <strong style="font-size:14.5px;color:#9e2219">📤 匯出存檔（備份或移至其他裝置）</strong>
              <textarea class="save-code-box" id="in-game-export-code" readonly>${code}</textarea>
              <div style="display:flex;flex-wrap:wrap;gap:8px">
                <button class="btn-classic btn-gold" id="btn-ig-copy">📋 複製 Base64 存檔碼</button>
                <button class="btn-classic btn-indigo" id="btn-ig-download">⬇ 下載 .json 存檔檔</button>
              </div>
              <div id="ig-save-feedback" style="font-size:12.5px;font-weight:800;color:#1e7d5d"></div>
            </div>

            <div class="parchment-box">
              <strong style="font-size:14.5px;color:#1f4b87">📥 匯入存檔至目前槽位 ${s.slotId}</strong>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <label class="btn-classic btn-wood" style="cursor:pointer">
                  📂 上傳 .json 檔
                  <input type="file" id="ig-import-file" accept=".json,application/json,text/plain" style="display:none" />
                </label>
                <span style="font-size:12px;color:#6b4b32">或貼上 AETH4: 存檔碼（格式錯誤絕不覆蓋原存檔）</span>
              </div>
              <textarea class="save-code-box" id="ig-import-box" placeholder="貼上 AETH4:... 存檔碼或 JSON"></textarea>
              <div>
                <button class="btn-classic btn-crimson" id="btn-ig-import">✔ 驗證並匯入槽位 ${s.slotId}</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    const feedbackEl = this.container.querySelector('#ig-save-feedback') as HTMLDivElement | null;

    this.container.querySelector('#btn-save-now')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_MANUAL_SAVE);
      const fresh = this.getSaveSnapshot?.();
      const box = this.container.querySelector('#in-game-export-code') as HTMLTextAreaElement | null;
      if (fresh && box) box.value = SaveSystem.encodeSaveCode(fresh);
      if (feedbackEl) feedbackEl.textContent = '✔ 已同步儲存最新進度並更新上方存檔碼！';
    });

    this.container.querySelector('#btn-ig-copy')?.addEventListener('click', async () => {
      const box = this.container.querySelector('#in-game-export-code') as HTMLTextAreaElement | null;
      if (!box) return;
      try {
        await navigator.clipboard.writeText(box.value);
        if (feedbackEl) feedbackEl.textContent = '✔ 已複製 Base64 存檔碼至剪貼簿！';
      } catch {
        box.select();
        document.execCommand('copy');
        if (feedbackEl) feedbackEl.textContent = '✔ 已選取存檔碼，請按 Ctrl+C 複製！';
      }
    });

    this.container.querySelector('#btn-ig-download')?.addEventListener('click', () => {
      const fresh = this.getSaveSnapshot?.() ?? liveData;
      if (!fresh) return;
      SaveSystem.downloadSaveJson(fresh);
      if (feedbackEl) feedbackEl.textContent = '✔ 已開始下載 .json 存檔檔案！';
    });

    const importBox = this.container.querySelector('#ig-import-box') as HTMLTextAreaElement | null;
    const fileInput = this.container.querySelector('#ig-import-file') as HTMLInputElement | null;
    fileInput?.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (importBox) importBox.value = typeof reader.result === 'string' ? reader.result : '';
        if (feedbackEl) feedbackEl.textContent = `已讀取「${file.name}」，請按「驗證並匯入」載入！`;
      };
      reader.readAsText(file);
    });

    this.container.querySelector('#btn-ig-import')?.addEventListener('click', () => {
      const rawText = (importBox?.value ?? '').trim();
      EventBus.emit(GAME_EVENTS.ACTION_IMPORT_CURRENT_SLOT, { rawText });
    });
  }

  private renderCharacter(s: HudSnapshot): void {
    const cls = CLASS_CONFIGS[s.classId];
    const d = s.derived;
    const at = d.affixTotals;
    const miningNext = getProfessionExpToNext(s.professions.mining.level);
    const smithNext = getProfessionExpToNext(s.professions.smithing.level);
    const eqCfg = WEAPON_CONFIGS[s.equippedWeapon.weaponId];
    const eqAtk = computeWeaponTotalAttack(s.equippedWeapon);
    const eqColor = EQUIP_QUALITY_META[s.equippedWeapon.quality]?.color ?? '#9e2219';

    const statRows: Array<{ key: StatKey; name: string; desc: string }> = [
      { key: 'str', name: 'STR 力量', desc: '提升物理攻擊力' },
      { key: 'dex', name: 'DEX 敏捷', desc: '提升攻速、暴擊與閃避' },
      { key: 'int', name: 'INT 智力', desc: '提升魔攻與法力上限' },
      { key: 'con', name: 'CON 體質', desc: '提升生命上限與防禦' },
    ];

    const flatBonusParts: string[] = [];
    if (at.flatPhysAtk > 0) flatBonusParts.push(`物攻 +${at.flatPhysAtk}`);
    if (at.flatMagicAtk > 0) flatBonusParts.push(`魔攻 +${at.flatMagicAtk}`);
    if (at.flatDef > 0) flatBonusParts.push(`防禦 +${at.flatDef}`);
    if (at.flatHp > 0) flatBonusParts.push(`生命 +${at.flatHp}`);
    if (at.flatMp > 0) flatBonusParts.push(`法力 +${at.flatMp}`);

    const activePerksHtml =
      at.activePerks.length > 0
        ? `<div style="margin-top:5px;display:flex;flex-direction:column;gap:3px">${at.activePerks
            .map((pid) => this.renderMythicPerkPill(pid))
            .join('')}</div>`
        : '';

    const affixSummaryHtml = `
      <div class="affix-summary-box">
        <div class="affix-summary-title">✨ 裝備總詞條與神話特效</div>
        <div class="affix-summary-grid">
          <span>攻擊吸血：<strong>${Math.round(at.lifestealPct * 100)}%</strong></span>
          <span>冷卻縮減：<strong>-${Math.round(at.cdrPct * 100)}%</strong></span>
          <span>暴擊傷害：<strong>${Math.round((1.65 + at.critDamageBonus) * 100)}%</strong>${at.critDamageBonus > 0 ? ` (+${Math.round(at.critDamageBonus * 100)}%)` : ''}</span>
          <span>對王增傷：<strong>+${Math.round(at.bossDamageBonus * 100)}%</strong></span>
          <span>移速加成：<strong>+${Math.round(at.moveSpeedPct * 100)}%</strong></span>
          <span>屬性詞條：<strong>${flatBonusParts.length > 0 ? flatBonusParts.join(' / ') : '無'}</strong></span>
        </div>
        ${activePerksHtml}
      </div>
    `;

    const gearSlotsHtml = (['helm', 'armor', 'accessory'] as GearSlot[])
      .map((slot) => {
        const eqId = s.equippedGear[slot];
        const eqG = eqId ? GEAR_CONFIGS[eqId] : null;
        const eqRoll = eqId ? s.gearRolls[eqId] : null;
        const eqCol = eqRoll ? (EQUIP_QUALITY_META[eqRoll.quality]?.color ?? '#9e2219') : '#9e2219';
        const ownedInSlot = s.ownedGear.filter((id) => GEAR_CONFIGS[id]?.slot === slot);
        const unequippedInSlot = ownedInSlot.filter((id) => id !== eqId);
        return `
          <div class="stat-row" style="flex-direction:column;align-items:stretch;gap:4px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
              <div>
                <strong>${GEAR_SLOT_LABELS[slot]}：</strong>
                ${eqRoll ? this.renderQualityPill(eqRoll.quality) : ''}
                <span style="color:${eqG ? eqCol : '#6b4b32'};font-weight:800">
                  ${eqG ? eqG.name : '未裝備（瑪莎商店／魔王／魔塔取得）'}
                </span>
              </div>
            </div>
            ${eqG?.mythicPerkId ? this.renderMythicPerkPill(eqG.mythicPerkId) : ''}
            ${eqRoll && eqRoll.affixes?.length > 0 ? this.renderAffixChips(eqRoll.affixes) : ''}
            ${
              unequippedInSlot.length > 0
                ? `<div style="display:flex;flex-direction:column;gap:4px;margin-top:2px">
                    ${unequippedInSlot
                      .map((id) => {
                        const g = GEAR_CONFIGS[id];
                        if (!g) return '';
                        const r = s.gearRolls[id];
                        const qMeta = EQUIP_QUALITY_META[r?.quality ?? 'common'] ?? EQUIP_QUALITY_META.common;
                        const wrongClass = Boolean(g.requiredClass && g.requiredClass !== s.classId);
                        const clsTag = g.requiredClass
                          ? `<span class="class-req-tag ${wrongClass ? 'mismatch' : ''}">限:${CLASS_CONFIGS[g.requiredClass].name}</span>`
                          : '';
                        return `
                          <div class="gear-sub-row">
                            <span style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">
                              ${this.renderQualityPill(r?.quality ?? 'common')}
                              <strong style="color:${qMeta.color};font-size:12px">${g.name}</strong>
                              ${clsTag}
                            </span>
                            <div style="display:flex;gap:4px;flex-shrink:0">
                              <button class="btn-classic btn-wood" data-equip-gear="${id}" ${wrongClass ? 'disabled' : ''} style="padding:2px 7px;font-size:11px">裝備</button>
                              <button class="btn-classic btn-indigo" data-stash-gear="${id}" style="padding:2px 7px;font-size:11px">存倉</button>
                              <button class="btn-classic btn-crimson" data-salvage-gear="${id}" style="padding:2px 7px;font-size:11px">分解</button>
                            </div>
                          </div>`;
                      })
                      .join('')}
                  </div>`
                : ''
            }
          </div>`;
      })
      .join('');

    const weaponsHtml = s.inventory.weapons
      .slice(-10)
      .reverse()
      .map((wp) => {
        const cfg = WEAPON_CONFIGS[wp.weaponId];
        if (!cfg) return '';
        const atk = computeWeaponTotalAttack(wp);
        const isEq = wp.uid === s.equippedWeapon.uid;
        const qMeta = EQUIP_QUALITY_META[wp.quality] ?? EQUIP_QUALITY_META.common;
        const reqClass = cfg.requiredClass ?? cfg.classId;
        const wrongClass = reqClass !== s.classId;
        const clsTag =
          cfg.towerExclusive || wrongClass
            ? `<span class="class-req-tag ${wrongClass ? 'mismatch' : ''}">限:${CLASS_CONFIGS[reqClass].name}</span>`
            : '';
        return `
          <div class="weapon-row ${isEq ? 'equipped' : ''}" style="flex-direction:column;align-items:stretch;gap:4px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
              <span style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">
                ${this.renderQualityPill(wp.quality)}
                <strong style="color:${qMeta.color}">T${cfg.tier} ${cfg.name}${wp.enhanceLevel > 0 ? ` +${wp.enhanceLevel}` : ''}</strong>
                <span style="font-size:11.5px;color:#381e10">（攻 ${atk}）</span>
                ${clsTag}
              </span>
              <div style="display:flex;gap:4px;flex-shrink:0">
                ${
                  isEq
                    ? `<span style="color:#1e7d5d;font-weight:800;font-size:12px">已裝備</span>`
                    : `
                      <button class="btn-classic btn-wood" data-equip="${wp.uid}" ${wrongClass ? 'disabled' : ''} style="padding:3px 8px;font-size:11.5px">裝備</button>
                      <button class="btn-classic btn-indigo" data-stash-weapon="${wp.uid}" style="padding:3px 8px;font-size:11.5px">存倉</button>
                      <button class="btn-classic btn-crimson" data-salvage-weapon="${wp.uid}" style="padding:3px 8px;font-size:11.5px">分解</button>
                    `
                }
              </div>
            </div>
            ${cfg.mythicPerkId ? this.renderMythicPerkPill(cfg.mythicPerkId) : ''}
            ${wp.affixes && wp.affixes.length > 0 ? this.renderAffixChips(wp.affixes) : ''}
          </div>`;
      })
      .join('');

    const hpTotal = s.inventory.items.hp_potion + s.inventory.items.hp_potion_lg;
    const mpTotal = s.inventory.items.mp_potion + s.inventory.items.mp_potion_lg;

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card">
          <div class="scroll-modal-header">
            <h2>角色冊・${s.characterName}（${cls.name}${getGenderLabel(s.gender)}） Lv.${s.level} · 戰力 ${s.combatPower}</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            <div class="char-quick-bar">
              <span>🗼 魔塔最高：<strong>${s.highestTowerFloor} / 50 層</strong></span>
              <span>⚔ 綜合戰力：<strong>${s.combatPower}</strong></span>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button class="btn-classic btn-indigo" id="btn-open-stash" style="padding:4px 10px;font-size:12px">
                  📦 帳號共用倉庫 (${s.stashCount}/${SHARED_STASH_MAX_SLOTS})
                </button>
                <button class="btn-classic btn-crimson" id="btn-salvage-blue" style="padding:4px 10px;font-size:12px">
                  ♻ 一鍵分解藍裝以下
                </button>
              </div>
            </div>

            <div class="modal-grid-2">
              <div class="parchment-box">
                <div style="font-weight:800;color:${s.statPoints > 0 ? '#b91c1c' : '#6b4b32'}">
                  自由屬性點：${s.statPoints} 點　｜　所在地圖：${s.mapName}
                </div>
                ${statRows
                  .map(
                    (r) => `
                  <div class="stat-row">
                    <div>
                      <strong>${r.name}：${s.stats[r.key]}</strong>
                      <span style="font-size:11.5px;color:#6b4b32;margin-left:6px">${r.desc}</span>
                    </div>
                    <button class="btn-classic btn-jade" data-stat="${r.key}" ${s.statPoints > 0 ? '' : 'disabled'} style="padding:3px 10px">+1</button>
                  </div>`,
                  )
                  .join('')}
                <div style="font-size:12.5px;font-weight:700;line-height:1.7;margin-top:4px">
                  物理攻擊：${d.physicalAttack}　｜　魔法攻擊：${d.magicAttack}<br/>
                  物理防禦：${d.defense}　｜　暴擊機率：${Math.round(d.critChance * 100)}%<br/>
                  基礎閃避：${Math.round(d.evasionChance * 100)}%　｜　移動速度：${d.moveSpeed}<br/>
                  最大生命：${d.maxHp}　｜　最大法力：${d.maxMp}
                </div>
                ${affixSummaryHtml}
                <div style="font-size:13px;font-weight:800;color:#1f4b87;line-height:1.6">
                  ⛏ 挖礦熟練度：Lv.${s.professions.mining.level}（${s.professions.mining.exp}/${miningNext}）<br/>
                  ⚒ 打鐵熟練度：Lv.${s.professions.smithing.level}（${s.professions.smithing.exp}/${smithNext}）
                </div>
                ${
                  ENABLE_DEBUG_TOOLS
                    ? `<button class="btn-classic btn-gold" id="btn-debug-lv" style="margin-top:4px">[DEV 測試] +5 級 / +5 SP / +300G / 高階礦水</button>`
                    : ''
                }
              </div>

              <div class="parchment-box">
                <div style="font-weight:800;color:${eqColor};display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  <span style="color:#381e10">目前武器：</span>
                  ${this.renderQualityPill(s.equippedWeapon.quality)}
                  <span>T${eqCfg.tier} ${eqCfg.name}${s.equippedWeapon.enhanceLevel > 0 ? ` +${s.equippedWeapon.enhanceLevel}` : ''}（總攻 ${eqAtk}）</span>
                </div>
                ${eqCfg.mythicPerkId ? this.renderMythicPerkPill(eqCfg.mythicPerkId) : ''}
                ${this.renderAffixChips(s.equippedWeapon.affixes)}
                <div style="font-weight:800;font-size:12.5px">
                  銀兩：${s.gold}G ｜ 鐵礦：${s.inventory.items.iron_ore} ｜ 秘銀：${s.inventory.items.mithril_ore} ｜ 龍晶：${s.inventory.items.dragon_crystal}
                </div>
                ${gearSlotsHtml}
                <div class="stat-row">
                  <span>紅水 (6)：普 <strong>${s.inventory.items.hp_potion}</strong> / 高 <strong>${s.inventory.items.hp_potion_lg}</strong></span>
                  <button class="btn-classic btn-crimson" id="btn-drink-hp" ${hpTotal > 0 && s.hp < s.maxHp ? '' : 'disabled'} style="padding:4px 10px;font-size:12px">飲用紅水</button>
                </div>
                <div class="stat-row">
                  <span>藍水 (7)：普 <strong>${s.inventory.items.mp_potion}</strong> / 高 <strong>${s.inventory.items.mp_potion_lg}</strong></span>
                  <button class="btn-classic btn-indigo" id="btn-drink-mp" ${mpTotal > 0 && s.mp < s.maxMp ? '' : 'disabled'} style="padding:4px 10px;font-size:12px">飲用藍水</button>
                </div>
                <div style="font-weight:800;margin-top:2px">行囊武器（${s.inventory.weapons.length}）：</div>
                ${weaponsHtml}
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelector('#btn-open-stash')?.addEventListener('click', () => {
      this.open('sharedStash');
    });
    this.container.querySelector('#btn-salvage-blue')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_SALVAGE_BLUE_AND_BELOW);
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-stat]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_ALLOCATE_STAT, { stat: b.dataset.stat as StatKey });
      });
    });
    this.container.querySelector('#btn-debug-lv')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_DEBUG_LEVEL_UP);
    });
    this.container.querySelector('#btn-drink-hp')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_USE_HP_POTION);
    });
    this.container.querySelector('#btn-drink-mp')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_USE_MP_POTION);
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-equip]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_EQUIP_WEAPON, { uid: b.dataset.equip });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-stash-weapon]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_STASH_DEPOSIT_WEAPON, { uid: b.dataset.stashWeapon });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-salvage-weapon]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_SALVAGE_WEAPON, { uid: b.dataset.salvageWeapon });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-equip-gear]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_EQUIP_GEAR, { gearId: b.dataset.equipGear as GearId });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-stash-gear]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_STASH_DEPOSIT_GEAR, { gearId: b.dataset.stashGear as GearId });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-salvage-gear]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_SALVAGE_GEAR, { gearId: b.dataset.salvageGear as GearId });
      });
    });
  }

  private renderShop(s: HudSnapshot): void {
    let bodyHtml = '';
    if (this.shopTab === 'potions') {
      const potRows: Array<{
        id: 'hp_potion' | 'mp_potion' | 'hp_potion_lg' | 'mp_potion_lg';
        color: string;
        btnClass: string;
      }> = [
        { id: 'hp_potion', color: '#b91c1c', btnClass: 'btn-crimson' },
        { id: 'mp_potion', color: '#1d4ed8', btnClass: 'btn-indigo' },
        { id: 'hp_potion_lg', color: '#dc2626', btnClass: 'btn-crimson' },
        { id: 'mp_potion_lg', color: '#2563eb', btnClass: 'btn-indigo' },
      ];
      bodyHtml = `
        <div class="parchment-box">
          ${potRows
            .map((p) => {
              const cfg = ITEM_CONFIGS[p.id];
              const price = SHOP_POTION_PRICES[p.id];
              const own = s.inventory.items[p.id];
              return `
              <div class="craft-row">
                <div>
                  <strong style="color:${p.color};font-size:15px">${cfg.name}（擁有 ${own} 瓶）</strong>
                  <div style="font-size:12px;color:#6b4b32">${cfg.description}（單價 ${price} G）</div>
                </div>
                <div style="display:flex;gap:6px;flex-shrink:0">
                  <button class="btn-classic ${p.btnClass}" data-buy-pot="${p.id}" data-qty="1" ${s.gold >= price ? '' : 'disabled'}>買 1 (${price}G)</button>
                  <button class="btn-classic btn-gold" data-buy-pot="${p.id}" data-qty="5" ${s.gold >= price * 5 ? '' : 'disabled'}>買 5 (${price * 5}G)</button>
                </div>
              </div>`;
            })
            .join('')}
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="parchment-box">
          <div style="font-size:12.5px;font-weight:700;color:#1f4b87">
            穿戴頭飾、披甲、飾品後，除了大幅提升攻防血魔，角色 3D 外觀會即時呈現冰霜／烈焰光冠、披風色澤與環繞魔核！
          </div>
          ${SHOP_GEAR_LIST.map((g) => {
            const owned = s.ownedGear.includes(g.id);
            const equipped = s.equippedGear[g.slot] === g.id;
            const roll = owned ? s.gearRolls[g.id] : null;
            const rb = RARITY_BADGE[g.rarity] ?? RARITY_BADGE.common;
            const statsDesc = [
              g.bonusHp ? `+${g.bonusHp} 生命` : '',
              g.bonusMp ? `+${g.bonusMp} 法力` : '',
              g.bonusDef ? `+${g.bonusDef} 防禦` : '',
              g.bonusAtk ? `+${g.bonusAtk} 攻` : '',
              g.bonusCrit ? `+${Math.round(g.bonusCrit * 100)}% 暴擊` : '',
            ]
              .filter(Boolean)
              .join(' ｜ ');

            return `
              <div class="craft-row">
                <div>
                  <span style="background:${rb.color};color:#fff;font-size:10px;padding:1px 6px;border-radius:5px;font-weight:800;margin-right:6px">T${g.tier}・${GEAR_SLOT_LABELS[g.slot]}</span>
                  ${roll ? this.renderQualityPill(roll.quality) : ''}
                  <strong style="font-size:14.5px;color:#9e2219">${g.name}</strong>
                  <div style="font-size:12px;font-weight:700;color:#1e7d5d;margin-top:2px">${statsDesc}</div>
                  ${roll && roll.affixes.length > 0 ? this.renderAffixChips(roll.affixes) : ''}
                  <div style="font-size:11.5px;color:#6b4b32">${g.description}</div>
                </div>
                ${
                  equipped
                    ? `<span style="color:#1e7d5d;font-weight:900;font-size:13px">已裝備</span>`
                    : owned
                      ? `<button class="btn-classic btn-jade" data-shop-equip="${g.id}">立即裝備</button>`
                      : `<button class="btn-classic btn-gold" data-buy-gear="${g.id}" ${s.gold >= g.price ? '' : 'disabled'}>購買 (${g.price} G)</button>`
                }
              </div>`;
          }).join('')}
        </div>
      `;
    }

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card">
          <div class="scroll-modal-header">
            <h2>🛍 雜貨防具商 瑪莎的小舖（持有銀兩：${s.gold} G）</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            <div class="tab-row">
              <button class="btn-classic ${this.shopTab === 'potions' ? 'btn-crimson' : 'btn-wood'}" id="tab-shop-pot">藥水補給（普／高級）</button>
              <button class="btn-classic ${this.shopTab === 'gear' ? 'btn-crimson' : 'btn-wood'}" id="tab-shop-gear">頭飾／披甲／飾品（含冰霜・炎龍）</button>
            </div>
            ${bodyHtml}
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelector('#tab-shop-pot')?.addEventListener('click', () => {
      this.shopTab = 'potions';
      this.render(true);
    });
    this.container.querySelector('#tab-shop-gear')?.addEventListener('click', () => {
      this.shopTab = 'gear';
      this.render(true);
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-buy-pot]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_BUY_POTION, {
          kind: b.dataset.buyPot,
          qty: Number(b.dataset.qty ?? 1),
        });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-buy-gear]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_BUY_GEAR, { gearId: b.dataset.buyGear as GearId });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-shop-equip]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_EQUIP_GEAR, { gearId: b.dataset.shopEquip as GearId });
      });
    });
  }

  private renderQuests(s: HudSnapshot): void {
    const listHtml = QUEST_LIST.map((q) => {
      const cur = s.quests[q.id] ?? { progress: 0, claimed: false };
      const done = cur.progress >= q.targetCount;
      const pct = Math.min(100, Math.round((cur.progress / q.targetCount) * 100));
      const itemStr = q.rewardItems
        ? Object.entries(q.rewardItems)
            .map(([k, v]) => `${ITEM_CONFIGS[k as ItemId]?.name ?? k} x${v}`)
            .join('、')
        : '';
      return `
        <div class="craft-row">
          <div style="flex:1">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <strong style="font-size:15px;color:#9e2219">${q.title}</strong>
              <span style="font-size:11px;color:#6b4b32;font-weight:700">委託人：${q.giver}</span>
              <span style="font-size:12px;font-weight:800;color:${done ? '#1e7d5d' : '#1f4b87'}">進度：${cur.progress} / ${q.targetCount} (${pct}%)</span>
            </div>
            <div style="font-size:12.5px;color:#381e10;margin:3px 0">${q.description}</div>
            <div style="font-size:12px;font-weight:800;color:#b45309">
              獎勵：${q.rewardExp} EXP ｜ ${q.rewardGold} G ${itemStr ? `｜ ${itemStr}` : ''}
            </div>
          </div>
          ${
            cur.claimed
              ? `<span style="color:#1e7d5d;font-weight:900;font-size:13px">已領取 ✓</span>`
              : done
                ? `<button class="btn-classic btn-gold" data-claim-quest="${q.id}">領取獎勵</button>`
                : `<button class="btn-classic btn-wood" disabled>進行中</button>`
          }
        </div>`;
    }).join('');

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card">
          <div class="scroll-modal-header">
            <h2>📜 冒險者公會委託佈告欄（共 ${QUEST_LIST.length} 項委託 · 按 L 開關）</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            <div class="parchment-box">${listHtml}</div>
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelectorAll<HTMLButtonElement>('[data-claim-quest]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_CLAIM_QUEST, { questId: b.dataset.claimQuest });
      });
    });
  }

  private renderSkillTree(s: HudSnapshot): void {
    const cls = CLASS_CONFIGS[s.classId];
    const skills = getSkillsForClass(s.classId);
    const activeSkill = skills[this.selectedSkillTier - 1] ?? skills[0];
    const activeLv = s.skillLevels[activeSkill.id] ?? 0;
    const check = getSkillUnlockCheck(activeSkill, s.level, s.skillLevels);
    const isMax = activeLv >= MAX_SKILL_LEVEL;
    const canUpgrade = !isMax && check.unlockedByCondition && s.skillPoints > 0;
    const displayLv = Math.max(1, activeLv);

    const nodesHtml = skills
      .map((sk) => {
        const lv = s.skillLevels[sk.id] ?? 0;
        const unlocked = lv > 0;
        const selected = sk.tier === activeSkill.tier;
        const hex = `#${sk.iconColor.toString(16).padStart(6, '0')}`;
        const slotIdx = s.skillSlots.findIndex((sl) => sl.skillId === sk.id);
        return `
          <div class="skill-node-card ${unlocked ? 'unlocked' : ''} ${selected ? 'selected' : ''}" data-tier="${sk.tier}">
            <div style="font-size:11px;font-weight:800;color:#6b4b32">T${sk.tier}（Lv.${sk.unlockLevel}+）</div>
            <div class="skill-node-orb" style="background:${unlocked ? hex : '#6b5b4a'}">${sk.shortName}</div>
            <div style="font-weight:800;font-size:13px">${sk.name}</div>
            <div style="font-size:12px;font-weight:800;color:${unlocked ? '#1e7d5d' : '#9e2219'}">
              ${unlocked ? `Lv.${lv} / ${MAX_SKILL_LEVEL}` : '未解鎖'}
            </div>
            <div style="font-size:11px;color:#1f4b87;font-weight:700">
              ${slotIdx >= 0 ? `快捷欄 [${slotIdx + 1}]` : '未裝備'}
            </div>
          </div>
        `;
      })
      .join('');

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card">
          <div class="scroll-modal-header">
            <h2>✦ ${cls.name}・5 階技能樹（可用 SP：${s.skillPoints} ｜ 角色 Lv.${s.level}）</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            <div class="skill-tree-track">${nodesHtml}</div>

            <div class="parchment-box">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
                <div>
                  <strong style="font-size:17px;color:#9e2219">T${activeSkill.tier} ${activeSkill.name}</strong>
                  <span style="margin-left:8px;font-weight:800;color:#1f4b87">目前等級：Lv.${activeLv} / ${MAX_SKILL_LEVEL}</span>
                </div>
                <div style="font-size:13px;font-weight:800;color:#6b4b32">
                  消耗 MP：${activeSkill.getMpCost(displayLv)}　｜　冷卻：${(activeSkill.getCooldownMs(displayLv) / 1000).toFixed(1)} 秒
                </div>
              </div>
              <div style="font-size:13.5px;color:#381e10">${activeSkill.description}</div>
              <div style="font-size:13px;font-weight:700;color:#1e7d5d">
                目前效果：${activeSkill.getSummary(displayLv)}
              </div>
              ${
                !isMax
                  ? `<div style="font-size:13px;font-weight:700;color:#1f4b87">下一級預覽（Lv.${activeLv + 1}）：${activeSkill.getSummary(activeLv + 1)}</div>`
                  : `<div style="font-size:13px;font-weight:800;color:#b45309">已達最高等級 Lv.${MAX_SKILL_LEVEL}！</div>`
              }
              ${
                !check.unlockedByCondition
                  ? `<div style="font-size:12.5px;font-weight:800;color:#b91c1c">解鎖條件未滿足：${check.reason}</div>`
                  : ''
              }

              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:6px">
                <button class="btn-classic btn-crimson" id="btn-upgrade-skill" ${canUpgrade ? '' : 'disabled'}>
                  ${isMax ? '已滿級' : activeLv === 0 ? '解鎖技能（消耗 1 SP）' : '升級技能（消耗 1 SP）'}
                </button>
                <span style="font-size:12.5px;font-weight:800;margin-left:6px">裝備到快捷欄：</span>
                ${[0, 1, 2, 3, 4]
                  .map(
                    (idx) =>
                      `<button class="btn-classic btn-indigo" data-assign-slot="${idx}" ${activeLv > 0 ? '' : 'disabled'} style="padding:5px 11px">${idx + 1} 號格</button>`,
                  )
                  .join('')}
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelectorAll<HTMLElement>('[data-tier]').forEach((card) => {
      card.addEventListener('click', () => {
        this.selectedSkillTier = Number(card.dataset.tier);
        this.render(true);
      });
    });
    this.container.querySelector('#btn-upgrade-skill')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_UPGRADE_SKILL, { skillId: activeSkill.id });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-assign-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_ASSIGN_SKILL_SLOT, {
          skillId: activeSkill.id,
          slotIndex: Number(btn.dataset.assignSlot),
        });
      });
    });
  }

  private renderBlacksmith(s: HudSnapshot): void {
    const smithLvl = s.professions.smithing.level;
    const smithNext = getProfessionExpToNext(smithLvl);

    // 若已有洗鍊預覽進行中，強制保持在詞條洗鍊分頁並鎖定該目標
    if (s.pendingReforge && this.blacksmithTab !== 'reforge') {
      this.blacksmithTab = 'reforge';
    }

    let bodyHtml = '';
    if (this.blacksmithTab === 'enhance') {
      const wp = s.equippedWeapon;
      const cfg = WEAPON_CONFIGS[wp.weaponId];
      const curAtk = computeWeaponTotalAttack(wp);
      const isMax = wp.enhanceLevel >= MAX_ENHANCE_LEVEL;
      const cost = getWeaponEnhanceCost(wp.enhanceLevel, cfg.tier);
      const oreName = ITEM_CONFIGS[cost.oreId].name;
      const rate = Math.round(getWeaponEnhanceSuccessRate(wp.enhanceLevel, smithLvl) * 100);
      const gain = getEnhanceAttackGainPerLevel(smithLvl, cfg.tier);
      const canAfford =
        !isMax && s.inventory.items[cost.oreId] >= cost.oreCost && s.gold >= cost.goldCost;

      bodyHtml = `
        <div class="parchment-box">
          <div style="font-size:17px;font-weight:800;color:#9e2219;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span>目前裝備武器：</span>
            ${this.renderQualityPill(wp.quality)}
            <span>T${cfg.tier} ${cfg.name} +${wp.enhanceLevel}</span>
          </div>
          ${this.renderAffixChips(wp.affixes)}
          ${
            isMax
              ? `<div style="font-weight:800">已達最高強化等級（+${MAX_ENHANCE_LEVEL}），總攻擊力：${curAtk}</div>`
              : `
            <div style="line-height:1.8;font-weight:700;font-size:14px">
              目前總攻擊力：${curAtk} → 強化成功後：<strong>${curAtk + gain}</strong>（+${gain} 攻，含打鐵熟練加成）<br/>
              強化成功率：<strong>${rate}%</strong>（打鐵每升 1 級額外 +5% 成功率與 +1 附加攻）<br/>
              消耗材料：${oreName} x${cost.oreCost} ＋ 銀兩 ${cost.goldCost} G<br/>
              安全保障：強化失敗不會爆裝，並完整保留品質與隨機詞條！
            </div>
            <div>
              <button class="btn-classic btn-crimson" id="btn-do-enhance" ${canAfford ? '' : 'disabled'} style="height:44px;min-width:240px;font-size:15px">
                ${canAfford ? `開始強化（+${wp.enhanceLevel} → +${wp.enhanceLevel + 1}）` : '材料或銀兩不足'}
              </button>
            </div>`
          }
        </div>
      `;
    } else if (this.blacksmithTab === 'craft') {
      const recipes = getCraftableWeaponsForClass(s.classId);
      const smithBonus = Math.max(0, (smithLvl - 1) * 2);
      const epicChancePct = Math.min(72, 24 + (smithLvl - 1) * 9);
      bodyHtml = `
        <div class="parchment-box">
          <div style="font-weight:800;color:#1f4b87">
            打鐵熟練度 Lv.${smithLvl}：新鍛造武器額外 +${smithBonus} 攻，並享有約 ${epicChancePct}% 機率鍛出【史詩紫／傳說金】高品質詞條！
          </div>
          ${recipes
            .map((r) => {
              const meetsLv = smithLvl >= r.requiredSmithingLevel;
              const ironNeed = r.craftIronCost ?? 0;
              const mithrilNeed = r.craftMithrilCost ?? 0;
              const crystalNeed = r.craftCrystalCost ?? 0;
              const canCraft =
                meetsLv &&
                s.inventory.items.iron_ore >= ironNeed &&
                s.inventory.items.mithril_ore >= mithrilNeed &&
                s.inventory.items.dragon_crystal >= crystalNeed &&
                s.gold >= r.craftGoldCost;

              const mats: string[] = [];
              if (ironNeed > 0) mats.push(`鐵礦 x${ironNeed}`);
              if (mithrilNeed > 0) mats.push(`秘銀 x${mithrilNeed}`);
              if (crystalNeed > 0) mats.push(`龍晶 x${crystalNeed}`);
              mats.push(`銀兩 ${r.craftGoldCost} G`);

              return `
                <div class="craft-row">
                  <div>
                    <span style="background:${r.tier >= 5 ? '#ea580c' : r.tier >= 4 ? '#0284c7' : '#7c4a21'};color:#fff;font-size:10px;padding:1px 6px;border-radius:5px;font-weight:900;margin-right:6px">T${r.tier}</span>
                    <strong style="font-size:15px;color:#9e2219">${r.name}</strong>
                    <span style="margin-left:8px;font-weight:700">基礎攻 ${r.baseAttack}（+熟練 ${smithBonus}）</span>
                    <div style="font-size:12px;color:#6b4b32">
                      需求：打鐵 Lv.${r.requiredSmithingLevel} ｜ ${mats.join(' ｜ ')}
                    </div>
                  </div>
                  <button class="btn-classic btn-gold" data-craft="${r.id}" ${canCraft ? '' : 'disabled'}>
                    ${meetsLv ? '立即鍛造' : `需打鐵 Lv.${r.requiredSmithingLevel}`}
                  </button>
                </div>`;
            })
            .join('')}
        </div>
      `;
    } else {
      // ===== 詞條洗鍊／重鑄分頁 =====
      const weaponTargets = s.inventory.weapons.map((wp) => {
        const cfg = WEAPON_CONFIGS[wp.weaponId];
        return {
          kind: 'weapon' as const,
          key: wp.uid,
          name: `${cfg.name}${wp.enhanceLevel > 0 ? ` +${wp.enhanceLevel}` : ''}`,
          tier: cfg.tier,
          quality: wp.quality,
          affixes: wp.affixes,
          equipped: wp.uid === s.equippedWeapon.uid,
          tag: '武器',
        };
      });

      const gearTargets = s.ownedGear
        .filter((gid) => Boolean(GEAR_CONFIGS[gid]))
        .map((gid) => {
          const cfg = GEAR_CONFIGS[gid];
          const roll = s.gearRolls[gid] ?? { quality: 'common' as EquipQuality, affixes: [] };
          return {
            kind: 'gear' as const,
            key: gid,
            name: cfg.name,
            tier: cfg.tier,
            quality: roll.quality,
            affixes: roll.affixes,
            equipped: s.equippedGear[cfg.slot] === gid,
            tag: GEAR_SLOT_LABELS[cfg.slot],
          };
        });

      const allTargets = [...weaponTargets, ...gearTargets];
      if (s.pendingReforge) {
        this.selectedReforgeTarget = {
          kind: s.pendingReforge.targetKind,
          key: s.pendingReforge.targetKey,
        };
      } else if (
        !this.selectedReforgeTarget ||
        !allTargets.some(
          (t) =>
            t.kind === this.selectedReforgeTarget?.kind &&
            t.key === this.selectedReforgeTarget?.key,
        )
      ) {
        this.selectedReforgeTarget = { kind: 'weapon', key: s.equippedWeapon.uid };
      }

      const activeTarget =
        allTargets.find(
          (t) =>
            t.kind === this.selectedReforgeTarget?.kind &&
            t.key === this.selectedReforgeTarget?.key,
        ) ?? allTargets[0];

      const pending = s.pendingReforge;
      const compareHtml = pending
        ? `
          <div class="reforge-compare-panel">
            <div class="reforge-compare-header">
              <span>⚖ 洗鍊預覽：<strong>${pending.itemName}${pending.enhanceLevel > 0 ? ` +${pending.enhanceLevel}` : ''}</strong>（T${pending.tier}）</span>
              ${
                pending.upgradedQuality
                  ? `<span class="reforge-upgrade-badge">✨ 品質升階！${EQUIP_QUALITY_META[pending.oldQuality].label} → ${EQUIP_QUALITY_META[pending.newQuality].label}</span>`
                  : `<span style="font-size:12px;color:#6b4b32;font-weight:700">品質維持（已保留原有強化等級）</span>`
              }
            </div>
            <div class="reforge-compare-grid">
              <div class="reforge-col old">
                <div class="reforge-col-title">
                  <span>原詞條</span>
                  ${this.renderQualityPill(pending.oldQuality)}
                </div>
                ${this.renderAffixChips(pending.oldAffixes)}
              </div>
              <div class="reforge-col new">
                <div class="reforge-col-title">
                  <span>✨ 新詞條</span>
                  ${this.renderQualityPill(pending.newQuality)}
                </div>
                ${this.renderAffixChips(pending.newAffixes)}
              </div>
            </div>
            <div class="reforge-decision-row">
              <button class="btn-classic btn-jade" id="btn-reforge-accept" style="min-width:170px;height:40px;font-size:14px">
                ✔ 保留新詞條
              </button>
              <button class="btn-classic btn-wood" id="btn-reforge-discard" style="min-width:150px;height:40px;font-size:14px">
                ↩ 維持原樣
              </button>
            </div>
          </div>
        `
        : '';

      const cost = activeTarget ? getReforgeCost(activeTarget.tier) : null;
      const oreName = cost ? ITEM_CONFIGS[cost.oreId].name : '';
      const canReforge =
        !pending &&
        Boolean(activeTarget && cost) &&
        s.inventory.items[cost!.oreId] >= cost!.oreCost &&
        s.gold >= cost!.goldCost;
      const upgradeRatePct = Math.min(48, 16 + (smithLvl - 1) * 4);

      const selectorHtml = allTargets
        .map((t) => {
          const isSelected =
            activeTarget?.kind === t.kind && activeTarget?.key === t.key;
          return `
            <button
              class="reforge-target-btn ${isSelected ? 'selected' : ''}"
              data-reforge-kind="${t.kind}"
              data-reforge-key="${t.key}"
              ${pending ? 'disabled' : ''}
            >
              <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">
                ${this.renderQualityPill(t.quality)}
                <strong style="font-size:12.5px;color:#381e10">T${t.tier} ${t.name}</strong>
              </div>
              <div style="font-size:11px;color:#6b4b32;display:flex;justify-content:space-between;width:100%">
                <span>${t.tag}${t.equipped ? '・裝備中' : ''}</span>
                <span>${t.affixes.length} 條詞條</span>
              </div>
            </button>
          `;
        })
        .join('');

      bodyHtml = `
        <div class="parchment-box">
          <div style="font-size:12.5px;font-weight:700;color:#1f4b87">
            選擇武器或防具消耗礦石與銀兩重新隨機詞條：完整保留 <strong>+0～+10 強化等級</strong>，永不降階，且有 <strong>${upgradeRatePct}%</strong> 機率升階品質（普通白裝洗鍊必定升至精良綠裝以上）！
          </div>
          ${compareHtml}
          <div style="font-weight:800;font-size:13px;color:#9e2219">1. 選擇洗鍊裝備（點擊切換）：</div>
          <div class="reforge-target-grid">${selectorHtml}</div>
          ${
            activeTarget && cost
              ? `
            <div class="reforge-action-box">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:14.5px;font-weight:800;color:#9e2219">
                <span>目標：</span>
                ${this.renderQualityPill(activeTarget.quality)}
                <span>T${activeTarget.tier} ${activeTarget.name}</span>
              </div>
              ${this.renderAffixChips(activeTarget.affixes)}
              <div style="font-size:13px;font-weight:700;color:#381e10">
                洗鍊消耗：<strong>${oreName} x${cost.oreCost}</strong> ＋ <strong>銀兩 ${cost.goldCost} G</strong>
                （持有：${oreName} ${s.inventory.items[cost.oreId]} ｜ ${s.gold} G）
              </div>
              <div>
                <button
                  class="btn-classic btn-gold"
                  id="btn-reforge-roll"
                  ${canReforge ? '' : 'disabled'}
                  style="height:42px;min-width:250px;font-size:14.5px"
                >
                  ${
                    pending
                      ? '請先於上方決定「保留新詞條」或「維持原樣」'
                      : canReforge
                        ? '⚒ 開始洗鍊（保留強化等級）'
                        : '礦石或銀兩不足'
                  }
                </button>
              </div>
            </div>
          `
              : ''
          }
        </div>
      `;
    }

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card">
          <div class="scroll-modal-header">
            <h2>⚒ 鐵匠巴隆的鑄劍坊（強化・傳說鍛造・詞條洗鍊）</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            <div style="font-weight:800;text-align:center;font-size:13px">
              鐵礦：${s.inventory.items.iron_ore} ｜ 秘銀：${s.inventory.items.mithril_ore} ｜ 龍晶：${s.inventory.items.dragon_crystal} ｜ 銀兩：${s.gold} G ｜ 打鐵：Lv.${smithLvl}（${s.professions.smithing.exp}/${smithNext}）
            </div>
            <div class="tab-row">
              <button class="btn-classic ${this.blacksmithTab === 'enhance' ? 'btn-crimson' : 'btn-wood'}" id="tab-enhance">強化現有武器</button>
              <button class="btn-classic ${this.blacksmithTab === 'craft' ? 'btn-crimson' : 'btn-wood'}" id="tab-craft">鍛造新武器（T2–T5）</button>
              <button class="btn-classic ${this.blacksmithTab === 'reforge' ? 'btn-crimson' : 'btn-wood'}" id="tab-reforge">✨ 詞條洗鍊${s.pendingReforge ? ' (!)' : ''}</button>
            </div>
            ${bodyHtml}
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelector('#tab-enhance')?.addEventListener('click', () => {
      if (s.pendingReforge) return;
      this.blacksmithTab = 'enhance';
      this.render(true);
    });
    this.container.querySelector('#tab-craft')?.addEventListener('click', () => {
      if (s.pendingReforge) return;
      this.blacksmithTab = 'craft';
      this.render(true);
    });
    this.container.querySelector('#tab-reforge')?.addEventListener('click', () => {
      this.blacksmithTab = 'reforge';
      this.render(true);
    });
    this.container.querySelector('#btn-do-enhance')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_ENHANCE_WEAPON);
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-craft]').forEach((btn) => {
      btn.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_CRAFT_WEAPON, { weaponId: btn.dataset.craft as WeaponId });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-reforge-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.dataset.reforgeKind as 'weapon' | 'gear';
        const key = btn.dataset.reforgeKey ?? '';
        if (kind && key) {
          this.selectedReforgeTarget = { kind, key };
          this.render(true);
        }
      });
    });
    this.container.querySelector('#btn-reforge-roll')?.addEventListener('click', () => {
      if (!this.selectedReforgeTarget) return;
      EventBus.emit(GAME_EVENTS.ACTION_REFORGE_ROLL, {
        targetKind: this.selectedReforgeTarget.kind,
        targetKey: this.selectedReforgeTarget.key,
      });
    });
    this.container.querySelector('#btn-reforge-accept')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_REFORGE_ACCEPT);
    });
    this.container.querySelector('#btn-reforge-discard')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_REFORGE_DISCARD);
    });
  }

  private renderTowerEntry(s: HudSnapshot): void {
    const highest = s.highestTowerFloor;
    const checkpoints: number[] = [1];
    for (let cp = 6; cp <= 46; cp += 5) {
      if (highest >= cp - 1) {
        checkpoints.push(cp);
      }
    }

    const cpButtonsHtml = checkpoints
      .map(
        (fl) => `
        <button class="btn-classic ${fl === 1 ? 'btn-jade' : 'btn-gold'}" data-start-tower="${fl}" style="min-width:128px;height:40px;font-size:13px">
          ⚔ 單人第 ${fl} 層
        </button>`,
      )
      .join('');

    const party = s.party;
    let partyTowerSection = '';
    if (party) {
      const partySize = party.members.length;
      const hpBonusPct = Math.max(0, partySize - 1) * 45;
      if (party.isLeader) {
        const partyCpButtons = checkpoints
          .map(
            (fl) => `
            <button class="btn-classic btn-crimson" data-start-party-tower="${fl}" style="min-width:136px;height:40px;font-size:13px">
              🛡 全隊挑戰 ${fl}F
            </button>`,
          )
          .join('');
        partyTowerSection = `
          <div class="parchment-box" style="border-color:#059669;background:rgba(209,250,229,0.58)">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">
              <strong style="font-size:14.5px;color:#065f46">👑 組隊共闖無盡魔塔（目前 ${partySize} 人小隊 [${party.code}]）</strong>
              <span style="font-size:12px;font-weight:800;color:#047857">怪物 HP +${hpBonusPct}% ｜ 各隊員獨立掉寶＋更新個人紀錄</span>
            </div>
            <div style="font-size:12px;color:#064e3b;margin-top:2px">
              點擊下方任一檢查點，將向所有在線隊友發送「進入魔塔副本」通知，全隊同步傳送至專屬共鬥房間！
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:6px">
              ${partyCpButtons}
            </div>
          </div>
        `;
      } else {
        partyTowerSection = `
          <div class="parchment-box" style="border-color:#059669;background:rgba(209,250,229,0.48)">
            <strong style="font-size:14px;color:#065f46">🛡 你目前身處 ${partySize} 人小隊 [${party.code}]</strong>
            <div style="font-size:12.5px;color:#064e3b;margin-top:2px">
              由<strong>隊長</strong>在此點擊「全隊挑戰」後，全隊將自動同步傳送進專屬共鬥魔塔房間；你也可以直接於下方自行單人挑戰。
            </div>
          </div>
        `;
      }
    }

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card" style="max-width:760px">
          <div class="scroll-modal-header" style="background:linear-gradient(180deg,#6b21a8,#3b0764)">
            <h2>🗼 無盡魔塔（1–50 層單人／4 人組隊試煉擂台）</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            <div class="parchment-box">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
                <strong style="font-size:16px;color:#6b21a8">歷史最高通關：第 ${highest} / 50 層</strong>
                <span style="font-size:12.5px;font-weight:800;color:#1e7d5d">目前戰力：${s.combatPower}（Lv.${s.level}）</span>
              </div>
              <div style="font-size:12.5px;line-height:1.75;color:#381e10">
                • <strong>限時通關</strong>：每層限時 90 秒，清光魔物自動回復 30% HP/MP 並 3 秒後進下一層。<br/>
                • <strong>安全保障</strong>：死亡或超時<strong>不扣經驗</strong>，自動結算已掉落戰利品回城；途中隨時可點「🏆 領獎撤退」。<br/>
                • <strong>全職業掉寶階梯</strong>：普通層 35%–60% 掉落隨機職業裝備（26 層起開放神話紅裝）。<br/>
                • <strong>每 5 層強化頭目保底</strong>：<strong>100% 必掉全職業魔塔專屬裝備</strong>；15 層起可出<strong style="color:#dc2626">神話（紅裝）</strong>；30／40／50 層保底<strong style="color:#b45309">傳說（金）</strong>以上！
              </div>
            </div>

            ${partyTowerSection}

            <div class="parchment-box">
              <strong style="font-size:14px;color:#9e2219">單人出發檢查點（每通關 5 層永久解鎖新起點）：</strong>
              <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:4px">
                ${cpButtonsHtml}
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelectorAll<HTMLButtonElement>('[data-start-tower]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const startFloor = Number(btn.dataset.startTower ?? 1);
        EventBus.emit(GAME_EVENTS.ACTION_START_TOWER, { startFloor });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-start-party-tower]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const startFloor = Number(btn.dataset.startPartyTower ?? 1);
        EventBus.emit(GAME_EVENTS.ACTION_START_PARTY_TOWER, { startFloor });
      });
    });
  }

  private escapeHtml(raw: string): string {
    return raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private renderParty(s: HudSnapshot): void {
    const isOnline = s.multiplayer.online;
    const party = s.party;

    let bodyHtml = '';
    if (!isOnline) {
      bodyHtml = `
        <div class="parchment-box" style="text-align:center;padding:24px 18px">
          <div style="font-size:18px;font-weight:900;color:#9e2219">🛰 目前為訪客／離線模式</div>
          <div style="font-size:13.5px;color:#381e10;line-height:1.8;margin-top:8px">
            即時多人組隊（最多 4 人小隊）、同圖共享經驗加成、隊伍專屬聊天頻道與「組隊共闖無盡魔塔」需要登入帳號連線。<br/>
            請點擊右上角「<strong>主選單</strong>」並使用 Email／帳號登入，即可與朋友連線組隊冒險！
          </div>
        </div>
      `;
    } else {
      const sameMapHtml =
        s.sameMapPlayers.length === 0
          ? `<div style="font-size:12.5px;color:#5c422c">目前地圖（${this.escapeHtml(s.mapName)}）暫無其他在線冒險者；你可以直接建立小隊並將 <strong>4 碼組隊碼</strong> 透過 WhatsApp／語音報給朋友加入！</div>`
          : s.sameMapPlayers
              .map((p) => {
                const cls = CLASS_CONFIGS[p.classId];
                return `
                  <div class="craft-row" style="padding:7px 10px">
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                      <strong style="color:${p.isPartyMember ? '#047857' : '#381e10'}">${this.escapeHtml(p.name)}</strong>
                      <span style="font-size:12px;color:#1f4b87;font-weight:800">${cls?.name ?? p.classId} Lv.${p.level}</span>
                      ${p.isPartyMember ? `<span class="quality-pill" style="background:#d1fae5;color:#047857;border-color:#059669">同隊隊友</span>` : ''}
                    </div>
                    ${
                      p.isPartyMember
                        ? `<span style="font-size:12px;color:#059669;font-weight:800">已在隊伍中</span>`
                        : `<button class="btn-classic btn-jade" data-party-invite-uid="${this.escapeHtml(p.uid)}" data-party-invite-name="${this.escapeHtml(p.name)}" style="font-size:12px;padding:4px 10px">📨 邀請組隊</button>`
                    }
                  </div>
                `;
              })
              .join('');

      if (!party) {
        bodyHtml = `
          <div class="parchment-box">
            <div style="font-size:13px;line-height:1.75;color:#381e10">
              • <strong>組隊紅利</strong>：同圖 1000 範圍內共享經驗值與委託任務進度，<strong>2 人 +10%、3 人 +20%、4 人 +30%</strong>，且各自獨立掉寶不搶裝！<br/>
              • <strong>團隊輔助</strong>：祭司「治癒之光／神聖祝福」與戰士「戰吼狂暴」對同隊隊友生效範圍 <strong>+40%</strong>。<br/>
              • <strong>組隊魔塔</strong>：隊長於「試煉之塔傳送門」點「全隊挑戰」，全隊同步進入專屬魔塔共鬥！
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:8px">
              <button class="btn-classic btn-jade" id="btn-party-create" style="height:40px;font-size:14px;padding:0 16px">
                ✨ 建立小隊（產生 4 碼代碼）
              </button>
              <form id="party-join-form" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                <input
                  id="party-code-input"
                  class="party-code-input"
                  type="text"
                  maxlength="4"
                  placeholder="輸入4碼代碼"
                  autocomplete="off"
                />
                <button type="submit" class="btn-classic btn-gold" style="height:38px;font-size:13px">🤝 加入小隊</button>
              </form>
            </div>
          </div>

          <div class="parchment-box">
            <strong style="font-size:14px;color:#9e2219">📍 目前同圖在線玩家（${this.escapeHtml(s.mapName)}）：</strong>
            <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px">
              ${sameMapHtml}
            </div>
          </div>
        `;
      } else {
        const rallyCdSec = Math.ceil(s.rallyCooldownMs / 1000);
        const membersHtml = party.members
          .map((m) => {
            const cls = CLASS_CONFIGS[m.classId];
            const mapName = MAP_CONFIGS[m.mapId]?.shortName ?? m.mapId;
            const isLeader = m.uid === party.leaderUid;
            const isMe = m.uid === party.myUid;
            return `
              <div class="craft-row" style="border-left:4px solid ${isLeader ? '#eab308' : '#10b981'};padding:8px 10px">
                <div style="flex:1;min-width:190px">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                    <strong style="font-size:14.5px;color:#065f46">${isLeader ? '👑 ' : ''}${this.escapeHtml(m.name)}${isMe ? '（你）' : ''}</strong>
                    <span style="font-size:12px;font-weight:800;color:#1f4b87">${cls?.name ?? m.classId} Lv.${m.level}</span>
                    <span style="font-size:11.5px;color:#5c422c">📍 ${this.escapeHtml(mapName)}</span>
                  </div>
                  <div style="font-size:11.5px;color:#381e10;margin-top:3px">
                    HP ${m.hp}/${m.maxHp} ｜ MP ${m.mp}/${m.maxMp}
                  </div>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  ${
                    party.isLeader && !isMe
                      ? `
                        <button class="btn-classic btn-gold" data-party-transfer="${this.escapeHtml(m.uid)}" style="font-size:11.5px;padding:4px 9px">👑 轉移隊長</button>
                        <button class="btn-classic btn-crimson" data-party-kick="${this.escapeHtml(m.uid)}" style="font-size:11.5px;padding:4px 9px">踢出</button>
                      `
                      : ''
                  }
                </div>
              </div>
            `;
          })
          .join('');

        bodyHtml = `
          <div class="parchment-box" style="border-color:#059669;background:rgba(209,250,229,0.42)">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
                <span style="font-size:13.5px;font-weight:800;color:#065f46">組隊代碼：</span>
                <span class="party-code-badge">${this.escapeHtml(party.code)}</span>
                <button class="btn-classic btn-wood" id="btn-copy-party-code" style="font-size:12px;padding:4px 10px">📋 複製代碼</button>
              </div>
              <div style="font-size:12.5px;font-weight:900;color:#047857">
                成員 ${party.members.length} / ${party.maxMembers} ｜ 目前經驗加成：${party.expBonusPct > 0 ? `+${party.expBonusPct}%` : '同圖集合即生效'}
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
              ${
                !party.isLeader
                  ? `<button class="btn-classic btn-jade" id="btn-modal-rally" ${rallyCdSec > 0 ? 'disabled' : ''}>
                      ${rallyCdSec > 0 ? `🧭 傳送冷卻中 (${rallyCdSec}s)` : '🧭 傳送至隊長身邊'}
                    </button>`
                  : `<span style="font-size:12px;color:#065f46;font-weight:800;align-self:center">👑 你是隊長：可於試煉之塔發起「全隊挑戰」</span>`
              }
              <button class="btn-classic btn-crimson" id="btn-party-leave" style="margin-left:auto">🚪 退出隊伍</button>
            </div>
          </div>

          <div class="parchment-box">
            <strong style="font-size:14px;color:#9e2219">🛡 小隊成員清單：</strong>
            <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px">
              ${membersHtml}
            </div>
          </div>

          <div class="parchment-box">
            <strong style="font-size:14px;color:#9e2219">📍 同圖在線玩家快速邀請（${this.escapeHtml(s.mapName)}）：</strong>
            <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px">
              ${sameMapHtml}
            </div>
          </div>
        `;
      }
    }

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card" style="max-width:740px">
          <div class="scroll-modal-header" style="background:linear-gradient(180deg,#0f766e,#064e3b)">
            <h2>👥 即時多人小隊（上限 4 人・經驗共享・共闖魔塔）</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            ${bodyHtml}
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelector('#btn-party-create')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_PARTY_CREATE);
    });
    this.container.querySelector('#party-join-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = this.container.querySelector('#party-code-input') as HTMLInputElement | null;
      const code = input?.value.trim() ?? '';
      if (code) {
        EventBus.emit(GAME_EVENTS.ACTION_PARTY_JOIN_CODE, { code });
      }
    });
    this.container.querySelector('#btn-copy-party-code')?.addEventListener('click', () => {
      if (!party) return;
      void navigator.clipboard?.writeText(party.code).then(
        () => EventBus.emit(GAME_EVENTS.TOAST, { text: `📋 已複製組隊碼【${party.code}】！快貼給朋友吧！`, color: '#34d399' }),
        () => EventBus.emit(GAME_EVENTS.TOAST, { text: `組隊碼：【${party.code}】（請手動抄寫分享）`, color: '#fde047' }),
      );
    });
    this.container.querySelector('#btn-modal-rally')?.addEventListener('click', () => {
      this.close();
      EventBus.emit(GAME_EVENTS.ACTION_PARTY_RALLY_TO_LEADER);
    });
    this.container.querySelector('#btn-party-leave')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_PARTY_LEAVE);
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-party-invite-uid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_PARTY_INVITE, {
          targetUid: btn.dataset.partyInviteUid ?? '',
          targetName: btn.dataset.partyInviteName ?? '冒險者',
        });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-party-kick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_PARTY_KICK, {
          targetUid: btn.dataset.partyKick ?? '',
        });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-party-transfer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_PARTY_TRANSFER_LEADER, {
          targetUid: btn.dataset.partyTransfer ?? '',
        });
      });
    });
  }

  private renderSharedStash(s: HudSnapshot): void {
    const stashItems = SharedStashSystem.getItems();
    const stashCardsHtml =
      stashItems.length === 0
        ? `<div style="text-align:center;padding:16px;font-size:13px;color:#6b4b32;font-weight:700">
            帳號共用倉庫目前是空的！你可以在角色冊 [C] 將打到的跨職業神裝點「存倉」，再切換其他角色槽位取出。
          </div>`
        : stashItems
            .map((it) => {
              if (it.kind === 'weapon') {
                const cfg = WEAPON_CONFIGS[it.weapon.weaponId];
                const atk = computeWeaponTotalAttack(it.weapon);
                const qMeta = EQUIP_QUALITY_META[it.weapon.quality] ?? EQUIP_QUALITY_META.common;
                const reqClass = cfg.requiredClass ?? cfg.classId;
                const wrongClass = reqClass !== s.classId;
                return `
                  <div class="craft-row" style="flex-direction:column;align-items:stretch;gap:4px">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                      <span style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
                        ${this.renderQualityPill(it.weapon.quality)}
                        <strong style="color:${qMeta.color}">T${cfg.tier} ${cfg.name}${it.weapon.enhanceLevel > 0 ? ` +${it.weapon.enhanceLevel}` : ''}</strong>
                        <span style="font-size:12px">（攻 ${atk}）</span>
                        <span class="class-req-tag ${wrongClass ? 'mismatch' : ''}">限:${CLASS_CONFIGS[reqClass].name}</span>
                      </span>
                      <button class="btn-classic btn-jade" data-stash-take="${it.stashId}" style="padding:4px 11px;font-size:12px">
                        取出至行囊
                      </button>
                    </div>
                    ${cfg.mythicPerkId ? this.renderMythicPerkPill(cfg.mythicPerkId) : ''}
                    ${it.weapon.affixes.length > 0 ? this.renderAffixChips(it.weapon.affixes) : ''}
                  </div>`;
              }
              const cfg = GEAR_CONFIGS[it.gearId];
              const qMeta = EQUIP_QUALITY_META[it.roll.quality] ?? EQUIP_QUALITY_META.common;
              const wrongClass = Boolean(cfg.requiredClass && cfg.requiredClass !== s.classId);
              const clsTag = cfg.requiredClass
                ? `<span class="class-req-tag ${wrongClass ? 'mismatch' : ''}">限:${CLASS_CONFIGS[cfg.requiredClass].name}</span>`
                : `<span class="class-req-tag">全職業</span>`;
              return `
                <div class="craft-row" style="flex-direction:column;align-items:stretch;gap:4px">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                    <span style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
                      ${this.renderQualityPill(it.roll.quality)}
                      <strong style="color:${qMeta.color}">T${cfg.tier} ${cfg.name}</strong>
                      <span style="font-size:11.5px;color:#6b4b32">（${GEAR_SLOT_LABELS[cfg.slot]}）</span>
                      ${clsTag}
                    </span>
                    <button class="btn-classic btn-jade" data-stash-take="${it.stashId}" style="padding:4px 11px;font-size:12px">
                      取出至行囊
                    </button>
                  </div>
                  ${cfg.mythicPerkId ? this.renderMythicPerkPill(cfg.mythicPerkId) : ''}
                  ${it.roll.affixes.length > 0 ? this.renderAffixChips(it.roll.affixes) : ''}
                </div>`;
            })
            .join('');

    const depositWeapons = s.inventory.weapons.filter((w) => w.uid !== s.equippedWeapon.uid);
    const equippedGearSet = new Set(Object.values(s.equippedGear).filter(Boolean));
    const depositGear = s.ownedGear.filter((gid) => !equippedGearSet.has(gid) && Boolean(GEAR_CONFIGS[gid]));

    const quickDepositHtml =
      depositWeapons.length === 0 && depositGear.length === 0
        ? `<div style="font-size:12px;color:#6b4b32">目前行囊沒有未穿戴的裝備可存入。</div>`
        : `<div style="display:flex;flex-wrap:wrap;gap:6px">
            ${depositWeapons
              .map((w) => {
                const cfg = WEAPON_CONFIGS[w.weaponId];
                const qLabel = EQUIP_QUALITY_META[w.quality].label;
                return `<button class="btn-classic btn-wood" data-stash-dep-w="${w.uid}" style="padding:3px 9px;font-size:11.5px">＋ 存 [${qLabel}]${cfg.name}</button>`;
              })
              .join('')}
            ${depositGear
              .map((gid) => {
                const cfg = GEAR_CONFIGS[gid];
                const r = s.gearRolls[gid];
                const qLabel = EQUIP_QUALITY_META[r?.quality ?? 'common'].label;
                return `<button class="btn-classic btn-wood" data-stash-dep-g="${gid}" style="padding:3px 9px;font-size:11.5px">＋ 存 [${qLabel}]${cfg.name}</button>`;
              })
              .join('')}
          </div>`;

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card" style="max-width:780px">
          <div class="scroll-modal-header" style="background:linear-gradient(180deg,#1d4ed8,#1e3a8a)">
            <h2>📦 帳號共用倉庫（${stashItems.length} / ${SHARED_STASH_MAX_SLOTS} 格 · 3 角色槽位互通）</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            <div class="parchment-box">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
                <span style="font-size:12.5px;font-weight:700;color:#1f4b87">
                  同帳號的 3 個角色槽位共享此倉庫（已登入自動同步至 Firestore 雲端，離線存於本機）。
                </span>
                <button class="btn-classic btn-gold" id="btn-stash-back-char" style="padding:4px 10px;font-size:12px">
                  ↩ 返回角色冊
                </button>
              </div>
              <div style="font-weight:800;font-size:12.5px;color:#9e2219;margin-top:4px">快速存入目前角色未穿戴裝備：</div>
              ${quickDepositHtml}
            </div>

            <div class="parchment-box">
              <strong style="font-size:14px;color:#9e2219">倉庫內裝備清單（點擊「取出至行囊」轉移給目前角色 ${s.characterName}）：</strong>
              ${stashCardsHtml}
            </div>
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelector('#btn-stash-back-char')?.addEventListener('click', () => {
      this.open('character');
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-stash-take]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_STASH_WITHDRAW, { stashId: b.dataset.stashTake });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-stash-dep-w]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_STASH_DEPOSIT_WEAPON, { uid: b.dataset.stashDepW });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-stash-dep-g]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_STASH_DEPOSIT_GEAR, { gearId: b.dataset.stashDepG as GearId });
      });
    });
  }

  private renderLeaderboard(s: HudSnapshot): void {
    const lb = this.leaderboardState;
    const cacheSec = LeaderboardSystem.getCacheRemainingSec(this.leaderboardTab);

    const formatScore = (entry: LeaderboardEntry): string => {
      if (this.leaderboardTab === 'tower_floor') {
        const tStr = entry.clearTimeMs ? `（${(entry.clearTimeMs / 1000).toFixed(1)}s）` : '';
        return `第 ${entry.score} 層 ${tStr}`;
      }
      if (this.leaderboardTab === 'flame_dragon_speed') {
        return `${(entry.score / 1000).toFixed(2)} 秒`;
      }
      return `${entry.score.toLocaleString()} 戰力`;
    };

    const mySummary =
      this.leaderboardTab === 'tower_floor'
        ? `我的最佳紀錄：第 ${s.highestTowerFloor} 層`
        : this.leaderboardTab === 'flame_dragon_speed'
          ? `我的最佳紀錄：${s.bestBossClearMs ? `${(s.bestBossClearMs / 1000).toFixed(2)} 秒` : '尚未擊殺深淵炎龍'}`
          : `我的目前戰力：${s.combatPower.toLocaleString()}`;

    let tableHtml = '';
    if (lb.loading) {
      tableHtml = `<div style="text-align:center;padding:24px;font-weight:800;color:#6b4b32">⏳ 正在讀取全服榮耀榜...</div>`;
    } else if (lb.offline) {
      tableHtml = `
        <div style="text-align:center;padding:20px;line-height:1.8;color:#6b4b32;font-weight:700">
          🛰 目前為<strong>訪客離線模式</strong>。<br/>
          請返回主選單登入 Firebase 帳號，即可即時瀏覽與角逐全服前 20 名排行榜！
        </div>`;
    } else if (lb.error) {
      tableHtml = `<div style="text-align:center;padding:18px;color:#b91c1c;font-weight:800">⚠ ${lb.error}</div>`;
    } else if (lb.entries.length === 0) {
      tableHtml = `<div style="text-align:center;padding:22px;color:#6b4b32;font-weight:700">🏆 此榜單目前尚無人上榜，快成為第一位全服傳奇吧！</div>`;
    } else {
      tableHtml = `
        <div class="lb-table">
          ${lb.entries
            .map((e, i) => {
              const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`;
              const clsName = CLASS_CONFIGS[e.classId]?.name ?? e.classId;
              return `
                <div class="lb-row ${i < 3 ? 'top3' : ''}">
                  <span class="lb-rank">${medal}</span>
                  <span class="lb-name"><strong>${e.characterName}</strong> <small>Lv.${e.level} ${clsName}</small></span>
                  <span class="lb-score">${formatScore(e)}</span>
                </div>`;
            })
            .join('')}
        </div>`;
    }

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card" style="max-width:740px">
          <div class="scroll-modal-header" style="background:linear-gradient(180deg,#b45309,#78350f)">
            <h2>🏆 榮耀石碑・全服排行榜（前 20 名）</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            <div class="tab-row">
              <button class="btn-classic ${this.leaderboardTab === 'tower_floor' ? 'btn-crimson' : 'btn-wood'}" data-lb-tab="tower_floor">🗼 魔塔層數榜</button>
              <button class="btn-classic ${this.leaderboardTab === 'combat_power' ? 'btn-crimson' : 'btn-wood'}" data-lb-tab="combat_power">⚔ 綜合戰力榜</button>
              <button class="btn-classic ${this.leaderboardTab === 'flame_dragon_speed' ? 'btn-crimson' : 'btn-wood'}" data-lb-tab="flame_dragon_speed">🔥 深淵炎龍速刷榜</button>
            </div>
            <div class="parchment-box">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
                <strong style="color:#9e2219;font-size:13.5px">${mySummary}</strong>
                <button class="btn-classic btn-wood" id="btn-lb-refresh" ${lb.loading || lb.offline ? 'disabled' : ''} style="padding:3px 10px;font-size:11.5px">
                  🔄 刷新榜單${cacheSec > 0 ? `（快取 ${cacheSec}s）` : ''}
                </button>
              </div>
              ${tableHtml}
            </div>
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelectorAll<HTMLButtonElement>('[data-lb-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.lbTab as LeaderboardBoardId;
        void this.loadLeaderboardTab(nextTab, false);
      });
    });
    this.container.querySelector('#btn-lb-refresh')?.addEventListener('click', () => {
      void this.loadLeaderboardTab(this.leaderboardTab, true);
    });
  }

  private bindCommonClose(): void {
    this.container.querySelector('#btn-modal-close')?.addEventListener('click', () => this.close());
    const bg = this.container.querySelector('#modal-bg') as HTMLElement | null;
    if (!bg) return;

    let bgDownPos: { x: number; y: number } | null = null;
    bg.addEventListener('pointerdown', (e) => {
      if (e.target === bg) {
        bgDownPos = { x: e.clientX, y: e.clientY };
      } else {
        bgDownPos = null;
      }
    });
    bg.addEventListener('click', (e) => {
      if (e.target !== bg || !bgDownPos) return;
      const moved = Math.hypot(e.clientX - bgDownPos.x, e.clientY - bgDownPos.y);
      bgDownPos = null;
      if (moved < 12) {
        this.close();
      }
    });
  }
}
