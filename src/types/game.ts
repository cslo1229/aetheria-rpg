export type ClassId = 'warrior' | 'thief' | 'archer' | 'wizard' | 'priest';

export type AdvancedClassId =
  | 'paladin'
  | 'berserker'
  | 'venom_master'
  | 'shadow_assassin'
  | 'storm_ranger'
  | 'sharpshooter'
  | 'summoner'
  | 'archmage'
  | 'high_priest'
  | 'inquisitor';

export type Gender = 'male' | 'female';

export type StatKey = 'str' | 'dex' | 'int' | 'con';

export type ProfessionKey = 'mining' | 'smithing';

export type ZoneId = 'town' | 'wilderness';

export type MapId = 'dawn_town' | 'frost_plains' | 'molten_abyss' | 'endless_tower';

export type SlotId = 1 | 2 | 3;

export type NpcId =
  | 'healer'
  | 'blacksmith'
  | 'merchant'
  | 'glory_monument'
  | 'shared_stash'
  | 'class_mentor';

export type MonsterRace = 'beast' | 'humanoid' | 'undead' | 'dragon' | 'elemental';

export type SkillTier = 1 | 2 | 3 | 4 | 5;

export type MonsterStatusType = 'poison' | 'burn' | 'slow' | 'stun' | 'weaken' | 'defDown';

export type PlayerBuffType =
  | 'warCry'
  | 'stealth'
  | 'bladeDance'
  | 'manaShield'
  | 'holyBlessing'
  | 'critHaste'
  | 'sanctuaryShield'
  | 'paladinShield'
  | 'paladinReflect'
  | 'berserkerSuperArmor'
  | 'miracleHaste'
  | 'overhealShield'
  | 'chilled'
  | 'burning';

export type GearSlot = 'helm' | 'armor' | 'accessory';
export type GearRarity = 'common' | 'rare' | 'epic' | 'legendary' | 'mythic';
export type EquipQuality = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';

export type MythicPerkId =
  | 'warrior_aoe_25'
  | 'thief_crit_haste'
  | 'archer_multishot_plus2'
  | 'wizard_mp_cost_minus20'
  | 'priest_heal_shield';

export type AffixType =
  | 'lifesteal'
  | 'cdr'
  | 'critDamage'
  | 'bossDamage'
  | 'moveSpeedPct'
  | 'flatPhysAtk'
  | 'flatMagicAtk'
  | 'flatDef'
  | 'flatHp'
  | 'flatMp';

export interface EquipAffix {
  type: AffixType;
  value: number;
}

export interface AffixTotals {
  lifestealPct: number;
  cdrPct: number;
  critDamageBonus: number;
  bossDamageBonus: number;
  moveSpeedPct: number;
  flatPhysAtk: number;
  flatMagicAtk: number;
  flatDef: number;
  flatHp: number;
  flatMp: number;
  activePerks: MythicPerkId[];
}

export interface OwnedGearRoll {
  quality: EquipQuality;
  affixes: EquipAffix[];
}

export interface ReforgeProposal {
  targetKind: 'weapon' | 'gear';
  targetKey: string;
  itemName: string;
  tier: number;
  enhanceLevel: number;
  oldQuality: EquipQuality;
  oldAffixes: EquipAffix[];
  newQuality: EquipQuality;
  newAffixes: EquipAffix[];
  upgradedQuality: boolean;
}

export type GearId =
  | 'leather_hood'
  | 'knight_helm'
  | 'crown_of_dawn'
  | 'frost_crown'
  | 'dragonlord_helm'
  | 'traveler_cloak'
  | 'silver_plate'
  | 'aether_mantle'
  | 'glacier_mantle'
  | 'inferno_dragon_cape'
  | 'copper_ring'
  | 'wind_amulet'
  | 'lich_soul_gem'
  | 'frost_heart_ring'
  | 'abyssal_heart'
  // 第 5B 階段：無盡魔塔 5 職業專屬防具／飾品
  | 'dragonbone_helm'
  | 'nightstalker_cloak'
  | 'gale_feather'
  | 'arcane_sage_robe'
  | 'angelic_halo';

export interface GearConfig {
  id: GearId;
  name: string;
  slot: GearSlot;
  tier: 1 | 2 | 3 | 4 | 5;
  rarity: GearRarity;
  price: number;
  color: number;
  emissiveColor?: number;
  visualStyle?: 'standard' | 'frost' | 'flame';
  requiredClass?: ClassId;
  towerExclusive?: boolean;
  mythicPerkId?: MythicPerkId;
  bonusHp: number;
  bonusMp: number;
  bonusDef: number;
  bonusAtk: number;
  bonusCrit: number; // e.g. 0.05 = +5%
  description: string;
}

export interface QuestProgress {
  progress: number;
  claimed: boolean;
}

export interface PlayerStats {
  str: number;
  dex: number;
  int: number;
  con: number;
}

export interface DerivedStats {
  maxHp: number;
  maxMp: number;
  physicalAttack: number;
  magicAttack: number;
  defense: number;
  critChance: number; // 0 ~ 0.75
  evasionChance: number; // 0 ~ 0.85
  attackIntervalMs: number;
  moveSpeed: number;
  hpRegenPerSec: number;
  mpRegenPerSec: number;
  affixTotals: AffixTotals;
}

export interface SkillDefinition {
  id: string;
  classId: ClassId;
  tier: SkillTier;
  name: string;
  shortName: string;
  iconColor: number;
  iconHex: string;
  description: string;
  unlockLevel: number;
  maxLevel: number;
  getMpCost: (level: number) => number;
  getCooldownMs: (level: number) => number;
  getSummary: (level: number) => string;
}

export interface ClassConfig {
  id: ClassId;
  name: string;
  englishName: string;
  title: string;
  description: string;
  accentColor: number;
  accentHex: string;
  textureKeys: Record<Gender, string>;
  weaponType: 'sword' | 'dagger' | 'bow' | 'staff' | 'scepter';
  primaryAttackType: 'physical' | 'magic';
  isHolyClass?: boolean;
  attackRange: number;
  baseAttackIntervalMs: number;
  baseMoveSpeed: number;
  starterWeaponId: WeaponId;
  baseStats: PlayerStats;
  basicAttackName: string;
  signatureSkillSummary: string;
}

export type MonsterId =
  | 'slime'
  | 'wolf'
  | 'goblin'
  | 'skeleton'
  | 'boss_lich'
  | 'ice_wolf'
  | 'frost_giant'
  | 'boss_frost_dragon'
  | 'lava_lizard'
  | 'flame_golem'
  | 'boss_flame_dragon';

export interface MonsterDropEntry {
  itemId: ItemId;
  chance: number;
  minQty: number;
  maxQty: number;
}

export interface MonsterConfig {
  id: MonsterId;
  name: string;
  title?: string;
  isBoss?: boolean;
  race: MonsterRace;
  level: number;
  textureKey: string;
  maxHp: number;
  attack: number;
  defense: number;
  moveSpeed: number;
  aggroRadius: number;
  leashRadius: number;
  attackRange: number;
  attackCooldownMs: number;
  respawnMs: number;
  expReward: number;
  goldMin: number;
  goldMax: number;
  bodyRadius: number;
  onHitPlayerStatus?: {
    type: 'chilled' | 'burning';
    chance: number;
    durationMs: number;
  };
  drops: MonsterDropEntry[];
  gearDrops?: Array<{ gearId: GearId; chance: number }>;
}

export type WeaponId =
  // Warrior
  | 'rusty_sword'
  | 'steel_blade'
  | 'mythril_greatsword'
  | 'froststeel_greatsword'
  | 'dragonbane_blade'
  // Thief
  | 'iron_dagger'
  | 'shadow_twinblades'
  | 'venomfang_daggers'
  | 'mithril_fangs'
  | 'abyss_shadowblades'
  // Archer
  | 'training_bow'
  | 'hunter_bow'
  | 'windwhisper_bow'
  | 'glacier_longbow'
  | 'inferno_starbow'
  // Wizard
  | 'apprentice_staff'
  | 'ruby_staff'
  | 'starlight_staff'
  | 'frostcrystal_staff'
  | 'cataclysm_staff'
  // Priest
  | 'oak_scepter'
  | 'silver_crozier'
  | 'seraphic_scepter'
  | 'aurora_scepter'
  | 'celestial_dragon_scepter'
  // 第 5B 階段：無盡魔塔 5 職業專屬武器
  | 'worldbreaker_blade'
  | 'phantom_fangs'
  | 'starfall_longbow'
  | 'voidstar_staff'
  | 'sanctuary_scepter';

export interface WeaponConfig {
  id: WeaponId;
  name: string;
  classId: ClassId;
  tier: 1 | 2 | 3 | 4 | 5;
  baseAttack: number;
  bonusStat?: Partial<PlayerStats>;
  craftIronCost: number;
  craftMithrilCost?: number;
  craftCrystalCost?: number;
  craftGoldCost: number;
  requiredSmithingLevel: number;
  requiredClass?: ClassId;
  towerExclusive?: boolean;
  mythicPerkId?: MythicPerkId;
  description: string;
  color: number;
}

export interface OwnedWeapon {
  uid: string;
  weaponId: WeaponId;
  enhanceLevel: number;
  bonusAttackFromSmithing: number;
  quality: EquipQuality;
  affixes: EquipAffix[];
}

export type ItemId =
  | 'hp_potion'
  | 'mp_potion'
  | 'hp_potion_lg'
  | 'mp_potion_lg'
  | 'iron_ore'
  | 'mithril_ore'
  | 'dragon_crystal';

export type OreItemId = 'iron_ore' | 'mithril_ore' | 'dragon_crystal';

export interface ItemConfig {
  id: ItemId;
  name: string;
  description: string;
  textureKey: string;
  healAmount?: number;
  healPct?: number;
  mpAmount?: number;
  mpPct?: number;
  color: number;
}

export interface ProfessionProgress {
  level: number;
  exp: number;
}

export interface InventoryData {
  items: Record<ItemId, number>;
  weapons: OwnedWeapon[];
}

export type PetId =
  | 'sprout_slime'
  | 'forest_sprite'
  | 'frost_wolf_cub'
  | 'golden_mimic'
  | 'mini_frost_dragon'
  | 'abyss_mini_dragon';

export type MountId =
  | 'brown_warhorse'
  | 'frost_wolf_king'
  | 'starlight_unicorn'
  | 'abyss_flame_dragon';

export interface PetBonusStats {
  maxHpFlat?: number;
  mpRegenPct?: number;
  expPct?: number;
  moveSpeedPct?: number;
  critChancePct?: number;
  goldPct?: number;
  dropRatePct?: number;
  attackPct?: number;
  cooldownReducePct?: number;
  critDamagePct?: number;
  bossDamagePct?: number;
}

export interface PetConfig {
  id: PetId;
  name: string;
  quality: EquipQuality;
  icon: string;
  accentColor: string;
  primaryHex: number;
  secondaryHex: number;
  sourceLabel: string;
  shopPrice?: number;
  summary: string;
  bonuses: PetBonusStats;
  hasFireEmbers?: boolean;
  duplicateReward: {
    gold: number;
    itemId: ItemId;
    itemQty: number;
  };
}

export interface MountConfig {
  id: MountId;
  name: string;
  quality: EquipQuality;
  icon: string;
  accentColor: string;
  primaryHex: number;
  secondaryHex: number;
  trailHex: number;
  speedBonusPct: number;
  riderOffsetY: number;
  isFlying: boolean;
  shopPrice: number;
  unlockTrialId?: string;
  sourceLabel: string;
  summary: string;
}

export interface SaveData {
  version: number;
  slotId: SlotId;
  characterName: string;
  mapId: MapId;
  classId: ClassId;
  gender: Gender;
  level: number;
  exp: number;
  hp: number;
  mp: number;
  statPoints: number;
  skillPoints: number;
  stats: PlayerStats;
  skillLevels: Record<string, number>;
  skillSlots: Array<string | null>; // length 5
  gold: number;
  equippedWeaponUid: string;
  equippedGear: Record<GearSlot, GearId | null>;
  ownedGear: GearId[];
  gearRolls: Partial<Record<GearId, OwnedGearRoll>>;
  quests: Record<string, QuestProgress>;
  inventory: InventoryData;
  professions: Record<ProfessionKey, ProfessionProgress>;
  position: {
    x: number;
    y: number;
  };
  highestTowerFloor: number;
  bestBossClearMs?: number;
  trialBestStars?: Record<string, number>;
  advancedClassId?: AdvancedClassId | null;
  isAwakened?: boolean;
  unlockedPets?: PetId[];
  equippedPetId?: PetId | null;
  unlockedMounts?: MountId[];
  equippedMountId?: MountId | null;
  guildId?: string | null;
  guildTag?: string | null;
  guildColor?: string | null;
  savedAt: string;
}

export interface SaveSlotStore {
  storeVersion: 4;
  activeSlotId: SlotId;
  slots: Record<SlotId, SaveData | null>;
}

export interface SkillSlotSnapshot {
  slotIndex: number;
  skillId: string | null;
  name: string;
  shortName: string;
  tier: number;
  level: number;
  iconColor: number;
  mpCost: number;
  cooldownRemainingMs: number;
  cooldownTotalMs: number;
  unlocked: boolean;
}

export interface UltimateSlotSnapshot {
  unlocked: boolean;
  advancedClassId: AdvancedClassId | null;
  isAwakened?: boolean;
  name: string;
  shortName: string;
  description: string;
  iconColor: number;
  mpCost: number;
  cooldownRemainingMs: number;
  cooldownTotalMs: number;
}

export interface AdvancedClassConfig {
  id: AdvancedClassId;
  baseClassId: ClassId;
  name: string;
  englishName: string;
  roleLabel: string;
  accentColor: number;
  accentHex: string;
  passiveTitle: string;
  passiveDesc: string;
  ultimateId: string;
  ultimateName: string;
  ultimateShortName: string;
  ultimateDesc: string;
  ultimateMpCost: number;
  ultimateCooldownMs: number;
  visualSummary: string;
  awakenedName: string;
  awakenedEnglishName: string;
  awakenedRoleLabel: string;
  awakenedPassiveDesc: string;
  awakenedUltimateName: string;
  awakenedUltimateShortName: string;
  awakenedUltimateDesc: string;
  awakenedVisualStyle: 'wings' | 'halo';
  awakenedColor: number;
  awakenedHex: string;
}

export interface ActiveBuffSnapshot {
  type: PlayerBuffType;
  label: string;
  remainingSec: number;
  color: string;
}

export interface BossHudSnapshot {
  name: string;
  title: string;
  level: number;
  hp: number;
  maxHp: number;
  castingLabel: string | null;
}

export interface MinimapSnapshot {
  mapId: MapId;
  mapName: string;
  playerX: number;
  playerY: number;
  cameraYaw: number;
  npcs: Array<{ id: NpcId; x: number; y: number }>;
  monsters: Array<{ x: number; y: number; alive: boolean; isBoss: boolean }>;
  ores: Array<{ x: number; y: number; available: boolean; oreType: OreItemId }>;
  portals: Array<{ id: string; x: number; y: number }>;
  remotePlayers: Array<{ uid: string; name: string; x: number; y: number; isPartyMember?: boolean }>;
}

export interface OnlinePresencePlayer {
  uid: string;
  name: string;
  guildTag?: string | null;
  guildColor?: string | null;
  classId: ClassId;
  advancedClassId?: AdvancedClassId | null;
  isAwakened?: boolean;
  level: number;
  mapId: MapId;
  mapName: string;
  towerFloor?: number | null;
  updatedAt: number;
}

export interface MultiplayerStatusSnapshot {
  online: boolean;
  isHost: boolean;
  playerCount: number;
  globalOnlineCount: number;
  modeLabel: string;
}

export interface TowerHudSnapshot {
  active: boolean;
  floor: number;
  maxFloor: number;
  isBossFloor: boolean;
  remainingMs: number;
  totalMs: number;
  monstersRemaining: number;
  monstersTotal: number;
  clearingCountdownMs: number | null;
  sessionClearedFloors: number;
  sessionDropsCount: number;
  isPartyCoop?: boolean;
  partyMemberCount?: number;
}

export type StashItem =
  | {
      stashId: string;
      kind: 'weapon';
      weapon: OwnedWeapon;
      storedAt: string;
    }
  | {
      stashId: string;
      kind: 'gear';
      gearId: GearId;
      roll: OwnedGearRoll;
      storedAt: string;
    };

export type LeaderboardBoardId = 'tower_floor' | 'combat_power' | 'flame_dragon_speed';

export interface LeaderboardEntry {
  uid: string;
  characterName: string;
  classId: ClassId;
  advancedClassId?: AdvancedClassId | null;
  level: number;
  score: number;
  clearTimeMs?: number;
  guildTag?: string | null;
  guildColor?: string | null;
  updatedAt: string;
}

export interface HudSnapshot {
  slotId: SlotId;
  characterName: string;
  mapId: MapId;
  mapName: string;
  classId: ClassId;
  advancedClassId: AdvancedClassId | null;
  isAwakened: boolean;
  gender: Gender;
  className: string;
  level: number;
  exp: number;
  expToNext: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  gold: number;
  zone: ZoneId;
  zoneName: string;
  statPoints: number;
  skillPoints: number;
  stats: PlayerStats;
  derived: DerivedStats;
  combatPower: number;
  highestTowerFloor: number;
  bestBossClearMs?: number;
  tower: TowerHudSnapshot | null;
  trial: TrialHudSnapshot | null;
  trialBestStars: Record<string, number>;
  trialResult: TrialResultSummary | null;
  stashCount: number;
  equippedWeapon: OwnedWeapon;
  equippedGear: Record<GearSlot, GearId | null>;
  ownedGear: GearId[];
  gearRolls: Partial<Record<GearId, OwnedGearRoll>>;
  pendingReforge: ReforgeProposal | null;
  quests: Record<string, QuestProgress>;
  inventory: InventoryData;
  professions: Record<ProfessionKey, ProfessionProgress>;
  skillLevels: Record<string, number>;
  skillSlots: SkillSlotSnapshot[];
  ultimateSlot: UltimateSlotSnapshot;
  activeBuffs: ActiveBuffSnapshot[];
  activeBoss: BossHudSnapshot | null;
  comboCount: number;
  dayTimeLabel: string;
  audioMuted: boolean;
  recallCooldownMs: number;
  recallTotalMs: number;
  rallyCooldownMs: number;
  rallyTotalMs: number;
  party: PartyHudSnapshot | null;
  guild: GuildHudSnapshot | null;
  myUid: string;
  unreadMailCount: number;
  sameMapPlayers: SameMapPlayerInfo[];
  onlinePlayers: OnlinePresencePlayer[];
  incomingInvite: PartyInvite | null;
  multiplayer: MultiplayerStatusSnapshot;
  minimap: MinimapSnapshot;
  nearbyPrompt: string | null;
  miningProgress: number | null;
  autoBattle: AutoBattleSnapshot;
  unlockedPets: PetId[];
  equippedPetId: PetId | null;
  unlockedMounts: MountId[];
  equippedMountId: MountId | null;
  isMounted: boolean;
}

export interface AutoBattleSettings {
  autoSkills: boolean;
  hpThresholdPct: number;
  mpThresholdPct: number;
  dodgeBossAoe: boolean;
}

export interface AutoBattleSnapshot {
  enabled: boolean;
  pausedByManual: boolean;
  inSafeZone: boolean;
  elapsedSec: number;
  kills: number;
  expGained: number;
  goldGained: number;
  settings: AutoBattleSettings;
}

export interface CraftResult {
  success: boolean;
  message: string;
  smithingLeveledUp?: boolean;
  proposal?: ReforgeProposal;
}

// ==================== Phase 4: Firebase Realtime Multiplayer Types ====================

export interface NetworkPlayerState {
  uid: string;
  name: string;
  classId: ClassId;
  advancedClassId?: AdvancedClassId | null;
  isAwakened?: boolean;
  gender: Gender;
  level: number;
  x: number;
  y: number;
  rotY: number;
  isMoving: boolean;
  hp: number;
  maxHp: number;
  mp?: number;
  maxMp?: number;
  guildName?: string | null;
  guildTag?: string | null;
  guildColor?: string | null;
  equippedGear: Record<GearSlot, GearId | null>;
  equippedPetId?: PetId | null;
  activeMountId?: MountId | null;
  updatedAt: number;
}

export interface NetworkMonsterState {
  id: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  state: 'IDLE' | 'CHASE' | 'ATTACK' | 'RETURN' | 'DEAD';
  facingAngle: number;
  alive: boolean;
  statuses: MonsterStatusType[];
  castingLabel: string | null;
  castSeq: number;
  castTx: number;
  castTy: number;
  castRadius: number;
  castTheme: 'void' | 'frost' | 'flame';
  castPattern?: number;
  updatedAt: number;
}

export interface NetworkDamageEvent {
  attackerUid: string;
  monsterId: string;
  rawAttack: number;
  critChance: number;
  multiplier: number;
  sourceX: number;
  sourceY: number;
  knockbackForce?: number;
  forceCrit?: boolean;
  ignoreDefenseRatio?: number;
  holyBonus?: boolean;
  executeBonus?: boolean;
  statusEffect?: {
    type: MonsterStatusType;
    durationMs: number;
    tickDamage?: number;
    strength?: number;
  };
  timestamp: number;
}

export interface NetworkKillEvent {
  monsterId: string;
  monsterConfigId: MonsterId;
  x: number;
  y: number;
  participants: string[];
  killerPartyId?: string;
  timestamp: number;
}

export interface NetworkVfxEvent {
  uid: string;
  skillId: string;
  x: number;
  y: number;
  angle: number;
  color: number;
  targetX?: number;
  targetY?: number;
  playerName?: string;
  newLevel?: number;
  awakenedTitle?: string;
  timestamp: number;
}

export interface NetworkSupportEvent {
  uid: string;
  casterName: string;
  kind: 'heal' | 'blessing' | 'warCry' | 'paladinShield' | 'holyMiracle';
  x: number;
  y: number;
  radius: number;
  amount: number; // heal amount, shield amount, or buff level
  durationMs?: number;
  isAwakened?: boolean;
  timestamp: number;
}

export type ChatChannel = 'world' | 'party' | 'guild';

export interface ChatMessage {
  id: string;
  uid: string;
  name: string;
  className: string;
  mapId: MapId;
  mapName: string;
  text: string;
  timestamp: number;
  channel?: ChatChannel;
  guildTag?: string | null;
  isLocalOffline?: boolean;
}

// ==================== Phase 6: 4-Player Party & Co-op Tower Types ====================

export interface PartyMemberState {
  uid: string;
  name: string;
  classId: ClassId;
  gender: Gender;
  level: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  mapId: MapId;
  x: number;
  y: number;
  guildTag?: string | null;
  guildColor?: string | null;
  joinedAt: number;
  updatedAt: number;
}

export interface PartyTowerSession {
  active: boolean;
  nonce: string;
  startFloor: number;
  floor: number;
  partySize: number;
  leaderUid: string;
  floorClearedNonce?: string;
  clearedFloor?: number;
  status: 'running' | 'clearing' | 'ended';
  updatedAt: number;
}

export interface PartyState {
  id: string;
  code: string;
  leaderUid: string;
  createdAt: number;
  members: Record<string, PartyMemberState>;
  towerSession?: PartyTowerSession | null;
}

export interface PartyInvite {
  id: string;
  partyId: string;
  partyCode: string;
  fromUid: string;
  fromName: string;
  fromClassId: ClassId;
  fromLevel: number;
  createdAt: number;
}

export interface SameMapPlayerInfo {
  uid: string;
  name: string;
  classId: ClassId;
  level: number;
  isPartyMember: boolean;
}

export interface PartyHudSnapshot {
  id: string;
  code: string;
  leaderUid: string;
  isLeader: boolean;
  myUid: string;
  members: PartyMemberState[];
  maxMembers: number;
  expBonusPct: number;
  nearbyTeammateCount: number;
  towerSessionActive: boolean;
}

// ==================== Phase 7: Guild System, Aura, Vault & Guild Chat Types ====================

export type GuildRole = 'leader' | 'officer' | 'member';
export type GuildJoinMode = 'open' | 'approval';
export type GuildDonateKind = 'gold_100' | 'gold_500' | 'iron_5' | 'mithril_3' | 'crystal_1';

export interface GuildMember {
  uid: string;
  name: string;
  classId: ClassId;
  level: number;
  role: GuildRole;
  contribution: number;
  joinedAt: string;
  lastActiveAt: string;
}

export interface GuildJoinRequest {
  uid: string;
  name: string;
  classId: ClassId;
  level: number;
  requestedAt: string;
}

export interface GuildData {
  id: string;
  name: string;
  tag: string;
  color: string;
  notice: string;
  joinMode: GuildJoinMode;
  allowMemberTakeRare: boolean;
  level: number;
  exp: number;
  leaderUid: string;
  memberUids: string[];
  members: Record<string, GuildMember>;
  pendingRequests: Record<string, GuildJoinRequest>;
  createdAt: string;
  updatedAt: string;
}

export interface GuildSummary {
  id: string;
  name: string;
  tag: string;
  color: string;
  notice: string;
  joinMode: GuildJoinMode;
  level: number;
  memberCount: number;
  maxMembers: number;
  leaderName: string;
  hasApplied?: boolean;
}

export type GuildVaultItem =
  | {
      vaultId: string;
      kind: 'weapon';
      weapon: OwnedWeapon;
      depositedBy: string;
      depositedByUid: string;
      storedAt: string;
    }
  | {
      vaultId: string;
      kind: 'gear';
      gearId: GearId;
      roll: OwnedGearRoll;
      depositedBy: string;
      depositedByUid: string;
      storedAt: string;
    }
  | {
      vaultId: string;
      kind: 'ore';
      oreId: OreItemId;
      quantity: number;
      depositedBy: string;
      depositedByUid: string;
      storedAt: string;
    };

export interface GuildVaultLog {
  id: string;
  actorName: string;
  action: 'deposit' | 'withdraw';
  itemSummary: string;
  timestamp: string;
}

export interface GuildVaultState {
  items: GuildVaultItem[];
  logs: GuildVaultLog[];
  updatedAt: string;
}

export interface GuildAuraBonus {
  level: number;
  expBonusPct: number; // +3% per level (max +30%)
  goldBonusPct: number; // +3% per level (max +30%)
  hpBonusPct: number; // +2% per level (max +20%)
}

export interface GuildHudSnapshot {
  id: string;
  name: string;
  tag: string;
  color: string;
  notice: string;
  joinMode: GuildJoinMode;
  allowMemberTakeRare: boolean;
  level: number;
  exp: number;
  expToNext: number;
  leaderUid: string;
  myUid: string;
  myRole: GuildRole;
  myContribution: number;
  memberCount: number;
  maxMembers: number;
  pendingCount: number;
  aura: GuildAuraBonus;
  members: GuildMember[];
  pendingRequests: GuildJoinRequest[];
}



// ==================== Phase 8: Friend Mail (Gift/COD) & Global Auction House ====================

export type MarketAttachment =
  | {
      kind: 'weapon';
      weapon: OwnedWeapon;
    }
  | {
      kind: 'gear';
      gearId: GearId;
      roll: OwnedGearRoll;
    }
  | {
      kind: 'ore';
      oreId: OreItemId;
      quantity: number;
    };

export type MailKind = 'player' | 'cod_payout' | 'market_sale';

export interface MailMessage {
  id: string;
  kind: MailKind;
  senderUid: string;
  senderName: string;
  title: string;
  body: string;
  gold: number;
  codGold: number;
  attachment: MarketAttachment | null;
  claimed: boolean;
  createdAt: string;
}

export type MarketCategory = 'weapon' | 'gear' | 'ore';
export type MarketListingStatus = 'active' | 'sold' | 'cancelled';

export interface MarketListing {
  id: string;
  sellerUid: string;
  sellerName: string;
  itemCategory: MarketCategory;
  classFilter: ClassId | null;
  itemName: string;
  quality: EquipQuality;
  attachment: MarketAttachment;
  priceGold: number;
  status: MarketListingStatus;
  buyerUid?: string | null;
  createdAt: string;
  updatedAt: string;
}
// ==================== Phase 10: 5-Tier Trial Stages (Lv.10-50) & 3-Star Ratings ====================

export type TrialId = 'trial_10' | 'trial_20' | 'trial_30' | 'trial_40' | 'trial_50';

export interface TrialSpawnEntry {
  monsterId: MonsterId;
  count: number;
  hpMult: number;
  atkMult: number;
  isBoss?: boolean;
}

export interface TrialStageConfig {
  id: TrialId;
  name: string;
  recommendedLevel: number;
  subtitle: string;
  themeColor: string;
  timeLimitMs: number;
  spawns: TrialSpawnEntry[];
  rewardGold: number;
  rewardOreId: OreItemId;
  rewardOreQty: number;
  equipTier: 3 | 4 | 5;
  rewardEquipSummary: string;
  minQuality: EquipQuality;
  maxQuality: EquipQuality;
  mythicChance: number;
}

export interface TrialHudSnapshot {
  active: boolean;
  trialId: TrialId;
  name: string;
  remainingMs: number;
  totalMs: number;
  monstersRemaining: number;
  monstersTotal: number;
}

export interface TrialResultSummary {
  trialId: TrialId;
  stageName: string;
  victory: boolean;
  failReason?: string;
  stars: number;
  clearTimeSec: number;
  isFirstThreeStar: boolean;
  rewardGold: number;
  rewardOreId: OreItemId;
  rewardOreQty: number;
  rewardEquip: MarketAttachment | null;
}
