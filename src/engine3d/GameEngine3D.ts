import * as THREE from 'three';
import {
  ADVANCED_CLASS_CONFIGS,
  ADVANCED_PROMOTE_LEVEL,
  ADVANCED_RESET_COST,
  AWAKEN_COST,
  AWAKEN_LEVEL,
  CLASS_CONFIGS,
  getDisplayClassName,
  isAdvancedClassForBase,
} from '../config/classes';
import {
  computeCombatPower,
  ENABLE_DEBUG_TOOLS,
  getExpToNextLevel,
  getServerEventSettings,
  RECALL_COOLDOWN_MS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from '../config/gameConfig';
import {
  EQUIP_QUALITY_META,
  EQUIP_QUALITY_ORDER,
  GEAR_CONFIGS,
  getRandomTowerExclusiveGear,
  getSalvageReward,
  rollAffixesForTier,
  rollEquipQuality,
  rollTowerFloorQuality,
  SHOP_GEAR_LIST,
} from '../config/gear';
import { ITEM_CONFIGS } from '../config/items';
import { isInsideSafeZone, MAP_CONFIGS, TOWER_ARENA_CENTER } from '../config/mapConfig';
import { MONSTER_CONFIGS } from '../config/monsters';
import {
  getItemDisplayNameForPetReward,
  getPetBonuses,
  MOUNT_CONFIGS,
  PET_CONFIGS,
} from '../config/petsAndMounts';
import {
  computeTrialStars,
  rollTrialEquipmentReward,
  TRIAL_STAGE_MAP,
} from '../config/trials';
import {
  getClassWeaponForTier,
  getRandomTowerExclusiveWeapon,
  WEAPON_CONFIGS,
} from '../config/weapons';
import { LootDrop3D } from '../entities/LootDrop3D';
import { Monster3D } from '../entities/Monster3D';
import { Npc3D } from '../entities/Npc3D';
import { Pet3D } from '../entities/Pet3D';
import { Player3D } from '../entities/Player3D';
import { Portal3D } from '../entities/Portal3D';
import { Projectile3D, ProjectileHitRequest } from '../entities/Projectile3D';
import { RemotePlayer3D } from '../entities/RemotePlayer3D';
import { ResourceNode3D } from '../entities/ResourceNode3D';
import { AudioSystem } from '../systems/AudioSystem';
import { AuthSystem } from '../systems/AuthSystem';
import { AutoBattleSystem } from '../systems/AutoBattleSystem';
import { CraftingSystem } from '../systems/CraftingSystem';
import { EventBus, GAME_EVENTS } from '../systems/EventBus';
import { GUILD_CREATE_COST, GUILD_DONATE_CONFIGS, GuildSystem } from '../systems/GuildSystem';
import { LeaderboardSystem } from '../systems/LeaderboardSystem';
import { MARKET_LISTING_FEE, MarketMailSystem } from '../systems/MarketMailSystem';
import { MiningSystem } from '../systems/MiningSystem';
import { MultiplayerSystem } from '../systems/MultiplayerSystem';
import { LocalMemberProfile, PartySystem } from '../systems/PartySystem';
import { QuestSystem } from '../systems/QuestSystem';
import { createWeaponUid, SaveSystem } from '../systems/SaveSystem';
import { SharedStashSystem } from '../systems/SharedStashSystem';
import { ShopPotionKind, ShopSystem } from '../systems/ShopSystem';
import { SkillHitPayload, SkillSystem } from '../systems/SkillSystem';
import {
  AutoBattleSettings,
  BossHudSnapshot,
  ChatChannel,
  ClassId,
  EquipQuality,
  GearId,
  GuildDonateKind,
  GuildJoinMode,
  HudSnapshot,
  ItemId,
  MapId,
  MarketAttachment,
  MonsterId,
  MountId,
  NetworkDamageEvent,
  NetworkKillEvent,
  NetworkPlayerState,
  NetworkSupportEvent,
  NetworkVfxEvent,
  OreItemId,
  PartyTowerSession,
  PetId,
  ReforgeProposal,
  SaveData,
  StatKey,
  TowerHudSnapshot,
  TrialHudSnapshot,
  TrialId,
  TrialResultSummary,
  WeaponId,
  ZoneId,
} from '../types/game';
import { CameraController3D } from './CameraController3D';
import { clamp, getTerrainHeight, randomBetween, setActiveMap, WORLD_SCALE, wrapAngle } from './CoordUtils';
import { FloatingTextEvent, VfxManager3D } from './VfxManager3D';
import { WorldBuilder3D } from './WorldBuilder3D';

export interface ProjectedWorldEntities {
  camera: THREE.PerspectiveCamera;
  viewportWidth: number;
  viewportHeight: number;
  npcs: Npc3D[];
  portals: Portal3D[];
  monsters: Monster3D[];
  ores: ResourceNode3D[];
  player: Player3D | null;
  localPet?: Pet3D | null;
  remotePlayers: RemotePlayer3D[];
}

const RALLY_COOLDOWN_MS = 20000;

/**
 * Three.js 3D 主遊戲引擎（GameEngine3D）：
 * 支援 3 張獨立 3D 主題地圖無縫傳送（含完整 GPU 資源釋放）、世界傳送陣、回城捲軸、
 * 3 角色槽位自動存檔、無盡魔塔（單人與 4 人組隊共鬥）、以及 Firebase Realtime Database 即時多人組隊系統。
 */
export class GameEngine3D {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly cameraController: CameraController3D;
  public readonly worldBuilder: WorldBuilder3D;
  public readonly vfx: VfxManager3D;
  public readonly audio = new AudioSystem();
  public readonly multiplayer: MultiplayerSystem;
  public readonly partySystem: PartySystem;

  private player: Player3D | null = null;
  private localPet: Pet3D | null = null;
  private currentMapId: MapId = 'dawn_town';
  private npcs: Npc3D[] = [];
  private portals: Portal3D[] = [];
  private monsters: Monster3D[] = [];
  private resourceNodes: ResourceNode3D[] = [];
  private projectiles: Projectile3D[] = [];
  private lootDrops: LootDrop3D[] = [];
  private remotePlayersMap = new Map<string, RemotePlayer3D>();
  private rewardedKillKeys = new Set<string>();
  private pendingReforge: ReforgeProposal | null = null;
  private flameDragonFightStartMs: number | null = null;
  private towerRun: {
    active: boolean;
    floor: number;
    remainingMs: number;
    floorStartMs: number;
    monstersTotal: number;
    clearingCountdownMs: number | null;
    sessionClearedFloors: number;
    sessionDropsCount: number;
    isPartyCoop: boolean;
    partyId: string | null;
    partySize: number;
    sessionNonce: string | null;
    lastClearedNonce: string | null;
  } = {
    active: false,
    floor: 1,
    remainingMs: 90000,
    floorStartMs: 0,
    monstersTotal: 0,
    clearingCountdownMs: null,
    sessionClearedFloors: 0,
    sessionDropsCount: 0,
    isPartyCoop: false,
    partyId: null,
    partySize: 1,
    sessionNonce: null,
    lastClearedNonce: null,
  };
  private trialRun: {
    active: boolean;
    trialId: TrialId | null;
    remainingMs: number;
    startMs: number;
    monstersTotal: number;
    completed: boolean;
  } = {
    active: false,
    trialId: null,
    remainingMs: 120000,
    startMs: 0,
    monstersTotal: 0,
    completed: false,
  };
  private lastTrialResult: TrialResultSummary | null = null;

  private miningSystem = new MiningSystem();
  private skillSystem = new SkillSystem();

  private isPlaying = false;
  private isModalOpen = false;
  private isChatFocused = false;
  private currentZone: ZoneId = 'town';
  private nearbyNpc: Npc3D | null = null;
  private nearbyPortal: Portal3D | null = null;
  private nearbyNode: ResourceNode3D | null = null;
  private hudEmitTimerMs = 0;
  private autoSaveTimerMs = 0;
  private recallCooldownMs = 0;
  private rallyCooldownMs = 0;

  private comboCount = 0;
  private comboTimerMs = 0;
  private hitStopMs = 0;

  private keysDown = new Set<string>();
  private touchMove = { x: 0, y: 0 };
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  // 經典 RO／龍族風格：電腦滑鼠左鍵點地移動、點怪鎖定自動普攻、點 NPC／礦脈／傳送陣自動互動
  private clickMoveTarget: { x: number; y: number } | null = null;
  private lockedMonster: Monster3D | null = null;
  private pendingInteractTarget:
    | { kind: 'npc'; target: Npc3D }
    | { kind: 'portal'; target: Portal3D }
    | { kind: 'ore'; target: ResourceNode3D }
    | null = null;
  private autoMoveStuckMs = 0;
  private lastAutoMoveDist = Infinity;
  private lastHoverPickMs = 0;
  private hoverCursorMode: 'default' | 'attack' | 'interact' = 'default';
  private autoBattle = new AutoBattleSystem();
  private autoBattleHudTickMs = 0;

  private onFrameOverlay?: (data: ProjectedWorldEntities) => void;
  private onReturnMenu?: () => void;
  private onClearOverlay?: () => void;
  private animFrameId = 0;
  private lastTimestamp = 0;

  constructor(
    container: HTMLElement,
    callbacks: {
      onFloatingText: (evt: FloatingTextEvent) => void;
      onFrameOverlay: (data: ProjectedWorldEntities) => void;
      onReturnMenu: () => void;
      onClearOverlay?: () => void;
    },
  ) {
    this.onFrameOverlay = callbacks.onFrameOverlay;
    this.onReturnMenu = callbacks.onReturnMenu;
    this.onClearOverlay = callbacks.onClearOverlay;

    this.scene = new THREE.Scene();

    const vp = this.getViewportSize();
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(vp.width, vp.height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    container.appendChild(this.renderer.domElement);

    this.cameraController = new CameraController3D(vp.width / Math.max(1, vp.height));
    this.cameraController.attachToCanvas(this.renderer.domElement);

    this.worldBuilder = new WorldBuilder3D(this.scene);
    this.vfx = new VfxManager3D(this.scene, {
      onFloatingText: callbacks.onFloatingText,
      onCameraShake: (dur, intensity) => this.cameraController.shake(dur, intensity),
    });

    void SaveSystem.fetchServerEventSettingsOnce().then(() => {
      if (this.isPlaying) this.emitHudSnapshot();
    });

    this.multiplayer = new MultiplayerSystem({
      onRemotePlayersChange: (players) => this.syncRemotePlayers(players),
      onRemoteMonstersChange: (monsters) => this.applyRemoteMonsters(monsters),
      onDamageQueueEvent: (evt) => this.handleIncomingDamageQueue(evt),
      onKillEvent: (evt) => this.handleIncomingKillEvent(evt),
      onVfxEvent: (evt) => this.playRemoteSkillVfx(evt),
      onSupportEvent: (evt) => this.handleIncomingSupportEvent(evt),
      onChatMessages: (messages, latestNew) => {
        EventBus.emit(GAME_EVENTS.CHAT_MESSAGES, { messages, latestNew });
        if (latestNew && this.isPlaying && latestNew.mapId === this.currentMapId) {
          const targetKey =
            latestNew.uid === this.multiplayer.getMyUid() ? 'local' : latestNew.uid;
          EventBus.emit(GAME_EVENTS.SPEECH_BUBBLE, {
            targetKey,
            text: latestNew.text,
          });
        }
      },
      onStatusChange: () => {
        if (this.isPlaying) this.emitHudSnapshot();
      },
    });

    this.partySystem = new PartySystem({
      onPartyChange: (party) => {
        this.refreshRemotePartyBadges();
        if (this.towerRun.active && this.towerRun.isPartyCoop) {
          if (party) {
            this.multiplayer.setForcedHostUid(party.leaderUid);
            this.towerRun.partySize = Math.max(1, Object.keys(party.members).length);
          } else {
            this.multiplayer.setForcedHostUid(null);
          }
        }
        if (this.isPlaying) this.emitHudSnapshot();
      },
      onInviteChange: (invite) => {
        if (invite && this.isPlaying) {
          this.audio.playSfx('coin');
        }
        if (this.isPlaying) this.emitHudSnapshot();
      },
      onPartyChatMessages: (messages, latestNew) => {
        EventBus.emit(GAME_EVENTS.PARTY_CHAT_MESSAGES, { messages, latestNew });
        if (latestNew && this.isPlaying && latestNew.mapId === this.currentMapId) {
          const targetKey =
            latestNew.uid === this.multiplayer.getMyUid() ? 'local' : latestNew.uid;
          EventBus.emit(GAME_EVENTS.SPEECH_BUBBLE, {
            targetKey,
            text: `[隊] ${latestNew.text}`,
          });
        }
      },
      onTowerSessionUpdate: (session) => {
        this.handlePartyTowerSessionUpdate(session);
      },
      onNotice: (msg, color) => {
        if (this.isPlaying) this.emitToast(msg, color ?? '#34d399');
      },
    });

    GuildSystem.bindCallbacks({
      onGuildChange: (guild) => {
        if (this.player) {
          const aura = GuildSystem.getCurrentAura();
          this.player.setGuildAuraAndTag(
            aura.hpBonusPct,
            guild?.id ?? null,
            guild?.tag ?? null,
            guild?.color ?? null,
            guild?.name ?? null,
          );
          if (this.isPlaying) {
            const localNet = this.buildLocalNetworkState();
            if (localNet) {
              this.multiplayer.syncLocalPlayer(localNet, Date.now(), true);
            }
          }
          if (guild && this.isPlaying) {
            void GuildSystem.syncMemberProfile({
              name: this.player.state.characterName,
              classId: this.player.state.classId,
              level: this.player.state.level,
            });
          }
        }
        if (this.isPlaying) this.emitHudSnapshot();
      },
      onGuildChatMessages: (messages, latestNew) => {
        EventBus.emit(GAME_EVENTS.GUILD_CHAT_MESSAGES, { messages, latestNew });
        if (latestNew && this.isPlaying && latestNew.mapId === this.currentMapId) {
          const targetKey =
            latestNew.uid === this.multiplayer.getMyUid() ? 'local' : latestNew.uid;
          EventBus.emit(GAME_EVENTS.SPEECH_BUBBLE, {
            targetKey,
            text: `[公] ${latestNew.text}`,
          });
        }
      },
      onNotice: (msg, color) => {
        if (this.isPlaying) this.emitToast(msg, color ?? '#fbbf24');
      },
    });

    MarketMailSystem.bindCallbacks({
      onInboxChange: () => {
        if (this.isPlaying) this.emitHudSnapshot();
      },
      onNotice: (msg, color) => {
        if (this.isPlaying) {
          this.audio.playSfx('coin');
          this.emitToast(msg, color ?? '#fde047');
        }
      },
    });

    this.spawnMapStaticEntities('dawn_town');
    this.setupInputListeners();
    this.setupEventBusListeners();
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('orientationchange', this.handleResize);
    window.visualViewport?.addEventListener('resize', this.handleResize);
    window.addEventListener('beforeunload', this.handleBeforeUnload);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  private handleBeforeUnload = (): void => {
    if (this.isPlaying && this.player) {
      SaveSystem.writeSlot(this.player.state.slotId, this.player.exportSaveData());
    }
  };

  private handleVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden' && this.isPlaying && this.player) {
      SaveSystem.writeSlot(this.player.state.slotId, this.player.exportSaveData());
    }
  };

  private getViewportSize(): { width: number; height: number } {
    const vv = window.visualViewport;
    const width = Math.max(1, Math.round(vv?.width ?? window.innerWidth));
    const height = Math.max(1, Math.round(vv?.height ?? window.innerHeight));
    return { width, height };
  }

  startLoop(): void {
    this.lastTimestamp = performance.now();
    const tick = (now: number) => {
      this.animFrameId = requestAnimationFrame(tick);
      const dt = Math.min(50, Math.max(1, now - this.lastTimestamp));
      this.lastTimestamp = now;
      this.update(dt);
      this.renderer.render(this.scene, this.cameraController.camera);
    };
    this.animFrameId = requestAnimationFrame(tick);
  }

  startGame(saveData: SaveData): void {
    this.audio.unlock();
    this.unloadAllMapEntities(true);
    this.miningSystem.cancel();
    this.skillSystem.reset();
    this.vfx.clear();
    this.onClearOverlay?.();
    this.comboCount = 0;
    this.comboTimerMs = 0;
    this.autoSaveTimerMs = 0;
    this.recallCooldownMs = 0;
    this.rallyCooldownMs = 0;
    this.pendingReforge = null;
    this.flameDragonFightStartMs = null;
    this.towerRun.active = false;
    this.towerRun.clearingCountdownMs = null;
    this.towerRun.isPartyCoop = false;
    this.towerRun.partyId = null;
    this.towerRun.sessionNonce = null;
    this.towerRun.lastClearedNonce = null;
    this.trialRun.active = false;
    this.trialRun.trialId = null;
    this.trialRun.completed = false;
    this.lastTrialResult = null;

    const targetMap: MapId =
      saveData.mapId && saveData.mapId !== 'endless_tower' ? saveData.mapId : 'dawn_town';
    this.currentMapId = targetMap;
    setActiveMap(targetMap);
    this.worldBuilder.loadMap(targetMap);
    this.spawnMapStaticEntities(targetMap);
    this.spawnMapMonsters(targetMap);

    this.player = new Player3D(this.scene, this.vfx, saveData);
    const curGuild = GuildSystem.getGuild();
    if (curGuild) {
      this.player.setGuildAuraAndTag(
        GuildSystem.getCurrentAura().hpBonusPct,
        curGuild.id,
        curGuild.tag,
        curGuild.color,
        curGuild.name,
      );
      void GuildSystem.syncMemberProfile({
        name: this.player.state.characterName,
        classId: this.player.state.classId,
        level: this.player.state.level,
      });
    } else if (GuildSystem.canUseOnlineGuild()) {
      void GuildSystem.loadMyGuild(saveData.guildId);
    }

    this.isPlaying = true;
    this.isModalOpen = false;
    this.currentZone = isInsideSafeZone(this.player.x, this.player.y, targetMap) ? 'town' : 'wilderness';
    this.audio.setMap(targetMap);
    this.audio.setZone(this.currentZone);
    this.cameraController.setMenuOrbitMode(false);
    this.cameraController.yaw = 0;
    this.cameraController.targetYaw = 0;
    this.cameraController.snapToTarget(
      this.player.x * WORLD_SCALE,
      getTerrainHeight(this.player.x, this.player.y, targetMap),
      this.player.y * WORLD_SCALE,
    );

    this.syncLocalPet();
    this.joinCurrentMapRoom();
    this.emitHudSnapshot();
  }

  /**
   * 無縫切換 3D 主題地圖：
   * 1. 徹底釋放舊地圖實體、特效與 WorldBuilder mapRoot GPU 資源
   * 2. 載入目標地圖地形／氛圍／傳送陣／怪物／礦脈
   * 3. 移動玩家至出生點（或指定座標，如一鍵集合至隊長身邊）、切換音樂、切換 RTDB 房間並立即自動存檔
   */
  public teleportToMap(
    targetMapId: MapId,
    isRecall = false,
    customPos?: { x: number; y: number },
    customToast?: string,
  ): void {
    if (!this.player) return;
    const cfg = MAP_CONFIGS[targetMapId];
    if (!cfg) return;

    this.miningSystem.cancel();
    this.vfx.clear();
    this.onClearOverlay?.();
    this.unloadAllMapEntities(false);

    this.currentMapId = targetMapId;
    this.player.state.mapId = targetMapId;
    setActiveMap(targetMapId);

    this.worldBuilder.loadMap(targetMapId);
    this.spawnMapStaticEntities(targetMapId);
    this.spawnMapMonsters(targetMapId);

    const destX = customPos ? clamp(customPos.x, 80, WORLD_WIDTH - 80) : cfg.spawn.x;
    const destY = customPos ? clamp(customPos.y, 80, WORLD_HEIGHT - 80) : cfg.spawn.y;

    this.player.stopMovement();
    this.player.setPosition(destX, destY);
    this.player.model.syncTransform(this.player.x, this.player.y, this.player.facingAngle, 16);
    this.localPet?.teleportNear(this.player.x, this.player.y);

    this.currentZone = isInsideSafeZone(this.player.x, this.player.y, targetMapId) ? 'town' : 'wilderness';
    this.audio.setMap(targetMapId);
    this.audio.setZone(this.currentZone);
    this.audio.playSfx('portal');

    this.cameraController.snapToTarget(
      this.player.x * WORLD_SCALE,
      getTerrainHeight(this.player.x, this.player.y, targetMapId),
      this.player.y * WORLD_SCALE,
    );

    this.vfx.spawnHolyPillar(this.player.x, this.player.y, 55, 0x22d3ee, 720);
    this.vfx.spawnRingWave(this.player.x, this.player.y, 115, 0x67e8f9, 460);

    const warnHigh =
      this.player.state.level < cfg.recommendedMinLv
        ? `（⚠ 建議 Lv.${cfg.recommendedMinLv} 以上，請小心迎戰！）`
        : '';
    this.emitToast(
      customToast ??
        (isRecall
          ? `🌀 已使用回城捲軸返回「${cfg.name}」！`
          : `🌀 已傳送至「${cfg.name}」${warnHigh}`),
      this.player.state.level < cfg.recommendedMinLv ? '#fca5a5' : '#67e8f9',
    );

    this.joinCurrentMapRoom();
    this.saveProgressSilent(true);
    this.emitHudSnapshot();
  }

  stopToMenu(): void {
    if (this.player) {
      this.saveProgressSilent(false);
    }
    if (this.towerRun.active && this.towerRun.isPartyCoop && this.partySystem.isLeader()) {
      this.partySystem.endPartyTowerSession();
    }
    void this.partySystem.leaveParty(true);
    this.multiplayer.disconnectAll(true);
    this.unloadAllMapEntities(true);
    this.miningSystem.cancel();
    this.skillSystem.reset();
    this.vfx.clear();
    this.onClearOverlay?.();
    this.isPlaying = false;
    this.isModalOpen = false;
    this.isChatFocused = false;
    this.towerRun.active = false;
    this.towerRun.clearingCountdownMs = null;
    this.trialRun.active = false;
    this.trialRun.trialId = null;
    this.trialRun.completed = false;
    this.lastTrialResult = null;
    this.towerRun.isPartyCoop = false;
    this.towerRun.partyId = null;
    this.towerRun.sessionNonce = null;
    this.towerRun.lastClearedNonce = null;

    // 回到主選單固定渲染明亮的晨光鎮背景
    if (this.currentMapId !== 'dawn_town') {
      this.currentMapId = 'dawn_town';
      setActiveMap('dawn_town');
      this.worldBuilder.loadMap('dawn_town');
    }
    this.spawnMapStaticEntities('dawn_town');
    this.cameraController.setMenuOrbitMode(true);
    this.onReturnMenu?.();
  }

  private spawnMapStaticEntities(mapId: MapId): void {
    const cfg = MAP_CONFIGS[mapId];
    for (const placement of cfg.npcs) {
      this.npcs.push(new Npc3D(this.scene, placement));
    }
    for (const portal of cfg.portals) {
      this.portals.push(new Portal3D(this.scene, portal));
    }
    for (const ore of cfg.ores) {
      this.resourceNodes.push(new ResourceNode3D(this.scene, ore.id, ore.x, ore.y, ore.oreType));
    }
  }

  private spawnMapMonsters(mapId: MapId): void {
    const cfg = MAP_CONFIGS[mapId];
    for (let i = 0; i < cfg.monsters.length; i++) {
      const sp = cfg.monsters[i];
      this.monsters.push(
        new Monster3D(`${mapId}_m_${i}`, this.scene, this.vfx, sp.monsterId, sp.x, sp.y),
      );
    }
  }

  private clearRemotePlayers(): void {
    for (const rp of this.remotePlayersMap.values()) {
      rp.dispose();
    }
    this.remotePlayersMap.clear();
  }

  private unloadAllMapEntities(includePlayer: boolean): void {
    if (includePlayer && this.player) {
      if (this.localPet) {
        this.localPet.dispose();
        this.localPet = null;
      }
      this.player.dispose();
      this.player = null;
    }
    this.clearRemotePlayers();
    for (const n of this.npcs) n.dispose();
    this.npcs = [];
    for (const p of this.portals) p.dispose();
    this.portals = [];
    for (const r of this.resourceNodes) r.dispose();
    this.resourceNodes = [];
    for (const m of this.monsters) m.dispose();
    this.monsters = [];
    for (const pr of this.projectiles) pr.destroy();
    this.projectiles = [];
    for (const d of this.lootDrops) d.dispose();
    this.lootDrops = [];
    this.nearbyNpc = null;
    this.nearbyPortal = null;
    this.nearbyNode = null;
    this.clearClickActions(true);
    this.setCanvasCursor('default');
  }

  private syncLocalPet(): void {
    if (!this.player) {
      if (this.localPet) {
        this.localPet.dispose();
        this.localPet = null;
      }
      return;
    }
    const desiredId = this.player.state.equippedPetId ?? null;
    if (this.localPet && this.localPet.petId === desiredId) {
      this.localPet.teleportNear(this.player.x, this.player.y);
      return;
    }
    if (this.localPet) {
      this.localPet.dispose();
      this.localPet = null;
    }
    if (desiredId) {
      this.localPet = new Pet3D(this.scene, desiredId, this.player.x - 46, this.player.y + 32);
    }
  }

  private toggleLocalMount(forceState?: boolean): void {
    if (!this.player) return;
    const targetMounted = forceState !== undefined ? forceState : !this.player.isMounted();
    if (targetMounted) {
      if (this.towerRun.active || this.trialRun.active || this.currentMapId === 'endless_tower') {
        this.emitToast('試煉擂台與無盡魔塔內無法騎乘坐騎！', '#fca5a5');
        return;
      }
      if (!this.player.state.equippedMountId) {
        const unlocked = this.player.state.unlockedMounts ?? [];
        if (unlocked.length > 0) {
          this.player.state.equippedMountId = unlocked[0];
        } else {
          this.emitToast('尚未擁有坐騎！請至晨光鎮雜貨商「瑪莎」購買或通關試煉解鎖。', '#fde047');
          return;
        }
      }
      if (this.player.setMounted(true)) {
        const mCfg = MOUNT_CONFIGS[this.player.state.equippedMountId!];
        this.audio.playSfx('coin');
        this.vfx.spawnRingWave(this.player.x, this.player.y, 70, mCfg.trailHex, 320);
        this.emitToast(`${mCfg.icon} 已騎乘「${mCfg.name}」（移速 +${mCfg.speedBonusPct}%）`, '#fde047');
      }
    } else if (this.player.dismount()) {
      this.emitToast('已下馬。', '#cbd5e1');
    }
    if (this.multiplayer.isOnline()) {
      const localNet = this.buildLocalNetworkState();
      if (localNet) this.multiplayer.syncLocalPlayer(localNet, Date.now(), true);
    }
    this.emitHudSnapshot();
  }

  private grantPetUnlockOrDuplicate(petId: PetId): void {
    if (!this.player) return;
    const cfg = PET_CONFIGS[petId];
    if (!cfg) return;
    if (!this.player.state.unlockedPets) this.player.state.unlockedPets = [];
    if (this.player.state.unlockedPets.includes(petId)) {
      const rw = cfg.duplicateReward;
      this.player.addGold(rw.gold);
      this.player.addItem(rw.itemId, rw.itemQty);
      const oreName = getItemDisplayNameForPetReward(rw.itemId);
      this.emitToast(
        `${cfg.icon} 重複掉落「${cfg.name}」寵物蛋，自動轉化為 +${rw.gold}G 與 ${oreName} ×${rw.itemQty}！`,
        '#fde047',
      );
      return;
    }
    this.player.state.unlockedPets.push(petId);
    if (!this.player.state.equippedPetId) {
      this.player.state.equippedPetId = petId;
      this.player.recalculateDerivedStats();
      this.syncLocalPet();
    }
    this.audio.playSfx('dropMythic');
    this.vfx.spawnHolyPillar(this.player.x, this.player.y, 70, cfg.primaryHex, 850);
    this.emitToast(
      `🎉 獲得新寵物【${cfg.name}】（${cfg.summary}）！可於角色面板 (C) 切換出戰！`,
      cfg.accentColor,
    );
    this.saveProgressSilent(true);
  }

  private grantMountUnlock(mountId: MountId): void {
    if (!this.player) return;
    const cfg = MOUNT_CONFIGS[mountId];
    if (!cfg) return;
    if (!this.player.state.unlockedMounts) this.player.state.unlockedMounts = [];
    if (this.player.state.unlockedMounts.includes(mountId)) return;
    this.player.state.unlockedMounts.push(mountId);
    if (!this.player.state.equippedMountId) {
      this.player.state.equippedMountId = mountId;
    }
    this.audio.playSfx('dropMythic');
    this.emitToast(
      `🎉 解鎖新坐騎【${cfg.name}】（跑圖移速 +${cfg.speedBonusPct}%）！按 V 即可騎乘！`,
      cfg.accentColor,
    );
    this.saveProgressSilent(true);
  }

  private clearClickActions(clearLock = true): void {
    this.clickMoveTarget = null;
    this.pendingInteractTarget = null;
    this.autoMoveStuckMs = 0;
    this.lastAutoMoveDist = Infinity;
    if (clearLock) {
      this.lockedMonster = null;
      this.vfx.updateTargetLockRing(null, 0);
    }
  }

  private setCanvasCursor(mode: 'default' | 'attack' | 'interact'): void {
    if (this.hoverCursorMode === mode) return;
    this.hoverCursorMode = mode;
    const el = this.renderer.domElement;
    el.classList.toggle('cursor-attack', mode === 'attack');
    el.classList.toggle('cursor-interact', mode === 'interact');
  }

  private pickWorldTarget(
    clientX: number,
    clientY: number,
  ):
    | { kind: 'monster'; monster: Monster3D }
    | { kind: 'npc'; npc: Npc3D }
    | { kind: 'portal'; portal: Portal3D }
    | { kind: 'ore'; ore: ResourceNode3D }
    | { kind: 'ground'; x: number; y: number }
    | null {
    if (!this.player) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.cameraController.camera);

    // 先求地形平面交點（並依目標地形高度修正一次，斜坡地形更精準）
    const baseTerrainY = getTerrainHeight(this.player.x, this.player.y, this.currentMapId);
    this.groundPlane.constant = -baseTerrainY;
    const hitPoint = new THREE.Vector3();
    let hasGround = false;
    let groundX = this.player.x;
    let groundY = this.player.y;
    if (this.raycaster.ray.intersectPlane(this.groundPlane, hitPoint)) {
      groundX = hitPoint.x / WORLD_SCALE;
      groundY = hitPoint.z / WORLD_SCALE;
      const refinedY = getTerrainHeight(groundX, groundY, this.currentMapId);
      if (Math.abs(refinedY - baseTerrainY) > 0.08) {
        this.groundPlane.constant = -refinedY;
        if (this.raycaster.ray.intersectPlane(this.groundPlane, hitPoint)) {
          groundX = hitPoint.x / WORLD_SCALE;
          groundY = hitPoint.z / WORLD_SCALE;
        }
      }
      hasGround = true;
    }

    // 1. 優先 Raycast 存活中的怪物／Boss 3D 模型
    let bestMonster: Monster3D | null = null;
    let bestMonsterRayDist = Infinity;
    for (const m of this.monsters) {
      if (!m.isAlive()) continue;
      const hits = this.raycaster.intersectObject(m.model.group, true);
      if (hits.length > 0 && hits[0].distance < bestMonsterRayDist) {
        bestMonsterRayDist = hits[0].distance;
        bestMonster = m;
      }
    }
    if (bestMonster) {
      return { kind: 'monster', monster: bestMonster };
    }

    // 2. Raycast 城鎮 NPC、傳送陣與可採集礦脈
    type InterPick =
      | { kind: 'npc'; npc: Npc3D; dist: number }
      | { kind: 'portal'; portal: Portal3D; dist: number }
      | { kind: 'ore'; ore: ResourceNode3D; dist: number };
    let bestInter: InterPick | null = null;

    for (const npc of this.npcs) {
      const hits = this.raycaster.intersectObject(npc.model.group, true);
      if (hits.length > 0 && (!bestInter || hits[0].distance < bestInter.dist)) {
        bestInter = { kind: 'npc', npc, dist: hits[0].distance };
      }
    }
    for (const portal of this.portals) {
      const hits = this.raycaster.intersectObject(portal.group, true);
      if (hits.length > 0 && (!bestInter || hits[0].distance < bestInter.dist)) {
        bestInter = { kind: 'portal', portal, dist: hits[0].distance };
      }
    }
    for (const ore of this.resourceNodes) {
      if (!ore.isAvailable()) continue;
      const hits = this.raycaster.intersectObject(ore.group, true);
      if (hits.length > 0 && (!bestInter || hits[0].distance < bestInter.dist)) {
        bestInter = { kind: 'ore', ore, dist: hits[0].distance };
      }
    }
    if (bestInter) {
      if (bestInter.kind === 'npc') return { kind: 'npc', npc: bestInter.npc };
      if (bestInter.kind === 'portal') return { kind: 'portal', portal: bestInter.portal };
      return { kind: 'ore', ore: bestInter.ore };
    }

    if (!hasGround) return null;

    // 3. 寬鬆點選容錯：方便快速點到移動中的史萊姆／狼或細小物件
    let nearMonster: Monster3D | null = null;
    let nearMonsterDist = Infinity;
    for (const m of this.monsters) {
      if (!m.isAlive()) continue;
      const d = Math.hypot(m.x - groundX, m.y - groundY);
      const pickRad = Math.max(54, m.config.bodyRadius * 2.1);
      if (d <= pickRad && d < nearMonsterDist) {
        nearMonsterDist = d;
        nearMonster = m;
      }
    }
    if (nearMonster) return { kind: 'monster', monster: nearMonster };

    for (const npc of this.npcs) {
      if (Math.hypot(npc.x - groundX, npc.y - groundY) <= 58) {
        return { kind: 'npc', npc };
      }
    }
    for (const portal of this.portals) {
      if (Math.hypot(portal.x - groundX, portal.y - groundY) <= 68) {
        return { kind: 'portal', portal };
      }
    }
    for (const ore of this.resourceNodes) {
      if (ore.isAvailable() && Math.hypot(ore.x - groundX, ore.y - groundY) <= 56) {
        return { kind: 'ore', ore };
      }
    }

    // 4. 點擊地面 → 移動目標
    return {
      kind: 'ground',
      x: clamp(groundX, 65, WORLD_WIDTH - 65),
      y: clamp(groundY, 65, WORLD_HEIGHT - 65),
    };
  }

  public getCurrentSaveSnapshot(): SaveData | null {
    return this.player ? this.player.exportSaveData() : null;
  }

  private handleResize = (): void => {
    const vp = this.getViewportSize();
    this.renderer.setSize(vp.width, vp.height);
    this.cameraController.setAspect(vp.width / Math.max(1, vp.height));
  };

  private registerComboHit(isCrit = false): void {
    this.comboCount += 1;
    this.comboTimerMs = 3800;
    this.audio.playSfx(isCrit ? 'crit' : 'hit');
    if (isCrit) {
      this.hitStopMs = 32;
      this.cameraController.shake(90, 0.16);
      // 星辰裁決者覺醒被動：暴擊額外回復 8% 最大 MP
      if (this.player && this.player.getAdvancedClass() === 'sharpshooter' && this.player.isAwakened()) {
        const mpGain = Math.max(2, Math.round(this.player.derived.maxMp * 0.08));
        const before = this.player.state.mp;
        this.player.state.mp = Math.min(this.player.derived.maxMp, before + mpGain);
        if (this.player.state.mp > before) {
          this.vfx.spawnFloatingText(this.player.x, this.player.y, `+${mpGain} MP`, '#60a5fa', 13, 2.85);
        }
      }
    }
  }

  private setupInputListeners(): void {
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      if (!this.isPlaying) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      this.audio.unlock();
      const code = e.code;
      this.keysDown.add(code);

      if (e.repeat) return;

      if (code === 'KeyC') {
        EventBus.emit(GAME_EVENTS.TOGGLE_CHAR_PANEL);
        return;
      }
      if (code === 'KeyK') {
        EventBus.emit(GAME_EVENTS.TOGGLE_SKILL_TREE);
        return;
      }
      if (code === 'KeyL') {
        EventBus.emit(GAME_EVENTS.TOGGLE_QUEST_PANEL);
        return;
      }
      if (code === 'KeyP') {
        EventBus.emit(GAME_EVENTS.TOGGLE_PARTY_PANEL);
        return;
      }
      if (code === 'KeyG') {
        EventBus.emit(GAME_EVENTS.TOGGLE_GUILD_PANEL);
        return;
      }
      if (code === 'KeyM') {
        EventBus.emit(GAME_EVENTS.TOGGLE_MARKET_MAIL);
        return;
      }
      if (code === 'KeyH') {
        EventBus.emit(GAME_EVENTS.TOGGLE_PC_GUIDE);
        return;
      }
      if (code === 'Escape' && this.isModalOpen) {
        EventBus.emit(GAME_EVENTS.CLOSE_MODALS);
        return;
      }

      if (this.isModalOpen) return;

      if (code === 'KeyT') {
        this.handleRecallTown();
        return;
      }
      if (code === 'KeyB') {
        this.toggleAutoBattle();
        return;
      }
      if (code === 'KeyV') {
        this.toggleLocalMount();
        return;
      }
      if (code === 'KeyJ') this.performBasicAttack(this.getAutoAimAngle());
      else if (code === 'KeyR') this.castUltimate(this.getAutoAimAngle());
      else if (code === 'Digit1') this.castSkillSlot(0, this.getAutoAimAngle());
      else if (code === 'Digit2') this.castSkillSlot(1, this.getAutoAimAngle());
      else if (code === 'Digit3') this.castSkillSlot(2, this.getAutoAimAngle());
      else if (code === 'Digit4') this.castSkillSlot(3, this.getAutoAimAngle());
      else if (code === 'Digit5') this.castSkillSlot(4, this.getAutoAimAngle());
      else if (code === 'Digit6') this.handleUseHpPotion();
      else if (code === 'Digit7') this.handleUseMpPotion();
      else if (code === 'KeyF' || code === 'Space') {
        e.preventDefault();
        this.handleInteract();
      }
    });

    window.addEventListener('keyup', (e: KeyboardEvent) => {
      this.keysDown.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keysDown.clear();
    });

    // 電腦端經典《RO／龍族》風格滑鼠左鍵點控（自動排除 HTML UI 與手機觸控）
    this.renderer.domElement.addEventListener('pointerdown', (e: PointerEvent) => {
      this.audio.unlock();
      if (!this.isPlaying || this.isModalOpen || this.isChatFocused || !this.player) return;
      if (e.pointerType === 'touch') return;
      if (e.button !== 0) return;
      if (e.target !== this.renderer.domElement) return;

      const picked = this.pickWorldTarget(e.clientX, e.clientY);
      if (!picked) return;

      if (picked.kind === 'monster') {
        if (this.miningSystem.isMining()) this.miningSystem.cancel();
        this.clickMoveTarget = null;
        this.pendingInteractTarget = null;
        this.lockedMonster = picked.monster;
        this.autoMoveStuckMs = 0;
        this.lastAutoMoveDist = Infinity;
        this.vfx.updateTargetLockRing(
          {
            x: picked.monster.x,
            y: picked.monster.y,
            bodyRadius: picked.monster.config.bodyRadius,
          },
          0,
        );
        // 若目標已在射程內立即揮擊一次，反應零延遲
        const dist = Math.hypot(picked.monster.x - this.player.x, picked.monster.y - this.player.y);
        const effRange = Math.max(58, this.player.classConfig.attackRange + picked.monster.config.bodyRadius - 8);
        if (dist <= effRange) {
          this.player.stopMovement();
          const ang = Math.atan2(picked.monster.y - this.player.y, picked.monster.x - this.player.x);
          this.performBasicAttack(ang);
        }
        return;
      }

      if (picked.kind === 'npc') {
        if (this.miningSystem.isMining()) this.miningSystem.cancel();
        this.clearClickActions(true);
        const dist = Math.hypot(picked.npc.x - this.player.x, picked.npc.y - this.player.y);
        if (dist <= 105) {
          this.triggerInteractWithNpc(picked.npc);
        } else {
          this.pendingInteractTarget = { kind: 'npc', target: picked.npc };
          this.vfx.spawnClickMoveMarker(picked.npc.x, picked.npc.y);
        }
        return;
      }

      if (picked.kind === 'portal') {
        if (this.miningSystem.isMining()) this.miningSystem.cancel();
        this.clearClickActions(true);
        const dist = Math.hypot(picked.portal.x - this.player.x, picked.portal.y - this.player.y);
        if (dist <= 112) {
          this.triggerInteractWithPortal(picked.portal);
        } else {
          this.pendingInteractTarget = { kind: 'portal', target: picked.portal };
          this.vfx.spawnClickMoveMarker(picked.portal.x, picked.portal.y);
        }
        return;
      }

      if (picked.kind === 'ore') {
        this.clearClickActions(true);
        const dist = Math.hypot(picked.ore.x - this.player.x, picked.ore.y - this.player.y);
        if (dist <= 96) {
          this.triggerInteractWithOre(picked.ore);
        } else {
          if (this.miningSystem.isMining()) this.miningSystem.cancel();
          this.pendingInteractTarget = { kind: 'ore', target: picked.ore };
          this.vfx.spawnClickMoveMarker(picked.ore.x, picked.ore.y);
        }
        return;
      }

      // 點擊地面：播放 0.5 秒金色擴散光圈並自動移動過去
      if (this.miningSystem.isMining()) this.miningSystem.cancel();
      this.clearClickActions(true);
      this.clickMoveTarget = { x: picked.x, y: picked.y };
      this.autoBattle.notifyManualInput(1500);
      this.vfx.spawnClickMoveMarker(picked.x, picked.y);
    });

    // 電腦端滑鼠懸停回饋：移至怪物顯示劍游標、移至 NPC／礦脈／傳送陣顯示互動手掌游標
    this.renderer.domElement.addEventListener('pointermove', (e: PointerEvent) => {
      if (!this.isPlaying || this.isModalOpen || !this.player || e.pointerType === 'touch') {
        this.setCanvasCursor('default');
        return;
      }
      const now = performance.now();
      if (now - this.lastHoverPickMs < 55) return;
      this.lastHoverPickMs = now;

      const picked = this.pickWorldTarget(e.clientX, e.clientY);
      if (!picked || picked.kind === 'ground') {
        this.setCanvasCursor('default');
      } else if (picked.kind === 'monster') {
        this.setCanvasCursor('attack');
      } else {
        this.setCanvasCursor('interact');
      }
    });

    this.renderer.domElement.addEventListener('pointerleave', () => {
      this.setCanvasCursor('default');
    });
  }

  private notifyQuestReady(titles: string[]): void {
    for (const title of titles) {
      this.audio.playSfx('levelUp');
      this.emitToast(`✦ 委託任務「${title}」已完成！按 [L] 開啟任務面板領取獎勵！`, '#fde047');
    }
  }

  private setupEventBusListeners(): void {
    EventBus.on(GAME_EVENTS.UI_MODAL_STATE, (payload: unknown) => {
      const { open } = payload as { open: boolean };
      this.isModalOpen = open;
      if (open) {
        this.clearClickActions(true);
        this.setCanvasCursor('default');
        if (this.player) {
          this.player.stopMovement();
          this.miningSystem.cancel();
        }
      }
    });

    EventBus.on(GAME_EVENTS.TOUCH_MOVE, (payload: unknown) => {
      const { x, y } = payload as { x: number; y: number };
      this.touchMove.x = x;
      this.touchMove.y = y;
    });

    EventBus.on(GAME_EVENTS.TOUCH_BASIC_ATTACK, () => {
      if (this.isPlaying && !this.isModalOpen) this.performBasicAttack(this.getAutoAimAngle());
    });

    EventBus.on(GAME_EVENTS.TOUCH_INTERACT, () => {
      if (this.isPlaying && !this.isModalOpen) this.handleInteract();
    });

    EventBus.on(GAME_EVENTS.CAMERA_ROTATE_STEP, (payload: unknown) => {
      const { delta } = payload as { delta: number };
      if (this.isPlaying) this.cameraController.rotateBy(delta);
    });

    EventBus.on(GAME_EVENTS.CAMERA_ZOOM_STEP, (payload: unknown) => {
      const { delta } = payload as { delta: number };
      if (this.isPlaying) this.cameraController.zoomBy(delta);
    });

    EventBus.on(GAME_EVENTS.ACTION_TOGGLE_AUDIO, () => {
      const muted = this.audio.toggleMute();
      this.emitToast(muted ? '音效與背景音樂已靜音' : '已開啟奇幻音效與背景音樂 ♫', '#fde68a');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_CYCLE_DAYTIME, () => {
      const label = this.worldBuilder.cycleDayTime();
      this.emitToast(`光影時段切換為：${label}`, '#fef08a');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_CAST_SKILL_SLOT, (payload: unknown) => {
      const { slotIndex } = payload as { slotIndex: number };
      if (this.isPlaying && !this.isModalOpen) {
        this.castSkillSlot(slotIndex, this.getAutoAimAngle());
      }
    });

    EventBus.on(GAME_EVENTS.ACTION_UPGRADE_SKILL, (payload: unknown) => {
      if (!this.player) return;
      const { skillId } = payload as { skillId: string };
      const res = this.skillSystem.upgradeSkill(this.player, skillId);
      if (res.ok) {
        this.audio.playSfx('heal');
        this.saveProgressSilent();
      }
      this.emitToast(res.message, res.ok ? '#4ade80' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_ASSIGN_SKILL_SLOT, (payload: unknown) => {
      if (!this.player) return;
      const { skillId, slotIndex } = payload as { skillId: string; slotIndex: number };
      const res = this.skillSystem.assignSkillToSlot(this.player, skillId, slotIndex);
      if (res.ok) this.saveProgressSilent();
      this.emitToast(res.message, res.ok ? '#7dd3fc' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_DEBUG_LEVEL_UP, () => {
      if (!ENABLE_DEBUG_TOOLS || !this.player) return;
      const prevLevel = this.player.state.level;
      this.player.debugGrantLevels(5);
      this.player.addGold(300);
      this.onLocalPlayerLeveledUp(prevLevel, { saveImmediate: true });
      this.emitToast(
        `[DEV] 已提升至 Lv.${this.player.state.level}（+25 屬性點 / +5 SP / +300G / 補給紅藍水）`,
        '#e879f9',
      );
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_ALLOCATE_STAT, (payload: unknown) => {
      if (!this.player) return;
      const { stat } = payload as { stat: StatKey };
      if (this.player.allocateStat(stat)) {
        this.audio.playSfx('coin');
        this.saveProgressSilent();
        this.emitHudSnapshot();
      }
    });

    EventBus.on(GAME_EVENTS.ACTION_USE_HP_POTION, () => this.handleUseHpPotion());
    EventBus.on(GAME_EVENTS.ACTION_USE_MP_POTION, () => this.handleUseMpPotion());
    EventBus.on(GAME_EVENTS.ACTION_CAST_ULTIMATE, () => {
      if (!this.isPlaying || !this.player || this.isModalOpen) return;
      this.castUltimate(this.getAutoAimAngle());
    });

    EventBus.on(GAME_EVENTS.ACTION_PROMOTE_CLASS, (payload: unknown) => {
      if (!this.player) return;
      const { advancedClassId } = (payload ?? {}) as { advancedClassId?: string };
      if (!isAdvancedClassForBase(this.player.state.classId, advancedClassId)) {
        this.emitToast('無效的進階職業分支！', '#fca5a5');
        return;
      }
      if (this.player.state.level < ADVANCED_PROMOTE_LEVEL) {
        this.emitToast(`需要達 Lv.${ADVANCED_PROMOTE_LEVEL} 才能進行二轉！`, '#fca5a5');
        return;
      }
      if (this.player.state.advancedClassId === advancedClassId) {
        this.emitToast('你已經是該進階職業了！', '#fde68a');
        return;
      }
      const isSwitching = Boolean(this.player.state.advancedClassId);
      if (isSwitching) {
        if (this.player.state.gold < ADVANCED_RESET_COST) {
          this.emitToast(`切換分支需要 ${ADVANCED_RESET_COST.toLocaleString()}G！`, '#fca5a5');
          return;
        }
        this.player.state.gold -= ADVANCED_RESET_COST;
      }
      this.skillSystem.clearSummons();
      this.player.setAdvancedClass(advancedClassId);
      this.audio.playSfx('levelUp');
      const cfg = ADVANCED_CLASS_CONFIGS[advancedClassId];
      const awakenedNow = this.player.isAwakened();
      const displayJob = awakenedNow ? cfg.awakenedName : cfg.name;
      const displayUlt = awakenedNow ? cfg.awakenedUltimateName : cfg.ultimateName;
      this.emitToast(
        isSwitching
          ? `✨ 已消耗 ${ADVANCED_RESET_COST.toLocaleString()}G 轉職為【${displayJob}】！${awakenedNow ? '（保留神話覺醒狀態）' : ''}奧義「${displayUlt}」(R)`
          : `🎉 恭喜晉升為【${displayJob}】！解鎖第 6 格二轉奧義「${displayUlt}」(R)`,
        '#fde047',
      );
      if (this.multiplayer.isOnline()) {
        const localNet = this.buildLocalNetworkState();
        if (localNet) this.multiplayer.syncLocalPlayer(localNet, Date.now(), true);
      }
      this.saveProgressSilent(true);
      this.syncCombatPowerLeaderboard();
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_AWAKEN_CLASS, () => {
      if (!this.player) return;
      const advId = this.player.getAdvancedClass();
      if (!advId) {
        this.emitToast('請先完成 Lv.30 二轉職業晉升！', '#fca5a5');
        return;
      }
      if (this.player.isAwakened()) {
        this.emitToast('你已經完成 Lv.50 神話覺醒！', '#fde68a');
        return;
      }
      if (this.player.state.level < AWAKEN_LEVEL) {
        this.emitToast(`需要達 Lv.${AWAKEN_LEVEL} 才能進行三轉神話覺醒！`, '#fca5a5');
        return;
      }
      if (this.player.state.gold < AWAKEN_COST) {
        this.emitToast(`神話覺醒儀式需要 ${AWAKEN_COST.toLocaleString()}G！`, '#fca5a5');
        return;
      }
      this.player.state.gold -= AWAKEN_COST;
      this.player.setAwakened(true);
      const cfg = ADVANCED_CLASS_CONFIGS[advId];
      this.audio.playSfx('levelUp');
      this.vfx.playAwakeningEffect(this.player.x, this.player.y, cfg.awakenedName, true);
      this.multiplayer.pushLocalSystemMessage(
        `🔥 傳說降臨！【${this.player.state.characterName}】完成神話覺醒，晉升為【${cfg.awakenedName}】！`,
        this.currentMapId,
        MAP_CONFIGS[this.currentMapId].shortName,
      );
      if (this.multiplayer.isOnline()) {
        this.multiplayer.broadcastVfxEvent({
          skillId: 'mythic_awakening',
          x: Math.round(this.player.x),
          y: Math.round(this.player.y),
          angle: 0,
          color: cfg.awakenedColor,
          playerName: this.player.state.characterName,
          awakenedTitle: cfg.awakenedName,
        });
        const localNet = this.buildLocalNetworkState();
        if (localNet) this.multiplayer.syncLocalPlayer(localNet, Date.now(), true);
      }
      this.emitToast(
        `🔥 神話覺醒完成！晉升為【${cfg.awakenedName}】（全屬性 +12%・奧義進化為「${cfg.awakenedUltimateName}」）！`,
        '#fde047',
      );
      this.saveProgressSilent(true);
      this.syncCombatPowerLeaderboard();
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_RESET_ADVANCED_CLASS, () => {
      if (!this.player) return;
      if (!this.player.state.advancedClassId) {
        this.emitToast('你目前尚未二轉，無需重置分支。', '#fde68a');
        return;
      }
      if (this.player.state.gold < ADVANCED_RESET_COST) {
        this.emitToast(`重置分支需要 ${ADVANCED_RESET_COST.toLocaleString()}G！`, '#fca5a5');
        return;
      }
      this.player.state.gold -= ADVANCED_RESET_COST;
      this.skillSystem.clearSummons();
      this.player.setAdvancedClass(null);
      this.audio.playSfx('coin');
      this.emitToast(`已消耗 ${ADVANCED_RESET_COST.toLocaleString()}G 重置二轉分支，現在可重新選擇！`, '#93c5fd');
      this.saveProgressSilent(true);
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_EQUIP_WEAPON, (payload: unknown) => {
      if (!this.player) return;
      const { uid } = payload as { uid: string };
      const targetWp = this.player.state.inventory.weapons.find((w) => w.uid === uid);
      if (targetWp) {
        const wCfg = WEAPON_CONFIGS[targetWp.weaponId];
        const reqClass = wCfg.requiredClass ?? wCfg.classId;
        if (reqClass !== this.player.state.classId) {
          this.emitToast(
            `「${wCfg.name}」限定【${CLASS_CONFIGS[reqClass].name}】裝備！可存入帳號共用倉庫給其他角色。`,
            '#fca5a5',
          );
          return;
        }
      }
      if (this.player.equipWeapon(uid)) {
        this.audio.playSfx('craft');
        this.saveProgressSilent();
        this.syncCombatPowerLeaderboard();
        this.emitToast('已更換裝備武器！', '#93c5fd');
        this.emitHudSnapshot();
      }
    });

    EventBus.on(GAME_EVENTS.ACTION_BUY_POTION, (payload: unknown) => {
      if (!this.player) return;
      const { kind, qty } = payload as { kind: ShopPotionKind; qty?: number };
      const res = ShopSystem.buyPotion(this.player.state, kind, qty ?? 1);
      if (res.ok) {
        this.audio.playSfx('coin');
        this.saveProgressSilent(true);
      }
      this.emitToast(res.message, res.ok ? '#4ade80' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_BUY_GEAR, (payload: unknown) => {
      if (!this.player) return;
      const { gearId } = payload as { gearId: GearId };
      const res = ShopSystem.buyGear(this.player.state, gearId);
      if (res.ok) {
        this.player.recalculateDerivedStats();
        this.player.refreshGearVisuals();
        this.audio.playSfx('craft');
        this.vfx.spawnRingWave(this.player.x, this.player.y, 75, 0xfacc15, 360);
        this.saveProgressSilent(true);
      }
      this.emitToast(res.message, res.ok ? '#fde047' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_BUY_PET, (payload: unknown) => {
      if (!this.player) return;
      const { petId } = payload as { petId: PetId };
      const res = ShopSystem.buyPet(this.player.state, petId);
      if (res.ok) {
        this.player.recalculateDerivedStats();
        this.syncLocalPet();
        this.audio.playSfx('dropMythic');
        this.vfx.spawnRingWave(this.player.x, this.player.y, 75, 0x4ade80, 360);
        if (this.multiplayer.isOnline()) {
          const localNet = this.buildLocalNetworkState();
          if (localNet) this.multiplayer.syncLocalPlayer(localNet, Date.now(), true);
        }
        this.saveProgressSilent(true);
      }
      this.emitToast(res.message, res.ok ? '#4ade80' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_EQUIP_PET, (payload: unknown) => {
      if (!this.player) return;
      const { petId } = payload as { petId: PetId | null };
      const res = ShopSystem.equipPet(this.player.state, petId);
      if (res.ok) {
        this.player.recalculateDerivedStats();
        this.syncLocalPet();
        this.audio.playSfx('coin');
        if (this.multiplayer.isOnline()) {
          const localNet = this.buildLocalNetworkState();
          if (localNet) this.multiplayer.syncLocalPlayer(localNet, Date.now(), true);
        }
        this.saveProgressSilent(true);
      }
      this.emitToast(res.message, res.ok ? '#4ade80' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_BUY_MOUNT, (payload: unknown) => {
      if (!this.player) return;
      const { mountId } = payload as { mountId: MountId };
      const res = ShopSystem.buyMount(this.player.state, mountId);
      if (res.ok) {
        this.audio.playSfx('dropMythic');
        this.vfx.spawnRingWave(this.player.x, this.player.y, 85, 0xfacc15, 380);
        this.saveProgressSilent(true);
      }
      this.emitToast(res.message, res.ok ? '#fde047' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_EQUIP_MOUNT, (payload: unknown) => {
      if (!this.player) return;
      const { mountId } = payload as { mountId: MountId | null };
      const wasMounted = this.player.isMounted();
      const res = ShopSystem.equipMount(this.player.state, mountId);
      if (res.ok) {
        if (wasMounted) {
          this.player.setMounted(Boolean(mountId));
        }
        this.audio.playSfx('coin');
        if (this.multiplayer.isOnline()) {
          const localNet = this.buildLocalNetworkState();
          if (localNet) this.multiplayer.syncLocalPlayer(localNet, Date.now(), true);
        }
        this.saveProgressSilent(true);
      }
      this.emitToast(res.message, res.ok ? '#fde047' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_TOGGLE_MOUNT, () => {
      this.toggleLocalMount();
    });

    EventBus.on(GAME_EVENTS.ACTION_EQUIP_GEAR, (payload: unknown) => {
      if (!this.player) return;
      const { gearId } = payload as { gearId: GearId };
      const res = ShopSystem.equipGear(this.player.state, gearId);
      if (res.ok) {
        this.player.recalculateDerivedStats();
        this.player.refreshGearVisuals();
        this.audio.playSfx('coin');
        this.saveProgressSilent(true);
      }
      this.emitToast(res.message, res.ok ? '#93c5fd' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_CLAIM_QUEST, (payload: unknown) => {
      if (!this.player) return;
      const { questId } = payload as { questId: string };
      const res = QuestSystem.claimQuest(this.player.state, questId);
      if (res.ok) {
        this.player.addGold(res.rewardGold);
        const prevLevel = this.player.state.level;
        const leveled = this.player.addExp(res.rewardExp);
        if (res.rewardItems) {
          for (const [itemId, qty] of Object.entries(res.rewardItems)) {
            if (qty && qty > 0) this.player.addItem(itemId as ItemId, qty);
          }
        }
        if (leveled) {
          this.onLocalPlayerLeveledUp(prevLevel, { saveImmediate: true });
        } else {
          this.audio.playSfx('coin');
          this.saveProgressSilent(true);
        }
        this.vfx.spawnRingWave(this.player.x, this.player.y, 95, 0xfacc15, 420);
      }
      this.emitToast(res.message, res.ok ? '#fde047' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_CRAFT_WEAPON, (payload: unknown) => {
      if (!this.player) return;
      const { weaponId } = payload as { weaponId: WeaponId };
      const res = CraftingSystem.craftWeapon(this.player.state, weaponId);
      this.player.recalculateDerivedStats();
      this.player.redrawWeaponVisual();
      if (res.success) {
        this.audio.playSfx('craft');
        this.vfx.spawnBurstParticles(this.player.x, this.player.y, 0xf59e0b, 16, 100, 1.2);
        this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'smith_action', 1));
        this.saveProgressSilent(true);
      }
      this.emitToast(res.message, res.success ? '#4ade80' : '#fca5a5');
      if (res.smithingLeveledUp) {
        this.emitToast(
          `打鐵熟練度提升至 Lv.${this.player.state.professions.smithing.level}！`,
          '#fde047',
        );
      }
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_ENHANCE_WEAPON, () => {
      if (!this.player) return;
      const res = CraftingSystem.enhanceEquippedWeapon(this.player.state);
      this.player.recalculateDerivedStats();
      this.player.redrawWeaponVisual();
      this.audio.playSfx('craft');
      this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'smith_action', 1));
      this.saveProgressSilent(true);
      if (res.success) {
        this.vfx.spawnRingWave(this.player.x, this.player.y, 75, 0xfacc15, 340);
        this.vfx.spawnBurstParticles(this.player.x, this.player.y, 0xfacc15, 16, 95, 1.2);
      }
      this.emitToast(res.message, res.success ? '#fde047' : '#fca5a5');
      if (res.smithingLeveledUp) {
        this.emitToast(
          `打鐵熟練度提升至 Lv.${this.player.state.professions.smithing.level}！`,
          '#fde047',
        );
      }
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_REFORGE_ROLL, (payload: unknown) => {
      if (!this.player) return;
      const { targetKind, targetKey } = payload as {
        targetKind: 'weapon' | 'gear';
        targetKey: string;
      };
      const res = CraftingSystem.rollReforgePreview(this.player.state, targetKind, targetKey);
      if (res.success && res.proposal) {
        this.pendingReforge = res.proposal;
        this.audio.playSfx(res.proposal.upgradedQuality ? 'levelUp' : 'craft');
        this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'smith_action', 1));
        this.saveProgressSilent(true);
      }
      this.emitToast(res.message, res.success ? '#fde047' : '#fca5a5');
      if (res.smithingLeveledUp) {
        this.emitToast(
          `打鐵熟練度提升至 Lv.${this.player.state.professions.smithing.level}！`,
          '#fde047',
        );
      }
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_REFORGE_ACCEPT, () => {
      if (!this.player || !this.pendingReforge) return;
      const res = CraftingSystem.applyReforgeProposal(this.player.state, this.pendingReforge);
      this.pendingReforge = null;
      if (res.success) {
        this.player.recalculateDerivedStats();
        this.audio.playSfx('heal');
        this.vfx.spawnRingWave(this.player.x, this.player.y, 82, 0xfacc15, 360);
        this.saveProgressSilent(true);
        this.syncCombatPowerLeaderboard();
      }
      this.emitToast(res.message, res.success ? '#4ade80' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_REFORGE_DISCARD, () => {
      if (!this.pendingReforge) return;
      this.pendingReforge = null;
      this.emitToast('已放棄新洗鍊詞條，維持裝備原樣。', '#cbd5e1');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_SALVAGE_WEAPON, (payload: unknown) => {
      if (!this.player) return;
      const { uid } = payload as { uid: string };
      const res = CraftingSystem.salvageWeapon(this.player.state, uid);
      if (res.success) {
        this.audio.playSfx('coin');
        this.saveProgressSilent(true);
      }
      this.emitToast(res.message, res.success ? '#fde047' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_SALVAGE_GEAR, (payload: unknown) => {
      if (!this.player) return;
      const { gearId } = payload as { gearId: GearId };
      const res = CraftingSystem.salvageGear(this.player.state, gearId);
      if (res.success) {
        this.audio.playSfx('coin');
        this.saveProgressSilent(true);
      }
      this.emitToast(res.message, res.success ? '#fde047' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_SALVAGE_BLUE_AND_BELOW, () => {
      if (!this.player) return;
      const res = CraftingSystem.salvageBlueAndBelow(this.player.state);
      if (res.success) {
        this.audio.playSfx('coin');
        this.saveProgressSilent(true);
      }
      this.emitToast(res.message, res.success ? '#4ade80' : '#cbd5e1');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_STASH_DEPOSIT_WEAPON, (payload: unknown) => {
      if (!this.player) return;
      const { uid } = payload as { uid: string };
      if (uid === this.player.state.equippedWeaponUid) {
        this.emitToast('無法存入正在裝備中的武器！', '#fca5a5');
        return;
      }
      const idx = this.player.state.inventory.weapons.findIndex((w) => w.uid === uid);
      if (idx < 0) return;
      const wp = this.player.state.inventory.weapons[idx];
      const res = SharedStashSystem.depositWeapon(wp);
      if (res.ok) {
        this.player.state.inventory.weapons.splice(idx, 1);
        this.audio.playSfx('coin');
        this.saveProgressSilent(true);
      }
      this.emitToast(res.message, res.ok ? '#38bdf8' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_STASH_DEPOSIT_GEAR, (payload: unknown) => {
      if (!this.player) return;
      const { gearId } = payload as { gearId: GearId };
      const cfg = GEAR_CONFIGS[gearId];
      if (!cfg) return;
      if (this.player.state.equippedGear[cfg.slot] === gearId) {
        this.emitToast('請先換下裝備中的防具／飾品再存入倉庫！', '#fca5a5');
        return;
      }
      const idx = this.player.state.ownedGear.indexOf(gearId);
      if (idx < 0) return;
      const roll = this.player.state.gearRolls[gearId] ?? { quality: 'common' as EquipQuality, affixes: [] };
      const res = SharedStashSystem.depositGear(gearId, roll);
      if (res.ok) {
        this.player.state.ownedGear.splice(idx, 1);
        delete this.player.state.gearRolls[gearId];
        this.audio.playSfx('coin');
        this.saveProgressSilent(true);
      }
      this.emitToast(res.message, res.ok ? '#38bdf8' : '#fca5a5');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_STASH_WITHDRAW, (payload: unknown) => {
      if (!this.player) return;
      const { stashId } = payload as { stashId: string };
      const item = SharedStashSystem.takeItem(stashId);
      if (!item) {
        this.emitToast('倉庫中找不到該裝備。', '#fca5a5');
        return;
      }
      if (item.kind === 'weapon') {
        this.player.state.inventory.weapons.push(item.weapon);
        const cfg = WEAPON_CONFIGS[item.weapon.weaponId];
        this.audio.playSfx('coin');
        this.emitToast(`📦 已取出武器「${cfg.name}」至角色行囊！`, '#4ade80');
      } else {
        const cfg = GEAR_CONFIGS[item.gearId];
        if (!this.player.state.ownedGear.includes(item.gearId)) {
          this.player.state.ownedGear.push(item.gearId);
          this.player.state.gearRolls[item.gearId] = item.roll;
        } else {
          // 若角色已擁有同名防具，直接覆蓋為倉庫取出之品質詞條
          this.player.state.gearRolls[item.gearId] = item.roll;
          this.player.recalculateDerivedStats();
        }
        this.audio.playSfx('coin');
        this.emitToast(`📦 已取出防具「${cfg.name}」至角色行囊！`, '#4ade80');
      }
      this.saveProgressSilent(true);
      this.syncCombatPowerLeaderboard();
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_START_TOWER, (payload: unknown) => {
      if (!this.player) return;
      const { startFloor } = (payload as { startFloor?: number }) ?? {};
      EventBus.emit(GAME_EVENTS.CLOSE_MODALS);
      this.startTowerRun(startFloor ?? 1, null);
    });

    EventBus.on(GAME_EVENTS.ACTION_START_PARTY_TOWER, (payload: unknown) => {
      if (!this.player) return;
      const { startFloor } = (payload as { startFloor?: number }) ?? {};
      if (!this.partySystem.isInParty()) {
        this.emitToast('你目前尚未加入小隊，請先建立或加入小隊！', '#fca5a5');
        return;
      }
      if (!this.partySystem.isLeader()) {
        this.emitToast('僅小隊隊長可發起「全隊挑戰」無盡魔塔！', '#fca5a5');
        return;
      }
      const maxUnlocked = Math.min(
        46,
        Math.max(1, Math.floor(this.player.state.highestTowerFloor / 5) * 5 + 1),
      );
      const floor = Math.max(1, Math.min(maxUnlocked, Math.floor(startFloor ?? 1)));
      EventBus.emit(GAME_EVENTS.CLOSE_MODALS);
      void this.partySystem.startPartyTowerSession(floor).then((res) => {
        if (!res.ok || !res.session) {
          this.emitToast(res.message, '#fca5a5');
          return;
        }
        this.startTowerRun(floor, res.session);
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_RETREAT_TOWER, () => {
      if (!this.player) return;
      if (this.trialRun.active) {
        this.exitTrialToTown('retreat');
        return;
      }
      if (!this.towerRun.active) return;
      this.retreatFromTower('retreat');
    });

    EventBus.on(GAME_EVENTS.ACTION_START_TRIAL, (payload: unknown) => {
      if (!this.player) return;
      const { trialId } = (payload as { trialId?: TrialId }) ?? {};
      if (!trialId || !(trialId in TRIAL_STAGE_MAP)) return;
      EventBus.emit(GAME_EVENTS.CLOSE_MODALS);
      this.startTrialStage(trialId);
    });

    EventBus.on(GAME_EVENTS.ACTION_EXIT_TRIAL, () => {
      if (!this.player) return;
      EventBus.emit(GAME_EVENTS.CLOSE_MODALS);
      this.exitTrialToTown('retreat');
    });

    EventBus.on(GAME_EVENTS.ACTION_PARTY_CREATE, () => {
      const prof = this.buildLocalPartyProfile();
      if (!prof) return;
      void this.partySystem.createParty(prof).then((res) => {
        if (res.ok) this.audio.playSfx('heal');
        this.emitToast(res.message, res.ok ? '#34d399' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_PARTY_JOIN_CODE, (payload: unknown) => {
      const prof = this.buildLocalPartyProfile();
      if (!prof) return;
      const { code } = (payload as { code?: string }) ?? {};
      void this.partySystem.joinByCode(code ?? '', prof).then((res) => {
        if (res.ok) this.audio.playSfx('heal');
        this.emitToast(res.message, res.ok ? '#34d399' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_PARTY_INVITE, (payload: unknown) => {
      const prof = this.buildLocalPartyProfile();
      if (!prof) return;
      const { targetUid, targetName } = (payload as { targetUid: string; targetName: string }) ?? {};
      void this.partySystem.sendInvite(targetUid, targetName, prof).then((res) => {
        if (res.ok) this.audio.playSfx('coin');
        this.emitToast(res.message, res.ok ? '#67e8f9' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_PARTY_ACCEPT_INVITE, () => {
      const prof = this.buildLocalPartyProfile();
      if (!prof) return;
      void this.partySystem.acceptIncomingInvite(prof).then((res) => {
        if (res.ok) this.audio.playSfx('heal');
        this.emitToast(res.message, res.ok ? '#34d399' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_PARTY_DECLINE_INVITE, () => {
      this.partySystem.declineIncomingInvite();
      this.emitToast('已拒絕組隊邀請。', '#cbd5e1');
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.ACTION_PARTY_LEAVE, () => {
      if (this.towerRun.active && this.towerRun.isPartyCoop && this.partySystem.isLeader()) {
        this.partySystem.endPartyTowerSession();
      }
      void this.partySystem.leaveParty(false).then(() => {
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_PARTY_KICK, (payload: unknown) => {
      const { targetUid } = (payload as { targetUid: string }) ?? {};
      void this.partySystem.kickMember(targetUid).then((res) => {
        this.emitToast(res.message, res.ok ? '#fde047' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_PARTY_TRANSFER_LEADER, (payload: unknown) => {
      const { targetUid } = (payload as { targetUid: string }) ?? {};
      void this.partySystem.transferLeader(targetUid).then((res) => {
        if (res.ok) this.audio.playSfx('coin');
        this.emitToast(res.message, res.ok ? '#fde047' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_PARTY_RALLY_TO_LEADER, () => {
      this.handleRallyToLeader();
    });

    // ==================== Phase 7: 公會系統事件處理 ====================
    EventBus.on(GAME_EVENTS.ACTION_GUILD_CREATE, (payload: unknown) => {
      if (!this.player) return;
      const { name, tag, color, notice, joinMode } = (payload as {
        name: string;
        tag: string;
        color: string;
        notice: string;
        joinMode?: GuildJoinMode;
      }) ?? {};
      if (this.player.state.gold < GUILD_CREATE_COST) {
        this.emitToast(`建立公會需要 ${GUILD_CREATE_COST}G，目前銀兩不足！`, '#fca5a5');
        return;
      }
      const actor = {
        name: this.player.state.characterName,
        classId: this.player.state.classId,
        level: this.player.state.level,
      };
      void GuildSystem.createGuild({ name, tag, color, notice, joinMode }, actor).then((res) => {
        if (res.ok && this.player) {
          this.player.state.gold = Math.max(0, this.player.state.gold - GUILD_CREATE_COST);
          this.audio.playSfx('levelUp');
          this.saveProgressSilent(true);
        }
        this.emitToast(res.message, res.ok ? '#fde047' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_GUILD_JOIN, (payload: unknown) => {
      if (!this.player) return;
      const { guildId } = (payload as { guildId: string }) ?? {};
      const actor = {
        name: this.player.state.characterName,
        classId: this.player.state.classId,
        level: this.player.state.level,
      };
      void GuildSystem.joinOrApplyGuild(guildId, actor).then((res) => {
        if (res.ok) {
          this.audio.playSfx(res.joined ? 'levelUp' : 'coin');
          if (res.joined) this.saveProgressSilent(true);
        }
        this.emitToast(res.message, res.ok ? '#86efac' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_GUILD_REVIEW_REQUEST, (payload: unknown) => {
      const { targetUid, approve } = (payload as { targetUid: string; approve: boolean }) ?? {};
      void GuildSystem.reviewJoinRequest(targetUid, Boolean(approve)).then((res) => {
        if (res.ok) this.audio.playSfx('coin');
        this.emitToast(res.message, res.ok ? '#86efac' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_GUILD_UPDATE_SETTINGS, (payload: unknown) => {
      const patch = (payload as {
        notice?: string;
        joinMode?: GuildJoinMode;
        allowMemberTakeRare?: boolean;
      }) ?? {};
      void GuildSystem.updateSettings(patch).then((res) => {
        if (res.ok) this.audio.playSfx('coin');
        this.emitToast(res.message, res.ok ? '#fde68a' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_GUILD_SET_ROLE, (payload: unknown) => {
      const { targetUid, role } = (payload as { targetUid: string; role: 'officer' | 'member' }) ?? {};
      void GuildSystem.setMemberRole(targetUid, role).then((res) => {
        if (res.ok) this.audio.playSfx('coin');
        this.emitToast(res.message, res.ok ? '#fde047' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_GUILD_TRANSFER_LEADER, (payload: unknown) => {
      const { targetUid } = (payload as { targetUid: string }) ?? {};
      void GuildSystem.transferLeadership(targetUid).then((res) => {
        if (res.ok) this.audio.playSfx('coin');
        this.emitToast(res.message, res.ok ? '#fde047' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_GUILD_KICK, (payload: unknown) => {
      const { targetUid } = (payload as { targetUid: string }) ?? {};
      void GuildSystem.kickMember(targetUid).then((res) => {
        this.emitToast(res.message, res.ok ? '#fbbf24' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_GUILD_LEAVE, () => {
      void GuildSystem.leaveGuild().then((res) => {
        if (res.ok) this.saveProgressSilent(true);
        this.emitToast(res.message, res.ok ? '#cbd5e1' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_GUILD_DISBAND, () => {
      void GuildSystem.disbandGuild().then((res) => {
        if (res.ok) this.saveProgressSilent(true);
        this.emitToast(res.message, res.ok ? '#fca5a5' : '#f87171');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_GUILD_DONATE, (payload: unknown) => {
      if (!this.player) return;
      const { kind } = (payload as { kind: GuildDonateKind }) ?? {};
      const cfg = GUILD_DONATE_CONFIGS[kind];
      if (!cfg) return;
      if (cfg.goldCost > 0 && this.player.state.gold < cfg.goldCost) {
        this.emitToast(`銀兩不足（需要 ${cfg.goldCost}G）！`, '#fca5a5');
        return;
      }
      if (cfg.oreId && cfg.oreQty) {
        const owned = this.player.state.inventory.items[cfg.oreId] ?? 0;
        if (owned < cfg.oreQty) {
          this.emitToast(`${ITEM_CONFIGS[cfg.oreId].name} 不足（需要 ×${cfg.oreQty}）！`, '#fca5a5');
          return;
        }
      }
      const actorName = this.player.state.characterName;
      void GuildSystem.donate(kind, actorName).then((res) => {
        if (res.ok && this.player) {
          if (cfg.goldCost > 0) {
            this.player.state.gold = Math.max(0, this.player.state.gold - cfg.goldCost);
          }
          if (cfg.oreId && cfg.oreQty) {
            this.player.state.inventory.items[cfg.oreId] = Math.max(
              0,
              (this.player.state.inventory.items[cfg.oreId] ?? 0) - cfg.oreQty,
            );
          }
          this.audio.playSfx(res.leveledUp ? 'levelUp' : 'coin');
          this.saveProgressSilent(true);
        }
        this.emitToast(res.message, res.ok ? '#fde047' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_GUILD_VAULT_DEPOSIT_WEAPON, (payload: unknown) => {
      if (!this.player) return;
      const { weaponUid } = (payload as { weaponUid: string }) ?? {};
      if (weaponUid === this.player.state.equippedWeaponUid) {
        this.emitToast('穿戴中的武器無法存入公會倉庫，請先切換其他武器！', '#fca5a5');
        return;
      }
      const weapon = this.player.state.inventory.weapons.find((w) => w.uid === weaponUid);
      if (!weapon) {
        this.emitToast('找不到該把武器。', '#fca5a5');
        return;
      }
      const actorName = this.player.state.characterName;
      void GuildSystem.depositWeaponToVault(weapon, actorName).then((res) => {
        if (res.ok && this.player) {
          const idx = this.player.state.inventory.weapons.findIndex((w) => w.uid === weaponUid);
          if (idx >= 0) this.player.state.inventory.weapons.splice(idx, 1);
          this.audio.playSfx('coin');
          this.saveProgressSilent(true);
        }
        this.emitToast(res.message, res.ok ? '#86efac' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_GUILD_VAULT_DEPOSIT_GEAR, (payload: unknown) => {
      if (!this.player) return;
      const { gearId } = (payload as { gearId: GearId }) ?? {};
      const equipped = Object.values(this.player.state.equippedGear).includes(gearId);
      if (equipped) {
        this.emitToast('穿戴中的防具／飾品無法存入公會倉庫，請先卸下或替換！', '#fca5a5');
        return;
      }
      if (!this.player.state.ownedGear.includes(gearId)) {
        this.emitToast('背包中沒有該件防具。', '#fca5a5');
        return;
      }
      const roll = this.player.state.gearRolls[gearId] ?? { quality: 'common', affixes: [] };
      const actorName = this.player.state.characterName;
      void GuildSystem.depositGearToVault(gearId, roll, actorName).then((res) => {
        if (res.ok && this.player) {
          this.player.state.ownedGear = this.player.state.ownedGear.filter((g) => g !== gearId);
          delete this.player.state.gearRolls[gearId];
          this.audio.playSfx('coin');
          this.saveProgressSilent(true);
        }
        this.emitToast(res.message, res.ok ? '#86efac' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_GUILD_VAULT_DEPOSIT_ORE, (payload: unknown) => {
      if (!this.player) return;
      const { oreId, quantity } = (payload as { oreId: OreItemId; quantity: number }) ?? {};
      const qty = Math.max(1, Math.floor(Number(quantity) || 1));
      const owned = this.player.state.inventory.items[oreId] ?? 0;
      if (owned < qty) {
        this.emitToast(`${ITEM_CONFIGS[oreId]?.name ?? '礦石'}數量不足！`, '#fca5a5');
        return;
      }
      const actorName = this.player.state.characterName;
      void GuildSystem.depositOreToVault(oreId, qty, actorName).then((res) => {
        if (res.ok && this.player) {
          this.player.state.inventory.items[oreId] = Math.max(
            0,
            (this.player.state.inventory.items[oreId] ?? 0) - qty,
          );
          this.audio.playSfx('coin');
          this.saveProgressSilent(true);
        }
        this.emitToast(res.message, res.ok ? '#86efac' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_GUILD_VAULT_WITHDRAW, (payload: unknown) => {
      if (!this.player) return;
      const { vaultId } = (payload as { vaultId: string }) ?? {};
      const actorName = this.player.state.characterName;
      void GuildSystem.withdrawFromVault(vaultId, actorName).then((res) => {
        if (res.ok && res.item && this.player) {
          const item = res.item;
          if (item.kind === 'weapon') {
            const existsUid = this.player.state.inventory.weapons.some((w) => w.uid === item.weapon.uid);
            const weaponToAdd = existsUid
              ? { ...item.weapon, uid: createWeaponUid(item.weapon.weaponId) }
              : item.weapon;
            this.player.state.inventory.weapons.push(weaponToAdd);
          } else if (item.kind === 'gear') {
            if (!this.player.state.ownedGear.includes(item.gearId)) {
              this.player.state.ownedGear.push(item.gearId);
            }
            this.player.state.gearRolls[item.gearId] = item.roll;
            this.player.recalculateDerivedStats();
          } else if (item.kind === 'ore') {
            this.player.addItem(item.oreId, item.quantity);
          }
          this.audio.playSfx('coin');
          this.saveProgressSilent(true);
          this.syncCombatPowerLeaderboard();
        }
        this.emitToast(res.message, res.ok ? '#4ade80' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    // ==================== Phase 8: 好友郵箱（贈送／貨到付款）與全服拍賣行事件 ====================
    const resolvePlayerAttachment = (
      spec:
        | { kind: 'none' }
        | { kind: 'weapon'; weaponUid: string }
        | { kind: 'gear'; gearId: GearId }
        | { kind: 'ore'; oreId: OreItemId; quantity: number }
        | undefined,
    ): { ok: true; attachment: MarketAttachment | null } | { ok: false; error: string } => {
      if (!this.player || !spec || spec.kind === 'none') {
        return { ok: true, attachment: null };
      }
      if (spec.kind === 'weapon') {
        if (spec.weaponUid === this.player.state.equippedWeaponUid) {
          return { ok: false, error: '穿戴中的武器無法寄出或上架，請先切換其他武器！' };
        }
        const wp = this.player.state.inventory.weapons.find((w) => w.uid === spec.weaponUid);
        if (!wp) return { ok: false, error: '背包中找不到該把武器。' };
        return { ok: true, attachment: { kind: 'weapon', weapon: JSON.parse(JSON.stringify(wp)) } };
      }
      if (spec.kind === 'gear') {
        const equipped = Object.values(this.player.state.equippedGear).includes(spec.gearId);
        if (equipped) return { ok: false, error: '穿戴中的防具／飾品無法寄出或上架！' };
        if (!this.player.state.ownedGear.includes(spec.gearId)) {
          return { ok: false, error: '背包中沒有該件防具。' };
        }
        const roll = this.player.state.gearRolls[spec.gearId] ?? { quality: 'common', affixes: [] };
        return {
          ok: true,
          attachment: { kind: 'gear', gearId: spec.gearId, roll: JSON.parse(JSON.stringify(roll)) },
        };
      }
      const qty = Math.max(1, Math.min(999, Math.floor(Number(spec.quantity) || 1)));
      const owned = this.player.state.inventory.items[spec.oreId] ?? 0;
      if (owned < qty) {
        return { ok: false, error: `${ITEM_CONFIGS[spec.oreId]?.name ?? '礦石'} 數量不足！` };
      }
      return { ok: true, attachment: { kind: 'ore', oreId: spec.oreId, quantity: qty } };
    };

    const deductPlayerAttachment = (att: MarketAttachment | null): void => {
      if (!this.player || !att) return;
      if (att.kind === 'weapon') {
        const idx = this.player.state.inventory.weapons.findIndex((w) => w.uid === att.weapon.uid);
        if (idx >= 0) this.player.state.inventory.weapons.splice(idx, 1);
      } else if (att.kind === 'gear') {
        this.player.state.ownedGear = this.player.state.ownedGear.filter((g) => g !== att.gearId);
        delete this.player.state.gearRolls[att.gearId];
      } else if (att.kind === 'ore') {
        this.player.state.inventory.items[att.oreId] = Math.max(
          0,
          (this.player.state.inventory.items[att.oreId] ?? 0) - att.quantity,
        );
      }
    };

    const grantPlayerAttachment = (att: MarketAttachment | null): void => {
      if (!this.player || !att) return;
      if (att.kind === 'weapon') {
        const dup = this.player.state.inventory.weapons.some((w) => w.uid === att.weapon.uid);
        const wp = dup ? { ...att.weapon, uid: createWeaponUid(att.weapon.weaponId) } : att.weapon;
        this.player.state.inventory.weapons.push(wp);
      } else if (att.kind === 'gear') {
        if (!this.player.state.ownedGear.includes(att.gearId)) {
          this.player.state.ownedGear.push(att.gearId);
        }
        this.player.state.gearRolls[att.gearId] = att.roll;
        this.player.recalculateDerivedStats();
      } else if (att.kind === 'ore') {
        this.player.addItem(att.oreId, att.quantity);
      }
    };

    EventBus.on(GAME_EVENTS.ACTION_MAIL_SEND, (payload: unknown) => {
      if (!this.player) return;
      const p = (payload as {
        targetUid: string;
        title: string;
        body: string;
        gold: number;
        codGold: number;
        attachmentSpec?:
          | { kind: 'none' }
          | { kind: 'weapon'; weaponUid: string }
          | { kind: 'gear'; gearId: GearId }
          | { kind: 'ore'; oreId: OreItemId; quantity: number };
      }) ?? {};
      const gold = Math.max(0, Math.floor(Number(p.gold) || 0));
      const codGold = Math.max(0, Math.floor(Number(p.codGold) || 0));
      if (gold > this.player.state.gold) {
        this.emitToast(`銀兩不足（附帶金額 ${gold}G，目前僅有 ${this.player.state.gold}G）！`, '#fca5a5');
        return;
      }
      const resolved = resolvePlayerAttachment(p.attachmentSpec);
      if (!resolved.ok) {
        this.emitToast(resolved.error, '#fca5a5');
        return;
      }
      const senderName = this.player.state.characterName;
      void MarketMailSystem.sendPlayerMail({
        targetUid: p.targetUid ?? '',
        senderName,
        title: p.title ?? '',
        body: p.body ?? '',
        gold,
        codGold,
        attachment: resolved.attachment,
      }).then((res) => {
        if (res.ok && this.player) {
          if (gold > 0) this.player.state.gold = Math.max(0, this.player.state.gold - gold);
          deductPlayerAttachment(resolved.attachment);
          this.audio.playSfx('coin');
          this.saveProgressSilent(true);
        }
        this.emitToast(res.message, res.ok ? '#86efac' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_MAIL_CLAIM, (payload: unknown) => {
      if (!this.player) return;
      const { mailId } = (payload as { mailId: string }) ?? {};
      const myGold = this.player.state.gold;
      const myName = this.player.state.characterName;
      void MarketMailSystem.claimMail(mailId, myGold, myName).then((res) => {
        if (res.ok && res.mail && this.player) {
          if (res.paidCodGold && res.paidCodGold > 0) {
            this.player.state.gold = Math.max(0, this.player.state.gold - res.paidCodGold);
          }
          if (res.mail.gold > 0) {
            this.player.addGold(res.mail.gold);
          }
          grantPlayerAttachment(res.mail.attachment);
          this.audio.playSfx('coin');
          this.saveProgressSilent(true);
          this.syncCombatPowerLeaderboard();
        }
        this.emitToast(res.message, res.ok ? '#fde047' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_MAIL_DELETE, (payload: unknown) => {
      const { mailId } = (payload as { mailId: string }) ?? {};
      void MarketMailSystem.deleteClaimedMail(mailId).then((res) => {
        this.emitToast(res.message, res.ok ? '#cbd5e1' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_MARKET_LIST, (payload: unknown) => {
      if (!this.player) return;
      const p = (payload as {
        priceGold: number;
        attachmentSpec:
          | { kind: 'weapon'; weaponUid: string }
          | { kind: 'gear'; gearId: GearId }
          | { kind: 'ore'; oreId: OreItemId; quantity: number };
      }) ?? {};
      if (this.player.state.gold < MARKET_LISTING_FEE) {
        this.emitToast(`上架手續費需 ${MARKET_LISTING_FEE}G，目前銀兩不足！`, '#fca5a5');
        return;
      }
      const resolved = resolvePlayerAttachment(p.attachmentSpec);
      if (!resolved.ok || !resolved.attachment) {
        this.emitToast(resolved.ok ? '請選擇 1 件未穿戴裝備或礦石上架！' : resolved.error, '#fca5a5');
        return;
      }
      const sellerName = this.player.state.characterName;
      void MarketMailSystem.createListing({
        sellerName,
        attachment: resolved.attachment,
        priceGold: p.priceGold,
      }).then((res) => {
        if (res.ok && this.player) {
          this.player.state.gold = Math.max(0, this.player.state.gold - MARKET_LISTING_FEE);
          deductPlayerAttachment(resolved.attachment);
          this.audio.playSfx('coin');
          this.saveProgressSilent(true);
        }
        this.emitToast(res.message, res.ok ? '#fde047' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_MARKET_BUY, (payload: unknown) => {
      if (!this.player) return;
      const { listingId } = (payload as { listingId: string }) ?? {};
      const myGold = this.player.state.gold;
      const myName = this.player.state.characterName;
      void MarketMailSystem.buyListing(listingId, myGold, myName).then((res) => {
        if (res.ok && res.listing && this.player) {
          this.player.state.gold = Math.max(0, this.player.state.gold - res.listing.priceGold);
          grantPlayerAttachment(res.listing.attachment);
          this.audio.playSfx('levelUp');
          this.saveProgressSilent(true);
          this.syncCombatPowerLeaderboard();
        }
        this.emitToast(res.message, res.ok ? '#4ade80' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_MARKET_CANCEL, (payload: unknown) => {
      if (!this.player) return;
      const { listingId } = (payload as { listingId: string }) ?? {};
      void MarketMailSystem.cancelListing(listingId).then((res) => {
        if (res.ok && res.listing && this.player) {
          grantPlayerAttachment(res.listing.attachment);
          this.audio.playSfx('coin');
          this.saveProgressSilent(true);
          this.syncCombatPowerLeaderboard();
        }
        this.emitToast(res.message, res.ok ? '#86efac' : '#fca5a5');
        this.emitHudSnapshot();
      });
    });

    EventBus.on(GAME_EVENTS.ACTION_TELEPORT_MAP, (payload: unknown) => {
      if (!this.player) return;
      const { mapId } = payload as { mapId: MapId };
      EventBus.emit(GAME_EVENTS.CLOSE_MODALS);
      this.teleportToMap(mapId, false);
    });

    EventBus.on(GAME_EVENTS.ACTION_RECALL_TOWN, () => {
      this.handleRecallTown();
    });

    EventBus.on(GAME_EVENTS.ACTION_MANUAL_SAVE, () => {
      if (!this.player) return;
      const ok = SaveSystem.writeSlot(this.player.state.slotId, this.player.exportSaveData());
      if (ok) {
        this.audio.playSfx('coin');
        EventBus.emit(GAME_EVENTS.AUTO_SAVED);
      }
      this.emitToast(
        ok
          ? `槽位 ${this.player.state.slotId}「${this.player.state.characterName}」已成功存檔！`
          : '存檔失敗，請檢查瀏覽器空間。',
        ok ? '#4ade80' : '#f87171',
      );
    });

    EventBus.on(GAME_EVENTS.ACTION_IMPORT_CURRENT_SLOT, (payload: unknown) => {
      if (!this.player) return;
      const { rawText } = payload as { rawText: string };
      const slotId = this.player.state.slotId;
      const res = SaveSystem.importIntoSlot(rawText, slotId);
      if (!res.ok) {
        this.emitToast(res.error, '#f87171');
        return;
      }
      EventBus.emit(GAME_EVENTS.CLOSE_MODALS);
      this.startGame(res.data);
      this.emitToast(`已成功匯入並載入槽位 ${slotId}「${res.data.characterName}」Lv.${res.data.level}！`, '#4ade80');
    });

    EventBus.on(GAME_EVENTS.ACTION_RETURN_MENU, () => {
      this.autoBattle.setEnabled(false);
      this.pendingReforge = null;
      this.stopToMenu();
    });

    EventBus.on(GAME_EVENTS.ACTION_TOGGLE_AUTO_BATTLE, () => {
      this.toggleAutoBattle();
    });

    EventBus.on(GAME_EVENTS.ACTION_UPDATE_AUTO_BATTLE_SETTINGS, (payload: unknown) => {
      const patch = (payload ?? {}) as Partial<AutoBattleSettings>;
      this.autoBattle.updateSettings(patch);
      this.emitHudSnapshot();
    });

    EventBus.on(GAME_EVENTS.CHAT_INPUT_FOCUS, (payload: unknown) => {
      const { focused } = payload as { focused: boolean };
      this.isChatFocused = focused;
      if (focused) {
        this.keysDown.clear();
        this.player?.stopMovement();
      }
    });

    EventBus.on(GAME_EVENTS.CHAT_SEND, (payload: unknown) => {
      if (!this.player || !this.isPlaying) return;
      const { text, channel } = payload as { text: string; channel?: ChatChannel };
      const mapCfg = MAP_CONFIGS[this.currentMapId];
      if (channel === 'party') {
        if (!this.partySystem.isInParty()) {
          this.emitToast('請先建立或加入小隊（按 P），才能在隊伍頻道發言！', '#fca5a5');
          return;
        }
        this.partySystem.sendPartyChatMessage({
          name: this.player.state.characterName,
          className: this.player.classConfig.name,
          mapId: this.currentMapId,
          mapName: mapCfg.shortName,
          text,
        });
        return;
      }
      if (channel === 'guild') {
        if (!GuildSystem.getGuild()) {
          this.emitToast('請先建立或加入公會（按 G），才能在公會頻道發言！', '#fca5a5');
          return;
        }
        void GuildSystem.sendGuildChatMessage({
          name: this.player.state.characterName,
          className: this.player.classConfig.name,
          mapId: this.currentMapId,
          mapName: mapCfg.shortName,
          text,
        });
        return;
      }
      this.multiplayer.sendChatMessage({
        name: this.player.state.characterName,
        className: this.player.classConfig.name,
        mapId: this.currentMapId,
        mapName: mapCfg.shortName,
        text,
      });
    });
  }

  // ==================== Phase 4 & 6: 多人即時同步、組隊與共鬥方法 ====================

  private buildLocalPartyProfile(): LocalMemberProfile | null {
    if (!this.player) return null;
    const gMeta = GuildSystem.getMyGuildMeta();
    return {
      name: this.player.state.characterName,
      classId: this.player.state.classId,
      gender: this.player.state.gender,
      level: this.player.state.level,
      hp: Math.round(this.player.state.hp),
      maxHp: this.player.derived.maxHp,
      mp: Math.round(this.player.state.mp),
      maxMp: this.player.derived.maxMp,
      mapId: this.currentMapId,
      x: Math.round(this.player.x),
      y: Math.round(this.player.y),
      guildTag: gMeta.guildTag,
      guildColor: gMeta.guildColor,
    };
  }

  private buildLocalNetworkState(): Omit<NetworkPlayerState, 'uid' | 'updatedAt'> | null {
    if (!this.player) return null;
    const isMoving = Math.hypot(this.player.vx, this.player.vy) > 6;
    const gMeta = GuildSystem.getMyGuildMeta();
    return {
      name: this.player.state.characterName,
      classId: this.player.state.classId,
      advancedClassId: this.player.state.advancedClassId ?? null,
      isAwakened: this.player.isAwakened(),
      gender: this.player.state.gender,
      level: this.player.state.level,
      x: Math.round(this.player.x),
      y: Math.round(this.player.y),
      rotY: Math.round(this.player.facingAngle * 100) / 100,
      isMoving,
      hp: Math.round(this.player.state.hp),
      maxHp: this.player.derived.maxHp,
      mp: Math.round(this.player.state.mp),
      maxMp: this.player.derived.maxMp,
      guildName: gMeta.guildName ?? '',
      guildTag: gMeta.guildTag ?? '',
      guildColor: gMeta.guildColor ?? '',
      equippedGear: { ...this.player.state.equippedGear },
      equippedPetId: this.player.state.equippedPetId ?? null,
      activeMountId: this.player.activeMountId ?? null,
    };
  }

  private joinCurrentMapRoom(): void {
    const local = this.buildLocalNetworkState();
    if (!local) return;
    this.clearRemotePlayers();
    this.multiplayer.joinMap(this.currentMapId, {
      ...local,
      uid: this.multiplayer.getMyUid(),
      updatedAt: Date.now(),
    });
  }

  private refreshRemotePartyBadges(): void {
    for (const [uid, rp] of this.remotePlayersMap.entries()) {
      rp.setPartyMember(this.partySystem.isPartyMember(uid));
    }
  }

  private syncRemotePlayers(players: Record<string, NetworkPlayerState>): void {
    if (!this.isPlaying) return;
    const activeUids = new Set<string>(Object.keys(players));

    for (const [uid, state] of Object.entries(players)) {
      const existing = this.remotePlayersMap.get(uid);
      if (existing) {
        existing.applyNetworkState(state);
        existing.setPartyMember(this.partySystem.isPartyMember(uid));
      } else {
        const rp = new RemotePlayer3D(this.scene, state);
        rp.setPartyMember(this.partySystem.isPartyMember(uid));
        this.remotePlayersMap.set(uid, rp);
      }
    }

    for (const [uid, rp] of this.remotePlayersMap.entries()) {
      if (!activeUids.has(uid)) {
        rp.dispose();
        this.remotePlayersMap.delete(uid);
      }
    }
  }

  /** 一鍵傳送至隊長身邊（冷卻 20 秒） */
  private handleRallyToLeader(): void {
    if (!this.player) return;
    const party = this.partySystem.getParty();
    if (!party) {
      this.emitToast('你目前不在小隊中。', '#fca5a5');
      return;
    }
    if (this.partySystem.isLeader()) {
      this.emitToast('你就是隊長！隊友可點擊「傳送至隊長身邊」飛到你身旁。', '#fde047');
      return;
    }
    if (this.rallyCooldownMs > 0) {
      this.emitToast(`傳送至隊長冷卻中（剩餘 ${Math.ceil(this.rallyCooldownMs / 1000)} 秒）`, '#fca5a5');
      return;
    }
    const leader = this.partySystem.getLeaderMember();
    if (!leader) {
      this.emitToast('暫時無法取得隊長位置，請稍後再試。', '#fca5a5');
      return;
    }
    if (leader.mapId === 'endless_tower') {
      if (party.towerSession?.active) {
        this.rallyCooldownMs = RALLY_COOLDOWN_MS;
        this.startTowerRun(party.towerSession.floor, party.towerSession);
      } else {
        this.emitToast('隊長目前正位於單人無盡魔塔副本中，無法直接傳送。', '#fca5a5');
      }
      return;
    }

    this.rallyCooldownMs = RALLY_COOLDOWN_MS;
    const targetX = clamp(leader.x + 56, 80, WORLD_WIDTH - 80);
    const targetY = clamp(leader.y + 42, 80, WORLD_HEIGHT - 80);

    if (this.towerRun.active) {
      this.towerRun.active = false;
      this.towerRun.isPartyCoop = false;
      this.towerRun.clearingCountdownMs = null;
    }

    if (leader.mapId === this.currentMapId) {
      this.player.stopMovement();
      this.player.setPosition(targetX, targetY);
      this.player.model.syncTransform(this.player.x, this.player.y, this.player.facingAngle, 16);
      this.cameraController.snapToTarget(
        this.player.x * WORLD_SCALE,
        getTerrainHeight(this.player.x, this.player.y, this.currentMapId),
        this.player.y * WORLD_SCALE,
      );
      this.audio.playSfx('portal');
      this.vfx.spawnHolyPillar(this.player.x, this.player.y, 54, 0x10b981, 640);
      this.vfx.spawnRingWave(this.player.x, this.player.y, 110, 0x34d399, 420);
      this.emitToast(`🧭 已閃現集合至隊長「${leader.name}」身邊！`, '#34d399');
      this.emitHudSnapshot();
      return;
    }

    const mapCfg = MAP_CONFIGS[leader.mapId];
    this.teleportToMap(
      leader.mapId,
      false,
      { x: targetX, y: targetY },
      `🧭 已跨圖傳送至隊長「${leader.name}」所在的【${mapCfg.shortName}】！`,
    );
  }

  private applyRemoteMonsters(remoteMap: Record<string, import('../types/game').NetworkMonsterState>): void {
    if (!this.isPlaying || this.multiplayer.isHost()) return;
    for (const m of this.monsters) {
      const snap = remoteMap[m.id];
      if (snap) {
        m.applyRemoteState(snap);
      }
    }
  }

  /**
   * 統一本機對怪物造成傷害入口：
   * - 自動套用裝備隨機詞條（暴傷加成、對 Boss 增傷、吸血回復）
   * - 房主／單機／單人魔塔：直接計算扣血、紀錄自己為參戰貢獻者，死亡時廣播共鬥擊殺獎勵
   * - 非房主連線玩家（含組隊魔塔隊友）：推送至 `damage_queue` 由房主統一結算，本機立即給予命中閃白與粒子手感
   */
  private applyLocalDamageToMonster(
    monster: Monster3D,
    payload: SkillHitPayload,
  ): { killed: boolean; damage: number; isCrit: boolean } {
    if (!monster.isAlive()) {
      return { killed: false, damage: 0, isCrit: false };
    }

    const affixTotals = this.player?.derived.affixTotals;
    const petBossBonus = (this.player ? this.player.getPetBossDamageMultiplier() - 1 : 0);
    const enrichedOptions = {
      ...payload.options,
      critDamageBonus: this.player?.getEffectiveCritDamageBonus() ?? affixTotals?.critDamageBonus ?? 0,
      bossDamageBonus: (affixTotals?.bossDamageBonus ?? 0) + petBossBonus,
    };

    if (
      !this.towerRun.active &&
      !this.trialRun.active &&
      monster.config.id === 'boss_flame_dragon' &&
      this.flameDragonFightStartMs === null
    ) {
      this.flameDragonFightStartMs = performance.now();
    }

    const isLocalSimulated =
      !this.multiplayer.isOnline() ||
      this.multiplayer.isHost() ||
      this.trialRun.active ||
      (this.towerRun.active && !this.towerRun.isPartyCoop);

    if (isLocalSimulated) {
      const res = monster.takeDamage(
        payload.rawAttack,
        payload.critChance,
        payload.multiplier,
        payload.sourceX,
        payload.sourceY,
        enrichedOptions,
        this.multiplayer.getMyUid(),
      );
      if (res.damage > 0 && this.player) {
        this.player.applyLifesteal(res.damage);
        if (res.isCrit && this.player.hasMythicPerk('thief_crit_haste')) {
          this.player.applyBuff('critHaste', '幽影迅襲', '#f43f5e', 2000, 1);
        }
      }
      if (!res.killed && payload.statusEffect) {
        monster.applyStatus(payload.statusEffect.type, payload.statusEffect.durationMs, {
          tickDamage: payload.statusEffect.tickDamage,
          strength: payload.statusEffect.strength,
        });
      }
      return res;
    }

    // 非房主模式：送入房主傷害佇列＋立即本地命中與吸血手感
    monster.model.triggerHitFlash(80);
    this.vfx.spawnBurstParticles(monster.x, monster.y, 0x38bdf8, 4, 60, 1.0);
    const estDmg = Math.max(2, Math.round(payload.rawAttack * payload.multiplier * 0.85));
    this.player?.applyLifesteal(estDmg);
    this.multiplayer.sendDamageEvent({
      monsterId: monster.id,
      rawAttack: payload.rawAttack,
      critChance: payload.critChance,
      multiplier: payload.multiplier,
      sourceX: payload.sourceX,
      sourceY: payload.sourceY,
      knockbackForce: payload.options?.knockbackForce,
      forceCrit: payload.options?.forceCrit,
      ignoreDefenseRatio: payload.options?.ignoreDefenseRatio,
      holyBonus: payload.options?.holyBonus,
      executeBonus: payload.options?.executeBonus,
      statusEffect: payload.statusEffect,
    });
    return { killed: false, damage: estDmg, isCrit: false };
  }

  private handleIncomingDamageQueue(evt: NetworkDamageEvent): void {
    if (!this.isPlaying || !this.multiplayer.isHost()) return;
    const monster = this.monsters.find((m) => m.id === evt.monsterId);
    if (!monster || !monster.isAlive()) return;

    const res = monster.takeDamage(
      evt.rawAttack,
      evt.critChance,
      evt.multiplier,
      evt.sourceX,
      evt.sourceY,
      {
        knockbackForce: evt.knockbackForce,
        forceCrit: evt.forceCrit,
        ignoreDefenseRatio: evt.ignoreDefenseRatio,
        holyBonus: evt.holyBonus,
        executeBonus: evt.executeBonus,
      },
      evt.attackerUid,
    );

    if (!res.killed && evt.statusEffect) {
      monster.applyStatus(evt.statusEffect.type, evt.statusEffect.durationMs, {
        tickDamage: evt.statusEffect.tickDamage,
        strength: evt.statusEffect.strength,
      });
    }

    if (res.killed) {
      this.handleMonsterKilled(monster);
    }
  }

  private handleIncomingKillEvent(evt: NetworkKillEvent): void {
    if (!this.isPlaying || !this.player) return;
    const myUid = this.multiplayer.getMyUid();
    const isParticipant = Array.isArray(evt.participants) && evt.participants.includes(myUid);

    // 同圖 1000 邏輯單位內的同隊隊友，即使未摸到最後一刀也能共享經驗與委託進度！
    const myPartyId = this.partySystem.getPartyId();
    const isNearbyPartyShare =
      Boolean(myPartyId && evt.killerPartyId && evt.killerPartyId === myPartyId) &&
      Math.hypot(this.player.x - evt.x, this.player.y - evt.y) <= 1000;

    if (!isParticipant && !isNearbyPartyShare && !(this.towerRun.active && this.towerRun.isPartyCoop)) {
      return;
    }

    const key = `${evt.monsterId}_${Math.floor(evt.timestamp / 2000)}`;
    if (this.rewardedKillKeys.has(key)) return;
    this.rewardedKillKeys.add(key);
    if (this.rewardedKillKeys.size > 60) {
      const first = this.rewardedKillKeys.values().next().value;
      if (first) this.rewardedKillKeys.delete(first);
    }

    if (this.towerRun.active && this.towerRun.isPartyCoop) {
      const isBoss = Boolean(MONSTER_CONFIGS[evt.monsterConfigId]?.isBoss);
      this.grantTowerMonsterKillExpGold(this.towerRun.floor, isBoss, evt.x, evt.y);
      return;
    }

    this.grantIndependentKillRewards(evt.monsterConfigId, evt.x, evt.y);
  }

  private handleIncomingSupportEvent(evt: NetworkSupportEvent): void {
    if (!this.isPlaying || !this.player) return;
    const isPartyMate = this.partySystem.isPartyMember(evt.uid);
    // 戰士「戰吼狂暴」與祭司「治癒之光／神聖祝福」對同隊隊友生效範圍擴大 +40%！
    const effectiveRadius = isPartyMate ? evt.radius * 1.4 : evt.radius;
    const dist = Math.hypot(this.player.x - evt.x, this.player.y - evt.y);
    if (dist > effectiveRadius) return;

    if (evt.kind === 'warCry' && !isPartyMate) return;

    const tag = isPartyMate ? '小隊隊友' : '同圖戰友';

    if (evt.kind === 'heal') {
      const amt = Math.max(15, Math.round(evt.amount));
      this.player.healHp(amt, false);
      this.audio.playSfx('heal');
      this.vfx.spawnHolyPillar(this.player.x, this.player.y, 46, 0x4ade80, 520);
      this.vfx.spawnRingWave(this.player.x, this.player.y, 85, 0x4ade80, 360);
      this.vfx.spawnFloatingText(
        this.player.x,
        this.player.y,
        `✦ ${evt.casterName} 治癒 +${amt} HP`,
        '#4ade80',
        17,
        3.0,
      );
      this.emitToast(`✦ ${tag}祭司「${evt.casterName}」為你回復了 ${amt} HP！`, '#4ade80');
      this.emitHudSnapshot();
    } else if (evt.kind === 'blessing') {
      const durMs = evt.durationMs ?? 12000;
      const lv = Math.max(1, Math.min(5, Math.round(evt.amount)));
      this.player.applyBuff('holyBlessing', '神聖祝福', '#fde047', durMs, lv);
      this.audio.playSfx('heal');
      this.vfx.spawnHolyPillar(this.player.x, this.player.y, 50, 0xfacc15, 560);
      this.vfx.spawnRingWave(this.player.x, this.player.y, 92, 0xfacc15, 380);
      this.vfx.spawnFloatingText(
        this.player.x,
        this.player.y,
        `✦ ${evt.casterName} 神聖祝福！`,
        '#fde047',
        18,
        3.0,
      );
      this.emitToast(`✦ 獲得${tag}祭司「${evt.casterName}」的神聖祝福增益！`, '#fde047');
      this.emitHudSnapshot();
    } else if (evt.kind === 'warCry') {
      const durMs = evt.durationMs ?? 8000;
      const lv = Math.max(1, Math.min(5, Math.round(evt.amount)));
      this.player.applyBuff('warCry', '戰吼狂暴', '#f87171', durMs, lv);
      this.audio.playSfx('levelUp');
      this.vfx.spawnHolyPillar(this.player.x, this.player.y, 48, 0xef4444, 520);
      this.vfx.spawnRingWave(this.player.x, this.player.y, 95, 0xef4444, 380);
      this.vfx.spawnFloatingText(
        this.player.x,
        this.player.y,
        `✦ ${evt.casterName} 戰吼狂暴！`,
        '#fca5a5',
        18,
        3.0,
      );
      this.emitToast(`⚔ 獲得小隊戰士「${evt.casterName}」的戰吼狂暴增益（物攻／攻速／減傷）！`, '#fca5a5');
      this.emitHudSnapshot();
    } else if (evt.kind === 'paladinShield' && isPartyMate) {
      const durMs = evt.durationMs ?? 5000;
      const shieldAmt = Math.max(60, Math.round(evt.amount));
      this.player.grantShield(shieldAmt, 'paladinShield', '聖盾領域', '#fde047', durMs);
      this.audio.playSfx('heal');
      this.vfx.spawnHolyPillar(this.player.x, this.player.y, 54, 0xfacc15, 580);
      this.vfx.spawnRingWave(this.player.x, this.player.y, 110, 0xfde047, 400);
      this.vfx.spawnFloatingText(this.player.x, this.player.y, `🛡️ 聖盾領域護盾！`, '#fde047', 18, 3.0);
      this.emitToast(`🛡️ 獲得小隊聖殿騎士「${evt.casterName}」的聖盾領域保護！`, '#fde047');
      this.emitHudSnapshot();
    } else if (evt.kind === 'holyMiracle' && isPartyMate) {
      this.player.clearNegativeBuffs();
      const hpHeal = Math.round(this.player.derived.maxHp * 0.7);
      const mpGain = Math.round(this.player.derived.maxMp * 0.4);
      this.player.healHp(hpHeal, false);
      this.player.state.mp = Math.min(this.player.derived.maxMp, this.player.state.mp + mpGain);
      if (evt.isAwakened) {
        const durMs = evt.durationMs ?? 5000;
        const mShield = Math.round(this.player.derived.maxHp * 0.42);
        this.player.grantShield(mShield, 'overhealShield', '聖域護盾', '#fef08a', durMs);
        this.player.applyBuff('miracleHaste', '聖域神速 +20%攻速', '#fde047', durMs, 1);
      }
      this.audio.playSfx('heal');
      this.vfx.spawnHolyPillar(this.player.x, this.player.y, 60, 0xfef08a, 660);
      this.vfx.spawnRingWave(this.player.x, this.player.y, 120, 0xffffff, 420);
      this.vfx.spawnFloatingText(
        this.player.x,
        this.player.y,
        evt.isAwakened
          ? `✨ 聖域奇蹟・護盾＋攻速+20%`
          : `✨ 聖光奇蹟 +${hpHeal}HP +${mpGain}MP`,
        '#fef08a',
        18,
        3.1,
      );
      this.emitToast(
        evt.isAwakened
          ? `✨ 小隊聖域大祭司「${evt.casterName}」施放覺醒聖光奇蹟，回復 70% HP／40% MP 並附帶 5 秒護盾與攻速 +20%！`
          : `✨ 小隊大主教「${evt.casterName}」施放聖光奇蹟，回復 70% HP 與 40% MP！`,
        '#fef08a',
      );
      this.emitHudSnapshot();
    }
  }

  /** 本機玩家升級統一結算：播放升級音效、黃金橫幅、廣播全圖 3D 升級光柱並同步最新等級 */
  private onLocalPlayerLeveledUp(
    prevLevel: number,
    opts?: { saveImmediate?: boolean },
  ): void {
    if (!this.player) return;
    const newLevel = this.player.state.level;
    const gainedLevels = Math.max(1, newLevel - prevLevel);
    const crossedLv30 = prevLevel < 30 && newLevel >= 30;

    this.audio.playSfx('levelUp');
    EventBus.emit(GAME_EVENTS.LEVEL_UP_BANNER, {
      level: newLevel,
      crossedLv30,
      gainedLevels,
    });

    if (this.multiplayer.isOnline()) {
      this.multiplayer.broadcastVfxEvent({
        skillId: 'level_up',
        x: Math.round(this.player.x),
        y: Math.round(this.player.y),
        angle: 0,
        color: 0xfde047,
        playerName: this.player.state.characterName,
        newLevel,
      });
      const localNet = this.buildLocalNetworkState();
      if (localNet) {
        this.multiplayer.syncLocalPlayer(localNet, Date.now(), true);
      }
    }

    if (opts?.saveImmediate) {
      this.saveProgressSilent(true);
    }
    this.syncCombatPowerLeaderboard();
  }

  /** 收到同圖其他玩家的技能／普攻／二轉奧義／升級／覺醒事件時，呼叫 VfxManager3D 播放對應高階 3D 特效 */
  private playRemoteSkillVfx(evt: NetworkVfxEvent): void {
    if (!this.isPlaying) return;
    const remote = this.remotePlayersMap.get(evt.uid);

    if (evt.skillId === 'level_up') {
      const px = remote ? remote.x : evt.x;
      const py = remote ? remote.y : evt.y;
      const lv = Math.max(1, Math.floor(evt.newLevel ?? remote?.level ?? 2));
      const who = evt.playerName?.trim() || remote?.name || '冒險者';
      if (remote) {
        remote.level = lv;
      }
      this.vfx.playLevelUpEffect(px, py, lv, false);
      this.audio.playSfx('levelUpRemote');
      this.multiplayer.pushLocalSystemMessage(
        `✨ 恭喜【${who}】突破升至 Lv.${lv}！`,
        this.currentMapId,
        MAP_CONFIGS[this.currentMapId].shortName,
      );
      return;
    }

    if (evt.skillId === 'mythic_awakening') {
      const px = remote ? remote.x : evt.x;
      const py = remote ? remote.y : evt.y;
      const who = evt.playerName?.trim() || remote?.name || '冒險者';
      const title = evt.awakenedTitle?.trim() || '神話覺醒者';
      if (remote) {
        remote.isAwakened = true;
        remote.model.applyAwakenedVisuals(remote.advancedClassId, true);
      }
      this.vfx.playAwakeningEffect(px, py, title, false);
      this.audio.playSfx('levelUpRemote');
      this.multiplayer.pushLocalSystemMessage(
        `🔥 傳說降臨！【${who}】完成神話覺醒，晉升為【${title}】！`,
        this.currentMapId,
        MAP_CONFIGS[this.currentMapId].shortName,
      );
      return;
    }

    remote?.triggerAttackSwing();

    const { skillId, x, y, angle, color } = evt;
    const tx = clamp(x + Math.cos(angle) * 215, 80, WORLD_WIDTH - 80);
    const ty = clamp(y + Math.sin(angle) * 215, 80, WORLD_HEIGHT - 80);

    if (skillId === 'ult_paladin') {
      this.vfx.spawnShieldDome(x, y, 240, 0xfacc15, 1500);
      this.vfx.spawnHolyPillar(x, y, 70, 0xfacc15, 760);
    } else if (skillId === 'ult_berserker') {
      this.vfx.spawnHolyPillar(x, y, 56, 0xdc2626, 560);
      this.vfx.spawnXSlashBurst(x, y, angle, 0xef4444, 1.6);
      this.vfx.spawnRingWave(x, y, 175, 0xdc2626, 380);
    } else if (skillId === 'ult_venom_master') {
      this.vfx.spawnGroundZone(tx, ty, 195, 0x10b981, 4600, 'poison');
      this.vfx.spawnRingWave(tx, ty, 195, 0x4ade80, 440);
    } else if (skillId === 'ult_shadow_assassin') {
      this.vfx.spawnShadowCloneFade(x, y, 0x9333ea);
      this.vfx.spawnBeamLine(x, y, tx, ty, 0xa855f7, 320, 1.4);
      this.vfx.spawnXSlashBurst(tx, ty, angle, 0xc084fc, 1.35);
    } else if (skillId === 'ult_storm_ranger') {
      this.vfx.spawnMagicRuneCircle(x, y, 130, 0x2dd4bf, 900, 3.0);
      this.vfx.spawnBeamLine(x, y, x + Math.cos(angle) * 420, y + Math.sin(angle) * 420, 0x2dd4bf, 280, 1.25);
    } else if (skillId === 'ult_sharpshooter') {
      this.vfx.spawnStarPierceBeam(x, y, angle, 700, 0x38bdf8);
    } else if (skillId === 'ult_summoner') {
      this.vfx.spawnMagicRuneCircle(tx, ty, 185, 0x9333ea, 1400, 2.2);
      this.vfx.spawnHolyPillar(tx, ty, 75, 0xf97316, 760);
      this.vfx.spawnRingWave(tx, ty, 185, 0xef4444, 480);
    } else if (skillId === 'ult_archmage') {
      this.vfx.spawnMeteorStrike(tx, ty, 240, 680, () => {});
    } else if (skillId === 'ult_high_priest') {
      this.vfx.spawnHolyFeatherRain(x, y, 260, 1600);
      this.vfx.spawnHolyPillar(x, y, 76, 0xfef08a, 820);
    } else if (skillId === 'ult_inquisitor') {
      this.vfx.spawnLightSpearDrop(tx, ty, 0xf59e0b, 260);
    } else if (skillId === 'basic_warrior' || skillId === 'basic_thief' || skillId === 'warrior_t1' || skillId === 'thief_t1') {
      this.vfx.spawnSlashArc(x, y, angle, color, skillId === 'warrior_t1' ? 1.35 : 1.0, 195);
      this.vfx.spawnBurstParticles(x + Math.cos(angle) * 34, y + Math.sin(angle) * 34, color, 6, 70, 1.1);
    } else if (skillId === 'warrior_t2' || skillId === 'thief_t4') {
      this.vfx.spawnRingWave(x, y, 135, color, 340);
      this.vfx.spawnSlashArc(x, y, angle, color, 1.4, 240);
      this.vfx.spawnBurstParticles(x, y, color, 12, 120, 1.1);
    } else if (skillId === 'warrior_t5') {
      this.vfx.spawnMagicRuneCircle(x, y, 195, 0xf59e0b, 900, 2.4);
      this.vfx.spawnHolyPillar(x, y, 60, 0xf59e0b, 480);
      this.vfx.spawnExplosionSphere(x, y, 115, 0xf59e0b, 380);
      this.vfx.spawnRingWave(x, y, 195, 0xf59e0b, 440);
      this.vfx.spawnGroundCracks(x, y, 185, 0xfacc15);
    } else if (skillId === 'wizard_t5') {
      this.vfx.spawnMeteorStrike(tx, ty, 195, 780, () => {
        this.vfx.spawnGroundZone(tx, ty, 165, 0xea580c, 3200, 'lava');
      });
    } else if (skillId === 'wizard_t2') {
      this.vfx.spawnLightningArc(x, y, tx, ty);
    } else if (skillId === 'wizard_t3') {
      this.vfx.spawnGroundZone(tx, ty, 155, 0x38bdf8, 3200, 'frost');
    } else if (skillId === 'archer_t5') {
      this.vfx.spawnGroundZone(tx, ty, 165, 0x2dd4bf, 2800, 'arrows');
    } else if (skillId === 'priest_t2' || skillId === 'priest_t3' || skillId === 'warrior_t4') {
      this.vfx.spawnHolyPillar(x, y, 54, color, 580);
      this.vfx.spawnRingWave(x, y, 125, color, 400);
    } else if (skillId === 'priest_t4') {
      this.vfx.spawnExplosionSphere(x, y, 120, 0xfef08a, 360);
      this.vfx.spawnRingWave(x, y, 165, 0xfde047, 400);
      this.vfx.spawnStarburstFlash(x, y, 0xfef08a, 3.0, 280, 1.3);
    } else if (skillId === 'priest_t5') {
      this.vfx.spawnLightSpearDrop(tx, ty, 0xfacc15, 240);
    } else if (skillId === 'archer_t4') {
      this.vfx.spawnStarPierceBeam(x, y, angle, 480, 0xfef08a);
    } else if (skillId === 'thief_t3' || skillId === 'thief_t5') {
      this.vfx.spawnShadowCloneFade(x, y, color);
      this.vfx.spawnBeamLine(x, y, tx, ty, color, 280, 1.25);
      this.vfx.spawnRingWave(tx, ty, 75, color, 260);
    } else {
      this.vfx.spawnBeamLine(x, y, x + Math.cos(angle) * 260, y + Math.sin(angle) * 260, color, 210);
      this.vfx.spawnBurstParticles(x + Math.cos(angle) * 26, y + Math.sin(angle) * 26, color, 6, 75, 1.1);
    }
  }

  private handleRecallTown(): void {
    if (!this.player || this.isModalOpen) return;
    if (this.autoBattle.isEnabled()) {
      this.autoBattle.setEnabled(false);
    }
    if (this.trialRun.active) {
      this.exitTrialToTown('retreat');
      return;
    }
    if (this.towerRun.active) {
      this.retreatFromTower('retreat');
      return;
    }
    if (this.recallCooldownMs > 0) {
      this.emitToast(`回城捲軸冷卻中（剩餘 ${Math.ceil(this.recallCooldownMs / 1000)} 秒）`, '#fca5a5');
      return;
    }
    this.recallCooldownMs = RECALL_COOLDOWN_MS;
    this.teleportToMap('dawn_town', true);
  }

  private isPlayerInSafeZone(): boolean {
    if (!this.player) return true;
    if (this.towerRun.active || this.trialRun.active) return false;
    return this.currentMapId === 'dawn_town' && this.player.x <= MAP_CONFIGS[this.currentMapId].safeZoneRightX;
  }

  private toggleAutoBattle(): void {
    if (!this.player || !this.isPlaying) return;
    const enabled = this.autoBattle.toggle();
    this.clearClickActions(false);
    if (enabled) {
      if (this.isPlayerInSafeZone()) {
        this.emitToast('⚔ 已開啟自動掛機（離開安全區或進入魔塔／試煉即可自動戰鬥）', '#fde68a');
      } else {
        this.emitToast('⚔ 自動掛機已啟動！手動移動時將自動暫停 1.5 秒（按 B 可關閉）', '#fde047');
      }
    } else {
      this.player.stopMovement();
      this.emitToast('已關閉自動掛機。', '#cbd5e1');
    }
    this.emitHudSnapshot();
  }

  private getAutoAimAngle(): number {
    if (!this.player) return 0;
    let closest: Monster3D | null = null;
    let bestDist = Math.max(this.player.classConfig.attackRange + 80, 290);
    for (const m of this.monsters) {
      if (!m.isAlive()) continue;
      const d = Math.hypot(m.x - this.player.x, m.y - this.player.y);
      if (d < bestDist) {
        bestDist = d;
        closest = m;
      }
    }
    if (closest) {
      return Math.atan2(closest.y - this.player.y, closest.x - this.player.x);
    }
    return this.player.facingAngle;
  }

  private castSkillSlot(slotIndex: number, aimAngle: number): boolean {
    if (!this.player) return false;
    this.player.dismount();
    if (this.miningSystem.isMining()) this.miningSystem.cancel();

    const skillId = this.player.state.skillSlots[slotIndex];
    const res = this.skillSystem.castSlot(slotIndex, {
      scene: this.scene,
      vfx: this.vfx,
      player: this.player,
      monsters: this.monsters,
      projectiles: this.projectiles,
      aimAngle,
      cameraYaw: this.cameraController.yaw,
      onMonsterKilled: (m) => this.handleMonsterKilled(m),
      onApplyDamage: (m, payload) => {
        const hitRes = this.applyLocalDamageToMonster(m, payload);
        if (hitRes.damage > 0) this.registerComboHit(hitRes.isCrit);
        return hitRes;
      },
      onBroadcastVfx: (evt) => {
        this.multiplayer.broadcastVfxEvent(evt);
      },
      onPriestSupport: (evt) => {
        if (!this.player) return;
        this.multiplayer.broadcastSupportEvent({
          casterName: this.player.state.characterName,
          ...evt,
        });
      },
    });

    if (res.cast) {
      if (skillId?.includes('t5') || skillId === 'wizard_t5') this.audio.playSfx('meteor');
      else if (skillId === 'wizard_t2') this.audio.playSfx('thunder');
      else if (skillId === 'priest_t2' || skillId === 'priest_t3' || skillId === 'wizard_t4') {
        this.audio.playSfx('heal');
      } else {
        this.audio.playSfx('magic');
      }
    } else {
      if (res.reason === 'low_mp') {
        EventBus.emit(GAME_EVENTS.SKILL_MP_FLASH, { slotIndex });
      }
      if (res.message && !this.autoBattle.isEnabled()) {
        this.emitToast(res.message, res.reason === 'low_mp' ? '#60a5fa' : '#fca5a5');
      }
    }
    this.emitHudSnapshot();
    return res.cast;
  }

  private castUltimate(aimAngle: number): boolean {
    if (!this.player) return false;
    this.player.dismount();
    if (this.miningSystem.isMining()) this.miningSystem.cancel();

    const res = this.skillSystem.castUltimate({
      scene: this.scene,
      vfx: this.vfx,
      player: this.player,
      monsters: this.monsters,
      projectiles: this.projectiles,
      aimAngle,
      cameraYaw: this.cameraController.yaw,
      onMonsterKilled: (m) => this.handleMonsterKilled(m),
      onApplyDamage: (m, payload) => {
        const hitRes = this.applyLocalDamageToMonster(m, payload);
        if (hitRes.damage > 0) this.registerComboHit(hitRes.isCrit);
        return hitRes;
      },
      onBroadcastVfx: (evt) => {
        this.multiplayer.broadcastVfxEvent(evt);
      },
      onPriestSupport: (evt) => {
        if (!this.player) return;
        this.multiplayer.broadcastSupportEvent({
          casterName: this.player.state.characterName,
          ...evt,
        });
      },
    });

    if (res.cast) {
      const adv = this.player.getAdvancedClass();
      if (adv === 'archmage' || adv === 'summoner') this.audio.playSfx('meteor');
      else if (adv === 'high_priest' || adv === 'paladin') this.audio.playSfx('heal');
      else if (adv === 'inquisitor') this.audio.playSfx('thunder');
      else this.audio.playSfx('levelUp');
      if (res.message) this.emitToast(res.message, '#fde047');
    } else if (res.message && !this.autoBattle.isEnabled()) {
      this.emitToast(res.message, res.reason === 'low_mp' ? '#60a5fa' : '#fca5a5');
    }
    this.emitHudSnapshot();
    return res.cast;
  }

  private performBasicAttack(angle: number): void {
    if (!this.player || this.player.basicAttackCooldownMs > 0) return;
    this.player.dismount();
    if (this.miningSystem.isMining()) this.miningSystem.cancel();

    const forceCrit = this.player.consumeStealth();
    this.player.aimAt(angle, this.cameraController.yaw);
    this.player.basicAttackCooldownMs = this.player.getEffectiveAttackIntervalMs();
    this.player.triggerWeaponSwing();

    const cls = this.player.classConfig;
    const adv = this.player.getAdvancedClass();
    const effRange = this.player.getEffectiveAttackRange();
    const critChance = this.player.getEffectiveCritChance();
    const attackPower =
      cls.primaryAttackType === 'magic'
        ? this.player.getEffectiveMagicAttack()
        : this.player.getEffectivePhysicalAttack();

    this.multiplayer.broadcastVfxEvent({
      skillId: `basic_${cls.id}`,
      x: this.player.x,
      y: this.player.y,
      angle,
      color: cls.accentColor,
    });

    const projApplyHit = (m: Monster3D, req: ProjectileHitRequest) =>
      this.applyLocalDamageToMonster(m, {
        rawAttack: req.rawAttack,
        critChance: req.critChance,
        multiplier: adv === 'inquisitor' && req.holyBonus ? req.multiplier * 1.35 : req.multiplier,
        sourceX: req.sourceX,
        sourceY: req.sourceY,
        options: {
          knockbackForce: req.knockbackForce,
          forceCrit: req.forceCrit,
          ignoreDefenseRatio:
            adv === 'sharpshooter'
              ? Math.max(req.ignoreDefenseRatio ?? 0, 0.2)
              : req.ignoreDefenseRatio,
          holyBonus: req.holyBonus,
        },
        statusEffect: req.statusEffect,
      });

    if (cls.id === 'warrior' || cls.id === 'thief') {
      this.audio.playSfx('swing');
      const isThief = cls.id === 'thief';
      this.vfx.spawnSlashArc(
        this.player.x,
        this.player.y,
        angle,
        isThief ? 0x34d399 : 0xe2e8f0,
        isThief ? 0.92 : 1.08,
        165,
      );

      for (const m of this.monsters) {
        if (!m.isAlive()) continue;
        const dx = m.x - this.player.x;
        const dy = m.y - this.player.y;
        const dist = Math.hypot(dx, dy);
        if (dist > effRange + m.config.bodyRadius) continue;

        const angleDiff = Math.abs(wrapAngle(Math.atan2(dy, dx) - angle));
        if (angleDiff <= 1.25 || dist <= 48) {
          const venomStatus =
            adv === 'venom_master' && Math.random() < 0.45
              ? {
                  type: 'poison' as const,
                  durationMs: 4500,
                  tickDamage: Math.max(10, Math.round(attackPower * 0.24)),
                }
              : undefined;
          const res = this.applyLocalDamageToMonster(m, {
            rawAttack: attackPower,
            critChance,
            multiplier: 1.0,
            sourceX: this.player.x,
            sourceY: this.player.y,
            options: { knockbackForce: isThief ? 130 : 210, forceCrit },
            statusEffect: venomStatus,
          });
          if (res.damage > 0 && adv === 'berserker') {
            this.player.applyLifesteal(res.damage, this.player.isAwakened() ? 0.12 : 0.06);
          }
          this.registerComboHit(res.isCrit);
          if (res.killed) this.handleMonsterKilled(m);
        }
      }
    } else if (cls.id === 'archer') {
      this.audio.playSfx('arrow');
      this.projectiles.push(
        new Projectile3D(this.scene, this.vfx, {
          x: this.player.x + Math.cos(angle) * 22,
          y: this.player.y + Math.sin(angle) * 22,
          angle,
          speed: 580,
          maxRange: effRange,
          visualKind: 'arrow',
          attackPower,
          critChance,
          damageMultiplier: 1.0,
          forceCrit,
          knockbackForce: 140,
          onApplyHit: projApplyHit,
        }),
      );
    } else if (cls.id === 'wizard') {
      this.audio.playSfx('magic');
      this.projectiles.push(
        new Projectile3D(this.scene, this.vfx, {
          x: this.player.x + Math.cos(angle) * 24,
          y: this.player.y + Math.sin(angle) * 24,
          angle,
          speed: 490,
          maxRange: effRange,
          visualKind: 'arcane',
          attackPower,
          critChance,
          damageMultiplier: 0.95,
          forceCrit,
          knockbackForce: 120,
          onApplyHit: projApplyHit,
        }),
      );
    } else {
      this.audio.playSfx('magic');
      this.projectiles.push(
        new Projectile3D(this.scene, this.vfx, {
          x: this.player.x + Math.cos(angle) * 24,
          y: this.player.y + Math.sin(angle) * 24,
          angle,
          speed: 510,
          maxRange: effRange,
          visualKind: 'holy',
          attackPower,
          critChance,
          damageMultiplier: 0.95,
          holyBonus: true,
          forceCrit,
          knockbackForce: 125,
          onApplyHit: projApplyHit,
        }),
      );
    }
  }

  /** 給予魔塔單隻怪物擊殺的經驗與銀兩（含組隊、公會光環與雲端全服倍率加成） */
  private grantTowerMonsterKillExpGold(floor: number, isBoss: boolean, x: number, y: number): void {
    if (!this.player) return;
    const safeFloor = Number.isFinite(floor) ? Math.max(1, Math.floor(floor)) : 1;
    const baseExp = Math.max(1, Math.round((32 + safeFloor * 18) * (isBoss ? 3.2 : 1)));
    const nearby = this.partySystem.getNearbyPartyInfo(this.currentMapId, this.player.x, this.player.y, 1000);
    const guildAura = GuildSystem.getCurrentAura();
    const srv = getServerEventSettings();
    const srvExpMult = Number.isFinite(srv.expMultiplier) && srv.expMultiplier > 0 ? srv.expMultiplier : 1;
    const srvGoldMult = Number.isFinite(srv.goldMultiplier) && srv.goldMultiplier > 0 ? srv.goldMultiplier : 1;
    const partyPct = Number.isFinite(nearby?.expBonusPct) ? Math.max(0, nearby.expBonusPct) : 0;
    const guildExpPct = Number.isFinite(guildAura?.expBonusPct) ? Math.max(0, guildAura.expBonusPct) : 0;
    const guildGoldPct = Number.isFinite(guildAura?.goldBonusPct) ? Math.max(0, guildAura.goldBonusPct) : 0;
    const totalExpPct = partyPct + guildExpPct;
    const rawExpGain = baseExp * (1 + totalExpPct / 100) * srvExpMult;
    const expGain = Number.isFinite(rawExpGain) ? Math.max(1, Math.round(rawExpGain)) : baseExp;
    const baseGold = Math.max(1, Math.round((14 + safeFloor * 9) * (isBoss ? 3.0 : 1)));
    const rawGoldGain = baseGold * (1 + guildGoldPct / 100) * srvGoldMult;
    const goldGain = Number.isFinite(rawGoldGain) ? Math.max(1, Math.round(rawGoldGain)) : baseGold;
    this.player.addGold(goldGain);
    const prevLevel = this.player.state.level;
    const leveledUp = this.player.addExp(expGain);
    this.autoBattle.recordKill(expGain, goldGain);
    const bonusParts: string[] = [];
    if (partyPct > 0) bonusParts.push(`組隊+${partyPct}%`);
    if (guildExpPct > 0) bonusParts.push(`公會+${guildExpPct}%`);
    if (srvExpMult > 1) bonusParts.push(`活動×${srvExpMult}`);
    const bonusTxt = bonusParts.length > 0 ? ` (${bonusParts.join('/')})` : '';
    this.vfx.spawnFloatingText(
      x,
      y,
      `+${expGain} EXP${bonusTxt}  +${goldGain}G`,
      '#fde68a',
      isBoss ? 19 : 14,
      2.6,
    );
    if (leveledUp) {
      this.onLocalPlayerLeveledUp(prevLevel);
    }
  }

  /**
   * 房主結算怪物死亡：
   * - 收集過去 15 秒內所有參戰玩家 uid＋同圖 1000 單位內小隊隊友，廣播 kill_events（獨立掉落不搶裝）
   * - 若房主本人也在參戰或同隊清單中（或單機模式），立即領取自己的獨立獎勵
   */
  private handleMonsterKilled(monster: Monster3D, poisonChainDepth = 0): void {
    if (!this.player) return;
    const myUid = this.multiplayer.getMyUid();
    const awakened = this.player.isAwakened();

    // 幻影夜刃（暗影刺客覺醒）被動：擊殺目標立即重置「暗影步」冷卻
    if (awakened && this.player.getAdvancedClass() === 'shadow_assassin') {
      this.skillSystem.resetSkillCooldown('thief_t3');
    }

    // 劇毒大師／瘟疫君主被動：中毒怪物死亡時觸發範圍毒爆（覺醒後可連鎖傳染）
    if (
      this.player.getAdvancedClass() === 'venom_master' &&
      (monster.diedWhilePoisoned || monster.hasStatus('poison')) &&
      poisonChainDepth <= (awakened ? 3 : 0)
    ) {
      const blastR = awakened ? 195 : 145;
      const pAtk = this.player.getEffectivePhysicalAttack();
      this.vfx.spawnRingWave(monster.x, monster.y, blastR, 0x22c55e, 360);
      this.vfx.spawnBurstParticles(monster.x, monster.y, 0x4ade80, awakened ? 20 : 14, 140, 1.2);
      this.vfx.spawnFloatingText(
        monster.x,
        monster.y,
        poisonChainDepth > 0 ? '☠️ 瘟疫連鎖毒爆！' : '☠️ 劇毒爆裂！',
        '#4ade80',
        16,
        2.9,
      );
      for (const other of this.monsters) {
        if (other === monster || !other.isAlive()) continue;
        if (Math.hypot(other.x - monster.x, other.y - monster.y) <= blastR + other.config.bodyRadius) {
          const blastRes = this.applyLocalDamageToMonster(other, {
            rawAttack: pAtk,
            critChance: this.player.getEffectiveCritChance(),
            multiplier: awakened ? 1.45 : 1.15,
            sourceX: monster.x,
            sourceY: monster.y,
            options: { knockbackForce: 95 },
            statusEffect: {
              type: 'poison',
              durationMs: awakened ? 5000 : 4000,
              tickDamage: Math.max(12, Math.round(pAtk * (awakened ? 0.34 : 0.25))),
            },
          });
          if (blastRes.killed) {
            this.handleMonsterKilled(other, poisonChainDepth + 1);
          }
        }
      }
    }

    if (this.trialRun.active) {
      const stage = this.trialRun.trialId ? TRIAL_STAGE_MAP[this.trialRun.trialId] : null;
      const srv = getServerEventSettings();
      const srvExpMult = Number.isFinite(srv.expMultiplier) && srv.expMultiplier > 0 ? srv.expMultiplier : 1;
      const rawTrialExp = (stage ? stage.recommendedLevel * 12 : 120) * (monster.config.isBoss ? 2.8 : 1) * srvExpMult;
      const expGain = Number.isFinite(rawTrialExp) ? Math.max(1, Math.round(rawTrialExp)) : 120;
      const prevLevel = this.player.state.level;
      const leveledUp = this.player.addExp(expGain);
      const evtSuffix = srvExpMult > 1 ? ` (活動×${srvExpMult})` : '';
      this.vfx.spawnFloatingText(monster.x, monster.y, `+${expGain} EXP${evtSuffix}`, '#fde68a', monster.config.isBoss ? 18 : 14, 2.5);
      if (leveledUp) {
        this.onLocalPlayerLeveledUp(prevLevel);
      }
      const anyAlive = this.monsters.some((m) => m.isAlive());
      if (!anyAlive && !this.trialRun.completed) {
        this.handleTrialVictory();
      }
      this.emitHudSnapshot();
      return;
    }

    if (this.towerRun.active) {
      if (this.towerRun.isPartyCoop && this.multiplayer.isOnline()) {
        const now = Date.now();
        const key = `${monster.id}_${Math.floor(now / 2000)}`;
        this.rewardedKillKeys.add(key);
        const partyId = this.partySystem.getPartyId();
        this.multiplayer.broadcastKillEvent({
          monsterId: monster.id,
          monsterConfigId: monster.config.id,
          x: Math.round(monster.x),
          y: Math.round(monster.y),
          participants: this.partySystem.getMemberUids(),
          ...(partyId ? { killerPartyId: partyId } : {}),
        });
      }

      this.grantTowerMonsterKillExpGold(
        this.towerRun.floor,
        Boolean(monster.config.isBoss),
        monster.x,
        monster.y,
      );

      const anyAlive = this.monsters.some((m) => m.isAlive());
      if (!anyAlive && this.towerRun.clearingCountdownMs === null) {
        if (this.towerRun.isPartyCoop && this.partySystem.isLeader()) {
          this.partySystem.markPartyTowerFloorCleared(this.towerRun.floor);
        }
        this.handleTowerFloorCleared(monster.x, monster.y);
      }
      this.emitHudSnapshot();
      return;
    }

    const participants = monster.getRecentParticipants(15000);
    if (!this.multiplayer.isOnline()) {
      this.grantIndependentKillRewards(monster.config.id, monster.x, monster.y);
      return;
    }

    if (participants.length === 0) {
      participants.push(myUid);
    }

    // 檢查是否有同圖小隊隊友參與或位於 1000 單位內，納入共享名單
    const myParty = this.partySystem.getParty();
    let killerPartyId: string | undefined;
    if (myParty) {
      const anyPartyParticipant = participants.some((uid) => Boolean(myParty.members[uid]));
      if (anyPartyParticipant) {
        killerPartyId = myParty.id;
        for (const mem of Object.values(myParty.members)) {
          if (mem.mapId !== this.currentMapId) continue;
          if (Math.hypot(mem.x - monster.x, mem.y - monster.y) <= 1000) {
            if (!participants.includes(mem.uid)) participants.push(mem.uid);
          }
        }
      }
    }

    const now = Date.now();
    // 先確保本機參與者一定拿到獨立獎勵（避免任何網路廣播異常影響經驗結算）
    if (participants.includes(myUid)) {
      const key = `${monster.id}_${Math.floor(now / 2000)}`;
      this.rewardedKillKeys.add(key);
      this.grantIndependentKillRewards(monster.config.id, monster.x, monster.y);
    }

    this.multiplayer.broadcastKillEvent({
      monsterId: monster.id,
      monsterConfigId: monster.config.id,
      x: Math.round(monster.x),
      y: Math.round(monster.y),
      participants,
      ...(killerPartyId ? { killerPartyId } : {}),
    });
  }

  private playDropSfxForQuality(quality: EquipQuality): void {
    if (quality === 'mythic') this.audio.playSfx('dropMythic');
    else if (quality === 'legendary') this.audio.playSfx('dropLegendary');
    else if (quality === 'epic') this.audio.playSfx('levelUp');
    else this.audio.playSfx('coin');
  }

  private grantIndependentKillRewards(monsterConfigId: MonsterId, dropX: number, dropY: number): void {
    if (!this.player) return;
    const cfg = MONSTER_CONFIGS[monsterConfigId];
    if (!cfg) return;

    const nearby = this.partySystem.getNearbyPartyInfo(this.currentMapId, this.player.x, this.player.y, 1000);
    const guildAura = GuildSystem.getCurrentAura();
    const petBonus = getPetBonuses(this.player.state.equippedPetId);
    const srv = getServerEventSettings();
    const srvExpMult = Number.isFinite(srv.expMultiplier) && srv.expMultiplier > 0 ? srv.expMultiplier : 1;
    const srvGoldMult = Number.isFinite(srv.goldMultiplier) && srv.goldMultiplier > 0 ? srv.goldMultiplier : 1;
    const srvDropMult = Number.isFinite(srv.dropMultiplier) && srv.dropMultiplier > 0 ? srv.dropMultiplier : 1;

    const partyPct = Number.isFinite(nearby?.expBonusPct) ? Math.max(0, nearby.expBonusPct) : 0;
    const guildExpPct = Number.isFinite(guildAura?.expBonusPct) ? Math.max(0, guildAura.expBonusPct) : 0;
    const guildGoldPct = Number.isFinite(guildAura?.goldBonusPct) ? Math.max(0, guildAura.goldBonusPct) : 0;
    const petExpPct = typeof petBonus.expPct === 'number' && Number.isFinite(petBonus.expPct) ? petBonus.expPct : 0;
    const petGoldPct = typeof petBonus.goldPct === 'number' && Number.isFinite(petBonus.goldPct) ? petBonus.goldPct : 0;
    const petDropPct = typeof petBonus.dropRatePct === 'number' && Number.isFinite(petBonus.dropRatePct) ? petBonus.dropRatePct : 0;
    const dropRateMult = Math.max(0.1, (1 + petDropPct / 100) * srvDropMult);
    const baseExp = Number.isFinite(cfg.expReward) ? Math.max(1, cfg.expReward) : 10;
    const totalExpPct = partyPct + guildExpPct + petExpPct;
    const rawExpGain = baseExp * (1 + totalExpPct / 100) * srvExpMult;
    const expGain = Number.isFinite(rawExpGain) ? Math.max(1, Math.round(rawExpGain)) : baseExp;
    const baseGold = Math.max(1, randomBetween(cfg.goldMin ?? 1, cfg.goldMax ?? 5));
    const rawGoldGain = baseGold * (1 + (guildGoldPct + petGoldPct) / 100) * srvGoldMult;
    const goldGain = Number.isFinite(rawGoldGain) ? Math.max(1, Math.round(rawGoldGain)) : baseGold;
    this.player.addGold(goldGain);
    const prevLevel = this.player.state.level;
    const leveledUp = this.player.addExp(expGain);
    this.autoBattle.recordKill(expGain, goldGain);

    const bonusParts: string[] = [];
    if (partyPct > 0) bonusParts.push(`組隊+${partyPct}%`);
    if (guildExpPct > 0) bonusParts.push(`公會+${guildExpPct}%`);
    if (petExpPct > 0) bonusParts.push(`寵物+${petExpPct}%`);
    if (srvExpMult > 1) bonusParts.push(`活動×${srvExpMult}`);
    const bonusTxt = bonusParts.length > 0 ? ` (${bonusParts.join('/')})` : '';
    this.vfx.spawnFloatingText(
      dropX,
      dropY,
      `+${expGain} EXP${bonusTxt}  +${goldGain}G`,
      partyPct > 0 ? '#6ee7b7' : '#fde68a',
      cfg.isBoss ? 19 : 14,
      2.6,
    );

    for (const drop of cfg.drops) {
      if (Math.random() <= Math.min(1, drop.chance * dropRateMult)) {
        const qty = randomBetween(drop.minQty, drop.maxQty);
        this.lootDrops.push(new LootDrop3D(this.scene, dropX, dropY, drop.itemId, qty));
      }
    }

    // 野外／世界 Boss 寵物蛋機率掉落
    if (monsterConfigId === 'boss_flame_dragon' && Math.random() < 0.25 * dropRateMult) {
      this.grantPetUnlockOrDuplicate('abyss_mini_dragon');
    } else if (monsterConfigId === 'boss_frost_dragon') {
      if (Math.random() < 0.22 * dropRateMult) {
        this.grantPetUnlockOrDuplicate('mini_frost_dragon');
      } else if (Math.random() < 0.2 * dropRateMult) {
        this.grantPetUnlockOrDuplicate('frost_wolf_cub');
      }
    } else if (this.currentMapId === 'frost_plains' && Math.random() < 0.045 * dropRateMult) {
      this.grantPetUnlockOrDuplicate('frost_wolf_cub');
    } else if (this.currentMapId === 'dawn_town' && Math.random() < 0.04 * dropRateMult) {
      this.grantPetUnlockOrDuplicate('forest_sprite');
    }

    // 魔王稀有史詩／傳說防具獨立 3D 光柱掉落（紫／金光柱）
    if (cfg.gearDrops) {
      for (const gd of cfg.gearDrops) {
        if (Math.random() > Math.min(1, gd.chance * dropRateMult)) continue;
        const gCfg = GEAR_CONFIGS[gd.gearId];
        const rolledQuality = rollEquipQuality('boss');
        const rolledAffixes = rollAffixesForTier(gCfg.tier, rolledQuality);
        this.lootDrops.push(
          new LootDrop3D(this.scene, dropX, dropY, {
            kind: 'gear',
            gearId: gd.gearId,
            roll: { quality: rolledQuality, affixes: rolledAffixes },
          }),
        );
        this.playDropSfxForQuality(rolledQuality);
      }
    }

    // 魔王與野外小怪隨機武器 3D 光柱掉落（Boss 高機率紫～金，小怪白～藍；套用全服掉寶倍率）
    if (cfg.isBoss && Math.random() <= Math.min(1, 0.45 * dropRateMult)) {
      const bossTier: 1 | 2 | 3 | 4 | 5 = cfg.level <= 12 ? 3 : cfg.level <= 24 ? 4 : 5;
      const wCfg = getClassWeaponForTier(this.player.state.classId, bossTier);
      const quality = rollEquipQuality('boss');
      const affixes = rollAffixesForTier(wCfg.tier, quality);
      this.lootDrops.push(
        new LootDrop3D(this.scene, dropX, dropY, {
          kind: 'weapon',
          weapon: {
            uid: createWeaponUid(wCfg.id),
            weaponId: wCfg.id,
            enhanceLevel: 0,
            bonusAttackFromSmithing: 0,
            quality,
            affixes,
          },
        }),
      );
      this.playDropSfxForQuality(quality);
    } else if (!cfg.isBoss && Math.random() <= Math.min(1, 0.12 * dropRateMult)) {
      const mobTier: 1 | 2 | 3 | 4 | 5 =
        cfg.level < 6 ? 1 : cfg.level < 12 ? 2 : cfg.level < 20 ? 3 : 4;
      const wCfg = getClassWeaponForTier(this.player.state.classId, mobTier);
      const quality = rollEquipQuality('mob');
      const affixes = rollAffixesForTier(wCfg.tier, quality);
      this.lootDrops.push(
        new LootDrop3D(this.scene, dropX, dropY, {
          kind: 'weapon',
          weapon: {
            uid: createWeaponUid(wCfg.id),
            weaponId: wCfg.id,
            enhanceLevel: 0,
            bonusAttackFromSmithing: 0,
            quality,
            affixes,
          },
        }),
      );
      this.playDropSfxForQuality(quality);
    }

    // 任務進度、公會討伐經驗與深淵炎龍速刷計時回報
    if (cfg.id === 'slime') {
      this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'kill_slime', 1));
    } else if (cfg.id === 'wolf' || cfg.id === 'goblin') {
      this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'kill_forest', 1));
    } else if (cfg.id === 'boss_lich') {
      this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'kill_boss', 1));
      this.emitToast('🏆 恭喜討伐野外魔王「古墓骸骨魔王」！豐厚戰利品已灑落！', '#fde047');
      void GuildSystem.contributeBossKillExp(60, this.player.state.characterName, '討伐古墓骸骨魔王');
    } else if (cfg.id === 'boss_frost_dragon') {
      this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'kill_frost_dragon', 1));
      this.emitToast('❄🏆 恭喜討伐極北魔王「寒冰魔龍」！冰霜史詩戰利品已灑落！', '#38bdf8');
      void GuildSystem.contributeBossKillExp(100, this.player.state.characterName, '討伐寒冰魔龍');
    } else if (cfg.id === 'boss_flame_dragon') {
      this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'kill_flame_dragon', 1));
      void GuildSystem.contributeBossKillExp(150, this.player.state.characterName, '討伐深淵炎龍');
      if (this.flameDragonFightStartMs !== null) {
        const elapsedMs = Math.max(500, Math.round(performance.now() - this.flameDragonFightStartMs));
        this.flameDragonFightStartMs = null;
        const prevBest = this.player.state.bestBossClearMs;
        if (!prevBest || elapsedMs < prevBest) {
          this.player.state.bestBossClearMs = elapsedMs;
          this.saveProgressSilent(true);
          const gMeta = GuildSystem.getMyGuildMeta();
          void LeaderboardSystem.submitBestScore({
            boardId: 'flame_dragon_speed',
            characterName: this.player.state.characterName,
            classId: this.player.state.classId,
            level: this.player.state.level,
            score: elapsedMs,
            clearTimeMs: elapsedMs,
            guildTag: gMeta.guildTag,
            guildColor: gMeta.guildColor,
          });
          this.emitToast(
            `🔥🏆 深淵炎龍速刷刷新個人紀錄：${(elapsedMs / 1000).toFixed(2)} 秒！已提交排行榜！`,
            '#fb923c',
          );
        } else {
          this.emitToast(
            `🔥🏆 擊敗「深淵炎龍」（耗時 ${(elapsedMs / 1000).toFixed(2)} 秒｜最佳 ${(prevBest / 1000).toFixed(2)} 秒）！`,
            '#fb923c',
          );
        }
      } else {
        this.emitToast('🔥🏆 恭喜討伐終極世界魔王「深淵炎龍」！傳說龍族秘寶降世！', '#fb923c');
      }
    }

    if (leveledUp) {
      this.onLocalPlayerLeveledUp(prevLevel, { saveImmediate: true });
    }
    this.emitHudSnapshot();
  }

  // ==================== 第 5B & 6 階段：無盡魔塔副本（單人／4人組隊共鬥）與 3D 拾取系統 ====================

  private handlePartyTowerSessionUpdate(session: PartyTowerSession | null): void {
    if (!this.isPlaying || !this.player) return;

    if (!session || !session.active) {
      // 若隊長結束共鬥魔塔，非隊長成員若仍在副本中則友善提示
      if (this.towerRun.active && this.towerRun.isPartyCoop && !this.partySystem.isLeader()) {
        this.emitToast('🗼 隊長已結束本次全隊魔塔挑戰，可隨時點擊「領獎撤退」安全回城！', '#fbbf24');
      }
      return;
    }

    // 1. 收到新的全隊挑戰魔塔通知 → 全隊同步傳送至小隊專屬房間 rooms/tower_{partyId}
    if (!this.towerRun.active || !this.towerRun.isPartyCoop || this.towerRun.sessionNonce !== session.nonce) {
      EventBus.emit(GAME_EVENTS.CLOSE_MODALS);
      this.startTowerRun(session.floor, session);
      return;
    }

    // 2. 非房主隊友收到房主通關事件 → 各自結算本層通關獎勵、獨立掉寶光柱與個人紀錄！
    if (
      !this.multiplayer.isHost() &&
      session.status === 'clearing' &&
      session.floorClearedNonce &&
      session.floorClearedNonce !== this.towerRun.lastClearedNonce
    ) {
      this.towerRun.lastClearedNonce = session.floorClearedNonce;
      const dropX = TOWER_ARENA_CENTER.x + (Math.random() - 0.5) * 80;
      const dropY = TOWER_ARENA_CENTER.y - 40 + (Math.random() - 0.5) * 60;
      this.handleTowerFloorCleared(dropX, dropY);
      this.emitHudSnapshot();
      return;
    }

    // 3. 非房主隊友收到進入下一層通知 → 回收光柱並同步生成下一層怪物骨架供房主同步血量座標
    if (!this.multiplayer.isHost() && session.status === 'running' && session.floor > this.towerRun.floor) {
      for (const drop of this.lootDrops) {
        if (!drop.collected) {
          this.collectLootDrop(drop, false);
          drop.dispose();
        }
      }
      this.lootDrops = [];
      this.towerRun.partySize = Math.max(1, session.partySize);
      this.spawnTowerFloor(session.floor, this.towerRun.partySize);
      this.emitToast(`⚔ 小隊前進至無盡魔塔第 ${session.floor} 層！`, '#c084fc');
      this.emitHudSnapshot();
    }
  }

  private syncCombatPowerLeaderboard(): void {
    if (!this.player) return;
    const cp = computeCombatPower(
      this.player.state.level,
      this.player.derived,
      this.player.getEquippedWeapon(),
      this.player.state.equippedGear,
      this.player.state.gearRolls,
    );
    const gMeta = GuildSystem.getMyGuildMeta();
    void LeaderboardSystem.submitBestScore({
      boardId: 'combat_power',
      characterName: this.player.state.characterName,
      classId: this.player.state.classId,
      level: this.player.state.level,
      score: cp,
      guildTag: gMeta.guildTag,
      guildColor: gMeta.guildColor,
    });
  }

  private collectLootDrop(drop: LootDrop3D, silent = false): void {
    if (!this.player) return;
    const payload = drop.payload;

    if (payload.kind === 'item') {
      this.player.addItem(payload.itemId, payload.quantity);
      if (!silent) {
        this.audio.playSfx('coin');
        const itemCfg = ITEM_CONFIGS[payload.itemId];
        const colorHex =
          payload.itemId === 'dragon_crystal'
            ? '#fb7185'
            : payload.itemId === 'mithril_ore'
              ? '#7dd3fc'
              : payload.itemId === 'iron_ore'
                ? '#93c5fd'
                : payload.itemId === 'mp_potion' || payload.itemId === 'mp_potion_lg'
                  ? '#60a5fa'
                  : '#fca5a5';
        this.vfx.spawnFloatingText(
          this.player.x,
          this.player.y,
          `+${payload.quantity} ${itemCfg.name}`,
          colorHex,
          15,
          2.9,
        );
      }
      return;
    }

    if (payload.kind === 'weapon') {
      const wp = payload.weapon;
      const cfg = WEAPON_CONFIGS[wp.weaponId];
      const qMeta = EQUIP_QUALITY_META[wp.quality];
      this.player.state.inventory.weapons.push(wp);
      if (this.towerRun.active) this.towerRun.sessionDropsCount += 1;
      if (!silent) {
        this.audio.playSfx('coin');
        const reqClass = cfg.requiredClass ?? cfg.classId;
        const crossHint =
          reqClass !== this.player.state.classId
            ? `（限${CLASS_CONFIGS[reqClass].name}・可存倉庫）`
            : '';
        this.vfx.spawnFloatingText(
          this.player.x,
          this.player.y,
          `拾取【${qMeta.label}】${cfg.name}`,
          qMeta.color,
          wp.quality === 'mythic' ? 20 : 16,
          3.1,
        );
        this.emitToast(
          `⚔ 獲得【${qMeta.label}】T${cfg.tier} ${cfg.name}（${wp.affixes.length} 詞條）${crossHint}`,
          qMeta.color,
        );
      }
      this.saveProgressSilent(true);
      return;
    }

    // payload.kind === 'gear'
    const gCfg = GEAR_CONFIGS[payload.gearId];
    const qMeta = EQUIP_QUALITY_META[payload.roll.quality];
    if (this.towerRun.active) this.towerRun.sessionDropsCount += 1;

    if (!this.player.state.ownedGear.includes(payload.gearId)) {
      this.player.state.ownedGear.push(payload.gearId);
      this.player.state.gearRolls[payload.gearId] = payload.roll;
      if (!silent) {
        this.audio.playSfx('coin');
        const crossHint =
          gCfg.requiredClass && gCfg.requiredClass !== this.player.state.classId
            ? `（限${CLASS_CONFIGS[gCfg.requiredClass].name}・可存倉庫）`
            : '';
        this.vfx.spawnFloatingText(
          this.player.x,
          this.player.y,
          `拾取【${qMeta.label}】${gCfg.name}`,
          qMeta.color,
          payload.roll.quality === 'mythic' ? 20 : 16,
          3.1,
        );
        this.emitToast(
          `🛡 獲得【${qMeta.label}】${gCfg.name}（${payload.roll.affixes.length} 詞條）${crossHint}`,
          qMeta.color,
        );
      }
    } else {
      const prev = this.player.state.gearRolls[payload.gearId];
      const prevIdx = prev ? EQUIP_QUALITY_ORDER.indexOf(prev.quality) : 0;
      const nextIdx = EQUIP_QUALITY_ORDER.indexOf(payload.roll.quality);
      if (nextIdx > prevIdx) {
        this.player.state.gearRolls[payload.gearId] = payload.roll;
        this.player.recalculateDerivedStats();
        if (!silent) {
          this.audio.playSfx('levelUp');
          this.emitToast(
            `✦ 「${gCfg.name}」自動升階為【${qMeta.label}】（${payload.roll.affixes.length} 詞條）！`,
            qMeta.color,
          );
        }
      } else {
        // 同名且不優於現有防具時，自動折算為銀兩與礦石，絕不浪費掉落
        const salvage = getSalvageReward(gCfg.tier, payload.roll.quality);
        this.player.addGold(salvage.gold);
        this.player.addItem(salvage.oreId, salvage.oreQty);
        if (!silent) {
          this.audio.playSfx('coin');
          this.emitToast(
            `♻ 重複防具「${gCfg.name}」自動轉化：+${salvage.gold} G、${ITEM_CONFIGS[salvage.oreId].name} x${salvage.oreQty}`,
            '#fde047',
          );
        }
      }
    }
    this.saveProgressSilent(true);
  }

  private startTowerRun(startFloor: number, partySession: PartyTowerSession | null = null): void {
    if (!this.player) return;
    const isPartyCoop = Boolean(partySession && this.partySystem.isInParty());
    const partyId = isPartyCoop ? this.partySystem.getPartyId() : null;
    const partySize = isPartyCoop
      ? Math.max(1, partySession?.partySize ?? this.partySystem.getPartySize())
      : 1;

    let floor = Math.max(1, Math.min(50, Math.floor(startFloor)));
    if (!isPartyCoop) {
      const maxUnlocked = Math.min(
        46,
        Math.max(1, Math.floor(this.player.state.highestTowerFloor / 5) * 5 + 1),
      );
      floor = Math.max(1, Math.min(maxUnlocked, floor));
    }

    this.player.dismount();
    this.miningSystem.cancel();
    this.skillSystem.reset();
    this.vfx.clear();
    this.onClearOverlay?.();
    this.unloadAllMapEntities(false);

    this.currentMapId = 'endless_tower';
    setActiveMap('endless_tower');
    this.worldBuilder.loadMap('endless_tower');
    this.audio.setMap('endless_tower');
    this.audio.setZone('wilderness');
    this.currentZone = 'wilderness';

    this.player.state.mapId = 'endless_tower';
    const spreadOffset = isPartyCoop ? ((this.multiplayer.getMyUid().charCodeAt(0) % 4) - 1.5) * 32 : 0;
    this.player.setPosition(TOWER_ARENA_CENTER.x + spreadOffset, TOWER_ARENA_CENTER.y + 180);
    this.player.stopMovement();
    this.player.fullHeal();
    this.player.model.syncTransform(this.player.x, this.player.y, this.player.facingAngle, 16);
    this.cameraController.snapToTarget(
      this.player.x * WORLD_SCALE,
      getTerrainHeight(this.player.x, this.player.y, 'endless_tower'),
      this.player.y * WORLD_SCALE,
    );

    if (isPartyCoop && partyId) {
      const local = this.buildLocalNetworkState();
      if (local) {
        const leaderUid = this.partySystem.getParty()?.leaderUid ?? partySession?.leaderUid ?? null;
        this.multiplayer.joinRoom(
          `tower_${partyId}`,
          { ...local, uid: this.multiplayer.getMyUid(), updatedAt: Date.now() },
          leaderUid,
        );
      }
    } else {
      // 單人魔塔離開野外同圖房間避免干擾，但保留全服在線名單與聊天連線
      this.multiplayer.leaveRoomKeepPresence();
    }

    this.towerRun = {
      active: true,
      floor,
      remainingMs: 90000,
      floorStartMs: performance.now(),
      monstersTotal: 0,
      clearingCountdownMs: null,
      sessionClearedFloors: 0,
      sessionDropsCount: 0,
      isPartyCoop,
      partyId,
      partySize,
      sessionNonce: partySession?.nonce ?? null,
      lastClearedNonce: null,
    };

    this.audio.playSfx('portal');
    this.spawnTowerFloor(floor, partySize);
    this.vfx.spawnHolyPillar(this.player.x, this.player.y, 58, 0xa855f7, 720);
    this.vfx.spawnRingWave(this.player.x, this.player.y, 120, 0xc084fc, 460);
    this.emitToast(
      isPartyCoop
        ? `🗼【${partySize} 人小隊共鬥】全隊進入無盡魔塔第 ${floor} 層！（怪物血量 +${Math.round((partySize - 1) * 45)}%，各隊員獨立掉寶）`
        : `⚔ 進入無盡魔塔第 ${floor} 層！限時 90 秒清光魔物，每 5 層頭目必掉全職業神裝！`,
      '#c084fc',
    );
    this.emitHudSnapshot();
  }

  private spawnTowerFloor(floor: number, partySize = 1): void {
    if (!this.player) return;
    if (this.towerRun.isPartyCoop && this.multiplayer.isHost()) {
      this.multiplayer.resetRoomMonsters();
    }
    for (const m of this.monsters) m.dispose();
    this.monsters = [];
    for (const p of this.projectiles) p.destroy();
    this.projectiles = [];

    const isBoss = floor % 5 === 0;
    const cx = TOWER_ARENA_CENTER.x;
    const cy = TOWER_ARENA_CENTER.y;
    // 組隊共鬥每多 1 人怪物血量 +45%，維持刺激挑戰感
    const partyHpScale = 1 + Math.max(0, partySize - 1) * 0.45;

    const spreadOffset = this.towerRun.isPartyCoop
      ? ((this.multiplayer.getMyUid().charCodeAt(0) % 4) - 1.5) * 32
      : 0;
    this.player.setPosition(cx + spreadOffset, cy + 175);
    this.player.stopMovement();
    this.player.model.syncTransform(this.player.x, this.player.y, -Math.PI / 2, 16);
    this.cameraController.snapToTarget(
      this.player.x * WORLD_SCALE,
      getTerrainHeight(this.player.x, this.player.y, 'endless_tower'),
      this.player.y * WORLD_SCALE,
    );

    // 4 階段階梯成長倍率（1–10F +12%/+8%；11–25F +16%/+11%；26–40F +20%/+13%；41–50F +24%/+15%）
    const f1 = Math.min(floor - 1, 9);
    const f2 = Math.max(0, Math.min(floor - 10, 15));
    const f3 = Math.max(0, Math.min(floor - 25, 15));
    const f4 = Math.max(0, floor - 40);
    const floorHpFactor = 1 + f1 * 0.12 + f2 * 0.16 + f3 * 0.2 + f4 * 0.24;
    const floorAtkFactor = 1 + f1 * 0.08 + f2 * 0.11 + f3 * 0.13 + f4 * 0.15;
    const floorSpeedMult = floor >= 41 ? 1.18 : floor >= 26 ? 1.1 : 1.0;
    const floorAtkIntMult = floor >= 41 ? 0.84 : floor >= 26 ? 0.9 : 1.0;

    if (isBoss) {
      const cycle = (Math.floor(floor / 5) - 1) % 3;
      const bossId: MonsterId =
        cycle === 0 ? 'boss_lich' : cycle === 1 ? 'boss_frost_dragon' : 'boss_flame_dragon';
      const baseLv = MONSTER_CONFIGS[bossId].level;
      const targetLv = Math.max(8, floor + 4);
      // 每 5 層強化頭目額外 HP ×1.35 與大招強化，並與隊伍人數縮放疊加
      const hpMult = Math.max(0.9, (targetLv / baseLv) * floorHpFactor * 1.35) * partyHpScale;
      const atkMult = Math.max(0.85, (targetLv / baseLv) * floorAtkFactor * 1.18);
      const defMult = Math.max(0.85, (targetLv / baseLv) * (1 + floor * 0.015));

      this.monsters.push(
        new Monster3D(`tower_f${floor}_boss`, this.scene, this.vfx, bossId, cx, cy - 110, {
          level: targetLv,
          hpMult,
          atkMult,
          defMult,
          speedMult: floorSpeedMult,
          attackIntervalMult: floorAtkIntMult,
          bossCastCdMult: floor >= 30 ? 0.78 : 0.88,
          namePrefix: `[${floor}F 魔塔頭目] `,
          noRespawn: true,
        }),
      );
      this.audio.playSfx('bossWarn');
      this.vfx.spawnHolyPillar(cx, cy - 110, 85, 0xa855f7, 750);
    } else {
      const pool: MonsterId[] =
        floor <= 15
          ? ['slime', 'wolf', 'goblin', 'skeleton']
          : floor <= 30
            ? ['ice_wolf', 'frost_giant', 'skeleton']
            : ['lava_lizard', 'flame_golem', 'frost_giant'];
      const count = Math.min(6, 4 + Math.floor(floor / 14));
      for (let i = 0; i < count; i++) {
        const mId = pool[(floor + i) % pool.length];
        const baseLv = MONSTER_CONFIGS[mId].level;
        const targetLv = Math.max(5, floor + 2);
        const hpMult = Math.max(0.85, (targetLv / baseLv) * floorHpFactor) * partyHpScale;
        const atkMult = Math.max(0.8, (targetLv / baseLv) * floorAtkFactor);
        const defMult = Math.max(0.8, (targetLv / baseLv) * (1 + floor * 0.012));

        const ang = -Math.PI + ((i + 0.5) / count) * Math.PI * 1.15;
        const r = 160 + (i % 2) * 55;
        const sx = cx + Math.cos(ang) * r;
        const sy = cy + Math.sin(ang) * r - 35;

        this.monsters.push(
          new Monster3D(`tower_f${floor}_m${i}`, this.scene, this.vfx, mId, sx, sy, {
            level: targetLv,
            hpMult,
            atkMult,
            defMult,
            speedMult: floorSpeedMult,
            attackIntervalMult: floorAtkIntMult,
            noRespawn: true,
          }),
        );
      }
    }

    this.towerRun.floor = floor;
    this.towerRun.remainingMs = 90000;
    this.towerRun.floorStartMs = performance.now();
    this.towerRun.monstersTotal = this.monsters.length;
    this.towerRun.clearingCountdownMs = null;
  }

  private handleTowerFloorCleared(dropX: number, dropY: number): void {
    if (!this.player || !this.towerRun.active) return;
    const floor = this.towerRun.floor;
    const isBoss = floor % 5 === 0;
    const clearMs = Math.max(500, Math.round(performance.now() - this.towerRun.floorStartMs));

    this.towerRun.sessionClearedFloors += 1;

    // 過關自動回復 30% HP/MP
    this.player.healHp(Math.round(this.player.derived.maxHp * 0.3), true);
    this.player.state.mp = Math.min(
      this.player.derived.maxMp,
      this.player.state.mp + Math.round(this.player.derived.maxMp * 0.3),
    );

    // 紀錄最高通關層數並提交魔塔排行榜
    if (floor > this.player.state.highestTowerFloor) {
      this.player.state.highestTowerFloor = floor;
      const gMeta = GuildSystem.getMyGuildMeta();
      void LeaderboardSystem.submitBestScore({
        boardId: 'tower_floor',
        characterName: this.player.state.characterName,
        classId: this.player.state.classId,
        level: this.player.state.level,
        score: floor,
        clearTimeMs: clearMs,
        guildTag: gMeta.guildTag,
        guildColor: gMeta.guildColor,
      });
    }

    // 魔塔每 5 層頭目通關自動為公會貢獻經驗
    if (isBoss) {
      const guildBossExp = 50 + floor * 2;
      void GuildSystem.contributeBossKillExp(
        guildBossExp,
        this.player.state.characterName,
        `通關魔塔第 ${floor} 層頭目`,
      );
    }

    // 魔塔掉寶階梯（普通層 35%–60% 隨機職業裝備；每 5 層頭目 100% 必掉全職業專屬神裝！套用全服掉寶倍率）
    const srv = getServerEventSettings();
    const srvDropMult = Number.isFinite(srv.dropMultiplier) && srv.dropMultiplier > 0 ? srv.dropMultiplier : 1;
    const baseDropChance = isBoss ? 1.0 : 0.35 + ((floor - 1) / 49) * 0.25;
    const dropChance = Math.min(1, baseDropChance * srvDropMult);
    if (Math.random() <= dropChance) {
      this.spawnTowerRewardLoot(floor, isBoss, dropX, dropY);
    }

    // 魔塔 15 / 25 / 35 層以上額外機率掉落高階寵物蛋
    const petDropBoost = (1 + (getPetBonuses(this.player.state.equippedPetId).dropRatePct ?? 0) / 100) * srvDropMult;
    if (floor >= 35 && Math.random() < (isBoss ? 0.24 : 0.06) * petDropBoost) {
      this.grantPetUnlockOrDuplicate('abyss_mini_dragon');
    } else if (floor >= 25 && Math.random() < (isBoss ? 0.22 : 0.06) * petDropBoost) {
      this.grantPetUnlockOrDuplicate('mini_frost_dragon');
    } else if (floor >= 15 && Math.random() < (isBoss ? 0.2 : 0.06) * petDropBoost) {
      this.grantPetUnlockOrDuplicate('golden_mimic');
    }

    this.saveProgressSilent(true);

    if (floor >= 50) {
      this.audio.playSfx('dropMythic');
      this.emitToast(
        '👑 傳奇登頂！已通關無盡魔塔第 50 層！3 秒後攜帶所有戰利品凱旋回城！',
        '#ef4444',
      );
      this.towerRun.clearingCountdownMs = 3500;
    } else {
      this.audio.playSfx('levelUp');
      this.emitToast(
        `✦ 第 ${floor} 層通關！已回 30% 血魔，3 秒後進入第 ${floor + 1} 層（可隨時點「領獎撤退」回城）`,
        '#c084fc',
      );
      this.towerRun.clearingCountdownMs = 3000;
    }
  }

  private spawnTowerRewardLoot(floor: number, isBoss: boolean, x: number, y: number): void {
    const quality = rollTowerFloorQuality(floor, isBoss);
    const qMeta = EQUIP_QUALITY_META[quality];
    const allClasses: ClassId[] = ['warrior', 'thief', 'archer', 'wizard', 'priest'];
    const randomClass = allClasses[Math.floor(Math.random() * allClasses.length)];

    // 每 5 層頭目層或神話紅裝必定抽取「魔塔全職業專屬裝備池」
    const rollWeapon = Math.random() < 0.5;
    if (isBoss || quality === 'mythic' || Math.random() < 0.35) {
      if (rollWeapon) {
        const wCfg = getRandomTowerExclusiveWeapon();
        const affixes = rollAffixesForTier(wCfg.tier, quality);
        this.lootDrops.push(
          new LootDrop3D(this.scene, x, y, {
            kind: 'weapon',
            weapon: {
              uid: createWeaponUid(wCfg.id),
              weaponId: wCfg.id,
              enhanceLevel: 0,
              bonusAttackFromSmithing: 0,
              quality,
              affixes,
            },
          }),
        );
        this.playDropSfxForQuality(quality);
        if (quality === 'mythic') {
          this.emitToast(
            `🔥【神話紅裝降臨！】魔塔掉落專屬武器「${wCfg.name}」（限${CLASS_CONFIGS[wCfg.classId].name}）！快拾取沖天紅光柱！`,
            qMeta.color,
          );
        }
      } else {
        const gCfg = getRandomTowerExclusiveGear();
        const affixes = rollAffixesForTier(gCfg.tier, quality);
        this.lootDrops.push(
          new LootDrop3D(this.scene, x, y, {
            kind: 'gear',
            gearId: gCfg.id,
            roll: { quality, affixes },
          }),
        );
        this.playDropSfxForQuality(quality);
        if (quality === 'mythic') {
          const reqLabel = gCfg.requiredClass ? CLASS_CONFIGS[gCfg.requiredClass].name : '全職業';
          this.emitToast(
            `🔥【神話紅裝降臨！】魔塔掉落專屬防具「${gCfg.name}」（限${reqLabel}）！快拾取沖天紅光柱！`,
            qMeta.color,
          );
        }
      }
      return;
    }

    // 一般魔塔層隨機全職業裝備
    const tier: 1 | 2 | 3 | 4 | 5 =
      floor < 8 ? 2 : floor < 16 ? 3 : floor < 28 ? 4 : 5;
    if (rollWeapon) {
      const wCfg = getClassWeaponForTier(randomClass, tier);
      const affixes = rollAffixesForTier(wCfg.tier, quality);
      this.lootDrops.push(
        new LootDrop3D(this.scene, x, y, {
          kind: 'weapon',
          weapon: {
            uid: createWeaponUid(wCfg.id),
            weaponId: wCfg.id,
            enhanceLevel: 0,
            bonusAttackFromSmithing: 0,
            quality,
            affixes,
          },
        }),
      );
    } else {
      const pool = SHOP_GEAR_LIST.filter((g) => g.tier <= tier);
      const gCfg = pool[Math.floor(Math.random() * pool.length)] ?? SHOP_GEAR_LIST[0];
      const affixes = rollAffixesForTier(gCfg.tier, quality);
      this.lootDrops.push(
        new LootDrop3D(this.scene, x, y, {
          kind: 'gear',
          gearId: gCfg.id,
          roll: { quality, affixes },
        }),
      );
    }
    this.playDropSfxForQuality(quality);
  }

  private updateTowerLoop(deltaMs: number): void {
    if (!this.towerRun.active || !this.player) return;

    const isLeaderOrSolo = !this.towerRun.isPartyCoop || this.multiplayer.isHost();

    if (this.towerRun.clearingCountdownMs !== null) {
      this.towerRun.clearingCountdownMs -= deltaMs;
      if (this.towerRun.clearingCountdownMs <= 0) {
        // 進下一層或結束前自動幫玩家吸取場上尚未拾取的所有光柱戰利品
        for (const drop of this.lootDrops) {
          if (!drop.collected) {
            this.collectLootDrop(drop, false);
            drop.dispose();
          }
        }
        this.lootDrops = [];

        if (this.towerRun.floor >= 50) {
          this.retreatFromTower('victory');
        } else if (isLeaderOrSolo) {
          const nextFloor = this.towerRun.floor + 1;
          const curPartySize = this.towerRun.isPartyCoop ? this.partySystem.getPartySize() : 1;
          this.towerRun.partySize = curPartySize;
          if (this.towerRun.isPartyCoop) {
            this.partySystem.advancePartyTowerFloor(nextFloor);
          }
          this.spawnTowerFloor(nextFloor, curPartySize);
          this.emitToast(`⚔ 進入無盡魔塔第 ${this.towerRun.floor} 層！`, '#c084fc');
          this.emitHudSnapshot();
        } else {
          // 非房主隊友靜待房主推進至下一層
          this.towerRun.clearingCountdownMs = null;
        }
      }
      return;
    }

    this.towerRun.remainingMs -= deltaMs;
    if (this.towerRun.remainingMs <= 0) {
      this.towerRun.remainingMs = 0;
      this.retreatFromTower('timeout');
    }
  }

  private retreatFromTower(reason: 'retreat' | 'death' | 'timeout' | 'victory'): void {
    if (!this.player) return;
    // 自動回收場上殘留戰利品，確保玩家不虧損
    for (const drop of this.lootDrops) {
      if (!drop.collected) {
        this.collectLootDrop(drop, true);
        drop.dispose();
      }
    }
    this.lootDrops = [];

    if (this.towerRun.isPartyCoop && this.partySystem.isLeader()) {
      this.partySystem.endPartyTowerSession();
    }

    const cleared = this.towerRun.sessionClearedFloors;
    const drops = this.towerRun.sessionDropsCount;
    const reachedFloor = this.towerRun.floor;
    this.towerRun.active = false;
    this.towerRun.clearingCountdownMs = null;
    this.towerRun.isPartyCoop = false;
    this.towerRun.partyId = null;
    this.towerRun.sessionNonce = null;
    this.towerRun.lastClearedNonce = null;

    this.player.fullHeal();
    this.teleportToMap('dawn_town', true);
    this.syncCombatPowerLeaderboard();

    if (reason === 'victory') {
      this.emitToast(
        `👑 凱旋歸來！征服無盡魔塔 50 層（本次通關 ${cleared} 層、獲得 ${drops} 件裝備）！`,
        '#fde047',
      );
    } else if (reason === 'death') {
      this.emitToast(
        `🛡 於魔塔第 ${reachedFloor} 層力竭（不扣經驗），已帶回 ${drops} 件戰利品安全返回晨光鎮！`,
        '#fca5a5',
      );
    } else if (reason === 'timeout') {
      this.emitToast(
        `⌛ 魔塔第 ${reachedFloor} 層限時已到（不扣經驗），已結算 ${drops} 件戰利品返回晨光鎮！`,
        '#fbbf24',
      );
    } else {
      this.emitToast(
        `🏆 已安全撤離無盡魔塔（本次通關 ${cleared} 層、帶回 ${drops} 件裝備）！`,
        '#4ade80',
      );
    }
    this.emitHudSnapshot();
  }

  // ==================== 第 10 階段：5 階試煉關卡副本（Lv.10–50・三星評價） ====================

  private startTrialStage(trialId: TrialId): void {
    if (!this.player) return;
    const stage = TRIAL_STAGE_MAP[trialId];
    if (!stage) return;

    this.player.dismount();
    this.miningSystem.cancel();
    this.skillSystem.reset();
    this.vfx.clear();
    this.onClearOverlay?.();
    this.unloadAllMapEntities(false);

    // 結束殘留魔塔狀態（若有）
    this.towerRun.active = false;
    this.towerRun.clearingCountdownMs = null;
    this.towerRun.isPartyCoop = false;
    this.towerRun.partyId = null;

    // 單人試煉重用無盡魔塔圓形 3D 競技場，離開野外同圖房間但保留全服在線名單與聊天連線
    this.multiplayer.leaveRoomKeepPresence();

    this.currentMapId = 'endless_tower';
    setActiveMap('endless_tower');
    this.worldBuilder.loadMap('endless_tower');
    this.audio.setMap('endless_tower');
    this.audio.setZone('wilderness');
    this.currentZone = 'wilderness';

    const cx = TOWER_ARENA_CENTER.x;
    const cy = TOWER_ARENA_CENTER.y;

    this.player.state.mapId = 'endless_tower';
    this.player.setPosition(cx, cy + 180);
    this.player.stopMovement();
    this.player.fullHeal();
    this.player.model.syncTransform(this.player.x, this.player.y, -Math.PI / 2, 16);
    this.cameraController.snapToTarget(
      this.player.x * WORLD_SCALE,
      getTerrainHeight(this.player.x, this.player.y, 'endless_tower'),
      this.player.y * WORLD_SCALE,
    );

    // 依試煉配置生成小怪（前排弧線）與頭目（中後方排開，避免多王重疊）
    const bosses: Array<{ monsterId: MonsterId; hpMult: number; atkMult: number }> = [];
    const mobs: Array<{ monsterId: MonsterId; hpMult: number; atkMult: number }> = [];
    for (const sp of stage.spawns) {
      for (let i = 0; i < sp.count; i++) {
        if (sp.isBoss || MONSTER_CONFIGS[sp.monsterId].isBoss) {
          bosses.push({ monsterId: sp.monsterId, hpMult: sp.hpMult, atkMult: sp.atkMult });
        } else {
          mobs.push({ monsterId: sp.monsterId, hpMult: sp.hpMult, atkMult: sp.atkMult });
        }
      }
    }

    const trialBossCastCdMult =
      stage.id === 'trial_50' ? 0.68 : stage.id === 'trial_40' ? 0.72 : stage.id === 'trial_30' ? 0.85 : 1.0;

    let spawnIdx = 0;
    bosses.forEach((b, i) => {
      const spread = bosses.length === 1 ? 0 : (i - (bosses.length - 1) / 2) * 165;
      const bx = cx + spread;
      const by = cy - 115 - (bosses.length > 1 && i === 1 ? 35 : 0);
      this.monsters.push(
        new Monster3D(`trial_${stage.id}_boss_${spawnIdx++}`, this.scene, this.vfx, b.monsterId, bx, by, {
          level: stage.recommendedLevel,
          hpMult: b.hpMult,
          atkMult: b.atkMult,
          defMult: Math.max(1, b.hpMult * 0.72),
          bossCastCdMult: trialBossCastCdMult,
          namePrefix: `[試煉] `,
          noRespawn: true,
        }),
      );
      this.vfx.spawnHolyPillar(bx, by, 80, 0xef4444, 720);
    });

    mobs.forEach((m, i) => {
      const ang = -Math.PI * 0.85 + ((i + 0.5) / Math.max(1, mobs.length)) * Math.PI * 0.7;
      const r = 145 + (i % 2) * 45;
      const mx = cx + Math.cos(ang) * r;
      const my = cy + Math.sin(ang) * r + 30;
      this.monsters.push(
        new Monster3D(`trial_${stage.id}_mob_${spawnIdx++}`, this.scene, this.vfx, m.monsterId, mx, my, {
          level: stage.recommendedLevel,
          hpMult: m.hpMult,
          atkMult: m.atkMult,
          defMult: Math.max(1, m.hpMult * 0.75),
          namePrefix: `[試煉] `,
          noRespawn: true,
        }),
      );
    });

    this.trialRun = {
      active: true,
      trialId: stage.id,
      remainingMs: stage.timeLimitMs,
      startMs: performance.now(),
      monstersTotal: this.monsters.length,
      completed: false,
    };
    this.lastTrialResult = null;

    this.audio.playSfx('bossWarn');
    this.vfx.spawnRingWave(this.player.x, this.player.y, 130, 0xfbbf24, 500);
    this.emitToast(
      `⚔ 開始【${stage.name}】！限時 ${Math.round(stage.timeLimitMs / 1000)} 秒清光目標（≤45s 奪 3★ 首次雙倍礦石）`,
      '#fde047',
    );
    this.emitHudSnapshot();
  }

  private updateTrialLoop(deltaMs: number): void {
    if (!this.trialRun.active || this.trialRun.completed) return;
    this.trialRun.remainingMs -= deltaMs;
    if (this.trialRun.remainingMs <= 0) {
      this.trialRun.remainingMs = 0;
      this.exitTrialToTown('timeout');
    }
  }

  private handleTrialVictory(): void {
    if (!this.player || !this.trialRun.trialId) return;
    const stage = TRIAL_STAGE_MAP[this.trialRun.trialId];
    if (!stage) return;

    this.trialRun.completed = true;
    const elapsedMs = Math.max(1000, performance.now() - this.trialRun.startMs);
    const clearTimeSec = Math.round((elapsedMs / 1000) * 10) / 10;
    const stars = computeTrialStars(elapsedMs);

    if (!this.player.state.trialBestStars) {
      this.player.state.trialBestStars = {};
    }
    const prevBest = this.player.state.trialBestStars[stage.id] ?? 0;
    const isFirstThreeStar = stars === 3 && prevBest < 3;
    if (stars > prevBest) {
      this.player.state.trialBestStars[stage.id] = stars;
    }

    const oreQty = stage.rewardOreQty * (isFirstThreeStar ? 2 : 1);
    this.player.addGold(stage.rewardGold);
    this.player.addItem(stage.rewardOreId, oreQty);

    // 擲出並直接發放保底裝備至行囊
    const rewardEquip = rollTrialEquipmentReward(stage, this.player.state.classId);
    let isMythicReward = false;
    if (rewardEquip.kind === 'weapon') {
      isMythicReward = rewardEquip.weapon.quality === 'mythic';
      this.player.state.inventory.weapons.push(rewardEquip.weapon);
    } else if (rewardEquip.kind === 'gear') {
      isMythicReward = rewardEquip.roll.quality === 'mythic';
      const gCfg = GEAR_CONFIGS[rewardEquip.gearId];
      if (!this.player.state.ownedGear.includes(rewardEquip.gearId)) {
        this.player.state.ownedGear.push(rewardEquip.gearId);
        this.player.state.gearRolls[rewardEquip.gearId] = rewardEquip.roll;
      } else {
        const prev = this.player.state.gearRolls[rewardEquip.gearId];
        const prevIdx = prev ? EQUIP_QUALITY_ORDER.indexOf(prev.quality) : 0;
        const nextIdx = EQUIP_QUALITY_ORDER.indexOf(rewardEquip.roll.quality);
        if (nextIdx > prevIdx) {
          this.player.state.gearRolls[rewardEquip.gearId] = rewardEquip.roll;
          this.player.recalculateDerivedStats();
        } else if (gCfg) {
          const salvage = getSalvageReward(gCfg.tier, rewardEquip.roll.quality);
          this.player.addGold(salvage.gold);
          this.player.addItem(salvage.oreId, salvage.oreQty);
        }
      }
    }

    this.lastTrialResult = {
      trialId: stage.id,
      stageName: stage.name,
      victory: true,
      stars,
      clearTimeSec,
      isFirstThreeStar,
      rewardGold: stage.rewardGold,
      rewardOreId: stage.rewardOreId,
      rewardOreQty: oreQty,
      rewardEquip,
    };

    this.audio.playSfx(isMythicReward ? 'dropMythic' : 'levelUp');
    this.vfx.spawnHolyPillar(this.player.x, this.player.y, 90, isMythicReward ? 0xef4444 : 0xfbbf24, 900);

    // 試煉關卡專屬坐騎解鎖與寵物機率掉落
    if (stage.id === 'trial_20') {
      this.grantMountUnlock('frost_wolf_king');
    } else if (stage.id === 'trial_40') {
      this.grantMountUnlock('abyss_flame_dragon');
    }
    if (stage.id === 'trial_50' && Math.random() < 0.35) {
      this.grantPetUnlockOrDuplicate('abyss_mini_dragon');
    } else if (Math.random() < 0.22) {
      this.grantPetUnlockOrDuplicate('golden_mimic');
    }

    this.saveProgressSilent(true);
    this.syncCombatPowerLeaderboard();
    this.emitHudSnapshot();
    EventBus.emit(GAME_EVENTS.OPEN_TRIAL_RESULT);
  }

  private exitTrialToTown(reason: 'retreat' | 'death' | 'timeout' | 'victory'): void {
    if (!this.player) return;
    const stageName = this.trialRun.trialId ? TRIAL_STAGE_MAP[this.trialRun.trialId]?.name ?? '試煉關卡' : '試煉關卡';

    this.trialRun.active = false;
    this.trialRun.trialId = null;
    this.trialRun.completed = false;
    this.lastTrialResult = null;

    this.onClearOverlay?.();
    this.player.fullHeal();
    this.teleportToMap('dawn_town', true);
    this.syncCombatPowerLeaderboard();

    if (reason === 'death') {
      this.emitToast(`🛡 於【${stageName}】力竭敗北（不扣經驗），已滿血返回晨光鎮！`, '#fca5a5');
    } else if (reason === 'timeout') {
      this.emitToast(`⌛ 【${stageName}】限時 120 秒已到（不扣經驗），已返回晨光鎮！`, '#fbbf24');
    } else if (reason === 'retreat') {
      this.emitToast(`🏘 已撤離【${stageName}】並返回晨光鎮。`, '#5eead4');
    }
    this.emitHudSnapshot();
  }

  private triggerInteractWithNpc(npc: Npc3D): void {
    if (!this.player) return;
    if (npc.id === 'healer') {
      this.player.fullHeal();
      this.audio.playSfx('heal');
      this.saveProgressSilent(true);
      this.emitToast('治療師艾琳為你完全回復了 HP 與 MP！', '#5eead4');
      this.emitHudSnapshot();
    } else if (npc.id === 'blacksmith') {
      this.player.stopMovement();
      EventBus.emit(GAME_EVENTS.OPEN_BLACKSMITH);
    } else if (npc.id === 'merchant') {
      this.player.stopMovement();
      EventBus.emit(GAME_EVENTS.OPEN_SHOP);
    } else if (npc.id === 'glory_monument') {
      this.player.stopMovement();
      EventBus.emit(GAME_EVENTS.OPEN_LEADERBOARD);
    } else if (npc.id === 'shared_stash') {
      this.player.stopMovement();
      EventBus.emit(GAME_EVENTS.OPEN_SHARED_STASH);
    } else if (npc.id === 'class_mentor') {
      this.player.stopMovement();
      EventBus.emit(GAME_EVENTS.OPEN_CLASS_PROMOTION);
    }
  }

  private triggerInteractWithPortal(portal: Portal3D): void {
    if (!this.player) return;
    this.player.stopMovement();
    this.audio.playSfx('portal');
    if (portal.placement.theme === 'tower') {
      EventBus.emit(GAME_EVENTS.OPEN_TOWER_ENTRY);
    } else {
      EventBus.emit(GAME_EVENTS.OPEN_PORTAL);
    }
  }

  private triggerInteractWithOre(node: ResourceNode3D): void {
    if (!this.player || !node.isAvailable()) return;
    if (!this.miningSystem.isMining()) {
      const started = this.miningSystem.startMining(
        node,
        this.player.x,
        this.player.y,
        this.player.state.professions.mining.level,
      );
      if (started) {
        this.audio.playSfx('mine');
        this.player.stopMovement();
        this.emitHudSnapshot();
      }
    }
  }

  private handleInteract(): void {
    if (!this.player) return;
    if (this.nearbyNpc) {
      this.triggerInteractWithNpc(this.nearbyNpc);
      return;
    }
    if (this.nearbyPortal) {
      this.triggerInteractWithPortal(this.nearbyPortal);
      return;
    }
    if (this.nearbyNode && this.nearbyNode.isAvailable()) {
      this.triggerInteractWithOre(this.nearbyNode);
    }
  }

  private handleUseHpPotion(): void {
    if (!this.player) return;
    const res = this.player.useHpPotion();
    if (res.used) this.audio.playSfx('heal');
    this.emitToast(res.message, res.used ? '#4ade80' : '#fca5a5');
    if (res.used) this.emitHudSnapshot();
  }

  private handleUseMpPotion(): void {
    if (!this.player) return;
    const res = this.player.useMpPotion();
    if (res.used) this.audio.playSfx('heal');
    this.emitToast(res.message, res.used ? '#60a5fa' : '#fca5a5');
    if (res.used) this.emitHudSnapshot();
  }

  private driveAutoMovementToward(tx: number, ty: number, stopDist: number, deltaMs: number): 'arrived' | 'moving' | 'stuck' {
    if (!this.player) return 'stuck';
    const dx = tx - this.player.x;
    const dy = ty - this.player.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= stopDist) {
      this.player.stopMovement();
      this.autoMoveStuckMs = 0;
      this.lastAutoMoveDist = Infinity;
      return 'arrived';
    }

    if (this.lastAutoMoveDist - dist < 1.2) {
      this.autoMoveStuckMs += deltaMs;
      if (this.autoMoveStuckMs >= 420) {
        this.player.stopMovement();
        this.autoMoveStuckMs = 0;
        this.lastAutoMoveDist = Infinity;
        return 'stuck';
      }
    } else {
      this.autoMoveStuckMs = 0;
      this.lastAutoMoveDist = dist;
    }

    const dirX = dx / dist;
    const dirY = dy / dist;
    this.player.setMovement(dirX, dirY);
    return 'moving';
  }

  private update(deltaMs: number): void {
    if (this.hitStopMs > 0) {
      this.hitStopMs = Math.max(0, this.hitStopMs - deltaMs);
      this.cameraController.update(deltaMs);
      return;
    }

    const dtSec = deltaMs / 1000;

    if (this.comboTimerMs > 0) {
      this.comboTimerMs = Math.max(0, this.comboTimerMs - deltaMs);
      if (this.comboTimerMs === 0) this.comboCount = 0;
    }
    if (this.recallCooldownMs > 0) {
      this.recallCooldownMs = Math.max(0, this.recallCooldownMs - deltaMs);
    }
    if (this.rallyCooldownMs > 0) {
      this.rallyCooldownMs = Math.max(0, this.rallyCooldownMs - deltaMs);
    }

    if (this.isPlaying && !this.isModalOpen && !this.isChatFocused) {
      if (this.keysDown.has('KeyQ')) this.cameraController.rotateBy(dtSec * 2.0);
      if (this.keysDown.has('KeyE')) this.cameraController.rotateBy(-dtSec * 2.0);
    }

    if (this.isPlaying && this.player) {
      // 每 30 秒自動存檔
      this.autoSaveTimerMs += deltaMs;
      if (this.autoSaveTimerMs >= 30000) {
        this.autoSaveTimerMs = 0;
        this.saveProgressSilent(true);
      }

      if (!this.isModalOpen && !this.isChatFocused) {
        let sx = this.touchMove.x;
        let sy = this.touchMove.y;
        if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) sx -= 1;
        if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) sx += 1;
        if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) sy -= 1;
        if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) sy += 1;

        const hasManualMove = Math.abs(sx) > 0.01 || Math.abs(sy) > 0.01;
        if (hasManualMove) {
          // 鍵盤 WASD／方向鍵或觸控搖桿隨時立即接管控制，取消滑鼠自動尋路與自動追打
          this.clearClickActions(true);
          this.autoBattle.notifyManualInput(1500);
          const worldDir = this.cameraController.screenInputToWorldDir(sx, sy);
          this.player.setMovement(worldDir.x, worldDir.y, sx);
        } else if (this.pendingInteractTarget) {
          const pending = this.pendingInteractTarget;
          if (pending.kind === 'ore' && !pending.target.isAvailable()) {
            this.clearClickActions(false);
            this.player.stopMovement();
          } else {
            const stopDist = pending.kind === 'portal' ? 102 : pending.kind === 'npc' ? 96 : 86;
            const status = this.driveAutoMovementToward(pending.target.x, pending.target.y, stopDist, deltaMs);
            if (status === 'arrived') {
              this.pendingInteractTarget = null;
              if (pending.kind === 'npc') this.triggerInteractWithNpc(pending.target);
              else if (pending.kind === 'portal') this.triggerInteractWithPortal(pending.target);
              else this.triggerInteractWithOre(pending.target);
            } else if (status === 'stuck') {
              this.pendingInteractTarget = null;
            }
          }
        } else if (this.lockedMonster) {
          const m = this.lockedMonster;
          if (!m.isAlive()) {
            this.lockedMonster = null;
            this.player.stopMovement();
          } else {
            const effRange = Math.max(58, this.player.classConfig.attackRange + m.config.bodyRadius - 10);
            const dist = Math.hypot(m.x - this.player.x, m.y - this.player.y);
            if (dist <= effRange) {
              this.player.stopMovement();
              this.autoMoveStuckMs = 0;
              this.lastAutoMoveDist = Infinity;
              const ang = Math.atan2(m.y - this.player.y, m.x - this.player.x);
              this.player.aimAt(ang, this.cameraController.yaw);
              if (this.player.basicAttackCooldownMs <= 0) {
                this.performBasicAttack(ang);
              }
            } else {
              const status = this.driveAutoMovementToward(m.x, m.y, effRange * 0.92, deltaMs);
              if (status === 'stuck') {
                this.lockedMonster = null;
              }
            }
          }
        } else if (this.clickMoveTarget) {
          const status = this.driveAutoMovementToward(
            this.clickMoveTarget.x,
            this.clickMoveTarget.y,
            14,
            deltaMs,
          );
          if (status !== 'moving') {
            this.clickMoveTarget = null;
          }
        } else if (!this.autoBattle.isEnabled()) {
          this.player.stopMovement();
        }

        // 自動掛機 AI（支援野外、無盡魔塔、試煉關卡；手動移動時自動暫停 1.5 秒仍維持自動喝水）
        if (this.autoBattle.isEnabled()) {
          const myParty = this.partySystem.getParty();
          const myUid = this.multiplayer.getMyUid();
          let teammateLowHp = false;
          if (myParty) {
            for (const mem of Object.values(myParty.members)) {
              if (mem.uid === myUid || mem.mapId !== this.currentMapId) continue;
              if (mem.maxHp > 0 && mem.hp / mem.maxHp < 0.6) {
                teammateLowHp = true;
                break;
              }
            }
          }
          this.autoBattle.update(deltaMs, {
            player: this.player,
            monsters: this.monsters,
            lootDrops: this.lootDrops,
            skillSystem: this.skillSystem,
            cameraYaw: this.cameraController.yaw,
            inSafeZone: this.isPlayerInSafeZone(),
            teammateLowHp,
            onMoveToward: (tx, ty, stopDist, dt) => {
              this.driveAutoMovementToward(tx, ty, stopDist, dt);
            },
            onMoveDirection: (dirX, dirY) => {
              this.player?.setMovement(dirX, dirY);
            },
            onBasicAttack: (aimAngle) => {
              this.performBasicAttack(aimAngle);
            },
            onCastSkillSlot: (slotIndex, aimAngle) => this.castSkillSlot(slotIndex, aimAngle),
            onCastUltimate: (aimAngle) => this.castUltimate(aimAngle),
            onUseHpPotion: () => {
              if (!this.player) return false;
              const res = this.player.useHpPotion();
              if (res.used) {
                this.audio.playSfx('heal');
                this.emitHudSnapshot();
              }
              return res.used;
            },
            onUseMpPotion: () => {
              if (!this.player) return false;
              const res = this.player.useMpPotion();
              if (res.used) {
                this.audio.playSfx('heal');
                this.emitHudSnapshot();
              }
              return res.used;
            },
          });

          this.autoBattleHudTickMs += deltaMs;
          if (this.autoBattleHudTickMs >= 1000) {
            this.autoBattleHudTickMs = 0;
            this.emitHudSnapshot();
          }
        }
      } else {
        this.player.stopMovement();
      }

      // 更新滑鼠鎖定怪物腳底紅色旋轉鎖定光環
      this.vfx.updateTargetLockRing(
        this.lockedMonster && this.lockedMonster.isAlive()
          ? {
              x: this.lockedMonster.x,
              y: this.lockedMonster.y,
              bodyRadius: this.lockedMonster.config.bodyRadius,
            }
          : null,
        deltaMs,
      );

      this.player.update(deltaMs, this.cameraController.yaw);
      this.skillSystem.update(deltaMs);
      this.skillSystem.updateSummons(deltaMs, {
        scene: this.scene,
        vfx: this.vfx,
        player: this.player,
        monsters: this.monsters,
        projectiles: this.projectiles,
        aimAngle: this.player.facingAngle,
        cameraYaw: this.cameraController.yaw,
        onMonsterKilled: (m) => this.handleMonsterKilled(m),
        onApplyDamage: (m, payload) => this.applyLocalDamageToMonster(m, payload),
      });

      for (const rp of this.remotePlayersMap.values()) {
        rp.update(deltaMs);
      }

      const nowMs = Date.now();
      const localNet = this.buildLocalNetworkState();
      if (localNet) {
        this.multiplayer.syncLocalPlayer(localNet, nowMs);
      }
      const localPartyProfile = this.buildLocalPartyProfile();
      if (localPartyProfile) {
        this.partySystem.syncLocalMemberState(localPartyProfile, nowMs);
      }

      const playerY = getTerrainHeight(this.player.x, this.player.y, this.currentMapId);
      this.cameraController.setFollowTarget(
        this.player.x * WORLD_SCALE,
        playerY,
        this.player.y * WORLD_SCALE,
      );

      const mapCfg = MAP_CONFIGS[this.currentMapId];
      const nowZone: ZoneId = isInsideSafeZone(this.player.x, this.player.y, this.currentMapId)
        ? 'town'
        : 'wilderness';
      if (nowZone !== this.currentZone) {
        this.currentZone = nowZone;
        this.audio.setZone(nowZone);
        this.emitToast(
          nowZone === 'town'
            ? `進入安全區：${mapCfg.safeZoneLabel}`
            : `離開安全區：進入${mapCfg.wildZoneLabel}！`,
          nowZone === 'town' ? '#5eead4' : '#fbbf24',
        );
        this.emitHudSnapshot();
      }

      if (this.towerRun.active) {
        this.updateTowerLoop(deltaMs);
      }
      if (this.trialRun.active) {
        this.updateTrialLoop(deltaMs);
      }

      const shouldSimulateMonsters =
        this.multiplayer.isHost() ||
        (this.towerRun.active && !this.towerRun.isPartyCoop) ||
        this.trialRun.active;

      if (shouldSimulateMonsters) {
        for (const m of this.monsters) {
          const wasCasting = Boolean(m.castingLabel);
          m.update(
            deltaMs,
            this.cameraController.yaw,
            this.player,
            (attacker) => {
              if (!this.player) return;
              const hit = this.player.takeDamage(
                attacker.getEffectiveAttack(),
                attacker.x,
                attacker.y,
              );
              if (hit.reflectedDamage && hit.reflectedDamage > 0 && attacker.isAlive()) {
                const refRes = this.applyLocalDamageToMonster(attacker, {
                  rawAttack: hit.reflectedDamage,
                  critChance: 0,
                  multiplier: 1,
                  sourceX: this.player.x,
                  sourceY: this.player.y,
                  options: { ignoreDefenseRatio: 1, knockbackForce: 60 },
                });
                this.vfx.spawnFloatingText(attacker.x, attacker.y, `🛡️反傷 ${hit.reflectedDamage}`, '#fde047', 15, 2.75);
                if (refRes.killed) {
                  this.handleMonsterKilled(attacker);
                }
              }
              if (hit.tookDamage) {
                this.audio.playSfx('hit');
                // 怪物近戰附加狀態（寒霜巨人緩速／熔岩怪灼燒）
                const st = attacker.config.onHitPlayerStatus;
                if (st && Math.random() <= st.chance) {
                  if (st.type === 'chilled') {
                    this.player.applyBuff('chilled', '❄ 寒霜緩速', '#38bdf8', st.durationMs, 1);
                  } else if (st.type === 'burning') {
                    this.player.applyBuff('burning', '🔥 熔岩灼燒', '#fb923c', st.durationMs, 1);
                  }
                }
                if (this.miningSystem.isMining()) {
                  this.miningSystem.cancel();
                  this.emitToast('受到攻擊，挖礦已中斷！', '#fca5a5');
                }
              }
              if (hit.died) {
                this.autoBattle.setEnabled(false);
                this.miningSystem.cancel();
                if (this.towerRun.active) {
                  this.retreatFromTower('death');
                } else if (this.trialRun.active) {
                  this.exitTrialToTown('death');
                } else {
                  this.player.respawnInTown();
                  if (this.currentMapId !== 'dawn_town') {
                    this.teleportToMap('dawn_town', true);
                  }
                  this.emitToast('你已力竭倒下，已送回晨光鎮廣場復活！', '#f87171');
                }
              }
              if (hit.tookDamage) this.emitHudSnapshot();
            },
            (killedMonster) => this.handleMonsterKilled(killedMonster),
          );
          if (!wasCasting && m.castingLabel) {
            this.audio.playSfx('bossWarn');
          }
        }

        if (
          this.multiplayer.isOnline() &&
          !this.trialRun.active &&
          (!this.towerRun.active || this.towerRun.isPartyCoop)
        ) {
          this.multiplayer.syncHostMonsters(
            this.monsters.map((m) => m.toNetworkState()),
            nowMs,
          );
        }
      } else {
        for (const m of this.monsters) {
          const wasCasting = Boolean(m.castingLabel);
          m.updateRemote(deltaMs, this.player);
          if (!wasCasting && m.castingLabel) {
            this.audio.playSfx('bossWarn');
          }
        }
      }

      for (let i = this.projectiles.length - 1; i >= 0; i--) {
        const alive = this.projectiles[i].update(deltaMs, this.monsters, (monster, killed) => {
          this.registerComboHit(false);
          if (killed) this.handleMonsterKilled(monster);
        });
        if (!alive) this.projectiles.splice(i, 1);
      }

      for (let i = this.lootDrops.length - 1; i >= 0; i--) {
        const drop = this.lootDrops[i];
        const picked = drop.update(deltaMs, this.player.x, this.player.y);
        if (picked) {
          this.collectLootDrop(drop, false);
          this.lootDrops.splice(i, 1);
          this.emitHudSnapshot();
        } else if (drop.collected) {
          this.lootDrops.splice(i, 1);
        }
      }

      if (this.localPet) {
        this.localPet.update(
          deltaMs,
          this.player.x,
          this.player.y,
          this.player.facingAngle,
          this.lootDrops,
          (drop) => {
            if (!drop.collected) {
              drop.collected = true;
              drop.dispose();
              this.collectLootDrop(drop, false);
              const idx = this.lootDrops.indexOf(drop);
              if (idx >= 0) this.lootDrops.splice(idx, 1);
              this.emitHudSnapshot();
            }
          },
        );
      }

      this.updateNearbyInteractables();

      const miningUpdate = this.miningSystem.update(
        deltaMs,
        this.player.x,
        this.player.y,
        this.player.state.professions.mining,
      );
      if (miningUpdate.interrupted) {
        this.emitToast('移動中斷了挖礦採集。', '#cbd5e1');
        this.emitHudSnapshot();
      } else if (miningUpdate.completed) {
        const res = miningUpdate.completed;
        const oreCfg = ITEM_CONFIGS[res.oreType];
        this.player.addItem(res.oreType, res.oreGained);
        this.audio.playSfx('coin');
        const bonusStr = res.isBonusYield ? '（雙倍暴擊！）' : '';
        const textCol =
          res.oreType === 'dragon_crystal'
            ? '#fb7185'
            : res.oreType === 'mithril_ore'
              ? '#7dd3fc'
              : '#93c5fd';
        this.vfx.spawnFloatingText(
          this.player.x,
          this.player.y,
          `+${res.oreGained} ${oreCfg.name}${bonusStr}`,
          textCol,
          16,
          2.9,
        );
        this.emitToast(
          `採集完成！獲得 ${res.oreGained} 個${oreCfg.name}${bonusStr}，挖礦經驗 +${res.expGained}`,
          textCol,
        );
        if (res.oreType === 'iron_ore') {
          this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'mine_ore', 1));
        } else if (res.oreType === 'mithril_ore') {
          this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'mine_mithril', 1));
        } else if (res.oreType === 'dragon_crystal') {
          this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'mine_crystal', 1));
        }
        if (res.leveledUp) {
          this.audio.playSfx('levelUp');
          this.vfx.spawnRingWave(this.player.x, this.player.y, 75, 0x38bdf8, 340);
          this.emitToast(`挖礦熟練度提升至 Lv.${res.newLevel}（採集更快、雙倍機率提升）！`, '#fde047');
        }
        this.saveProgressSilent(true);
        this.emitHudSnapshot();
      }

      this.hudEmitTimerMs += deltaMs;
      if (this.hudEmitTimerMs >= 75) {
        this.hudEmitTimerMs = 0;
        this.emitHudSnapshot();
      }
    }

    this.cameraController.update(deltaMs);
    for (const npc of this.npcs) npc.update(deltaMs, this.cameraController.yaw);
    for (const portal of this.portals) portal.update(deltaMs);
    for (const node of this.resourceNodes) node.update(deltaMs);
    this.vfx.update(deltaMs);

    const focusX = this.player ? this.player.x * WORLD_SCALE : 22;
    const focusZ = this.player ? this.player.y * WORLD_SCALE : 35;
    this.worldBuilder.update(deltaMs, focusX, focusZ);

    const vp = this.getViewportSize();
    this.onFrameOverlay?.({
      camera: this.cameraController.camera,
      viewportWidth: vp.width,
      viewportHeight: vp.height,
      npcs: this.isPlaying ? this.npcs : [],
      portals: this.isPlaying ? this.portals : [],
      monsters: this.isPlaying ? this.monsters : [],
      ores: this.isPlaying ? this.resourceNodes : [],
      player: this.isPlaying ? this.player : null,
      localPet: this.isPlaying ? this.localPet : null,
      remotePlayers: this.isPlaying ? Array.from(this.remotePlayersMap.values()) : [],
    });
  }

  private updateNearbyInteractables(): void {
    if (!this.player) return;

    let bestNpc: Npc3D | null = null;
    let bestNpcDist = 110;
    for (const npc of this.npcs) {
      const d = Math.hypot(npc.x - this.player.x, npc.y - this.player.y);
      npc.setHighlight(false);
      if (d <= bestNpcDist) {
        bestNpcDist = d;
        bestNpc = npc;
      }
    }
    if (bestNpc) bestNpc.setHighlight(true);
    this.nearbyNpc = bestNpc;

    let bestPortal: Portal3D | null = null;
    let bestPortalDist = 115;
    for (const portal of this.portals) {
      const d = Math.hypot(portal.x - this.player.x, portal.y - this.player.y);
      portal.setHighlight(false);
      if (d <= bestPortalDist) {
        bestPortalDist = d;
        bestPortal = portal;
      }
    }
    if (!bestNpc && bestPortal) bestPortal.setHighlight(true);
    this.nearbyPortal = bestNpc ? null : bestPortal;

    let bestNode: ResourceNode3D | null = null;
    let bestNodeDist = 100;
    for (const node of this.resourceNodes) {
      node.setHighlight(false);
      if (!node.isAvailable()) continue;
      const d = Math.hypot(node.x - this.player.x, node.y - this.player.y);
      if (d <= bestNodeDist) {
        bestNodeDist = d;
        bestNode = node;
      }
    }
    if (!bestNpc && !bestPortal && bestNode) bestNode.setHighlight(true);
    this.nearbyNode = bestNpc || bestPortal ? null : bestNode;
  }

  private saveProgressSilent(notifyBadge = false): void {
    if (this.player) {
      const ok = SaveSystem.writeSlot(this.player.state.slotId, this.player.exportSaveData());
      if (ok) {
        void AuthSystem.pushSlotsToCloud();
        if (notifyBadge) {
          EventBus.emit(GAME_EVENTS.AUTO_SAVED);
        }
      }
    }
  }

  private emitToast(text: string, color = '#fff6d1'): void {
    EventBus.emit(GAME_EVENTS.TOAST, { text, color });
  }

  private getActiveBossSnapshot(): BossHudSnapshot | null {
    if (!this.player) return null;
    for (const m of this.monsters) {
      if (!m.config.isBoss || !m.isAlive()) continue;
      const d = Math.hypot(m.x - this.player.x, m.y - this.player.y);
      if (d <= 720) {
        return {
          name: m.config.name,
          title: m.config.title ?? '野外魔王',
          level: m.config.level,
          hp: Math.ceil(m.hp),
          maxHp: m.config.maxHp,
          castingLabel: m.castingLabel,
        };
      }
    }
    return null;
  }

  private emitHudSnapshot(): void {
    if (!this.player) return;
    const mapCfg = MAP_CONFIGS[this.currentMapId];
    const activeTrialStage =
      this.trialRun.active && this.trialRun.trialId ? TRIAL_STAGE_MAP[this.trialRun.trialId] : null;
    const gMeta = GuildSystem.getMyGuildMeta();
    this.multiplayer.syncLocalPresence({
      name: this.player.state.characterName,
      guildTag: gMeta.guildTag,
      guildColor: gMeta.guildColor,
      classId: this.player.state.classId,
      advancedClassId: this.player.state.advancedClassId ?? null,
      isAwakened: this.player.isAwakened(),
      level: this.player.state.level,
      mapId: this.currentMapId,
      mapName: activeTrialStage ? activeTrialStage.name : mapCfg.shortName,
      towerFloor: this.towerRun.active ? this.towerRun.floor : null,
    });
    let nearbyPrompt: string | null = null;
    if (this.nearbyNpc) {
      nearbyPrompt = `[F] ${this.nearbyNpc.getPromptLabel()}`;
    } else if (this.nearbyPortal) {
      nearbyPrompt =
        this.nearbyPortal.placement.theme === 'tower'
          ? `[F] 開啟「試煉之塔傳送門」（無盡魔塔／Lv.10–50 試煉關卡）`
          : `[F] 開啟「世界傳送門」（傳送至雪原／熔岩深淵／無盡魔塔）`;
    } else if (this.nearbyNode && this.nearbyNode.isAvailable()) {
      nearbyPrompt = `[F] 採集${this.nearbyNode.label}（挖礦 Lv.${this.player.state.professions.mining.level}）`;
    }

    const remotePlayersList = Array.from(this.remotePlayersMap.values()).map((rp) => ({
      uid: rp.uid,
      name: rp.name,
      x: rp.x,
      y: rp.y,
      isPartyMember: this.partySystem.isPartyMember(rp.uid),
    }));

    const sameMapPlayers = Array.from(this.remotePlayersMap.values()).map((rp) => ({
      uid: rp.uid,
      name: rp.name,
      classId: rp.classId,
      level: rp.level,
      isPartyMember: this.partySystem.isPartyMember(rp.uid),
    }));

    const combatPower = computeCombatPower(
      this.player.state.level,
      this.player.derived,
      this.player.getEquippedWeapon(),
      this.player.state.equippedGear,
      this.player.state.gearRolls,
    );

    const towerSnap: TowerHudSnapshot | null = this.towerRun.active
      ? {
          active: true,
          floor: this.towerRun.floor,
          maxFloor: 50,
          isBossFloor: this.towerRun.floor % 5 === 0,
          remainingMs: Math.max(0, Math.round(this.towerRun.remainingMs)),
          totalMs: 90000,
          monstersRemaining: this.monsters.filter((m) => m.isAlive()).length,
          monstersTotal: this.towerRun.monstersTotal,
          clearingCountdownMs:
            this.towerRun.clearingCountdownMs !== null
              ? Math.max(0, Math.round(this.towerRun.clearingCountdownMs))
              : null,
          sessionClearedFloors: this.towerRun.sessionClearedFloors,
          sessionDropsCount: this.towerRun.sessionDropsCount,
          isPartyCoop: this.towerRun.isPartyCoop,
          partyMemberCount: this.towerRun.partySize,
        }
      : null;

    const trialSnap: TrialHudSnapshot | null =
      this.trialRun.active && activeTrialStage
        ? {
            active: true,
            trialId: activeTrialStage.id,
            name: activeTrialStage.name,
            remainingMs: Math.max(0, Math.round(this.trialRun.remainingMs)),
            totalMs: activeTrialStage.timeLimitMs,
            monstersRemaining: this.monsters.filter((m) => m.isAlive()).length,
            monstersTotal: this.trialRun.monstersTotal,
          }
        : null;

    const snapshot: HudSnapshot = {
      slotId: this.player.state.slotId,
      characterName: this.player.state.characterName,
      mapId: this.currentMapId,
      mapName: activeTrialStage ? activeTrialStage.name : mapCfg.shortName,
      classId: this.player.state.classId,
      advancedClassId: this.player.state.advancedClassId ?? null,
      isAwakened: this.player.isAwakened(),
      gender: this.player.state.gender,
      className: getDisplayClassName(
        this.player.state.classId,
        this.player.state.advancedClassId,
        this.player.isAwakened(),
      ),
      level: this.player.state.level,
      exp: Math.floor(this.player.state.exp),
      expToNext: getExpToNextLevel(this.player.state.level),
      hp: Math.round(this.player.state.hp),
      maxHp: this.player.derived.maxHp,
      mp: Math.round(this.player.state.mp),
      maxMp: this.player.derived.maxMp,
      gold: this.player.state.gold,
      zone: this.currentZone,
      zoneName: this.currentZone === 'town' ? mapCfg.safeZoneLabel : mapCfg.wildZoneLabel,
      statPoints: this.player.state.statPoints,
      skillPoints: this.player.state.skillPoints,
      stats: { ...this.player.state.stats },
      derived: {
        ...this.player.derived,
        affixTotals: {
          ...this.player.derived.affixTotals,
          activePerks: [...this.player.derived.affixTotals.activePerks],
        },
      },
      combatPower,
      highestTowerFloor: this.player.state.highestTowerFloor,
      bestBossClearMs: this.player.state.bestBossClearMs,
      tower: towerSnap,
      trial: trialSnap,
      trialBestStars: { ...(this.player.state.trialBestStars ?? {}) },
      trialResult: this.lastTrialResult,
      stashCount: SharedStashSystem.getCount(),
      equippedWeapon: {
        ...this.player.getEquippedWeapon(),
        affixes: [...(this.player.getEquippedWeapon().affixes ?? [])],
      },
      equippedGear: { ...this.player.state.equippedGear },
      ownedGear: [...this.player.state.ownedGear],
      gearRolls: JSON.parse(JSON.stringify(this.player.state.gearRolls)),
      pendingReforge: this.pendingReforge ? JSON.parse(JSON.stringify(this.pendingReforge)) : null,
      quests: JSON.parse(JSON.stringify(this.player.state.quests)),
      inventory: {
        items: { ...this.player.state.inventory.items },
        weapons: this.player.state.inventory.weapons.map((w) => ({
          ...w,
          affixes: [...(w.affixes ?? [])],
        })),
      },
      professions: {
        mining: { ...this.player.state.professions.mining },
        smithing: { ...this.player.state.professions.smithing },
      },
      skillLevels: { ...this.player.state.skillLevels },
      skillSlots: this.skillSystem.buildSkillSlotSnapshots(this.player),
      ultimateSlot: this.skillSystem.buildUltimateSlotSnapshot(this.player),
      activeBuffs: this.player.getActiveBuffSnapshots(),
      activeBoss: this.getActiveBossSnapshot(),
      comboCount: this.comboCount,
      dayTimeLabel: this.worldBuilder.getDayTimeLabel(),
      audioMuted: this.audio.isMuted(),
      recallCooldownMs: this.recallCooldownMs,
      recallTotalMs: RECALL_COOLDOWN_MS,
      rallyCooldownMs: this.rallyCooldownMs,
      rallyTotalMs: RALLY_COOLDOWN_MS,
      party: this.partySystem.buildHudSnapshot(this.currentMapId, this.player.x, this.player.y),
      guild: GuildSystem.buildHudSnapshot(),
      myUid: AuthSystem.getUser()?.uid ?? '',
      unreadMailCount: MarketMailSystem.getUnreadCount(),
      sameMapPlayers,
      onlinePlayers: this.multiplayer.getOnlinePlayers(),
      incomingInvite: this.partySystem.getIncomingInvite(),
      multiplayer: this.multiplayer.getStatusSnapshot(),
      minimap: {
        mapId: this.currentMapId,
        mapName: mapCfg.shortName,
        playerX: this.player.x,
        playerY: this.player.y,
        cameraYaw: this.cameraController.yaw,
        npcs: this.npcs.map((n) => ({ id: n.id, x: n.x, y: n.y })),
        monsters: this.monsters.map((m) => ({
          x: m.x,
          y: m.y,
          alive: m.isAlive(),
          isBoss: Boolean(m.config.isBoss),
        })),
        ores: this.resourceNodes.map((o) => ({
          x: o.x,
          y: o.y,
          available: o.isAvailable(),
          oreType: o.oreType,
        })),
        portals: this.portals.map((p) => ({ id: p.placement.id, x: p.x, y: p.y })),
        remotePlayers: remotePlayersList,
      },
      nearbyPrompt,
      miningProgress: this.miningSystem.getProgress(),
      autoBattle: this.autoBattle.getSnapshot(),
      unlockedPets: [...(this.player.state.unlockedPets ?? [])],
      equippedPetId: this.player.state.equippedPetId ?? null,
      unlockedMounts: [...(this.player.state.unlockedMounts ?? [])],
      equippedMountId: this.player.state.equippedMountId ?? null,
      isMounted: this.player.isMounted(),
    };

    EventBus.emit(GAME_EVENTS.HUD_UPDATE, snapshot);
  }

  dispose(): void {
    cancelAnimationFrame(this.animFrameId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('orientationchange', this.handleResize);
    window.visualViewport?.removeEventListener('resize', this.handleResize);
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    MarketMailSystem.unbindCallbacks();
    GuildSystem.unbindCallbacks();
    this.partySystem.dispose();
    this.multiplayer.dispose();
    this.unloadAllMapEntities(true);
    this.worldBuilder.disposeCurrentMap();
    this.audio.dispose();
    this.renderer.dispose();
  }
}
