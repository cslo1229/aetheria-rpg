import './ui/styles.css';
import { GameEngine3D } from './engine3d/GameEngine3D';
import { SpriteTextureFactory } from './engine3d/SpriteTextureFactory';
import { AuthSystem } from './systems/AuthSystem';
import { HudOverlay } from './ui/HudOverlay';
import { MenuOverlay } from './ui/MenuOverlay';
import { ModalOverlay } from './ui/ModalOverlay';
import { WorldOverlay } from './ui/WorldOverlay';

async function bootstrap(): Promise<void> {
  AuthSystem.init();
  // 預載所有 10 款男女職業、NPC 與怪物頭像貼圖
  await SpriteTextureFactory.preloadAll();

  const canvasLayer = document.getElementById('canvas-layer')!;
  const worldLayer = document.getElementById('world-overlay')!;
  const hudLayer = document.getElementById('hud-layer')!;
  const modalLayer = document.getElementById('modal-layer')!;
  const menuLayer = document.getElementById('menu-layer')!;

  const worldOverlay = new WorldOverlay(worldLayer);
  const hudOverlay = new HudOverlay(hudLayer);

  let lastOverlayTime = performance.now();

  const engine = new GameEngine3D(canvasLayer, {
    onFloatingText: (evt) => worldOverlay.spawnFloatingText(evt),
    onFrameOverlay: (data) => {
      const now = performance.now();
      const dt = Math.min(50, Math.max(1, now - lastOverlayTime));
      lastOverlayTime = now;
      worldOverlay.update(data, dt);
    },
    onClearOverlay: () => {
      worldOverlay.clear();
    },
    onReturnMenu: () => {
      hudOverlay.hide();
      worldOverlay.clear();
      menuOverlay.show();
    },
  });

  new ModalOverlay(modalLayer, () => engine.getCurrentSaveSnapshot());

  const menuOverlay = new MenuOverlay(menuLayer, (saveData) => {
    hudOverlay.show();
    engine.startGame(saveData);
  });

  engine.startLoop();
  menuOverlay.show();
}

void bootstrap();
