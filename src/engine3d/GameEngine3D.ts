import * as THREE from 'three';
import { ENABLE_DEBUG_TOOLS, getExpToNextLevel, RECALL_COOLDOWN_MS } from '../config/gameConfig';
import { GEAR_CONFIGS } from '../config/gear';
import { ITEM_CONFIGS } from '../config/items';
import { isInsideSafeZone, MAP_CONFIGS } from '../config/mapConfig';
import { LootDrop3D } from '../entities/LootDrop3D';
import { Monster3D } from '../entities/Monster3D';
import { Npc3D } from '../entities/Npc3D';
import { Player3D } from '../entities/Player3D';
import { Portal3D } from '../entities/Portal3D';
import { Projectile3D, ProjectileHitRequest } from '../entities/Projectile3D';
import { RemotePlayer3D } from '../entities/RemotePlayer3D';
import { ResourceNode3D } from '../entities/ResourceNode3D';
import { AudioSystem } from '../systems/AudioSystem';
import { AuthSystem } from '../systems/AuthSystem';
import { CraftingSystem } from '../systems/CraftingSystem';
import { EventBus, GAME_EVENTS } from '../systems/EventBus';
import { MiningSystem } from '../systems/MiningSystem';
import { MultiplayerSystem } from '../systems/MultiplayerSystem';
import { QuestSystem } from '../systems/QuestSystem';
import { SaveSystem } from '../systems/SaveSystem';
import { ShopPotionKind, ShopSystem } from '../systems/ShopSystem';
import { SkillHitPayload, SkillSystem } from '../systems/SkillSystem';
import {
  BossHudSnapshot,
  GearId,
  HudSnapshot,
  ItemId,
  MapId,
  MonsterId,
  NetworkDamageEvent,
  NetworkKillEvent,
  NetworkPlayerState,
  NetworkSupportEvent,
  NetworkVfxEvent,
  SaveData,
  StatKey,
  WeaponId,
  ZoneId,
} from '../types/game';
import { CameraController3D } from './CameraController3D';
import { clamp, getTerrainHeight, randomBetween, setActiveMap, WORLD_SCALE, wrapAngle } from './CoordUtils';
import { FloatingTextEvent, VfxManager3D } from './VfxManager3D';
import { WorldBuilder3D } from './WorldBuilder3D';
import { MONSTER_CONFIGS } from '../config/monsters';
import { WORLD_HEIGHT, WORLD_WIDTH } from '../config/gameConfig';

export interface ProjectedWorldEntities {
  camera: THREE.PerspectiveCamera;
  viewportWidth: number;
  viewportHeight: number;
  npcs: Npc3D[];
  portals: Portal3D[];
  monsters: Monster3D[];
  ores: ResourceNode3D[];
  player: Player3D | null;
  remotePlayers: RemotePlayer3D[];
}

/**
 * Three.js 3D 主遊戲引擎（GameEngine3D）：
 * 支援 3 張獨立 3D 主題地圖無縫傳送（含完整 GPU 資源釋放）、世界傳送陣、回城捲軸、
 * 3 角色槽位自動存檔，以及 Firebase Realtime Database 即時多人同圖與組隊共鬥 Boss。
 */
export class GameEngine3D {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly cameraController: CameraController3D;
  public readonly worldBuilder: WorldBuilder3D;
  public readonly vfx: VfxManager3D;
  public readonly audio = new AudioSystem();
  public readonly multiplayer: MultiplayerSystem;

  private player: Player3D | null = null;
  private currentMapId: MapId = 'dawn_town';
  private npcs: Npc3D[] = [];
  private portals: Portal3D[] = [];
  private monsters: Monster3D[] = [];
  private resourceNodes: ResourceNode3D[] = [];
  private projectiles: Projectile3D[] = [];
  private lootDrops: LootDrop3D[] = [];
  private remotePlayersMap = new Map<string, RemotePlayer3D>();
  private rewardedKillKeys = new Set<string>();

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

  private comboCount = 0;
  private comboTimerMs = 0;
  private hitStopMs = 0;

  private keysDown = new Set<string>();
  private touchMove = { x: 0, y: 0 };
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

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

    const targetMap = saveData.mapId || 'dawn_town';
    this.currentMapId = targetMap;
    setActiveMap(targetMap);
    this.worldBuilder.loadMap(targetMap);
    this.spawnMapStaticEntities(targetMap);
    this.spawnMapMonsters(targetMap);

    this.player = new Player3D(this.scene, this.vfx, saveData);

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

    this.joinCurrentMapRoom();
    this.emitHudSnapshot();
  }

  /**
   * 無縫切換 3D 主題地圖：
   * 1. 徹底釋放舊地圖實體、特效與 WorldBuilder mapRoot GPU 資源
   * 2. 載入目標地圖地形／氛圍／傳送陣／怪物／礦脈
   * 3. 移動玩家至出生點、切換音樂、切換 RTDB 房間並立即自動存檔
   */
  public teleportToMap(targetMapId: MapId, isRecall = false): void {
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

    this.player.stopMovement();
    this.player.setPosition(cfg.spawn.x, cfg.spawn.y);
    this.player.model.syncTransform(this.player.x, this.player.y, this.player.facingAngle, 16);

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
      isRecall
        ? `🌀 已使用回城捲軸返回「${cfg.name}」！`
        : `🌀 已傳送至「${cfg.name}」${warnHigh}`,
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
    this.multiplayer.disconnectAll(true);
    this.unloadAllMapEntities(true);
    this.miningSystem.cancel();
    this.skillSystem.reset();
    this.vfx.clear();
    this.onClearOverlay?.();
    this.isPlaying = false;
    this.isModalOpen = false;
    this.isChatFocused = false;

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
      if (code === 'Escape' && this.isModalOpen) {
        EventBus.emit(GAME_EVENTS.CLOSE_MODALS);
        return;
      }

      if (this.isModalOpen) return;

      if (code === 'KeyT') {
        this.handleRecallTown();
        return;
      }
      if (code === 'KeyJ') this.performBasicAttack(this.getAutoAimAngle());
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

    this.renderer.domElement.addEventListener('pointerdown', (e: PointerEvent) => {
      this.audio.unlock();
      if (!this.isPlaying || this.isModalOpen || !this.player) return;
      if (e.pointerType === 'touch') return;
      if (e.button !== 0) return;

      const rect = this.renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      this.raycaster.setFromCamera(ndc, this.cameraController.camera);
      const terrainY = getTerrainHeight(this.player.x, this.player.y);
      this.groundPlane.constant = -terrainY;
      const hitPoint = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(this.groundPlane, hitPoint)) {
        const hitLogicX = hitPoint.x / WORLD_SCALE;
        const hitLogicY = hitPoint.z / WORLD_SCALE;
        const angle = Math.atan2(hitLogicY - this.player.y, hitLogicX - this.player.x);
        this.performBasicAttack(angle);
      } else {
        this.performBasicAttack(this.getAutoAimAngle());
      }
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
      if (open && this.player) {
        this.player.stopMovement();
        this.miningSystem.cancel();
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
      this.player.debugGrantLevels(5);
      this.player.addGold(300);
      this.audio.playSfx('levelUp');
      this.saveProgressSilent();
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

    EventBus.on(GAME_EVENTS.ACTION_EQUIP_WEAPON, (payload: unknown) => {
      if (!this.player) return;
      const { uid } = payload as { uid: string };
      if (this.player.equipWeapon(uid)) {
        this.audio.playSfx('craft');
        this.saveProgressSilent();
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
        const leveled = this.player.addExp(res.rewardExp);
        if (res.rewardItems) {
          for (const [itemId, qty] of Object.entries(res.rewardItems)) {
            if (qty && qty > 0) this.player.addItem(itemId as ItemId, qty);
          }
        }
        this.audio.playSfx(leveled ? 'levelUp' : 'coin');
        this.vfx.spawnRingWave(this.player.x, this.player.y, 95, 0xfacc15, 420);
        this.saveProgressSilent(true);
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
      this.stopToMenu();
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
      const { text } = payload as { text: string };
      const mapCfg = MAP_CONFIGS[this.currentMapId];
      this.multiplayer.sendChatMessage({
        name: this.player.state.characterName,
        className: this.player.classConfig.name,
        mapId: this.currentMapId,
        mapName: mapCfg.shortName,
        text,
      });
    });
  }

  // ==================== Phase 4: 多人即時同步與共鬥方法 ====================

  private buildLocalNetworkState(): Omit<NetworkPlayerState, 'uid' | 'updatedAt'> | null {
    if (!this.player) return null;
    const isMoving = Math.hypot(this.player.vx, this.player.vy) > 6;
    return {
      name: this.player.state.characterName,
      classId: this.player.state.classId,
      gender: this.player.state.gender,
      level: this.player.state.level,
      x: Math.round(this.player.x),
      y: Math.round(this.player.y),
      rotY: Math.round(this.player.facingAngle * 100) / 100,
      isMoving,
      hp: Math.round(this.player.state.hp),
      maxHp: this.player.derived.maxHp,
      equippedGear: { ...this.player.state.equippedGear },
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

  private syncRemotePlayers(players: Record<string, NetworkPlayerState>): void {
    if (!this.isPlaying) return;
    const activeUids = new Set<string>(Object.keys(players));

    for (const [uid, state] of Object.entries(players)) {
      const existing = this.remotePlayersMap.get(uid);
      if (existing) {
        existing.applyNetworkState(state);
      } else {
        this.remotePlayersMap.set(uid, new RemotePlayer3D(this.scene, state));
      }
    }

    for (const [uid, rp] of this.remotePlayersMap.entries()) {
      if (!activeUids.has(uid)) {
        rp.dispose();
        this.remotePlayersMap.delete(uid);
      }
    }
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
   * - 房主／單機：直接計算扣血、紀錄自己為參戰貢獻者，死亡時廣播 15 秒共鬥擊殺獎勵
   * - 非房主連線玩家：推送至 `damage_queue` 由房主統一結算，本機立即給予命中閃白與粒子手感
   */
  private applyLocalDamageToMonster(
    monster: Monster3D,
    payload: SkillHitPayload,
  ): { killed: boolean; damage: number; isCrit: boolean } {
    if (!monster.isAlive()) {
      return { killed: false, damage: 0, isCrit: false };
    }

    if (!this.multiplayer.isOnline() || this.multiplayer.isHost()) {
      const res = monster.takeDamage(
        payload.rawAttack,
        payload.critChance,
        payload.multiplier,
        payload.sourceX,
        payload.sourceY,
        payload.options,
        this.multiplayer.getMyUid(),
      );
      if (!res.killed && payload.statusEffect) {
        monster.applyStatus(payload.statusEffect.type, payload.statusEffect.durationMs, {
          tickDamage: payload.statusEffect.tickDamage,
          strength: payload.statusEffect.strength,
        });
      }
      return res;
    }

    // 非房主模式：送入房主傷害佇列＋立即本地命中手感
    monster.model.triggerHitFlash(80);
    this.vfx.spawnBurstParticles(monster.x, monster.y, 0x38bdf8, 4, 60, 1.0);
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
    return { killed: false, damage: 1, isCrit: false };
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
    if (!Array.isArray(evt.participants) || !evt.participants.includes(myUid)) return;
    const key = `${evt.monsterId}_${Math.floor(evt.timestamp / 2000)}`;
    if (this.rewardedKillKeys.has(key)) return;
    this.rewardedKillKeys.add(key);
    if (this.rewardedKillKeys.size > 60) {
      const first = this.rewardedKillKeys.values().next().value;
      if (first) this.rewardedKillKeys.delete(first);
    }
    this.grantIndependentKillRewards(evt.monsterConfigId, evt.x, evt.y);
  }

  private handleIncomingSupportEvent(evt: NetworkSupportEvent): void {
    if (!this.isPlaying || !this.player) return;
    const dist = Math.hypot(this.player.x - evt.x, this.player.y - evt.y);
    if (dist > evt.radius) return;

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
      this.emitToast(`✦ 隊友祭司「${evt.casterName}」為你回復了 ${amt} HP！`, '#4ade80');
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
      this.emitToast(`✦ 獲得隊友祭司「${evt.casterName}」的神聖祝福增益！`, '#fde047');
      this.emitHudSnapshot();
    }
  }

  /** 收到同圖其他玩家的技能／普攻事件時，呼叫 VfxManager3D 播放對應 3D 特效 */
  private playRemoteSkillVfx(evt: NetworkVfxEvent): void {
    if (!this.isPlaying) return;
    const remote = this.remotePlayersMap.get(evt.uid);
    remote?.triggerAttackSwing();

    const { skillId, x, y, angle, color } = evt;
    const tx = clamp(x + Math.cos(angle) * 215, 80, WORLD_WIDTH - 80);
    const ty = clamp(y + Math.sin(angle) * 215, 80, WORLD_HEIGHT - 80);

    if (skillId === 'basic_warrior' || skillId === 'basic_thief' || skillId === 'warrior_t1' || skillId === 'thief_t1') {
      this.vfx.spawnSlashArc(x, y, angle, color, skillId === 'warrior_t1' ? 1.3 : 1.0, 190);
      this.vfx.spawnBurstParticles(x + Math.cos(angle) * 34, y + Math.sin(angle) * 34, color, 6, 70, 1.1);
    } else if (skillId === 'warrior_t2' || skillId === 'thief_t4') {
      this.vfx.spawnRingWave(x, y, 135, color, 340);
      this.vfx.spawnBurstParticles(x, y, color, 12, 120, 1.1);
    } else if (skillId === 'warrior_t5') {
      this.vfx.spawnExplosionSphere(x, y, 115, 0xf59e0b, 380);
      this.vfx.spawnRingWave(x, y, 195, 0xf59e0b, 440);
      this.vfx.spawnGroundCracks(x, y, 185);
    } else if (skillId === 'wizard_t5') {
      this.vfx.spawnMeteorStrike(tx, ty, 195, 780, () => {
        this.vfx.spawnGroundZone(tx, ty, 165, 0xea580c, 3200, 'lava');
      });
    } else if (skillId === 'wizard_t2') {
      this.vfx.spawnLightningArc(x, y, tx, ty);
      this.vfx.spawnBurstParticles(tx, ty, 0x38bdf8, 10, 95, 1.1);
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
    } else if (skillId === 'priest_t5') {
      this.vfx.spawnHolyPillar(tx, ty, 52, 0xfef08a, 700);
      this.vfx.spawnRingWave(tx, ty, 195, 0xfacc15, 480);
    } else if (skillId === 'thief_t3' || skillId === 'thief_t5' || skillId === 'archer_t4') {
      this.vfx.spawnBeamLine(x, y, tx, ty, color, 280);
      this.vfx.spawnRingWave(tx, ty, 75, color, 260);
    } else {
      // 遠程普攻／箭矢／火球／毒刃／聖光彈等
      this.vfx.spawnBeamLine(x, y, x + Math.cos(angle) * 260, y + Math.sin(angle) * 260, color, 210);
      this.vfx.spawnBurstParticles(x + Math.cos(angle) * 26, y + Math.sin(angle) * 26, color, 6, 75, 1.1);
    }
  }

  private handleRecallTown(): void {
    if (!this.player || this.isModalOpen) return;
    if (this.recallCooldownMs > 0) {
      this.emitToast(`回城捲軸冷卻中（剩餘 ${Math.ceil(this.recallCooldownMs / 1000)} 秒）`, '#fca5a5');
      return;
    }
    this.recallCooldownMs = RECALL_COOLDOWN_MS;
    this.teleportToMap('dawn_town', true);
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

  private castSkillSlot(slotIndex: number, aimAngle: number): void {
    if (!this.player) return;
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
      if (res.message) {
        this.emitToast(res.message, res.reason === 'low_mp' ? '#60a5fa' : '#fca5a5');
      }
    }
    this.emitHudSnapshot();
  }

  private performBasicAttack(angle: number): void {
    if (!this.player || this.player.basicAttackCooldownMs > 0) return;
    if (this.miningSystem.isMining()) this.miningSystem.cancel();

    const forceCrit = this.player.consumeStealth();
    this.player.aimAt(angle, this.cameraController.yaw);
    this.player.basicAttackCooldownMs = this.player.getEffectiveAttackIntervalMs();
    this.player.triggerWeaponSwing();

    const cls = this.player.classConfig;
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
        multiplier: req.multiplier,
        sourceX: req.sourceX,
        sourceY: req.sourceY,
        options: {
          knockbackForce: req.knockbackForce,
          forceCrit: req.forceCrit,
          ignoreDefenseRatio: req.ignoreDefenseRatio,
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
        if (dist > cls.attackRange + m.config.bodyRadius) continue;

        const angleDiff = Math.abs(wrapAngle(Math.atan2(dy, dx) - angle));
        if (angleDiff <= 1.25 || dist <= 48) {
          const res = this.applyLocalDamageToMonster(m, {
            rawAttack: attackPower,
            critChance: this.player.derived.critChance,
            multiplier: 1.0,
            sourceX: this.player.x,
            sourceY: this.player.y,
            options: { knockbackForce: isThief ? 130 : 210, forceCrit },
          });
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
          maxRange: cls.attackRange,
          visualKind: 'arrow',
          attackPower,
          critChance: this.player.derived.critChance,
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
          maxRange: cls.attackRange,
          visualKind: 'arcane',
          attackPower,
          critChance: this.player.derived.critChance,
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
          maxRange: cls.attackRange,
          visualKind: 'holy',
          attackPower,
          critChance: this.player.derived.critChance,
          damageMultiplier: 0.95,
          holyBonus: true,
          forceCrit,
          knockbackForce: 125,
          onApplyHit: projApplyHit,
        }),
      );
    }
  }

  /**
   * 房主結算怪物死亡：
   * - 收集過去 15 秒內所有參戰玩家 uid，廣播 kill_events（每位參與者獨立領獎不搶裝）
   * - 若房主本人也在參戰清單中（或單機模式），立即領取自己的獨立獎勵
   */
  private handleMonsterKilled(monster: Monster3D): void {
    if (!this.player) return;
    const myUid = this.multiplayer.getMyUid();
    const participants = monster.getRecentParticipants(15000);
    if (!this.multiplayer.isOnline()) {
      this.grantIndependentKillRewards(monster.config.id, monster.x, monster.y);
      return;
    }

    if (participants.length === 0) {
      participants.push(myUid);
    }

    const now = Date.now();
    this.multiplayer.broadcastKillEvent({
      monsterId: monster.id,
      monsterConfigId: monster.config.id,
      x: Math.round(monster.x),
      y: Math.round(monster.y),
      participants,
    });

    if (participants.includes(myUid)) {
      const key = `${monster.id}_${Math.floor(now / 2000)}`;
      this.rewardedKillKeys.add(key);
      this.grantIndependentKillRewards(monster.config.id, monster.x, monster.y);
    }
  }

  private grantIndependentKillRewards(monsterConfigId: MonsterId, dropX: number, dropY: number): void {
    if (!this.player) return;
    const cfg = MONSTER_CONFIGS[monsterConfigId];
    if (!cfg) return;

    const goldGain = randomBetween(cfg.goldMin, cfg.goldMax);
    this.player.addGold(goldGain);
    const leveledUp = this.player.addExp(cfg.expReward);

    this.vfx.spawnFloatingText(
      dropX,
      dropY,
      `+${cfg.expReward} EXP  +${goldGain}G`,
      '#fde68a',
      cfg.isBoss ? 19 : 14,
      2.6,
    );

    for (const drop of cfg.drops) {
      if (Math.random() <= drop.chance) {
        const qty = randomBetween(drop.minQty, drop.maxQty);
        this.lootDrops.push(new LootDrop3D(this.scene, dropX, dropY, drop.itemId, qty));
      }
    }

    // 魔王稀有史詩／傳說裝備獨立掉落（隊友互不搶裝）
    if (cfg.gearDrops) {
      for (const gd of cfg.gearDrops) {
        if (!this.player.state.ownedGear.includes(gd.gearId) && Math.random() <= gd.chance) {
          this.player.state.ownedGear.push(gd.gearId);
          const gCfg = GEAR_CONFIGS[gd.gearId];
          this.audio.playSfx('levelUp');
          const tierStr = gCfg.rarity === 'legendary' ? '傳說' : '史詩';
          this.emitToast(`★ 擊敗魔王獲得${tierStr}裝備「${gCfg.name}」！請按 [C] 角色冊裝備！`, '#facc15');
        }
      }
    }

    // 任務進度回報
    if (cfg.id === 'slime') {
      this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'kill_slime', 1));
    } else if (cfg.id === 'wolf' || cfg.id === 'goblin') {
      this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'kill_forest', 1));
    } else if (cfg.id === 'boss_lich') {
      this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'kill_boss', 1));
      this.emitToast('🏆 恭喜討伐野外魔王「古墓骸骨魔王」！豐厚戰利品已灑落！', '#fde047');
    } else if (cfg.id === 'boss_frost_dragon') {
      this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'kill_frost_dragon', 1));
      this.emitToast('❄🏆 恭喜討伐極北魔王「寒冰魔龍」！冰霜史詩戰利品已灑落！', '#38bdf8');
    } else if (cfg.id === 'boss_flame_dragon') {
      this.notifyQuestReady(QuestSystem.recordEvent(this.player.state, 'kill_flame_dragon', 1));
      this.emitToast('🔥🏆 恭喜討伐終極世界魔王「深淵炎龍」！傳說龍族秘寶降世！', '#fb923c');
    }

    if (leveledUp) {
      this.audio.playSfx('levelUp');
      this.emitToast(
        `升級至 Lv.${this.player.state.level}！獲得 5 屬性點 (C) 與 1 技能點 SP (K)`,
        '#fde047',
      );
      this.saveProgressSilent(true);
    }
    this.emitHudSnapshot();
  }

  private handleInteract(): void {
    if (!this.player) return;

    if (this.nearbyNpc) {
      if (this.nearbyNpc.id === 'healer') {
        this.player.fullHeal();
        this.audio.playSfx('heal');
        this.saveProgressSilent(true);
        this.emitToast('治療師艾琳為你完全回復了 HP 與 MP！', '#5eead4');
        this.emitHudSnapshot();
      } else if (this.nearbyNpc.id === 'blacksmith') {
        this.player.stopMovement();
        EventBus.emit(GAME_EVENTS.OPEN_BLACKSMITH);
      } else if (this.nearbyNpc.id === 'merchant') {
        this.player.stopMovement();
        EventBus.emit(GAME_EVENTS.OPEN_SHOP);
      }
      return;
    }

    if (this.nearbyPortal) {
      this.player.stopMovement();
      this.audio.playSfx('portal');
      EventBus.emit(GAME_EVENTS.OPEN_PORTAL);
      return;
    }

    if (this.nearbyNode && this.nearbyNode.isAvailable()) {
      if (!this.miningSystem.isMining()) {
        const started = this.miningSystem.startMining(
          this.nearbyNode,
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

        const worldDir = this.cameraController.screenInputToWorldDir(sx, sy);
        this.player.setMovement(worldDir.x, worldDir.y, sx);
      } else {
        this.player.stopMovement();
      }

      this.player.update(deltaMs, this.cameraController.yaw);
      this.skillSystem.update(deltaMs);

      for (const rp of this.remotePlayersMap.values()) {
        rp.update(deltaMs);
      }

      const nowMs = Date.now();
      const localNet = this.buildLocalNetworkState();
      if (localNet) {
        this.multiplayer.syncLocalPlayer(localNet, nowMs);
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

      if (this.multiplayer.isHost()) {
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
                this.miningSystem.cancel();
                this.player.respawnInTown();
                if (this.currentMapId !== 'dawn_town') {
                  this.teleportToMap('dawn_town', true);
                }
                this.emitToast('你已力竭倒下，已送回晨光鎮廣場復活！', '#f87171');
              }
              if (hit.tookDamage) this.emitHudSnapshot();
            },
            (killedMonster) => this.handleMonsterKilled(killedMonster),
          );
          if (!wasCasting && m.castingLabel) {
            this.audio.playSfx('bossWarn');
          }
        }

        if (this.multiplayer.isOnline()) {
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
          this.player.addItem(drop.itemId, drop.quantity);
          this.audio.playSfx('coin');
          const itemCfg = ITEM_CONFIGS[drop.itemId];
          const colorHex =
            drop.itemId === 'dragon_crystal'
              ? '#fb7185'
              : drop.itemId === 'mithril_ore'
                ? '#7dd3fc'
                : drop.itemId === 'iron_ore'
                  ? '#93c5fd'
                  : drop.itemId === 'mp_potion' || drop.itemId === 'mp_potion_lg'
                    ? '#60a5fa'
                    : '#fca5a5';
          this.vfx.spawnFloatingText(
            this.player.x,
            this.player.y,
            `+${drop.quantity} ${itemCfg.name}`,
            colorHex,
            15,
            2.9,
          );
          this.lootDrops.splice(i, 1);
          this.emitHudSnapshot();
        } else if (drop.collected) {
          this.lootDrops.splice(i, 1);
        }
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
    let nearbyPrompt: string | null = null;
    if (this.nearbyNpc) {
      nearbyPrompt = `[F] ${this.nearbyNpc.getPromptLabel()}`;
    } else if (this.nearbyPortal) {
      nearbyPrompt = `[F] 開啟「世界傳送門」（傳送至雪原／熔岩深淵）`;
    } else if (this.nearbyNode && this.nearbyNode.isAvailable()) {
      nearbyPrompt = `[F] 採集${this.nearbyNode.label}（挖礦 Lv.${this.player.state.professions.mining.level}）`;
    }

    const remotePlayersList = Array.from(this.remotePlayersMap.values()).map((rp) => ({
      uid: rp.uid,
      name: rp.name,
      x: rp.x,
      y: rp.y,
    }));

    const snapshot: HudSnapshot = {
      slotId: this.player.state.slotId,
      characterName: this.player.state.characterName,
      mapId: this.currentMapId,
      mapName: mapCfg.shortName,
      classId: this.player.state.classId,
      gender: this.player.state.gender,
      className: this.player.classConfig.name,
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
      derived: { ...this.player.derived },
      equippedWeapon: { ...this.player.getEquippedWeapon() },
      equippedGear: { ...this.player.state.equippedGear },
      ownedGear: [...this.player.state.ownedGear],
      quests: JSON.parse(JSON.stringify(this.player.state.quests)),
      inventory: {
        items: { ...this.player.state.inventory.items },
        weapons: this.player.state.inventory.weapons.map((w) => ({ ...w })),
      },
      professions: {
        mining: { ...this.player.state.professions.mining },
        smithing: { ...this.player.state.professions.smithing },
      },
      skillLevels: { ...this.player.state.skillLevels },
      skillSlots: this.skillSystem.buildSkillSlotSnapshots(this.player),
      activeBuffs: this.player.getActiveBuffSnapshots(),
      activeBoss: this.getActiveBossSnapshot(),
      comboCount: this.comboCount,
      dayTimeLabel: this.worldBuilder.getDayTimeLabel(),
      audioMuted: this.audio.isMuted(),
      recallCooldownMs: this.recallCooldownMs,
      recallTotalMs: RECALL_COOLDOWN_MS,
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
    this.multiplayer.dispose();
    this.unloadAllMapEntities(true);
    this.worldBuilder.disposeCurrentMap();
    this.audio.dispose();
    this.renderer.dispose();
  }
}
