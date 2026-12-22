export interface DamageRollResult {
  damage: number;
  isCrit: boolean;
}

export class CombatSystem {
  static rollPlayerDamage(
    baseAttack: number,
    critChance: number,
    targetDefense: number,
    multiplier = 1,
  ): DamageRollResult {
    const variance = 0.9 + Math.random() * 0.2;
    const raw = Math.max(1, baseAttack * multiplier * variance - targetDefense * 0.65);
    const isCrit = Math.random() < critChance;
    const damage = Math.max(2, Math.round(isCrit ? raw * 1.65 : raw));
    return { damage, isCrit };
  }

  static rollMonsterDamage(monsterAttack: number, playerDefense: number): number {
    const variance = 0.88 + Math.random() * 0.24;
    const raw = monsterAttack * variance - playerDefense * 0.6;
    return Math.max(2, Math.round(raw));
  }
}
