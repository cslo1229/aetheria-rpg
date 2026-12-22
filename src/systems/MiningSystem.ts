import { getProfessionExpToNext } from '../config/gameConfig';
import { OreItemId, ProfessionProgress } from '../types/game';

export interface MineableTarget {
  readonly id: string;
  readonly oreType: OreItemId;
  readonly x: number;
  readonly y: number;
  isAvailable(): boolean;
  deplete(): void;
}

export interface MiningCompleteResult {
  oreType: OreItemId;
  oreGained: number;
  isBonusYield: boolean;
  expGained: number;
  leveledUp: boolean;
  newLevel: number;
}

export class MiningSystem {
  private activeTarget: MineableTarget | null = null;
  private elapsedMs = 0;
  private durationMs = 2000;
  private startX = 0;
  private startY = 0;

  isMining(): boolean {
    return this.activeTarget !== null;
  }

  getActiveOreType(): OreItemId | null {
    return this.activeTarget?.oreType ?? null;
  }

  getProgress(): number | null {
    if (!this.activeTarget) return null;
    return Math.min(1, this.elapsedMs / this.durationMs);
  }

  getMiningDurationMs(miningLevel: number): number {
    return Math.max(850, 2000 - (miningLevel - 1) * 170);
  }

  startMining(target: MineableTarget, playerX: number, playerY: number, miningLevel: number): boolean {
    if (!target.isAvailable() || this.activeTarget) {
      return false;
    }
    this.activeTarget = target;
    this.elapsedMs = 0;
    this.durationMs = this.getMiningDurationMs(miningLevel);
    this.startX = playerX;
    this.startY = playerY;
    return true;
  }

  cancel(): void {
    this.activeTarget = null;
    this.elapsedMs = 0;
  }

  update(
    deltaMs: number,
    playerX: number,
    playerY: number,
    miningProf: ProfessionProgress,
  ): { interrupted?: boolean; completed?: MiningCompleteResult } {
    if (!this.activeTarget) {
      return {};
    }

    if (!this.activeTarget.isAvailable()) {
      this.cancel();
      return { interrupted: true };
    }

    const movedDist = Math.hypot(playerX - this.startX, playerY - this.startY);
    if (movedDist > 22) {
      this.cancel();
      return { interrupted: true };
    }

    this.elapsedMs += deltaMs;
    if (this.elapsedMs < this.durationMs) {
      return {};
    }

    // 採集完成
    const target = this.activeTarget;
    const oreType = target.oreType;
    this.cancel();
    target.deplete();

    const bonusChance = Math.min(0.7, 0.12 + (miningProf.level - 1) * 0.12);
    const isBonusYield = Math.random() < bonusChance;
    const oreGained = isBonusYield ? 2 : 1;

    const expGained = oreType === 'dragon_crystal' ? 42 : oreType === 'mithril_ore' ? 28 : 18;
    miningProf.exp += expGained;
    let leveledUp = false;
    while (miningProf.exp >= getProfessionExpToNext(miningProf.level)) {
      miningProf.exp -= getProfessionExpToNext(miningProf.level);
      miningProf.level += 1;
      leveledUp = true;
    }

    return {
      completed: {
        oreType,
        oreGained,
        isBonusYield,
        expGained,
        leveledUp,
        newLevel: miningProf.level,
      },
    };
  }
}
