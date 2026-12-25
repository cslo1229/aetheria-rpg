import { LootDrop3D } from '../entities/LootDrop3D';
import { Monster3D } from '../entities/Monster3D';
import { Player3D } from '../entities/Player3D';
import { AutoBattleSettings, AutoBattleSnapshot } from '../types/game';
import { SkillSystem } from './SkillSystem';

const SETTINGS_STORAGE_KEY = 'aetheria_auto_battle_settings_v1';

const DEFAULT_SETTINGS: AutoBattleSettings = {
  autoSkills: true,
  hpThresholdPct: 50,
  mpThresholdPct: 30,
  dodgeBossAoe: true,
};

/** 治療／護盾類技能：僅於自身或隊友血量偏低時才自動施放，避免浪費 MP */
const DEFENSIVE_SKILL_IDS = new Set<string>(['priest_t2', 'priest_t4', 'wizard_t4']);
const DEFENSIVE_ULT_ADV_IDS = new Set<string>(['paladin', 'high_priest']);

export interface AutoBattleContext {
  player: Player3D;
  monsters: Monster3D[];
  lootDrops: LootDrop3D[];
  skillSystem: SkillSystem;
  cameraYaw: number;
  inSafeZone: boolean;
  teammateLowHp: boolean;
  onMoveToward: (tx: number, ty: number, stopDist: number, deltaMs: number) => void;
  onMoveDirection: (dirX: number, dirY: number) => void;
  onBasicAttack: (aimAngle: number) => void;
  onCastSkillSlot: (slotIndex: number, aimAngle: number) => boolean;
  onCastUltimate: (aimAngle: number) => boolean;
  onUseHpPotion: () => boolean;
  onUseMpPotion: () => boolean;
}

/**
 * 智能自動掛機系統（AutoBattleSystem）：
 * - 支援野外練功、無盡魔塔與試煉關卡
 * - 優先順序：自動喝藥 → Boss 紅圈閃避 → 拾取掉落光球 → 索敵與射程走位（含防卡牆） → 技能／奧義／普攻循環
 * - 手動移動（WASD／點地／搖桿）時自動暫停 1.5 秒讓玩家自由走位，放手後自動接回
 */
export class AutoBattleSystem {
  private enabled = false;
  private settings: AutoBattleSettings;
  private manualPauseMs = 0;
  private inSafeZoneState = false;

  // 本次掛機即時統計
  private elapsedMs = 0;
  private kills = 0;
  private expGained = 0;
  private goldGained = 0;

  // 冷卻與防卡牆狀態
  private hpPotCooldownMs = 0;
  private mpPotCooldownMs = 0;
  private skillCheckCooldownMs = 0;
  private lastPosX = 0;
  private lastPosY = 0;
  private stuckCheckMs = 0;
  private sidestepMs = 0;
  private sidestepDirX = 0;
  private sidestepDirY = 0;
  private sidestepSign = 1;

  constructor() {
    this.settings = this.loadSettings();
  }

  private loadSettings(): AutoBattleSettings {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      const parsed = JSON.parse(raw) as Partial<AutoBattleSettings>;
      return {
        autoSkills: typeof parsed.autoSkills === 'boolean' ? parsed.autoSkills : DEFAULT_SETTINGS.autoSkills,
        hpThresholdPct:
          typeof parsed.hpThresholdPct === 'number' && Number.isFinite(parsed.hpThresholdPct)
            ? Math.max(15, Math.min(85, Math.round(parsed.hpThresholdPct)))
            : DEFAULT_SETTINGS.hpThresholdPct,
        mpThresholdPct:
          typeof parsed.mpThresholdPct === 'number' && Number.isFinite(parsed.mpThresholdPct)
            ? Math.max(10, Math.min(80, Math.round(parsed.mpThresholdPct)))
            : DEFAULT_SETTINGS.mpThresholdPct,
        dodgeBossAoe:
          typeof parsed.dodgeBossAoe === 'boolean' ? parsed.dodgeBossAoe : DEFAULT_SETTINGS.dodgeBossAoe,
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  private saveSettings(): void {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // ignore storage quota errors
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getSettings(): AutoBattleSettings {
    return { ...this.settings };
  }

  updateSettings(patch: Partial<AutoBattleSettings>): AutoBattleSettings {
    if (typeof patch.autoSkills === 'boolean') this.settings.autoSkills = patch.autoSkills;
    if (typeof patch.dodgeBossAoe === 'boolean') this.settings.dodgeBossAoe = patch.dodgeBossAoe;
    if (typeof patch.hpThresholdPct === 'number' && Number.isFinite(patch.hpThresholdPct)) {
      this.settings.hpThresholdPct = Math.max(15, Math.min(85, Math.round(patch.hpThresholdPct)));
    }
    if (typeof patch.mpThresholdPct === 'number' && Number.isFinite(patch.mpThresholdPct)) {
      this.settings.mpThresholdPct = Math.max(10, Math.min(80, Math.round(patch.mpThresholdPct)));
    }
    this.saveSettings();
    return this.getSettings();
  }

  setEnabled(next: boolean): boolean {
    if (this.enabled === next) return this.enabled;
    this.enabled = next;
    this.manualPauseMs = 0;
    this.stuckCheckMs = 0;
    this.sidestepMs = 0;
    if (next) {
      this.elapsedMs = 0;
      this.kills = 0;
      this.expGained = 0;
      this.goldGained = 0;
    }
    return this.enabled;
  }

  toggle(): boolean {
    return this.setEnabled(!this.enabled);
  }

  /** 玩家手動輸入（WASD／點地／虛擬搖桿）時暫停自動尋路 1.5 秒，放手後自動接回 */
  notifyManualInput(pauseMs = 1500): void {
    if (!this.enabled) return;
    this.manualPauseMs = Math.max(this.manualPauseMs, pauseMs);
    this.stuckCheckMs = 0;
    this.sidestepMs = 0;
  }

  recordKill(expGain: number, goldGain: number): void {
    if (!this.enabled) return;
    this.kills += 1;
    if (Number.isFinite(expGain) && expGain > 0) this.expGained += Math.round(expGain);
    if (Number.isFinite(goldGain) && goldGain > 0) this.goldGained += Math.round(goldGain);
  }

  getSnapshot(): AutoBattleSnapshot {
    return {
      enabled: this.enabled,
      pausedByManual: this.enabled && this.manualPauseMs > 0,
      inSafeZone: this.enabled && this.inSafeZoneState,
      elapsedSec: Math.floor(this.elapsedMs / 1000),
      kills: this.kills,
      expGained: this.expGained,
      goldGained: this.goldGained,
      settings: this.getSettings(),
    };
  }

  update(deltaMs: number, ctx: AutoBattleContext): void {
    if (!this.enabled) return;

    this.elapsedMs += deltaMs;
    this.inSafeZoneState = ctx.inSafeZone;

    if (this.hpPotCooldownMs > 0) this.hpPotCooldownMs = Math.max(0, this.hpPotCooldownMs - deltaMs);
    if (this.mpPotCooldownMs > 0) this.mpPotCooldownMs = Math.max(0, this.mpPotCooldownMs - deltaMs);
    if (this.skillCheckCooldownMs > 0) {
      this.skillCheckCooldownMs = Math.max(0, this.skillCheckCooldownMs - deltaMs);
    }

    // 1. 自動喝水保護（即使在手動微調走位期間也保持保命）
    const hpPct = (ctx.player.state.hp / Math.max(1, ctx.player.derived.maxHp)) * 100;
    const mpPct = (ctx.player.state.mp / Math.max(1, ctx.player.derived.maxMp)) * 100;
    if (hpPct < this.settings.hpThresholdPct && this.hpPotCooldownMs <= 0) {
      if (ctx.onUseHpPotion()) {
        this.hpPotCooldownMs = 1100;
      }
    }
    if (mpPct < this.settings.mpThresholdPct && this.mpPotCooldownMs <= 0) {
      if (ctx.onUseMpPotion()) {
        this.mpPotCooldownMs = 1100;
      }
    }

    // 2. 手動優先暫停期間不干涉玩家移動
    if (this.manualPauseMs > 0) {
      this.manualPauseMs = Math.max(0, this.manualPauseMs - deltaMs);
      this.lastPosX = ctx.player.x;
      this.lastPosY = ctx.player.y;
      return;
    }

    // 3. 安全區保護：不亂跑
    if (ctx.inSafeZone) {
      ctx.player.stopMovement();
      this.stuckCheckMs = 0;
      this.sidestepMs = 0;
      return;
    }

    // 4. Boss 紅圈預警閃避（最高優先級走位）
    if (this.settings.dodgeBossAoe) {
      const danger = this.findThreateningDangerZone(ctx.player, ctx.monsters);
      if (danger) {
        const dx = ctx.player.x - danger.x;
        const dy = ctx.player.y - danger.y;
        const len = Math.hypot(dx, dy);
        const dirX = len > 1 ? dx / len : Math.cos(ctx.cameraYaw);
        const dirY = len > 1 ? dy / len : Math.sin(ctx.cameraYaw);
        ctx.onMoveDirection(dirX, dirY);
        this.stuckCheckMs = 0;
        return;
      }
    }

    // 5. 若正在執行防卡牆側向繞行，先完成短暫側移
    if (this.sidestepMs > 0) {
      this.sidestepMs = Math.max(0, this.sidestepMs - deltaMs);
      ctx.onMoveDirection(this.sidestepDirX, this.sidestepDirY);
      return;
    }

    // 6. 優先拾取附近掉落光球（特別是裝備、武器與礦石）
    const bestDrop = this.findNearestLootDrop(ctx.player, ctx.lootDrops);
    if (bestDrop) {
      ctx.onMoveToward(bestDrop.x, bestDrop.y, 18, deltaMs);
      this.trackStuck(deltaMs, ctx.player, bestDrop.x, bestDrop.y);
      return;
    }

    // 7. 索敵：鎖定最近且存活的怪物或 Boss
    const target = this.findNearestMonster(ctx.player, ctx.monsters);
    if (!target) {
      ctx.player.stopMovement();
      this.stuckCheckMs = 0;
      return;
    }

    const dx = target.x - ctx.player.x;
    const dy = target.y - ctx.player.y;
    const dist = Math.hypot(dx, dy);
    const aimAngle = Math.atan2(dy, dx);
    const isRanged =
      ctx.player.state.classId === 'archer' ||
      ctx.player.state.classId === 'wizard' ||
      ctx.player.state.classId === 'priest';
    const baseRange = ctx.player.getEffectiveAttackRange();
    const desiredRange = isRanged
      ? Math.max(120, baseRange * 0.85 + target.config.bodyRadius * 0.5)
      : Math.max(58, baseRange + target.config.bodyRadius - 10);

    if (dist > desiredRange) {
      ctx.onMoveToward(target.x, target.y, desiredRange * 0.9, deltaMs);
      this.trackStuck(deltaMs, ctx.player, target.x, target.y);
      return;
    }

    // 已進入合適射程：停止移動、面向目標並執行智能技能＋普攻循環
    ctx.player.stopMovement();
    this.stuckCheckMs = 0;
    ctx.player.aimAt(aimAngle, ctx.cameraYaw);

    if (this.settings.autoSkills && this.skillCheckCooldownMs <= 0) {
      const castDone = this.trySmartSkillCast(ctx, aimAngle, hpPct);
      if (castDone) {
        this.skillCheckCooldownMs = 380;
        return;
      }
      this.skillCheckCooldownMs = 220;
    }

    if (ctx.player.basicAttackCooldownMs <= 0) {
      ctx.onBasicAttack(aimAngle);
    }
  }

  private trackStuck(deltaMs: number, player: Player3D, goalX: number, goalY: number): void {
    this.stuckCheckMs += deltaMs;
    if (this.stuckCheckMs < 1800) return;

    const moved = Math.hypot(player.x - this.lastPosX, player.y - this.lastPosY);
    this.lastPosX = player.x;
    this.lastPosY = player.y;
    this.stuckCheckMs = 0;

    if (moved < 18) {
      const toX = goalX - player.x;
      const toY = goalY - player.y;
      const len = Math.max(1, Math.hypot(toX, toY));
      // 朝目標垂直方向側移 0.65 秒繞開岩石／建築障礙
      this.sidestepDirX = (-toY / len) * this.sidestepSign;
      this.sidestepDirY = (toX / len) * this.sidestepSign;
      this.sidestepSign *= -1;
      this.sidestepMs = 650;
    }
  }

  private findThreateningDangerZone(
    player: Player3D,
    monsters: Monster3D[],
  ): { x: number; y: number; radius: number } | null {
    for (const m of monsters) {
      const zone = m.getActiveDangerZone();
      if (!zone) continue;
      if (Math.hypot(player.x - zone.x, player.y - zone.y) <= zone.radius + 24) {
        return zone;
      }
    }
    return null;
  }

  private findNearestLootDrop(player: Player3D, drops: LootDrop3D[]): LootDrop3D | null {
    let best: LootDrop3D | null = null;
    let bestScore = Infinity;
    for (const d of drops) {
      if (d.collected) continue;
      const dist = Math.hypot(d.x - player.x, d.y - player.y);
      if (dist > 480) continue;
      // 裝備與礦石享有優先權重
      const priorityBias = d.payload.kind === 'weapon' || d.payload.kind === 'gear' ? 0.55 : 0.9;
      const score = dist * priorityBias;
      if (score < bestScore) {
        bestScore = score;
        best = d;
      }
    }
    return best;
  }

  private findNearestMonster(player: Player3D, monsters: Monster3D[]): Monster3D | null {
    let best: Monster3D | null = null;
    let bestDist = Infinity;
    for (const m of monsters) {
      if (!m.isAlive()) continue;
      const d = Math.hypot(m.x - player.x, m.y - player.y);
      if (d < bestDist) {
        bestDist = d;
        best = m;
      }
    }
    return best;
  }

  private trySmartSkillCast(ctx: AutoBattleContext, aimAngle: number, selfHpPct: number): boolean {
    const needDefense = selfHpPct < 65 || ctx.teammateLowHp;

    // 1. 優先檢查二轉專屬奧義（R 鍵）
    const ultSnap = ctx.skillSystem.buildUltimateSlotSnapshot(ctx.player);
    if (
      ultSnap.unlocked &&
      ultSnap.cooldownRemainingMs <= 0 &&
      ctx.player.state.mp >= ultSnap.mpCost
    ) {
      const isDefUlt = Boolean(ultSnap.advancedClassId && DEFENSIVE_ULT_ADV_IDS.has(ultSnap.advancedClassId));
      if (!isDefUlt || needDefense) {
        if (ctx.onCastUltimate(aimAngle)) {
          return true;
        }
      }
    }

    // 2. 掃描 5 格技能槽，由高階（T5 → T1）優先施放
    const slots = ctx.skillSystem.buildSkillSlotSnapshots(ctx.player);
    const ordered = [...slots]
      .filter((sl) => sl.unlocked && sl.skillId && sl.cooldownRemainingMs <= 0 && ctx.player.state.mp >= sl.mpCost)
      .sort((a, b) => b.tier - a.tier);

    for (const sl of ordered) {
      const sid = sl.skillId!;
      if (DEFENSIVE_SKILL_IDS.has(sid) && !needDefense) {
        continue;
      }
      if (ctx.onCastSkillSlot(sl.slotIndex, aimAngle)) {
        return true;
      }
    }

    return false;
  }
}
