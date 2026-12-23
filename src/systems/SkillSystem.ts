import * as THREE from 'three';
import { WORLD_HEIGHT, WORLD_WIDTH } from '../config/gameConfig';
import { SAFE_ZONE_RIGHT_X, TOWN_GATE_Y_MAX, TOWN_GATE_Y_MIN } from '../config/mapConfig';
import { getSkillById, getSkillUnlockCheck, MAX_SKILL_LEVEL } from '../config/skills';
import { clamp, wrapAngle } from '../engine3d/CoordUtils';
import { VfxManager3D } from '../engine3d/VfxManager3D';
import { Monster3D, MonsterDamageOptions } from '../entities/Monster3D';
import { Player3D } from '../entities/Player3D';
import { Projectile3D, ProjectileHitRequest } from '../entities/Projectile3D';
import { MonsterStatusType, SkillSlotSnapshot } from '../types/game';

interface ActiveAreaEffect {
  remainingMs: number;
  tickAccumMs: number;
  tickIntervalMs: number;
  onTick: () => void;
  onEnd?: () => void;
}

interface DelayedAction {
  remainingMs: number;
  fn: () => void;
}

export interface CastSkillResult {
  cast: boolean;
  reason?: 'empty' | 'locked' | 'cooldown' | 'low_mp';
  message?: string;
}

export interface SkillHitPayload {
  rawAttack: number;
  critChance: number;
  multiplier: number;
  sourceX: number;
  sourceY: number;
  options?: MonsterDamageOptions;
  statusEffect?: {
    type: MonsterStatusType;
    durationMs: number;
    tickDamage?: number;
    strength?: number;
  };
}

export interface SkillExecutionContext {
  scene: THREE.Scene;
  vfx: VfxManager3D;
  player: Player3D;
  monsters: Monster3D[];
  projectiles: Projectile3D[];
  aimAngle: number;
  cameraYaw: number;
  onMonsterKilled: (monster: Monster3D) => void;
  onApplyDamage?: (
    monster: Monster3D,
    payload: SkillHitPayload,
  ) => { killed: boolean; damage: number; isCrit: boolean };
  onBroadcastVfx?: (evt: {
    skillId: string;
    x: number;
    y: number;
    angle: number;
    color: number;
    targetX?: number;
    targetY?: number;
  }) => void;
  onPriestSupport?: (evt: {
    kind: 'heal' | 'blessing' | 'warCry';
    x: number;
    y: number;
    radius: number;
    amount: number;
    durationMs?: number;
  }) => void;
}

export class SkillSystem {
  private cooldowns = new Map<string, number>();
  private areaEffects: ActiveAreaEffect[] = [];
  private delayedActions: DelayedAction[] = [];

  reset(): void {
    this.cooldowns.clear();
    for (const eff of this.areaEffects) {
      eff.onEnd?.();
    }
    this.areaEffects = [];
    this.delayedActions = [];
  }

  private schedule(delayMs: number, fn: () => void): void {
    this.delayedActions.push({ remainingMs: delayMs, fn });
  }

  update(deltaMs: number): void {
    for (const [skillId, rem] of this.cooldowns.entries()) {
      const next = rem - deltaMs;
      if (next <= 0) {
        this.cooldowns.delete(skillId);
      } else {
        this.cooldowns.set(skillId, next);
      }
    }

    for (let i = this.delayedActions.length - 1; i >= 0; i--) {
      const act = this.delayedActions[i];
      act.remainingMs -= deltaMs;
      if (act.remainingMs <= 0) {
        this.delayedActions.splice(i, 1);
        act.fn();
      }
    }

    for (let i = this.areaEffects.length - 1; i >= 0; i--) {
      const eff = this.areaEffects[i];
      eff.remainingMs -= deltaMs;
      eff.tickAccumMs += deltaMs;
      while (eff.tickAccumMs >= eff.tickIntervalMs) {
        eff.tickAccumMs -= eff.tickIntervalMs;
        eff.onTick();
      }
      if (eff.remainingMs <= 0) {
        eff.onEnd?.();
        this.areaEffects.splice(i, 1);
      }
    }
  }

  upgradeSkill(player: Player3D, skillId: string): { ok: boolean; message: string } {
    const skill = getSkillById(skillId);
    if (!skill || skill.classId !== player.state.classId) {
      return { ok: false, message: '無效的技能。' };
    }

    const curLv = player.state.skillLevels[skillId] ?? 0;
    if (curLv >= MAX_SKILL_LEVEL) {
      return { ok: false, message: `「${skill.name}」已達最高等級 Lv.${MAX_SKILL_LEVEL}！` };
    }

    const check = getSkillUnlockCheck(skill, player.state.level, player.state.skillLevels);
    if (!check.unlockedByCondition) {
      return { ok: false, message: check.reason ?? '尚未滿足解鎖條件。' };
    }

    if (player.state.skillPoints <= 0) {
      return { ok: false, message: '技能點數（SP）不足！' };
    }

    player.state.skillPoints -= 1;
    player.state.skillLevels[skillId] = curLv + 1;

    if (curLv === 0 && !player.state.skillSlots.includes(skillId)) {
      const emptyIdx = player.state.skillSlots.findIndex((s) => s === null);
      if (emptyIdx !== -1) {
        player.state.skillSlots[emptyIdx] = skillId;
      } else {
        player.state.skillSlots[skill.tier - 1] = skillId;
      }
    }

    return {
      ok: true,
      message:
        curLv === 0
          ? `已解鎖技能「${skill.name}」Lv.1！`
          : `「${skill.name}」已升級至 Lv.${curLv + 1}！`,
    };
  }

  assignSkillToSlot(player: Player3D, skillId: string, slotIndex: number): { ok: boolean; message: string } {
    if (slotIndex < 0 || slotIndex > 4) {
      return { ok: false, message: '無效的快捷欄格位。' };
    }
    const skill = getSkillById(skillId);
    if (!skill || skill.classId !== player.state.classId) {
      return { ok: false, message: '找不到該技能。' };
    }
    if ((player.state.skillLevels[skillId] ?? 0) <= 0) {
      return { ok: false, message: `請先消耗 SP 解鎖「${skill.name}」。` };
    }

    const prevIdx = player.state.skillSlots.indexOf(skillId);
    if (prevIdx !== -1 && prevIdx !== slotIndex) {
      player.state.skillSlots[prevIdx] = player.state.skillSlots[slotIndex];
    }
    player.state.skillSlots[slotIndex] = skillId;

    return { ok: true, message: `已將「${skill.name}」裝備至快捷欄第 ${slotIndex + 1} 格！` };
  }

  buildSkillSlotSnapshots(player: Player3D): SkillSlotSnapshot[] {
    const snapshots: SkillSlotSnapshot[] = [];
    for (let i = 0; i < 5; i++) {
      const skillId = player.state.skillSlots[i] ?? null;
      const def = getSkillById(skillId);
      if (!def) {
        snapshots.push({
          slotIndex: i,
          skillId: null,
          name: '空位',
          shortName: '空',
          tier: i + 1,
          level: 0,
          iconColor: 0x334155,
          mpCost: 0,
          cooldownRemainingMs: 0,
          cooldownTotalMs: 1,
          unlocked: false,
        });
        continue;
      }

      const lv = player.state.skillLevels[def.id] ?? 0;
      const unlocked = lv > 0;
      const effectiveLv = Math.max(1, lv);
      const cdrMult = Math.max(0.55, 1 - Math.min(0.45, player.derived.affixTotals.cdrPct));
      const mpCostMult = player.hasMythicPerk('wizard_mp_cost_minus20') ? 0.8 : 1;

      snapshots.push({
        slotIndex: i,
        skillId: def.id,
        name: def.name,
        shortName: def.shortName,
        tier: def.tier,
        level: lv,
        iconColor: def.iconColor,
        mpCost: Math.max(1, Math.round(def.getMpCost(effectiveLv) * mpCostMult)),
        cooldownRemainingMs: this.cooldowns.get(def.id) ?? 0,
        cooldownTotalMs: Math.max(400, Math.round(def.getCooldownMs(effectiveLv) * cdrMult)),
        unlocked,
      });
    }
    return snapshots;
  }

  castSlot(slotIndex: number, ctx: SkillExecutionContext): CastSkillResult {
    const skillId = ctx.player.state.skillSlots[slotIndex] ?? null;
    if (!skillId) {
      return { cast: false, reason: 'empty', message: `快捷欄 ${slotIndex + 1} 號格尚未裝備技能。` };
    }

    const def = getSkillById(skillId);
    if (!def) {
      return { cast: false, reason: 'empty' };
    }

    const lv = ctx.player.state.skillLevels[skillId] ?? 0;
    if (lv <= 0) {
      return {
        cast: false,
        reason: 'locked',
        message: `「${def.name}」尚未解鎖（按 K 開啟技能樹查看解鎖條件）。`,
      };
    }

    const remCd = this.cooldowns.get(skillId) ?? 0;
    if (remCd > 0) {
      return { cast: false, reason: 'cooldown' };
    }

    const mpCostMult = ctx.player.hasMythicPerk('wizard_mp_cost_minus20') ? 0.8 : 1;
    const mpCost = Math.max(1, Math.round(def.getMpCost(lv) * mpCostMult));
    if (ctx.player.state.mp < mpCost) {
      ctx.vfx.spawnFloatingText(ctx.player.x, ctx.player.y, '魔力不足！', '#60a5fa', 16, 2.9);
      return { cast: false, reason: 'low_mp', message: '魔力（MP）不足！可按 7 飲用藍藥水。' };
    }

    ctx.player.state.mp -= mpCost;
    const cdrMult = Math.max(0.55, 1 - Math.min(0.45, ctx.player.derived.affixTotals.cdrPct));
    this.cooldowns.set(skillId, Math.max(400, Math.round(def.getCooldownMs(lv) * cdrMult)));
    ctx.player.aimAt(ctx.aimAngle, ctx.cameraYaw);
    ctx.player.triggerWeaponSwing();

    ctx.onBroadcastVfx?.({
      skillId,
      x: ctx.player.x,
      y: ctx.player.y,
      angle: ctx.aimAngle,
      color: def.iconColor,
    });

    this.executeSkill(skillId, lv, ctx);
    return { cast: true };
  }

  private clampSafeDashPoint(x: number, y: number, fromX: number): { x: number; y: number } {
    let tx = clamp(x, 65, WORLD_WIDTH - 65);
    const ty = clamp(y, 65, WORLD_HEIGHT - 65);
    const inGateY = ty >= TOWN_GATE_Y_MIN + 20 && ty <= TOWN_GATE_Y_MAX - 20;
    if (!inGateY) {
      if (fromX <= SAFE_ZONE_RIGHT_X && tx > SAFE_ZONE_RIGHT_X - 24) {
        tx = SAFE_ZONE_RIGHT_X - 24;
      } else if (fromX >= SAFE_ZONE_RIGHT_X + 40 && tx < SAFE_ZONE_RIGHT_X + 64) {
        tx = SAFE_ZONE_RIGHT_X + 64;
      }
    }
    return { x: tx, y: ty };
  }

  private executeSkill(skillId: string, lv: number, ctx: SkillExecutionContext): void {
    const { scene, vfx, player, monsters, projectiles, aimAngle, cameraYaw, onMonsterKilled } = ctx;
    const pAtk = player.getEffectivePhysicalAttack();
    const mAtk = player.getEffectiveMagicAttack();
    const crit = player.derived.critChance;
    const consumeStealthCrit = (): boolean => player.consumeStealth();

    const hitMonster = (
      m: Monster3D,
      rawAttack: number,
      critChance: number,
      multiplier: number,
      sourceX: number,
      sourceY: number,
      options?: MonsterDamageOptions,
      statusEffect?: SkillHitPayload['statusEffect'],
    ): { killed: boolean; damage: number; isCrit: boolean } => {
      if (ctx.onApplyDamage) {
        const res = ctx.onApplyDamage(m, {
          rawAttack,
          critChance,
          multiplier,
          sourceX,
          sourceY,
          options,
          statusEffect,
        });
        if (res.killed) onMonsterKilled(m);
        return res;
      }
      const res = m.takeDamage(rawAttack, critChance, multiplier, sourceX, sourceY, options);
      if (!res.killed && statusEffect) {
        m.applyStatus(statusEffect.type, statusEffect.durationMs, {
          tickDamage: statusEffect.tickDamage,
          strength: statusEffect.strength,
        });
      }
      if (res.killed) onMonsterKilled(m);
      return res;
    };

    const projApplyHit = ctx.onApplyDamage
      ? (m: Monster3D, req: ProjectileHitRequest) =>
          ctx.onApplyDamage!(m, {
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
          })
      : undefined;

    switch (skillId) {
      // ===================== 戰士 (Warrior) =====================
      case 'warrior_t1': {
        const forceCrit = consumeStealthCrit();
        const mult = 1.55 + (lv - 1) * 0.2;
        vfx.spawnSlashArc(player.x, player.y, aimAngle, 0x60a5fa, 1.35, 210);
        vfx.spawnBurstParticles(
          player.x + Math.cos(aimAngle) * 42,
          player.y + Math.sin(aimAngle) * 42,
          0x93c5fd,
          8,
          80,
          1.1,
        );

        let best: Monster3D | null = null;
        let bestDist = 118;
        for (const m of monsters) {
          if (!m.isAlive()) continue;
          const d = Math.hypot(m.x - player.x, m.y - player.y);
          const diff = Math.abs(wrapAngle(Math.atan2(m.y - player.y, m.x - player.x) - aimAngle));
          if (d <= bestDist + m.config.bodyRadius && (diff <= 1.15 || d <= 54)) {
            best = m;
            bestDist = d;
          }
        }
        if (best) {
          hitMonster(best, pAtk, crit + 0.08, mult, player.x, player.y, {
            knockbackForce: 290,
            forceCrit,
          });
        }
        break;
      }

      case 'warrior_t2': {
        const forceCrit = consumeStealthCrit();
        const aoeBonus = player.hasMythicPerk('warrior_aoe_25') ? 1.25 : 1;
        const radius = Math.round((130 + (lv - 1) * 12) * aoeBonus);
        const mult = 1.65 + (lv - 1) * 0.22;
        vfx.spawnRingWave(player.x, player.y, radius, 0x38bdf8, 340);
        vfx.spawnRingWave(player.x, player.y, radius * 0.72, 0xfacc15, 270);
        vfx.spawnBurstParticles(player.x, player.y, 0x93c5fd, 16, 130, 1.1);
        vfx.shakeCamera(120, 0.22);

        for (const m of monsters) {
          if (!m.isAlive()) continue;
          if (Math.hypot(m.x - player.x, m.y - player.y) <= radius + m.config.bodyRadius) {
            hitMonster(m, pAtk, crit + 0.08, mult, player.x, player.y, {
              knockbackForce: 240,
              forceCrit,
            });
          }
        }
        break;
      }

      case 'warrior_t3': {
        const forceCrit = consumeStealthCrit();
        const mult = 1.8 + (lv - 1) * 0.24;
        const burnTick = Math.max(8, Math.round(pAtk * (0.22 + lv * 0.04)));
        projectiles.push(
          new Projectile3D(scene, vfx, {
            x: player.x + Math.cos(aimAngle) * 28,
            y: player.y + Math.sin(aimAngle) * 28,
            angle: aimAngle,
            speed: 470,
            maxRange: 380,
            visualKind: 'fire_wave',
            attackPower: pAtk,
            critChance: crit + 0.05,
            damageMultiplier: mult,
            piercing: true,
            forceCrit,
            knockbackForce: 170,
            statusEffect: { type: 'burn', durationMs: 4000, tickDamage: burnTick },
            onApplyHit: projApplyHit,
          }),
        );
        vfx.spawnBurstParticles(player.x, player.y, 0xf97316, 10, 85, 1.1);
        break;
      }

      case 'warrior_t4': {
        const durMs = (6 + lv) * 1000;
        player.applyBuff('warCry', '戰吼狂暴', '#f87171', durMs, lv);
        vfx.spawnHolyPillar(player.x, player.y, 52, 0xef4444, 520);
        vfx.spawnRingWave(player.x, player.y, 115, 0xef4444, 380);
        vfx.spawnBurstParticles(player.x, player.y, 0xfef08a, 16, 110, 1.2);
        vfx.spawnFloatingText(player.x, player.y, '戰吼狂暴！', '#fca5a5', 20, 3.0);
        vfx.shakeCamera(130, 0.26);
        // 廣播戰吼狂暴給附近同隊隊友（對隊友額外擴大 +40% 範圍）
        ctx.onPriestSupport?.({
          kind: 'warCry',
          x: player.x,
          y: player.y,
          radius: 300,
          amount: lv,
          durationMs: durMs,
        });
        break;
      }

      case 'warrior_t5': {
        const forceCrit = consumeStealthCrit();
        const aoeBonus = player.hasMythicPerk('warrior_aoe_25') ? 1.25 : 1;
        const radius = Math.round((185 + (lv - 1) * 15) * aoeBonus);
        const mult = 2.6 + (lv - 1) * 0.35;
        const stunMs = Math.round((1.6 + (lv - 1) * 0.35) * 1000);

        vfx.spawnExplosionSphere(player.x, player.y, radius * 0.6, 0xf59e0b, 380);
        vfx.spawnRingWave(player.x, player.y, radius, 0xf59e0b, 460);
        vfx.spawnRingWave(player.x, player.y, radius * 0.65, 0xef4444, 360);
        vfx.spawnGroundCracks(player.x, player.y, radius);
        vfx.spawnBurstParticles(player.x, player.y, 0xfacc15, 24, 165, 1.1);
        vfx.shakeCamera(260, 0.45);

        for (const m of monsters) {
          if (!m.isAlive()) continue;
          if (Math.hypot(m.x - player.x, m.y - player.y) <= radius + m.config.bodyRadius) {
            hitMonster(
              m,
              pAtk,
              crit + 0.12,
              mult,
              player.x,
              player.y,
              { knockbackForce: 280, forceCrit },
              { type: 'stun', durationMs: stunMs },
            );
          }
        }
        break;
      }

      // ===================== 盜賊 (Thief) =====================
      case 'thief_t1': {
        const forceCrit = consumeStealthCrit();
        const eachMult = (1.5 + (lv - 1) * 0.22) / 2;
        const extraCrit = 0.2 + lv * 0.05;

        const doStrike = (strikeIndex: number) => {
          vfx.spawnSlashArc(
            player.x,
            player.y,
            aimAngle + (strikeIndex === 0 ? -0.25 : 0.25),
            0x34d399,
            1.05,
            160,
          );
          for (const m of monsters) {
            if (!m.isAlive()) continue;
            const d = Math.hypot(m.x - player.x, m.y - player.y);
            const diff = Math.abs(wrapAngle(Math.atan2(m.y - player.y, m.x - player.x) - aimAngle));
            if (d <= 98 + m.config.bodyRadius && (diff <= 1.1 || d <= 50)) {
              hitMonster(m, pAtk, crit + extraCrit, eachMult, player.x, player.y, {
                knockbackForce: strikeIndex === 1 ? 120 : 40,
                forceCrit,
              });
            }
          }
        };

        doStrike(0);
        this.schedule(120, () => doStrike(1));
        break;
      }

      case 'thief_t2': {
        const forceCrit = consumeStealthCrit();
        const mult = 1.25 + (lv - 1) * 0.18;
        const poisonTick = Math.max(9, Math.round(pAtk * (0.24 + lv * 0.05)));
        projectiles.push(
          new Projectile3D(scene, vfx, {
            x: player.x + Math.cos(aimAngle) * 22,
            y: player.y + Math.sin(aimAngle) * 22,
            angle: aimAngle,
            speed: 620,
            maxRange: 420,
            visualKind: 'dagger',
            attackPower: pAtk,
            critChance: crit + 0.1,
            damageMultiplier: mult,
            forceCrit,
            knockbackForce: 110,
            statusEffect: { type: 'poison', durationMs: 5000, tickDamage: poisonTick },
            onApplyHit: projApplyHit,
          }),
        );
        break;
      }

      case 'thief_t3': {
        const dashDist = 165 + (lv - 1) * 18;
        const durMs = Math.round((3.2 + lv * 0.5) * 1000);
        const startX = player.x;
        const startY = player.y;

        vfx.spawnBurstParticles(startX, startY, 0x6366f1, 12, 85, 1.1);
        const dest = this.clampSafeDashPoint(
          startX + Math.cos(aimAngle) * dashDist,
          startY + Math.sin(aimAngle) * dashDist,
          startX,
        );
        player.setPosition(dest.x, dest.y);
        player.applyBuff('stealth', '暗影隱身', '#a5b4fc', durMs, lv);
        vfx.spawnBeamLine(startX, startY, dest.x, dest.y, 0x818cf8, 280);
        vfx.spawnRingWave(dest.x, dest.y, 65, 0x6366f1, 280);
        vfx.spawnFloatingText(dest.x, dest.y, '暗影隱身（下次必爆）', '#c4b5fd', 16, 3.0);
        break;
      }

      case 'thief_t4': {
        const forceCrit = consumeStealthCrit();
        const durMs = 2500;
        const tickMult = 0.65 + (lv - 1) * 0.12;
        const radius = 128;
        player.applyBuff('bladeDance', '刃舞閃避', '#2dd4bf', durMs, lv);
        vfx.spawnFloatingText(player.x, player.y, '刃舞殘影！', '#5eead4', 18, 3.0);

        let firstTick = true;
        this.areaEffects.push({
          remainingMs: durMs,
          tickAccumMs: 480,
          tickIntervalMs: 500,
          onTick: () => {
            vfx.spawnRingWave(player.x, player.y, radius, 0x14b8a6, 240);
            vfx.spawnBurstParticles(player.x, player.y, 0x5eead4, 10, 115, 1.1);
            for (const m of monsters) {
              if (!m.isAlive()) continue;
              if (Math.hypot(m.x - player.x, m.y - player.y) <= radius + m.config.bodyRadius) {
                hitMonster(m, pAtk, crit + 0.15, tickMult, player.x, player.y, {
                  knockbackForce: 65,
                  forceCrit: firstTick && forceCrit,
                });
              }
            }
            firstTick = false;
          },
        });
        break;
      }

      case 'thief_t5': {
        const forceCrit = consumeStealthCrit();
        const totalMult = 2.8 + (lv - 1) * 0.36;
        let target: Monster3D | null = null;
        let bestDist = 360;
        for (const m of monsters) {
          if (!m.isAlive()) continue;
          const d = Math.hypot(m.x - player.x, m.y - player.y);
          if (d < bestDist) {
            bestDist = d;
            target = m;
          }
        }

        const originX = player.x;
        const originY = player.y;
        vfx.spawnBurstParticles(originX, originY, 0xec4899, 12, 95, 1.1);

        if (target) {
          const behindX = target.x + (player.x < target.x ? 46 : -46);
          const dest = this.clampSafeDashPoint(behindX, target.y, originX);
          player.setPosition(dest.x, dest.y);
          player.aimAt(Math.atan2(target.y - dest.y, target.x - dest.x), cameraYaw);
          vfx.spawnBeamLine(originX, originY, dest.x, dest.y, 0xf472b6, 320);

          const lockedTarget = target;
          for (let hit = 0; hit < 3; hit++) {
            this.schedule(hit * 95, () => {
              if (!lockedTarget.isAlive()) return;
              vfx.spawnSlashArc(lockedTarget.x, lockedTarget.y, hit * 1.1, 0xec4899, 1.15, 180);
              vfx.spawnBurstParticles(lockedTarget.x, lockedTarget.y, 0xec4899, 8, 90, 1.1);
              hitMonster(lockedTarget, pAtk, crit + 0.25, totalMult / 3, player.x, player.y, {
                knockbackForce: hit === 2 ? 200 : 30,
                forceCrit: forceCrit || hit === 2,
                executeBonus: true,
              });
            });
          }
          vfx.shakeCamera(160, 0.28);
        } else {
          const dest = this.clampSafeDashPoint(
            originX + Math.cos(aimAngle) * 190,
            originY + Math.sin(aimAngle) * 190,
            originX,
          );
          player.setPosition(dest.x, dest.y);
          vfx.spawnBeamLine(originX, originY, dest.x, dest.y, 0xf472b6, 280);
          vfx.spawnRingWave(dest.x, dest.y, 95, 0xec4899, 280);
        }
        break;
      }

      // ===================== 弓箭手 (Archer) =====================
      case 'archer_t1': {
        const forceCrit = consumeStealthCrit();
        const mult = 1.5 + (lv - 1) * 0.22;
        projectiles.push(
          new Projectile3D(scene, vfx, {
            x: player.x + Math.cos(aimAngle) * 24,
            y: player.y + Math.sin(aimAngle) * 24,
            angle: aimAngle,
            speed: 680,
            maxRange: 500,
            visualKind: 'arrow',
            tintColor: 0xfef08a,
            attackPower: pAtk,
            critChance: crit + 0.1,
            damageMultiplier: mult,
            forceCrit,
            knockbackForce: 270,
            onApplyHit: projApplyHit,
          }),
        );
        break;
      }

      case 'archer_t2': {
        const forceCrit = consumeStealthCrit();
        const extraArrows = player.hasMythicPerk('archer_multishot_plus2') ? 2 : 0;
        const count = 2 + lv + extraArrows;
        const mult = 1.05 + (lv - 1) * 0.14;
        const spread = extraArrows > 0 ? 0.13 : 0.16;
        const startOffset = -((count - 1) / 2) * spread;
        for (let i = 0; i < count; i++) {
          const a = aimAngle + startOffset + i * spread;
          projectiles.push(
            new Projectile3D(scene, vfx, {
              x: player.x + Math.cos(a) * 22,
              y: player.y + Math.sin(a) * 22,
              angle: a,
              speed: 610,
              maxRange: 470,
              visualKind: 'arrow',
              tintColor: 0x86efac,
              attackPower: pAtk,
              critChance: crit + 0.06,
              damageMultiplier: mult,
              forceCrit,
              knockbackForce: 140,
              onApplyHit: projApplyHit,
            }),
          );
        }
        vfx.spawnBurstParticles(player.x, player.y, 0x4ade80, 8, 65, 1.1);
        break;
      }

      case 'archer_t3': {
        const forceCrit = consumeStealthCrit();
        const mult = 1.65 + (lv - 1) * 0.22;
        const slowMs = Math.round((3 + lv * 0.5) * 1000);
        projectiles.push(
          new Projectile3D(scene, vfx, {
            x: player.x + Math.cos(aimAngle) * 24,
            y: player.y + Math.sin(aimAngle) * 24,
            angle: aimAngle,
            speed: 580,
            maxRange: 460,
            visualKind: 'ice_arrow',
            attackPower: pAtk,
            critChance: crit + 0.08,
            damageMultiplier: mult,
            aoeRadius: 96,
            aoeColor: 0x38bdf8,
            forceCrit,
            knockbackForce: 150,
            statusEffect: { type: 'slow', durationMs: slowMs, strength: 0.55 },
            onApplyHit: projApplyHit,
          }),
        );
        break;
      }

      case 'archer_t4': {
        const forceCrit = consumeStealthCrit();
        const mult = 2.2 + (lv - 1) * 0.28;
        projectiles.push(
          new Projectile3D(scene, vfx, {
            x: player.x + Math.cos(aimAngle) * 26,
            y: player.y + Math.sin(aimAngle) * 26,
            angle: aimAngle,
            speed: 840,
            maxRange: 620,
            visualKind: 'pierce_arrow',
            attackPower: pAtk,
            critChance: crit + 0.16,
            damageMultiplier: mult,
            piercing: true,
            ignoreDefenseRatio: 0.5,
            forceCrit,
            knockbackForce: 220,
            onApplyHit: projApplyHit,
          }),
        );
        vfx.spawnBeamLine(
          player.x,
          player.y,
          player.x + Math.cos(aimAngle) * 460,
          player.y + Math.sin(aimAngle) * 460,
          0xfef08a,
          260,
        );
        break;
      }

      case 'archer_t5': {
        const forceCrit = consumeStealthCrit();
        const mult = 0.82 + (lv - 1) * 0.14;
        const tx = clamp(player.x + Math.cos(aimAngle) * 220, 80, WORLD_WIDTH - 80);
        const ty = clamp(player.y + Math.sin(aimAngle) * 220, 80, WORLD_HEIGHT - 80);
        const radius = 165;

        vfx.spawnGroundZone(tx, ty, radius, 0x2dd4bf, 3000, 'arrows');

        let first = true;
        this.areaEffects.push({
          remainingMs: 3000,
          tickAccumMs: 490,
          tickIntervalMs: 500,
          onTick: () => {
            for (const m of monsters) {
              if (!m.isAlive()) continue;
              if (Math.hypot(m.x - tx, m.y - ty) <= radius + m.config.bodyRadius) {
                hitMonster(m, pAtk, crit + 0.08, mult, tx, ty, {
                  knockbackForce: 50,
                  forceCrit: first && forceCrit,
                });
              }
            }
            first = false;
          },
        });
        break;
      }

      // ===================== 法師 (Wizard) =====================
      case 'wizard_t1': {
        const forceCrit = consumeStealthCrit();
        const mult = 1.55 + (lv - 1) * 0.22;
        const radius = 95 + (lv - 1) * 8;
        projectiles.push(
          new Projectile3D(scene, vfx, {
            x: player.x + Math.cos(aimAngle) * 24,
            y: player.y + Math.sin(aimAngle) * 24,
            angle: aimAngle,
            speed: 440,
            maxRange: 440,
            visualKind: 'fireball',
            attackPower: mAtk,
            critChance: crit,
            damageMultiplier: mult,
            aoeRadius: radius,
            aoeColor: 0xf97316,
            forceCrit,
            knockbackForce: 190,
            onApplyHit: projApplyHit,
          }),
        );
        break;
      }

      case 'wizard_t2': {
        const forceCrit = consumeStealthCrit();
        const maxJumps = Math.min(6, 2 + lv);
        const mult = 1.55 + (lv - 1) * 0.22;

        const hitList: Monster3D[] = [];
        let curX = player.x;
        let curY = player.y;
        let searchRadius = 380;

        for (let jump = 0; jump < maxJumps; jump++) {
          let nextTarget: Monster3D | null = null;
          let bestDist = searchRadius;
          for (const m of monsters) {
            if (!m.isAlive() || hitList.includes(m)) continue;
            const d = Math.hypot(m.x - curX, m.y - curY);
            if (d < bestDist) {
              bestDist = d;
              nextTarget = m;
            }
          }
          if (!nextTarget) break;

          vfx.spawnLightningArc(curX, curY, nextTarget.x, nextTarget.y);
          hitList.push(nextTarget);
          curX = nextTarget.x;
          curY = nextTarget.y;
          searchRadius = 250;

          hitMonster(
            nextTarget,
            mAtk,
            crit + 0.06,
            mult * Math.pow(0.92, jump),
            player.x,
            player.y,
            { knockbackForce: 110, forceCrit: jump === 0 && forceCrit },
          );
        }

        if (hitList.length === 0) {
          vfx.spawnLightningArc(
            player.x,
            player.y,
            player.x + Math.cos(aimAngle) * 260,
            player.y + Math.sin(aimAngle) * 260,
          );
        }
        break;
      }

      case 'wizard_t3': {
        const forceCrit = consumeStealthCrit();
        const mult = 0.72 + (lv - 1) * 0.14;
        const tx = clamp(player.x + Math.cos(aimAngle) * 210, 80, WORLD_WIDTH - 80);
        const ty = clamp(player.y + Math.sin(aimAngle) * 210, 80, WORLD_HEIGHT - 80);
        const radius = 155;

        vfx.spawnGroundZone(tx, ty, radius, 0x38bdf8, 3500, 'frost');

        let first = true;
        this.areaEffects.push({
          remainingMs: 3500,
          tickAccumMs: 560,
          tickIntervalMs: 580,
          onTick: () => {
            for (const m of monsters) {
              if (!m.isAlive()) continue;
              if (Math.hypot(m.x - tx, m.y - ty) <= radius + m.config.bodyRadius) {
                hitMonster(
                  m,
                  mAtk,
                  crit,
                  mult,
                  tx,
                  ty,
                  { knockbackForce: 30, forceCrit: first && forceCrit },
                  { type: 'slow', durationMs: 2400, strength: 0.52 },
                );
              }
            }
            first = false;
          },
        });
        break;
      }

      case 'wizard_t4': {
        const durMs = (8 + lv * 2) * 1000;
        player.applyBuff('manaShield', '魔力護盾', '#93c5fd', durMs, lv);
        vfx.spawnRingWave(player.x, player.y, 90, 0x60a5fa, 360);
        vfx.spawnFloatingText(player.x, player.y, '魔力護盾展開！', '#93c5fd', 18, 3.0);
        break;
      }

      case 'wizard_t5': {
        const forceCrit = consumeStealthCrit();
        const mult = 2.9 + (lv - 1) * 0.38;
        const tx = clamp(player.x + Math.cos(aimAngle) * 230, 90, WORLD_WIDTH - 90);
        const ty = clamp(player.y + Math.sin(aimAngle) * 230, 90, WORLD_HEIGHT - 90);
        const radius = 195;

        vfx.spawnMeteorStrike(tx, ty, radius, 780, () => {
          const burnTick = Math.max(12, Math.round(mAtk * (0.28 + lv * 0.05)));
          for (const m of monsters) {
            if (!m.isAlive()) continue;
            if (Math.hypot(m.x - tx, m.y - ty) <= radius + m.config.bodyRadius) {
              hitMonster(
                m,
                mAtk,
                crit + 0.14,
                mult,
                tx,
                ty,
                { knockbackForce: 280, forceCrit },
                { type: 'burn', durationMs: 4000, tickDamage: burnTick },
              );
            }
          }

          vfx.spawnGroundZone(tx, ty, radius * 0.85, 0xea580c, 4000, 'lava');
          this.areaEffects.push({
            remainingMs: 4000,
            tickAccumMs: 0,
            tickIntervalMs: 800,
            onTick: () => {
              for (const m of monsters) {
                if (!m.isAlive()) continue;
                if (Math.hypot(m.x - tx, m.y - ty) <= radius * 0.8 + m.config.bodyRadius) {
                  m.applyStatus('burn', 2400, { tickDamage: burnTick });
                }
              }
            },
          });
        });
        break;
      }

      // ===================== 祭司 (Priest) =====================
      case 'priest_t1': {
        const forceCrit = consumeStealthCrit();
        const mult = 1.5 + (lv - 1) * 0.22;
        projectiles.push(
          new Projectile3D(scene, vfx, {
            x: player.x + Math.cos(aimAngle) * 24,
            y: player.y + Math.sin(aimAngle) * 24,
            angle: aimAngle,
            speed: 520,
            maxRange: 440,
            visualKind: 'holy',
            attackPower: mAtk,
            critChance: crit + 0.05,
            damageMultiplier: mult,
            holyBonus: true,
            forceCrit,
            knockbackForce: 150,
            onApplyHit: projApplyHit,
          }),
        );
        break;
      }

      case 'priest_t2': {
        const healAmt = Math.round(player.derived.maxHp * (0.35 + lv * 0.07) + mAtk * 0.8);
        player.healHp(healAmt, true);
        if (player.hasMythicPerk('priest_heal_shield')) {
          player.applyBuff('sanctuaryShield', '聖域護盾', '#fb7185', 3000, 1);
          vfx.spawnFloatingText(player.x, player.y, '聖域護盾 3s！', '#fda4af', 15, 3.1);
        }
        vfx.spawnHolyPillar(player.x, player.y, 52, 0x4ade80, 560);
        vfx.spawnRingWave(player.x, player.y, 130, 0x4ade80, 420);
        vfx.spawnBurstParticles(player.x, player.y, 0xfef08a, 14, 90, 1.2);
        // 廣播團隊補血給同圖半徑 340px 內的隊友
        ctx.onPriestSupport?.({
          kind: 'heal',
          x: player.x,
          y: player.y,
          radius: 340,
          amount: healAmt,
        });
        break;
      }

      case 'priest_t3': {
        const durMs = (9 + lv * 2) * 1000;
        player.applyBuff('holyBlessing', '神聖祝福', '#fde047', durMs, lv);
        vfx.spawnHolyPillar(player.x, player.y, 56, 0xfacc15, 620);
        vfx.spawnRingWave(player.x, player.y, 140, 0xfacc15, 440);
        vfx.spawnBurstParticles(player.x, player.y, 0xfef08a, 16, 100, 1.2);
        vfx.spawnFloatingText(player.x, player.y, '神聖祝福！', '#fde047', 19, 3.0);
        // 廣播團隊神聖祝福給同圖半徑 340px 內的隊友
        ctx.onPriestSupport?.({
          kind: 'blessing',
          x: player.x,
          y: player.y,
          radius: 340,
          amount: lv,
          durationMs: durMs,
        });
        break;
      }

      case 'priest_t4': {
        const forceCrit = consumeStealthCrit();
        const radius = 165;
        const mult = 1.95 + (lv - 1) * 0.25;
        const healAmt = Math.round(player.derived.maxHp * (0.2 + lv * 0.04));

        player.healHp(healAmt, true);
        if (player.hasMythicPerk('priest_heal_shield')) {
          player.applyBuff('sanctuaryShield', '聖域護盾', '#fb7185', 3000, 1);
          vfx.spawnFloatingText(player.x, player.y, '聖域護盾 3s！', '#fda4af', 15, 3.1);
        }
        vfx.spawnExplosionSphere(player.x, player.y, radius * 0.72, 0xfef08a, 380);
        vfx.spawnRingWave(player.x, player.y, radius, 0xfde047, 400);
        vfx.spawnRingWave(player.x, player.y, radius * 0.65, 0x4ade80, 320);
        vfx.spawnBurstParticles(player.x, player.y, 0xfef08a, 20, 140, 1.2);

        for (const m of monsters) {
          if (!m.isAlive()) continue;
          if (Math.hypot(m.x - player.x, m.y - player.y) <= radius + m.config.bodyRadius) {
            hitMonster(m, mAtk, crit + 0.08, mult, player.x, player.y, {
              knockbackForce: 230,
              holyBonus: true,
              forceCrit,
            });
          }
        }
        break;
      }

      case 'priest_t5': {
        const forceCrit = consumeStealthCrit();
        const radius = 195;
        const mult = 2.7 + (lv - 1) * 0.35;
        const weakenRatio = 0.3 + lv * 0.03;
        const tx = clamp(player.x + Math.cos(aimAngle) * 190, 90, WORLD_WIDTH - 90);
        const ty = clamp(player.y + Math.sin(aimAngle) * 190, 90, WORLD_HEIGHT - 90);

        const offsets: Array<[number, number]> = [
          [0, 0],
          [-75, -45],
          [75, -45],
          [-65, 55],
          [65, 55],
        ];
        for (const [ox, oy] of offsets) {
          vfx.spawnHolyPillar(tx + ox, ty + oy, 46, 0xfef08a, 700);
        }
        vfx.spawnRingWave(tx, ty, radius, 0xfacc15, 480);
        vfx.spawnBurstParticles(tx, ty, 0xfde047, 26, 160, 1.3);
        vfx.shakeCamera(240, 0.38);

        for (const m of monsters) {
          if (!m.isAlive()) continue;
          if (Math.hypot(m.x - tx, m.y - ty) <= radius + m.config.bodyRadius) {
            hitMonster(
              m,
              mAtk,
              crit + 0.12,
              mult,
              tx,
              ty,
              { knockbackForce: 210, holyBonus: true, forceCrit },
              { type: 'weaken', durationMs: 6000, strength: weakenRatio },
            );
          }
        }
        break;
      }
    }
  }
}
