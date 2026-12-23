import * as THREE from 'three';
import { TILE_SIZE, WORLD_HEIGHT, WORLD_WIDTH } from '../config/gameConfig';
import {
  SAFE_ZONE_RIGHT_X,
  TOWER_ARENA_CENTER,
  TOWER_ARENA_RADIUS,
  TOWN_GATE_Y_MAX,
  TOWN_GATE_Y_MIN,
} from '../config/mapConfig';
import { MapId } from '../types/game';

/**
 * 統一比例尺：25 邏輯像素 = 1 Three.js 公尺
 * 3200 x 1800 邏輯地圖 → 128m x 72m 3D 世界平面（X-Z 平面為地面，Y 為高度軸）
 */
export const WORLD_SCALE = 0.04;
export const WORLD_3D_WIDTH = WORLD_WIDTH * WORLD_SCALE; // 128
export const WORLD_3D_DEPTH = WORLD_HEIGHT * WORLD_SCALE; // 72

let activeMapId: MapId = 'dawn_town';

export function setActiveMap(mapId: MapId): void {
  activeMapId = mapId;
}

export function getActiveMap(): MapId {
  return activeMapId;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function wrapAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function randomBetween(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * 多地圖 3D 地形高度函數：
 * - dawn_town：平整石板城鎮 + 柔和微風丘陵 + 東側古墓星壇
 * - frost_plains：雪原丘陵 + 中央冰封湖低窪平地 + 東側冰晶龍壇高台
 * - molten_abyss：崎嶇黑曜石階地 + 熔岩河谷低槽 + 東側火山炎龍圓台
 * - endless_tower：平整古代圓形遺跡擂台
 */
export function getTerrainHeight(logicX: number, logicY: number, mapId: MapId = activeMapId): number {
  if (mapId === 'endless_tower') {
    return 0.2;
  }

  const x = logicX * WORLD_SCALE;
  const z = logicY * WORLD_SCALE;

  if (mapId === 'frost_plains') {
    // 西側營地平整
    if (logicX <= 540) return 0.15;
    const blend = clamp((logicX - 540) / 200, 0, 1);

    // 中央冰封湖面（圓橢圓平整低谷）
    const lakeDx = (logicX - 1650) / 420;
    const lakeDy = (logicY - 900) / 310;
    const lakeD = Math.hypot(lakeDx, lakeDy);
    if (lakeD < 1.0) {
      const edgeBlend = clamp((lakeD - 0.72) / 0.28, 0, 1);
      return 0.04 + edgeBlend * 0.42;
    }

    let h =
      Math.sin(x * 0.095) * Math.cos(z * 0.11) * 1.15 +
      Math.sin((x - z) * 0.07) * 0.65 +
      Math.cos(x * 0.17 + z * 0.14) * 0.32;

    // 東側冰晶龍巢高台
    const altarDist = Math.hypot(logicX - 2740, logicY - 900);
    if (altarDist < 280) {
      const lift = (1 - altarDist / 280) * 1.1;
      h = h * 0.35 + 0.8 + lift;
    }
    return Math.max(0.05, (h + 0.85) * blend + 0.15 * (1 - blend));
  }

  if (mapId === 'molten_abyss') {
    // 西側黑曜石庇護石陣平整
    if (logicX <= 540) return 0.35;
    const blend = clamp((logicX - 540) / 180, 0, 1);

    // 中央主要通道略為平滑便於跨越熔岩區
    const bridgeFlat = clamp((Math.abs(logicY - 900) - 95) / 150, 0.22, 1);

    let h =
      (Math.sin(x * 0.13) * Math.cos(z * 0.13) * 1.25 +
        Math.cos((x + z) * 0.085) * 0.7 +
        Math.sin(x * 0.22 - z * 0.18) * 0.35) *
      bridgeFlat;

    // 東側深淵炎龍火山祭壇高台
    const calderaDist = Math.hypot(logicX - 2760, logicY - 900);
    if (calderaDist < 310) {
      const lift = (1 - calderaDist / 310) * 1.35;
      h = h * 0.3 + 0.95 + lift;
    }
    return Math.max(0.12, (h + 0.95) * blend + 0.35 * (1 - blend));
  }

  // Default: dawn_town
  if (logicX <= SAFE_ZONE_RIGHT_X + 60) {
    return 0;
  }
  const blend = clamp((logicX - (SAFE_ZONE_RIGHT_X + 60)) / 240, 0, 1);
  const roadDist = Math.abs(logicY - 900);
  const roadFlat = logicX < 2360 ? clamp((roadDist - 75) / 140, 0.15, 1) : 1;

  let h =
    (Math.sin(x * 0.11) * Math.cos(z * 0.12) * 0.85 +
      Math.sin((x + z) * 0.075) * 0.55 +
      Math.cos(x * 0.19 - z * 0.16) * 0.28) *
    roadFlat;

  if (logicX > 2460) {
    const ruinsBlend = clamp((logicX - 2460) / 180, 0, 1);
    const altarDist = Math.hypot(logicX - 2780, logicY - 880);
    const altarLift = altarDist < 220 ? (1 - altarDist / 220) * 0.65 : 0;
    h = h * (1 - ruinsBlend * 0.45) + 0.55 * ruinsBlend + altarLift;
  }

  return Math.max(0, (h + 0.65) * blend);
}

export function logicToWorld3D(
  logicX: number,
  logicY: number,
  heightOffset = 0,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  return out.set(
    logicX * WORLD_SCALE,
    getTerrainHeight(logicX, logicY) + heightOffset,
    logicY * WORLD_SCALE,
  );
}

export interface RectObstacle {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * 各張地圖的靜態障礙物清單
 */
export const MAP_OBSTACLES: Record<MapId, RectObstacle[]> = {
  dawn_town: [
    // 安全區東牆（上半段）
    {
      minX: SAFE_ZONE_RIGHT_X,
      maxX: SAFE_ZONE_RIGHT_X + TILE_SIZE,
      minY: TILE_SIZE,
      maxY: TOWN_GATE_Y_MIN,
    },
    // 安全區東牆（下半段）
    {
      minX: SAFE_ZONE_RIGHT_X,
      maxX: SAFE_ZONE_RIGHT_X + TILE_SIZE,
      minY: TOWN_GATE_Y_MAX,
      maxY: WORLD_HEIGHT - TILE_SIZE,
    },
    // 治療聖堂建築本體
    {
      minX: 255,
      maxX: 465,
      minY: 500,
      maxY: 655,
    },
    // 巴隆鐵匠鋪建築本體
    {
      minX: 685,
      maxX: 905,
      minY: 500,
      maxY: 655,
    },
    // 廣場中央噴水池圓台
    {
      minX: 520,
      maxX: 625,
      minY: 965,
      maxY: 1065,
    },
  ],
  frost_plains: [],
  molten_abyss: [],
  endless_tower: [],
};

export const STATIC_OBSTACLES = MAP_OBSTACLES.dawn_town;

/**
 * 將移動後的邏輯座標 (x, y) 與目前地圖邊界與靜態障礙進行圓形推擠解析
 */
export function resolveWorldCollision(
  x: number,
  y: number,
  radius: number,
  mapId: MapId = activeMapId,
): { x: number; y: number } {
  if (mapId === 'endless_tower') {
    const dx = x - TOWER_ARENA_CENTER.x;
    const dy = y - TOWER_ARENA_CENTER.y;
    const maxR = TOWER_ARENA_RADIUS - radius;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR && dist > 0.001) {
      return {
        x: TOWER_ARENA_CENTER.x + (dx / dist) * maxR,
        y: TOWER_ARENA_CENTER.y + (dy / dist) * maxR,
      };
    }
    return { x, y };
  }

  let rx = clamp(x, TILE_SIZE + radius, WORLD_WIDTH - TILE_SIZE - radius);
  let ry = clamp(y, TILE_SIZE + radius, WORLD_HEIGHT - TILE_SIZE - radius);

  const obstacles = MAP_OBSTACLES[mapId];
  for (const box of obstacles) {
    const closestX = clamp(rx, box.minX, box.maxX);
    const closestY = clamp(ry, box.minY, box.maxY);
    const dx = rx - closestX;
    const dy = ry - closestY;
    const distSq = dx * dx + dy * dy;
    if (distSq < radius * radius) {
      if (distSq > 0.0001) {
        const dist = Math.sqrt(distSq);
        const push = radius - dist;
        rx += (dx / dist) * push;
        ry += (dy / dist) * push;
      } else {
        const leftPen = Math.abs(rx - box.minX);
        const rightPen = Math.abs(box.maxX - rx);
        const topPen = Math.abs(ry - box.minY);
        const bottomPen = Math.abs(box.maxY - ry);
        const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);
        if (minPen === leftPen) rx = box.minX - radius;
        else if (minPen === rightPen) rx = box.maxX + radius;
        else if (minPen === topPen) ry = box.minY - radius;
        else ry = box.maxY + radius;
      }
    }
  }

  return { x: rx, y: ry };
}

export function hitsStaticWall(x: number, y: number, radius = 8, mapId: MapId = activeMapId): boolean {
  if (mapId === 'endless_tower') {
    return Math.hypot(x - TOWER_ARENA_CENTER.x, y - TOWER_ARENA_CENTER.y) > TOWER_ARENA_RADIUS - radius;
  }
  if (x < TILE_SIZE + radius || x > WORLD_WIDTH - TILE_SIZE - radius) return true;
  if (y < TILE_SIZE + radius || y > WORLD_HEIGHT - TILE_SIZE - radius) return true;
  for (const box of MAP_OBSTACLES[mapId]) {
    if (
      x >= box.minX - radius &&
      x <= box.maxX + radius &&
      y >= box.minY - radius &&
      y <= box.maxY + radius
    ) {
      return true;
    }
  }
  return false;
}
