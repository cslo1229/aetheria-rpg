export const GAME_EVENTS = {
  HUD_UPDATE: 'hud:update',
  TOAST: 'ui:toast',
  LEVEL_UP_BANNER: 'ui:level_up_banner',
  AUTO_SAVED: 'ui:auto_saved',
  OPEN_BLACKSMITH: 'ui:open_blacksmith',
  OPEN_SHOP: 'ui:open_shop',
  OPEN_PORTAL: 'ui:open_portal',
  OPEN_TOWER_ENTRY: 'ui:open_tower_entry',
  OPEN_TRIAL_RESULT: 'ui:open_trial_result',
  OPEN_SHARED_STASH: 'ui:open_shared_stash',
  OPEN_LEADERBOARD: 'ui:open_leaderboard',
  OPEN_SAVE_MANAGER: 'ui:open_save_manager',
  OPEN_CLASS_PROMOTION: 'ui:open_class_promotion',
  TOGGLE_CHAR_PANEL: 'ui:toggle_char_panel',
  TOGGLE_SKILL_TREE: 'ui:toggle_skill_tree',
  TOGGLE_QUEST_PANEL: 'ui:toggle_quest_panel',
  TOGGLE_PARTY_PANEL: 'ui:toggle_party_panel',
  TOGGLE_GUILD_PANEL: 'ui:toggle_guild_panel',
  TOGGLE_MARKET_MAIL: 'ui:toggle_market_mail',
  OPEN_ONLINE_PLAYERS: 'ui:open_online_players',
  TOGGLE_PC_GUIDE: 'ui:toggle_pc_guide',
  CLOSE_MODALS: 'ui:close_modals',
  UI_MODAL_STATE: 'ui:modal_state',
  SKILL_MP_FLASH: 'ui:skill_mp_flash',

  ACTION_ALLOCATE_STAT: 'action:allocate_stat',
  ACTION_USE_HP_POTION: 'action:use_hp_potion',
  ACTION_USE_MP_POTION: 'action:use_mp_potion',
  ACTION_EQUIP_WEAPON: 'action:equip_weapon',
  ACTION_EQUIP_GEAR: 'action:equip_gear',
  ACTION_BUY_POTION: 'action:buy_potion',
  ACTION_BUY_GEAR: 'action:buy_gear',
  ACTION_CLAIM_QUEST: 'action:claim_quest',
  ACTION_CRAFT_WEAPON: 'action:craft_weapon',
  ACTION_ENHANCE_WEAPON: 'action:enhance_weapon',
  ACTION_REFORGE_ROLL: 'action:reforge_roll',
  ACTION_REFORGE_ACCEPT: 'action:reforge_accept',
  ACTION_REFORGE_DISCARD: 'action:reforge_discard',
  ACTION_SALVAGE_WEAPON: 'action:salvage_weapon',
  ACTION_SALVAGE_GEAR: 'action:salvage_gear',
  ACTION_SALVAGE_BLUE_AND_BELOW: 'action:salvage_blue_and_below',
  ACTION_STASH_DEPOSIT_WEAPON: 'action:stash_deposit_weapon',
  ACTION_STASH_DEPOSIT_GEAR: 'action:stash_deposit_gear',
  ACTION_STASH_WITHDRAW: 'action:stash_withdraw',
  ACTION_START_TOWER: 'action:start_tower',
  ACTION_START_PARTY_TOWER: 'action:start_party_tower',
  ACTION_RETREAT_TOWER: 'action:retreat_tower',
  ACTION_START_TRIAL: 'action:start_trial',
  ACTION_EXIT_TRIAL: 'action:exit_trial',
  ACTION_UPGRADE_SKILL: 'action:upgrade_skill',
  ACTION_ASSIGN_SKILL_SLOT: 'action:assign_skill_slot',
  ACTION_CAST_SKILL_SLOT: 'action:cast_skill_slot',
  ACTION_CAST_ULTIMATE: 'action:cast_ultimate',
  ACTION_PROMOTE_CLASS: 'action:promote_class',
  ACTION_RESET_ADVANCED_CLASS: 'action:reset_advanced_class',
  ACTION_AWAKEN_CLASS: 'action:awaken_class',
  ACTION_DEBUG_LEVEL_UP: 'action:debug_level_up',
  ACTION_MANUAL_SAVE: 'action:manual_save',
  ACTION_TELEPORT_MAP: 'action:teleport_map',
  ACTION_RECALL_TOWN: 'action:recall_town',
  ACTION_RETURN_MENU: 'action:return_menu',
  ACTION_TOGGLE_AUDIO: 'action:toggle_audio',
  ACTION_CYCLE_DAYTIME: 'action:cycle_daytime',
  ACTION_IMPORT_CURRENT_SLOT: 'action:import_current_slot',
  ACTION_TOGGLE_AUTO_BATTLE: 'action:toggle_auto_battle',
  ACTION_UPDATE_AUTO_BATTLE_SETTINGS: 'action:update_auto_battle_settings',
  ACTION_BUY_PET: 'action:buy_pet',
  ACTION_EQUIP_PET: 'action:equip_pet',
  ACTION_BUY_MOUNT: 'action:buy_mount',
  ACTION_EQUIP_MOUNT: 'action:equip_mount',
  ACTION_TOGGLE_MOUNT: 'action:toggle_mount',

  ACTION_PARTY_CREATE: 'action:party_create',
  ACTION_PARTY_JOIN_CODE: 'action:party_join_code',
  ACTION_PARTY_INVITE: 'action:party_invite',
  ACTION_PARTY_ACCEPT_INVITE: 'action:party_accept_invite',
  ACTION_PARTY_DECLINE_INVITE: 'action:party_decline_invite',
  ACTION_PARTY_LEAVE: 'action:party_leave',
  ACTION_PARTY_KICK: 'action:party_kick',
  ACTION_PARTY_TRANSFER_LEADER: 'action:party_transfer_leader',
  ACTION_PARTY_RALLY_TO_LEADER: 'action:party_rally_to_leader',

  ACTION_GUILD_CREATE: 'action:guild_create',
  ACTION_GUILD_JOIN: 'action:guild_join',
  ACTION_GUILD_REVIEW_REQUEST: 'action:guild_review_request',
  ACTION_GUILD_UPDATE_SETTINGS: 'action:guild_update_settings',
  ACTION_GUILD_SET_ROLE: 'action:guild_set_role',
  ACTION_GUILD_TRANSFER_LEADER: 'action:guild_transfer_leader',
  ACTION_GUILD_KICK: 'action:guild_kick',
  ACTION_GUILD_LEAVE: 'action:guild_leave',
  ACTION_GUILD_DISBAND: 'action:guild_disband',
  ACTION_GUILD_DONATE: 'action:guild_donate',
  ACTION_GUILD_VAULT_DEPOSIT_WEAPON: 'action:guild_vault_deposit_weapon',
  ACTION_GUILD_VAULT_DEPOSIT_GEAR: 'action:guild_vault_deposit_gear',
  ACTION_GUILD_VAULT_DEPOSIT_ORE: 'action:guild_vault_deposit_ore',
  ACTION_GUILD_VAULT_WITHDRAW: 'action:guild_vault_withdraw',

  ACTION_MAIL_SEND: 'action:mail_send',
  ACTION_MAIL_CLAIM: 'action:mail_claim',
  ACTION_MAIL_DELETE: 'action:mail_delete',
  ACTION_MARKET_LIST: 'action:market_list',
  ACTION_MARKET_BUY: 'action:market_buy',
  ACTION_MARKET_CANCEL: 'action:market_cancel',

  TOUCH_MOVE: 'touch:move',
  TOUCH_BASIC_ATTACK: 'touch:basic_attack',
  TOUCH_INTERACT: 'touch:interact',
  CAMERA_ROTATE_STEP: 'camera:rotate_step',
  CAMERA_ZOOM_STEP: 'camera:zoom_step',

  CHAT_SEND: 'chat:send',
  CHAT_MESSAGES: 'chat:messages',
  PARTY_CHAT_MESSAGES: 'chat:party_messages',
  GUILD_CHAT_MESSAGES: 'chat:guild_messages',
  CHAT_INPUT_FOCUS: 'chat:input_focus',
  SPEECH_BUBBLE: 'world:speech_bubble',
} as const;

type Listener = (...args: unknown[]) => void;

class SimpleEventEmitter {
  private listeners = new Map<string, Set<Listener>>();

  on(event: string, fn: Listener): void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn);
  }

  off(event: string, fn: Listener): void {
    this.listeners.get(event)?.delete(fn);
  }

  emit(event: string, ...args: unknown[]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of Array.from(set)) {
      fn(...args);
    }
  }
}

export const EventBus = new SimpleEventEmitter();
