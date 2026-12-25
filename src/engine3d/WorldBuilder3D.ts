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
import {
  getTerrainHeight,
  setActiveMap,
  WORLD_3D_DEPTH,
  WORLD_3D_WIDTH,
  WORLD_SCALE,
} from './CoordUtils';
import { disposeObject3D } from './DisposeUtils';
import { ModelRegistry } from './ModelRegistry';

interface TorchVisual {
  light: THREE.PointLight;
  flame: THREE.Mesh;
  baseIntensity: number;
  phase: number;
}

interface FountainDrop {
  mesh: THREE.Mesh;
  angle: number;
  speed: number;
  phase: number;
}

interface AmbientParticle {
  mesh: THREE.Mesh;
  baseX: number;
  baseZ: number;
  phase: number;
  speed: number;
  mode: 'petal' | 'snow' | 'ember';
}

const DAY_PRESETS = [
  {
    label: '晨光',
    sky: 0x9bd6f2,
    fog: 0xbfe2f5,
    sunColor: 0xfff7e6,
    sunIntensity: 1.38,
    hemiSky: 0xe0f5ff,
    hemiGround: 0x5c7c48,
    hemiIntensity: 0.92,
    ambientIntensity: 0.42,
    torchBoost: 1.0,
  },
  {
    label: '晴午',
    sky: 0x76c5f5,
    fog: 0xaadbf5,
    sunColor: 0xffffff,
    sunIntensity: 1.52,
    hemiSky: 0xf0f9ff,
    hemiGround: 0x6c8d52,
    hemiIntensity: 1.0,
    ambientIntensity: 0.48,
    torchBoost: 0.7,
  },
  {
    label: '黃昏',
    sky: 0xf4a261,
    fog: 0xe9b88a,
    sunColor: 0xffb76b,
    sunIntensity: 1.25,
    hemiSky: 0xffd194,
    hemiGround: 0x6b4c3b,
    hemiIntensity: 0.82,
    ambientIntensity: 0.36,
    torchBoost: 1.55,
  },
  {
    label: '星夜',
    sky: 0x162447,
    fog: 0x1f305e,
    sunColor: 0x93c5fd,
    sunIntensity: 0.65,
    hemiSky: 0x3b5998,
    hemiGround: 0x1b263b,
    hemiIntensity: 0.58,
    ambientIntensity: 0.28,
    torchBoost: 2.35,
  },
] as const;

const MAP_ATMOSPHERE: Record<
  Exclude<MapId, 'dawn_town'>,
  {
    sky: number;
    fog: number;
    fogDensity: number;
    sunColor: number;
    sunIntensity: number;
    hemiSky: number;
    hemiGround: number;
    hemiIntensity: number;
    ambientIntensity: number;
    torchBoost: number;
  }
> = {
  frost_plains: {
    sky: 0xb8dcfa,
    fog: 0xcbe8ff,
    fogDensity: 0.0115,
    sunColor: 0xe0f2fe,
    sunIntensity: 1.28,
    hemiSky: 0xdbeafe,
    hemiGround: 0x64748b,
    hemiIntensity: 0.95,
    ambientIntensity: 0.48,
    torchBoost: 1.35,
  },
  molten_abyss: {
    sky: 0x260c0c,
    fog: 0x451410,
    fogDensity: 0.0135,
    sunColor: 0xff8a4c,
    sunIntensity: 1.05,
    hemiSky: 0x7c2d12,
    hemiGround: 0x1c0f0e,
    hemiIntensity: 0.68,
    ambientIntensity: 0.36,
    torchBoost: 1.85,
  },
  endless_tower: {
    sky: 0x170e2e,
    fog: 0x251447,
    fogDensity: 0.0125,
    sunColor: 0xe9d5ff,
    sunIntensity: 1.15,
    hemiSky: 0x7e22ce,
    hemiGround: 0x1e1b4b,
    hemiIntensity: 0.78,
    ambientIntensity: 0.45,
    torchBoost: 1.8,
  },
};

/**
 * 多地圖 RO 風格 3D 世界建構器（WorldBuilder3D）：
 * - 常駐層：環境光、半球光、跟隨式平行光 ShadowMap、霧效
 * - 可卸載層（mapRoot）：每次切換地圖時徹底釋放 Geometry / Material / CanvasTexture / PointLight，避免手機記憶體洩漏
 * - 支援 3 大主題世界：
 *   1. dawn_town（晨光鎮＋微風草原＋古墓遺跡）
 *   2. frost_plains（霜風雪原＋冰晶松林＋冰封湖＋飄雪粒子）
 *   3. molten_abyss（熔岩深淵＋黑曜石裂谷＋發光岩漿池＋上升火星＋熔岩點光源）
 */
export class WorldBuilder3D {
  public readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly ambientLight: THREE.AmbientLight;
  private readonly fogRef: THREE.FogExp2;

  private currentMapId: MapId = 'dawn_town';
  private mapRoot: THREE.Group | null = null;
  private mapLoadEpoch = 0;

  private torches: TorchVisual[] = [];
  private fountainDrops: FountainDrop[] = [];
  private gateRing: THREE.Mesh | null = null;
  private lavaPlanes: THREE.Mesh[] = [];
  private ambientParticles: AmbientParticle[] = [];

  private elapsed = 0;
  private dayIndex = 0;
  private targetSky = new THREE.Color(DAY_PRESETS[0].sky);
  private targetFog = new THREE.Color(DAY_PRESETS[0].fog);
  private targetSun = new THREE.Color(DAY_PRESETS[0].sunColor);
  private targetHemiSky = new THREE.Color(DAY_PRESETS[0].hemiSky);
  private targetHemiGround = new THREE.Color(DAY_PRESETS[0].hemiGround);
  private targetSunIntensity: number = DAY_PRESETS[0].sunIntensity;
  private targetHemiIntensity: number = DAY_PRESETS[0].hemiIntensity;
  private targetAmbientIntensity: number = DAY_PRESETS[0].ambientIntensity;
  private targetTorchBoost: number = DAY_PRESETS[0].torchBoost;
  private targetFogDensity = 0.008;

  constructor(private readonly scene: THREE.Scene) {
    scene.background = new THREE.Color(DAY_PRESETS[0].sky);
    this.fogRef = new THREE.FogExp2(DAY_PRESETS[0].fog, 0.008);
    scene.fog = this.fogRef;

    this.hemiLight = new THREE.HemisphereLight(
      DAY_PRESETS[0].hemiSky,
      DAY_PRESETS[0].hemiGround,
      DAY_PRESETS[0].hemiIntensity,
    );
    scene.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight(0xfff5e4, DAY_PRESETS[0].ambientIntensity);
    scene.add(this.ambientLight);

    this.sunLight = new THREE.DirectionalLight(DAY_PRESETS[0].sunColor, DAY_PRESETS[0].sunIntensity);
    this.sunLight.position.set(36, 48, 52);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 120;
    const d = 34;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.loadMap('dawn_town');
  }

  getCurrentMapId(): MapId {
    return this.currentMapId;
  }

  getDayTimeLabel(): string {
    return DAY_PRESETS[this.dayIndex].label;
  }

  cycleDayTime(): string {
    this.dayIndex = (this.dayIndex + 1) % DAY_PRESETS.length;
    this.applyAtmosphereTargets(false);
    return DAY_PRESETS[this.dayIndex].label;
  }

  private applyAtmosphereTargets(immediate: boolean): void {
    const day = DAY_PRESETS[this.dayIndex];
    if (this.currentMapId === 'dawn_town') {
      this.targetSky.setHex(day.sky);
      this.targetFog.setHex(day.fog);
      this.targetSun.setHex(day.sunColor);
      this.targetHemiSky.setHex(day.hemiSky);
      this.targetHemiGround.setHex(day.hemiGround);
      this.targetSunIntensity = day.sunIntensity;
      this.targetHemiIntensity = day.hemiIntensity;
      this.targetAmbientIntensity = day.ambientIntensity;
      this.targetTorchBoost = day.torchBoost;
      this.targetFogDensity = 0.008;
    } else {
      const atm = MAP_ATMOSPHERE[this.currentMapId];
      // 星夜或黃昏時微調冷暖光強度，保留各主題地圖獨特氛圍
      const nightDim = this.dayIndex === 3 ? 0.62 : this.dayIndex === 2 ? 0.86 : 1.0;
      this.targetSky.setHex(atm.sky).multiplyScalar(this.currentMapId === 'frost_plains' ? nightDim : 1);
      this.targetFog.setHex(atm.fog).multiplyScalar(this.currentMapId === 'frost_plains' ? nightDim : 1);
      this.targetSun.setHex(atm.sunColor);
      this.targetHemiSky.setHex(atm.hemiSky);
      this.targetHemiGround.setHex(atm.hemiGround);
      this.targetSunIntensity = atm.sunIntensity * nightDim;
      this.targetHemiIntensity = atm.hemiIntensity * (0.75 + 0.25 * nightDim);
      this.targetAmbientIntensity = atm.ambientIntensity;
      this.targetTorchBoost = atm.torchBoost * (this.dayIndex === 3 ? 1.25 : 1.0);
      this.targetFogDensity = atm.fogDensity;
    }

    if (immediate) {
      if (this.scene.background instanceof THREE.Color) {
        this.scene.background.copy(this.targetSky);
      }
      this.fogRef.color.copy(this.targetFog);
      this.fogRef.density = this.targetFogDensity;
      this.sunLight.color.copy(this.targetSun);
      this.sunLight.intensity = this.targetSunIntensity;
      this.hemiLight.color.copy(this.targetHemiSky);
      this.hemiLight.groundColor.copy(this.targetHemiGround);
      this.hemiLight.intensity = this.targetHemiIntensity;
      this.ambientLight.intensity = this.targetAmbientIntensity;
    }
  }

  /**
   * 徹底釋放目前地圖的 mapRoot 與所有 GPU 資源
   */
  disposeCurrentMap(): void {
    this.mapLoadEpoch += 1;
    this.torches = [];
    this.fountainDrops = [];
    this.gateRing = null;
    this.lavaPlanes = [];
    this.ambientParticles = [];

    if (this.mapRoot) {
      this.scene.remove(this.mapRoot);
      disposeObject3D(this.mapRoot);
      this.mapRoot = null;
    }
  }

  /**
   * 卸載舊地圖並建構目標 3D 主題地圖
   */
  loadMap(mapId: MapId): void {
    this.disposeCurrentMap();
    this.currentMapId = mapId;
    setActiveMap(mapId);

    this.mapRoot = new THREE.Group();
    this.mapRoot.name = `map_root_${mapId}`;
    this.scene.add(this.mapRoot);

    this.applyAtmosphereTargets(true);

    if (mapId === 'dawn_town') {
      this.buildDawnTownMap();
    } else if (mapId === 'frost_plains') {
      this.buildFrostPlainsMap();
    } else if (mapId === 'endless_tower') {
      this.buildEndlessTowerMap();
    } else {
      this.buildMoltenAbyssMap();
    }
  }

  private get root(): THREE.Group {
    return this.mapRoot!;
  }

  private createTerrainDetailTexture(kind: 'dawn' | 'frost' | 'molten'): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 256, 256);

    if (kind === 'dawn') {
      ctx.strokeStyle = 'rgba(0,0,0,0.06)';
      ctx.lineWidth = 2;
      for (let i = 0; i <= 256; i += 32) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, 256);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(256, i);
        ctx.stroke();
      }
      for (let i = 0; i < 650; i++) {
        const x = Math.random() * 256;
        const y = Math.random() * 256;
        ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.055)';
        ctx.fillRect(x, y, 3, 3);
      }
    } else if (kind === 'frost') {
      // 雪原細雪粒與冰晶反光點
      for (let i = 0; i < 750; i++) {
        const x = Math.random() * 256;
        const y = Math.random() * 256;
        ctx.fillStyle = Math.random() > 0.4 ? 'rgba(220,245,255,0.16)' : 'rgba(100,150,195,0.08)';
        ctx.fillRect(x, y, 4, 3);
      }
    } else {
      // 熔岩黑曜石粗糙岩紋與裂隙
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 24; i++) {
        const x = Math.random() * 256;
        const y = Math.random() * 256;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + (Math.random() - 0.5) * 48, y + (Math.random() - 0.5) * 48);
        ctx.stroke();
      }
      for (let i = 0; i < 550; i++) {
        const x = Math.random() * 256;
        const y = Math.random() * 256;
        ctx.fillStyle = Math.random() > 0.65 ? 'rgba(255,140,80,0.1)' : 'rgba(0,0,0,0.14)';
        ctx.fillRect(x, y, 3, 3);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(36, 20);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private placeEnvProp(
    epoch: number,
    mapId: MapId,
    filename: string,
    lx: number,
    ly: number,
    targetHeight: number,
    rotY = 0,
    yOffset = -0.05,
  ): void {
    void ModelRegistry.loadEnvProp(`/assets/models/env/${filename}`, targetHeight).then((obj) => {
      if (!obj || epoch !== this.mapLoadEpoch || !this.mapRoot) {
        if (obj) disposeObject3D(obj);
        return;
      }
      const wy = getTerrainHeight(lx, ly, mapId);
      obj.position.set(lx * WORLD_SCALE, wy + yOffset, ly * WORLD_SCALE);
      obj.rotation.y = rotY;
      this.mapRoot.add(obj);
    });
  }

  // ==================== MAP 1: 晨光鎮與微風荒野 ====================

  private buildDawnTownMap(): void {
    const epoch = this.mapLoadEpoch;
    this.buildDawnTerrain();
    this.buildTownWallsAndGate();
    this.buildTownBuildings(epoch);
    this.buildTownMarketProps();
    this.buildCentralFountain();
    this.buildTorchesAndLamps();
    this.buildRuinsAltar();
    this.buildTreesAndRocks(epoch);
    this.decorateDawnTownEnv(epoch);
    this.buildAmbientPetals();
  }

  private buildDawnTerrain(): void {
    const geo = new THREE.PlaneGeometry(WORLD_3D_WIDTH, WORLD_3D_DEPTH, 128, 72);
    geo.rotateX(-Math.PI / 2);
    geo.translate(WORLD_3D_WIDTH / 2, 0, WORLD_3D_DEPTH / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i);
      const wz = pos.getZ(i);
      const lx = wx / WORLD_SCALE;
      const ly = wz / WORLD_SCALE;
      const h = getTerrainHeight(lx, ly, 'dawn_town');
      pos.setY(i, h);

      const onRoad = lx >= 460 && lx <= 2460 && Math.abs(ly - 900) < 76;
      if (lx <= SAFE_ZONE_RIGHT_X + 20) {
        const inSquare = lx >= 310 && lx <= 840 && ly >= 640 && ly <= 1140;
        if (onRoad) c.setHex(0xe5cfa1);
        else if (inSquare) c.setHex(0xdfd3bc);
        else c.setHex(0xcbc2ae);
      } else if (lx < 2460) {
        if (onRoad) {
          c.setHex(0xdcc28e);
        } else if (lx < 1760) {
          const tone = 0.94 + Math.sin(wx * 0.4) * 0.05;
          c.setRGB(0.45 * tone, 0.74 * tone, 0.36 * tone);
        } else {
          const tone = 0.92 + Math.cos(wz * 0.35) * 0.06;
          c.setRGB(0.36 * tone, 0.62 * tone, 0.33 * tone);
        }
      } else {
        const altarDist = Math.hypot(lx - 2780, ly - 880);
        c.setHex(altarDist < 200 ? 0x9b9ba8 : 0x7c867f);
      }

      const shade = 0.96 + Math.min(0.14, h * 0.06);
      colors[i * 3] = Math.min(1, c.r * shade);
      colors[i * 3 + 1] = Math.min(1, c.g * shade);
      colors[i * 3 + 2] = Math.min(1, c.b * shade);
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const terrain = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: this.createTerrainDetailTexture('dawn'),
        roughness: 0.9,
        metalness: 0.02,
      }),
    );
    terrain.receiveShadow = true;
    this.root.add(terrain);

    const plazaRing = new THREE.Mesh(
      new THREE.RingGeometry(4.4, 5.1, 48),
      new THREE.MeshStandardMaterial({ color: 0xd4a448, roughness: 0.6, side: THREE.DoubleSide }),
    );
    plazaRing.rotation.x = -Math.PI / 2;
    plazaRing.position.set(572 * WORLD_SCALE, 0.03, 1015 * WORLD_SCALE);
    plazaRing.receiveShadow = true;
    this.root.add(plazaRing);
  }

  private buildTownWallsAndGate(): void {
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0xb9b0a1, roughness: 0.85 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x7c6f60, roughness: 0.8 });
    const roofBlueMat = new THREE.MeshStandardMaterial({ color: 0x2a5b94, roughness: 0.6 });

    const addWallSegment = (lx: number, ly: number, lw: number, lh: number, wallHeight = 2.6) => {
      const w3 = lw * WORLD_SCALE;
      const d3 = lh * WORLD_SCALE;
      const cx = (lx + lw / 2) * WORLD_SCALE;
      const cz = (ly + lh / 2) * WORLD_SCALE;
      const baseH = getTerrainHeight(lx + lw / 2, ly + lh / 2, 'dawn_town');

      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w3, wallHeight, d3), stoneMat);
      mesh.position.set(cx, baseH + wallHeight / 2 - 0.1, cz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.root.add(mesh);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(w3 + 0.16, 0.25, d3 + 0.16), trimMat);
      cap.position.set(cx, baseH + wallHeight + 0.02, cz);
      cap.castShadow = true;
      this.root.add(cap);
    };

    addWallSegment(0, 0, WORLD_WIDTH, TILE_SIZE, 2.2);
    addWallSegment(0, WORLD_HEIGHT - TILE_SIZE, WORLD_WIDTH, TILE_SIZE, 2.2);
    addWallSegment(0, TILE_SIZE, TILE_SIZE, WORLD_HEIGHT - TILE_SIZE * 2, 2.4);
    addWallSegment(WORLD_WIDTH - TILE_SIZE, TILE_SIZE, TILE_SIZE, WORLD_HEIGHT - TILE_SIZE * 2, 2.2);

    addWallSegment(SAFE_ZONE_RIGHT_X, TILE_SIZE, TILE_SIZE, TOWN_GATE_Y_MIN - TILE_SIZE, 3.0);
    addWallSegment(
      SAFE_ZONE_RIGHT_X,
      TOWN_GATE_Y_MAX,
      TILE_SIZE,
      WORLD_HEIGHT - TILE_SIZE - TOWN_GATE_Y_MAX,
      3.0,
    );

    const gateX = (SAFE_ZONE_RIGHT_X + TILE_SIZE / 2) * WORLD_SCALE;
    const gateTopZ = TOWN_GATE_Y_MIN * WORLD_SCALE;
    const gateBotZ = TOWN_GATE_Y_MAX * WORLD_SCALE;
    const gateMidZ = (gateTopZ + gateBotZ) / 2;
    const gateSpan = gateBotZ - gateTopZ;

    for (const tz of [gateTopZ - 0.4, gateBotZ + 0.4]) {
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.35, 5.2, 8), stoneMat);
      tower.position.set(gateX, 2.6, tz);
      tower.castShadow = true;
      tower.receiveShadow = true;
      this.root.add(tower);

      const spire = new THREE.Mesh(new THREE.ConeGeometry(1.55, 2.8, 8), roofBlueMat);
      spire.position.set(gateX, 6.5, tz);
      spire.castShadow = true;
      this.root.add(spire);
    }

    const lintel = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.15, gateSpan + 1.2), trimMat);
    lintel.position.set(gateX, 4.4, gateMidZ);
    lintel.castShadow = true;
    this.root.add(lintel);

    const roofRidge = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.55, gateSpan + 1.6), roofBlueMat);
    roofRidge.position.set(gateX, 5.15, gateMidZ);
    roofRidge.castShadow = true;
    this.root.add(roofRidge);

    this.gateRing = new THREE.Mesh(
      new THREE.RingGeometry(2.6, 3.25, 36),
      new THREE.MeshBasicMaterial({
        color: 0x38e8b0,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.gateRing.rotation.x = -Math.PI / 2;
    this.gateRing.position.set(gateX, 0.05, gateMidZ);
    this.root.add(this.gateRing);
  }

  private buildTownBuildings(epoch: number): void {
    void ModelRegistry.tryLoadOrFallback('house_healer', () =>
      this.createFantasyBuilding({
        width: 7.4,
        depth: 5.4,
        wallHeight: 3.6,
        roofColor: 0x2665a8,
        accentColor: 0x38bdf8,
        hasCrossSpire: true,
      }),
    ).then((obj) => {
      if (epoch !== this.mapLoadEpoch || !this.mapRoot) {
        disposeObject3D(obj);
        return;
      }
      obj.position.set(360 * WORLD_SCALE, 0, 575 * WORLD_SCALE);
      this.mapRoot.add(obj);
    });

    void ModelRegistry.tryLoadOrFallback('house_blacksmith', () =>
      this.createFantasyBuilding({
        width: 7.8,
        depth: 5.4,
        wallHeight: 3.5,
        roofColor: 0xb6392c,
        accentColor: 0xf97316,
        hasChimneyForge: true,
      }),
    ).then((obj) => {
      if (epoch !== this.mapLoadEpoch || !this.mapRoot) {
        disposeObject3D(obj);
        return;
      }
      obj.position.set(795 * WORLD_SCALE, 0, 575 * WORLD_SCALE);
      this.mapRoot.add(obj);
    });
  }

  private createFantasyBuilding(opts: {
    width: number;
    depth: number;
    wallHeight: number;
    roofColor: number;
    accentColor: number;
    hasCrossSpire?: boolean;
    hasChimneyForge?: boolean;
  }): THREE.Group {
    const g = new THREE.Group();
    const plasterMat = new THREE.MeshStandardMaterial({ color: 0xf5ebd7, roughness: 0.8 });
    const stoneBaseMat = new THREE.MeshStandardMaterial({ color: 0x8f877b, roughness: 0.88 });
    const timberMat = new THREE.MeshStandardMaterial({ color: 0x5c3820, roughness: 0.82 });
    const roofMat = new THREE.MeshStandardMaterial({ color: opts.roofColor, roughness: 0.58 });
    const windowMat = new THREE.MeshStandardMaterial({
      color: 0xffe9a3,
      emissive: 0xffb84d,
      emissiveIntensity: 0.55,
    });

    const base = new THREE.Mesh(new THREE.BoxGeometry(opts.width + 0.4, 0.7, opts.depth + 0.4), stoneBaseMat);
    base.position.y = 0.35;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    const wall = new THREE.Mesh(new THREE.BoxGeometry(opts.width, opts.wallHeight, opts.depth), plasterMat);
    wall.position.y = 0.7 + opts.wallHeight / 2;
    wall.castShadow = true;
    wall.receiveShadow = true;
    g.add(wall);

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.32, opts.wallHeight + 0.1, 0.32), timberMat);
        beam.position.set(sx * (opts.width / 2), 0.7 + opts.wallHeight / 2, sz * (opts.depth / 2));
        beam.castShadow = true;
        g.add(beam);
      }
    }

    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(Math.max(opts.width, opts.depth) * 0.76, 3.8, 4),
      roofMat,
    );
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 0.7 + opts.wallHeight + 1.85;
    roof.castShadow = true;
    g.add(roof);

    const door = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.2, 0.2), timberMat);
    door.position.set(0, 1.8, opts.depth / 2 + 0.05);
    g.add(door);

    for (const wx of [-opts.width * 0.3, opts.width * 0.3]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 0.16), windowMat);
      win.position.set(wx, 2.45, opts.depth / 2 + 0.04);
      g.add(win);
    }

    if (opts.hasCrossSpire) {
      const goldMat = new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        emissive: 0xca8a04,
        emissiveIntensity: 0.35,
        metalness: 0.5,
      });
      const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.5, 0.24), goldMat);
      vBar.position.y = 0.7 + opts.wallHeight + 4.3;
      const hBar = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.24, 0.24), goldMat);
      hBar.position.y = 0.7 + opts.wallHeight + 4.55;
      g.add(vBar, hBar);
    }

    if (opts.hasChimneyForge) {
      const chimney = new THREE.Mesh(new THREE.BoxGeometry(1.1, 3.6, 1.1), stoneBaseMat);
      chimney.position.set(opts.width * 0.32, 0.7 + opts.wallHeight + 1.2, -opts.depth * 0.2);
      chimney.castShadow = true;
      g.add(chimney);

      const anvil = new THREE.Mesh(
        new THREE.BoxGeometry(1.1, 0.75, 0.65),
        new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.65, roughness: 0.4 }),
      );
      anvil.position.set(opts.width * 0.36, 0.38, opts.depth / 2 + 1.15);
      anvil.castShadow = true;
      g.add(anvil);

      const embers = new THREE.Mesh(
        new THREE.SphereGeometry(0.45, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0xff6b2b }),
      );
      embers.position.set(-opts.width * 0.36, 0.65, opts.depth / 2 + 0.95);
      g.add(embers);
    }

    return g;
  }

  private buildCentralFountain(): void {
    const group = new THREE.Group();
    group.position.set(572 * WORLD_SCALE, 0, 1015 * WORLD_SCALE);

    const marbleMat = new THREE.MeshStandardMaterial({ color: 0xe6dfd3, roughness: 0.65 });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.28,
      roughness: 0.2,
      transparent: true,
      opacity: 0.85,
    });

    const basinOuter = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.55, 0.75, 20), marbleMat);
    basinOuter.position.y = 0.38;
    basinOuter.castShadow = true;
    basinOuter.receiveShadow = true;
    group.add(basinOuter);

    const waterPool = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 2.05, 0.15, 20), waterMat);
    waterPool.position.y = 0.72;
    group.add(waterPool);

    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.62, 2.1, 12), marbleMat);
    pillar.position.y = 1.45;
    pillar.castShadow = true;
    group.add(pillar);

    const topBowl = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 0.45, 0.45, 16), marbleMat);
    topBowl.position.y = 2.45;
    topBowl.castShadow = true;
    group.add(topBowl);

    const crystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.42, 0),
      new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.65,
        roughness: 0.15,
      }),
    );
    crystal.position.y = 3.2;
    group.add(crystal);

    const dropGeo = new THREE.SphereGeometry(0.1, 6, 6);
    const dropMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.85 });
    for (let i = 0; i < 14; i++) {
      const mesh = new THREE.Mesh(dropGeo, dropMat);
      group.add(mesh);
      this.fountainDrops.push({
        mesh,
        angle: (Math.PI * 2 * i) / 14,
        speed: 1.5 + (i % 3) * 0.22,
        phase: (i / 14) * Math.PI * 2,
      });
    }

    this.root.add(group);
  }

  private buildTorchesAndLamps(): void {
    const spots: Array<[number, number]> = [
      [430, 820],
      [720, 820],
      [970, TOWN_GATE_Y_MIN - 20],
      [970, TOWN_GATE_Y_MAX + 20],
      [2520, 795],
      [2520, 1005],
    ];

    const postMat = new THREE.MeshStandardMaterial({ color: 0x4b382a, roughness: 0.85 });
    const flameGeo = new THREE.SphereGeometry(0.24, 8, 8);
    const flameMat = new THREE.MeshBasicMaterial({ color: 0xffd166 });

    spots.forEach(([lx, ly], idx) => {
      const wx = lx * WORLD_SCALE;
      const wz = ly * WORLD_SCALE;
      const wy = getTerrainHeight(lx, ly, 'dawn_town');

      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 2.35, 8), postMat);
      post.position.set(wx, wy + 1.18, wz);
      post.castShadow = true;
      this.root.add(post);

      const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.35, 6), postMat);
      lanternCap.position.set(wx, wy + 2.62, wz);
      this.root.add(lanternCap);

      const flame = new THREE.Mesh(flameGeo, flameMat);
      flame.position.set(wx, wy + 2.34, wz);
      this.root.add(flame);

      const light = new THREE.PointLight(0xffb84d, 3.6, 13, 1.5);
      light.position.set(wx, wy + 2.55, wz);
      this.root.add(light);

      this.torches.push({ light, flame, baseIntensity: 3.6, phase: idx * 1.3 });
    });
  }

  private buildRuinsAltar(): void {
    const cx = 2780 * WORLD_SCALE;
    const cz = 880 * WORLD_SCALE;
    const cy = getTerrainHeight(2780, 880, 'dawn_town');

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(4.6, 5.2, 32),
      new THREE.MeshBasicMaterial({
        color: 0xc084fc,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(cx, cy + 0.08, cz);
    this.root.add(ring);

    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x7b808c, roughness: 0.9 });
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * 2 * i) / 6 + 0.3;
      const px = cx + Math.cos(a) * 6.5;
      const pz = cz + Math.sin(a) * 6.5;
      const py = getTerrainHeight(px / WORLD_SCALE, pz / WORLD_SCALE, 'dawn_town');
      const h = i % 2 === 0 ? 3.8 : 2.5;
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, h, 8), stoneMat);
      pillar.position.set(px, py + h / 2, pz);
      pillar.castShadow = true;
      pillar.receiveShadow = true;
      this.root.add(pillar);
    }
  }

  private buildTreesAndRocks(epoch: number): void {
    const trees: Array<{ lx: number; ly: number; scale: number; kind: 'blossom' | 'pine' | 'oak' }> = [
      { lx: 185, ly: 520, scale: 1.0, kind: 'blossom' },
      { lx: 210, ly: 1180, scale: 1.1, kind: 'blossom' },
      { lx: 890, ly: 490, scale: 0.95, kind: 'blossom' },
      { lx: 855, ly: 1240, scale: 1.05, kind: 'oak' },
      { lx: 280, ly: 1450, scale: 1.15, kind: 'oak' },
      { lx: 1360, ly: 485, scale: 1.1, kind: 'blossom' },
      { lx: 1620, ly: 645, scale: 1.15, kind: 'pine' },
      { lx: 1480, ly: 1350, scale: 1.1, kind: 'oak' },
      { lx: 1840, ly: 735, scale: 1.2, kind: 'pine' },
      { lx: 2120, ly: 420, scale: 1.25, kind: 'pine' },
      { lx: 2160, ly: 1135, scale: 1.05, kind: 'blossom' },
      { lx: 2390, ly: 605, scale: 1.2, kind: 'pine' },
      { lx: 2370, ly: 1295, scale: 1.15, kind: 'pine' },
      { lx: 1240, ly: 1480, scale: 1.15, kind: 'oak' },
      { lx: 1940, ly: 1520, scale: 1.25, kind: 'pine' },
    ];

    const pineModels = ['Tree_3_A_Color1.gltf', 'Tree_3_B_Color1.gltf', 'Tree_3_C_Color1.gltf'];
    const oakModels = ['Tree_1_A_Color1.gltf', 'Tree_1_B_Color1.gltf', 'Tree_1_C_Color1.gltf'];
    const blossomModels = ['Tree_2_A_Color1.gltf', 'Tree_2_B_Color1.gltf', 'Tree_2_C_Color1.gltf'];

    trees.forEach((t, idx) => {
      const pool = t.kind === 'pine' ? pineModels : t.kind === 'blossom' ? blossomModels : oakModels;
      const file = pool[idx % pool.length];
      this.placeEnvProp(epoch, 'dawn_town', file, t.lx, t.ly, 5.4 * t.scale, idx * 1.17);
    });

    const bushModels = ['Bush_1_A_Color1.gltf', 'Bush_1_B_Color1.gltf', 'Bush_2_A_Color1.gltf', 'Bush_3_A_Color1.gltf'];
    const bushes: Array<[number, number, number]> = [
      [1210, 680, 1.3],
      [1230, 1120, 1.4],
      [1540, 560, 1.5],
      [1680, 1260, 1.4],
      [2010, 740, 1.5],
      [2240, 1240, 1.35],
      [260, 640, 1.25],
      [260, 1080, 1.25],
    ];
    bushes.forEach(([lx, ly, h], i) => {
      this.placeEnvProp(epoch, 'dawn_town', bushModels[i % bushModels.length], lx, ly, h, i * 0.9);
    });

    const rockModels = ['Rock_1_A_Color1.gltf', 'Rock_1_B_Color1.gltf', 'Rock_1_C_Color1.gltf', 'Rock_1_D_Color1.gltf'];
    const rocks: Array<[number, number, number]> = [
      [1420, 740, 1.7],
      [1720, 1080, 2.0],
      [2080, 620, 1.85],
      [2340, 960, 2.1],
      [2600, 720, 2.3],
      [2880, 1340, 2.2],
      [3020, 820, 1.9],
    ];
    rocks.forEach(([lx, ly, h], i) => {
      this.placeEnvProp(epoch, 'dawn_town', rockModels[i % rockModels.length], lx, ly, h, i * 1.3);
    });
  }

  /** 晨光鎮與古墓星壇 KayKit 地城／市集精緻 3D 佈景（嚴格避開出生點、NPC、傳送陣與礦脈） */
  private decorateDawnTownEnv(epoch: number): void {
    // 城門兩側衛兵戰旗與石柱
    this.placeEnvProp(epoch, 'dawn_town', 'banner_blue.gltf', 980, 725, 3.6, -Math.PI / 2);
    this.placeEnvProp(epoch, 'dawn_town', 'banner_blue.gltf', 980, 1075, 3.6, -Math.PI / 2);
    this.placeEnvProp(epoch, 'dawn_town', 'banner_shield_yellow.gltf', 1085, 725, 3.6, Math.PI / 2);
    this.placeEnvProp(epoch, 'dawn_town', 'banner_shield_yellow.gltf', 1085, 1075, 3.6, Math.PI / 2);

    // 鎮內廣場市集裝飾：長桌、疊放木箱、燭台與紅藍旗幟
    this.placeEnvProp(epoch, 'dawn_town', 'table_long_decorated_A.gltf', 300, 815, 1.45, Math.PI / 2);
    this.placeEnvProp(epoch, 'dawn_town', 'box_stacked.gltf', 815, 680, 1.85, 0.35);
    this.placeEnvProp(epoch, 'dawn_town', 'box_small_decorated.gltf', 340, 690, 1.1, -0.4);
    this.placeEnvProp(epoch, 'dawn_town', 'candle_thin_lit.gltf', 300, 815, 1.05, 0, 1.15);
    this.placeEnvProp(epoch, 'dawn_town', 'banner_patternA_red.gltf', 495, 625, 3.3, 0);
    this.placeEnvProp(epoch, 'dawn_town', 'banner_patternA_red.gltf', 655, 625, 3.3, 0);
    this.placeEnvProp(epoch, 'dawn_town', 'pillar.gltf', 280, 610, 4.2, 0);
    this.placeEnvProp(epoch, 'dawn_town', 'pillar.gltf', 910, 610, 4.2, 0);
    this.placeEnvProp(epoch, 'dawn_town', 'wall_gated.gltf', 165, 900, 4.4, Math.PI / 2);

    // 古墓東壇：殘破古牆、石柱與枯木
    this.placeEnvProp(epoch, 'dawn_town', 'pillar.gltf', 2560, 620, 4.8, 0.2);
    this.placeEnvProp(epoch, 'dawn_town', 'pillar.gltf', 2560, 1180, 4.8, -0.2);
    this.placeEnvProp(epoch, 'dawn_town', 'wall_cracked.gltf', 2680, 520, 4.0, 0.15);
    this.placeEnvProp(epoch, 'dawn_town', 'wall_cracked.gltf', 2680, 1280, 4.0, -0.15);
    this.placeEnvProp(epoch, 'dawn_town', 'Tree_Bare_1_A_Color1.gltf', 2740, 620, 5.2, 0.8);
    this.placeEnvProp(epoch, 'dawn_town', 'Tree_Bare_1_B_Color1.gltf', 2980, 1220, 5.4, 2.1);
  }

  private buildTownMarketProps(): void {
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x7c4a21, roughness: 0.85 });
    const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x4e2d14, roughness: 0.85 });
    const redAwningMat = new THREE.MeshStandardMaterial({ color: 0xc8322a, roughness: 0.68 });
    const creamAwningMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.7 });

    const stall = new THREE.Group();
    stall.position.set(572 * WORLD_SCALE, 0, 680 * WORLD_SCALE);
    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.95, 1.25), woodMat);
    counter.position.y = 0.48;
    counter.castShadow = true;
    counter.receiveShadow = true;
    stall.add(counter);

    const postGeo = new THREE.CylinderGeometry(0.08, 0.09, 2.5, 6);
    for (const px of [-1.55, 1.55]) {
      for (const pz of [-0.52, 0.52]) {
        const post = new THREE.Mesh(postGeo, darkWoodMat);
        post.position.set(px, 1.25, pz);
        post.castShadow = true;
        stall.add(post);
      }
    }

    const stripGeo = new THREE.BoxGeometry(0.72, 0.14, 1.85);
    for (let i = 0; i < 5; i++) {
      const strip = new THREE.Mesh(stripGeo, i % 2 === 0 ? redAwningMat : creamAwningMat);
      strip.position.set(-1.44 + i * 0.72, 2.52, 0.08);
      strip.rotation.x = 0.22;
      strip.castShadow = true;
      stall.add(strip);
    }

    const potGeo = new THREE.CylinderGeometry(0.1, 0.14, 0.34, 8);
    const redPotMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0x991b1b, emissiveIntensity: 0.4 });
    const bluePotMat = new THREE.MeshStandardMaterial({ color: 0x3b82f6, emissive: 0x1d4ed8, emissiveIntensity: 0.4 });
    for (let i = 0; i < 3; i++) {
      const rp = new THREE.Mesh(potGeo, redPotMat);
      rp.position.set(-1.1 + i * 0.32, 1.12, 0.12);
      stall.add(rp);
      const bp = new THREE.Mesh(potGeo, bluePotMat);
      bp.position.set(0.45 + i * 0.32, 1.12, 0.12);
      stall.add(bp);
    }
    this.root.add(stall);

    const barrelGeo = new THREE.CylinderGeometry(0.36, 0.34, 0.85, 10);
    for (const [lx, ly] of [
      [330, 725],
      [350, 745],
      [815, 720],
      [840, 738],
      [642, 695],
    ]) {
      const barrel = new THREE.Mesh(barrelGeo, woodMat);
      barrel.position.set(lx * WORLD_SCALE, 0.42, ly * WORLD_SCALE);
      barrel.castShadow = true;
      barrel.receiveShadow = true;
      this.root.add(barrel);
    }

    const crateGeo = new THREE.BoxGeometry(0.75, 0.72, 0.75);
    for (const [lx, ly] of [
      [500, 695],
      [855, 710],
      [485, 1085],
    ]) {
      const crate = new THREE.Mesh(crateGeo, darkWoodMat);
      crate.position.set(lx * WORLD_SCALE, 0.36, ly * WORLD_SCALE);
      crate.rotation.y = 0.25;
      crate.castShadow = true;
      crate.receiveShadow = true;
      this.root.add(crate);
    }

    const planterMat = new THREE.MeshStandardMaterial({ color: 0xa16207, roughness: 0.85 });
    const flowerGeo = new THREE.DodecahedronGeometry(0.22, 0);
    const flowerMats = [0xf472b6, 0xfacc15, 0x60a5fa, 0xfb7185].map(
      (col) => new THREE.MeshStandardMaterial({ color: col, roughness: 0.7 }),
    );
    for (const [lx, ly] of [
      [420, 995],
      [725, 995],
    ]) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.42, 1.05), planterMat);
      box.position.set(lx * WORLD_SCALE, 0.21, ly * WORLD_SCALE);
      box.castShadow = true;
      this.root.add(box);
      for (let i = 0; i < 6; i++) {
        const fl = new THREE.Mesh(flowerGeo, flowerMats[i % flowerMats.length]);
        fl.position.set(lx * WORLD_SCALE - 0.75 + i * 0.3, 0.56, ly * WORLD_SCALE + (i % 2 === 0 ? 0.16 : -0.16));
        this.root.add(fl);
      }
    }

    const board = new THREE.Group();
    board.position.set(492 * WORLD_SCALE, 0, 815 * WORLD_SCALE);
    const legL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.9, 0.14), darkWoodMat);
    legL.position.set(-0.68, 0.95, 0);
    const legR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.9, 0.14), darkWoodMat);
    legR.position.set(0.68, 0.95, 0);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(1.55, 1.05, 0.12), woodMat);
    panel.position.set(0, 1.38, 0);
    panel.castShadow = true;
    const notice1 = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.48, 0.14), creamAwningMat);
    notice1.position.set(-0.34, 1.4, 0.02);
    const notice2 = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.44, 0.14), creamAwningMat);
    notice2.position.set(0.28, 1.35, 0.02);
    board.add(legL, legR, panel, notice1, notice2);
    this.root.add(board);
  }

  private buildAmbientPetals(): void {
    const geo = new THREE.PlaneGeometry(0.24, 0.14);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffd1e0,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
    });
    for (let i = 0; i < 36; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      const bx = (150 + Math.random() * 1900) * WORLD_SCALE;
      const bz = (350 + Math.random() * 1100) * WORLD_SCALE;
      mesh.position.set(bx, 1.5 + Math.random() * 4.5, bz);
      this.root.add(mesh);
      this.ambientParticles.push({
        mesh,
        baseX: bx,
        baseZ: bz,
        phase: Math.random() * Math.PI * 2,
        speed: 0.65 + Math.random() * 0.55,
        mode: 'petal',
      });
    }
  }

  // ==================== MAP 2: 霜風雪原 (Lv.10–20) ====================

  private buildFrostPlainsMap(): void {
    // 1. 白雪地形＋中央冰封湖底色
    const geo = new THREE.PlaneGeometry(WORLD_3D_WIDTH, WORLD_3D_DEPTH, 128, 72);
    geo.rotateX(-Math.PI / 2);
    geo.translate(WORLD_3D_WIDTH / 2, 0, WORLD_3D_DEPTH / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i);
      const wz = pos.getZ(i);
      const lx = wx / WORLD_SCALE;
      const ly = wz / WORLD_SCALE;
      const h = getTerrainHeight(lx, ly, 'frost_plains');
      pos.setY(i, h);

      const lakeD = Math.hypot((lx - 1650) / 420, (ly - 900) / 310);
      const altarDist = Math.hypot(lx - 2740, ly - 900);
      if (lakeD < 0.94) {
        c.setHex(0x8fd6f7);
      } else if (altarDist < 240) {
        c.setHex(0xbadbf2);
      } else if (lx <= 560) {
        c.setHex(0xddecf7);
      } else {
        const tone = 0.94 + Math.sin(wx * 0.25 + wz * 0.22) * 0.05;
        c.setRGB(0.86 * tone, 0.93 * tone, 0.99 * tone);
      }
      colors[i * 3] = Math.min(1, c.r);
      colors[i * 3 + 1] = Math.min(1, c.g);
      colors[i * 3 + 2] = Math.min(1, c.b);
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const terrain = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: this.createTerrainDetailTexture('frost'),
        roughness: 0.78,
        metalness: 0.06,
      }),
    );
    terrain.receiveShadow = true;
    this.root.add(terrain);

    // 2. 鏡面反光冰封湖面
    const lake = new THREE.Mesh(
      new THREE.CylinderGeometry(14.5, 14.5, 0.14, 36),
      new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        emissive: 0x0284c7,
        emissiveIntensity: 0.18,
        roughness: 0.12,
        metalness: 0.35,
        transparent: true,
        opacity: 0.84,
      }),
    );
    lake.scale.set(1.12, 1, 0.82);
    lake.position.set(1650 * WORLD_SCALE, 0.08, 900 * WORLD_SCALE);
    lake.receiveShadow = true;
    this.root.add(lake);

    // 3. 西側安全營地帳篷、營火與安全區邊界標誌
    const campRing = new THREE.Mesh(
      new THREE.RingGeometry(4.2, 4.8, 36),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.4,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    campRing.rotation.x = -Math.PI / 2;
    campRing.position.set(320 * WORLD_SCALE, 0.19, 900 * WORLD_SCALE);
    this.root.add(campRing);

    const tentMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.72 });
    const tentTrimMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.8 });
    for (const [tx, ty] of [
      [340, 720],
      [360, 1080],
    ]) {
      const tent = new THREE.Mesh(new THREE.ConeGeometry(2.3, 2.8, 5), tentMat);
      tent.position.set(tx * WORLD_SCALE, 1.55, ty * WORLD_SCALE);
      tent.castShadow = true;
      this.root.add(tent);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(1.1, 1.1, 5), tentTrimMat);
      cap.position.set(tx * WORLD_SCALE, 2.55, ty * WORLD_SCALE);
      this.root.add(cap);
    }

    // 營地暖火點光源
    const fireSpots: Array<[number, number]> = [
      [410, 900],
      [2500, 740],
      [2500, 1060],
    ];
    const logMat = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.9 });
    const flameGeo = new THREE.ConeGeometry(0.45, 0.9, 6);
    const flameMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
    fireSpots.forEach(([lx, ly], idx) => {
      const wx = lx * WORLD_SCALE;
      const wz = ly * WORLD_SCALE;
      const wy = getTerrainHeight(lx, ly, 'frost_plains');
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.8, 0.3, 8), logMat);
      base.position.set(wx, wy + 0.15, wz);
      this.root.add(base);
      const flame = new THREE.Mesh(flameGeo, flameMat);
      flame.position.set(wx, wy + 0.65, wz);
      this.root.add(flame);
      const light = new THREE.PointLight(0xffb74d, 4.2, 16, 1.4);
      light.position.set(wx, wy + 1.4, wz);
      this.root.add(light);
      this.torches.push({ light, flame, baseIntensity: 4.2, phase: idx * 1.6 });
    });

    // 4. 冰晶松樹林
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.36, 1.9, 6);
    const cone1Geo = new THREE.ConeGeometry(1.8, 2.6, 7);
    const cone2Geo = new THREE.ConeGeometry(1.3, 2.2, 7);
    const snowCapGeo = new THREE.ConeGeometry(0.85, 1.15, 7);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.9 });
    const icePineMat = new THREE.MeshStandardMaterial({ color: 0x1e6091, roughness: 0.72 });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.65 });

    const pineSpots: Array<[number, number, number]> = [
      [180, 500, 1.15],
      [220, 1320, 1.2],
      [680, 420, 1.25],
      [760, 1440, 1.1],
      [1050, 560, 1.2],
      [1140, 1260, 1.15],
      [1480, 380, 1.3],
      [1720, 1460, 1.2],
      [2060, 500, 1.25],
      [2120, 1360, 1.15],
      [2420, 460, 1.2],
      [2460, 1380, 1.25],
      [2980, 520, 1.15],
      [2960, 1280, 1.2],
    ];
    for (const [lx, ly, sc] of pineSpots) {
      const g = new THREE.Group();
      const wy = getTerrainHeight(lx, ly, 'frost_plains');
      g.position.set(lx * WORLD_SCALE, wy - 0.08, ly * WORLD_SCALE);
      g.scale.setScalar(sc);
      const tr = new THREE.Mesh(trunkGeo, trunkMat);
      tr.position.y = 0.95;
      tr.castShadow = true;
      const c1 = new THREE.Mesh(cone1Geo, icePineMat);
      c1.position.y = 2.6;
      c1.castShadow = true;
      const c2 = new THREE.Mesh(cone2Geo, icePineMat);
      c2.position.y = 4.0;
      c2.castShadow = true;
      const cap = new THREE.Mesh(snowCapGeo, snowMat);
      cap.position.y = 4.7;
      g.add(tr, c1, c2, cap);
      this.root.add(g);
    }

    // 5. 東側寒冰魔龍冰晶祭壇與巨型冰柱群
    const iceCrystalMat = new THREE.MeshStandardMaterial({
      color: 0xbae6fd,
      emissive: 0x0284c7,
      emissiveIntensity: 0.42,
      roughness: 0.16,
      metalness: 0.25,
    });
    const ax = 2740 * WORLD_SCALE;
    const az = 900 * WORLD_SCALE;
    const ay = getTerrainHeight(2740, 900, 'frost_plains');
    const dragonRing = new THREE.Mesh(
      new THREE.RingGeometry(5.6, 6.4, 36),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.52,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    dragonRing.rotation.x = -Math.PI / 2;
    dragonRing.position.set(ax, ay + 0.1, az);
    this.root.add(dragonRing);

    const spireGeo = new THREE.OctahedronGeometry(0.95, 0);
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8;
      const px = ax + Math.cos(a) * 8.2;
      const pz = az + Math.sin(a) * 8.2;
      const py = getTerrainHeight(px / WORLD_SCALE, pz / WORLD_SCALE, 'frost_plains');
      const spire = new THREE.Mesh(spireGeo, iceCrystalMat);
      spire.scale.set(0.85, 2.8 + (i % 2) * 1.1, 0.85);
      spire.position.set(px, py + 1.8, pz);
      spire.rotation.y = a;
      spire.castShadow = true;
      this.root.add(spire);
    }

    // 6. 空中飄雪粒子
    const snowGeo = new THREE.OctahedronGeometry(0.13, 0);
    const snowPartMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc, transparent: true, opacity: 0.88 });
    for (let i = 0; i < 64; i++) {
      const mesh = new THREE.Mesh(snowGeo, snowPartMat);
      const bx = (80 + Math.random() * 3040) * WORLD_SCALE;
      const bz = (80 + Math.random() * 1640) * WORLD_SCALE;
      mesh.position.set(bx, 1 + Math.random() * 9, bz);
      this.root.add(mesh);
      this.ambientParticles.push({
        mesh,
        baseX: bx,
        baseZ: bz,
        phase: Math.random() * Math.PI * 2,
        speed: 0.9 + Math.random() * 0.7,
        mode: 'snow',
      });
    }

    // 7. KayKit 針葉松林、冰原巨岩、營地戰旗與古蹟石柱
    const epoch = this.mapLoadEpoch;
    const frostTrees: Array<[number, number, string, number]> = [
      [680, 420, 'Tree_4_A_Color1.gltf', 5.8],
      [960, 1340, 'Tree_4_B_Color1.gltf', 6.1],
      [1260, 440, 'Tree_3_A_Color1.gltf', 5.6],
      [1520, 1280, 'Tree_4_C_Color1.gltf', 6.0],
      [1880, 430, 'Tree_3_B_Color1.gltf', 5.9],
      [2120, 1340, 'Tree_4_A_Color1.gltf', 6.2],
      [2440, 460, 'Tree_Bare_2_A_Color1.gltf', 5.5],
      [2560, 1360, 'Tree_Bare_2_B_Color1.gltf', 5.4],
    ];
    frostTrees.forEach(([lx, ly, file, h], i) => {
      this.placeEnvProp(epoch, 'frost_plains', file, lx, ly, h, i * 1.05);
    });

    const frostRocks: Array<[number, number, string, number]> = [
      [740, 960, 'Rock_2_A_Color1.gltf', 2.2],
      [1120, 620, 'Rock_2_B_Color1.gltf', 2.5],
      [1640, 1020, 'Rock_2_C_Color1.gltf', 2.3],
      [2260, 740, 'Rock_3_A_Color1.gltf', 2.6],
      [2480, 1120, 'Rock_3_B_Color1.gltf', 2.4],
    ];
    frostRocks.forEach(([lx, ly, file, h], i) => {
      this.placeEnvProp(epoch, 'frost_plains', file, lx, ly, h, i * 1.4);
    });

    // 雪原營地旗幟與物資箱 + 寒冰龍巢石柱
    this.placeEnvProp(epoch, 'frost_plains', 'banner_blue.gltf', 460, 760, 3.6, Math.PI / 2);
    this.placeEnvProp(epoch, 'frost_plains', 'banner_thin_white.gltf', 460, 1040, 3.6, Math.PI / 2);
    this.placeEnvProp(epoch, 'frost_plains', 'box_stacked.gltf', 240, 760, 1.8, 0.3);
    this.placeEnvProp(epoch, 'frost_plains', 'pillar.gltf', 2520, 700, 4.8, 0);
    this.placeEnvProp(epoch, 'frost_plains', 'pillar.gltf', 2520, 1100, 4.8, 0);
    this.placeEnvProp(epoch, 'frost_plains', 'wall_cracked.gltf', 2620, 560, 4.0, 0.25);
  }

  // ==================== MAP 3: 熔岩深淵 (Lv.20–35) ====================

  private buildMoltenAbyssMap(): void {
    // 1. 黑曜石暗岩地形＋發光岩漿裂縫紋理頂點色
    const geo = new THREE.PlaneGeometry(WORLD_3D_WIDTH, WORLD_3D_DEPTH, 128, 72);
    geo.rotateX(-Math.PI / 2);
    geo.translate(WORLD_3D_WIDTH / 2, 0, WORLD_3D_DEPTH / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i);
      const wz = pos.getZ(i);
      const lx = wx / WORLD_SCALE;
      const ly = wz / WORLD_SCALE;
      const h = getTerrainHeight(lx, ly, 'molten_abyss');
      pos.setY(i, h);

      const calderaDist = Math.hypot(lx - 2760, ly - 900);
      const crackWave = Math.abs(Math.sin(wx * 0.24 + Math.cos(wz * 0.19) * 1.4));
      if (lx <= 540) {
        c.setHex(0x3a2e33);
      } else if (calderaDist < 260) {
        c.setHex(calderaDist > 205 ? 0x9a2c15 : 0x3b1e21);
      } else if (crackWave < 0.08 && Math.abs(ly - 900) > 110) {
        // 發光熔岩裂隙
        c.setHex(0xf97316);
      } else {
        const shade = 0.85 + Math.min(0.3, h * 0.1);
        c.setRGB(0.22 * shade, 0.14 * shade, 0.15 * shade);
      }
      colors[i * 3] = Math.min(1, c.r);
      colors[i * 3 + 1] = Math.min(1, c.g);
      colors[i * 3 + 2] = Math.min(1, c.b);
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const terrain = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: this.createTerrainDetailTexture('molten'),
        roughness: 0.88,
        metalness: 0.12,
      }),
    );
    terrain.receiveShadow = true;
    this.root.add(terrain);

    // 2. 發光岩漿池（北／南兩座大型熔岩池）
    const lavaMat = new THREE.MeshStandardMaterial({
      color: 0xff5a1f,
      emissive: 0xea580c,
      emissiveIntensity: 1.15,
      roughness: 0.25,
    });
    const lavaSpots: Array<[number, number, number, number]> = [
      [1520, 440, 10, 6.5],
      [1720, 1380, 11, 6.8],
      [2340, 460, 8.5, 5.5],
      [2380, 1380, 9, 5.8],
    ];
    for (const [lx, ly, rx, rz] of lavaSpots) {
      const pool = new THREE.Mesh(new THREE.CylinderGeometry(rx, rx * 1.05, 0.22, 24), lavaMat);
      pool.scale.set(1, 1, rz / rx);
      pool.position.set(lx * WORLD_SCALE, 0.34, ly * WORLD_SCALE);
      this.root.add(pool);
      this.lavaPlanes.push(pool);
    }

    // 3. 西側黑曜石庇護安全石環
    const shelterRing = new THREE.Mesh(
      new THREE.RingGeometry(4.4, 5.1, 36),
      new THREE.MeshBasicMaterial({
        color: 0xfb923c,
        transparent: true,
        opacity: 0.48,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    shelterRing.rotation.x = -Math.PI / 2;
    shelterRing.position.set(320 * WORLD_SCALE, 0.4, 900 * WORLD_SCALE);
    this.root.add(shelterRing);

    // 4. 熔岩火盆與點光源
    const brazierSpots: Array<[number, number]> = [
      [420, 760],
      [420, 1040],
      [1520, 600],
      [1720, 1200],
      [2480, 720],
      [2480, 1080],
    ];
    const obsidianMat = new THREE.MeshStandardMaterial({ color: 0x1e1b24, roughness: 0.72, metalness: 0.35 });
    const emberMat = new THREE.MeshBasicMaterial({ color: 0xff6b2b });
    const emberGeo = new THREE.SphereGeometry(0.45, 8, 8);
    brazierSpots.forEach(([lx, ly], idx) => {
      const wx = lx * WORLD_SCALE;
      const wz = ly * WORLD_SCALE;
      const wy = getTerrainHeight(lx, ly, 'molten_abyss');
      const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.45, 1.35, 6), obsidianMat);
      stand.position.set(wx, wy + 0.68, wz);
      stand.castShadow = true;
      this.root.add(stand);
      const flame = new THREE.Mesh(emberGeo, emberMat);
      flame.position.set(wx, wy + 1.55, wz);
      this.root.add(flame);
      const light = new THREE.PointLight(0xff5a1f, 5.2, 20, 1.35);
      light.position.set(wx, wy + 2.1, wz);
      this.root.add(light);
      this.torches.push({ light, flame, baseIntensity: 5.2, phase: idx * 1.4 });
    });

    // 5. 黑曜石尖柱與深淵炎龍火山祭壇
    const spireGeo = new THREE.ConeGeometry(1.15, 5.4, 6);
    const spireSpots: Array<[number, number, number]> = [
      [680, 420, 1.2],
      [740, 1400, 1.1],
      [1120, 520, 1.35],
      [1180, 1320, 1.25],
      [1940, 460, 1.4],
      [1980, 1380, 1.3],
      [2980, 500, 1.45],
      [2960, 1320, 1.35],
    ];
    for (const [lx, ly, sc] of spireSpots) {
      const wy = getTerrainHeight(lx, ly, 'molten_abyss');
      const sp = new THREE.Mesh(spireGeo, obsidianMat);
      sp.position.set(lx * WORLD_SCALE, wy + 2.4 * sc, ly * WORLD_SCALE);
      sp.scale.setScalar(sc);
      sp.rotation.set(0.08, lx * 0.02, -0.06);
      sp.castShadow = true;
      this.root.add(sp);
    }

    // 東側深淵炎龍龍巢祭壇
    const ax = 2760 * WORLD_SCALE;
    const az = 900 * WORLD_SCALE;
    const ay = getTerrainHeight(2760, 900, 'molten_abyss');
    const calderaRing = new THREE.Mesh(
      new THREE.RingGeometry(6.2, 7.2, 40),
      new THREE.MeshBasicMaterial({
        color: 0xf97316,
        transparent: true,
        opacity: 0.62,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    calderaRing.rotation.x = -Math.PI / 2;
    calderaRing.position.set(ax, ay + 0.12, az);
    this.root.add(calderaRing);

    const hornGeo = new THREE.ConeGeometry(0.95, 4.8, 5);
    const lavaAccentMat = new THREE.MeshStandardMaterial({
      color: 0x3b1315,
      emissive: 0xdc2626,
      emissiveIntensity: 0.55,
      roughness: 0.55,
    });
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8;
      const px = ax + Math.cos(a) * 9.0;
      const pz = az + Math.sin(a) * 9.0;
      const py = getTerrainHeight(px / WORLD_SCALE, pz / WORLD_SCALE, 'molten_abyss');
      const horn = new THREE.Mesh(hornGeo, lavaAccentMat);
      horn.position.set(px, py + 2.2, pz);
      horn.rotation.set(Math.sin(a) * 0.28, a, -Math.cos(a) * 0.28);
      horn.castShadow = true;
      this.root.add(horn);
    }

    // 6. 上升火星粒子
    const sparkGeo = new THREE.OctahedronGeometry(0.11, 0);
    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xfb923c, transparent: true, opacity: 0.92 });
    for (let i = 0; i < 64; i++) {
      const mesh = new THREE.Mesh(sparkGeo, sparkMat);
      const bx = (120 + Math.random() * 2960) * WORLD_SCALE;
      const bz = (120 + Math.random() * 1560) * WORLD_SCALE;
      mesh.position.set(bx, 0.5 + Math.random() * 7.5, bz);
      this.root.add(mesh);
      this.ambientParticles.push({
        mesh,
        baseX: bx,
        baseZ: bz,
        phase: Math.random() * Math.PI * 2,
        speed: 1.0 + Math.random() * 0.9,
        mode: 'ember',
      });
    }

    // 7. KayKit 深淵暗岩、焦枯巨木、殘破地城石牆與赤紅戰旗
    const epoch = this.mapLoadEpoch;
    const moltenProps: Array<[number, number, string, number, number]> = [
      [440, 740, 'banner_patternA_red.gltf', 3.7, Math.PI / 2],
      [440, 1060, 'banner_patternA_red.gltf', 3.7, Math.PI / 2],
      [780, 520, 'Tree_Bare_1_A_Color1.gltf', 5.2, 0.4],
      [1180, 1340, 'Tree_Bare_2_A_Color1.gltf', 5.6, 1.7],
      [1620, 480, 'Tree_Bare_1_B_Color1.gltf', 5.4, 2.3],
      [2160, 1340, 'Tree_Bare_2_B_Color1.gltf', 5.5, 0.9],
      [920, 780, 'Rock_3_A_Color1.gltf', 2.6, 0.6],
      [1460, 1140, 'Rock_3_B_Color1.gltf', 2.8, 1.9],
      [1940, 680, 'Rock_3_C_Color1.gltf', 2.7, 2.5],
      [2340, 1040, 'Rock_3_A_Color1.gltf', 2.9, 0.2],
      [1340, 620, 'pillar.gltf', 5.0, 0],
      [1340, 1180, 'pillar.gltf', 5.0, 0],
      [2040, 520, 'wall_cracked.gltf', 4.2, 0.2],
      [2040, 1280, 'wall_cracked.gltf', 4.2, -0.2],
      [2460, 640, 'wall_crossing.gltf', 4.4, 0.4],
      [2460, 1160, 'table_long_broken.gltf', 1.6, -0.3],
    ];
    for (const [lx, ly, file, h, rot] of moltenProps) {
      this.placeEnvProp(epoch, 'molten_abyss', file, lx, ly, h, rot);
    }
  }

  // ==================== 地圖 4：無盡魔塔（1–50 層圓形 3D 古代遺跡擂台） ====================

  private buildEndlessTowerMap(): void {
    const cx = TOWER_ARENA_CENTER.x * WORLD_SCALE;
    const cz = TOWER_ARENA_CENTER.y * WORLD_SCALE;
    const radius3d = TOWER_ARENA_RADIUS * WORLD_SCALE;

    // 虛空底盤
    const voidFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(160, 160),
      new THREE.MeshBasicMaterial({ color: 0x0b0618 }),
    );
    voidFloor.rotation.x = -Math.PI / 2;
    voidFloor.position.set(cx, -2.5, cz);
    this.root.add(voidFloor);

    // 圓形石造遺跡擂台主體
    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0x3b3355,
      roughness: 0.85,
      metalness: 0.14,
    });
    const arenaDisk = new THREE.Mesh(
      new THREE.CylinderGeometry(radius3d + 0.8, radius3d + 1.8, 1.4, 48),
      stoneMat,
    );
    arenaDisk.position.set(cx, -0.5, cz);
    arenaDisk.receiveShadow = true;
    this.root.add(arenaDisk);

    // 內圈石板紋路與外圍石欄邊緣
    const innerPlatform = new THREE.Mesh(
      new THREE.CylinderGeometry(radius3d * 0.62, radius3d * 0.64, 0.08, 36),
      new THREE.MeshStandardMaterial({ color: 0x4c406e, roughness: 0.8, metalness: 0.18 }),
    );
    innerPlatform.position.set(cx, 0.21, cz);
    innerPlatform.receiveShadow = true;
    this.root.add(innerPlatform);

    // 發光紫色魔塔符文陣（旋轉）
    const runeGeo = new THREE.RingGeometry(radius3d * 0.48, radius3d * 0.54, 48);
    runeGeo.rotateX(-Math.PI / 2);
    this.gateRing = new THREE.Mesh(
      runeGeo,
      new THREE.MeshBasicMaterial({
        color: 0xa855f7,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.gateRing.position.set(cx, 0.27, cz);
    this.root.add(this.gateRing);

    const outerRimGeo = new THREE.RingGeometry(radius3d - 0.35, radius3d + 0.15, 48);
    outerRimGeo.rotateX(-Math.PI / 2);
    const outerRim = new THREE.Mesh(
      outerRimGeo,
      new THREE.MeshBasicMaterial({
        color: 0xc084fc,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    outerRim.position.set(cx, 0.26, cz);
    this.root.add(outerRim);

    // 環繞擂台的 12 根古代石柱與紫焰火盆
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x524773,
      roughness: 0.82,
      metalness: 0.15,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      metalness: 0.65,
      roughness: 0.3,
    });
    const flameMat = new THREE.MeshBasicMaterial({ color: 0xc084fc });
    const pillarCount = 12;

    for (let i = 0; i < pillarCount; i++) {
      const ang = (i / pillarCount) * Math.PI * 2;
      const px = cx + Math.cos(ang) * (radius3d + 0.9);
      const pz = cz + Math.sin(ang) * (radius3d + 0.9);
      const h = i % 2 === 0 ? 5.6 : 4.2;

      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.72, h, 8), pillarMat);
      pillar.position.set(px, 0.2 + h * 0.5, pz);
      pillar.castShadow = true;
      pillar.receiveShadow = true;
      this.root.add(pillar);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.32, 1.5), trimMat);
      cap.position.set(px, 0.2 + h + 0.16, pz);
      this.root.add(cap);

      // 每隔 2 根配置一座動態紫焰火盆與點光源（控制光源數為 6 兼顧手機效能）
      if (i % 2 === 0) {
        const flame = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), flameMat);
        flame.position.set(px, 0.2 + h + 0.72, pz);
        this.root.add(flame);

        const light = new THREE.PointLight(0xa855f7, 2.2, 22, 1.6);
        light.position.set(px, 0.2 + h + 1.0, pz);
        this.root.add(light);

        this.torches.push({
          light,
          flame,
          baseIntensity: 1.4,
          phase: i * 1.1,
        });
      }
    }

    // 環繞擂台外緣配置 KayKit 地城石柱、殘牆與戰旗（位於安全戰鬥圈外側，不遮擋走位）
    const epoch = this.mapLoadEpoch;
    const outerProps = 12;
    for (let i = 0; i < outerProps; i++) {
      const ang = ((i + 0.5) / outerProps) * Math.PI * 2;
      const distLogic = TOWER_ARENA_RADIUS + 46;
      const lx = TOWER_ARENA_CENTER.x + Math.cos(ang) * distLogic;
      const ly = TOWER_ARENA_CENTER.y + Math.sin(ang) * distLogic;
      const faceCenter = Math.atan2(TOWER_ARENA_CENTER.x - lx, TOWER_ARENA_CENTER.y - ly);

      const file =
        i % 4 === 0
          ? 'wall_gated.gltf'
          : i % 4 === 2
            ? 'wall_cracked.gltf'
            : i % 2 === 1
              ? 'banner_patternA_red.gltf'
              : 'pillar.gltf';
      const h = file.startsWith('banner') ? 4.0 : 4.8;
      this.placeEnvProp(epoch, 'endless_tower', file, lx, ly, h, faceCenter, 0.15);
    }

    // 浮空魔塔紫色能量粒子（上升效果）
    const sparkGeo = new THREE.OctahedronGeometry(0.14, 0);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xd8b4fe,
      transparent: true,
      opacity: 0.75,
    });
    for (let i = 0; i < 36; i++) {
      const ang = Math.random() * Math.PI * 2;
      const r = Math.random() * (radius3d + 1.5);
      const bx = cx + Math.cos(ang) * r;
      const bz = cz + Math.sin(ang) * r;
      const mesh = new THREE.Mesh(sparkGeo, sparkMat);
      mesh.position.set(bx, 0.5 + Math.random() * 7, bz);
      this.root.add(mesh);
      this.ambientParticles.push({
        mesh,
        baseX: bx,
        baseZ: bz,
        phase: Math.random() * Math.PI * 2,
        speed: 0.75 + Math.random() * 0.85,
        mode: 'ember',
      });
    }
  }

  // ==================== 每幀更新 ====================

  update(deltaMs: number, focusX: number, focusZ: number): void {
    const dt = deltaMs / 1000;
    this.elapsed += dt;

    // 光影與霧效平滑過渡
    const lerpRate = Math.min(1, dt * 2.4);
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.lerp(this.targetSky, lerpRate);
    }
    this.fogRef.color.lerp(this.targetFog, lerpRate);
    this.fogRef.density += (this.targetFogDensity - this.fogRef.density) * lerpRate;
    this.sunLight.color.lerp(this.targetSun, lerpRate);
    this.sunLight.intensity += (this.targetSunIntensity - this.sunLight.intensity) * lerpRate;
    this.hemiLight.color.lerp(this.targetHemiSky, lerpRate);
    this.hemiLight.groundColor.lerp(this.targetHemiGround, lerpRate);
    this.hemiLight.intensity += (this.targetHemiIntensity - this.hemiLight.intensity) * lerpRate;
    this.ambientLight.intensity += (this.targetAmbientIntensity - this.ambientLight.intensity) * lerpRate;

    // 太陽光陰影視錐跟隨玩家
    this.sunLight.target.position.set(focusX, 0, focusZ);
    this.sunLight.position.set(focusX + 22, 42, focusZ + 26);

    // 火把／營火／熔岩火盆脈動
    for (const t of this.torches) {
      const flicker = Math.sin(this.elapsed * 9.5 + t.phase) * 0.35 + Math.cos(this.elapsed * 15 + t.phase) * 0.18;
      t.light.intensity = t.baseIntensity * this.targetTorchBoost + flicker;
      t.flame.scale.setScalar(1 + flicker * 0.12);
    }

    // 熔岩池脈動發光
    if (this.lavaPlanes.length > 0) {
      const pulse = 1.05 + Math.sin(this.elapsed * 2.6) * 0.22;
      const mat = this.lavaPlanes[0].material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = pulse;
    }

    // 噴水池水珠（dawn_town）
    for (const d of this.fountainDrops) {
      const cycle = ((this.elapsed * d.speed + d.phase) % 1 + 1) % 1;
      const r = 0.25 + cycle * 1.55;
      const y = 2.65 + Math.sin(cycle * Math.PI) * 1.25 - cycle * 1.85;
      d.mesh.position.set(Math.cos(d.angle) * r, Math.max(0.76, y), Math.sin(d.angle) * r);
    }

    if (this.gateRing) {
      this.gateRing.rotation.z = this.elapsed * 0.45;
      const pulse = 1 + Math.sin(this.elapsed * 2.5) * 0.04;
      this.gateRing.scale.set(pulse, pulse, 1);
    }

    // 主題天氣粒子（花瓣／飄雪／上升火星）
    for (const p of this.ambientParticles) {
      const t = this.elapsed * p.speed + p.phase;
      if (p.mode === 'petal') {
        p.mesh.position.x = p.baseX + Math.sin(t) * 1.4;
        p.mesh.position.z = p.baseZ + Math.cos(t * 0.7) * 1.1;
        p.mesh.position.y = 0.6 + (5.2 - ((t * 0.55) % 5.2));
        p.mesh.rotation.set(t * 1.2, t * 0.8, t * 1.5);
      } else if (p.mode === 'snow') {
        p.mesh.position.x = p.baseX + Math.sin(t * 0.9) * 2.2;
        p.mesh.position.z = p.baseZ + Math.cos(t * 0.6) * 1.8;
        p.mesh.position.y = 0.3 + (9.2 - ((t * 1.15) % 9.2));
        p.mesh.rotation.set(t, t * 0.6, 0);
      } else {
        // ember 上升火星
        p.mesh.position.x = p.baseX + Math.sin(t * 1.5) * 1.3;
        p.mesh.position.z = p.baseZ + Math.cos(t * 1.2) * 1.3;
        p.mesh.position.y = 0.4 + ((t * 1.45) % 8.5);
        p.mesh.rotation.set(t * 2, t * 1.4, 0);
      }
    }
  }
}
