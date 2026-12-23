export interface DamageRollResult {
  damage: number;
  isCrit: boolean;
}

export interface PlayerDamageBonuses {
  critDamageBonus?: number;
  bossDamageBonus?: number;
  isBossTarget?: boolean;
}

export class CombatSystem {
  static rollPlayerDamage(
    baseAttack: number,
    critChance: number,
    targetDefense: number,
    multiplier = 1,
    bonuses?: PlayerDamageBonuses,
  ): DamageRollResult {
    const variance = 0.9 + Math.random() * 0.2;
    let raw = Math.max(1, baseAttack * multiplier * variance - targetDefense * 0.65);
    if (bonuses?.isBossTarget && bonuses.bossDamageBonus && bonuses.bossDamageBonus > 0) {
      raw *= 1 + bonuses.bossDamageBonus;
    }
    const isCrit = Math.random() < critChance;
    const critMult = 1.65 + Math.max(0, bonuses?.critDamageBonus ?? 0);
    const damage = Math.max(2, Math.round(isCrit ? raw * critMult : raw));
    return { damage, isCrit };
  }

  static rollMonsterDamage(monsterAttack: number, playerDefense: number): number {
    const variance = 0.88 + Math.random() * 0.24;
    const raw = monsterAttack * variance - playerDefense * 0.6;
    return Math.max(2, Math.round(raw));
  }
}
