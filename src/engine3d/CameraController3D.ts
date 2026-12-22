import * as THREE from 'three';
import { clamp } from './CoordUtils';

/**
 * RO 仙境傳說經典斜角鏡頭控制器：
 * - 預設 45° 斜角俯視平滑跟隨玩家
 * - 電腦端：滑鼠右鍵水平拖曳 / Q, E 鍵 360° 旋轉、滑鼠滾輪縮放
 * - 手機端：右上鏡頭按鈕控制＋雙指捏合縮放
 * - 提供螢幕方向 → 3D 世界移動向量轉換，確保轉鏡後操作手感完全自然
 */
export class CameraController3D {
  public readonly camera: THREE.PerspectiveCamera;
  public yaw = 0; // 水平偏航角（弧度），0 表示鏡頭在南側望向北方
  public targetYaw = 0;
  public pitch = 0.785; // ~45 度斜角俯視
  public distance = 18.5;
  public targetDistance = 18.5;

  private readonly minDistance = 10.5;
  private readonly maxDistance = 28.0;

  private currentTarget = new THREE.Vector3(21.6, 0.5, 36.0);
  private desiredTarget = new THREE.Vector3(21.6, 0.5, 36.0);

  private shakeRemainingMs = 0;
  private shakeIntensity = 0;
  private menuOrbitMode = true;

  // 右鍵拖曳狀態
  private isRightDragging = false;
  private lastDragX = 0;

  // 雙指捏合縮放
  private activeTouchPoints = new Map<number, { x: number; y: number }>();
  private lastPinchDist = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.5, 240);
    this.updateCameraTransform();
  }

  attachToCanvas(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        this.activeTouchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.activeTouchPoints.size === 2) {
          this.lastPinchDist = this.getTwoTouchDistance();
        }
        return;
      }
      if (e.button === 2) {
        this.isRightDragging = true;
        this.lastDragX = e.clientX;
      }
    });

    window.addEventListener('pointermove', (e: PointerEvent) => {
      if (e.pointerType === 'touch' && this.activeTouchPoints.has(e.pointerId)) {
        this.activeTouchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.activeTouchPoints.size === 2) {
          const dist = this.getTwoTouchDistance();
          if (this.lastPinchDist > 0) {
            const delta = this.lastPinchDist - dist;
            this.zoomBy(delta * 0.04);
          }
          this.lastPinchDist = dist;
        }
        return;
      }
      if (this.isRightDragging) {
        const dx = e.clientX - this.lastDragX;
        this.lastDragX = e.clientX;
        this.targetYaw -= dx * 0.0072;
      }
    });

    const stopDrag = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        this.activeTouchPoints.delete(e.pointerId);
        if (this.activeTouchPoints.size < 2) {
          this.lastPinchDist = 0;
        }
      }
      if (e.button === 2) {
        this.isRightDragging = false;
      }
    };
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);

    canvas.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        if (this.menuOrbitMode) return;
        e.preventDefault();
        this.zoomBy(Math.sign(e.deltaY) * 1.45);
      },
      { passive: false },
    );
  }

  private getTwoTouchDistance(): number {
    const pts = Array.from(this.activeTouchPoints.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  setMenuOrbitMode(enabled: boolean): void {
    this.menuOrbitMode = enabled;
    if (!enabled) {
      this.targetDistance = 18.5;
      this.pitch = 0.785;
    }
  }

  rotateBy(deltaRad: number): void {
    this.targetYaw += deltaRad;
  }

  zoomBy(deltaDist: number): void {
    this.targetDistance = clamp(this.targetDistance + deltaDist, this.minDistance, this.maxDistance);
  }

  shake(durationMs: number, intensity = 0.35): void {
    this.shakeRemainingMs = Math.max(this.shakeRemainingMs, durationMs);
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
  }

  snapToTarget(x: number, y: number, z: number): void {
    this.desiredTarget.set(x, y + 1.0, z);
    this.currentTarget.copy(this.desiredTarget);
    this.updateCameraTransform();
  }

  setFollowTarget(x: number, y: number, z: number): void {
    this.desiredTarget.set(x, y + 1.0, z);
  }

  /**
   * 將螢幕空間輸入 (inputX: 右正左負, inputY: 下正上負)
   * 依據目前鏡頭水平朝向 yaw 轉換為邏輯世界 (dx, dy) 方向向量。
   */
  screenInputToWorldDir(inputX: number, inputY: number): { x: number; y: number } {
    const cos = Math.cos(this.yaw);
    const sin = Math.sin(this.yaw);
    return {
      x: cos * inputX + sin * inputY,
      y: -sin * inputX + cos * inputY,
    };
  }

  /**
   * 將世界水平位移向量投影到螢幕右側方向（用於決定 2D 紙片角色左右翻轉）
   */
  getScreenRightDot(worldDx: number, worldDy: number): number {
    return worldDx * Math.cos(this.yaw) - worldDy * Math.sin(this.yaw);
  }

  update(deltaMs: number): void {
    const dt = deltaMs / 1000;
    const smooth = 1 - Math.exp(-10 * dt);

    if (this.menuOrbitMode) {
      this.targetYaw += dt * 0.14;
      this.targetDistance = 24;
      this.pitch = 0.56;
      this.desiredTarget.set(22.5, 1.4, 34.5);
    }

    this.yaw += (this.targetYaw - this.yaw) * smooth;
    this.distance += (this.targetDistance - this.distance) * smooth;
    this.currentTarget.lerp(this.desiredTarget, 1 - Math.exp(-8.5 * dt));

    if (this.shakeRemainingMs > 0) {
      this.shakeRemainingMs = Math.max(0, this.shakeRemainingMs - deltaMs);
      if (this.shakeRemainingMs === 0) {
        this.shakeIntensity = 0;
      }
    }

    this.updateCameraTransform();
  }

  private updateCameraTransform(): void {
    const horizDist = Math.cos(this.pitch) * this.distance;
    const vertDist = Math.sin(this.pitch) * this.distance;

    let sx = 0;
    let sy = 0;
    let sz = 0;
    if (this.shakeRemainingMs > 0 && this.shakeIntensity > 0) {
      sx = (Math.random() - 0.5) * this.shakeIntensity * 2;
      sy = (Math.random() - 0.5) * this.shakeIntensity * 1.4;
      sz = (Math.random() - 0.5) * this.shakeIntensity * 2;
    }

    this.camera.position.set(
      this.currentTarget.x + Math.sin(this.yaw) * horizDist + sx,
      this.currentTarget.y + vertDist + sy,
      this.currentTarget.z + Math.cos(this.yaw) * horizDist + sz,
    );
    this.camera.lookAt(this.currentTarget.x + sx * 0.4, this.currentTarget.y + sy * 0.4, this.currentTarget.z + sz * 0.4);
  }
}
