import { TEXTURE_KEYS } from '../assets/AssetManifest';
import { ClassConfig, ClassId, Gender } from '../types/game';

export const CLASS_CONFIGS: Record<ClassId, ClassConfig> = {
  warrior: {
    id: 'warrior',
    name: '戰士',
    englishName: 'Warrior',
    title: '鐵壁先鋒',
    description: '高血量與高物攻防禦，擅長近戰斬擊、烈焰劍氣與裂地範圍爆發。',
    accentColor: 0x3b82f6,
    accentHex: '#3b82f6',
    textureKeys: {
      male: TEXTURE_KEYS.PLAYER_WARRIOR_M,
      female: TEXTURE_KEYS.PLAYER_WARRIOR_F,
    },
    weaponType: 'sword',
    primaryAttackType: 'physical',
    attackRange: 96,
    baseAttackIntervalMs: 450,
    baseMoveSpeed: 215,
    starterWeaponId: 'rusty_sword',
    baseStats: { str: 11, dex: 6, int: 4, con: 11 },
    basicAttackName: '重劍斬擊',
    signatureSkillSummary: '重擊斬 / 旋風斬 / 炎浪劍氣 / 戰吼狂暴 / 裂地星爆',
  },
  thief: {
    id: 'thief',
    name: '盜賊',
    englishName: 'Thief',
    title: '暗影刺客',
    description: '極致攻速、暴擊與移速，擅長淬毒飛刃、暗影隱身必爆與瞬獄處決。',
    accentColor: 0x10b981,
    accentHex: '#10b981',
    textureKeys: {
      male: TEXTURE_KEYS.PLAYER_THIEF_M,
      female: TEXTURE_KEYS.PLAYER_THIEF_F,
    },
    weaponType: 'dagger',
    primaryAttackType: 'physical',
    attackRange: 84,
    baseAttackIntervalMs: 320,
    baseMoveSpeed: 258,
    starterWeaponId: 'iron_dagger',
    baseStats: { str: 8, dex: 14, int: 4, con: 6 },
    basicAttackName: '雙刃快斬',
    signatureSkillSummary: '連環突刺 / 淬毒飛刃 / 暗影步 / 刃舞殘影 / 瞬獄背刺',
  },
  archer: {
    id: 'archer',
    name: '弓箭手',
    englishName: 'Archer',
    title: '疾風遊俠',
    description: '靈動遠程輸出，兼具多重散射、冰凍控場、直線貫穿與流星箭雨。',
    accentColor: 0x22c55e,
    accentHex: '#22c55e',
    textureKeys: {
      male: TEXTURE_KEYS.PLAYER_ARCHER_M,
      female: TEXTURE_KEYS.PLAYER_ARCHER_F,
    },
    weaponType: 'bow',
    primaryAttackType: 'physical',
    attackRange: 450,
    baseAttackIntervalMs: 380,
    baseMoveSpeed: 242,
    starterWeaponId: 'training_bow',
    baseStats: { str: 7, dex: 13, int: 5, con: 7 },
    basicAttackName: '疾風射擊',
    signatureSkillSummary: '強襲箭 / 多重箭 / 寒冰箭 / 貫穿狙擊 / 流星箭雨',
  },
  wizard: {
    id: 'wizard',
    name: '法師',
    englishName: 'Wizard',
    title: '元素賢者',
    description: '高魔力與毀滅級元素魔法，掌控火焰彈、連鎖閃電、冰風暴與隕石天降。',
    accentColor: 0xa855f7,
    accentHex: '#a855f7',
    textureKeys: {
      male: TEXTURE_KEYS.PLAYER_WIZARD_M,
      female: TEXTURE_KEYS.PLAYER_WIZARD_F,
    },
    weaponType: 'staff',
    primaryAttackType: 'magic',
    attackRange: 420,
    baseAttackIntervalMs: 470,
    baseMoveSpeed: 218,
    starterWeaponId: 'apprentice_staff',
    baseStats: { str: 4, dex: 6, int: 14, con: 6 },
    basicAttackName: '奧術飛彈',
    signatureSkillSummary: '火焰彈 / 連鎖閃電 / 冰風暴 / 魔力護盾 / 隕石天降',
  },
  priest: {
    id: 'priest',
    name: '祭司',
    englishName: 'Priest',
    title: '聖光審判者',
    description: '精通治療、神聖增益與大範圍聖光審判，對不死系怪物額外造成 +35% 傷害。',
    accentColor: 0xf59e0b,
    accentHex: '#f59e0b',
    textureKeys: {
      male: TEXTURE_KEYS.PLAYER_PRIEST_M,
      female: TEXTURE_KEYS.PLAYER_PRIEST_F,
    },
    weaponType: 'scepter',
    primaryAttackType: 'magic',
    isHolyClass: true,
    attackRange: 390,
    baseAttackIntervalMs: 460,
    baseMoveSpeed: 218,
    starterWeaponId: 'oak_scepter',
    baseStats: { str: 5, dex: 6, int: 12, con: 9 },
    basicAttackName: '聖光箭',
    signatureSkillSummary: '聖光彈 / 治癒之光 / 神聖祝福 / 神聖新星 / 天界審判',
  },
};

export const CLASS_LIST: ClassConfig[] = [
  CLASS_CONFIGS.warrior,
  CLASS_CONFIGS.thief,
  CLASS_CONFIGS.archer,
  CLASS_CONFIGS.wizard,
  CLASS_CONFIGS.priest,
];

export function getClassTextureKey(classId: ClassId, gender: Gender): string {
  return CLASS_CONFIGS[classId].textureKeys[gender];
}

export function getGenderLabel(gender: Gender): string {
  return gender === 'female' ? '女' : '男';
}
