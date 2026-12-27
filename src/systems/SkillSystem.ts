import * as THREE from 'three';
import { ADVANCED_CLASS_CONFIGS } from '../config/classes';
import { WORLD_HEIGHT, WORLD_WIDTH } from '../config/gameConfig';
import { SAFE_ZONE_RIGHT_X, TOWN_GATE_Y_MAX, TOWN_GATE_Y_MIN } from '../config/mapConfig';
import { getSkillById, getSkillUnlockCheck, MAX_SKILL_LEVEL } from '../config/skills';
import { clamp, getTerrainHeight, WORLD_SCALE, wrapAngle } from '../engine3d/CoordUtils';
import { disposeObject3D } from '../engine3d/DisposeUtils';
import { VfxManager3D } from '../engine3d/VfxManager3D';
import { Monster3D, MonsterDamageOptions } from '../entities/Monster3D';
import { Player3D } from '../entities/Player3D';
import { Projectile3D, ProjectileHitRequest } from '../entities/Projectile3D';
import { MonsterStatusType, SkillSlotSnapshot, UltimateSlotSnapshot } from '../types/game';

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

interface ActiveSummonUnit {
  kind: 'wisp' | 'inferno_lord';
  mesh: THREE.Group;
  x: number;
  y: number;
  remainingMs: number;
  attackCooldownMs: number;
  orbitAngle: number;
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
    kind: 'heal' | 'blessing' | 'warCry' | 'paladinShield' | 'holyMiracle';
    x: number;
    y: number;
    radius: number;
    amount: number;
    durationMs?: number;
    isAwakened?: boolean;
  }) => void;
}

export class SkillSystem {
  private cooldowns = new Map<string, number>();
  private areaEffects: ActiveAreaEffect[] = [];
  private delayedActions: DelayedAction[] = [];
  private summonUnits: ActiveSummonUnit[] = [];
  private summonTime = 0;

  resetSkillCooldown(skillId: string): void {
    this.cooldowns.delete(skillId);
  }

  reset(): void {
    this.cooldowns.clear();
    for (const eff of this.areaEffects) {
      eff.onEnd?.();
    }
    this.areaEffects = [];
    this.delayedActions = [];
    this.clearSummons();
  }

  clearSummons(): void {
    for (const unit of this.summonUnits) {
      unit.mesh.parent?.remove(unit.mesh);
      disposeObject3D(unit.mesh);
    }
    this.summonUnits = [];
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

  /** 更新召喚法師的 3D 奧術精靈（最多 2 隻）與 15 秒炎魔領主 */
  updateSummons(deltaMs: number, ctx: SkillExecutionContext): void {
    const dt = deltaMs / 1000;
    this.summonTime += dt;
    const { scene, vfx, player, monsters, onMonsterKilled } = ctx;
    const isSummoner = player.getAdvancedClass() === 'summoner';

    if (!isSummoner && this.summonUnits.length > 0) {
      this.clearSummons();
      return;
    }
    if (!isSummoner) return;

    // 戰鬥時（附近 480px 內有存活怪物）自動維持最多 2 隻 3D 奧術精靈
    let hasNearbyMonster = false;
    for (const m of monsters) {
      if (m.isAlive() && Math.hypot(m.x - player.x, m.y - player.y) <= 480) {
        hasNearbyMonster = true;
        break;
      }
    }
    const wispCount = this.summonUnits.filter((u) => u.kind === 'wisp').length;
    const isAwakenedSummoner = player.isAwakened();
    const maxWisps = isAwakenedSummoner ? 3 : 2;
    if (hasNearbyMonster && wispCount < maxWisps) {
      this.spawnArcaneWisp(scene, player, (wispCount / maxWisps) * Math.PI * 2);
    }

    const mAtk = player.getEffectiveMagicAttack();
    const crit = player.getEffectiveCritChance();

    for (let i = this.summonUnits.length - 1; i >= 0; i--) {
      const unit = this.summonUnits[i];
      unit.remainingMs -= deltaMs;
      if (unit.remainingMs <= 0) {
        vfx.spawnBurstParticles(unit.x, unit.y, unit.kind === 'inferno_lord' ? 0xf97316 : 0xc084fc, 10, 80, 1.1);
        unit.mesh.parent?.remove(unit.mesh);
        disposeObject3D(unit.mesh);
        this.summonUnits.splice(i, 1);
        continue;
      }

      // 尋找最近存活怪物
      let target: Monster3D | null = null;
      let bestDist = unit.kind === 'inferno_lord' ? 560 : 420;
      for (const m of monsters) {
        if (!m.isAlive()) continue;
        const d = Math.hypot(m.x - unit.x, m.y - unit.y);
        if (d < bestDist) {
          bestDist = d;
          target = m;
        }
      }

      if (unit.kind === 'wisp') {
        unit.orbitAngle += dt * 1.9;
        const desiredX = player.x + Math.cos(unit.orbitAngle) * 68;
        const desiredY = player.y + Math.sin(unit.orbitAngle) * 68;
        unit.x += (desiredX - unit.x) * Math.min(1, dt * 8);
        unit.y += (desiredY - unit.y) * Math.min(1, dt * 8);

        const groundY = getTerrainHeight(unit.x, unit.y);
        unit.mesh.position.set(
          unit.x * WORLD_SCALE,
          groundY + 1.85 + Math.sin(this.summonTime * 4 + unit.orbitAngle) * 0.22,
          unit.y * WORLD_SCALE,
        );
        unit.mesh.rotation.y += dt * 2.8;

        unit.attackCooldownMs -= deltaMs;
        if (target && unit.attackCooldownMs <= 0) {
          unit.attackCooldownMs = 1250;
          vfx.spawnBeamLine(unit.x, unit.y, target.x, target.y, 0xc084fc, 180);
          vfx.spawnBurstParticles(target.x, target.y, 0xa855f7, 6, 65, 1.1);
          const res = ctx.onApplyDamage
            ? ctx.onApplyDamage(target, {
                rawAttack: mAtk,
                critChance: crit,
                multiplier: 0.62,
                sourceX: unit.x,
                sourceY: unit.y,
              })
            : target.takeDamage(mAtk, crit, 0.62, unit.x, unit.y);
          if (res.killed) onMonsterKilled(target);
        }
      } else {
        // 炎魔領主／滅世炎魔皇：主動追擊最近怪物並定時噴發範圍烈焰
        const isEmperor = unit.mesh.scale.x > 1.15;
        const destX = target ? target.x : player.x + Math.cos(this.summonTime) * 95;
        const destY = target ? target.y : player.y + Math.sin(this.summonTime) * 95;
        const dx = destX - unit.x;
        const dy = destY - unit.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 56) {
          const step = Math.min(dist - 40, (isEmperor ? 260 : 225) * dt);
          unit.x += (dx / dist) * step;
          unit.y += (dy / dist) * step;
          unit.mesh.rotation.y = Math.atan2(dx, dy);
        }
        const groundY = getTerrainHeight(unit.x, unit.y);
        unit.mesh.position.set(
          unit.x * WORLD_SCALE,
          groundY + 0.15 + Math.sin(this.summonTime * 3.2) * 0.14,
          unit.y * WORLD_SCALE,
        );

        unit.attackCooldownMs -= deltaMs;
        const attackRange = isEmperor ? 200 : 155;
        if (target && dist <= attackRange && unit.attackCooldownMs <= 0) {
          unit.attackCooldownMs = isEmperor ? 1150 : 1350;
          const aoeR = isEmperor ? 195 : 135;
          vfx.spawnExplosionSphere(unit.x, unit.y, aoeR * 0.52, isEmperor ? 0xef4444 : 0xf97316, 320);
          vfx.spawnRingWave(unit.x, unit.y, aoeR, 0xef4444, 360);
          vfx.spawnBurstParticles(unit.x, unit.y, 0xfb923c, isEmperor ? 20 : 14, 145, 1.3);
          const burnTick = Math.max(14, Math.round(mAtk * (isEmperor ? 0.34 : 0.25)));
          const dmgMult = isEmperor ? 1.65 : 1.35;
          for (const m of monsters) {
            if (!m.isAlive()) continue;
            if (Math.hypot(m.x - unit.x, m.y - unit.y) <= aoeR + m.config.bodyRadius) {
              const res = ctx.onApplyDamage
                ? ctx.onApplyDamage(m, {
                    rawAttack: mAtk,
                    critChance: crit + 0.1,
                    multiplier: dmgMult,
                    sourceX: unit.x,
                    sourceY: unit.y,
                    options: { knockbackForce: isEmperor ? 195 : 150 },
                    statusEffect: { type: 'burn', durationMs: 3600, tickDamage: burnTick },
                  })
                : m.takeDamage(mAtk, crit + 0.1, dmgMult, unit.x, unit.y, { knockbackForce: 150 });
              if (!res.killed && !ctx.onApplyDamage) {
                m.applyStatus('burn', 3600, { tickDamage: burnTick });
              }
              if (res.killed) onMonsterKilled(m);
            }
          }
        }
      }
    }
  }

  private spawnArcaneWisp(scene: THREE.Scene, player: Player3D, startAngle: number): void {
    const group = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.26, 0),
      new THREE.MeshStandardMaterial({
        color: 0xc084fc,
        emissive: 0x9333ea,
        emissiveIntensity: 1.3,
        roughness: 0.2,
      }),
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.04, 6, 16),
      new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.85 }),
    );
    ring.rotation.x = Math.PI / 2;
    group.add(core, ring);
    scene.add(group);

    this.summonUnits.push({
      kind: 'wisp',
      mesh: group,
      x: player.x + Math.cos(startAngle) * 68,
      y: player.y + Math.sin(startAngle) * 68,
      remainingMs: 18000,
      attackCooldownMs: 550,
      orbitAngle: startAngle,
    });
  }

  private spawnInfernoLord(scene: THREE.Scene, x: number, y: number, isAwakened = false): void {
    // 若已有炎魔領主則先移除舊的
    for (let i = this.summonUnits.length - 1; i >= 0; i--) {
      if (this.summonUnits[i].kind === 'inferno_lord') {
        this.summonUnits[i].mesh.parent?.remove(this.summonUnits[i].mesh);
        disposeObject3D(this.summonUnits[i].mesh);
        this.summonUnits.splice(i, 1);
      }
    }

    const group = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x292524,
      emissive: 0xdc2626,
      emissiveIntensity: isAwakened ? 0.85 : 0.55,
      roughness: 0.45,
      metalness: 0.35,
    });
    const flameMat = new THREE.MeshStandardMaterial({
      color: isAwakened ? 0xfacc15 : 0xf97316,
      emissive: 0xef4444,
      emissiveIntensity: 1.55,
      roughness: 0.2,
    });

    const torso = new THREE.Mesh(new THREE.DodecahedronGeometry(0.95, 0), bodyMat);
    torso.position.y = 1.65;
    torso.castShadow = true;
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), flameMat);
    core.position.set(0, 1.65, 0.45);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.65, 0.72), bodyMat);
    head.position.set(0, 2.7, 0.1);
    for (const sx of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.68, 6), flameMat);
      horn.position.set(sx * 0.46, 3.12, 0.08);
      horn.rotation.z = -sx * 0.45;
      group.add(horn);

      const fist = new THREE.Mesh(new THREE.DodecahedronGeometry(0.42, 0), flameMat);
      fist.position.set(sx * 1.28, 1.45, 0.28);
      group.add(fist);
    }
    const auraGeo = new THREE.RingGeometry(1.1, 1.45, 24);
    auraGeo.rotateX(-Math.PI / 2);
    const aura = new THREE.Mesh(
      auraGeo,
      new THREE.MeshBasicMaterial({
        color: isAwakened ? 0xfacc15 : 0xf97316,
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    aura.position.y = 0.08;
    group.add(torso, core, head, aura);
    if (isAwakened) {
      group.scale.setScalar(1.3);
    }
    scene.add(group);

    this.summonUnits.push({
      kind: 'inferno_lord',
      mesh: group,
      x,
      y,
      remainingMs: isAwakened ? 20000 : 15000,
      attackCooldownMs: 350,
      orbitAngle: 0,
    });
  }

  upgradeSkill(player: Player3D, skillId: string): { ok: boolean; message: string } {
    const skill = getSkillById(skillId);
    const advId = player.getAdvancedClass();
    if (advId) {
      const advCfg = ADVANCED_CLASS_CONFIGS[advId];
      if (skillId === advCfg.ultimateId) {
        const curUltLv = Math.max(1, Math.min(MAX_SKILL_LEVEL, player.state.skillLevels[skillId] ?? 1));
        if (curUltLv >= MAX_SKILL_LEVEL) {
          return { ok: false, message: `二轉奧義「${advCfg.ultimateName}」已達最高等級 Lv.${MAX_SKILL_LEVEL}！` };
        }
        if (player.state.skillPoints <= 0) {
          return { ok: false, message: '技能點數（SP）不足！' };
        }
        player.state.skillPoints -= 1;
        player.state.skillLevels[skillId] = curUltLv + 1;
        return {
          ok: true,
          message: `⚡ 二轉奧義「${advCfg.ultimateName}」已升級至 Lv.${curUltLv + 1}（威力 +15%、冷卻縮短）！`,
        };
      }
    }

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
    const adv = player.getAdvancedClass();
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
      let cdrMult = Math.max(0.55, 1 - Math.min(0.45, player.derived.affixTotals.cdrPct));
      if (adv === 'shadow_assassin' && def.id === 'thief_t3') {
        cdrMult *= 0.5;
      }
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

  buildUltimateSlotSnapshot(player: Player3D): UltimateSlotSnapshot {
    const advId = player.getAdvancedClass();
    if (!advId) {
      return {
        unlocked: false,
        advancedClassId: null,
        isAwakened: false,
        name: '二轉專屬奧義',
        shortName: '鎖',
        description: '達 Lv.30 找晨光鎮「轉職導師 瑟蘭」完成二轉後解鎖。',
        iconColor: 0x334155,
        mpCost: 0,
        cooldownRemainingMs: 0,
        cooldownTotalMs: 1,
      };
    }
    const cfg = ADVANCED_CLASS_CONFIGS[advId];
    const awakened = player.isAwakened();
    const ultLv = Math.max(1, Math.min(MAX_SKILL_LEVEL, player.state.skillLevels[cfg.ultimateId] ?? 1));
    const ultCdScale = Math.max(0.75, 1 - (ultLv - 1) * 0.05);
    const archmageCdr = awakened && advId === 'archmage' ? 0.88 : 1;
    const cdrMult =
      Math.max(0.55, 1 - Math.min(0.45, player.derived.affixTotals.cdrPct)) *
      player.getPetCooldownMultiplier() *
      archmageCdr;
    const baseCd = Math.max(3000, cfg.ultimateCooldownMs - (awakened && advId === 'paladin' ? 2000 : 0));
    const mpCostMult = player.hasMythicPerk('wizard_mp_cost_minus20') ? 0.8 : 1;
    const cdKey = `ult_${advId}`;
    return {
      unlocked: true,
      advancedClassId: advId,
      isAwakened: awakened,
      name: `${awakened ? cfg.awakenedUltimateName : cfg.ultimateName} Lv.${ultLv}`,
      shortName: awakened ? cfg.awakenedUltimateShortName : cfg.ultimateShortName,
      description: awakened ? cfg.awakenedUltimateDesc : cfg.ultimateDesc,
      iconColor: awakened ? cfg.awakenedColor : cfg.accentColor,
      mpCost: Math.max(1, Math.round(cfg.ultimateMpCost * mpCostMult)),
      cooldownRemainingMs: this.cooldowns.get(cdKey) ?? 0,
      cooldownTotalMs: Math.max(3000, Math.round(baseCd * ultCdScale * cdrMult)),
    };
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

    const adv = ctx.player.getAdvancedClass();
    const awakened = ctx.player.isAwakened();
    const mpCostMult = ctx.player.hasMythicPerk('wizard_mp_cost_minus20') ? 0.8 : 1;
    const mpCost = Math.max(1, Math.round(def.getMpCost(lv) * mpCostMult));
    const freeCast = adv === 'archmage' && Math.random() < 0.2;
    if (!freeCast && ctx.player.state.mp < mpCost) {
      ctx.vfx.spawnFloatingText(ctx.player.x, ctx.player.y, '魔力不足！', '#60a5fa', 16, 2.9);
      return { cast: false, reason: 'low_mp', message: '魔力（MP）不足！可按 7 飲用藍藥水。' };
    }

    if (freeCast) {
      ctx.vfx.spawnFloatingText(ctx.player.x, ctx.player.y, '✨ 免費施法', '#93c5fd', 14, 3.05);
    } else {
      ctx.player.state.mp -= mpCost;
    }

    let cdrMult = Math.max(0.55, 1 - Math.min(0.45, ctx.player.derived.affixTotals.cdrPct));
    cdrMult *= ctx.player.getPetCooldownMultiplier();
    if (awakened && adv === 'archmage') {
      cdrMult *= 0.88;
    }
    if (adv === 'shadow_assassin' && skillId === 'thief_t3') {
      cdrMult *= 0.5;
    }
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

  /** 施放第 6 格二轉／三轉覺醒專屬奧義（快捷鍵 R） */
  castUltimate(ctx: SkillExecutionContext): CastSkillResult {
    const advId = ctx.player.getAdvancedClass();
    if (!advId) {
      return {
        cast: false,
        reason: 'locked',
        message: '尚未完成 Lv.30 二轉！請前往晨光鎮找「轉職導師 瑟蘭」。',
      };
    }

    const cfg = ADVANCED_CLASS_CONFIGS[advId];
    const awakened = ctx.player.isAwakened();
    const ultLv = Math.max(1, Math.min(MAX_SKILL_LEVEL, ctx.player.state.skillLevels[cfg.ultimateId] ?? 1));
    const cdKey = `ult_${advId}`;
    const remCd = this.cooldowns.get(cdKey) ?? 0;
    if (remCd > 0) {
      return { cast: false, reason: 'cooldown' };
    }

    const mpCostMult = ctx.player.hasMythicPerk('wizard_mp_cost_minus20') ? 0.8 : 1;
    const mpCost = Math.max(1, Math.round(cfg.ultimateMpCost * mpCostMult));
    const freeCast = advId === 'archmage' && Math.random() < 0.2;
    if (!freeCast && ctx.player.state.mp < mpCost) {
      ctx.vfx.spawnFloatingText(ctx.player.x, ctx.player.y, '魔力不足！', '#60a5fa', 16, 2.9);
      return { cast: false, reason: 'low_mp', message: `魔力不足（需要 ${mpCost} MP）！` };
    }

    if (freeCast) {
      ctx.vfx.spawnFloatingText(ctx.player.x, ctx.player.y, '✨ 免費奧義', '#93c5fd', 15, 3.1);
    } else {
      ctx.player.state.mp -= mpCost;
    }

    const ultCdScale = Math.max(0.75, 1 - (ultLv - 1) * 0.05);
    const archmageCdr = awakened && advId === 'archmage' ? 0.88 : 1;
    const cdrMult =
      Math.max(0.55, 1 - Math.min(0.45, ctx.player.derived.affixTotals.cdrPct)) *
      ctx.player.getPetCooldownMultiplier() *
      archmageCdr;
    const baseCd = Math.max(3000, cfg.ultimateCooldownMs - (awakened && advId === 'paladin' ? 2000 : 0));
    this.cooldowns.set(cdKey, Math.max(3000, Math.round(baseCd * ultCdScale * cdrMult)));
    ctx.player.aimAt(ctx.aimAngle, ctx.cameraYaw);
    ctx.player.triggerWeaponSwing();

    ctx.onBroadcastVfx?.({
      skillId: `ult_${advId}`,
      x: ctx.player.x,
      y: ctx.player.y,
      angle: ctx.aimAngle,
      color: awakened ? cfg.awakenedColor : cfg.accentColor,
    });

    this.executeUltimate(advId, ultLv, ctx);
    const ultDisplay = awakened ? cfg.awakenedUltimateName : cfg.ultimateName;
    return { cast: true, message: `施放${awakened ? '覺醒奧義' : '二轉奧義'}【${ultDisplay} Lv.${ultLv}】！` };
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
    const adv = player.getAdvancedClass();
    const pAtk = player.getEffectivePhysicalAttack();
    const mAtk = player.getEffectiveMagicAttack();
    const crit = player.getEffectiveCritChance();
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
      // 神射手被動：攻擊無視目標 20% 防禦
      let nextOpts: MonsterDamageOptions | undefined = options;
      if (adv === 'sharpshooter') {
        nextOpts = {
          ...(options ?? {}),
          ignoreDefenseRatio: Math.max(options?.ignoreDefenseRatio ?? 0, 0.2),
        };
      }
      // 聖光審判官被動：神聖技能對所有種族皆享 +35% 額外傷害
      let nextMult = multiplier;
      if (adv === 'inquisitor' && options?.holyBonus) {
        nextMult *= 1.35;
      }
      // 劇毒大師被動：所有攻擊機率疊加劇毒
      let nextStatus = statusEffect;
      if (adv === 'venom_master' && !nextStatus && Math.random() < 0.45) {
        nextStatus = {
          type: 'poison',
          durationMs: 4500,
          tickDamage: Math.max(10, Math.round(pAtk * 0.24)),
        };
      }

      if (ctx.onApplyDamage) {
        const res = ctx.onApplyDamage(m, {
          rawAttack,
          critChance,
          multiplier: nextMult,
          sourceX,
          sourceY,
          options: nextOpts,
          statusEffect: nextStatus,
        });
        if (res.killed) onMonsterKilled(m);
        return res;
      }
      const res = m.takeDamage(rawAttack, critChance, nextMult, sourceX, sourceY, nextOpts);
      if (!res.killed && nextStatus) {
        m.applyStatus(nextStatus.type, nextStatus.durationMs, {
          tickDamage: nextStatus.tickDamage,
          strength: nextStatus.strength,
        });
      }
      if (res.killed) onMonsterKilled(m);
      return res;
    };

    const projApplyHit = ctx.onApplyDamage
      ? (m: Monster3D, req: ProjectileHitRequest) => {
          const ignoreDef =
            adv === 'sharpshooter'
              ? Math.max(req.ignoreDefenseRatio ?? 0, 0.2)
              : req.ignoreDefenseRatio;
          const mult = adv === 'inquisitor' && req.holyBonus ? req.multiplier * 1.35 : req.multiplier;
          let statusEff = req.statusEffect;
          if (adv === 'venom_master' && !statusEff && Math.random() < 0.45) {
            statusEff = {
              type: 'poison',
              durationMs: 4500,
              tickDamage: Math.max(10, Math.round(pAtk * 0.24)),
            };
          }
          return ctx.onApplyDamage!(m, {
            rawAttack: req.rawAttack,
            critChance: req.critChance,
            multiplier: mult,
            sourceX: req.sourceX,
            sourceY: req.sourceY,
            options: {
              knockbackForce: req.knockbackForce,
              forceCrit: req.forceCrit,
              ignoreDefenseRatio: ignoreDef,
              holyBonus: req.holyBonus,
            },
            statusEffect: statusEff,
          });
        }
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
        vfx.spawnSlashArc(player.x, player.y, aimAngle, 0x38bdf8, 1.45, 240, 0.2);
        vfx.spawnSlashArc(player.x, player.y, aimAngle + Math.PI, 0xfacc15, 1.35, 240, -0.2);
        vfx.spawnBurstParticles(player.x, player.y, 0x93c5fd, 14, 130, 1.1);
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

        vfx.spawnMagicRuneCircle(player.x, player.y, radius, 0xf59e0b, 950, 2.5);
        vfx.spawnHolyPillar(player.x, player.y, 65, 0xf59e0b, 500);
        vfx.spawnExplosionSphere(player.x, player.y, radius * 0.6, 0xf59e0b, 380);
        vfx.spawnRingWave(player.x, player.y, radius, 0xf59e0b, 460);
        vfx.spawnRingWave(player.x, player.y, radius * 0.65, 0xef4444, 360);
        vfx.spawnGroundCracks(player.x, player.y, radius, 0xfacc15);
        vfx.spawnBurstParticles(player.x, player.y, 0xfacc15, 20, 165, 1.1);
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

        vfx.spawnShadowCloneFade(startX, startY, 0x6366f1);
        const dest = this.clampSafeDashPoint(
          startX + Math.cos(aimAngle) * dashDist,
          startY + Math.sin(aimAngle) * dashDist,
          startX,
        );
        player.setPosition(dest.x, dest.y);
        player.applyBuff('stealth', '暗影隱身', '#a5b4fc', durMs, lv);
        vfx.spawnBeamLine(startX, startY, dest.x, dest.y, 0x818cf8, 280, 1.25);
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
            vfx.spawnSlashArc(player.x, player.y, Math.random() * Math.PI * 2, 0x5eead4, 1.35, 190);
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
        vfx.spawnShadowCloneFade(originX, originY, 0xec4899);

        if (target) {
          const behindX = target.x + (player.x < target.x ? 46 : -46);
          const dest = this.clampSafeDashPoint(behindX, target.y, originX);
          player.setPosition(dest.x, dest.y);
          player.aimAt(Math.atan2(target.y - dest.y, target.x - dest.x), cameraYaw);
          vfx.spawnBeamLine(originX, originY, dest.x, dest.y, 0xf472b6, 320, 1.35);

          const lockedTarget = target;
          for (let hit = 0; hit < 3; hit++) {
            this.schedule(hit * 95, () => {
              if (!lockedTarget.isAlive()) return;
              if (hit === 2) {
                vfx.spawnXSlashBurst(lockedTarget.x, lockedTarget.y, aimAngle, 0xec4899, 1.35);
              } else {
                vfx.spawnSlashArc(lockedTarget.x, lockedTarget.y, hit * 1.1, 0xec4899, 1.2, 180, hit === 0 ? 0.4 : -0.4);
              }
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
        const extraArrows =
          (player.hasMythicPerk('archer_multishot_plus2') ? 2 : 0) +
          (adv === 'storm_ranger' ? 2 : 0);
        const count = 2 + lv + extraArrows;
        const mult = 1.05 + (lv - 1) * 0.14;
        const spread = extraArrows > 0 ? 0.12 : 0.16;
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
        vfx.spawnStarPierceBeam(player.x, player.y, aimAngle, 520, 0xfef08a);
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
        const radius = Math.round((95 + (lv - 1) * 8) * (adv === 'archmage' ? 1.25 : 1));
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
        const radius = Math.round(155 * (adv === 'archmage' ? 1.25 : 1));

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
        const radius = Math.round(195 * (adv === 'archmage' ? 1.25 : 1));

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
        player.healHp(healAmt, true, true);
        if (player.hasMythicPerk('priest_heal_shield')) {
          player.applyBuff('sanctuaryShield', '聖域護盾', '#fb7185', 3000, 1);
          vfx.spawnFloatingText(player.x, player.y, '聖域護盾 3s！', '#fda4af', 15, 3.1);
        }
        vfx.spawnHolyPillar(player.x, player.y, 52, 0x4ade80, 560);
        vfx.spawnRingWave(player.x, player.y, 130, 0x4ade80, 420);
        vfx.spawnBurstParticles(player.x, player.y, 0xfef08a, 14, 90, 1.2);
        // 廣播團隊補血給同圖半徑 340px 內的隊友（大主教 +40% 治療量）
        ctx.onPriestSupport?.({
          kind: 'heal',
          x: player.x,
          y: player.y,
          radius: 340,
          amount: adv === 'high_priest' ? Math.round(healAmt * 1.4) : healAmt,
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

        player.healHp(healAmt, true, true);
        if (player.hasMythicPerk('priest_heal_shield')) {
          player.applyBuff('sanctuaryShield', '聖域護盾', '#fb7185', 3000, 1);
          vfx.spawnFloatingText(player.x, player.y, '聖域護盾 3s！', '#fda4af', 15, 3.1);
        }
        vfx.spawnExplosionSphere(player.x, player.y, radius * 0.72, 0xfef08a, 380);
        vfx.spawnMagicRuneCircle(player.x, player.y, radius, 0xfde047, 860, 2.2);
        vfx.spawnRingWave(player.x, player.y, radius, 0xfde047, 400);
        vfx.spawnRingWave(player.x, player.y, radius * 0.65, 0x4ade80, 320);
        vfx.spawnStarburstFlash(player.x, player.y, 0xfef08a, 3.2, 300, 1.4);
        vfx.spawnBurstParticles(player.x, player.y, 0xfef08a, 18, 140, 1.2);
        vfx.spawnImpactLight(player.x, player.y, 0xfef08a, 3.4, 16, 360);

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

        vfx.spawnMagicRuneCircle(tx, ty, radius, 0xfacc15, 1100, 2.0);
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
        vfx.spawnStarburstFlash(tx, ty, 0xfde047, 3.8, 340, 1.6);
        vfx.spawnRingWave(tx, ty, radius, 0xfacc15, 480);
        vfx.spawnBurstParticles(tx, ty, 0xfde047, 22, 160, 1.3);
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

  /** 執行 10 個二轉進階職業專屬奧義（支援 Lv.1 → Lv.5 每級 +15% 威力／護盾／治療） */
  private executeUltimate(
    advId: import('../types/game').AdvancedClassId,
    ultLv: number,
    ctx: SkillExecutionContext,
  ): void {
    const { scene, vfx, player, monsters, projectiles, aimAngle, onMonsterKilled } = ctx;
    const pAtk = player.getEffectivePhysicalAttack();
    const mAtk = player.getEffectiveMagicAttack();
    const crit = player.getEffectiveCritChance();
    const ultPowerMult = 1 + Math.max(0, ultLv - 1) * 0.15;

    const hitTarget = (
      m: Monster3D,
      rawAttack: number,
      critChance: number,
      multiplier: number,
      sourceX: number,
      sourceY: number,
      options?: MonsterDamageOptions,
      statusEffect?: SkillHitPayload['statusEffect'],
    ): { killed: boolean; damage: number; isCrit: boolean } => {
      let nextOpts = options;
      if (advId === 'sharpshooter') {
        nextOpts = {
          ...(options ?? {}),
          ignoreDefenseRatio: Math.max(options?.ignoreDefenseRatio ?? 0, 0.2),
        };
      }
      let nextMult = multiplier * ultPowerMult;
      if (advId === 'inquisitor' && options?.holyBonus) {
        nextMult *= 1.35;
      }
      if (ctx.onApplyDamage) {
        const res = ctx.onApplyDamage(m, {
          rawAttack,
          critChance,
          multiplier: nextMult,
          sourceX,
          sourceY,
          options: nextOpts,
          statusEffect,
        });
        if (res.killed) onMonsterKilled(m);
        return res;
      }
      const res = m.takeDamage(rawAttack, critChance, nextMult, sourceX, sourceY, nextOpts);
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
            multiplier:
              (advId === 'inquisitor' && req.holyBonus ? req.multiplier * 1.35 : req.multiplier) *
              ultPowerMult,
            sourceX: req.sourceX,
            sourceY: req.sourceY,
            options: {
              knockbackForce: req.knockbackForce,
              forceCrit: req.forceCrit,
              ignoreDefenseRatio:
                advId === 'sharpshooter'
                  ? Math.max(req.ignoreDefenseRatio ?? 0, 0.2)
                  : req.ignoreDefenseRatio,
              holyBonus: req.holyBonus,
            },
            statusEffect: req.statusEffect,
          })
      : undefined;

    const awakened = player.isAwakened();

    switch (advId) {
      case 'paladin': {
        // 聖盾領域（神聖十字軍覺醒：護盾 +40%、25% 反傷、冷卻 -2s）
        const shieldAmt = Math.round(player.derived.maxHp * 0.45 * (awakened ? 1.4 : 1) * ultPowerMult);
        player.grantShield(shieldAmt, 'paladinShield', awakened ? '神聖反傷盾' : '聖盾領域', '#fde047', 5000);
        if (awakened) {
          player.applyBuff('paladinReflect', '25%神聖反傷', '#f59e0b', 5000, 1);
        }
        vfx.spawnShieldDome(player.x, player.y, awakened ? 275 : 240, 0xfacc15, 1750);
        vfx.spawnHolyPillar(player.x, player.y, awakened ? 88 : 70, 0xfacc15, 820);
        vfx.spawnRingWave(player.x, player.y, awakened ? 280 : 240, 0xfde047, 540);
        vfx.spawnBurstParticles(player.x, player.y, 0xfef08a, 24, 160, 1.35);
        vfx.spawnFloatingText(
          player.x,
          player.y,
          awakened ? '🛡️ 覺醒・神聖反傷領域！' : '🛡️ 聖盾領域展開！',
          '#fde047',
          22,
          3.2,
        );
        vfx.shakeCamera(200, 0.3);

        for (const m of monsters) {
          if (!m.isAlive()) continue;
          if (Math.hypot(m.x - player.x, m.y - player.y) <= (awakened ? 275 : 240) + m.config.bodyRadius) {
            hitTarget(m, pAtk, crit + 0.1, awakened ? 1.95 : 1.65, player.x, player.y, { knockbackForce: 235 });
          }
        }
        ctx.onPriestSupport?.({
          kind: 'paladinShield',
          x: player.x,
          y: player.y,
          radius: 460,
          amount: shieldAmt,
          durationMs: 5000,
          isAwakened: awakened,
        });
        break;
      }

      case 'berserker': {
        // 血怒狂斬（血獄戰神覺醒：8 段＋霸體減傷 35%＋吸血翻倍）
        const hitCount = awakened ? 8 : 6;
        if (awakened) {
          player.applyBuff('berserkerSuperArmor', '血獄霸體 -35%傷', '#f43f5e', 1700, 1);
        }
        vfx.spawnHolyPillar(player.x, player.y, awakened ? 76 : 62, 0xdc2626, 680);
        vfx.spawnMagicRuneCircle(player.x, player.y, awakened ? 205 : 175, 0xef4444, 1200, 3.4);
        vfx.spawnFloatingText(
          player.x,
          player.y,
          awakened ? '🩸 覺醒・血獄八連狂斬！' : '🩸 血怒狂斬！',
          '#f87171',
          22,
          3.2,
        );
        const radius = awakened ? 195 : 175;
        const bleedTick = Math.max(16, Math.round(pAtk * (awakened ? 0.42 : 0.34)));
        for (let hit = 0; hit < hitCount; hit++) {
          this.schedule(hit * 115, () => {
            const angle = aimAngle + (hit % 2 === 0 ? -0.45 : 0.45) + hit * 0.35;
            if (hit % 2 === 0) {
              vfx.spawnXSlashBurst(player.x, player.y, angle, awakened ? 0xf43f5e : 0xef4444, awakened ? 1.85 : 1.6);
              vfx.spawnRingWave(player.x, player.y, radius * 0.92, 0xdc2626, 240);
              vfx.shakeCamera(110, 0.28);
            } else {
              vfx.spawnSlashArc(player.x, player.y, angle, 0xf97316, awakened ? 1.75 : 1.55, 190, 0.35);
            }
            for (const m of monsters) {
              if (!m.isAlive()) continue;
              if (Math.hypot(m.x - player.x, m.y - player.y) <= radius + m.config.bodyRadius) {
                const isLast = hit === hitCount - 1;
                const res = hitTarget(
                  m,
                  pAtk,
                  crit + 0.16,
                  awakened ? 0.98 : 0.92,
                  player.x,
                  player.y,
                  { knockbackForce: isLast ? 250 : 45 },
                  isLast ? { type: 'burn', durationMs: 4500, tickDamage: bleedTick } : undefined,
                );
                if (res.damage > 0) player.applyLifesteal(res.damage, awakened ? 0.16 : 0.08);
              }
            }
          });
        }
        break;
      }

      case 'venom_master': {
        // 萬毒領域（瘟疫君主覺醒：範圍 +35%、傷害 +40%＋毒爆連鎖傳染）
        const tx = clamp(player.x + Math.cos(aimAngle) * 165, 90, WORLD_WIDTH - 90);
        const ty = clamp(player.y + Math.sin(aimAngle) * 165, 90, WORLD_HEIGHT - 90);
        const radius = Math.round(195 * (awakened ? 1.35 : 1));
        const dmgMult = 0.88 * (awakened ? 1.4 : 1);
        const poisonTick = Math.max(18, Math.round(pAtk * (awakened ? 0.5 : 0.36)));

        vfx.spawnGroundZone(tx, ty, radius, 0x10b981, 5200, 'poison');
        vfx.spawnRingWave(tx, ty, radius, 0x4ade80, 480);
        vfx.spawnImpactLight(tx, ty, 0x22c55e, 3.8, 18, 460);
        vfx.spawnFloatingText(
          tx,
          ty,
          awakened ? '☠️ 覺醒・瘟疫絕域！' : '☠️ 萬毒領域！',
          '#4ade80',
          22,
          3.2,
        );

        this.areaEffects.push({
          remainingMs: 5200,
          tickAccumMs: 600,
          tickIntervalMs: 650,
          onTick: () => {
            vfx.spawnBurstParticles(tx, ty, 0x22c55e, awakened ? 14 : 10, 145, 1.2);
            for (const m of monsters) {
              if (!m.isAlive()) continue;
              if (Math.hypot(m.x - tx, m.y - ty) <= radius + m.config.bodyRadius) {
                hitTarget(
                  m,
                  pAtk,
                  crit + 0.12,
                  dmgMult,
                  tx,
                  ty,
                  { knockbackForce: 25 },
                  { type: 'poison', durationMs: 5000, tickDamage: poisonTick },
                );
                m.applyStatus('slow', 1500, { strength: 0.58 });
              }
            }
          },
        });
        break;
      }

      case 'shadow_assassin': {
        // 影分身絕殺（幻影夜刃覺醒：殘影斬擊加倍至 8 段＋擊殺重置暗影步冷卻）
        const strikes = awakened ? 8 : 4;
        vfx.spawnShadowCloneFade(player.x, player.y, 0x9333ea);
        if (awakened) {
          vfx.spawnShadowCloneFade(player.x + 28, player.y - 22, 0xc084fc);
          vfx.spawnShadowCloneFade(player.x - 28, player.y + 22, 0x7c3aed);
        }
        vfx.spawnMagicRuneCircle(player.x, player.y, awakened ? 185 : 150, 0x7c3aed, 900, -3.4);
        vfx.spawnFloatingText(
          player.x,
          player.y,
          awakened ? '🌑 覺醒・幻影八重絕殺！' : '🌑 影分身絕殺！',
          '#c084fc',
          22,
          3.2,
        );
        const candidates = monsters
          .filter((m) => m.isAlive() && Math.hypot(m.x - player.x, m.y - player.y) <= (awakened ? 500 : 440))
          .sort(
            (a, b) =>
              Math.hypot(a.x - player.x, a.y - player.y) -
              Math.hypot(b.x - player.x, b.y - player.y),
          );

        if (candidates.length === 0) {
          vfx.spawnXSlashBurst(player.x, player.y, aimAngle, 0xa855f7, 1.65);
          vfx.spawnRingWave(player.x, player.y, 175, 0x9333ea, 380);
          break;
        }

        for (let i = 0; i < strikes; i++) {
          this.schedule(i * (awakened ? 85 : 115), () => {
            const alive = candidates.filter((c) => c.isAlive());
            const target = alive[i % Math.max(1, alive.length)];
            if (!target) return;
            vfx.spawnShadowCloneFade(target.x + (i % 2 === 0 ? 32 : -32), target.y, 0x7c3aed);
            vfx.spawnBeamLine(player.x, player.y, target.x, target.y, 0xa855f7, 290, 1.4);
            vfx.spawnXSlashBurst(target.x, target.y, i * 1.15, 0xc084fc, 1.4);
            hitTarget(target, pAtk, 1, awakened ? 1.35 : 1.55, player.x, player.y, {
              forceCrit: true,
              knockbackForce: 110,
              executeBonus: true,
            });
          });
        }
        vfx.shakeCamera(220, 0.34);
        break;
      }

      case 'storm_ranger': {
        // 疾風追蹤箭陣（蒼穹風行者覺醒：箭數翻倍 14 枚＋風壓擊退）
        const totalArrows = awakened ? 14 : 7;
        const volleyCount = 7;
        const arrowsPerVolley = awakened ? 2 : 1;
        vfx.spawnMagicRuneCircle(player.x, player.y, awakened ? 175 : 145, 0x2dd4bf, 1050, 3.6);
        vfx.spawnFloatingText(
          player.x,
          player.y,
          awakened ? `🌪️ 蒼穹風暴箭陣 (${totalArrows}箭)！` : '🌪️ 疾風追蹤箭陣！',
          '#5eead4',
          22,
          3.2,
        );
        vfx.spawnRingWave(player.x, player.y, awakened ? 185 : 140, 0x2dd4bf, 380);
        for (let volley = 0; volley < volleyCount; volley++) {
          this.schedule(volley * 90, () => {
            const alive = monsters
              .filter((m) => m.isAlive() && Math.hypot(m.x - player.x, m.y - player.y) <= 600)
              .sort(
                (a, b) =>
                  Math.hypot(a.x - player.x, a.y - player.y) -
                  Math.hypot(b.x - player.x, b.y - player.y),
              );
            for (let k = 0; k < arrowsPerVolley; k++) {
              const target = alive[(volley * arrowsPerVolley + k) % Math.max(1, alive.length)] ?? null;
              const spread = arrowsPerVolley > 1 ? (k === 0 ? -0.1 : 0.1) : 0;
              const angle = target
                ? Math.atan2(target.y - player.y, target.x - player.x) + spread * 0.4
                : aimAngle + (volley - 3) * 0.14 + spread;
              if (target && k === 0) {
                vfx.spawnBeamLine(player.x, player.y, target.x, target.y, 0x5eead4, 180, 0.7);
              }
              projectiles.push(
                new Projectile3D(scene, vfx, {
                  x: player.x + Math.cos(angle) * 24,
                  y: player.y + Math.sin(angle) * 24,
                  angle,
                  speed: 820,
                  maxRange: 620,
                  visualKind: 'arrow',
                  tintColor: awakened ? 0x22d3ee : 0x2dd4bf,
                  attackPower: pAtk,
                  critChance: crit + 0.16,
                  damageMultiplier: 1.16,
                  knockbackForce: awakened ? 260 : 120,
                  onApplyHit: projApplyHit,
                }),
              );
            }
          });
        }
        break;
      }

      case 'sharpshooter': {
        // 貫星一擊（星辰裁決者覺醒：雙重貫穿星光束＋暴擊額外回復 8% MP）
        vfx.spawnFloatingText(
          player.x,
          player.y,
          awakened ? '🌠 雙重貫穿星光束！' : '🌠 貫星一擊！',
          '#38bdf8',
          22,
          3.2,
        );
        vfx.spawnMagicRuneCircle(player.x, player.y, 135, 0x38bdf8, 820, 3.8);

        const fireStarBeam = (beamAngle: number, beamMult: number) => {
          vfx.spawnStarPierceBeam(player.x, player.y, beamAngle, 740, awakened ? 0x60a5fa : 0x38bdf8);
          vfx.spawnRingWave(player.x, player.y, 145, 0x7dd3fc, 340);
          vfx.shakeCamera(280, 0.44);

          const dirX = Math.cos(beamAngle);
          const dirY = Math.sin(beamAngle);
          for (const m of monsters) {
            if (!m.isAlive()) continue;
            const relX = m.x - player.x;
            const relY = m.y - player.y;
            const projDist = relX * dirX + relY * dirY;
            if (projDist < -20 || projDist > 760) continue;
            const perpDist = Math.abs(relX * -dirY + relY * dirX);
            if (perpDist <= 72 + m.config.bodyRadius) {
              const bossBonus = m.config.isBoss ? 1.4 : 1;
              hitTarget(m, pAtk, crit + 0.25, beamMult * bossBonus, player.x, player.y, {
                ignoreDefenseRatio: 0.45,
                knockbackForce: 260,
              });
              vfx.spawnStarburstFlash(m.x, m.y, 0x38bdf8, 2.9, 260, 1.35);
              vfx.spawnBurstParticles(m.x, m.y, 0x38bdf8, 12, 125, 1.2);
            }
          }
        };

        fireStarBeam(aimAngle, awakened ? 2.65 : 3.6);
        if (awakened) {
          this.schedule(210, () => fireStarBeam(aimAngle, 2.85));
        }
        break;
      }

      case 'summoner': {
        // 召喚炎魔領主（萬靈大召師覺醒：體型 1.3 倍「滅世炎魔皇」持續 20s＋更大火浪）
        const sx = clamp(player.x + Math.cos(aimAngle) * 90, 90, WORLD_WIDTH - 90);
        const sy = clamp(player.y + Math.sin(aimAngle) * 90, 90, WORLD_HEIGHT - 90);
        this.spawnInfernoLord(scene, sx, sy, awakened);
        vfx.spawnMagicRuneCircle(sx, sy, awakened ? 240 : 195, awakened ? 0xfacc15 : 0x9333ea, 1800, 2.6);
        vfx.spawnHolyPillar(sx, sy, awakened ? 105 : 78, awakened ? 0xef4444 : 0xf97316, 920);
        vfx.spawnGroundCracks(sx, sy, awakened ? 200 : 155, 0xf97316);
        vfx.spawnRingWave(sx, sy, awakened ? 240 : 185, 0xef4444, 520);
        vfx.spawnBurstParticles(sx, sy, 0xfb923c, awakened ? 32 : 22, 185, 1.45);
        vfx.spawnFloatingText(
          sx,
          sy,
          awakened ? '🔥 滅世炎魔皇降臨（20s）！' : '🔥 召喚炎魔領主（15s）！',
          awakened ? '#fde047' : '#fb923c',
          22,
          3.3,
        );
        vfx.shakeCamera(280, 0.44);
        break;
      }

      case 'archmage': {
        // 終焉雙重隕石（奧術賢王覺醒：三連星隕天災，連續 3 波巨型隕石）
        const tx = clamp(player.x + Math.cos(aimAngle) * 235, 100, WORLD_WIDTH - 100);
        const ty = clamp(player.y + Math.sin(aimAngle) * 235, 100, WORLD_HEIGHT - 100);
        const radius = Math.round(220 * (awakened ? 1.32 : 1.25));
        vfx.spawnFloatingText(
          player.x,
          player.y,
          awakened ? '☄️ 三連星隕天災！' : '☄️ 終焉雙重隕石！',
          awakened ? '#a5b4fc' : '#60a5fa',
          22,
          3.25,
        );

        const dropWave = (ox: number, oy: number, mult: number) => {
          const wx = clamp(tx + ox, 95, WORLD_WIDTH - 95);
          const wy = clamp(ty + oy, 95, WORLD_HEIGHT - 95);
          vfx.spawnMeteorStrike(wx, wy, radius, 680, () => {
            vfx.spawnGroundZone(wx, wy, radius * 0.8, 0xea580c, 3800, 'lava');
            const burnTick = Math.max(18, Math.round(mAtk * (awakened ? 0.4 : 0.34)));
            for (const m of monsters) {
              if (!m.isAlive()) continue;
              if (Math.hypot(m.x - wx, m.y - wy) <= radius + m.config.bodyRadius) {
                hitTarget(
                  m,
                  mAtk,
                  crit + 0.16,
                  mult,
                  wx,
                  wy,
                  { knockbackForce: 260 },
                  { type: 'burn', durationMs: 4500, tickDamage: burnTick },
                );
              }
            }
          });
        };

        dropWave(-32, -20, 2.75);
        this.schedule(520, () => dropWave(36, 24, 3.05));
        if (awakened) {
          this.schedule(1040, () => dropWave(0, -10, 3.45));
        }
        break;
      }

      case 'high_priest': {
        // 聖光奇蹟（聖域大祭司覺醒：額外賦予全隊 5 秒高額減傷護盾與攻速 +20%）
        player.clearNegativeBuffs();
        const hpHeal = Math.round(player.derived.maxHp * 0.7 * ultPowerMult);
        const mpGain = Math.round(player.derived.maxMp * 0.4 * ultPowerMult);
        player.healHp(hpHeal, true, true);
        player.state.mp = Math.min(player.derived.maxMp, player.state.mp + mpGain);
        if (awakened) {
          const miracleShield = Math.round(player.derived.maxHp * 0.42 * ultPowerMult);
          player.grantShield(miracleShield, 'overhealShield', '聖域護盾', '#fef08a', 5000);
          player.applyBuff('miracleHaste', '聖域神速 +20%攻速', '#fde047', 5000, 1);
        }
        vfx.spawnHolyFeatherRain(player.x, player.y, awakened ? 310 : 260, 1900);
        vfx.spawnHolyPillar(player.x, player.y, awakened ? 95 : 76, 0xfef08a, 880);
        vfx.spawnRingWave(player.x, player.y, awakened ? 310 : 260, 0xffffff, 560);
        vfx.spawnStarburstFlash(player.x, player.y, 0xfef08a, 4.4, 420, 1.9);
        vfx.spawnFloatingText(
          player.x,
          player.y,
          awakened ? `✨ 聖域奇蹟・護盾＋攻速+20%！` : `✨ 聖光奇蹟 +${mpGain} MP`,
          '#fef08a',
          22,
          3.25,
        );
        ctx.onPriestSupport?.({
          kind: 'holyMiracle',
          x: player.x,
          y: player.y,
          radius: 1400,
          amount: Math.min(100, Math.round(70 * ultPowerMult)),
          durationMs: 5000,
          isAwakened: awakened,
        });
        break;
      }

      case 'inquisitor': {
        // 天罰光槍陣（天罰執行官覺醒：增至 8 道聖光長槍＋命中降低敵人 30% 防禦）
        const tx = clamp(player.x + Math.cos(aimAngle) * 210, 95, WORLD_WIDTH - 95);
        const ty = clamp(player.y + Math.sin(aimAngle) * 210, 95, WORLD_HEIGHT - 95);
        vfx.spawnMagicRuneCircle(tx, ty, awakened ? 260 : 220, 0xf59e0b, 1600, 2.0);
        vfx.spawnFloatingText(
          player.x,
          player.y,
          awakened ? '⚡ 覺醒・八道天罰光槍陣！' : '⚡ 天罰光槍陣！',
          '#fbbf24',
          22,
          3.25,
        );
        const offsets: Array<[number, number]> = awakened
          ? [
              [0, 0],
              [-92, -55],
              [92, -55],
              [-82, 65],
              [82, 65],
              [0, -110],
              [0, 110],
              [125, 8],
            ]
          : [
              [0, 0],
              [-82, -52],
              [82, -52],
              [-72, 62],
              [72, 62],
            ];
        offsets.forEach(([ox, oy], idx) => {
          this.schedule(idx * (awakened ? 110 : 135), () => {
            const sx = clamp(tx + ox, 85, WORLD_WIDTH - 85);
            const sy = clamp(ty + oy, 85, WORLD_HEIGHT - 85);
            vfx.spawnLightSpearDrop(sx, sy, awakened ? 0xfb923c : 0xf59e0b, 220, () => {
              if (idx === 0 || idx === offsets.length - 1) vfx.shakeCamera(195, 0.36);
              for (const m of monsters) {
                if (!m.isAlive()) continue;
                if (Math.hypot(m.x - sx, m.y - sy) <= 140 + m.config.bodyRadius) {
                  hitTarget(
                    m,
                    mAtk,
                    crit + 0.14,
                    1.55,
                    sx,
                    sy,
                    { knockbackForce: 170, holyBonus: true },
                    { type: 'weaken', durationMs: 5000, strength: 0.3 },
                  );
                  if (awakened && m.isAlive()) {
                    m.applyStatus('defDown', 6000, { strength: 0.3 });
                  }
                }
              }
            });
          });
        });
        break;
      }
    }
  }
}
