import * as THREE from 'three';
import { isInsideSafeZone, MAP_CONFIGS } from '../config/mapConfig';
import { MONSTER_CONFIGS } from '../config/monsters';
import { CharacterModel3D } from '../engine3d/CharacterModel3D';
import { clamp, getActiveMap, resolveWorldCollision } from '../engine3d/CoordUtils';
import { VfxManager3D } from '../engine3d/VfxManager3D';
import { CombatSystem } from '../systems/CombatSystem';
import {
  MonsterConfig,
  MonsterId,
  MonsterStatusType,
  NetworkMonsterState,
} from '../types/game';
import { Player3D } from './Player3D';

type MonsterAIState = 'IDLE' | 'CHASE' | 'ATTACK' | 'RETURN' | 'DEAD';

interface ActiveStatus {
  type: MonsterStatusType;
  remainingMs: number;
  tickAccumMs: number;
  tickDamage: number;
  strength: number;
}

export interface MonsterDamageOptions {
  knockbackForce?: number;
  forceCrit?: boolean;
  ignoreDefenseRatio?: number;
  holyBonus?: boolean;
  executeBonus?: boolean;
  critDamageBonus?: number;
  bossDamageBonus?: number;
}

export interface MonsterTowerScale {
  level: number;
  hpMult: number;
  atkMult: number;
  defMult: number;
  speedMult?: number;
  attackIntervalMult?: number;
  bossCastCdMult?: number;
  namePrefix?: string;
  noRespawn?: boolean;
}

export class Monster3D {
  public readonly id: string;
  public readonly config: MonsterConfig;
  public readonly model: CharacterModel3D;
  public readonly spawnX: number;
  public readonly spawnY: number;
  public readonly noRespawn: boolean;
  private readonly bossCastCdMult: number;

  public x: number;
  public y: number;
  public hp: number;
  public state: MonsterAIState = 'IDLE';
  public castingLabel: string | null = null;

  // 多人共鬥同步欄位（Boss 讀條序號與 15 秒攻擊貢獻追蹤）
  public castSeq = 0;
  public castTx = 0;
  public castTy = 0;
  public castRadius = 175;
  public castTheme: 'void' | 'frost' | 'flame' = 'void';
  public castPattern = 0;

  private recentAttackers = new Map<string, number>();
  private remoteTargetX: number;
  private remoteTargetY: number;
  private remoteTargetAngle = Math.PI / 2;
  private remoteStatusList: MonsterStatusType[] = [];
  private isRemoteControlled = false;
  private lastPlayedRemoteCastSeq = 0;
  private pendingRemoteCast: NetworkMonsterState | null = null;

  public diedWhilePoisoned = false;
  private facingAngle = Math.PI / 2;
  private statuses = new Map<MonsterStatusType, ActiveStatus>();
  private walkPhase = Math.random() * Math.PI * 2;
  private patrolTarget: { x: number; y: number } | null = null;
  private idleWaitMs = 0;
  private attackCooldownMs = 0;
  private bossSpecialCooldownMs = 4200;
  private bossCastTimerMs = 0;
  private bossSpecialPattern = 0;
  private lungeTimerMs = 0;
  private knockbackTimerMs = 0;
  private knockVx = 0;
  private knockVy = 0;
  private respawnTimerMs = 0;
  private respawnFadeMs = 0;

  constructor(
    id: string,
    private readonly scene: THREE.Scene,
    private readonly vfx: VfxManager3D,
    monsterId: MonsterId,
    spawnX: number,
    spawnY: number,
    towerScale?: MonsterTowerScale,
  ) {
    this.id = id;
    const baseCfg = MONSTER_CONFIGS[monsterId];
    this.bossCastCdMult = towerScale?.bossCastCdMult ?? 1;
    if (towerScale) {
      const spdMult = towerScale.speedMult ?? 1;
      const atkCdMult = towerScale.attackIntervalMult ?? 1;
      this.config = {
        ...baseCfg,
        name: towerScale.namePrefix ? `${towerScale.namePrefix}${baseCfg.name}` : baseCfg.name,
        level: towerScale.level,
        maxHp: Math.max(40, Math.round(baseCfg.maxHp * towerScale.hpMult)),
        attack: Math.max(8, Math.round(baseCfg.attack * towerScale.atkMult)),
        defense: Math.max(1, Math.round(baseCfg.defense * towerScale.defMult)),
        moveSpeed: Math.round(baseCfg.moveSpeed * spdMult),
        attackCooldownMs: Math.max(480, Math.round(baseCfg.attackCooldownMs * atkCdMult)),
        aggroRadius: 900,
        leashRadius: 1200,
        respawnMs: 99999999,
      };
      this.noRespawn = Boolean(towerScale.noRespawn);
      if (this.bossCastCdMult < 1) {
        this.bossSpecialCooldownMs = Math.max(2200, Math.round(4200 * this.bossCastCdMult));
      }
    } else {
      this.config = baseCfg;
      this.noRespawn = false;
    }
    this.spawnX = spawnX;
    this.spawnY = spawnY;
    this.x = spawnX;
    this.y = spawnY;
    this.remoteTargetX = spawnX;
    this.remoteTargetY = spawnY;
    this.hp = this.config.maxHp;

    this.model = new CharacterModel3D({ type: 'monster', monsterId });
    this.scene.add(this.model.group);
    this.model.syncTransform(this.x, this.y, this.facingAngle, 0);
  }

  isAlive(): boolean {
    return this.state !== 'DEAD';
  }

  /** 回傳目前正在讀條的 Boss 紅圈危險區（供自動掛機紅圈閃避判定） */
  getActiveDangerZone(): { x: number; y: number; radius: number } | null {
    if (!this.isAlive() || !this.castingLabel || this.castRadius <= 0) return null;
    return { x: this.castTx, y: this.castTy, radius: this.castRadius };
  }

  recordAttacker(uid: string, nowMs = Date.now()): void {
    if (!uid) return;
    this.recentAttackers.set(uid, nowMs);
  }

  getRecentParticipants(windowMs = 15000, nowMs = Date.now()): string[] {
    const out: string[] = [];
    for (const [uid, ts] of this.recentAttackers.entries()) {
      if (nowMs - ts <= windowMs) {
        out.push(uid);
      }
    }
    return out;
  }

  getStatusBadges(): string[] {
    const activeSet = new Set<MonsterStatusType>(
      this.isRemoteControlled ? this.remoteStatusList : Array.from(this.statuses.keys()),
    );
    const badges: string[] = [];
    if (activeSet.has('stun')) badges.push('⚡暈');
    if (activeSet.has('poison')) badges.push('☠毒');
    if (activeSet.has('burn')) badges.push('🔥燒');
    if (activeSet.has('slow')) badges.push('❄緩');
    if (activeSet.has('weaken')) badges.push('↓弱');
    if (activeSet.has('defDown')) badges.push('🛡破');
    return badges;
  }

  applyStatus(
    type: MonsterStatusType,
    durationMs: number,
    options?: { tickDamage?: number; strength?: number },
  ): void {
    if (!this.isAlive()) return;
    const existing = this.statuses.get(type);
    this.statuses.set(type, {
      type,
      remainingMs: Math.max(durationMs, existing?.remainingMs ?? 0),
      tickAccumMs: existing?.tickAccumMs ?? 0,
      tickDamage: Math.max(options?.tickDamage ?? 0, existing?.tickDamage ?? 0),
      strength: Math.max(options?.strength ?? 0, existing?.strength ?? 0),
    });
    this.refreshStatusTint();
  }

  hasStatus(type: MonsterStatusType): boolean {
    return this.statuses.has(type);
  }

  getEffectiveAttack(): number {
    const weaken = this.statuses.get('weaken');
    if (weaken) {
      return Math.max(2, Math.round(this.config.attack * (1 - weaken.strength)));
    }
    return this.config.attack;
  }

  takeDamage(
    rawAttack: number,
    critChance: number,
    multiplier: number,
    sourceX: number,
    sourceY: number,
    opts?: number | MonsterDamageOptions,
    attackerUid?: string,
  ): { killed: boolean; damage: number; isCrit: boolean } {
    if (!this.isAlive()) {
      return { killed: false, damage: 0, isCrit: false };
    }

    if (attackerUid) {
      this.recordAttacker(attackerUid);
    }

    const options: MonsterDamageOptions =
      typeof opts === 'number' ? { knockbackForce: opts } : (opts ?? {});

    const defDown = this.statuses.get('defDown');
    const defStatusMult = defDown ? Math.max(0.2, 1 - defDown.strength) : 1;
    const effectiveDefense =
      this.config.defense * defStatusMult * (1 - (options.ignoreDefenseRatio ?? 0));
    let finalMultiplier = multiplier;

    const isUndeadBonus = Boolean(options.holyBonus && this.config.race === 'undead');
    if (isUndeadBonus) finalMultiplier *= 1.35;

    const isExecute = Boolean(options.executeBonus && this.hp / this.config.maxHp <= 0.42);
    if (isExecute) finalMultiplier *= 1.5;

    const effectiveCrit = options.forceCrit ? 1.0 : critChance;
    const { damage, isCrit } = CombatSystem.rollPlayerDamage(
      rawAttack,
      effectiveCrit,
      effectiveDefense,
      finalMultiplier,
      {
        critDamageBonus: options.critDamageBonus,
        bossDamageBonus: options.bossDamageBonus,
        isBossTarget: Boolean(this.config.isBoss),
      },
    );

    this.hp = Math.max(0, this.hp - damage);
    this.model.triggerHitFlash(110);

    const knockbackForce = options.knockbackForce ?? 185;
    if (knockbackForce > 0) {
      const angle = Math.atan2(this.y - sourceY, this.x - sourceX);
      this.knockVx = Math.cos(angle) * knockbackForce;
      this.knockVy = Math.sin(angle) * knockbackForce;
      this.knockbackTimerMs = 140;
    }

    let color = isCrit ? '#facc15' : '#ffffff';
    let suffix = isCrit ? '!' : '';
    if (isExecute) {
      color = '#f472b6';
      suffix = ' 處決!';
    } else if (isUndeadBonus) {
      color = '#fde047';
      suffix = ' 聖光!';
    }

    const fontSize = isCrit || isExecute ? 22 : 17;
    this.vfx.spawnFloatingText(this.x, this.y, `${damage}${suffix}`, color, fontSize, this.model.baseHeight + 0.3);
    this.vfx.spawnBurstParticles(
      this.x,
      this.y,
      isUndeadBonus ? 0xfde047 : isCrit ? 0xfacc15 : 0xf87171,
      isCrit ? 10 : 6,
      72,
      1.1,
    );

    if (this.hp <= 0) {
      this.die();
      return { killed: true, damage, isCrit };
    }

    if (this.state === 'IDLE') {
      this.state = 'CHASE';
    }
    return { killed: false, damage, isCrit };
  }

  /** 房主匯出目前怪物狀態供 150ms 節流同步 */
  toNetworkState(): NetworkMonsterState {
    return {
      id: this.id,
      x: Math.round(this.x),
      y: Math.round(this.y),
      hp: Math.round(this.hp),
      maxHp: this.config.maxHp,
      state: this.state,
      facingAngle: this.facingAngle,
      alive: this.isAlive(),
      statuses: Array.from(this.statuses.keys()),
      castingLabel: this.castingLabel,
      castSeq: this.castSeq,
      castTx: Math.round(this.castTx),
      castTy: Math.round(this.castTy),
      castRadius: this.castRadius,
      castTheme: this.castTheme,
      castPattern: this.castPattern,
      updatedAt: Date.now(),
    };
  }

  /** 非房主接收房主同步快照（平滑插值，避免瞬移與重置 Boss 血量） */
  applyRemoteState(snap: NetworkMonsterState): void {
    this.isRemoteControlled = true;
    const prevHp = this.hp;
    const wasAlive = this.isAlive();

    this.remoteTargetX = snap.x;
    this.remoteTargetY = snap.y;
    this.remoteTargetAngle = snap.facingAngle;
    this.hp = Math.max(0, Math.min(this.config.maxHp, snap.hp));
    this.state = snap.alive ? (snap.state === 'DEAD' ? 'IDLE' : snap.state) : 'DEAD';
    this.castingLabel = snap.castingLabel ?? null;
    this.remoteStatusList = Array.isArray(snap.statuses) ? snap.statuses : [];
    this.castSeq = Math.max(this.castSeq, snap.castSeq ?? 0);
    this.castTx = snap.castTx ?? this.castTx;
    this.castTy = snap.castTy ?? this.castTy;
    this.castRadius = snap.castRadius ?? this.castRadius;
    this.castTheme = snap.castTheme ?? this.castTheme;
    this.castPattern = snap.castPattern ?? 0;

    if (!wasAlive && snap.alive) {
      this.x = snap.x;
      this.y = snap.y;
      this.model.setOpacity(1);
      this.model.setVisible(true);
    } else if (wasAlive && !snap.alive) {
      this.model.setVisible(false);
      this.vfx.spawnBurstParticles(this.x, this.y, 0x94a3b8, 12, 95, 0.9);
    } else if (snap.alive && Math.hypot(snap.x - this.x, snap.y - this.y) > 420) {
      this.x = snap.x;
      this.y = snap.y;
    }

    if (snap.alive && prevHp - this.hp >= 1) {
      const diff = Math.round(prevHp - this.hp);
      this.model.triggerHitFlash(100);
      this.vfx.spawnFloatingText(
        this.x,
        this.y,
        `${diff}`,
        '#fef08a',
        16,
        this.model.baseHeight + 0.3,
      );
    }

    if (snap.alive && snap.castSeq && snap.castSeq > this.lastPlayedRemoteCastSeq) {
      this.lastPlayedRemoteCastSeq = snap.castSeq;
      this.pendingRemoteCast = snap;
    }

    this.refreshStatusTint();
  }

  /** 非房主每幀平滑插值怪物位置與播放遠端同步的 Boss 紅圈大招 */
  updateRemote(deltaMs: number, player: Player3D): void {
    this.isRemoteControlled = true;
    if (!this.isAlive()) {
      this.model.setVisible(false);
      return;
    }
    this.model.setVisible(true);

    if (this.pendingRemoteCast) {
      const snap = this.pendingRemoteCast;
      this.pendingRemoteCast = null;
      this.triggerRemoteBossWarning(snap, player);
    }

    const dt = deltaMs / 1000;
    const prevX = this.x;
    const prevY = this.y;
    const alpha = Math.min(1, dt * 10);
    this.x += (this.remoteTargetX - this.x) * alpha;
    this.y += (this.remoteTargetY - this.y) * alpha;

    let diff = this.remoteTargetAngle - this.facingAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.facingAngle += diff * Math.min(1, dt * 12);

    const moved = Math.hypot(this.x - prevX, this.y - prevY) > 0.3;
    this.walkPhase += deltaMs * (moved ? 0.015 : 0.004);
    this.model.syncTransform(this.x, this.y, this.facingAngle, deltaMs, {
      isMoving: moved,
      walkPhase: this.walkPhase,
    });
  }

  private triggerRemoteBossWarning(snap: NetworkMonsterState, player: Player3D): void {
    const tx = snap.castTx;
    const ty = snap.castTy;
    if (this.config.id === 'boss_frost_dragon') {
      const r = snap.castRadius || 215;
      this.vfx.spawnFloatingText(this.x, this.y, '極寒吐息！', '#38bdf8', 22, this.model.baseHeight + 0.5);
      this.vfx.spawnBossWarningZone(
        tx,
        ty,
        r,
        1250,
        () => {
          if (!this.isAlive()) return;
          if (Math.hypot(player.x - tx, player.y - ty) <= r) {
            player.takeDamage(Math.round(this.getEffectiveAttack() * 1.65), tx, ty);
            player.applyBuff('chilled', '❄ 極寒緩速', '#38bdf8', 3500, 1);
          }
        },
        'frost',
      );
    } else if (this.config.id === 'boss_flame_dragon') {
      if ((snap.castPattern ?? 0) === 0) {
        const r = snap.castRadius || 230;
        this.vfx.spawnFloatingText(this.x, this.y, '龍息烈焰！', '#f97316', 23, this.model.baseHeight + 0.6);
        this.vfx.spawnBossWarningZone(
          tx,
          ty,
          r,
          1250,
          () => {
            if (!this.isAlive()) return;
            if (Math.hypot(player.x - tx, player.y - ty) <= r) {
              player.takeDamage(Math.round(this.getEffectiveAttack() * 1.8), tx, ty);
              player.applyBuff('burning', '🔥 龍炎灼燒', '#fb923c', 4000, 2);
            }
          },
          'flame',
        );
      } else {
        this.vfx.spawnFloatingText(this.x, this.y, '深淵隕石雨！', '#ef4444', 23, this.model.baseHeight + 0.6);
        const offsets: Array<[number, number, number]> = [
          [0, 0, 1100],
          [115, -75, 1300],
          [-110, 85, 1480],
        ];
        const meteorR = 145;
        for (const [ox, oy, delay] of offsets) {
          const mx = clamp(tx + ox, 590, 3120);
          const my = clamp(ty + oy, 100, 1700);
          this.vfx.spawnBossWarningZone(
            mx,
            my,
            meteorR,
            delay,
            () => {
              if (!this.isAlive()) return;
              if (Math.hypot(player.x - mx, player.y - my) <= meteorR) {
                player.takeDamage(Math.round(this.getEffectiveAttack() * 1.4), mx, my);
                player.applyBuff('burning', '🔥 龍炎灼燒', '#fb923c', 3200, 2);
              }
            },
            'flame',
          );
        }
      }
    } else {
      const r = snap.castRadius || 175;
      this.vfx.spawnFloatingText(this.x, this.y, '深淵滅世爆！', '#e879f9', 20, this.model.baseHeight + 0.5);
      this.vfx.spawnBossWarningZone(
        tx,
        ty,
        r,
        1150,
        () => {
          if (!this.isAlive()) return;
          if (Math.hypot(player.x - tx, player.y - ty) <= r) {
            player.takeDamage(Math.round(this.getEffectiveAttack() * 1.55), tx, ty);
          }
        },
        'void',
      );
    }
  }

  private applyDirectDotDamage(amount: number, color: string, label: string): boolean {
    if (!this.isAlive()) return false;
    const dmg = Math.max(1, Math.round(amount));
    this.hp = Math.max(0, this.hp - dmg);
    this.vfx.spawnFloatingText(this.x, this.y, `${label}-${dmg}`, color, 14, this.model.baseHeight + 0.15);
    if (this.hp <= 0) {
      this.die();
      return true;
    }
    return false;
  }

  private die(): void {
    this.diedWhilePoisoned = this.statuses.has('poison');
    this.state = 'DEAD';
    this.castingLabel = null;
    this.statuses.clear();
    this.respawnTimerMs = this.config.respawnMs;
    this.model.setVisible(false);
    this.vfx.spawnBurstParticles(this.x, this.y, 0x94a3b8, 12, 95, 0.9);
  }

  private respawn(): void {
    this.diedWhilePoisoned = false;
    this.hp = this.config.maxHp;
    this.state = 'IDLE';
    this.castingLabel = null;
    this.statuses.clear();
    this.recentAttackers.clear();
    this.patrolTarget = null;
    this.attackCooldownMs = 500;
    this.x = this.spawnX;
    this.y = this.spawnY;
    this.respawnFadeMs = 340;
    this.model.setStatusTint(null);
    this.model.setOpacity(0.1);
    this.model.setVisible(true);
  }

  private moveWithSafeClamp(nx: number, ny: number): void {
    const safeMinX = MAP_CONFIGS[getActiveMap()].safeZoneRightX + 42;
    const resolved = resolveWorldCollision(Math.max(safeMinX, nx), ny, this.config.bodyRadius);
    this.x = Math.max(safeMinX, resolved.x);
    this.y = resolved.y;
  }

  update(
    deltaMs: number,
    _cameraYaw: number,
    player: Player3D,
    onAttackPlayer: (monster: Monster3D) => void,
    onKilledByStatus?: (monster: Monster3D) => void,
  ): void {
    this.isRemoteControlled = false;
    if (this.state === 'DEAD') {
      this.respawnTimerMs -= deltaMs;
      if (this.respawnTimerMs <= 0) {
        this.respawn();
      }
      return;
    }

    const dt = deltaMs / 1000;
    if (this.respawnFadeMs > 0) {
      this.respawnFadeMs = Math.max(0, this.respawnFadeMs - deltaMs);
      this.model.setOpacity(1 - this.respawnFadeMs / 340);
    }

    let statusChanged = false;
    for (const [key, st] of this.statuses.entries()) {
      st.remainingMs -= deltaMs;
      if (st.type === 'poison' || st.type === 'burn') {
        st.tickAccumMs += deltaMs;
        if (st.tickAccumMs >= 800) {
          st.tickAccumMs -= 800;
          const killed = this.applyDirectDotDamage(
            st.tickDamage,
            st.type === 'poison' ? '#4ade80' : '#fb923c',
            st.type === 'poison' ? '毒' : '燒',
          );
          if (killed) {
            onKilledByStatus?.(this);
            return;
          }
        }
      }
      if (st.remainingMs <= 0) {
        this.statuses.delete(key);
        statusChanged = true;
      }
    }
    if (statusChanged) this.refreshStatusTint();

    if (this.attackCooldownMs > 0) {
      this.attackCooldownMs = Math.max(0, this.attackCooldownMs - deltaMs);
    }
    if (this.bossSpecialCooldownMs > 0) {
      this.bossSpecialCooldownMs = Math.max(0, this.bossSpecialCooldownMs - deltaMs);
    }
    if (this.bossCastTimerMs > 0) {
      this.bossCastTimerMs = Math.max(0, this.bossCastTimerMs - deltaMs);
      if (this.bossCastTimerMs === 0) {
        this.castingLabel = null;
      }
    }
    if (this.lungeTimerMs > 0) {
      this.lungeTimerMs = Math.max(0, this.lungeTimerMs - deltaMs);
    }

    let vx = 0;
    let vy = 0;
    const activeMap = getActiveMap();
    const safeMinX = MAP_CONFIGS[activeMap].safeZoneRightX + 42;

    if (this.knockbackTimerMs > 0) {
      this.knockbackTimerMs = Math.max(0, this.knockbackTimerMs - deltaMs);
      this.moveWithSafeClamp(this.x + this.knockVx * dt, this.y + this.knockVy * dt);
    } else if (!this.statuses.has('stun') && this.bossCastTimerMs <= 0) {
      const slowStatus = this.statuses.get('slow');
      const speedMultiplier = slowStatus ? Math.max(0.32, 1 - slowStatus.strength) : 1;
      const playerSafe = isInsideSafeZone(player.x, player.y, activeMap) || player.isStealthed();
      const distToPlayer = Math.hypot(player.x - this.x, player.y - this.y);
      const distToSpawn = Math.hypot(this.x - this.spawnX, this.y - this.spawnY);

      // 3 大世界魔王專屬紅圈讀條大招
      if (
        this.config.isBoss &&
        !playerSafe &&
        (this.state === 'CHASE' || this.state === 'ATTACK') &&
        distToPlayer <= 420 &&
        this.bossSpecialCooldownMs <= 0
      ) {
        this.castBossSpecial(player);
      }

      switch (this.state) {
        case 'IDLE': {
          if (!playerSafe && distToPlayer <= this.config.aggroRadius) {
            this.state = 'CHASE';
            break;
          }
          if (!this.patrolTarget) {
            this.idleWaitMs -= deltaMs;
            if (this.idleWaitMs <= 0) {
              const angle = Math.random() * Math.PI * 2;
              const r = 30 + Math.random() * 65;
              this.patrolTarget = {
                x: Math.max(safeMinX + 24, this.spawnX + Math.cos(angle) * r),
                y: clamp(this.spawnY + Math.sin(angle) * r, 95, 1705),
              };
            }
          } else {
            const dx = this.patrolTarget.x - this.x;
            const dy = this.patrolTarget.y - this.y;
            const d = Math.hypot(dx, dy);
            if (d < 10) {
              this.patrolTarget = null;
              this.idleWaitMs = 1200 + Math.random() * 1400;
            } else {
              const speed = this.config.moveSpeed * 0.45 * speedMultiplier;
              vx = (dx / d) * speed;
              vy = (dy / d) * speed;
              this.facingAngle = Math.atan2(dy, dx);
            }
          }
          break;
        }

        case 'CHASE': {
          if (playerSafe || distToSpawn > this.config.leashRadius || distToPlayer > this.config.leashRadius) {
            this.state = 'RETURN';
            break;
          }
          if (distToPlayer <= this.config.attackRange) {
            this.state = 'ATTACK';
            break;
          }
          const angle = Math.atan2(player.y - this.y, player.x - this.x);
          const moveSpd = this.config.moveSpeed * speedMultiplier;
          vx = Math.cos(angle) * moveSpd;
          vy = Math.sin(angle) * moveSpd;
          this.facingAngle = angle;
          if (this.x <= safeMinX + 4 && vx < 0) {
            this.state = 'RETURN';
            vx = 0;
            vy = 0;
          }
          break;
        }

        case 'ATTACK': {
          if (playerSafe || distToSpawn > this.config.leashRadius) {
            this.state = 'RETURN';
            break;
          }
          if (distToPlayer > this.config.attackRange + 16) {
            this.state = 'CHASE';
            break;
          }
          this.facingAngle = Math.atan2(player.y - this.y, player.x - this.x);
          if (this.attackCooldownMs <= 0) {
            this.attackCooldownMs = this.config.attackCooldownMs;
            this.lungeTimerMs = 200;
            this.vfx.spawnBurstParticles(
              this.x + Math.cos(this.facingAngle) * 20,
              this.y + Math.sin(this.facingAngle) * 20,
              0xf87171,
              4,
              40,
              0.9,
            );
            onAttackPlayer(this);
          }
          break;
        }

        case 'RETURN': {
          const dx = this.spawnX - this.x;
          const dy = this.spawnY - this.y;
          const d = Math.hypot(dx, dy);
          if (d < 14) {
            this.hp = this.config.maxHp;
            this.state = 'IDLE';
          } else {
            const speed = this.config.moveSpeed * 1.15;
            vx = (dx / d) * speed;
            vy = (dy / d) * speed;
            this.facingAngle = Math.atan2(dy, dx);
            if (this.hp < this.config.maxHp) {
              this.hp = Math.min(this.config.maxHp, this.hp + this.config.maxHp * 0.2 * dt);
            }
          }
          break;
        }
      }

      if (Math.abs(vx) > 0.1 || Math.abs(vy) > 0.1) {
        this.moveWithSafeClamp(this.x + vx * dt, this.y + vy * dt);
      }
    }

    const moving = Math.hypot(vx, vy) > 8;
    this.walkPhase += deltaMs * (moving ? 0.015 : 0.004);
    const lungePunch = this.lungeTimerMs > 0 ? Math.sin((this.lungeTimerMs / 200) * Math.PI) : 0;

    this.model.syncTransform(this.x, this.y, this.facingAngle, deltaMs, {
      isMoving: moving,
      walkPhase: this.walkPhase,
      attackPunch: lungePunch,
    });
  }

  private castBossSpecial(player: Player3D): void {
    const tx = player.x;
    const ty = player.y;
    this.facingAngle = Math.atan2(ty - this.y, tx - this.x);
    this.lungeTimerMs = 260;
    this.castSeq += 1;
    this.castTx = tx;
    this.castTy = ty;

    if (this.config.id === 'boss_frost_dragon') {
      this.bossSpecialCooldownMs = Math.max(2400, Math.round(5600 * this.bossCastCdMult));
      this.bossCastTimerMs = 1250;
      this.castingLabel = '❄ 寒冰魔龍詠唱【極寒吐息】快閃出紅圈！';
      const aoeRadius = 215;
      this.castRadius = aoeRadius;
      this.castTheme = 'frost';
      this.castPattern = 0;
      this.vfx.spawnFloatingText(this.x, this.y, '極寒吐息！', '#38bdf8', 22, this.model.baseHeight + 0.5);
      this.vfx.spawnBossWarningZone(
        tx,
        ty,
        aoeRadius,
        1250,
        () => {
          if (!this.isAlive()) return;
          if (Math.hypot(player.x - tx, player.y - ty) <= aoeRadius) {
            player.takeDamage(Math.round(this.getEffectiveAttack() * 1.65), tx, ty);
            player.applyBuff('chilled', '❄ 極寒緩速', '#38bdf8', 3500, 1);
          }
        },
        'frost',
      );
      return;
    }

    if (this.config.id === 'boss_flame_dragon') {
      this.bossSpecialPattern = (this.bossSpecialPattern + 1) % 2;
      this.castTheme = 'flame';
      this.castPattern = this.bossSpecialPattern;
      if (this.bossSpecialPattern === 0) {
        // 大招 1：龍息烈焰（超大單圈高爆＋灼燒）
        this.bossSpecialCooldownMs = Math.max(2400, Math.round(5400 * this.bossCastCdMult));
        this.bossCastTimerMs = 1250;
        this.castingLabel = '🔥 深淵炎龍詠唱【龍息烈焰】快閃出紅圈！';
        const aoeRadius = 230;
        this.castRadius = aoeRadius;
        this.vfx.spawnFloatingText(this.x, this.y, '龍息烈焰！', '#f97316', 23, this.model.baseHeight + 0.6);
        this.vfx.spawnBossWarningZone(
          tx,
          ty,
          aoeRadius,
          1250,
          () => {
            if (!this.isAlive()) return;
            if (Math.hypot(player.x - tx, player.y - ty) <= aoeRadius) {
              player.takeDamage(Math.round(this.getEffectiveAttack() * 1.8), tx, ty);
              player.applyBuff('burning', '🔥 龍炎灼燒', '#fb923c', 4000, 2);
            }
          },
          'flame',
        );
      } else {
        // 大招 2：深淵隕石雨（連環 3 圈高空轟炸）
        this.bossSpecialCooldownMs = Math.max(2600, Math.round(6200 * this.bossCastCdMult));
        this.bossCastTimerMs = 1450;
        this.castingLabel = '☄ 深淵炎龍詠唱【深淵隕石雨】連環紅圈閃避！';
        const meteorR = 145;
        this.castRadius = meteorR;
        this.vfx.spawnFloatingText(this.x, this.y, '深淵隕石雨！', '#ef4444', 23, this.model.baseHeight + 0.6);
        const offsets: Array<[number, number, number]> = [
          [0, 0, 1100],
          [115, -75, 1300],
          [-110, 85, 1480],
        ];
        for (const [ox, oy, delay] of offsets) {
          const mx = clamp(tx + ox, 590, 3120);
          const my = clamp(ty + oy, 100, 1700);
          this.vfx.spawnBossWarningZone(
            mx,
            my,
            meteorR,
            delay,
            () => {
              if (!this.isAlive()) return;
              if (Math.hypot(player.x - mx, player.y - my) <= meteorR) {
                player.takeDamage(Math.round(this.getEffectiveAttack() * 1.4), mx, my);
                player.applyBuff('burning', '🔥 龍炎灼燒', '#fb923c', 3200, 2);
              }
            },
            'flame',
          );
        }
      }
      return;
    }

    // 古墓骸骨魔王：深淵滅世爆
    this.bossSpecialCooldownMs = Math.max(2400, Math.round(5800 * this.bossCastCdMult));
    this.bossCastTimerMs = 1150;
    this.castingLabel = '⚠ 詠唱中【深淵滅世爆】請閃出紅圈！';
    const aoeRadius = 175;
    this.castRadius = aoeRadius;
    this.castTheme = 'void';
    this.castPattern = 0;
    this.vfx.spawnFloatingText(this.x, this.y, '深淵滅世爆！', '#e879f9', 20, this.model.baseHeight + 0.5);
    this.vfx.spawnBossWarningZone(
      tx,
      ty,
      aoeRadius,
      1150,
      () => {
        if (!this.isAlive()) return;
        if (Math.hypot(player.x - tx, player.y - ty) <= aoeRadius) {
          player.takeDamage(Math.round(this.getEffectiveAttack() * 1.55), tx, ty);
        }
      },
      'void',
    );
  }

  private refreshStatusTint(): void {
    const activeSet = new Set<MonsterStatusType>(
      this.isRemoteControlled ? this.remoteStatusList : Array.from(this.statuses.keys()),
    );
    if (activeSet.has('stun')) this.model.setStatusTint(0xfef08a);
    else if (activeSet.has('slow')) this.model.setStatusTint(0x93c5fd);
    else if (activeSet.has('poison')) this.model.setStatusTint(0x86efac);
    else if (activeSet.has('burn')) this.model.setStatusTint(0xfdba74);
    else if (activeSet.has('weaken')) this.model.setStatusTint(0xd8b4fe);
    else this.model.setStatusTint(null);
  }

  dispose(): void {
    this.scene.remove(this.model.group);
    this.model.dispose();
  }
}
