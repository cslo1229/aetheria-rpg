import { CLASS_CONFIGS, getGenderLabel } from '../config/classes';
import { ENABLE_DEBUG_TOOLS, getProfessionExpToNext } from '../config/gameConfig';
import { GEAR_CONFIGS, GEAR_LIST, GEAR_SLOT_LABELS, SHOP_POTION_PRICES } from '../config/gear';
import { ITEM_CONFIGS } from '../config/items';
import { MAP_LIST } from '../config/mapConfig';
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
import { SaveSystem } from '../systems/SaveSystem';
import { GearId, GearSlot, HudSnapshot, ItemId, MapId, SaveData, StatKey, WeaponId } from '../types/game';

type ActiveModal =
  | 'none'
  | 'character'
  | 'skillTree'
  | 'blacksmith'
  | 'shop'
  | 'quests'
  | 'portal'
  | 'saveManager';
type BlacksmithTab = 'enhance' | 'craft';
type ShopTab = 'potions' | 'gear';

const RARITY_BADGE: Record<string, { label: string; color: string }> = {
  common: { label: '普通', color: '#475569' },
  rare: { label: '精良', color: '#2563eb' },
  epic: { label: '史詩', color: '#9333ea' },
  legendary: { label: '傳說', color: '#ea580c' },
};

/**
 * 清晰銳利的 HTML/CSS 彈窗系統：
 * 1. 角色冊（四維配點、頭飾／披甲／飾品、多礦石與藥水、行囊武器、[DEV] +5 級）
 * 2. 5 階連線技能樹（T1–T5 升級與裝備）
 * 3. 鐵匠巴隆的鑄劍坊（T1–T5 武器強化與秘銀／龍晶鍛造）
 * 4. 雜貨防具商瑪莎（普／高級藥水與 15 件防具飾品）
 * 5. 晨光鎮委託佈告欄（9 大成長委託進度與領獎）
 * 6. 世界傳送門（晨光鎮／霜風雪原／熔岩深淵，含建議等級與高難度警示）
 * 7. 存檔與跨裝置同步管理（手動存檔、下載 JSON、複製 Base64 存檔碼、匯入驗證）
 */
export class ModalOverlay {
  private snapshot: HudSnapshot | null = null;
  private activeModal: ActiveModal = 'none';
  private blacksmithTab: BlacksmithTab = 'enhance';
  private shopTab: ShopTab = 'potions';
  private selectedSkillTier = 1;
  private lastHash = '';

  constructor(
    private readonly container: HTMLElement,
    private readonly getSaveSnapshot?: () => SaveData | null,
  ) {
    this.setupListeners();
  }

  private setupListeners(): void {
    EventBus.on(GAME_EVENTS.HUD_UPDATE, (payload: unknown) => {
      this.snapshot = payload as HudSnapshot;
      if (this.activeModal !== 'none' && this.activeModal !== 'saveManager') {
        this.render(false);
      }
    });
    EventBus.on(GAME_EVENTS.TOGGLE_CHAR_PANEL, () => this.toggle('character'));
    EventBus.on(GAME_EVENTS.TOGGLE_SKILL_TREE, () => this.toggle('skillTree'));
    EventBus.on(GAME_EVENTS.TOGGLE_QUEST_PANEL, () => this.toggle('quests'));
    EventBus.on(GAME_EVENTS.OPEN_BLACKSMITH, () => this.open('blacksmith'));
    EventBus.on(GAME_EVENTS.OPEN_SHOP, () => this.open('shop'));
    EventBus.on(GAME_EVENTS.OPEN_PORTAL, () => this.open('portal'));
    EventBus.on(GAME_EVENTS.OPEN_SAVE_MANAGER, () => this.open('saveManager'));
    EventBus.on(GAME_EVENTS.CLOSE_MODALS, () => this.close());
    EventBus.on(GAME_EVENTS.ACTION_RETURN_MENU, () => this.close());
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
    const hash = JSON.stringify({
      modal: this.activeModal,
      bTab: this.blacksmithTab,
      sTab: this.shopTab,
      tier: this.selectedSkillTier,
      mapId: s.mapId,
      gender: s.gender,
      level: s.level,
      hp: s.hp,
      mp: s.mp,
      gold: s.gold,
      statPoints: s.statPoints,
      skillPoints: s.skillPoints,
      stats: s.stats,
      skillLevels: s.skillLevels,
      slots: s.skillSlots.map((sl) => sl.skillId),
      eq: s.equippedWeapon,
      gear: s.equippedGear,
      ownedGear: s.ownedGear,
      quests: s.quests,
      items: s.inventory.items,
      weaponsCount: s.inventory.weapons.length,
      prof: s.professions,
    });
    if (!force && hash === this.lastHash) return;
    this.lastHash = hash;

    if (this.activeModal === 'character') this.renderCharacter(s);
    else if (this.activeModal === 'skillTree') this.renderSkillTree(s);
    else if (this.activeModal === 'blacksmith') this.renderBlacksmith(s);
    else if (this.activeModal === 'shop') this.renderShop(s);
    else if (this.activeModal === 'quests') this.renderQuests(s);
    else if (this.activeModal === 'portal') this.renderPortal(s);
    else if (this.activeModal === 'saveManager') this.renderSaveManager(s);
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
            </div>
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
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
    const miningNext = getProfessionExpToNext(s.professions.mining.level);
    const smithNext = getProfessionExpToNext(s.professions.smithing.level);
    const eqCfg = WEAPON_CONFIGS[s.equippedWeapon.weaponId];
    const eqAtk = computeWeaponTotalAttack(s.equippedWeapon);

    const statRows: Array<{ key: StatKey; name: string; desc: string }> = [
      { key: 'str', name: 'STR 力量', desc: '提升物理攻擊力' },
      { key: 'dex', name: 'DEX 敏捷', desc: '提升攻速、暴擊與閃避' },
      { key: 'int', name: 'INT 智力', desc: '提升魔攻與法力上限' },
      { key: 'con', name: 'CON 體質', desc: '提升生命上限與防禦' },
    ];

    const gearSlotsHtml = (['helm', 'armor', 'accessory'] as GearSlot[])
      .map((slot) => {
        const eqId = s.equippedGear[slot];
        const eqG = eqId ? GEAR_CONFIGS[eqId] : null;
        const ownedInSlot = s.ownedGear.filter((id) => GEAR_CONFIGS[id]?.slot === slot);
        return `
          <div class="stat-row">
            <div>
              <strong>${GEAR_SLOT_LABELS[slot]}：</strong>
              <span style="color:${eqG ? '#9e2219' : '#6b4b32'};font-weight:700">
                ${eqG ? eqG.name : '未裝備（瑪莎商店購買或擊殺魔王掉落）'}
              </span>
            </div>
            <div style="display:flex;gap:4px;flex-wrap:wrap">
              ${ownedInSlot
                .filter((id) => id !== eqId)
                .map(
                  (id) =>
                    `<button class="btn-classic btn-wood" data-equip-gear="${id}" style="padding:3px 8px;font-size:11px">換裝 ${GEAR_CONFIGS[id].name}</button>`,
                )
                .join('')}
            </div>
          </div>`;
      })
      .join('');

    const weaponsHtml = s.inventory.weapons
      .slice(-6)
      .reverse()
      .map((wp) => {
        const cfg = WEAPON_CONFIGS[wp.weaponId];
        const atk = computeWeaponTotalAttack(wp);
        const isEq = wp.uid === s.equippedWeapon.uid;
        return `
          <div class="weapon-row ${isEq ? 'equipped' : ''}">
            <span><strong>T${cfg.tier} ${cfg.name}${wp.enhanceLevel > 0 ? ` +${wp.enhanceLevel}` : ''}</strong>（攻 ${atk}）</span>
            ${
              isEq
                ? `<span style="color:#1e7d5d;font-weight:800;font-size:12px">已裝備</span>`
                : `<button class="btn-classic btn-wood" data-equip="${wp.uid}" style="padding:4px 10px;font-size:12px">裝備</button>`
            }
          </div>`;
      })
      .join('');

    const hpTotal = s.inventory.items.hp_potion + s.inventory.items.hp_potion_lg;
    const mpTotal = s.inventory.items.mp_potion + s.inventory.items.mp_potion_lg;

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card">
          <div class="scroll-modal-header">
            <h2>角色冊・${s.characterName}（${cls.name}${getGenderLabel(s.gender)}） Lv.${s.level} · 槽位 ${s.slotId}</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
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
                <div style="font-weight:800;color:#9e2219">
                  目前武器：T${eqCfg.tier} ${eqCfg.name}${s.equippedWeapon.enhanceLevel > 0 ? ` +${s.equippedWeapon.enhanceLevel}` : ''}（總攻 ${eqAtk}）
                </div>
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
    this.container.querySelectorAll<HTMLButtonElement>('[data-equip-gear]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_EQUIP_GEAR, { gearId: b.dataset.equipGear as GearId });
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
          ${GEAR_LIST.map((g) => {
            const owned = s.ownedGear.includes(g.id);
            const equipped = s.equippedGear[g.slot] === g.id;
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
                  <span style="background:${rb.color};color:#fff;font-size:10px;padding:1px 6px;border-radius:5px;font-weight:800;margin-right:6px">${rb.label}・${GEAR_SLOT_LABELS[g.slot]}</span>
                  <strong style="font-size:14.5px;color:#9e2219">${g.name}</strong>
                  <div style="font-size:12px;font-weight:700;color:#1e7d5d;margin-top:2px">${statsDesc}</div>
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
          <div style="font-size:18px;font-weight:800;color:#9e2219">目前裝備武器：T${cfg.tier} ${cfg.name} +${wp.enhanceLevel}</div>
          ${
            isMax
              ? `<div style="font-weight:800">已達最高強化等級（+${MAX_ENHANCE_LEVEL}），總攻擊力：${curAtk}</div>`
              : `
            <div style="line-height:1.8;font-weight:700;font-size:14px">
              目前總攻擊力：${curAtk} → 強化成功後：<strong>${curAtk + gain}</strong>（+${gain} 攻，含打鐵熟練加成）<br/>
              強化成功率：<strong>${rate}%</strong>（打鐵每升 1 級額外 +5% 成功率與 +1 附加攻）<br/>
              消耗材料：${oreName} x${cost.oreCost} ＋ 銀兩 ${cost.goldCost} G<br/>
              安全保障：強化失敗不會爆裝，並仍可累積 +12 打鐵經驗！
            </div>
            <div>
              <button class="btn-classic btn-crimson" id="btn-do-enhance" ${canAfford ? '' : 'disabled'} style="height:44px;min-width:240px;font-size:15px">
                ${canAfford ? `開始強化（+${wp.enhanceLevel} → +${wp.enhanceLevel + 1}）` : '材料或銀兩不足'}
              </button>
            </div>`
          }
        </div>
      `;
    } else {
      const recipes = getCraftableWeaponsForClass(s.classId);
      const smithBonus = Math.max(0, (smithLvl - 1) * 2);
      bodyHtml = `
        <div class="parchment-box">
          <div style="font-weight:800;color:#1f4b87">目前打鐵熟練度 Lv.${smithLvl}：新鍛造武器額外附帶 +${smithBonus} 攻擊力！</div>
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
    }

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card">
          <div class="scroll-modal-header">
            <h2>⚒ 鐵匠巴隆的鑄劍坊（T2–T5 傳說鍛造）</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            <div style="font-weight:800;text-align:center;font-size:13px">
              鐵礦：${s.inventory.items.iron_ore} ｜ 秘銀：${s.inventory.items.mithril_ore} ｜ 龍晶：${s.inventory.items.dragon_crystal} ｜ 銀兩：${s.gold} G ｜ 打鐵：Lv.${smithLvl}（${s.professions.smithing.exp}/${smithNext}）
            </div>
            <div class="tab-row">
              <button class="btn-classic ${this.blacksmithTab === 'enhance' ? 'btn-crimson' : 'btn-wood'}" id="tab-enhance">強化現有武器</button>
              <button class="btn-classic ${this.blacksmithTab === 'craft' ? 'btn-crimson' : 'btn-wood'}" id="tab-craft">鍛造新武器（含 T4 秘銀／T5 龍晶）</button>
            </div>
            ${bodyHtml}
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelector('#tab-enhance')?.addEventListener('click', () => {
      this.blacksmithTab = 'enhance';
      this.render(true);
    });
    this.container.querySelector('#tab-craft')?.addEventListener('click', () => {
      this.blacksmithTab = 'craft';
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
  }

  private bindCommonClose(): void {
    this.container.querySelector('#btn-modal-close')?.addEventListener('click', () => this.close());
    this.container.querySelector('#modal-bg')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this.close();
    });
  }
}
