import {
  ADVANCED_CLASS_CONFIGS,
  ADVANCED_CLASSES_BY_BASE,
  ADVANCED_PROMOTE_LEVEL,
  ADVANCED_RESET_COST,
  AWAKEN_COST,
  AWAKEN_LEVEL,
  CLASS_CONFIGS,
  getDisplayClassName,
  getGenderLabel,
} from '../config/classes';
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
import {
  getPetQualityLabel,
  MOUNT_CONFIGS,
  MOUNT_LIST,
  PET_CONFIGS,
  PET_LIST,
} from '../config/petsAndMounts';
import { QUEST_LIST } from '../config/quests';
import { getSkillsForClass, getSkillUnlockCheck, MAX_SKILL_LEVEL } from '../config/skills';
import { getSkillIconSvg } from './SkillIcons';
import { formatStarDisplay, getTrialOreLabel, TRIAL_STAGES } from '../config/trials';
import {
  computeWeaponTotalAttack,
  getCraftableWeaponsForClass,
  getEnhanceAttackGainPerLevel,
  getWeaponEnhanceCost,
  getWeaponEnhanceSuccessRate,
  MAX_ENHANCE_LEVEL,
  WEAPON_CONFIGS,
} from '../config/weapons';
import { AuthSystem } from '../systems/AuthSystem';
import { EventBus, GAME_EVENTS } from '../systems/EventBus';
import {
  getGuildRoleLabel,
  GUILD_COLOR_PALETTE,
  GUILD_CREATE_COST,
  GUILD_DONATE_CONFIGS,
  GUILD_MAX_LEVEL,
  GUILD_VAULT_MAX_SLOTS,
  GuildSystem,
  isRareEquipQuality,
} from '../systems/GuildSystem';
import { LeaderboardSystem } from '../systems/LeaderboardSystem';
import {
  MARKET_LISTING_FEE,
  MARKET_MAX_ACTIVE_PER_USER,
  MarketMailSystem,
} from '../systems/MarketMailSystem';
import { SaveSystem } from '../systems/SaveSystem';
import { SHARED_STASH_MAX_SLOTS, SharedStashSystem } from '../systems/SharedStashSystem';
import {
  ClassId,
  EquipAffix,
  EquipQuality,
  GearId,
  GearSlot,
  GuildDonateKind,
  GuildJoinMode,
  GuildSummary,
  GuildVaultState,
  HudSnapshot,
  ItemId,
  LeaderboardBoardId,
  LeaderboardEntry,
  MapId,
  MarketAttachment,
  MarketCategory,
  MarketListing,
  MythicPerkId,
  OreItemId,
  SaveData,
  StatKey,
  TrialId,
  WeaponId,
  MountId,
  PetId,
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
  | 'trialResult'
  | 'sharedStash'
  | 'leaderboard'
  | 'saveManager'
  | 'party'
  | 'guild'
  | 'marketMail'
  | 'onlinePlayers'
  | 'classPromotion';
type CharTab = 'stats' | 'pets_mounts';
type TowerEntryTab = 'tower' | 'trials';
type BlacksmithTab = 'enhance' | 'craft' | 'reforge';
type ShopTab = 'potions' | 'gear' | 'pets_mounts';
type GuildTab = 'overview' | 'members' | 'vault';
type GuildGuestTab = 'browse' | 'create';
type MarketMailTab = 'inbox' | 'send' | 'market';
type MarketSortMode = 'newest' | 'price_asc' | 'price_desc';

const RARITY_BADGE: Record<string, { label: string; color: string }> = {
  common: { label: '普通', color: '#475569' },
  rare: { label: '精良', color: '#2563eb' },
  epic: { label: '史詩', color: '#9333ea' },
  legendary: { label: '傳說', color: '#ea580c' },
  mythic: { label: '神話', color: '#dc2626' },
};

/**
 * 清晰銳利的 HTML/CSS 彈窗系統：
 * 1. 角色冊（四維配點、戰力與總詞條加成、公會光環、寵物／坐騎管理、神話特效、一鍵分解、頭飾／披甲／飾品、行囊武器）
 * 2. 5 階連線技能樹（T1–T5 升級與裝備）
 * 3. 鐵匠巴隆的鑄劍坊（T1–T5 武器強化、秘銀／龍晶鍛造、裝備詞條洗鍊／重鑄）
 * 4. 雜貨防具商瑪莎（普／高級藥水、防具飾品、寵物與坐騎）
 * 5. 晨光鎮委託佈告欄（9 大成長委託進度與領獎）
 * 6. 世界傳送門 & 無盡魔塔／5 階試煉關卡入口（單人／4 人組隊、三星評價）
 * 7. 24 格帳號共用倉庫（跨角色槽位互通裝備）
 * 8. Firestore 全服三榜排行榜（魔塔層數／綜合戰力／深淵炎龍速刷）
 * 9. 4 人即時小隊管理視窗（4 碼組隊碼、同圖邀請、轉移隊長、踢出與一鍵集合）
 * 10. 公會大廳（公會建立／加入、等級光環、捐獻、成員管理、24 格共用倉庫與 20 筆紀錄）
 * 11. 好友郵箱（贈送／貨到付款）與全服拍賣行
 * 12. 存檔與跨裝置同步管理
 */
export class ModalOverlay {
  private snapshot: HudSnapshot | null = null;
  private activeModal: ActiveModal = 'none';
  private charTab: CharTab = 'stats';
  private towerEntryTab: TowerEntryTab = 'tower';
  private blacksmithTab: BlacksmithTab = 'enhance';
  private shopTab: ShopTab = 'potions';
  private guildTab: GuildTab = 'overview';
  private guildGuestTab: GuildGuestTab = 'browse';
  private guildCreateColor = GUILD_COLOR_PALETTE[0].hex;
  private guildDisbandArmed = false;
  private guildListState: {
    loading: boolean;
    error?: string;
    fromCache?: boolean;
    guilds: GuildSummary[];
  } = { loading: false, guilds: [] };
  private guildVaultState: {
    loading: boolean;
    error?: string;
    fromCache?: boolean;
    vault: GuildVaultState;
  } = { loading: false, vault: { items: [], logs: [], updatedAt: '' } };
  private marketMailTab: MarketMailTab = 'inbox';
  private marketCategoryFilter: 'all' | MarketCategory = 'all';
  private marketClassFilter: 'all' | ClassId = 'all';
  private marketSort: MarketSortMode = 'newest';
  private marketState: {
    loading: boolean;
    error?: string;
    fromCache?: boolean;
    listings: MarketListing[];
  } = { loading: false, listings: [] };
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
    EventBus.on(GAME_EVENTS.TOGGLE_GUILD_PANEL, () => {
      if (this.activeModal === 'guild') {
        this.close();
        return;
      }
      this.guildDisbandArmed = false;
      this.open('guild');
      if (GuildSystem.canUseOnlineGuild()) {
        if (this.snapshot?.guild) {
          if (this.guildTab === 'vault') {
            void this.loadGuildVault(false);
          }
        } else {
          void GuildSystem.checkApprovedApplication().then((approved) => {
            if (!approved) void this.loadGuildList(false);
          });
        }
      }
    });
    EventBus.on(GAME_EVENTS.TOGGLE_MARKET_MAIL, () => {
      if (this.activeModal === 'marketMail') {
        this.close();
        return;
      }
      this.open('marketMail');
      if (MarketMailSystem.canUseOnlineMarketMail() && this.marketMailTab === 'market') {
        void this.loadMarketListings(false);
      }
    });
    EventBus.on(GAME_EVENTS.OPEN_ONLINE_PLAYERS, () => this.toggle('onlinePlayers'));
    EventBus.on(GAME_EVENTS.OPEN_BLACKSMITH, () => this.open('blacksmith'));
    EventBus.on(GAME_EVENTS.OPEN_SHOP, () => this.open('shop'));
    EventBus.on(GAME_EVENTS.OPEN_PORTAL, () => this.open('portal'));
    EventBus.on(GAME_EVENTS.OPEN_TOWER_ENTRY, () => this.open('towerEntry'));
    EventBus.on(GAME_EVENTS.OPEN_TRIAL_RESULT, () => this.open('trialResult'));
    EventBus.on(GAME_EVENTS.OPEN_SHARED_STASH, () => this.open('sharedStash'));
    EventBus.on(GAME_EVENTS.OPEN_CLASS_PROMOTION, () => this.open('classPromotion'));
    EventBus.on(GAME_EVENTS.OPEN_LEADERBOARD, () => {
      this.open('leaderboard');
      void this.loadLeaderboardTab(this.leaderboardTab, false);
    });
    EventBus.on(GAME_EVENTS.OPEN_SAVE_MANAGER, () => this.open('saveManager'));
    EventBus.on(GAME_EVENTS.CLOSE_MODALS, () => this.close());
    EventBus.on(GAME_EVENTS.ACTION_RETURN_MENU, () => this.close());
  }

  private async loadMarketListings(forceRefresh: boolean): Promise<void> {
    this.marketState = { ...this.marketState, loading: true, error: undefined };
    if (this.activeModal === 'marketMail') this.render(true);
    const res = await MarketMailSystem.fetchListings(forceRefresh);
    this.marketState = {
      loading: false,
      error: res.ok ? undefined : res.message,
      fromCache: res.fromCache,
      listings: res.listings,
    };
    if (this.activeModal === 'marketMail') this.render(true);
  }

  private async loadGuildList(forceRefresh: boolean): Promise<void> {
    this.guildListState = { ...this.guildListState, loading: true, error: undefined };
    if (this.activeModal === 'guild') this.render(true);
    const res = await GuildSystem.fetchGuildList(forceRefresh);
    this.guildListState = {
      loading: false,
      error: res.ok ? undefined : res.message,
      fromCache: res.fromCache,
      guilds: res.guilds,
    };
    if (this.activeModal === 'guild') this.render(true);
  }

  private async loadGuildVault(forceRefresh: boolean): Promise<void> {
    this.guildVaultState = { ...this.guildVaultState, loading: true, error: undefined };
    if (this.activeModal === 'guild') this.render(true);
    const res = await GuildSystem.fetchVault(forceRefresh);
    this.guildVaultState = {
      loading: false,
      error: res.ok ? undefined : res.message,
      fromCache: res.fromCache,
      vault: res.vault,
    };
    if (this.activeModal === 'guild') this.render(true);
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
    this.guildDisbandArmed = false;
    this.container.innerHTML = '';
    EventBus.emit(GAME_EVENTS.UI_MODAL_STATE, { open: false });
  }

  private render(force: boolean): void {
    if (!this.snapshot || this.activeModal === 'none') return;
    const s = this.snapshot;

    // 避免玩家在公會／小隊／郵箱拍賣視窗打字時被定時 HUD 更新重置輸入框
    if (
      !force &&
      (this.activeModal === 'guild' ||
        this.activeModal === 'party' ||
        this.activeModal === 'marketMail')
    ) {
      const ae = document.activeElement;
      if (
        ae &&
        this.container.contains(ae) &&
        (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')
      ) {
        return;
      }
    }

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
        : this.activeModal === 'guild'
          ? JSON.stringify({
              modal: 'guild',
              signedIn: AuthSystem.isSignedIn(),
              gTab: this.guildTab,
              ggTab: this.guildGuestTab,
              gCol: this.guildCreateColor,
              disbandArmed: this.guildDisbandArmed,
              gListLoading: this.guildListState.loading,
              gListLen: this.guildListState.guilds.length,
              gListErr: this.guildListState.error ?? '',
              gVaultLoading: this.guildVaultState.loading,
              gVaultLen: this.guildVaultState.vault.items.length,
              gVaultLogLen: this.guildVaultState.vault.logs.length,
              gVaultUpdated: this.guildVaultState.vault.updatedAt,
              gold: s.gold,
              items: s.inventory.items,
              weaponsLen: s.inventory.weapons.length,
              eqWeapon: s.equippedWeapon.uid,
              ownedGearLen: s.ownedGear.length,
              eqGear: s.equippedGear,
              guild: s.guild,
            })
          : this.activeModal === 'marketMail'
            ? JSON.stringify({
                modal: 'marketMail',
                signedIn: AuthSystem.isSignedIn(),
                tab: this.marketMailTab,
                cat: this.marketCategoryFilter,
                cls: this.marketClassFilter,
                sort: this.marketSort,
                inbox: MarketMailSystem.getInbox().map((m) => [m.id, m.claimed]),
                mktLoading: this.marketState.loading,
                mktLen: this.marketState.listings.length,
                mktErr: this.marketState.error ?? '',
                gold: s.gold,
                items: s.inventory.items,
                weaponsLen: s.inventory.weapons.length,
                eqWeapon: s.equippedWeapon.uid,
                ownedGearLen: s.ownedGear.length,
                eqGear: s.equippedGear,
              })
            : this.activeModal === 'onlinePlayers'
              ? JSON.stringify({
                  modal: 'onlinePlayers',
                  online: s.multiplayer.online,
                  globalCount: s.multiplayer.globalOnlineCount,
                  roomCount: s.multiplayer.playerCount,
                  party: s.party
                    ? { id: s.party.id, members: s.party.members.map((m) => m.uid), max: s.party.maxMembers }
                    : null,
                  list: s.onlinePlayers.map((p) => [
                    p.uid,
                    p.name,
                    p.guildTag ?? '',
                    p.level,
                    p.mapId,
                    p.towerFloor ?? 0,
                  ]),
                })
              : JSON.stringify({
            modal: this.activeModal,
            tTab: this.towerEntryTab,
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
            trialBestStars: s.trialBestStars,
            trialResultKey: s.trialResult
              ? `${s.trialResult.trialId}_${s.trialResult.clearTimeSec}_${s.trialResult.stars}`
              : '',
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
            guildSummary: s.guild ? `${s.guild.id}:${s.guild.level}:${s.guild.tag}` : '',
            advClass: s.advancedClassId ?? '',
            isAwakened: s.isAwakened,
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
    else if (this.activeModal === 'trialResult') this.renderTrialResult(s);
    else if (this.activeModal === 'sharedStash') this.renderSharedStash(s);
    else if (this.activeModal === 'leaderboard') this.renderLeaderboard(s);
    else if (this.activeModal === 'saveManager') this.renderSaveManager(s);
    else if (this.activeModal === 'party') this.renderParty(s);
    else if (this.activeModal === 'guild') this.renderGuild(s);
    else if (this.activeModal === 'marketMail') this.renderMarketMail(s);
    else if (this.activeModal === 'onlinePlayers') this.renderOnlinePlayers(s);
    else if (this.activeModal === 'classPromotion') this.renderClassPromotion(s);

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
                    <strong style="font-size:16px;color:#6b21a8">🗼 無盡魔塔（1–50 層）＆ ⚔ 試煉關卡（Lv.10–50）</strong>
                    <span style="background:#9333ea;color:#fff;font-size:11px;padding:1px 7px;border-radius:6px;font-weight:900">
                      最高紀錄：第 ${s.highestTowerFloor} 層
                    </span>
                  </div>
                  <div style="font-size:12.5px;color:#381e10;margin-top:4px">
                    單人／組隊圓形 3D 遺跡擂台！支援 1–50 層爬塔與 5 階限時三星試煉關卡（Lv.50 終焉三王 <strong>100% 保底神話紅裝</strong>）。
                  </div>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  <button class="btn-classic btn-crimson" id="btn-portal-open-tower">
                    🗼 無盡魔塔
                  </button>
                  <button class="btn-classic btn-gold" id="btn-portal-open-trials">
                    ⚔ 試煉關卡
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelector('#btn-portal-open-tower')?.addEventListener('click', () => {
      this.towerEntryTab = 'tower';
      this.open('towerEntry');
    });
    this.container.querySelector('#btn-portal-open-trials')?.addEventListener('click', () => {
      this.towerEntryTab = 'trials';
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

    const activePetCfg = s.equippedPetId ? PET_CONFIGS[s.equippedPetId] : null;
    const activeMountCfg = s.equippedMountId ? MOUNT_CONFIGS[s.equippedMountId] : null;
    const petAuraBoxHtml = `
      <div class="guild-aura-char-box" style="margin-top:6px">
        ${
          activePetCfg
            ? `<div style="font-weight:900;color:#15803d;margin-bottom:2px">
                🐾 寵物光環加成：${activePetCfg.icon} ${activePetCfg.name}
              </div>
              <div style="font-size:12px;color:#381e10;font-weight:800">${activePetCfg.summary}</div>`
            : `<div style="font-size:12px;color:#6b4b32;font-weight:700">
                🐾 寵物光環：尚未出戰寵物（切至「寵物 / 坐騎」分頁查看取得方式與出戰）
              </div>`
        }
      </div>
    `;

    const petsMountsBodyHtml = `
      <div class="modal-grid-2">
        <div class="parchment-box">
          <div style="font-weight:900;color:#15803d;font-size:14.5px;margin-bottom:6px">
            🐾 3D 隨行寵物（已解鎖 ${s.unlockedPets.length} / ${PET_LIST.length}・皆具自動撿裝）
          </div>
          ${PET_LIST.map((p) => {
            const owned = s.unlockedPets.includes(p.id);
            const equipped = s.equippedPetId === p.id;
            const qLabel = getPetQualityLabel(p.quality);
            return `
              <div class="craft-row" style="${equipped ? 'border-color:#16a34a;background:rgba(220,252,231,0.55)' : ''}">
                <div>
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                    <span style="font-size:16px">${p.icon}</span>
                    <strong style="color:${p.accentColor};font-size:14px;text-shadow:0 1px 1px rgba(0,0,0,0.35)">${p.name}</strong>
                    <span class="quality-pill" style="background:rgba(15,23,42,0.08);color:#381e10;border-color:${p.accentColor}">${qLabel}</span>
                  </div>
                  <div style="font-size:12px;font-weight:800;color:#1e7d5d;margin-top:2px">${p.summary}</div>
                  <div style="font-size:11px;color:#6b4b32">取得：${p.sourceLabel}</div>
                </div>
                <div style="flex-shrink:0">
                  ${
                    equipped
                      ? `<button class="btn-classic btn-wood" data-equip-pet="" style="padding:4px 10px;font-size:12px">召回</button>`
                      : owned
                        ? `<button class="btn-classic btn-jade" data-equip-pet="${p.id}" style="padding:4px 10px;font-size:12px">出戰</button>`
                        : `<span style="font-size:11.5px;color:#8a6b4f;font-weight:700">未解鎖</span>`
                  }
                </div>
              </div>
            `;
          }).join('')}
        </div>

        <div class="parchment-box">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
            <div style="font-weight:900;color:#92400e;font-size:14.5px">
              🐎 3D 坐騎（已解鎖 ${s.unlockedMounts.length} / ${MOUNT_LIST.length}・快捷鍵 V）
            </div>
            ${
              activeMountCfg
                ? `<button class="btn-classic ${s.isMounted ? 'btn-wood' : 'btn-gold'}" id="btn-char-toggle-mount" style="padding:4px 10px;font-size:12px">
                    ${s.isMounted ? '下馬' : `立即騎乘 ${activeMountCfg.name}`}
                  </button>`
                : ''
            }
          </div>
          <div style="font-size:11.5px;color:#6b4b32;margin-bottom:6px">
            野外與城鎮可自由騎乘跑圖加速；發動攻擊、受擊或進入無盡魔塔／試煉擂台時自動下馬。
          </div>
          ${MOUNT_LIST.map((m) => {
            const owned = s.unlockedMounts.includes(m.id);
            const equipped = s.equippedMountId === m.id;
            const qLabel = getPetQualityLabel(m.quality);
            return `
              <div class="craft-row" style="${equipped ? 'border-color:#d97706;background:rgba(254,243,199,0.6)' : ''}">
                <div>
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                    <span style="font-size:16px">${m.icon}</span>
                    <strong style="color:#92400e;font-size:14px">${m.name}</strong>
                    <span class="quality-pill" style="background:rgba(15,23,42,0.08);color:#381e10;border-color:${m.accentColor}">${qLabel}</span>
                  </div>
                  <div style="font-size:12px;font-weight:800;color:#b45309;margin-top:2px">${m.summary}</div>
                  <div style="font-size:11px;color:#6b4b32">取得：${m.sourceLabel}</div>
                </div>
                <div style="flex-shrink:0">
                  ${
                    equipped
                      ? `<button class="btn-classic btn-wood" data-equip-mount="" style="padding:4px 10px;font-size:12px">卸下</button>`
                      : owned
                        ? `<button class="btn-classic btn-gold" data-equip-mount="${m.id}" style="padding:4px 10px;font-size:12px">裝備坐騎</button>`
                        : `<span style="font-size:11.5px;color:#8a6b4f;font-weight:700">未解鎖</span>`
                  }
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card">
          <div class="scroll-modal-header">
            <h2>角色冊・${s.characterName}（${cls.name}${getGenderLabel(s.gender)}） Lv.${s.level} · 戰力 ${s.combatPower}</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            <div class="tab-row" style="margin-bottom:8px">
              <button class="btn-classic ${this.charTab === 'stats' ? 'btn-crimson' : 'btn-wood'}" id="tab-char-stats">📋 屬性與裝備</button>
              <button class="btn-classic ${this.charTab === 'pets_mounts' ? 'btn-crimson' : 'btn-wood'}" id="tab-char-pets">🐾 寵物 / 坐騎（${s.unlockedPets.length}寵・${s.unlockedMounts.length}騎）</button>
            </div>
            ${
              this.charTab === 'pets_mounts'
                ? petsMountsBodyHtml
                : `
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
                <div class="guild-aura-char-box">
                  ${
                    s.guild
                      ? `<div style="font-weight:900;color:#92400e;margin-bottom:3px">
                          🏰 公會光環加成：<span style="color:${s.guild.color}">[${this.escapeHtml(s.guild.tag)}]</span> ${this.escapeHtml(s.guild.name)}（Lv.${s.guild.level}）
                        </div>
                        <div style="font-size:12px;color:#381e10;font-weight:800">
                          經驗獲取 <strong>+${s.guild.aura.expBonusPct}%</strong> ｜ 銀兩獲取 <strong>+${s.guild.aura.goldBonusPct}%</strong> ｜ 最大生命 <strong>+${s.guild.aura.hpBonusPct}%</strong>
                        </div>`
                      : `<div style="font-size:12px;color:#6b4b32;font-weight:700">
                          🏰 公會光環：尚未加入公會（按 <strong>G</strong> 加入可享最高 +30% 經驗／銀兩與 +20% 生命！）
                        </div>`
                  }
                </div>
                ${petAuraBoxHtml}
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
            </div>`
            }
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelector('#tab-char-stats')?.addEventListener('click', () => {
      this.charTab = 'stats';
      this.render(true);
    });
    this.container.querySelector('#tab-char-pets')?.addEventListener('click', () => {
      this.charTab = 'pets_mounts';
      this.render(true);
    });
    this.container.querySelector('#btn-char-toggle-mount')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_TOGGLE_MOUNT);
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-equip-pet]').forEach((b) => {
      b.addEventListener('click', () => {
        const val = b.dataset.equipPet || null;
        EventBus.emit(GAME_EVENTS.ACTION_EQUIP_PET, { petId: val as PetId | null });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-equip-mount]').forEach((b) => {
      b.addEventListener('click', () => {
        const val = b.dataset.equipMount || null;
        EventBus.emit(GAME_EVENTS.ACTION_EQUIP_MOUNT, { mountId: val as MountId | null });
      });
    });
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
    } else if (this.shopTab === 'gear') {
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
    } else {
      const shopPets = PET_LIST.filter((p) => typeof p.shopPrice === 'number');
      bodyHtml = `
        <div class="parchment-box">
          <div style="font-weight:900;color:#15803d;font-size:14px;margin-bottom:4px">🐾 隨行寵物（購買後自動出戰並幫主人撿裝！）</div>
          ${shopPets
            .map((p) => {
              const owned = s.unlockedPets.includes(p.id);
              const price = p.shopPrice ?? 300;
              return `
                <div class="craft-row">
                  <div>
                    <strong style="font-size:14.5px;color:${p.accentColor};text-shadow:0 1px 1px rgba(0,0,0,0.35)">${p.icon} ${p.name}</strong>
                    <div style="font-size:12px;font-weight:700;color:#1e7d5d">${p.summary}</div>
                    <div style="font-size:11.5px;color:#6b4b32">（其餘 5 隻高階寵物可由野外／Boss／魔塔／試煉掉落獲得）</div>
                  </div>
                  ${
                    owned
                      ? `<span style="color:#1e7d5d;font-weight:900;font-size:13px">已擁有</span>`
                      : `<button class="btn-classic btn-gold" data-buy-pet="${p.id}" ${s.gold >= price ? '' : 'disabled'}>購買 (${price} G)</button>`
                  }
                </div>`;
            })
            .join('')}

          <div style="font-weight:900;color:#92400e;font-size:14px;margin:10px 0 4px">🐎 3D 坐騎（按 V 或點左上「坐騎」即時騎乘跑圖！）</div>
          ${MOUNT_LIST.map((m) => {
            const owned = s.unlockedMounts.includes(m.id);
            const equipped = s.equippedMountId === m.id;
            return `
              <div class="craft-row">
                <div>
                  <strong style="font-size:14.5px;color:#92400e">${m.icon} ${m.name}</strong>
                  <div style="font-size:12px;font-weight:700;color:#b45309">${m.summary}</div>
                  <div style="font-size:11.5px;color:#6b4b32">${m.sourceLabel}</div>
                </div>
                ${
                  equipped
                    ? `<span style="color:#1e7d5d;font-weight:900;font-size:13px">已裝備</span>`
                    : owned
                      ? `<button class="btn-classic btn-jade" data-shop-equip-mount="${m.id}">立即裝備</button>`
                      : `<button class="btn-classic btn-gold" data-buy-mount="${m.id}" ${s.gold >= m.shopPrice ? '' : 'disabled'}>購買 (${m.shopPrice.toLocaleString()} G)</button>`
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
              <button class="btn-classic ${this.shopTab === 'potions' ? 'btn-crimson' : 'btn-wood'}" id="tab-shop-pot">藥水補給</button>
              <button class="btn-classic ${this.shopTab === 'gear' ? 'btn-crimson' : 'btn-wood'}" id="tab-shop-gear">頭飾／披甲／飾品</button>
              <button class="btn-classic ${this.shopTab === 'pets_mounts' ? 'btn-crimson' : 'btn-wood'}" id="tab-shop-pets">🐾 寵物與坐騎</button>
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
    this.container.querySelector('#tab-shop-pets')?.addEventListener('click', () => {
      this.shopTab = 'pets_mounts';
      this.render(true);
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-buy-pet]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_BUY_PET, { petId: b.dataset.buyPet as PetId });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-buy-mount]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_BUY_MOUNT, { mountId: b.dataset.buyMount as MountId });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-shop-equip-mount]').forEach((b) => {
      b.addEventListener('click', () => {
        EventBus.emit(GAME_EVENTS.ACTION_EQUIP_MOUNT, { mountId: b.dataset.shopEquipMount as MountId });
      });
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
    const adv = s.advancedClassId ? ADVANCED_CLASS_CONFIGS[s.advancedClassId] : null;
    const isAwakened = Boolean(adv && s.isAwakened);
    const treeTitle =
      adv && isAwakened
        ? `✦ ${adv.awakenedName} · 技能樹`
        : adv
          ? `${adv.name} · 技能樹`
          : `${cls.name} · 5 階技能樹`;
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
        const maxed = lv >= MAX_SKILL_LEVEL;
        const selected = sk.tier === activeSkill.tier;
        const slotIdx = s.skillSlots.findIndex((sl) => sl.skillId === sk.id);
        return `
          <div class="skill-node-card ${unlocked ? 'unlocked' : ''} ${maxed ? 'maxed' : ''} ${selected ? 'selected' : ''}" data-tier="${sk.tier}">
            <div style="font-size:11px;font-weight:800;color:#6b4b32">T${sk.tier}（Lv.${sk.unlockLevel}+）</div>
            <div class="skill-node-orb ${unlocked ? 'is-unlocked' : 'is-locked'} ${maxed ? 'is-maxed' : ''}">${getSkillIconSvg(sk.id)}</div>
            <div style="font-weight:800;font-size:13px">${sk.name}</div>
            <div style="font-size:12px;font-weight:800;color:${maxed ? '#b45309' : unlocked ? '#1e7d5d' : '#9e2219'}">
              ${unlocked ? `Lv.${lv} / ${MAX_SKILL_LEVEL}` : '未解鎖'}
            </div>
            <div style="font-size:11px;color:#1f4b87;font-weight:700">
              ${slotIdx >= 0 ? `快捷欄 [${slotIdx + 1}]` : '未裝備'}
            </div>
          </div>
        `;
      })
      .join('');

    const ultLv = adv ? Math.max(1, Math.min(MAX_SKILL_LEVEL, s.skillLevels[adv.ultimateId] ?? 1)) : 1;
    const ultIsMax = ultLv >= MAX_SKILL_LEVEL;
    const ultCanUpgrade = Boolean(adv && !ultIsMax && s.skillPoints > 0);
    let rawUltCdMs = adv ? adv.ultimateCooldownMs * Math.max(0.75, 1 - (ultLv - 1) * 0.05) : 0;
    if (adv && isAwakened) {
      if (adv.id === 'paladin') rawUltCdMs = Math.max(4000, rawUltCdMs - 2000);
      if (adv.id === 'archmage') rawUltCdMs = Math.round(rawUltCdMs * 0.88);
    }
    const ultCdSec = adv ? (rawUltCdMs / 1000).toFixed(1) : '0';
    const ultPowerBonusPct = (ultLv - 1) * 15;

    const advSectionHtml = adv
      ? `
        <div class="adv-skilltree-section" style="${isAwakened ? 'border-color:#dc2626;box-shadow:0 0 12px rgba(245,158,11,0.35)' : ''}">
          <div class="adv-skilltree-header">
            <span style="font-weight:900;color:${isAwakened ? '#b91c1c' : '#92400e'};font-size:14.5px">
              ${
                isAwakened
                  ? `🔥 三轉神話覺醒 — ✦ ${adv.awakenedName}（${adv.awakenedRoleLabel}）`
                  : `👑 二轉專屬區塊 — ${adv.name}（${adv.roleLabel}）`
              }
            </span>
            <span class="adv-unlocked-pill" style="${isAwakened ? 'background:linear-gradient(135deg,#b91c1c,#d97706);color:#fff' : ''}">
              ${isAwakened ? '✦ 神話覺醒' : '✅ 已解鎖'}
            </span>
          </div>
          <div class="adv-skilltree-grid">
            <div class="adv-skilltree-card">
              <div style="font-size:12.5px;font-weight:900;color:#b45309">🌟 二轉被動天賦：${adv.passiveTitle}</div>
              <div style="font-size:12.5px;color:#381e10;line-height:1.5;margin-top:3px">${adv.passiveDesc}</div>
              ${
                isAwakened
                  ? `
                    <div style="margin-top:6px;padding-top:6px;border-top:1px dashed rgba(185,28,28,0.35)">
                      <div style="font-size:12px;font-weight:900;color:#b91c1c">🔥 三轉神話覺醒被動（全基礎屬性 +12%）</div>
                      <div style="font-size:12px;color:#7f1d1d;line-height:1.5;margin-top:2px">${adv.awakenedPassiveDesc}</div>
                    </div>
                  `
                  : `<div style="font-size:11px;font-weight:800;color:#1e7d5d;margin-top:4px">狀態：常駐生效（無需裝備）</div>`
              }
            </div>
            <div class="adv-skilltree-card adv-ult-card">
              <div class="promo-ult-icon">${getSkillIconSvg(adv.ultimateId)}</div>
              <div style="flex:1;min-width:0">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:4px">
                  <strong style="font-size:13.5px;color:${isAwakened ? '#b91c1c' : '#9e2219'}">
                    ${isAwakened ? '🔥 覺醒奧義 [R]：' + adv.awakenedUltimateName : '⚡ 二轉專屬奧義 [R]：' + adv.ultimateName}
                    <span style="color:#1f4b87">Lv.${ultLv} / ${MAX_SKILL_LEVEL}</span>
                  </strong>
                  <span style="font-size:11px;font-weight:800;color:#78350f">耗魔 ${adv.ultimateMpCost} MP ｜ 冷卻 ${ultCdSec} 秒</span>
                </div>
                <div style="font-size:12.5px;color:#381e10;line-height:1.5;margin-top:3px">
                  ${isAwakened ? adv.awakenedUltimateDesc : adv.ultimateDesc}
                </div>
                <div style="font-size:11.5px;font-weight:800;color:#1e7d5d;margin-top:3px">
                  目前奧義強化：威力／護盾／治療 +${ultPowerBonusPct}%（每升 1 級 +15% 且冷卻縮短 5%）
                </div>
                <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-top:5px">
                  <span style="font-size:11px;font-weight:800;color:${isAwakened ? '#b91c1c' : '#b45309'}">
                    ${isAwakened ? '熾金紅覺醒奧義槽 [R] 已進化' : '固定裝備於 [R] / 手機金邊奧義鍵'}
                  </span>
                  <button class="btn-classic btn-gold" id="btn-upgrade-ultimate" data-ult-id="${adv.ultimateId}" ${ultCanUpgrade ? '' : 'disabled'} style="padding:4px 10px;font-size:11.5px">
                    ${ultIsMax ? '奧義已滿級' : '升級奧義（消耗 1 SP）'}
                  </button>
                </div>
              </div>
            </div>
          </div>
          ${
            !isAwakened
              ? `
                <div style="margin-top:8px;padding:6px 10px;border-radius:8px;background:rgba(185,28,28,0.08);border:1px dashed rgba(185,28,28,0.35);font-size:12px;font-weight:800;color:#991b1b">
                  🔥 達 Lv.${AWAKEN_LEVEL} 可找晨光鎮「轉職導師 瑟蘭」進行三轉神話覺醒，晉升為【${adv.awakenedName}】（全屬性 +12%・奧義進化・3D 覺醒光翼）！
                </div>
              `
              : ''
          }
        </div>
      `
      : `
        <div class="adv-skilltree-hint">
          ✨ 達 Lv.${ADVANCED_PROMOTE_LEVEL} 可找晨光鎮「轉職導師 瑟蘭」解鎖二轉專屬被動與奧義（快捷鍵 R）；Lv.${AWAKEN_LEVEL} 更可神話覺醒！
        </div>
      `;

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card">
          <div class="scroll-modal-header">
            <h2>✦ ${treeTitle}（可用 SP：${s.skillPoints} ｜ 角色 Lv.${s.level}）</h2>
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

            ${advSectionHtml}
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
    this.container.querySelector('#btn-upgrade-ultimate')?.addEventListener('click', (e) => {
      const ultId = (e.currentTarget as HTMLButtonElement | null)?.dataset.ultId;
      if (ultId) {
        EventBus.emit(GAME_EVENTS.ACTION_UPGRADE_SKILL, { skillId: ultId });
      }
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
    const totalTrialStars = TRIAL_STAGES.reduce(
      (sum, st) => sum + Math.max(0, Math.min(3, s.trialBestStars?.[st.id] ?? 0)),
      0,
    );

    let tabBodyHtml = '';
    if (this.towerEntryTab === 'tower') {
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

      tabBodyHtml = `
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
      `;
    } else {
      const stageCardsHtml = TRIAL_STAGES.map((st) => {
        const bestStars = s.trialBestStars?.[st.id] ?? 0;
        const underLevel = s.level < st.recommendedLevel;
        const oreLabel = getTrialOreLabel(st.rewardOreId);
        return `
          <div class="craft-row portal-card-row" style="border-left:5px solid ${st.themeColor};align-items:center">
            <div style="flex:1;min-width:220px">
              <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
                <strong style="font-size:15.5px;color:#381e10">${st.name}</strong>
                <span style="background:${st.themeColor};color:#fff;font-size:11px;padding:1px 7px;border-radius:6px;font-weight:900">
                  建議 Lv.${st.recommendedLevel}
                </span>
                ${
                  underLevel
                    ? `<span class="portal-warn-pill">⚠ 高難度</span>`
                    : ''
                }
                <span style="font-size:14px;font-weight:900;letter-spacing:1px;color:${bestStars > 0 ? '#d97706' : '#8c735a'}">
                  ${formatStarDisplay(bestStars)}
                </span>
                ${
                  bestStars >= 3
                    ? `<span style="font-size:10.5px;font-weight:900;color:#059669;background:rgba(16,185,129,0.14);padding:1px 6px;border-radius:5px">✓ 已領首3★雙倍</span>`
                    : `<span style="font-size:10.5px;font-weight:800;color:#b45309;background:rgba(245,158,11,0.15);padding:1px 6px;border-radius:5px">🌟 首3★雙倍礦</span>`
                }
              </div>
              <div style="font-size:12.5px;color:#5c422c;margin-top:4px">
                <strong>目標：</strong>${st.subtitle}
              </div>
              <div style="font-size:12px;color:#1f4b87;font-weight:800;margin-top:3px">
                🎁 獎勵：${st.rewardGold.toLocaleString()}G ＋ ${oreLabel} ×${st.rewardOreQty} ＋ <span style="color:${st.mythicChance >= 1 ? '#dc2626' : '#9333ea'}">${st.rewardEquipSummary}</span>
              </div>
            </div>
            <button
              class="btn-classic ${underLevel ? 'btn-crimson' : 'btn-jade'}"
              data-start-trial="${st.id}"
              style="min-width:106px;height:40px;font-size:13px"
            >
              ⚔ 開始試煉
            </button>
          </div>
        `;
      }).join('');

      tabBodyHtml = `
        <div class="parchment-box">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
            <strong style="font-size:15.5px;color:#9e2219">⚔ 分階試煉關卡（Lv.10–50 限時三星挑戰）</strong>
            <span style="font-size:13px;font-weight:900;color:#d97706">累計星數：${totalTrialStars} / 15 ★ ｜ 目前 Lv.${s.level}（戰力 ${s.combatPower}）</span>
          </div>
          <div style="font-size:12.5px;line-height:1.7;color:#381e10">
            • <strong>限時 120 秒三星評價</strong>：<code>≤45秒</code> 奪 <strong>★★★</strong>、<code>≤75秒</code> 奪 <strong>★★☆</strong>、<code>≤120秒</code> 奪 <strong>★☆☆</strong>。<br/>
            • <strong>首次 3★ 額外加碼</strong>：每關首次達成 3★ 立即加贈 <strong>雙倍礦石獎勵</strong>（死亡或超時<strong>不扣經驗</strong>，滿血返回晨光鎮）。
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${stageCardsHtml}
        </div>
      `;
    }

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card" style="max-width:780px">
          <div class="scroll-modal-header" style="background:linear-gradient(180deg,#6b21a8,#3b0764)">
            <h2>🗼 試煉之塔傳送門（無盡魔塔 ／ 5 階試煉關卡）</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            <div class="tab-row">
              <button class="btn-classic ${this.towerEntryTab === 'tower' ? 'btn-crimson' : 'btn-wood'}" id="tab-tower-mode">
                🗼 無盡魔塔（1–50 層）
              </button>
              <button class="btn-classic ${this.towerEntryTab === 'trials' ? 'btn-crimson' : 'btn-wood'}" id="tab-trials-mode">
                ⚔ 試煉關卡（Lv.10–50 · ${totalTrialStars}/15★）
              </button>
            </div>
            ${tabBodyHtml}
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelector('#tab-tower-mode')?.addEventListener('click', () => {
      this.towerEntryTab = 'tower';
      this.render(true);
    });
    this.container.querySelector('#tab-trials-mode')?.addEventListener('click', () => {
      this.towerEntryTab = 'trials';
      this.render(true);
    });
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
    this.container.querySelectorAll<HTMLButtonElement>('[data-start-trial]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const trialId = btn.dataset.startTrial as TrialId;
        if (trialId) {
          EventBus.emit(GAME_EVENTS.ACTION_START_TRIAL, { trialId });
        }
      });
    });
  }

  private renderTrialResult(s: HudSnapshot): void {
    const res = s.trialResult;
    if (!res) {
      this.close();
      return;
    }

    const oreLabel = getTrialOreLabel(res.rewardOreId);
    const equipHtml = this.renderAttachmentDetailHtml(res.rewardEquip);

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card" style="max-width:620px">
          <div class="scroll-modal-header" style="background:linear-gradient(180deg,#b45309,#78350f)">
            <h2>🏆 試煉通關結算 · ${this.escapeHtml(res.stageName)}</h2>
            <button class="btn-classic btn-crimson" id="btn-trial-close-exit">返回晨光鎮</button>
          </div>
          <div class="scroll-modal-body">
            <div class="parchment-box" style="text-align:center;padding:18px 14px">
              <div style="font-size:34px;letter-spacing:6px;color:#d97706;text-shadow:0 2px 6px rgba(180,83,9,0.35)">
                ${formatStarDisplay(res.stars)}
              </div>
              <div style="font-size:16px;font-weight:900;color:#381e10;margin-top:4px">
                通關耗時：<span style="color:#9e2219">${res.clearTimeSec.toFixed(1)} 秒</span>（${res.stars === 3 ? '完美三星評價！' : res.stars === 2 ? '優秀二星評價（≤45s 奪 3★）' : '完成試煉（≤75s 奪 2★／≤45s 奪 3★）'}）
              </div>
              ${
                res.isFirstThreeStar
                  ? `<div style="margin-top:8px;display:inline-block;padding:4px 12px;border-radius:999px;background:#fef3c7;border:1.5px solid #d97706;color:#92400e;font-size:12.5px;font-weight:900">
                      🌟 首次達成 ★★★！額外發放雙倍礦石獎勵！
                    </div>`
                  : ''
              }
            </div>

            <div class="parchment-box">
              <strong style="font-size:14px;color:#9e2219">🎁 本次試煉戰利品（已直接收入行囊）：</strong>
              <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:13.5px;font-weight:900;color:#381e10;margin-top:6px">
                <span style="color:#b45309">💰 銀兩 +${res.rewardGold.toLocaleString()} G</span>
                <span style="color:#1f4b87">⛏ ${oreLabel} ×${res.rewardOreQty}${res.isFirstThreeStar ? '（含首 3★ 雙倍）' : ''}</span>
              </div>
              <div style="margin-top:8px;padding:10px;border-radius:8px;background:rgba(255,250,238,0.85);border:1px solid #caa064">
                <div style="font-size:11.5px;color:#6b4b32;font-weight:800;margin-bottom:4px">保底裝備獎勵：</div>
                ${equipHtml}
              </div>
            </div>

            <div style="display:flex;justify-content:center;gap:12px;flex-wrap:wrap;padding-top:4px">
              <button class="btn-classic btn-gold" id="btn-trial-retry" style="min-width:140px;height:42px;font-size:14px">
                ⚔ 再戰一次
              </button>
              <button class="btn-classic btn-jade" id="btn-trial-exit" style="min-width:140px;height:42px;font-size:14px">
                🏘 返回晨光鎮
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    const exitToTown = () => {
      this.close();
      EventBus.emit(GAME_EVENTS.ACTION_EXIT_TRIAL);
    };
    this.container.querySelector('#btn-trial-close-exit')?.addEventListener('click', exitToTown);
    this.container.querySelector('#btn-trial-exit')?.addEventListener('click', exitToTown);
    this.container.querySelector('#modal-bg')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) exitToTown();
    });
    this.container.querySelector('#btn-trial-retry')?.addEventListener('click', () => {
      this.close();
      EventBus.emit(GAME_EVENTS.ACTION_START_TRIAL, { trialId: res.trialId });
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
            const gTagHtml = m.guildTag
              ? `<span class="inline-guild-tag" style="color:${m.guildColor || '#d97706'};border-color:${m.guildColor || '#d97706'}">[${this.escapeHtml(m.guildTag)}]</span>`
              : '';
            return `
              <div class="craft-row" style="border-left:4px solid ${isLeader ? '#eab308' : '#10b981'};padding:8px 10px">
                <div style="flex:1;min-width:190px">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                    <strong style="font-size:14.5px;color:#065f46">${isLeader ? '👑 ' : ''}${gTagHtml}${this.escapeHtml(m.name)}${isMe ? '（你）' : ''}</strong>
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
              const gTagHtml = e.guildTag
                ? `<span class="inline-guild-tag" style="color:${e.guildColor || '#d97706'};border-color:${e.guildColor || '#d97706'}">[${this.escapeHtml(e.guildTag)}]</span>`
                : '';
              return `
                <div class="lb-row ${i < 3 ? 'top3' : ''}">
                  <span class="lb-rank">${medal}</span>
                  <span class="lb-name">${gTagHtml}<strong>${this.escapeHtml(e.characterName)}</strong> <small>Lv.${e.level} ${clsName}</small></span>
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

  // ==================== 第 7 階段：公會大廳彈窗（建立／加入／光環捐獻／成員權限／24 格倉庫） ====================

  private formatShortTime(iso: string): string {
    try {
      const d = new Date(iso);
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      const hh = String(d.getHours()).padStart(2, '0');
      const mi = String(d.getMinutes()).padStart(2, '0');
      return `${mm}/${dd} ${hh}:${mi}`;
    } catch {
      return '';
    }
  }

  private renderGuild(s: HudSnapshot): void {
    const signedIn = GuildSystem.canUseOnlineGuild();
    const g = s.guild;
    let bodyHtml = '';

    if (!signedIn) {
      bodyHtml = `
        <div class="parchment-box" style="text-align:center;padding:24px;line-height:1.85">
          <div style="font-size:28px;margin-bottom:6px">🏰</div>
          <strong style="font-size:16px;color:#9e2219">公會系統需要登入 Firebase 帳號</strong>
          <div style="font-size:13px;color:#5c422c;margin-top:6px">
            目前為<strong>訪客離線模式</strong>。<br/>
            返回主選單註冊或登入帳號後，即可：<br/>
            ✦ 建立專屬公會與 3D 頭頂代表色稱號 <code>[TAG]</code><br/>
            ✦ 享全體公會光環（最高 +30% 經驗／銀兩、+20% 最大 HP）<br/>
            ✦ 與好友共用 <strong>24 格防複製公會倉庫</strong>（互贈詞條裝備、神話裝與礦石）<br/>
            ✦ 使用跨地圖持久留存的<strong>公會聊天頻道</strong>
          </div>
        </div>
      `;
    } else if (!g) {
      const listState = this.guildListState;
      const browseHtml = `
        <div class="parchment-box">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <strong style="color:#9e2219;font-size:14px">📜 艾瑟利亞公會名錄（最多 20 人／會）</strong>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button class="btn-classic btn-jade" id="btn-guild-check-approved" style="padding:3px 10px;font-size:11.5px">🔍 檢查審核結果</button>
              <button class="btn-classic btn-wood" id="btn-guild-refresh-list" ${listState.loading ? 'disabled' : ''} style="padding:3px 10px;font-size:11.5px">
                🔄 重新整理${listState.fromCache ? '（快取）' : ''}
              </button>
            </div>
          </div>
          ${
            listState.loading
              ? `<div style="text-align:center;padding:20px;font-weight:800;color:#6b4b32">⏳ 正在讀取公會列表...</div>`
              : listState.error
                ? `<div style="text-align:center;padding:16px;color:#b91c1c;font-weight:800">⚠ ${this.escapeHtml(listState.error)}</div>`
                : listState.guilds.length === 0
                  ? `<div style="text-align:center;padding:20px;color:#6b4b32;font-weight:700">目前尚無任何公會！切換至「✨ 建立公會」成為全服首位會長吧！</div>`
                  : `<div style="display:flex;flex-direction:column;gap:8px;margin-top:8px">
                      ${listState.guilds
                        .map((item) => {
                          const full = item.memberCount >= item.maxMembers;
                          const modeBadge =
                            item.joinMode === 'open'
                              ? `<span class="guild-mode-pill open">自由加入</span>`
                              : `<span class="guild-mode-pill approval">需會長審核</span>`;
                          const btnLabel = full
                            ? '已滿員'
                            : item.hasApplied
                              ? '已送出申請'
                              : item.joinMode === 'open'
                                ? '加入公會'
                                : '申請加入';
                          return `
                            <div class="craft-row" style="border-left:5px solid ${item.color}">
                              <div style="flex:1;min-width:200px">
                                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                                  <span class="inline-guild-tag" style="color:${item.color};border-color:${item.color}">[${this.escapeHtml(item.tag)}]</span>
                                  <strong style="font-size:15px;color:#381e10">${this.escapeHtml(item.name)}</strong>
                                  <span class="guild-lv-pill">Lv.${item.level}</span>
                                  ${modeBadge}
                                </div>
                                <div style="font-size:12px;color:#5c422c;margin-top:3px">
                                  👑 會長：${this.escapeHtml(item.leaderName)} ｜ 👥 成員：${item.memberCount}/${item.maxMembers}
                                </div>
                                ${
                                  item.notice
                                    ? `<div style="font-size:11.5px;color:#6b4b32;margin-top:3px">📢 ${this.escapeHtml(item.notice)}</div>`
                                    : ''
                                }
                              </div>
                              <button
                                class="btn-classic ${full || item.hasApplied ? 'btn-wood' : 'btn-jade'}"
                                data-guild-join="${this.escapeHtml(item.id)}"
                                ${full || item.hasApplied ? 'disabled' : ''}
                              >${btnLabel}</button>
                            </div>
                          `;
                        })
                        .join('')}
                    </div>`
          }
        </div>
      `;

      const canAfford = s.gold >= GUILD_CREATE_COST;
      const createHtml = `
        <form class="parchment-box" id="guild-create-form" style="gap:10px">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">
            <strong style="color:#9e2219;font-size:14.5px">✨ 創立新公會（上限 20 人）</strong>
            <span style="font-size:12.5px;font-weight:900;color:${canAfford ? '#15803d' : '#b91c1c'}">
              費用：${GUILD_CREATE_COST}G（目前銀兩：${s.gold}G）
            </span>
          </div>
          <div class="guild-form-grid">
            <label class="guild-field">
              <span>公會名稱（2–14 字）</span>
              <input type="text" id="input-guild-name" class="guild-input" minlength="2" maxlength="14" required placeholder="例如：晨光龍騎士團" />
            </label>
            <label class="guild-field">
              <span>公會簡稱 TAG（2–4 字，顯示於 3D 頭頂）</span>
              <input type="text" id="input-guild-tag" class="guild-input" minlength="2" maxlength="4" required placeholder="例如：龍騎士" />
            </label>
          </div>
          <div class="guild-field">
            <span>公會代表色（影響 3D 頭頂標籤與榜單稱號顏色）</span>
            <div class="guild-color-row">
              ${GUILD_COLOR_PALETTE.map(
                (c) => `
                  <button
                    type="button"
                    class="guild-color-swatch ${this.guildCreateColor === c.hex ? 'selected' : ''}"
                    data-guild-color="${c.hex}"
                    style="background:${c.hex}"
                    title="${c.name}"
                  ></button>`,
              ).join('')}
              <span class="inline-guild-tag" style="color:${this.guildCreateColor};border-color:${this.guildCreateColor};margin-left:6px">[預覽稱號]</span>
            </div>
          </div>
          <div class="guild-field">
            <span>入會方式</span>
            <select id="input-guild-join-mode" class="guild-input">
              <option value="open">自由加入（好友點一下立即入會）</option>
              <option value="approval">需會長／副會長審核</option>
            </select>
          </div>
          <label class="guild-field">
            <span>公會公告（選填，最多 120 字）</span>
            <textarea id="input-guild-notice" class="guild-textarea" rows="2" maxlength="120" placeholder="歡迎加入！每日一起打深淵炎龍、刷魔塔互送裝備！"></textarea>
          </label>
          <button type="submit" class="btn-classic btn-gold" ${canAfford ? '' : 'disabled'} style="height:40px;font-size:14px">
            🏰 花費 ${GUILD_CREATE_COST}G 創立公會
          </button>
        </form>
      `;

      bodyHtml = `
        <div class="tab-row">
          <button class="btn-classic ${this.guildGuestTab === 'browse' ? 'btn-crimson' : 'btn-wood'}" data-guild-guest-tab="browse">🏰 瀏覽並加入公會</button>
          <button class="btn-classic ${this.guildGuestTab === 'create' ? 'btn-crimson' : 'btn-wood'}" data-guild-guest-tab="create">✨ 建立公會 (${GUILD_CREATE_COST}G)</button>
        </div>
        ${this.guildGuestTab === 'browse' ? browseHtml : createHtml}
      `;
    } else {
      const isLeader = g.myRole === 'leader';
      const isOfficerOrLeader = isLeader || g.myRole === 'officer';
      const expPct =
        g.level >= GUILD_MAX_LEVEL
          ? 100
          : Math.max(0, Math.min(100, Math.round((g.exp / Math.max(1, g.expToNext)) * 100)));

      let tabContentHtml = '';
      if (this.guildTab === 'overview') {
        const donateCardsHtml = (Object.keys(GUILD_DONATE_CONFIGS) as GuildDonateKind[])
          .map((kind) => {
            const cfg = GUILD_DONATE_CONFIGS[kind];
            const enough =
              cfg.goldCost > 0
                ? s.gold >= cfg.goldCost
                : cfg.oreId && cfg.oreQty
                  ? (s.inventory.items[cfg.oreId] ?? 0) >= cfg.oreQty
                  : false;
            return `
              <button
                class="btn-classic ${enough ? 'btn-gold' : 'btn-wood'} guild-donate-btn"
                data-guild-donate="${kind}"
                ${enough ? '' : 'disabled'}
              >
                <div style="font-weight:900">${cfg.label}</div>
                <div style="font-size:10.5px;opacity:0.9">公會EXP +${cfg.guildExp} ｜ 貢獻 +${cfg.contribution}</div>
              </button>
            `;
          })
          .join('');

        const nextLvNote =
          g.level >= GUILD_MAX_LEVEL
            ? '已達公會滿級 Lv.10（光環全滿！）'
            : `下一級 Lv.${g.level + 1}：經驗 +${(g.level + 1) * 3}%、銀兩 +${(g.level + 1) * 3}%、HP +${(g.level + 1) * 2}%`;

        tabContentHtml = `
          <div class="parchment-box" style="border-color:${g.color}">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
              <strong style="color:#9e2219;font-size:14.5px">✨ 全體公會被動光環（Lv.${g.level} / ${GUILD_MAX_LEVEL}）</strong>
              <span style="font-size:12px;font-weight:800;color:#1e7d5d">個人貢獻度：${g.myContribution}</span>
            </div>
            <div class="guild-aura-pills">
              <span class="guild-aura-pill">📈 經驗獲取 <strong>+${g.aura.expBonusPct}%</strong></span>
              <span class="guild-aura-pill">🪙 銀兩獲取 <strong>+${g.aura.goldBonusPct}%</strong></span>
              <span class="guild-aura-pill">❤ 最大生命 <strong>+${g.aura.hpBonusPct}%</strong></span>
            </div>
            <div class="guild-exp-track">
              <div class="guild-exp-fill" style="width:${expPct}%"></div>
              <div class="guild-exp-txt">${
                g.level >= GUILD_MAX_LEVEL
                  ? 'MAX LEVEL (Lv.10)'
                  : `公會 EXP：${g.exp} / ${g.expToNext} (${expPct}%)`
              }</div>
            </div>
            <div style="font-size:11.5px;color:#5c422c">
              ${nextLvNote} ｜ 💡 擊殺野外魔王或通關無盡魔塔每 5 層頭目，皆自動為公會貢獻額外經驗！
            </div>
          </div>

          <div class="parchment-box">
            <strong style="color:#9e2219;font-size:14px">🪙 公會捐獻（提升公會等級與個人貢獻）</strong>
            <div style="font-size:12px;color:#5c422c">
              目前持有：銀兩 <strong>${s.gold}G</strong> ｜ 鐵礦 <strong>${s.inventory.items.iron_ore}</strong> ｜ 秘銀 <strong>${s.inventory.items.mithril_ore}</strong> ｜ 龍晶 <strong>${s.inventory.items.dragon_crystal}</strong>
            </div>
            <div class="guild-donate-grid">${donateCardsHtml}</div>
          </div>

          <div class="parchment-box">
            <strong style="color:#9e2219;font-size:14px">📢 公會公告與設定</strong>
            ${
              isOfficerOrLeader
                ? `
                  <textarea id="input-guild-edit-notice" class="guild-textarea" rows="2" maxlength="120">${this.escapeHtml(g.notice)}</textarea>
                  <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:4px">
                    <label style="font-size:12px;font-weight:800;color:#381e10">
                      入會模式：
                      <select id="select-guild-join-mode" class="guild-input" style="width:auto;padding:3px 8px;margin-left:4px">
                        <option value="open" ${g.joinMode === 'open' ? 'selected' : ''}>自由加入</option>
                        <option value="approval" ${g.joinMode === 'approval' ? 'selected' : ''}>需會長／副會長審核</option>
                      </select>
                    </label>
                    ${
                      isLeader
                        ? `<label style="font-size:12px;font-weight:800;color:#381e10;display:flex;align-items:center;gap:4px;cursor:pointer">
                            <input type="checkbox" id="chk-guild-rare-take" ${g.allowMemberTakeRare ? 'checked' : ''} />
                            允許一般成員領取倉庫紫／金／神話裝
                          </label>`
                        : ''
                    }
                    <button class="btn-classic btn-jade" id="btn-guild-save-settings" style="margin-left:auto;padding:4px 12px;font-size:12px">💾 儲存設定</button>
                  </div>
                `
                : `<div style="font-size:13px;color:#381e10;line-height:1.6">${this.escapeHtml(g.notice || '會長暫未填寫公告。')}</div>
                   <div style="font-size:11.5px;color:#6b4b32">入會方式：${g.joinMode === 'open' ? '自由加入' : '需審核'} ｜ 公會倉庫紫／金／神話裝：${g.allowMemberTakeRare ? '全員可領取' : '僅會長／副會長可領取'}</div>`
            }
          </div>

          <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap">
            ${
              !isLeader || g.memberCount <= 1
                ? `<button class="btn-classic btn-crimson" id="btn-guild-leave" style="font-size:12px">🚪 ${isLeader ? '離開並解散公會' : '退出公會'}</button>`
                : ''
            }
            ${
              isLeader
                ? `<button class="btn-classic btn-crimson" id="btn-guild-disband" style="font-size:12px">
                    ${this.guildDisbandArmed ? '⚠ 再點一次確認永久解散公會！' : '💥 解散公會'}
                  </button>`
                : ''
            }
          </div>
        `;
      } else if (this.guildTab === 'members') {
        const pendingHtml =
          isOfficerOrLeader && g.pendingRequests.length > 0
            ? `
              <div class="parchment-box" style="border-color:#d97706;background:rgba(254,243,199,0.55)">
                <strong style="color:#b45309;font-size:14px">📨 待審核入會申請（${g.pendingRequests.length}）</strong>
                <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px">
                  ${g.pendingRequests
                    .map((req) => {
                      const clsName = CLASS_CONFIGS[req.classId]?.name ?? req.classId;
                      return `
                        <div class="craft-row" style="padding:7px 10px">
                          <div>
                            <strong>${this.escapeHtml(req.name)}</strong>
                            <span style="font-size:12px;color:#1f4b87;margin-left:6px">Lv.${req.level} ${clsName}</span>
                          </div>
                          <div style="display:flex;gap:6px">
                            <button class="btn-classic btn-jade" data-guild-approve="${this.escapeHtml(req.uid)}" style="padding:3px 10px;font-size:11.5px">✅ 核准</button>
                            <button class="btn-classic btn-crimson" data-guild-reject="${this.escapeHtml(req.uid)}" style="padding:3px 10px;font-size:11.5px">✖ 婉拒</button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>
              </div>
            `
            : '';

        const membersHtml = g.members
          .map((m) => {
            const clsName = CLASS_CONFIGS[m.classId]?.name ?? m.classId;
            const isMe = m.uid === g.myUid;
            const roleIcon = m.role === 'leader' ? '👑' : m.role === 'officer' ? '⭐' : '🛡';
            const roleCls = m.role === 'leader' ? 'leader' : m.role === 'officer' ? 'officer' : 'member';
            const canKick =
              !isMe &&
              ((isLeader && m.role !== 'leader') ||
                (g.myRole === 'officer' && m.role === 'member'));
            return `
              <div class="craft-row" style="padding:8px 10px">
                <div style="flex:1;min-width:190px">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                    <span class="guild-role-badge ${roleCls}">${roleIcon} ${getGuildRoleLabel(m.role)}</span>
                    <strong style="font-size:14px;color:#381e10">${this.escapeHtml(m.name)}${isMe ? '（你）' : ''}</strong>
                    <span style="font-size:12px;color:#1f4b87;font-weight:800">${clsName} Lv.${m.level}</span>
                  </div>
                  <div style="font-size:11.5px;color:#5c422c;margin-top:3px">
                    🏆 累計貢獻：<strong>${m.contribution}</strong>
                  </div>
                </div>
                <div style="display:flex;gap:5px;flex-wrap:wrap">
                  ${
                    isLeader && !isMe
                      ? `
                        <button class="btn-classic btn-indigo" data-guild-role="${this.escapeHtml(m.uid)}" data-next-role="${m.role === 'officer' ? 'member' : 'officer'}" style="padding:3px 8px;font-size:11px">
                          ${m.role === 'officer' ? '降為成員' : '升副會長'}
                        </button>
                        <button class="btn-classic btn-gold" data-guild-transfer="${this.escapeHtml(m.uid)}" style="padding:3px 8px;font-size:11px">👑 轉移會長</button>
                      `
                      : ''
                  }
                  ${
                    canKick
                      ? `<button class="btn-classic btn-crimson" data-guild-kick="${this.escapeHtml(m.uid)}" style="padding:3px 8px;font-size:11px">踢出</button>`
                      : ''
                  }
                </div>
              </div>
            `;
          })
          .join('');

        tabContentHtml = `
          ${pendingHtml}
          <div class="parchment-box">
            <strong style="color:#9e2219;font-size:14px">👥 公會成員名冊（${g.memberCount} / ${g.maxMembers}）</strong>
            <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px">
              ${membersHtml}
            </div>
          </div>
        `;
      } else {
        // 24 格公會共用倉庫（Firestore Transaction 防複製）
        const vState = this.guildVaultState;
        const vault = vState.vault;
        const canTakeRare = isOfficerOrLeader || g.allowMemberTakeRare;

        const vaultItemsHtml = vState.loading
          ? `<div style="text-align:center;padding:18px;font-weight:800;color:#6b4b32">⏳ 正在讀取公會倉庫...</div>`
          : vState.error
            ? `<div style="text-align:center;padding:14px;color:#b91c1c;font-weight:800">⚠ ${this.escapeHtml(vState.error)}</div>`
            : vault.items.length === 0
              ? `<div style="text-align:center;padding:16px;color:#6b4b32;font-weight:700">📦 公會倉庫目前空空如也！可從下方存入未穿戴裝備或礦石與好友分享。</div>`
              : vault.items
                  .map((it) => {
                    if (it.kind === 'weapon') {
                      const cfg = WEAPON_CONFIGS[it.weapon.weaponId];
                      if (!cfg) return '';
                      const atk = computeWeaponTotalAttack(it.weapon);
                      const qMeta = EQUIP_QUALITY_META[it.weapon.quality] ?? EQUIP_QUALITY_META.common;
                      const reqCls = CLASS_CONFIGS[cfg.requiredClass ?? cfg.classId]?.name ?? '';
                      const locked = !canTakeRare && isRareEquipQuality(it.weapon.quality);
                      return `
                        <div class="craft-row" style="align-items:flex-start">
                          <div style="flex:1;min-width:190px">
                            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
                              ${this.renderQualityPill(it.weapon.quality)}
                              <strong style="color:${qMeta.color}">T${cfg.tier} ${cfg.name}${it.weapon.enhanceLevel > 0 ? ` +${it.weapon.enhanceLevel}` : ''}</strong>
                              <span style="font-size:11.5px;color:#381e10">（攻 ${atk}｜${reqCls}）</span>
                            </div>
                            ${cfg.mythicPerkId ? this.renderMythicPerkPill(cfg.mythicPerkId) : ''}
                            ${this.renderAffixChips(it.weapon.affixes)}
                            <div style="font-size:10.5px;color:#6b4b32;margin-top:2px">存入者：${this.escapeHtml(it.depositedBy)}</div>
                          </div>
                          <button class="btn-classic ${locked ? 'btn-wood' : 'btn-jade'}" data-guild-vault-take="${this.escapeHtml(it.vaultId)}" ${locked ? 'disabled title="會長限制一般成員領取紫／金／神話裝"' : ''} style="padding:4px 10px;font-size:12px">
                            ${locked ? '🔒 幹部限定' : '🎒 領取'}
                          </button>
                        </div>
                      `;
                    }
                    if (it.kind === 'gear') {
                      const cfg = GEAR_CONFIGS[it.gearId];
                      if (!cfg) return '';
                      const qMeta = EQUIP_QUALITY_META[it.roll.quality] ?? EQUIP_QUALITY_META.common;
                      const reqTag = cfg.requiredClass
                        ? `｜限:${CLASS_CONFIGS[cfg.requiredClass]?.name ?? ''}`
                        : '';
                      const locked = !canTakeRare && isRareEquipQuality(it.roll.quality);
                      return `
                        <div class="craft-row" style="align-items:flex-start">
                          <div style="flex:1;min-width:190px">
                            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
                              ${this.renderQualityPill(it.roll.quality)}
                              <strong style="color:${qMeta.color}">${cfg.name}</strong>
                              <span style="font-size:11.5px;color:#381e10">（${GEAR_SLOT_LABELS[cfg.slot]}${reqTag}）</span>
                            </div>
                            ${cfg.mythicPerkId ? this.renderMythicPerkPill(cfg.mythicPerkId) : ''}
                            ${this.renderAffixChips(it.roll.affixes)}
                            <div style="font-size:10.5px;color:#6b4b32;margin-top:2px">存入者：${this.escapeHtml(it.depositedBy)}</div>
                          </div>
                          <button class="btn-classic ${locked ? 'btn-wood' : 'btn-jade'}" data-guild-vault-take="${this.escapeHtml(it.vaultId)}" ${locked ? 'disabled title="會長限制一般成員領取紫／金／神話裝"' : ''} style="padding:4px 10px;font-size:12px">
                            ${locked ? '🔒 幹部限定' : '🎒 領取'}
                          </button>
                        </div>
                      `;
                    }
                    const oreCfg = ITEM_CONFIGS[it.oreId];
                    return `
                      <div class="craft-row">
                        <div style="flex:1">
                          <strong style="color:#1e3a8a">⛏ ${oreCfg?.name ?? it.oreId} × ${it.quantity}</strong>
                          <span style="font-size:11px;color:#6b4b32;margin-left:8px">存入者：${this.escapeHtml(it.depositedBy)}</span>
                        </div>
                        <button class="btn-classic btn-jade" data-guild-vault-take="${this.escapeHtml(it.vaultId)}" style="padding:4px 10px;font-size:12px">🎒 領取</button>
                      </div>
                    `;
                  })
                  .join('');

        // 可存入的未穿戴武器、防具與礦石
        const depositableWeapons = s.inventory.weapons.filter((w) => w.uid !== s.equippedWeapon.uid);
        const equippedGearSet = new Set(Object.values(s.equippedGear).filter(Boolean));
        const depositableGear = s.ownedGear.filter((gid) => !equippedGearSet.has(gid));

        const depositWeaponsHtml =
          depositableWeapons.length === 0
            ? `<span style="font-size:11.5px;color:#6b4b32">沒有可存入的未穿戴武器</span>`
            : depositableWeapons
                .slice(-8)
                .reverse()
                .map((w) => {
                  const cfg = WEAPON_CONFIGS[w.weaponId];
                  if (!cfg) return '';
                  const qMeta = EQUIP_QUALITY_META[w.quality] ?? EQUIP_QUALITY_META.common;
                  return `<button class="btn-classic btn-wood guild-dep-chip" data-guild-dep-weapon="${this.escapeHtml(w.uid)}" style="border-color:${qMeta.color}">
                    <span style="color:${qMeta.color}">[${qMeta.label}]</span> ${cfg.name}${w.enhanceLevel > 0 ? `+${w.enhanceLevel}` : ''} ＋存入
                  </button>`;
                })
                .join('');

        const depositGearHtml =
          depositableGear.length === 0
            ? `<span style="font-size:11.5px;color:#6b4b32">沒有可存入的未穿戴防具</span>`
            : depositableGear
                .slice(0, 8)
                .map((gid) => {
                  const cfg = GEAR_CONFIGS[gid];
                  if (!cfg) return '';
                  const r = s.gearRolls[gid];
                  const qMeta = EQUIP_QUALITY_META[r?.quality ?? 'common'] ?? EQUIP_QUALITY_META.common;
                  return `<button class="btn-classic btn-wood guild-dep-chip" data-guild-dep-gear="${this.escapeHtml(gid)}" style="border-color:${qMeta.color}">
                    <span style="color:${qMeta.color}">[${qMeta.label}]</span> ${cfg.name} ＋存入
                  </button>`;
                })
                .join('');

        const oreButtons: Array<{ oreId: OreItemId; qty: number; label: string }> = [
          { oreId: 'iron_ore', qty: 5, label: '鐵礦×5' },
          { oreId: 'mithril_ore', qty: 3, label: '秘銀×3' },
          { oreId: 'dragon_crystal', qty: 1, label: '龍晶×1' },
        ];
        const depositOresHtml = oreButtons
          .map((o) => {
            const owned = s.inventory.items[o.oreId] ?? 0;
            return `<button class="btn-classic ${owned >= o.qty ? 'btn-indigo' : 'btn-wood'} guild-dep-chip" data-guild-dep-ore="${o.oreId}" data-guild-dep-qty="${o.qty}" ${owned >= o.qty ? '' : 'disabled'}>
              ⛏ 存入 ${o.label}（剩 ${owned}）
            </button>`;
          })
          .join('');

        const logsHtml =
          vault.logs.length === 0
            ? `<div style="font-size:11.5px;color:#6b4b32">尚無存取紀錄。</div>`
            : vault.logs
                .map(
                  (lg) => `
                  <div class="guild-log-row">
                    <span class="guild-log-time">${this.formatShortTime(lg.timestamp)}</span>
                    <strong style="color:#381e10">${this.escapeHtml(lg.actorName)}</strong>
                    <span style="color:${lg.action === 'deposit' ? '#15803d' : '#b45309'};font-weight:800">${lg.action === 'deposit' ? '存入了' : '領取了'}</span>
                    <span>${this.escapeHtml(lg.itemSummary)}</span>
                  </div>`,
                )
                .join('');

        tabContentHtml = `
          <div class="parchment-box">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <div>
                <strong style="color:#9e2219;font-size:14px">📦 公會共用倉庫（${vault.items.length} / ${GUILD_VAULT_MAX_SLOTS} 格）</strong>
                <div style="font-size:11px;color:#5c422c">
                  全程 Transaction 防複製保護 ｜ 紫／金／神話裝權限：${g.allowMemberTakeRare ? '全員可領取' : '僅會長／副會長可領取'}
                </div>
              </div>
              <button class="btn-classic btn-wood" id="btn-guild-vault-refresh" ${vState.loading ? 'disabled' : ''} style="padding:3px 10px;font-size:11.5px">
                🔄 重新整理${vState.fromCache ? '（快取）' : ''}
              </button>
            </div>
            <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px">
              ${vaultItemsHtml}
            </div>
          </div>

          <div class="parchment-box">
            <strong style="color:#1f4b87;font-size:13.5px">⬆ 快速存入背包物品至公會倉庫：</strong>
            <div class="guild-dep-group">
              <div class="guild-dep-label">礦石：</div>
              <div class="guild-dep-chips">${depositOresHtml}</div>
            </div>
            <div class="guild-dep-group">
              <div class="guild-dep-label">未穿戴武器：</div>
              <div class="guild-dep-chips">${depositWeaponsHtml}</div>
            </div>
            <div class="guild-dep-group">
              <div class="guild-dep-label">未穿戴防具：</div>
              <div class="guild-dep-chips">${depositGearHtml}</div>
            </div>
          </div>

          <div class="parchment-box">
            <strong style="color:#9e2219;font-size:13.5px">📜 最近 20 筆倉庫存取紀錄：</strong>
            <div class="guild-log-list">${logsHtml}</div>
          </div>
        `;
      }

      bodyHtml = `
        <div class="guild-banner-bar" style="border-left:6px solid ${g.color}">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="inline-guild-tag" style="color:${g.color};border-color:${g.color};font-size:13px">[${this.escapeHtml(g.tag)}]</span>
            <strong style="font-size:17px;color:#381e10">${this.escapeHtml(g.name)}</strong>
            <span class="guild-lv-pill">Lv.${g.level}</span>
            <span class="guild-role-badge ${g.myRole}">${getGuildRoleLabel(g.myRole)}</span>
          </div>
          <div style="font-size:12px;color:#5c422c;font-weight:800">
            👥 ${g.memberCount}/${g.maxMembers} 人 ｜ 聊天室已解鎖「🏰 公會」分頁
          </div>
        </div>
        <div class="tab-row">
          <button class="btn-classic ${this.guildTab === 'overview' ? 'btn-crimson' : 'btn-wood'}" data-guild-tab="overview">🏰 總覽與捐獻</button>
          <button class="btn-classic ${this.guildTab === 'members' ? 'btn-crimson' : 'btn-wood'}" data-guild-tab="members">
            👥 成員管理${isOfficerOrLeader && g.pendingCount > 0 ? ` (${g.pendingCount}待審)` : ''}
          </button>
          <button class="btn-classic ${this.guildTab === 'vault' ? 'btn-crimson' : 'btn-wood'}" data-guild-tab="vault">📦 公會倉庫 (${GUILD_VAULT_MAX_SLOTS}格)</button>
        </div>
        ${tabContentHtml}
      `;
    }

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card" style="max-width:820px">
          <div class="scroll-modal-header" style="background:linear-gradient(180deg,#4338ca,#312e81)">
            <h2>🏰 艾瑟利亞公會大廳（快捷鍵 G）</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            ${bodyHtml}
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.bindGuildEvents();
  }

  private bindGuildEvents(): void {
    // 非成員子分頁切換
    this.container.querySelectorAll<HTMLButtonElement>('[data-guild-guest-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.guildGuestTab = btn.dataset.guildGuestTab as GuildGuestTab;
        this.render(true);
      });
    });

    // 刷新公會列表／檢查審核
    this.container.querySelector('#btn-guild-refresh-list')?.addEventListener('click', () => {
      void this.loadGuildList(true);
    });
    this.container.querySelector('#btn-guild-check-approved')?.addEventListener('click', () => {
      void GuildSystem.checkApprovedApplication().then((approved) => {
        if (!approved) void this.loadGuildList(true);
      });
    });

    // 加入或申請公會
    this.container.querySelectorAll<HTMLButtonElement>('[data-guild-join]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const guildId = btn.dataset.guildJoin;
        if (guildId) {
          EventBus.emit(GAME_EVENTS.ACTION_GUILD_JOIN, { guildId });
          window.setTimeout(() => {
            if (this.activeModal === 'guild' && !this.snapshot?.guild) {
              void this.loadGuildList(true);
            }
          }, 700);
        }
      });
    });

    // 選擇公會代表色
    this.container.querySelectorAll<HTMLButtonElement>('[data-guild-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hex = btn.dataset.guildColor;
        if (hex) {
          this.guildCreateColor = hex;
          this.render(true);
        }
      });
    });

    // 建立公會表單
    this.container.querySelector('#guild-create-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = (this.container.querySelector('#input-guild-name') as HTMLInputElement | null)?.value ?? '';
      const tag = (this.container.querySelector('#input-guild-tag') as HTMLInputElement | null)?.value ?? '';
      const notice = (this.container.querySelector('#input-guild-notice') as HTMLTextAreaElement | null)?.value ?? '';
      const joinMode = ((this.container.querySelector('#input-guild-join-mode') as HTMLSelectElement | null)?.value ??
        'open') as GuildJoinMode;
      EventBus.emit(GAME_EVENTS.ACTION_GUILD_CREATE, {
        name,
        tag,
        color: this.guildCreateColor,
        notice,
        joinMode,
      });
    });

    // 成員主分頁切換
    this.container.querySelectorAll<HTMLButtonElement>('[data-guild-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.guildTab = btn.dataset.guildTab as GuildTab;
        this.guildDisbandArmed = false;
        this.render(true);
        if (this.guildTab === 'vault') {
          void this.loadGuildVault(false);
        }
      });
    });

    // 捐獻
    this.container.querySelectorAll<HTMLButtonElement>('[data-guild-donate]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.dataset.guildDonate as GuildDonateKind;
        if (kind) EventBus.emit(GAME_EVENTS.ACTION_GUILD_DONATE, { kind });
      });
    });

    // 儲存公會設定
    this.container.querySelector('#btn-guild-save-settings')?.addEventListener('click', () => {
      const noticeEl = this.container.querySelector('#input-guild-edit-notice') as HTMLTextAreaElement | null;
      const modeEl = this.container.querySelector('#select-guild-join-mode') as HTMLSelectElement | null;
      const rareEl = this.container.querySelector('#chk-guild-rare-take') as HTMLInputElement | null;
      EventBus.emit(GAME_EVENTS.ACTION_GUILD_UPDATE_SETTINGS, {
        notice: noticeEl?.value,
        joinMode: (modeEl?.value as GuildJoinMode) ?? undefined,
        allowMemberTakeRare: rareEl ? rareEl.checked : undefined,
      });
    });

    // 退出／解散公會
    this.container.querySelector('#btn-guild-leave')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_GUILD_LEAVE);
    });
    this.container.querySelector('#btn-guild-disband')?.addEventListener('click', () => {
      if (!this.guildDisbandArmed) {
        this.guildDisbandArmed = true;
        this.render(true);
        return;
      }
      this.guildDisbandArmed = false;
      EventBus.emit(GAME_EVENTS.ACTION_GUILD_DISBAND);
    });

    // 審核申請
    this.container.querySelectorAll<HTMLButtonElement>('[data-guild-approve]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetUid = btn.dataset.guildApprove;
        if (targetUid) EventBus.emit(GAME_EVENTS.ACTION_GUILD_REVIEW_REQUEST, { targetUid, approve: true });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-guild-reject]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetUid = btn.dataset.guildReject;
        if (targetUid) EventBus.emit(GAME_EVENTS.ACTION_GUILD_REVIEW_REQUEST, { targetUid, approve: false });
      });
    });

    // 成員職位／轉移／踢出
    this.container.querySelectorAll<HTMLButtonElement>('[data-guild-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetUid = btn.dataset.guildRole;
        const role = btn.dataset.nextRole as 'officer' | 'member';
        if (targetUid && role) EventBus.emit(GAME_EVENTS.ACTION_GUILD_SET_ROLE, { targetUid, role });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-guild-transfer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetUid = btn.dataset.guildTransfer;
        if (targetUid) EventBus.emit(GAME_EVENTS.ACTION_GUILD_TRANSFER_LEADER, { targetUid });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-guild-kick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetUid = btn.dataset.guildKick;
        if (targetUid) EventBus.emit(GAME_EVENTS.ACTION_GUILD_KICK, { targetUid });
      });
    });

    // 公會倉庫刷新／存入／領取
    this.container.querySelector('#btn-guild-vault-refresh')?.addEventListener('click', () => {
      void this.loadGuildVault(true);
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-guild-dep-weapon]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const weaponUid = btn.dataset.guildDepWeapon;
        if (weaponUid) {
          EventBus.emit(GAME_EVENTS.ACTION_GUILD_VAULT_DEPOSIT_WEAPON, { weaponUid });
          window.setTimeout(() => {
            if (this.activeModal === 'guild' && this.guildTab === 'vault') void this.loadGuildVault(false);
          }, 550);
        }
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-guild-dep-gear]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const gearId = btn.dataset.guildDepGear as GearId;
        if (gearId) {
          EventBus.emit(GAME_EVENTS.ACTION_GUILD_VAULT_DEPOSIT_GEAR, { gearId });
          window.setTimeout(() => {
            if (this.activeModal === 'guild' && this.guildTab === 'vault') void this.loadGuildVault(false);
          }, 550);
        }
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-guild-dep-ore]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const oreId = btn.dataset.guildDepOre as OreItemId;
        const quantity = Number(btn.dataset.guildDepQty || 1);
        if (oreId) {
          EventBus.emit(GAME_EVENTS.ACTION_GUILD_VAULT_DEPOSIT_ORE, { oreId, quantity });
          window.setTimeout(() => {
            if (this.activeModal === 'guild' && this.guildTab === 'vault') void this.loadGuildVault(false);
          }, 550);
        }
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-guild-vault-take]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const vaultId = btn.dataset.guildVaultTake;
        if (vaultId) {
          EventBus.emit(GAME_EVENTS.ACTION_GUILD_VAULT_WITHDRAW, { vaultId });
          window.setTimeout(() => {
            if (this.activeModal === 'guild' && this.guildTab === 'vault') void this.loadGuildVault(false);
          }, 600);
        }
      });
    });
  }

  // ==================== 第 8 階段：好友郵箱（贈送／貨到付款）與全服拍賣行 ====================

  private renderAttachmentDetailHtml(att: MarketAttachment | null): string {
    if (!att) return '';
    if (att.kind === 'weapon') {
      const cfg = WEAPON_CONFIGS[att.weapon.weaponId];
      if (!cfg) return '';
      const atk = computeWeaponTotalAttack(att.weapon);
      const qMeta = EQUIP_QUALITY_META[att.weapon.quality] ?? EQUIP_QUALITY_META.common;
      const reqCls = CLASS_CONFIGS[cfg.requiredClass ?? cfg.classId]?.name ?? '';
      return `
        <div style="margin-top:3px">
          <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
            ${this.renderQualityPill(att.weapon.quality)}
            <strong style="color:${qMeta.color}">T${cfg.tier} ${cfg.name}${att.weapon.enhanceLevel > 0 ? ` +${att.weapon.enhanceLevel}` : ''}</strong>
            <span style="font-size:11.5px;color:#381e10">（攻 ${atk}｜${reqCls}）</span>
          </div>
          ${cfg.mythicPerkId ? this.renderMythicPerkPill(cfg.mythicPerkId) : ''}
          ${this.renderAffixChips(att.weapon.affixes)}
        </div>
      `;
    }
    if (att.kind === 'gear') {
      const cfg = GEAR_CONFIGS[att.gearId];
      if (!cfg) return '';
      const qMeta = EQUIP_QUALITY_META[att.roll.quality] ?? EQUIP_QUALITY_META.common;
      const reqTag = cfg.requiredClass ? `｜限:${CLASS_CONFIGS[cfg.requiredClass]?.name ?? ''}` : '';
      return `
        <div style="margin-top:3px">
          <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
            ${this.renderQualityPill(att.roll.quality)}
            <strong style="color:${qMeta.color}">${cfg.name}</strong>
            <span style="font-size:11.5px;color:#381e10">（${GEAR_SLOT_LABELS[cfg.slot]}${reqTag}）</span>
          </div>
          ${cfg.mythicPerkId ? this.renderMythicPerkPill(cfg.mythicPerkId) : ''}
          ${this.renderAffixChips(att.roll.affixes)}
        </div>
      `;
    }
    const oreCfg = ITEM_CONFIGS[att.oreId];
    return `<div style="margin-top:3px;font-weight:900;color:#1e3a8a">⛏ ${oreCfg?.name ?? att.oreId} × ${att.quantity}</div>`;
  }

  private collectRecipientCandidates(s: HudSnapshot): Array<{ uid: string; label: string }> {
    const map = new Map<string, string>();
    const myUid = s.myUid;

    for (const p of s.sameMapPlayers) {
      if (!p.uid || p.uid === myUid || map.has(p.uid)) continue;
      const cls = CLASS_CONFIGS[p.classId]?.name ?? '';
      map.set(p.uid, `[同圖] ${p.name} (Lv.${p.level} ${cls})`);
    }
    for (const op of s.onlinePlayers) {
      if (!op.uid || op.uid === myUid || map.has(op.uid)) continue;
      const cls = CLASS_CONFIGS[op.classId]?.name ?? '';
      map.set(op.uid, `[在線] ${op.name} (Lv.${op.level} ${cls} · ${op.mapName})`);
    }
    if (s.party) {
      for (const m of s.party.members) {
        if (!m.uid || m.uid === myUid || map.has(m.uid)) continue;
        const cls = CLASS_CONFIGS[m.classId]?.name ?? '';
        map.set(m.uid, `[隊友] ${m.name} (Lv.${m.level} ${cls})`);
      }
    }
    if (s.guild) {
      for (const m of s.guild.members) {
        if (!m.uid || m.uid === myUid || map.has(m.uid)) continue;
        const cls = CLASS_CONFIGS[m.classId]?.name ?? '';
        map.set(m.uid, `[公會] ${m.name} (Lv.${m.level} ${cls})`);
      }
    }
    for (const lb of LeaderboardSystem.getKnownPlayers()) {
      if (!lb.uid || lb.uid === myUid || map.has(lb.uid)) continue;
      const cls = CLASS_CONFIGS[lb.classId]?.name ?? '';
      map.set(lb.uid, `[排行] ${lb.name} (Lv.${lb.level} ${cls})`);
    }

    return Array.from(map.entries()).map(([uid, label]) => ({ uid, label }));
  }

  private buildBagAttachmentOptionsHtml(s: HudSnapshot, includeNone: boolean): string {
    const opts: string[] = [];
    if (includeNone) {
      opts.push(`<option value="none">不附帶物品（純文字或純寄銀兩）</option>`);
    }

    const depositableWeapons = s.inventory.weapons.filter((w) => w.uid !== s.equippedWeapon.uid);
    for (const w of depositableWeapons) {
      const cfg = WEAPON_CONFIGS[w.weaponId];
      if (!cfg) continue;
      const q = EQUIP_QUALITY_META[w.quality]?.label ?? '普通';
      const enh = w.enhanceLevel > 0 ? ` +${w.enhanceLevel}` : '';
      const atk = computeWeaponTotalAttack(w);
      opts.push(
        `<option value="weapon:${this.escapeHtml(w.uid)}">[武器/${q}] ${this.escapeHtml(cfg.name)}${enh}（攻${atk}）</option>`,
      );
    }

    const equippedGearSet = new Set(Object.values(s.equippedGear).filter(Boolean));
    for (const gid of s.ownedGear) {
      if (equippedGearSet.has(gid)) continue;
      const cfg = GEAR_CONFIGS[gid];
      if (!cfg) continue;
      const r = s.gearRolls[gid];
      const q = EQUIP_QUALITY_META[r?.quality ?? 'common']?.label ?? '普通';
      opts.push(
        `<option value="gear:${this.escapeHtml(gid)}">[防具/${q}] ${this.escapeHtml(cfg.name)}（${GEAR_SLOT_LABELS[cfg.slot]}）</option>`,
      );
    }

    const oreList: Array<{ id: OreItemId; name: string }> = [
      { id: 'iron_ore', name: '鐵礦石' },
      { id: 'mithril_ore', name: '秘銀礦石' },
      { id: 'dragon_crystal', name: '龍晶原石' },
    ];
    for (const o of oreList) {
      const qty = s.inventory.items[o.id] ?? 0;
      if (qty > 0) {
        opts.push(`<option value="ore:${o.id}">[礦石] ${o.name}（持有 ${qty}）</option>`);
      }
    }

    if (opts.length === 0) {
      opts.push(`<option value="none">（背包沒有未穿戴裝備或礦石可選擇）</option>`);
    }
    return opts.join('');
  }

  private renderMarketMail(s: HudSnapshot): void {
    const signedIn = MarketMailSystem.canUseOnlineMarketMail();
    const inbox = MarketMailSystem.getInbox();
    const unread = inbox.filter((m) => !m.claimed).length;
    let bodyHtml = '';

    if (!signedIn) {
      bodyHtml = `
        <div class="parchment-box" style="text-align:center;padding:24px;line-height:1.85">
          <div style="font-size:28px;margin-bottom:6px">✉⚖</div>
          <strong style="font-size:16px;color:#9e2219">好友郵箱與全服拍賣行需要登入 Firebase 帳號</strong>
          <div style="font-size:13px;color:#5c422c;margin-top:6px">
            目前為<strong>訪客離線模式</strong>。<br/>
            返回主選單登入帳號後，即可：<br/>
            ✦ 寄送未穿戴裝備（完整保留強化、詞條與神話品質）、礦石或銀兩給好友<br/>
            ✦ 支援「貨到付款（COD）」安全交易，對方領取自動回寄收款信<br/>
            ✦ 於「全服拍賣行」上架寄賣裝備／礦石，成交款項自動寄送至收件箱
          </div>
        </div>
      `;
    } else {
      const uidStripHtml = `
        <div class="mail-uid-strip">
          <div>
            <strong>我的收件 UID：</strong>
            <span class="mail-uid-code">${this.escapeHtml(s.myUid)}</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span style="font-weight:900;color:#92400e">銀兩：${s.gold}G</span>
            <button class="btn-classic btn-wood" id="btn-copy-my-uid" style="padding:2px 9px;font-size:11px">📋 複製我的 UID</button>
          </div>
        </div>
      `;

      let tabHtml = '';
      if (this.marketMailTab === 'inbox') {
        const listHtml =
          inbox.length === 0
            ? `<div style="text-align:center;padding:20px;color:#6b4b32;font-weight:700">📭 收件箱目前空空如也！拍賣成交款項或好友寄來的裝備都會出現在這裡。</div>`
            : inbox
                .map((m) => {
                  const kindIcon =
                    m.kind === 'market_sale' ? '⚖ 拍賣收款' : m.kind === 'cod_payout' ? '💰 貨到收款' : '✉ 好友郵件';
                  const canAffordCod = s.gold >= m.codGold;
                  const claimLabel =
                    m.codGold > 0
                      ? `💰 付 ${m.codGold}G 領取`
                      : m.gold > 0 || m.attachment
                        ? '📬 領取附件'
                        : '✔ 標記已讀';
                  return `
                    <div class="mail-card ${m.claimed ? 'claimed' : 'unread'}">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                          <span class="guild-lv-pill" style="background:${m.kind === 'player' ? '#0f766e' : '#b45309'}">${kindIcon}</span>
                          <strong style="font-size:14px;color:#381e10">${this.escapeHtml(m.title)}</strong>
                          ${m.gold > 0 ? `<span class="mail-gold-pill">🪙 +${m.gold}G</span>` : ''}
                          ${m.codGold > 0 && !m.claimed ? `<span class="mail-cod-pill">貨到付款 ${m.codGold}G</span>` : ''}
                          ${m.claimed ? `<span style="font-size:11px;font-weight:800;color:#15803d">✔ 已領取</span>` : ''}
                        </div>
                        <span style="font-size:11px;color:#6b4b32">
                          寄件：${this.escapeHtml(m.senderName)} ｜ ${this.formatShortTime(m.createdAt)}
                        </span>
                      </div>
                      ${m.body ? `<div style="font-size:12.5px;color:#381e10;line-height:1.45">${this.escapeHtml(m.body)}</div>` : ''}
                      ${this.renderAttachmentDetailHtml(m.attachment)}
                      <div style="display:flex;justify-content:flex-end;gap:6px;margin-top:4px">
                        ${
                          !m.claimed
                            ? `<button class="btn-classic ${m.codGold > 0 ? 'btn-gold' : 'btn-jade'}" data-mail-claim="${this.escapeHtml(m.id)}" ${!canAffordCod ? 'disabled title="銀兩不足支付貨到付款"' : ''} style="padding:3px 11px;font-size:12px">${claimLabel}</button>`
                            : ''
                        }
                        ${
                          m.claimed || (m.gold === 0 && !m.attachment)
                            ? `<button class="btn-classic btn-crimson" data-mail-delete="${this.escapeHtml(m.id)}" style="padding:3px 10px;font-size:11.5px">🗑 刪除</button>`
                            : ''
                        }
                      </div>
                    </div>
                  `;
                })
                .join('');

        tabHtml = `
          <div class="parchment-box">
            <strong style="color:#9e2219;font-size:14px">📥 我的收件箱（顯示最新 30 封｜未領取 ${unread} 封）</strong>
            <div style="display:flex;flex-direction:column;gap:8px;margin-top:6px">
              ${listHtml}
            </div>
          </div>
        `;
      } else if (this.marketMailTab === 'send') {
        const recipients = this.collectRecipientCandidates(s);
        const recOpts =
          recipients.length > 0
            ? `<option value="">-- 從同圖／隊友／公會／排行榜快速選擇 --</option>` +
              recipients
                .map((r) => `<option value="${this.escapeHtml(r.uid)}">${this.escapeHtml(r.label)}</option>`)
                .join('')
            : `<option value="">（目前無快取名單，請請好友複製 UID 貼於下方）</option>`;

        tabHtml = `
          <form class="parchment-box" id="mail-send-form" style="gap:9px">
            <strong style="color:#9e2219;font-size:14.5px">✉ 寄送好友郵件（免費贈送或貨到付款）</strong>
            <div class="guild-form-grid">
              <label class="guild-field">
                <span>快速選擇收件人（同圖／隊友／公會／排行）</span>
                <select id="select-mail-recipient" class="guild-input">${recOpts}</select>
              </label>
              <label class="guild-field">
                <span>收件人 UID（可手動貼上好友 UID）</span>
                <input type="text" id="input-mail-uid" class="guild-input" required placeholder="貼上好友的 Firebase UID..." />
              </label>
            </div>
            <div class="guild-form-grid">
              <label class="guild-field">
                <span>附帶未穿戴裝備或礦石（完整保留強化與詞條）</span>
                <select id="select-mail-attachment" class="guild-input">
                  ${this.buildBagAttachmentOptionsHtml(s, true)}
                </select>
              </label>
              <label class="guild-field">
                <span>若附帶礦石，請輸入寄出數量</span>
                <input type="number" id="input-mail-ore-qty" class="guild-input" min="1" max="999" value="1" />
              </label>
            </div>
            <div class="guild-form-grid">
              <label class="guild-field">
                <span>附帶贈送銀兩（現有 ${s.gold}G；貨到付款時請填 0）</span>
                <input type="number" id="input-mail-gold" class="guild-input" min="0" max="${s.gold}" value="0" />
              </label>
              <label class="guild-field">
                <span>貨到付款收款金額（0 = 免費贈送；&gt;0 對方領取自動扣款回寄）</span>
                <input type="number" id="input-mail-cod" class="guild-input" min="0" max="9999999" value="0" />
              </label>
            </div>
            <label class="guild-field">
              <span>主旨（選填，留空將自動依附件命名）</span>
              <input type="text" id="input-mail-title" class="guild-input" maxlength="48" placeholder="例如：打到的神話弓送你！" />
            </label>
            <label class="guild-field">
              <span>附言（選填，最多 200 字）</span>
              <textarea id="input-mail-body" class="guild-textarea" rows="2" maxlength="200" placeholder="寫句話給好友..."></textarea>
            </label>
            <button type="submit" class="btn-classic btn-jade" style="height:40px;font-size:14px">📨 確認寄出郵件</button>
          </form>
        `;
      } else {
        // 全服拍賣行
        const mState = this.marketState;
        const myActiveCount = mState.listings.filter((l) => l.sellerUid === s.myUid).length;
        const cacheSec = MarketMailSystem.getMarketCacheRemainingSec();

        const filtered = mState.listings
          .filter((l) => {
            if (this.marketCategoryFilter !== 'all' && l.itemCategory !== this.marketCategoryFilter) {
              return false;
            }
            if (this.marketClassFilter !== 'all' && l.classFilter !== this.marketClassFilter) {
              return false;
            }
            return true;
          })
          .sort((a, b) => {
            if (this.marketSort === 'price_asc') return a.priceGold - b.priceGold;
            if (this.marketSort === 'price_desc') return b.priceGold - a.priceGold;
            return b.createdAt.localeCompare(a.createdAt);
          });

        const listingsHtml = mState.loading
          ? `<div style="text-align:center;padding:20px;font-weight:800;color:#6b4b32">⏳ 正在讀取全服拍賣商品...</div>`
          : mState.error
            ? `<div style="text-align:center;padding:16px;color:#b91c1c;font-weight:800">⚠ ${this.escapeHtml(mState.error)}</div>`
            : filtered.length === 0
              ? `<div style="text-align:center;padding:18px;color:#6b4b32;font-weight:700">⚖ 目前沒有符合條件的上架商品，快成為首位賣家吧！</div>`
              : filtered
                  .map((item) => {
                    const isMine = item.sellerUid === s.myUid;
                    const canBuy = !isMine && s.gold >= item.priceGold;
                    return `
                      <div class="craft-row" style="align-items:flex-start">
                        <div style="flex:1;min-width:200px">
                          ${this.renderAttachmentDetailHtml(item.attachment)}
                          <div style="font-size:11px;color:#6b4b32;margin-top:3px">
                            賣家：<strong>${this.escapeHtml(item.sellerName)}</strong>${isMine ? '（你的上架）' : ''} ｜ ${this.formatShortTime(item.createdAt)}
                          </div>
                        </div>
                        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:5px;flex-shrink:0">
                          <span class="market-price-tag">🪙 ${item.priceGold}G</span>
                          ${
                            isMine
                              ? `<button class="btn-classic btn-crimson" data-market-cancel="${this.escapeHtml(item.id)}" style="padding:4px 10px;font-size:12px">↩ 下架取回</button>`
                              : `<button class="btn-classic ${canBuy ? 'btn-jade' : 'btn-wood'}" data-market-buy="${this.escapeHtml(item.id)}" ${canBuy ? '' : 'disabled title="銀兩不足"'} style="padding:4px 11px;font-size:12px">💰 一口價購買</button>`
                          }
                        </div>
                      </div>
                    `;
                  })
                  .join('');

        tabHtml = `
          <form class="parchment-box" id="market-list-form" style="gap:7px">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">
              <strong style="color:#9e2219;font-size:14px">⬆ 上架寄賣（上架費 ${MARKET_LISTING_FEE}G｜成交扣 5% 稅後寄信發款）</strong>
              <span style="font-size:12px;font-weight:900;color:#1f4b87">目前在架：${myActiveCount} / ${MARKET_MAX_ACTIVE_PER_USER} 件</span>
            </div>
            <div class="guild-form-grid">
              <label class="guild-field">
                <span>選擇要上架的未穿戴裝備或礦石</span>
                <select id="select-market-item" class="guild-input">
                  ${this.buildBagAttachmentOptionsHtml(s, false)}
                </select>
              </label>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                <label class="guild-field">
                  <span>礦石數量</span>
                  <input type="number" id="input-market-ore-qty" class="guild-input" min="1" max="999" value="5" />
                </label>
                <label class="guild-field">
                  <span>一口價（銀兩 G）</span>
                  <input type="number" id="input-market-price" class="guild-input" min="1" max="9999999" required value="150" />
                </label>
              </div>
            </div>
            <button type="submit" class="btn-classic btn-gold" ${s.gold >= MARKET_LISTING_FEE && myActiveCount < MARKET_MAX_ACTIVE_PER_USER ? '' : 'disabled'} style="height:36px;font-size:13px">
              ⚖ 支付 ${MARKET_LISTING_FEE}G 上架費並寄賣
            </button>
          </form>

          <div class="parchment-box">
            <div class="market-filter-bar">
              <strong style="color:#9e2219;font-size:13.5px;margin-right:auto">⚖ 全服拍賣商品（${filtered.length} 件）</strong>
              <select id="filter-market-cat" class="market-select">
                <option value="all" ${this.marketCategoryFilter === 'all' ? 'selected' : ''}>全部分類</option>
                <option value="weapon" ${this.marketCategoryFilter === 'weapon' ? 'selected' : ''}>武器</option>
                <option value="gear" ${this.marketCategoryFilter === 'gear' ? 'selected' : ''}>防具／飾品</option>
                <option value="ore" ${this.marketCategoryFilter === 'ore' ? 'selected' : ''}>礦石</option>
              </select>
              <select id="filter-market-cls" class="market-select">
                <option value="all" ${this.marketClassFilter === 'all' ? 'selected' : ''}>全部職業</option>
                <option value="warrior" ${this.marketClassFilter === 'warrior' ? 'selected' : ''}>戰士</option>
                <option value="thief" ${this.marketClassFilter === 'thief' ? 'selected' : ''}>盜賊</option>
                <option value="archer" ${this.marketClassFilter === 'archer' ? 'selected' : ''}>弓箭手</option>
                <option value="wizard" ${this.marketClassFilter === 'wizard' ? 'selected' : ''}>法師</option>
                <option value="priest" ${this.marketClassFilter === 'priest' ? 'selected' : ''}>祭司</option>
              </select>
              <select id="filter-market-sort" class="market-select">
                <option value="newest" ${this.marketSort === 'newest' ? 'selected' : ''}>最新上架</option>
                <option value="price_asc" ${this.marketSort === 'price_asc' ? 'selected' : ''}>價格低 → 高</option>
                <option value="price_desc" ${this.marketSort === 'price_desc' ? 'selected' : ''}>價格高 → 低</option>
              </select>
              <button type="button" class="btn-classic btn-wood" id="btn-market-refresh" ${mState.loading ? 'disabled' : ''} style="padding:3px 10px;font-size:11.5px">
                🔄 重新整理${cacheSec > 0 ? `（快取 ${cacheSec}s）` : ''}
              </button>
            </div>
            <div style="display:flex;flex-direction:column;gap:7px;margin-top:6px">
              ${listingsHtml}
            </div>
          </div>
        `;
      }

      bodyHtml = `
        ${uidStripHtml}
        <div class="tab-row">
          <button class="btn-classic ${this.marketMailTab === 'inbox' ? 'btn-crimson' : 'btn-wood'}" data-mm-tab="inbox">
            📥 收件箱${unread > 0 ? ` (${unread})` : ''}
          </button>
          <button class="btn-classic ${this.marketMailTab === 'send' ? 'btn-crimson' : 'btn-wood'}" data-mm-tab="send">
            ✉ 寄送郵件
          </button>
          <button class="btn-classic ${this.marketMailTab === 'market' ? 'btn-crimson' : 'btn-wood'}" data-mm-tab="market">
            ⚖ 全服拍賣行
          </button>
        </div>
        ${tabHtml}
      `;
    }

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card" style="max-width:840px">
          <div class="scroll-modal-header" style="background:linear-gradient(180deg,#b45309,#7c2d12)">
            <h2>✉ 好友郵箱 ＆ 全服拍賣行（快捷鍵 M）</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            ${bodyHtml}
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.bindMarketMailEvents(s);
  }

  private parseAttachmentSpec(
    rawVal: string,
    oreQty: number,
  ):
    | { kind: 'none' }
    | { kind: 'weapon'; weaponUid: string }
    | { kind: 'gear'; gearId: GearId }
    | { kind: 'ore'; oreId: OreItemId; quantity: number } {
    if (!rawVal || rawVal === 'none') return { kind: 'none' };
    if (rawVal.startsWith('weapon:')) {
      return { kind: 'weapon', weaponUid: rawVal.slice('weapon:'.length) };
    }
    if (rawVal.startsWith('gear:')) {
      return { kind: 'gear', gearId: rawVal.slice('gear:'.length) as GearId };
    }
    if (rawVal.startsWith('ore:')) {
      return {
        kind: 'ore',
        oreId: rawVal.slice('ore:'.length) as OreItemId,
        quantity: Math.max(1, Math.min(999, Math.floor(oreQty) || 1)),
      };
    }
    return { kind: 'none' };
  }

  private bindMarketMailEvents(s: HudSnapshot): void {
    // 複製我的 UID
    this.container.querySelector('#btn-copy-my-uid')?.addEventListener('click', () => {
      if (!s.myUid) return;
      void navigator.clipboard?.writeText(s.myUid).then(
        () => EventBus.emit(GAME_EVENTS.TOAST, { text: '📋 已複製你的 UID！傳給好友即可互寄裝備！', color: '#86efac' }),
        () => EventBus.emit(GAME_EVENTS.TOAST, { text: `你的 UID：${s.myUid}`, color: '#fde68a' }),
      );
    });

    // 3 頁籤切換
    this.container.querySelectorAll<HTMLButtonElement>('[data-mm-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.marketMailTab = btn.dataset.mmTab as MarketMailTab;
        this.render(true);
        if (this.marketMailTab === 'market') {
          void this.loadMarketListings(false);
        }
      });
    });

    // 收件箱：領取／刪除
    this.container.querySelectorAll<HTMLButtonElement>('[data-mail-claim]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mailId = btn.dataset.mailClaim;
        if (mailId) EventBus.emit(GAME_EVENTS.ACTION_MAIL_CLAIM, { mailId });
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-mail-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mailId = btn.dataset.mailDelete;
        if (mailId) EventBus.emit(GAME_EVENTS.ACTION_MAIL_DELETE, { mailId });
      });
    });

    // 寄送郵件：下拉選收件人自動填入 UID
    const recSelect = this.container.querySelector('#select-mail-recipient') as HTMLSelectElement | null;
    const uidInput = this.container.querySelector('#input-mail-uid') as HTMLInputElement | null;
    recSelect?.addEventListener('change', () => {
      if (recSelect.value && uidInput) {
        uidInput.value = recSelect.value;
      }
    });

    this.container.querySelector('#mail-send-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const targetUid = (this.container.querySelector('#input-mail-uid') as HTMLInputElement | null)?.value ?? '';
      const rawAtt = (this.container.querySelector('#select-mail-attachment') as HTMLSelectElement | null)?.value ?? 'none';
      const oreQty = Number((this.container.querySelector('#input-mail-ore-qty') as HTMLInputElement | null)?.value || 1);
      const gold = Number((this.container.querySelector('#input-mail-gold') as HTMLInputElement | null)?.value || 0);
      const codGold = Number((this.container.querySelector('#input-mail-cod') as HTMLInputElement | null)?.value || 0);
      const title = (this.container.querySelector('#input-mail-title') as HTMLInputElement | null)?.value ?? '';
      const body = (this.container.querySelector('#input-mail-body') as HTMLTextAreaElement | null)?.value ?? '';

      EventBus.emit(GAME_EVENTS.ACTION_MAIL_SEND, {
        targetUid,
        title,
        body,
        gold,
        codGold,
        attachmentSpec: this.parseAttachmentSpec(rawAtt, oreQty),
      });
    });

    // 拍賣行：上架
    this.container.querySelector('#market-list-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const rawAtt = (this.container.querySelector('#select-market-item') as HTMLSelectElement | null)?.value ?? 'none';
      const oreQty = Number((this.container.querySelector('#input-market-ore-qty') as HTMLInputElement | null)?.value || 1);
      const priceGold = Number((this.container.querySelector('#input-market-price') as HTMLInputElement | null)?.value || 0);
      const spec = this.parseAttachmentSpec(rawAtt, oreQty);
      if (spec.kind === 'none') {
        EventBus.emit(GAME_EVENTS.TOAST, { text: '請先選擇 1 件未穿戴裝備或礦石再上架！', color: '#fca5a5' });
        return;
      }
      EventBus.emit(GAME_EVENTS.ACTION_MARKET_LIST, {
        priceGold,
        attachmentSpec: spec,
      });
      window.setTimeout(() => {
        if (this.activeModal === 'marketMail' && this.marketMailTab === 'market') {
          void this.loadMarketListings(true);
        }
      }, 650);
    });

    // 拍賣行：篩選／排序／刷新
    this.container.querySelector('#filter-market-cat')?.addEventListener('change', (e) => {
      this.marketCategoryFilter = (e.target as HTMLSelectElement).value as 'all' | MarketCategory;
      this.render(true);
    });
    this.container.querySelector('#filter-market-cls')?.addEventListener('change', (e) => {
      this.marketClassFilter = (e.target as HTMLSelectElement).value as 'all' | ClassId;
      this.render(true);
    });
    this.container.querySelector('#filter-market-sort')?.addEventListener('change', (e) => {
      this.marketSort = (e.target as HTMLSelectElement).value as MarketSortMode;
      this.render(true);
    });
    this.container.querySelector('#btn-market-refresh')?.addEventListener('click', () => {
      void this.loadMarketListings(true);
    });

    // 拍賣行：一口價購買／下架取回
    this.container.querySelectorAll<HTMLButtonElement>('[data-market-buy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const listingId = btn.dataset.marketBuy;
        if (listingId) {
          EventBus.emit(GAME_EVENTS.ACTION_MARKET_BUY, { listingId });
          window.setTimeout(() => {
            if (this.activeModal === 'marketMail' && this.marketMailTab === 'market') {
              void this.loadMarketListings(true);
            }
          }, 650);
        }
      });
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-market-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const listingId = btn.dataset.marketCancel;
        if (listingId) {
          EventBus.emit(GAME_EVENTS.ACTION_MARKET_CANCEL, { listingId });
          window.setTimeout(() => {
            if (this.activeModal === 'marketMail' && this.marketMailTab === 'market') {
              void this.loadMarketListings(true);
            }
          }, 650);
        }
      });
    });
  }

  // ==================== 第 9 階段：全服即時在線玩家名單彈窗 ====================

  private renderOnlinePlayers(s: HudSnapshot): void {
    const isOnline = s.multiplayer.online;
    const partyUids = new Set((s.party?.members ?? []).map((m) => m.uid));
    const partyFull = Boolean(s.party && s.party.members.length >= s.party.maxMembers);
    const canInvite = isOnline && (!s.party || !partyFull);
    const list = s.onlinePlayers;

    let bodyHtml = '';
    if (!isOnline) {
      bodyHtml = `
        <div class="parchment-box" style="text-align:center;padding:22px;line-height:1.85">
          <div style="font-size:26px;margin-bottom:4px">🛰</div>
          <strong style="font-size:15.5px;color:#9e2219">目前為離線模式（1 人）</strong>
          <div style="font-size:13px;color:#5c422c;margin-top:6px">
            返回主選單登入 Firebase 帳號後，即可即時查看全服在線玩家所在分流／魔塔層數，並一鍵邀請好友組隊集合！
          </div>
        </div>
      `;
    } else if (list.length === 0) {
      bodyHtml = `
        <div class="parchment-box" style="text-align:center;padding:20px;color:#6b4b32;font-weight:700">
          ⏳ 正在同步全服在線玩家名單...
        </div>
      `;
    } else {
      const rowsHtml = list
        .map((p) => {
          const isMe = p.uid === s.myUid;
          const isMate = !isMe && partyUids.has(p.uid);
          const sameMap = p.mapId === s.mapId && (p.mapId !== 'endless_tower' || isMate);
          const clsName = getDisplayClassName(p.classId, p.advancedClassId, Boolean(p.isAwakened));
          const gTagHtml = p.guildTag
            ? `<span class="inline-guild-tag" style="color:${p.guildColor || '#d97706'};border-color:${p.guildColor || '#d97706'}">[${this.escapeHtml(p.guildTag)}]</span>`
            : '';
          const awakenBadge = p.isAwakened
            ? `<span style="color:#d97706;font-weight:900" title="Lv.50 神話覺醒">✦</span>`
            : '';
          const locText =
            p.mapId === 'endless_tower' && p.towerFloor
              ? `🗼 無盡魔塔 第 ${p.towerFloor} 層`
              : p.mapId === 'endless_tower'
                ? `⚔ 試煉關卡：${this.escapeHtml(p.mapName || '試煉擂台')}`
                : `📍 ${this.escapeHtml(p.mapName || MAP_CONFIGS[p.mapId]?.shortName || p.mapId)}`;

          let actionHtml = '';
          if (isMe) {
            actionHtml = `<span style="font-size:11.5px;font-weight:900;color:#1e7d5d">（你自己）</span>`;
          } else if (isMate) {
            actionHtml = `<span class="guild-mode-pill open">🛡 同隊隊友</span>`;
          } else if (canInvite) {
            actionHtml = `<button class="btn-classic btn-jade" data-online-invite="${this.escapeHtml(p.uid)}" data-online-name="${this.escapeHtml(p.name)}" style="padding:4px 10px;font-size:12px">📨 邀請組隊</button>`;
          } else if (partyFull) {
            actionHtml = `<span style="font-size:11px;color:#6b4b32">小隊已滿 (4/4)</span>`;
          }

          return `
            <div class="craft-row" style="border-left:4px solid ${isMe ? '#f59e0b' : isMate ? '#10b981' : sameMap ? '#0ea5e9' : '#94a3b8'};padding:8px 10px">
              <div style="flex:1;min-width:190px">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  ${gTagHtml}
                  ${awakenBadge}<strong style="font-size:14.5px;color:#381e10">${this.escapeHtml(p.name)}</strong>
                  <span style="font-size:12px;font-weight:800;color:${p.isAwakened ? '#b91c1c' : '#1f4b87'}">Lv.${p.level} ${clsName}</span>
                  ${sameMap && !isMe ? `<span class="guild-mode-pill approval">同圖</span>` : ''}
                </div>
                <div style="font-size:12px;color:#5c422c;margin-top:3px">${locText}</div>
              </div>
              <div style="flex-shrink:0">${actionHtml}</div>
            </div>
          `;
        })
        .join('');

      bodyHtml = `
        <div class="parchment-box">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">
            <strong style="color:#065f46;font-size:14px">
              🟢 全服在線：${s.multiplayer.globalOnlineCount} 人 ｜ 本圖（${this.escapeHtml(s.mapName)}）：${s.multiplayer.playerCount} 人
            </strong>
            <span style="font-size:11.5px;color:#6b4b32">即時增量同步・斷線自動清除</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;margin-top:8px">
            ${rowsHtml}
          </div>
        </div>
      `;
    }

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="scroll-modal" id="modal-card" style="max-width:680px">
          <div class="scroll-modal-header" style="background:linear-gradient(180deg,#0f766e,#115e59)">
            <h2>🟢 全服即時在線玩家名單</h2>
            <button class="btn-classic btn-crimson" id="btn-modal-close">關閉</button>
          </div>
          <div class="scroll-modal-body">
            ${bodyHtml}
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelectorAll<HTMLButtonElement>('[data-online-invite]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetUid = btn.dataset.onlineInvite;
        const targetName = btn.dataset.onlineName ?? '玩家';
        if (targetUid) {
          EventBus.emit(GAME_EVENTS.ACTION_PARTY_INVITE, { targetUid, targetName });
        }
      });
    });
  }

  // ==================== 第 12 / 14 階段：Lv.30 二轉＆Lv.50 三轉神話覺醒殿堂 ====================

  private renderClassPromotion(s: HudSnapshot): void {
    const baseCls = CLASS_CONFIGS[s.classId];
    const branches = ADVANCED_CLASSES_BY_BASE[s.classId];
    const currentAdv = s.advancedClassId ? ADVANCED_CLASS_CONFIGS[s.advancedClassId] : null;
    const isAwakened = Boolean(currentAdv && s.isAwakened);
    const reachedLv = s.level >= ADVANCED_PROMOTE_LEVEL;
    const reachedAwakenLv = s.level >= AWAKEN_LEVEL;
    const canAffordAwaken = s.gold >= AWAKEN_COST;

    const awakenSectionHtml = currentAdv
      ? isAwakened
        ? `
          <div class="parchment-box" style="margin-bottom:12px;border:2px solid #dc2626;background:linear-gradient(135deg,rgba(254,243,199,0.96),rgba(254,226,226,0.92));box-shadow:0 0 14px rgba(245,158,11,0.35)">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">
              <strong style="font-size:16px;color:#b91c1c">🔥 三轉神話覺醒已完成 — ✦ ${currentAdv.awakenedName}（${currentAdv.awakenedRoleLabel}）</strong>
              <span class="guild-mode-pill open" style="background:linear-gradient(135deg,#b91c1c,#d97706);color:#fff;border:none">✦ 神話覺醒</span>
            </div>
            <div style="font-size:12.5px;color:#4b3320;line-height:1.6;margin-top:6px">
              <div><strong style="color:#92400e">✨ 全基礎屬性加成：</strong>STR / DEX / INT / CON 永久 <strong>+12%</strong></div>
              <div><strong style="color:#92400e">🔥 覺醒專屬進化：</strong>${currentAdv.awakenedPassiveDesc}</div>
              <div><strong style="color:#b91c1c">⚡ 覺醒奧義 [R]「${currentAdv.awakenedUltimateName}」：</strong>${currentAdv.awakenedUltimateDesc}</div>
              <div style="font-size:11.5px;color:#6b4b32;margin-top:4px">
                💡 提示：若於下方花費 ${ADVANCED_RESET_COST.toLocaleString()}G 切換另一二轉分支，<strong>將保留神話覺醒狀態</strong>並自動切換為對應的三轉覺醒職業與 3D 光翼／星陣外觀。
              </div>
            </div>
          </div>
        `
        : `
          <div class="parchment-box" style="margin-bottom:12px;border:2px solid #d97706;background:linear-gradient(135deg,rgba(255,251,235,0.98),rgba(254,215,170,0.68));box-shadow:0 0 14px rgba(217,119,6,0.28)">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">
              <strong style="font-size:16px;color:#b91c1c">🔥 神話覺醒（Lv.${AWAKEN_LEVEL} 三轉單線晉升）</strong>
              <span style="font-size:12px;font-weight:900;color:${reachedAwakenLv ? '#1e7d5d' : '#9e2219'}">
                ${reachedAwakenLv ? '✅ 已達覺醒等級' : `🔒 需達 Lv.${AWAKEN_LEVEL}（目前 Lv.${s.level}）`}
              </span>
            </div>
            <div style="margin-top:6px;font-size:13px;color:#381e10;line-height:1.6">
              <div>
                晉升路線：<strong>${currentAdv.name}</strong> →
                <strong style="font-size:15px;color:#b91c1c">✦ ${currentAdv.awakenedName}</strong>（${currentAdv.awakenedRoleLabel}）
              </div>
              <div style="background:rgba(185,28,28,0.08);border:1px solid rgba(185,28,28,0.25);border-radius:8px;padding:7px 9px;margin-top:6px;font-size:12.5px">
                <div><strong style="color:#92400e">✨ 全屬性昇華：</strong>全基礎屬性（STR / DEX / INT / CON）永久 <strong>+12%</strong></div>
                <div style="margin-top:2px"><strong style="color:#b91c1c">🔥 覺醒被動＆奧義進化 [R]「${currentAdv.awakenedUltimateName}」：</strong>${currentAdv.awakenedUltimateDesc}</div>
                <div style="margin-top:2px"><strong style="color:#92400e">👑 3D 覺醒外觀：</strong>保留現有二轉換裝，額外展開 <strong>${currentAdv.awakenedVisualStyle === 'wings' ? '半透明 3D 覺醒光翼' : '旋轉神聖覺醒光輪'}</strong> ＋ 雙層反向流金星陣 ＋ 武器上升星芒粒子（全圖玩家可見）。</div>
              </div>
            </div>
            <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
              <span style="font-size:12px;font-weight:800;color:#78350f">
                儀式費用：${AWAKEN_COST.toLocaleString()}G（完成後直接進化現有 [R] 奧義槽，不增加額外按鈕）
              </span>
              <button
                class="btn-classic btn-crimson"
                id="btn-awaken-class"
                ${reachedAwakenLv && canAffordAwaken ? '' : 'disabled'}
                style="padding:7px 16px;font-size:13.5px;font-weight:900;${reachedAwakenLv && canAffordAwaken ? 'box-shadow:0 0 12px rgba(239,68,68,0.55)' : 'opacity:0.55;cursor:not-allowed'}"
              >
                ${
                  !reachedAwakenLv
                    ? `🔒 需達 Lv.${AWAKEN_LEVEL} 覺醒`
                    : !canAffordAwaken
                      ? `💰 銀兩不足（需 ${AWAKEN_COST.toLocaleString()}G）`
                      : `🔥 進行神話覺醒【${currentAdv.awakenedName}】（${AWAKEN_COST.toLocaleString()}G）`
                }
              </button>
            </div>
          </div>
        `
      : '';

    const cardsHtml = branches
      .map((b, idx) => {
        const isCurrent = s.advancedClassId === b.id;
        const canAffordSwitch = s.gold >= ADVANCED_RESET_COST;
        const cdSec = Math.round(b.ultimateCooldownMs / 1000);

        let btnHtml = '';
        if (!reachedLv && !currentAdv) {
          btnHtml = `<button class="btn-classic" disabled style="width:100%;opacity:0.55;cursor:not-allowed">🔒 需達 Lv.${ADVANCED_PROMOTE_LEVEL} 解鎖（目前 Lv.${s.level}）</button>`;
        } else if (isCurrent) {
          btnHtml = `<button class="btn-classic btn-jade" disabled style="width:100%">✅ ${isAwakened ? `目前覺醒職業【${b.awakenedName}】` : '目前進階職業'}</button>`;
        } else if (currentAdv) {
          btnHtml = `<button class="btn-classic btn-gold" data-promote-id="${b.id}" ${canAffordSwitch ? '' : 'disabled'} style="width:100%;${canAffordSwitch ? '' : 'opacity:0.55'}">${
            isAwakened
              ? `🔄 切換為【${b.awakenedName}】（保留覺醒・${ADVANCED_RESET_COST.toLocaleString()}G）`
              : `🔄 切換為【${b.name}】（${ADVANCED_RESET_COST.toLocaleString()}G）`
          }</button>`;
        } else {
          btnHtml = `<button class="btn-classic btn-gold" data-promote-id="${b.id}" style="width:100%">✨ 立即晉升【${b.name}】</button>`;
        }

        return `
          <div class="parchment-box" style="flex:1;min-width:255px;border:2px solid ${isCurrent ? (isAwakened ? '#dc2626' : '#f59e0b') : b.accentHex};display:flex;flex-direction:column;gap:8px;position:relative">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
              <div>
                <div style="font-size:11px;font-weight:800;color:${b.accentHex}">分支 ${idx === 0 ? 'A' : 'B'} · ${b.roleLabel}</div>
                <div style="font-size:18px;font-weight:900;color:#381e10">${b.name}</div>
                <div style="font-size:11.5px;font-weight:800;color:#b91c1c">🔥 Lv.${AWAKEN_LEVEL} 三轉覺醒 → ✦ ${b.awakenedName}</div>
              </div>
              ${isCurrent ? `<span class="guild-mode-pill open">${isAwakened ? '✦ 覺醒中' : '使用中'}</span>` : ''}
            </div>

            <div style="background:rgba(56,30,16,0.06);border-radius:8px;padding:7px 9px;font-size:12.5px;line-height:1.55">
              <div style="font-weight:900;color:#92400e">🌟 專屬被動：${b.passiveTitle}</div>
              <div style="color:#4b3320;margin-top:2px">${b.passiveDesc}</div>
            </div>

            <div style="background:rgba(245,158,11,0.12);border:1px solid rgba(217,119,6,0.35);border-radius:8px;padding:7px 9px;font-size:12.5px;line-height:1.55;display:flex;align-items:flex-start;gap:9px">
              <div class="promo-ult-icon">${getSkillIconSvg(b.ultimateId)}</div>
              <div style="flex:1;min-width:0">
                <div style="font-weight:900;color:#b45309">⚡ 二轉奧義 [R]：${b.ultimateName}</div>
                <div style="font-size:11px;color:#78350f;margin:2px 0">耗魔 ${b.ultimateMpCost} MP ｜ 冷卻 ${cdSec} 秒</div>
                <div style="color:#4b3320">${b.ultimateDesc}</div>
              </div>
            </div>

            <div style="font-size:12px;color:#5c422c;line-height:1.5">
              <strong style="color:#381e10">👑 3D 專屬換裝：</strong>${b.visualSummary}
            </div>

            <div style="margin-top:auto;padding-top:4px">${btnHtml}</div>
          </div>
        `;
      })
      .join('');

    this.container.innerHTML = `
      <div class="modal-backdrop" id="modal-bg">
        <div class="modal-window" style="width:min(780px,95vw)">
          <div class="modal-header">
            <h3>✨ 職業晉升與神話覺醒殿堂 — 轉職導師 瑟蘭</h3>
            <button class="modal-close" id="btn-modal-close">✕</button>
          </div>
          <div class="modal-body scroll-modal-body" style="max-height:78vh;overflow-y:auto">
            <div class="parchment-box" style="margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
              <div style="font-size:13px;line-height:1.6">
                目前角色：<strong>${this.escapeHtml(s.characterName)}</strong> ·
                <strong style="color:#9e2219">${isAwakened ? '✦ ' : ''}${s.className}</strong>（基礎職業：${baseCls.name}）｜
                等級：<strong>Lv.${s.level}</strong> ｜ 銀兩：<strong>${s.gold.toLocaleString()}G</strong>
                <div style="font-size:12px;color:#5c422c;margin-top:2px">
                  ${
                    isAwakened && currentAdv
                      ? `你已完成三轉神話覺醒【${currentAdv.awakenedName}】！隨時可消耗 ${ADVANCED_RESET_COST.toLocaleString()}G 切換另一分支（保留覺醒狀態）。`
                      : currentAdv
                        ? `你已晉升為【${currentAdv.name}】，達 Lv.${AWAKEN_LEVEL} 可在下方進行三轉神話覺醒；隨時也可消耗 ${ADVANCED_RESET_COST.toLocaleString()}G 切換另一分支。`
                        : reachedLv
                          ? `你已達 Lv.${ADVANCED_PROMOTE_LEVEL} 二轉門檻！請選擇下方其中一條進階分支，首次轉職完全免費；達 Lv.${AWAKEN_LEVEL} 更可單線晉升三轉神話覺醒。`
                          : `達到 Lv.${ADVANCED_PROMOTE_LEVEL} 後即可免費選擇二轉分支，解鎖第 6 格專屬奧義（快捷鍵 R）；Lv.${AWAKEN_LEVEL} 可進一步完成三轉神話覺醒！`
                  }
                </div>
              </div>
              ${
                ENABLE_DEBUG_TOOLS && s.level < AWAKEN_LEVEL
                  ? `<button class="btn-classic btn-cobalt" id="btn-promo-debug-lv" style="font-size:12px;padding:5px 10px">⚡ 測試快速 +5 等</button>`
                  : ''
              }
            </div>

            ${awakenSectionHtml}

            <div style="display:flex;gap:12px;flex-wrap:wrap">${cardsHtml}</div>

            ${
              currentAdv
                ? `
                <div style="margin-top:12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding:8px 10px;border-top:1px solid rgba(92,66,44,0.2)">
                  <span style="font-size:12px;color:#6b4b32">想退回基礎職業造型再重新考慮？（註：重置二轉將同時重置覺醒狀態）</span>
                  <button class="btn-classic btn-crimson" id="btn-reset-adv-class" ${s.gold >= ADVANCED_RESET_COST ? '' : 'disabled'} style="font-size:12px;padding:5px 12px;${s.gold >= ADVANCED_RESET_COST ? '' : 'opacity:0.55'}">♻️ 重置二轉分支（${ADVANCED_RESET_COST.toLocaleString()}G）</button>
                </div>`
                : ''
            }
          </div>
        </div>
      </div>
    `;

    this.bindCommonClose();
    this.container.querySelector('#btn-awaken-class')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_AWAKEN_CLASS);
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-promote-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const advId = btn.dataset.promoteId;
        if (advId) {
          EventBus.emit(GAME_EVENTS.ACTION_PROMOTE_CLASS, { advancedClassId: advId });
        }
      });
    });
    this.container.querySelector('#btn-reset-adv-class')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_RESET_ADVANCED_CLASS);
    });
    this.container.querySelector('#btn-promo-debug-lv')?.addEventListener('click', () => {
      EventBus.emit(GAME_EVENTS.ACTION_DEBUG_LEVEL_UP);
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
