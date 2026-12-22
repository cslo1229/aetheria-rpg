export const TEXTURE_KEYS = {
  // 5 Playable Classes × 2 Genders (Male / Female)
  PLAYER_WARRIOR_M: 'player_warrior_male',
  PLAYER_WARRIOR_F: 'player_warrior_female',
  PLAYER_THIEF_M: 'player_thief_male',
  PLAYER_THIEF_F: 'player_thief_female',
  PLAYER_ARCHER_M: 'player_archer_male',
  PLAYER_ARCHER_F: 'player_archer_female',
  PLAYER_WIZARD_M: 'player_wizard_male',
  PLAYER_WIZARD_F: 'player_wizard_female',
  PLAYER_PRIEST_M: 'player_priest_male',
  PLAYER_PRIEST_F: 'player_priest_female',

  // Monsters
  MONSTER_SLIME: 'monster_slime',
  MONSTER_GOBLIN: 'monster_goblin',
  MONSTER_SKELETON: 'monster_skeleton',

  // NPCs
  NPC_HEALER: 'npc_healer',
  NPC_BLACKSMITH: 'npc_blacksmith',

  // World, Nodes & Mystina Oriental Props
  NODE_IRON_FULL: 'node_iron_full',
  NODE_IRON_EMPTY: 'node_iron_empty',
  PROP_BLOSSOM_TREE: 'prop_blossom_tree',
  PROP_PINE_TREE: 'prop_pine_tree',
  PROP_GATE_ARCH: 'prop_gate_arch',
  PROP_FORGE: 'prop_forge',
  PROP_LOTUS_POND: 'prop_lotus_pond',
  PROP_LANTERN: 'prop_lantern',

  TILE_TOWN: 'tile_town',
  TILE_GRASS: 'tile_grass',
  TILE_RUINS: 'tile_ruins',
  TILE_WALL: 'tile_wall',
  TILE_PATH: 'tile_path',

  // Projectiles & FX
  PROJ_ARROW: 'proj_arrow',
  PROJ_ICE_ARROW: 'proj_ice_arrow',
  PROJ_PIERCE_ARROW: 'proj_pierce_arrow',
  PROJ_DAGGER: 'proj_dagger',
  PROJ_ARCANE: 'proj_arcane',
  PROJ_FIREBALL: 'proj_fireball',
  PROJ_FIRE_WAVE: 'proj_fire_wave',
  PROJ_HOLY: 'proj_holy',
  FX_SLASH: 'fx_slash',
  FX_PARTICLE: 'fx_particle',

  // Items / Loot
  ITEM_POTION: 'item_potion',
  ITEM_MP_POTION: 'item_mp_potion',
  ITEM_IRON_ORE: 'item_iron_ore',
} as const;

export type TextureKey = (typeof TEXTURE_KEYS)[keyof typeof TEXTURE_KEYS];

/**
 * 掛載 public/assets/ 內的《天外 Online》5 職業男女 10 款角色立繪、怪物、場景道具（SVG）與水彩地磚（WebP）。
 */
export const EXTERNAL_ASSET_OVERRIDES: Partial<Record<TextureKey, string>> = {
  [TEXTURE_KEYS.PLAYER_WARRIOR_M]: 'assets/sprites/warrior_male.svg',
  [TEXTURE_KEYS.PLAYER_WARRIOR_F]: 'assets/sprites/warrior_female.svg',
  [TEXTURE_KEYS.PLAYER_THIEF_M]: 'assets/sprites/thief_male.svg',
  [TEXTURE_KEYS.PLAYER_THIEF_F]: 'assets/sprites/thief_female.svg',
  [TEXTURE_KEYS.PLAYER_ARCHER_M]: 'assets/sprites/archer_male.svg',
  [TEXTURE_KEYS.PLAYER_ARCHER_F]: 'assets/sprites/archer_female.svg',
  [TEXTURE_KEYS.PLAYER_WIZARD_M]: 'assets/sprites/wizard_male.svg',
  [TEXTURE_KEYS.PLAYER_WIZARD_F]: 'assets/sprites/wizard_female.svg',
  [TEXTURE_KEYS.PLAYER_PRIEST_M]: 'assets/sprites/priest_male.svg',
  [TEXTURE_KEYS.PLAYER_PRIEST_F]: 'assets/sprites/priest_female.svg',

  [TEXTURE_KEYS.MONSTER_SLIME]: 'assets/sprites/slime.svg',
  [TEXTURE_KEYS.MONSTER_GOBLIN]: 'assets/sprites/goblin.svg',
  [TEXTURE_KEYS.MONSTER_SKELETON]: 'assets/sprites/skeleton.svg',

  [TEXTURE_KEYS.NPC_HEALER]: 'assets/sprites/healer.svg',
  [TEXTURE_KEYS.NPC_BLACKSMITH]: 'assets/sprites/blacksmith.svg',

  [TEXTURE_KEYS.NODE_IRON_FULL]: 'assets/sprites/iron_ore_full.svg',
  [TEXTURE_KEYS.NODE_IRON_EMPTY]: 'assets/sprites/iron_ore_empty.svg',
  [TEXTURE_KEYS.PROP_BLOSSOM_TREE]: 'assets/sprites/prop_blossom_tree.svg',
  [TEXTURE_KEYS.PROP_PINE_TREE]: 'assets/sprites/prop_pine_tree.svg',
  [TEXTURE_KEYS.PROP_GATE_ARCH]: 'assets/sprites/prop_gate_arch.svg',
  [TEXTURE_KEYS.PROP_FORGE]: 'assets/sprites/prop_forge.svg',
  [TEXTURE_KEYS.PROP_LOTUS_POND]: 'assets/sprites/prop_lotus_pond.svg',
  [TEXTURE_KEYS.PROP_LANTERN]: 'assets/sprites/prop_lantern.svg',

  [TEXTURE_KEYS.TILE_TOWN]: 'assets/tilesets/tile_town.webp',
  [TEXTURE_KEYS.TILE_GRASS]: 'assets/tilesets/tile_grass.webp',
  [TEXTURE_KEYS.TILE_RUINS]: 'assets/tilesets/tile_ruins.webp',
  [TEXTURE_KEYS.TILE_PATH]: 'assets/tilesets/tile_path.webp',
  [TEXTURE_KEYS.TILE_WALL]: 'assets/tilesets/tile_wall.webp',
};
