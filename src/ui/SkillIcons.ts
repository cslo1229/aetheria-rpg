import { ClassId } from '../types/game';

export type ActionIconKind = 'interact' | 'hp_potion' | 'mp_potion' | 'lock' | 'recall';

/**
 * 奇幻 RPG 多色向量技能與動作圖示庫（viewBox="0 0 64 64"）
 * - 涵蓋：5 職業普攻、互動採集、紅／藍藥水、古銅鎖頭、回城捲軸
 * - 涵蓋：全部 25 招基礎職業技能 ＋ 10 招 Lv.20 二轉專屬奧義（共 35 招）
 * - 內建查詢快取，避免 HUD 每幀重組字串
 */
function wrapBadge(
  key: string,
  bgTop: string,
  bgMid: string,
  bgBot: string,
  glowHex: string,
  innerDefs: string,
  body: string,
): string {
  return `<svg class="rpg-svg-icon" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <radialGradient id="bg_${key}" cx="35%" cy="28%" r="75%">
        <stop offset="0%" stop-color="${bgTop}"/>
        <stop offset="55%" stop-color="${bgMid}"/>
        <stop offset="100%" stop-color="${bgBot}"/>
      </radialGradient>
      <radialGradient id="gl_${key}" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="${glowHex}" stop-opacity="0.55"/>
        <stop offset="100%" stop-color="${glowHex}" stop-opacity="0"/>
      </radialGradient>
      ${innerDefs}
    </defs>
    <rect x="2" y="2" width="60" height="60" rx="12" fill="url(#bg_${key})"/>
    <circle cx="32" cy="32" r="24" fill="url(#gl_${key})"/>
    <rect x="3.5" y="3.5" width="57" height="57" rx="10.5" fill="none" stroke="rgba(255,244,210,0.28)" stroke-width="1.4"/>
    ${body}
  </svg>`;
}

const ICON_CACHE = new Map<string, string>();

const SKILL_SVGS: Record<string, string> = {
  // ==================== 戰士（Warrior）====================
  // T1 重擊斬：金色劈劍與亮金斬波
  warrior_t1: wrapBadge(
    'wt1',
    '#6b2f10',
    '#3c1608',
    '#1b0a04',
    '#fbbf24',
    `<linearGradient id="wt1_b" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#fffbeb"/><stop offset="45%" stop-color="#fcd34d"/><stop offset="100%" stop-color="#d97706"/></linearGradient>`,
    `<path d="M12 46 Q30 14 54 14 Q36 26 24 50 Z" fill="#fef08a" opacity="0.35"/>
     <path d="M16 48 L47 13 L52 17 L23 51 Z" fill="url(#wt1_b)" stroke="#78350f" stroke-width="1.5"/>
     <path d="M18 44 L48 15" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/>
     <rect x="14" y="42" width="14" height="4.5" rx="2" transform="rotate(42 21 44)" fill="#f59e0b" stroke="#451a03" stroke-width="1.2"/>
     <path d="M12 52 L19 45" stroke="#92400e" stroke-width="4.5" stroke-linecap="round"/>
     <circle cx="11" cy="53" r="3" fill="#fde047"/>
     <path d="M40 36 L52 30 M44 43 L54 41" stroke="#fde68a" stroke-width="2.2" stroke-linecap="round"/>`,
  ),

  // T2 旋風斬：雙層旋轉銀青刃環與風刃
  warrior_t2: wrapBadge(
    'wt2',
    '#164e63',
    '#0e2c3e',
    '#071622',
    '#38bdf8',
    `<linearGradient id="wt2_a" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#e0f2fe"/><stop offset="50%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#0284c7"/></linearGradient>`,
    `<path d="M12 32 A20 20 0 0 1 48 18 L54 12 L52 24 A20 20 0 0 1 16 46 L10 52 Z" fill="url(#wt2_a)" opacity="0.9"/>
     <path d="M52 32 A20 20 0 0 1 16 46" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/>
     <path d="M14 26 A18 18 0 0 1 44 16" fill="none" stroke="#bae6fd" stroke-width="2" stroke-linecap="round"/>
     <circle cx="32" cy="32" r="7" fill="#e0f2fe" stroke="#0369a1" stroke-width="2"/>
     <path d="M27 32 L37 32 M32 27 L32 37" stroke="#0284c7" stroke-width="2.2" stroke-linecap="round"/>`,
  ),

  // T3 炎浪劍氣：熾紅月牙火焰劍波
  warrior_t3: wrapBadge(
    'wt3',
    '#7f1d1d',
    '#450a0a',
    '#1c0505',
    '#f97316',
    `<linearGradient id="wt3_f" x1="0" y1="1" x2="1" y2="0"><stop offset="0%" stop-color="#dc2626"/><stop offset="50%" stop-color="#fb923c"/><stop offset="100%" stop-color="#fef08a"/></linearGradient>`,
    `<path d="M14 48 C18 22 36 10 54 14 C44 26 38 38 32 52 C26 46 20 46 14 48 Z" fill="url(#wt3_f)"/>
     <path d="M22 44 C26 28 38 18 50 18 C42 28 36 38 32 46 Z" fill="#fef9c3" opacity="0.88"/>
     <circle cx="18" cy="22" r="2.5" fill="#fde047"/>
     <circle cx="48" cy="40" r="2.2" fill="#fb923c"/>
     <circle cx="42" cy="48" r="1.8" fill="#fef08a"/>`,
  ),

  // T4 戰吼狂暴：怒吼紅金頭盔＋音波震環
  warrior_t4: wrapBadge(
    'wt4',
    '#881337',
    '#4c0519',
    '#1f040b',
    '#fb7185',
    `<linearGradient id="wt4_g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fde047"/><stop offset="100%" stop-color="#ef4444"/></linearGradient>`,
    `<path d="M14 20 Q22 10 32 10 Q42 10 50 20" fill="none" stroke="#fda4af" stroke-width="2.2" stroke-linecap="round"/>
     <path d="M10 30 Q12 16 20 12" fill="none" stroke="#fde047" stroke-width="2" stroke-linecap="round"/>
     <path d="M54 30 Q52 16 44 12" fill="none" stroke="#fde047" stroke-width="2" stroke-linecap="round"/>
     <path d="M20 48 L18 28 Q32 16 46 28 L44 48 L36 42 L32 46 L28 42 Z" fill="url(#wt4_g)" stroke="#450a0a" stroke-width="1.6"/>
     <path d="M24 31 L29 33 M40 31 L35 33" stroke="#fff1f2" stroke-width="2.4" stroke-linecap="round"/>
     <path d="M26 39 Q32 44 38 39" fill="none" stroke="#450a0a" stroke-width="2.4" stroke-linecap="round"/>`,
  ),

  // T5 裂地星爆：龜裂岩地＋紅金沖天星爆
  warrior_t5: wrapBadge(
    'wt5',
    '#7c2d12',
    '#431407',
    '#1a0703',
    '#f59e0b',
    `<linearGradient id="wt5_s" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffffff"/><stop offset="40%" stop-color="#fde047"/><stop offset="100%" stop-color="#ea580c"/></linearGradient>`,
    `<path d="M8 46 L22 42 L32 54 L42 42 L56 46 L46 38 L52 30 L38 33 L32 10 L26 33 L12 30 L18 38 Z" fill="url(#wt5_s)"/>
     <ellipse cx="32" cy="49" rx="22" ry="6" fill="none" stroke="#fb923c" stroke-width="2.4"/>
     <path d="M16 50 L26 46 L32 52 L38 46 L48 50" fill="none" stroke="#fef08a" stroke-width="1.8"/>`,
  ),

  // ==================== 盜賊（Thief）====================
  // T1 連環突刺：雙道青白疾速交錯刺擊線
  thief_t1: wrapBadge(
    'tt1',
    '#0f766e',
    '#134e4a',
    '#042f2e',
    '#2dd4bf',
    `<linearGradient id="tt1_b" x1="0" y1="1" x2="1" y2="0"><stop offset="0%" stop-color="#14b8a6"/><stop offset="55%" stop-color="#99f6e4"/><stop offset="100%" stop-color="#ffffff"/></linearGradient>`,
    `<path d="M12 46 L44 12 L48 16 L18 50 Z" fill="url(#tt1_b)"/>
     <path d="M20 52 L52 18 L55 21 L24 54 Z" fill="url(#tt1_b)" opacity="0.88"/>
     <path d="M10 34 L34 10" stroke="#5eead4" stroke-width="2.2" stroke-linecap="round" opacity="0.75"/>
     <circle cx="48" cy="14" r="3" fill="#ffffff"/>`,
  ),

  // T2 淬毒飛刃：翠綠滴毒彎刃與毒液珠
  thief_t2: wrapBadge(
    'tt2',
    '#14532d',
    '#052e16',
    '#02170b',
    '#4ade80',
    `<linearGradient id="tt2_g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#bbf7d0"/><stop offset="50%" stop-color="#22c55e"/><stop offset="100%" stop-color="#15803d"/></linearGradient>`,
    `<path d="M14 44 C18 22 36 12 52 14 C44 26 36 34 22 48 Z" fill="url(#tt2_g)" stroke="#052e16" stroke-width="1.4"/>
     <path d="M22 40 C28 28 38 20 48 17" fill="none" stroke="#ecfdf5" stroke-width="1.8" stroke-linecap="round"/>
     <path d="M44 32 C44 38 49 40 49 44 A4.5 4.5 0 0 1 40 44 C40 40 44 38 44 32 Z" fill="#4ade80"/>
     <circle cx="32" cy="48" r="3" fill="#86efac"/>
     <circle cx="16" cy="24" r="2.2" fill="#4ade80"/>`,
  ),

  // T3 暗影步：暗紫殘影面具與瞬移煙跡
  thief_t3: wrapBadge(
    'tt3',
    '#4c1d95',
    '#2e1065',
    '#120529',
    '#a855f7',
    `<linearGradient id="tt3_p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#e9d5ff"/><stop offset="55%" stop-color="#9333ea"/><stop offset="100%" stop-color="#3b0764"/></linearGradient>`,
    `<path d="M12 46 Q20 20 34 14 Q46 18 52 46 Q42 40 32 46 Q22 40 12 46 Z" fill="url(#tt3_p)" opacity="0.9"/>
     <path d="M20 26 Q32 16 44 26 L40 36 Q32 40 24 36 Z" fill="#1e0a3c"/>
     <path d="M25 29 L30 31 M39 29 L34 31" stroke="#f0abfc" stroke-width="2.6" stroke-linecap="round"/>
     <path d="M10 34 L20 34 M12 40 L22 40" stroke="#c084fc" stroke-width="2" stroke-linecap="round"/>`,
  ),

  // T4 刃舞殘影：四向旋轉紫銀飛刃星輪
  thief_t4: wrapBadge(
    'tt4',
    '#581c87',
    '#2e1065',
    '#14062b',
    '#e879f9',
    `<linearGradient id="tt4_b" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#fdf4ff"/><stop offset="50%" stop-color="#d946ef"/><stop offset="100%" stop-color="#6b21a8"/></linearGradient>`,
    `<path d="M32 8 Q40 22 32 32 Q24 22 32 8 Z M56 32 Q42 40 32 32 Q42 24 56 32 Z M32 56 Q24 42 32 32 Q40 42 32 56 Z M8 32 Q22 24 32 32 Q22 40 8 32 Z" fill="url(#tt4_b)"/>
     <circle cx="32" cy="32" r="16" fill="none" stroke="#f0abfc" stroke-width="1.8" stroke-dasharray="6 4"/>
     <circle cx="32" cy="32" r="5" fill="#fae8ff" stroke="#581c87" stroke-width="1.6"/>`,
  ),

  // T5 瞬獄背刺：猩紅紫影十字絕殺雙刃
  thief_t5: wrapBadge(
    'tt5',
    '#701a75',
    '#3b0764',
    '#170226',
    '#f43f5e',
    `<linearGradient id="tt5_c" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#fff1f2"/><stop offset="45%" stop-color="#fb7185"/><stop offset="100%" stop-color="#be123c"/></linearGradient>`,
    `<path d="M12 14 L52 50 L46 54 L10 20 Z" fill="url(#tt5_c)"/>
     <path d="M52 14 L12 50 L18 54 L54 20 Z" fill="url(#tt5_c)"/>
     <circle cx="32" cy="32" r="8" fill="#ffffff" opacity="0.88"/>
     <circle cx="32" cy="32" r="14" fill="none" stroke="#f43f5e" stroke-width="2.2"/>`,
  ),

  // ==================== 弓箭手（Archer）====================
  // T1 強襲箭：青金破風單箭
  archer_t1: wrapBadge(
    'at1',
    '#065f46',
    '#064e3b',
    '#022c22',
    '#34d399',
    `<linearGradient id="at1_a" x1="0" y1="1" x2="1" y2="0"><stop offset="0%" stop-color="#10b981"/><stop offset="60%" stop-color="#a7f3d0"/><stop offset="100%" stop-color="#ffffff"/></linearGradient>`,
    `<path d="M12 52 L48 16" stroke="url(#at1_a)" stroke-width="4" stroke-linecap="round"/>
     <path d="M52 12 L48 26 L43 21 L38 16 Z" fill="#fef08a" stroke="#065f46" stroke-width="1.2"/>
     <path d="M10 46 L18 46 L18 54 L10 54 Z" fill="#34d399" opacity="0.85"/>
     <path d="M22 28 Q32 22 40 14 M26 42 Q38 36 46 26" fill="none" stroke="#6ee7b7" stroke-width="2" stroke-linecap="round"/>`,
  ),

  // T2 多重箭：三支扇形光箭齊發
  archer_t2: wrapBadge(
    'at2',
    '#115e59',
    '#0f3d3e',
    '#051c1d',
    '#2dd4bf',
    `<linearGradient id="at2_a" x1="0" y1="1" x2="1" y2="0"><stop offset="0%" stop-color="#2dd4bf"/><stop offset="100%" stop-color="#fef9c3"/></linearGradient>`,
    `<path d="M14 50 L36 12 M14 50 L48 22 M14 50 L54 36" stroke="url(#at2_a)" stroke-width="3.2" stroke-linecap="round"/>
     <polygon points="38,9 39,18 31,15" fill="#fef08a"/>
     <polygon points="52,19 48,28 43,21" fill="#fef08a"/>
     <polygon points="57,35 50,41 50,32" fill="#fef08a"/>
     <circle cx="14" cy="50" r="4" fill="#99f6e4"/>`,
  ),

  // T3 寒冰箭：冰晶箭矢與六角雪花
  archer_t3: wrapBadge(
    'at3',
    '#0369a1',
    '#0c4a6e',
    '#052338',
    '#38bdf8',
    `<linearGradient id="at3_i" x1="0" y1="1" x2="1" y2="0"><stop offset="0%" stop-color="#38bdf8"/><stop offset="55%" stop-color="#bae6fd"/><stop offset="100%" stop-color="#ffffff"/></linearGradient>`,
    `<path d="M12 52 L48 16" stroke="url(#at3_i)" stroke-width="4" stroke-linecap="round"/>
     <polygon points="54,10 47,26 43,21 38,17" fill="#e0f2fe" stroke="#0284c7" stroke-width="1.2"/>
     <path d="M22 20 L22 32 M16 26 L28 26 M18 22 L26 30 M26 22 L18 30" stroke="#7dd3fc" stroke-width="1.8" stroke-linecap="round"/>
     <circle cx="44" cy="44" r="3" fill="#bae6fd"/>`,
  ),

  // T4 貫穿狙擊：星金準星＋雷射感穿透光束
  archer_t4: wrapBadge(
    'at4',
    '#1e3a8a',
    '#172554',
    '#090f29',
    '#facc15',
    `<linearGradient id="at4_b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#38bdf8"/><stop offset="50%" stop-color="#ffffff"/><stop offset="100%" stop-color="#fde047"/></linearGradient>`,
    `<circle cx="32" cy="32" r="18" fill="none" stroke="#facc15" stroke-width="2.2"/>
     <path d="M32 10 L32 20 M32 44 L32 54 M10 32 L20 32 M44 32 L54 32" stroke="#fde047" stroke-width="2.2" stroke-linecap="round"/>
     <line x1="8" y1="32" x2="56" y2="32" stroke="url(#at4_b)" stroke-width="4.5" stroke-linecap="round"/>
     <circle cx="32" cy="32" r="4.5" fill="#ffffff"/>`,
  ),

  // T5 流星箭雨：青金風陣＋密集天降箭雨
  archer_t5: wrapBadge(
    'at5',
    '#065f46',
    '#0c4a6e',
    '#061c2c',
    '#34d399',
    `<linearGradient id="at5_r" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fef08a"/><stop offset="100%" stop-color="#34d399"/></linearGradient>`,
    `<ellipse cx="32" cy="15" rx="20" ry="5.5" fill="none" stroke="#6ee7b7" stroke-width="2.2"/>
     <path d="M18 16 L14 48 M28 16 L24 52 M38 16 L34 52 M48 16 L44 48" stroke="url(#at5_r)" stroke-width="2.8" stroke-linecap="round"/>
     <polygon points="14,52 11,45 18,46" fill="#fef08a"/>
     <polygon points="24,55 21,48 28,49" fill="#fef08a"/>
     <polygon points="34,55 31,48 38,49" fill="#fef08a"/>
     <polygon points="44,52 41,45 48,46" fill="#fef08a"/>`,
  ),

  // ==================== 法師（Wizard）====================
  // T1 火焰彈：烈焰燃燒火球
  wizard_t1: wrapBadge(
    'mt1',
    '#991b1b',
    '#5c0e0e',
    '#240505',
    '#f97316',
    `<radialGradient id="mt1_f" cx="45%" cy="55%" r="50%"><stop offset="0%" stop-color="#ffffff"/><stop offset="35%" stop-color="#fde047"/><stop offset="75%" stop-color="#f97316"/><stop offset="100%" stop-color="#dc2626"/></radialGradient>`,
    `<path d="M32 10 C42 20 48 28 48 38 A16 16 0 1 1 16 38 C16 28 24 22 26 14 C28 18 30 16 32 10 Z" fill="url(#mt1_f)"/>
     <circle cx="32" cy="40" r="7" fill="#fef9c3" opacity="0.9"/>
     <circle cx="48" cy="18" r="2.2" fill="#fde047"/>
     <circle cx="16" cy="20" r="1.8" fill="#fb923c"/>`,
  ),

  // T2 連鎖閃電：高亮藍白鋸齒電弧
  wizard_t2: wrapBadge(
    'mt2',
    '#312e81',
    '#1e1b4b',
    '#0c0a24',
    '#60a5fa',
    `<linearGradient id="mt2_l" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ffffff"/><stop offset="50%" stop-color="#93c5fd"/><stop offset="100%" stop-color="#818cf8"/></linearGradient>`,
    `<polyline points="38,8 20,30 33,30 22,56 46,28 33,28 42,8" fill="url(#mt2_l)" stroke="#38bdf8" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M12 22 L20 26 M44 40 L53 45" stroke="#bae6fd" stroke-width="2" stroke-linecap="round"/>
     <circle cx="12" cy="22" r="2.2" fill="#e0f2fe"/>
     <circle cx="53" cy="45" r="2.2" fill="#e0f2fe"/>`,
  ),

  // T3 冰風暴：藍白冰晶漩渦與六芒雪花
  wizard_t3: wrapBadge(
    'mt3',
    '#0284c7',
    '#0c4a6e',
    '#062136',
    '#7dd3fc',
    ``,
    `<path d="M14 26 A18 18 0 0 1 50 26 M50 38 A18 18 0 0 1 14 38" fill="none" stroke="#bae6fd" stroke-width="3" stroke-linecap="round"/>
     <path d="M32 14 L32 50 M16 23 L48 41 M48 23 L16 41" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>
     <circle cx="32" cy="32" r="5" fill="#e0f2fe" stroke="#0284c7" stroke-width="1.8"/>
     <circle cx="32" cy="14" r="2.5" fill="#7dd3fc"/>
     <circle cx="32" cy="50" r="2.5" fill="#7dd3fc"/>`,
  ),

  // T4 魔力護盾：星藍折射能量球與符文環
  wizard_t4: wrapBadge(
    'mt4',
    '#1d4ed8',
    '#1e3a8a',
    '#0a1438',
    '#38bdf8',
    `<radialGradient id="mt4_s" cx="35%" cy="30%" r="65%"><stop offset="0%" stop-color="#e0f2fe" stop-opacity="0.95"/><stop offset="50%" stop-color="#38bdf8" stop-opacity="0.55"/><stop offset="100%" stop-color="#1d4ed8" stop-opacity="0.85"/></radialGradient>`,
    `<circle cx="32" cy="32" r="19" fill="url(#mt4_s)" stroke="#bae6fd" stroke-width="2.5"/>
     <ellipse cx="32" cy="32" rx="23" ry="8" transform="rotate(-24 32 32)" fill="none" stroke="#93c5fd" stroke-width="2"/>
     <path d="M23 22 A11 11 0 0 1 35 18" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>`,
  ),

  // T5 隕石天降：炙熱燃燒隕石斜落＋衝擊火環
  wizard_t5: wrapBadge(
    'mt5',
    '#9a3412',
    '#450a0a',
    '#1c0404',
    '#ef4444',
    `<radialGradient id="mt5_r" cx="38%" cy="38%" r="60%"><stop offset="0%" stop-color="#fef08a"/><stop offset="45%" stop-color="#f97316"/><stop offset="100%" stop-color="#7f1d1d"/></radialGradient>`,
    `<path d="M46 10 L26 28 M54 18 L34 36 M36 10 L20 24" stroke="#fb923c" stroke-width="3.2" stroke-linecap="round"/>
     <circle cx="26" cy="38" r="13" fill="url(#mt5_r)" stroke="#fde047" stroke-width="1.8"/>
     <path d="M20 34 L25 38 L22 44 M29 31 L32 37" stroke="#450a0a" stroke-width="1.8" stroke-linecap="round"/>
     <ellipse cx="26" cy="52" rx="18" ry="4.5" fill="none" stroke="#fde047" stroke-width="2"/>`,
  ),

  // ==================== 祭司（Priest）====================
  // T1 聖光彈：暖金聖光星芒球
  priest_t1: wrapBadge(
    'pt1',
    '#854d0e',
    '#422006',
    '#1f0e03',
    '#fde047',
    `<radialGradient id="pt1_o" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#ffffff"/><stop offset="45%" stop-color="#fef08a"/><stop offset="100%" stop-color="#f59e0b"/></radialGradient>`,
    `<path d="M32 8 L36 26 L54 32 L36 38 L32 56 L28 38 L10 32 L28 26 Z" fill="#fef08a" opacity="0.88"/>
     <circle cx="32" cy="32" r="10" fill="url(#pt1_o)"/>
     <circle cx="32" cy="32" r="16" fill="none" stroke="#fde68a" stroke-width="1.6" stroke-dasharray="4 3"/>`,
  ),

  // T2 治癒之光：翠綠暖金神聖治療十字
  priest_t2: wrapBadge(
    'pt2',
    '#065f46',
    '#064e3b',
    '#022c22',
    '#4ade80',
    `<linearGradient id="pt2_c" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fef9c3"/><stop offset="50%" stop-color="#4ade80"/><stop offset="100%" stop-color="#16a34a"/></linearGradient>`,
    `<circle cx="32" cy="32" r="21" fill="none" stroke="#86efac" stroke-width="2" opacity="0.7"/>
     <path d="M26 14 H38 V26 H50 V38 H38 V50 H26 V38 H14 V26 H26 Z" fill="url(#pt2_c)" stroke="#ffffff" stroke-width="1.5" stroke-linejoin="round"/>
     <circle cx="16" cy="16" r="2.2" fill="#fef08a"/>
     <circle cx="48" cy="48" r="2.2" fill="#fef08a"/>`,
  ),

  // T3 神聖祝福：金色光環皇冠＋升騰聖芒
  priest_t3: wrapBadge(
    'pt3',
    '#a16207',
    '#5c3407',
    '#241203',
    '#fbbf24',
    `<linearGradient id="pt3_g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffffff"/><stop offset="50%" stop-color="#fde047"/><stop offset="100%" stop-color="#d97706"/></linearGradient>`,
    `<ellipse cx="32" cy="18" rx="18" ry="6" fill="none" stroke="#fef08a" stroke-width="3.2"/>
     <path d="M18 46 L14 26 L25 34 L32 22 L39 34 L50 26 L46 46 Z" fill="url(#pt3_g)" stroke="#78350f" stroke-width="1.5" stroke-linejoin="round"/>
     <circle cx="32" cy="37" r="3.2" fill="#ffffff"/>`,
  ),

  // T4 神聖新星：金色聖光十字放射波紋
  priest_t4: wrapBadge(
    'pt4',
    '#92400e',
    '#451a03',
    '#1c0902',
    '#fde047',
    ``,
    `<circle cx="32" cy="32" r="21" fill="none" stroke="#fde047" stroke-width="2.4"/>
     <circle cx="32" cy="32" r="13" fill="none" stroke="#fef9c3" stroke-width="2"/>
     <path d="M32 7 L35 27 L57 32 L35 37 L32 57 L29 37 L7 32 L29 27 Z" fill="#ffffff"/>
     <path d="M16 16 L25 25 M48 16 L39 25 M16 48 L25 39 M48 48 L39 39" stroke="#fde047" stroke-width="2.4" stroke-linecap="round"/>`,
  ),

  // T5 天界審判：高空神聖光柱降臨＋十字光陣
  priest_t5: wrapBadge(
    'pt5',
    '#b45309',
    '#5c2706',
    '#220c02',
    '#fef08a',
    `<linearGradient id="pt5_b" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffffff"/><stop offset="60%" stop-color="#fde047"/><stop offset="100%" stop-color="#f59e0b"/></linearGradient>`,
    `<rect x="24" y="6" width="16" height="44" rx="4" fill="url(#pt5_b)" opacity="0.9"/>
     <rect x="29" y="6" width="6" height="44" fill="#ffffff"/>
     <ellipse cx="32" cy="50" rx="22" ry="6" fill="none" stroke="#fde047" stroke-width="2.6"/>
     <path d="M16 20 H48" stroke="#fef9c3" stroke-width="3.2" stroke-linecap="round"/>`,
  ),

  // ==================== 10 招二轉專屬奧義（Lv.20 Ultimates）====================
  // 1. 聖殿騎士 — 聖盾領域：金光十字巨盾＋神聖光環
  ult_paladin: wrapBadge(
    'upal',
    '#b45309',
    '#713f12',
    '#291605',
    '#fde047',
    `<linearGradient id="upal_s" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fffbeb"/><stop offset="50%" stop-color="#fde047"/><stop offset="100%" stop-color="#ca8a04"/></linearGradient>`,
    `<path d="M32 8 L52 16 V33 C52 45 43 52 32 56 C21 52 12 45 12 33 V16 Z" fill="url(#upal_s)" stroke="#78350f" stroke-width="2"/>
     <path d="M32 16 V48 M20 28 H44" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round"/>
     <path d="M32 16 V48 M20 28 H44" stroke="#d97706" stroke-width="1.6" stroke-linecap="round"/>`,
  ),

  // 2. 狂戰士 — 血怒狂斬：猩紅交叉巨刃＋血焰爆裂
  ult_berserker: wrapBadge(
    'ubrk',
    '#991b1b',
    '#450a0a',
    '#180202',
    '#ef4444',
    `<linearGradient id="ubrk_x" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#fef2f2"/><stop offset="45%" stop-color="#f87171"/><stop offset="100%" stop-color="#b91c1c"/></linearGradient>`,
    `<path d="M10 14 L54 50 L46 56 L8 22 Z" fill="url(#ubrk_x)" stroke="#450a0a" stroke-width="1.4"/>
     <path d="M54 14 L10 50 L18 56 L56 22 Z" fill="url(#ubrk_x)" stroke="#450a0a" stroke-width="1.4"/>
     <circle cx="32" cy="32" r="10" fill="#dc2626" opacity="0.75"/>
     <path d="M32 16 L35 29 L48 32 L35 35 L32 48 L29 35 L16 32 L29 29 Z" fill="#fef08a"/>`,
  ),

  // 3. 劇毒大師 — 萬毒領域：翠綠毒骷髏與沸騰毒泡
  ult_venom: wrapBadge(
    'uven',
    '#15803d',
    '#052e16',
    '#02170a',
    '#4ade80',
    `<radialGradient id="uven_g" cx="50%" cy="40%" r="55%"><stop offset="0%" stop-color="#dcfce7"/><stop offset="55%" stop-color="#22c55e"/><stop offset="100%" stop-color="#14532d"/></radialGradient>`,
    `<ellipse cx="32" cy="50" rx="22" ry="6" fill="#22c55e" opacity="0.45"/>
     <path d="M20 34 C20 20 25 14 32 14 C39 14 44 20 44 34 C44 40 40 43 38 44 V49 H26 V44 C24 43 20 40 20 34 Z" fill="url(#uven_g)" stroke="#052e16" stroke-width="1.6"/>
     <circle cx="27" cy="30" r="3.4" fill="#052e16"/>
     <circle cx="37" cy="30" r="3.4" fill="#052e16"/>
     <path d="M29 44 V49 M35 44 V49" stroke="#052e16" stroke-width="1.8"/>
     <circle cx="14" cy="24" r="3" fill="#86efac"/>
     <circle cx="50" cy="22" r="2.4" fill="#4ade80"/>`,
  ),

  // 4. 暗影刺客 — 影分身絕殺：三重深紫殘影＋次元斬線
  ult_shadow: wrapBadge(
    'ushd',
    '#581c87',
    '#2e1065',
    '#110424',
    '#c084fc',
    ``,
    `<path d="M12 46 Q18 22 26 20 Q30 32 26 46 Z" fill="#7e22ce" opacity="0.65"/>
     <path d="M38 46 Q46 22 52 20 Q54 34 48 46 Z" fill="#7e22ce" opacity="0.65"/>
     <path d="M22 48 Q32 12 42 48 Z" fill="#e9d5ff" stroke="#3b0764" stroke-width="1.5"/>
     <path d="M10 18 L54 44 M54 18 L10 44" stroke="#f0abfc" stroke-width="2.6" stroke-linecap="round"/>
     <circle cx="32" cy="31" r="4" fill="#ffffff"/>`,
  ),

  // 5. 風暴遊俠 — 疾風追蹤箭陣：青色疾風羽翼＋追蹤弧箭
  ult_storm: wrapBadge(
    'ustm',
    '#0e7490',
    '#164e63',
    '#06212b',
    '#22d3ee',
    ``,
    `<path d="M10 38 C16 14 34 10 52 16 C40 22 32 32 24 44 Z" fill="#67e8f9" opacity="0.85"/>
     <path d="M14 48 C24 30 38 24 54 28" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>
     <polygon points="56,28 47,23 48,33" fill="#fef08a"/>
     <path d="M16 54 C26 44 38 40 50 44" fill="none" stroke="#67e8f9" stroke-width="2.4" stroke-linecap="round"/>`,
  ),

  // 6. 神射手 — 貫星一擊：星藍聚能環＋貫穿全場巨光束
  ult_sharp: wrapBadge(
    'ushp',
    '#1d4ed8',
    '#1e3a8a',
    '#071130',
    '#38bdf8',
    `<linearGradient id="ushp_l" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#38bdf8"/><stop offset="50%" stop-color="#ffffff"/><stop offset="100%" stop-color="#7dd3fc"/></linearGradient>`,
    `<ellipse cx="22" cy="32" rx="7" ry="18" fill="none" stroke="#7dd3fc" stroke-width="2.4"/>
     <ellipse cx="38" cy="32" rx="6" ry="14" fill="none" stroke="#bae6fd" stroke-width="2"/>
     <rect x="6" y="27" width="52" height="10" rx="5" fill="url(#ushp_l)"/>
     <polygon points="58,32 45,21 48,32 45,43" fill="#fef08a"/>`,
  ),

  // 7. 召喚法師 — 召喚炎魔領主：紫金召喚陣＋烈焰惡魔角徽章
  ult_summoner: wrapBadge(
    'usum',
    '#7c2d12',
    '#4c1d95',
    '#1a0826',
    '#f97316',
    `<linearGradient id="usum_f" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fde047"/><stop offset="55%" stop-color="#f97316"/><stop offset="100%" stop-color="#dc2626"/></linearGradient>`,
    `<circle cx="32" cy="34" r="20" fill="none" stroke="#c084fc" stroke-width="2" stroke-dasharray="5 3"/>
     <path d="M16 14 C14 26 20 32 24 34 L22 48 L32 43 L42 48 L40 34 C44 32 50 26 48 14 C44 22 39 24 32 24 C25 24 20 22 16 14 Z" fill="url(#usum_f)" stroke="#450a0a" stroke-width="1.4"/>
     <circle cx="27" cy="33" r="2.6" fill="#fef9c3"/>
     <circle cx="37" cy="33" r="2.6" fill="#fef9c3"/>`,
  ),

  // 8. 元素大魔導 — 終焉雙重隕石：雙重元素巨隕石＋冰火雷星環
  ult_archmage: wrapBadge(
    'uarc',
    '#7e22ce',
    '#450a0a',
    '#17041c',
    '#fb923c',
    ``,
    `<circle cx="22" cy="40" r="11" fill="#f97316" stroke="#fde047" stroke-width="2"/>
     <circle cx="42" cy="26" r="10" fill="#38bdf8" stroke="#e0f2fe" stroke-width="2"/>
     <path d="M22 40 L42 26" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/>
     <path d="M32 10 L18 24 M52 10 L40 20" stroke="#fde047" stroke-width="2.6" stroke-linecap="round"/>
     <circle cx="22" cy="40" r="4" fill="#fef9c3"/>
     <circle cx="42" cy="26" r="3.5" fill="#ffffff"/>`,
  ),

  // 9. 大主教 — 聖光奇蹟：金色天使雙翼＋暖白治癒聖星
  ult_high_priest: wrapBadge(
    'uhpr',
    '#a16207',
    '#422006',
    '#1c0e03',
    '#fef08a',
    `<linearGradient id="uhpr_w" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffffff"/><stop offset="60%" stop-color="#fef08a"/><stop offset="100%" stop-color="#f59e0b"/></linearGradient>`,
    `<path d="M30 34 C22 16 10 14 8 24 C10 34 18 42 28 44 Z" fill="url(#uhpr_w)"/>
     <path d="M34 34 C42 16 54 14 56 24 C54 34 46 42 36 44 Z" fill="url(#uhpr_w)"/>
     <path d="M32 12 L35 28 L46 32 L35 36 L32 52 L29 36 L18 32 L29 28 Z" fill="#ffffff"/>`,
  ),

  // 10. 聖光審判官 — 天罰光槍陣：三道金紅聖光長槍天降
  ult_inquisitor: wrapBadge(
    'uinq',
    '#991b1b',
    '#78350f',
    '#240905',
    '#facc15',
    `<linearGradient id="uinq_s" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffffff"/><stop offset="55%" stop-color="#fde047"/><stop offset="100%" stop-color="#ef4444"/></linearGradient>`,
    `<ellipse cx="32" cy="14" rx="20" ry="5" fill="none" stroke="#fde047" stroke-width="2"/>
     <path d="M18 14 L18 46 M32 10 L32 52 M46 14 L46 46" stroke="url(#uinq_s)" stroke-width="3.6" stroke-linecap="round"/>
     <polygon points="18,52 14,43 22,43" fill="#fef08a"/>
     <polygon points="32,57 27,46 37,46" fill="#ffffff"/>
     <polygon points="46,52 42,43 50,43" fill="#fef08a"/>`,
  ),
};

const ATTACK_SVGS: Record<ClassId, string> = {
  warrior: wrapBadge(
    'atk_w',
    '#991b1b',
    '#5c120d',
    '#240705',
    '#fca5a5',
    `<linearGradient id="atkw_b" x1="0" y1="1" x2="1" y2="0"><stop offset="0%" stop-color="#cbd5e1"/><stop offset="50%" stop-color="#f8fafc"/><stop offset="100%" stop-color="#fde68a"/></linearGradient>`,
    `<path d="M18 46 L46 14 L52 14 L50 20 L22 50 Z" fill="url(#atkw_b)" stroke="#450a0a" stroke-width="1.4"/>
     <rect x="13" y="42" width="15" height="4.5" rx="2" transform="rotate(42 20 44)" fill="#f59e0b"/>
     <path d="M11 53 L18 46" stroke="#78350f" stroke-width="4.5" stroke-linecap="round"/>`,
  ),
  thief: wrapBadge(
    'atk_t',
    '#0f766e',
    '#134e4a',
    '#042f2e',
    '#5eead4',
    ``,
    `<path d="M14 48 L36 16 L40 20 L20 50 Z" fill="#e2e8f0" stroke="#042f2e" stroke-width="1.4"/>
     <path d="M26 50 L48 18 L52 22 L32 52 Z" fill="#99f6e4" stroke="#042f2e" stroke-width="1.4"/>`,
  ),
  archer: wrapBadge(
    'atk_a',
    '#065f46',
    '#064e3b',
    '#022c22',
    '#6ee7b7',
    ``,
    `<path d="M18 14 Q42 32 18 50" fill="none" stroke="#fde68a" stroke-width="4" stroke-linecap="round"/>
     <line x1="18" y1="14" x2="18" y2="50" stroke="#a7f3d0" stroke-width="1.8"/>
     <line x1="16" y1="32" x2="52" y2="32" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>
     <polygon points="55,32 45,26 47,32 45,38" fill="#fde047"/>`,
  ),
  wizard: wrapBadge(
    'atk_m',
    '#4338ca',
    '#1e1b4b',
    '#0c0a24',
    '#a78bfa',
    ``,
    `<line x1="16" y1="52" x2="42" y2="24" stroke="#d97706" stroke-width="4.5" stroke-linecap="round"/>
     <circle cx="45" cy="20" r="9" fill="#c084fc" stroke="#fef08a" stroke-width="2"/>
     <circle cx="43" cy="18" r="3.5" fill="#ffffff"/>`,
  ),
  priest: wrapBadge(
    'atk_p',
    '#a16207',
    '#5c3407',
    '#241203',
    '#fde047',
    ``,
    `<line x1="16" y1="52" x2="40" y2="28" stroke="#f59e0b" stroke-width="4.5" stroke-linecap="round"/>
     <path d="M44 10 V30 M34 20 H54" stroke="#fef08a" stroke-width="4.5" stroke-linecap="round"/>
     <circle cx="44" cy="20" r="4" fill="#ffffff"/>`,
  ),
};

const ACTION_SVGS: Record<ActionIconKind, string> = {
  // 互動／採集：十字鎬＋發光水晶礦石
  interact: wrapBadge(
    'act_int',
    '#047857',
    '#064e3b',
    '#022c22',
    '#34d399',
    ``,
    `<polygon points="40,48 48,34 55,44 48,54" fill="#38bdf8" stroke="#e0f2fe" stroke-width="1.4"/>
     <polygon points="34,50 40,40 45,52" fill="#7dd3fc"/>
     <path d="M14 22 Q28 10 42 22" fill="none" stroke="#e2e8f0" stroke-width="5" stroke-linecap="round"/>
     <line x1="28" y1="18" x2="18" y2="50" stroke="#d97706" stroke-width="4.2" stroke-linecap="round"/>`,
  ),

  // 紅藥水：亮紅玻璃藥瓶＋反光
  hp_potion: wrapBadge(
    'act_hp',
    '#7f1d1d',
    '#450a0a',
    '#1a0404',
    '#f87171',
    `<radialGradient id="hp_liq" cx="40%" cy="35%" r="65%"><stop offset="0%" stop-color="#fecaca"/><stop offset="40%" stop-color="#ef4444"/><stop offset="100%" stop-color="#991b1b"/></radialGradient>`,
    `<rect x="27" y="10" width="10" height="6" rx="2" fill="#d97706"/>
     <path d="M26 16 H38 V23 L48 35 A16 16 0 1 1 16 35 L26 23 Z" fill="url(#hp_liq)" stroke="#fecaca" stroke-width="2"/>
     <path d="M23 36 A9 9 0 0 1 30 29" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>`,
  ),

  // 藍藥水：亮藍玻璃藥瓶＋反光
  mp_potion: wrapBadge(
    'act_mp',
    '#1e3a8a',
    '#172554',
    '#090f29',
    '#60a5fa',
    `<radialGradient id="mp_liq" cx="40%" cy="35%" r="65%"><stop offset="0%" stop-color="#e0f2fe"/><stop offset="40%" stop-color="#3b82f6"/><stop offset="100%" stop-color="#1e40af"/></radialGradient>`,
    `<rect x="27" y="10" width="10" height="6" rx="2" fill="#d97706"/>
     <path d="M26 16 H38 V23 L48 35 A16 16 0 1 1 16 35 L26 23 Z" fill="url(#mp_liq)" stroke="#bfdbfe" stroke-width="2"/>
     <path d="M23 36 A9 9 0 0 1 30 29" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>`,
  ),

  // 鎖定槽位：精緻古銅鎖頭
  lock: wrapBadge(
    'act_lk',
    '#443326',
    '#2a1d14',
    '#140d08',
    '#b45309',
    `<linearGradient id="lk_m" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fcd34d"/><stop offset="100%" stop-color="#92400e"/></linearGradient>`,
    `<path d="M22 28 V21 A10 10 0 0 1 42 21 V28" fill="none" stroke="#d97706" stroke-width="4.5" stroke-linecap="round"/>
     <rect x="17" y="28" width="30" height="24" rx="5" fill="url(#lk_m)" stroke="#451a03" stroke-width="1.8"/>
     <circle cx="32" cy="38" r="3.4" fill="#2a1508"/>
     <rect x="30.5" y="40" width="3" height="6" rx="1" fill="#2a1508"/>`,
  ),

  // 回城捲軸：發光藍金傳送捲軸
  recall: wrapBadge(
    'act_rc',
    '#1e3a8a',
    '#172554',
    '#0a112e',
    '#38bdf8',
    `<linearGradient id="rc_p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#fef3c7"/><stop offset="100%" stop-color="#d97706"/></linearGradient>`,
    `<rect x="15" y="16" width="34" height="32" rx="4" fill="url(#rc_p)" stroke="#78350f" stroke-width="1.8"/>
     <rect x="12" y="13" width="40" height="6" rx="3" fill="#f59e0b" stroke="#451a03" stroke-width="1.4"/>
     <rect x="12" y="45" width="40" height="6" rx="3" fill="#f59e0b" stroke="#451a03" stroke-width="1.4"/>
     <circle cx="32" cy="32" r="8" fill="none" stroke="#0284c7" stroke-width="2.6"/>
     <path d="M32 25 L35 32 L32 39 L29 32 Z" fill="#38bdf8"/>`,
  ),
};

export function getSkillIconSvg(skillId: string): string {
  const key = `sk:${skillId}`;
  const cached = ICON_CACHE.get(key);
  if (cached) return cached;
  const svg = SKILL_SVGS[skillId] ?? ACTION_SVGS.lock;
  ICON_CACHE.set(key, svg);
  return svg;
}

export function getAttackIconSvg(classId: ClassId): string {
  const key = `atk:${classId}`;
  const cached = ICON_CACHE.get(key);
  if (cached) return cached;
  const svg = ATTACK_SVGS[classId] ?? ATTACK_SVGS.warrior;
  ICON_CACHE.set(key, svg);
  return svg;
}

export function getActionIconSvg(kind: ActionIconKind): string {
  const key = `act:${kind}`;
  const cached = ICON_CACHE.get(key);
  if (cached) return cached;
  const svg = ACTION_SVGS[kind];
  ICON_CACHE.set(key, svg);
  return svg;
}
