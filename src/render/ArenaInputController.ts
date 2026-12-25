import * as THREE from 'three';
import type { BowId } from '../core/schemas/gameDataSchemas';

export interface ArenaInputCallbacks {
  onAimWorldPoint(worldX: number, worldY: number): void;
  onParallax(normX: number, normY: number): void;
  onDrawStart(): void;
  onDrawRelease(): void;
  onDrawCancel(): void;
  onDisruptorFire(): void;
  onSelectBow(bowId: BowId): void;
  onCycleBow(direction: 1 | -1): void;
  onFocusChange(active: boolean): void;
  onRetry(): void;
}

export interface ArenaInputController {
  dispose(): void;
}

/**
 * Pure screen/world aim angle calculation.
 * In mirrored arenas (facingX === -1), reflects the horizontal delta so
 * rig-local aim angle mirrors symmetrically around the Y axis.
 */
export function computeAimAngleFromPoints(
  originX: number,
  originY: number,
  targetX: number,
  targetY: number,
  facingX: 1 | -1,
): number {
  const dx = (targetX - originX) * facingX;
  const dy = targetY - originY;
  return Math.atan2(dy, dx);
}

export function createArenaInputController(
  domElement: HTMLElement,
  camera: THREE.PerspectiveCamera,
  callbacks: ArenaInputCallbacks,
): ArenaInputController {
  const raycaster = new THREE.Raycaster();
  const playPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const ndcPointer = new THREE.Vector2();
  const hitPoint = new THREE.Vector3();

  let isDrawing = false;
  let focusHeld = false;
  let disposed = false;

  const isInteractiveUiTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false;
    return (
      target.closest(
        'button, input, select, textarea, a, aside, .ch-hud-top-left, .ch-hud-top-right, .ch-hud-bottom-center, .ch-outcome-overlay, .ch-screen, .ch-modal-backdrop, .ch-cutscene-overlay',
      ) !== null
    );
  };

  const isOverlayOrMenuActive = (): boolean => {
    if (typeof document === 'undefined') return false;
    const blocking = document.querySelector(
      '.ch-screen:not([hidden]), .ch-modal-backdrop:not([hidden]), .ch-cutscene-overlay:not([hidden]), .ch-outcome-overlay:not([hidden])',
    );
    return blocking !== null;
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (disposed) return;
    const rect = domElement.getBoundingClientRect();
    const width = Math.max(1, rect.width || window.innerWidth);
    const height = Math.max(1, rect.height || window.innerHeight);

    const normX = ((event.clientX - rect.left) / width) * 2 - 1;
    const normY = -(((event.clientY - rect.top) / height) * 2 - 1);
    callbacks.onParallax(normX, normY);

    ndcPointer.set(normX, normY);
    raycaster.setFromCamera(ndcPointer, camera);
    if (raycaster.ray.intersectPlane(playPlane, hitPoint)) {
      callbacks.onAimWorldPoint(hitPoint.x, hitPoint.y);
    }
  };

  const onMouseDown = (event: MouseEvent): void => {
    if (disposed || isInteractiveUiTarget(event.target)) return;
    if (event.button === 0) {
      isDrawing = true;
      callbacks.onDrawStart();
    } else if (event.button === 2) {
      callbacks.onDisruptorFire();
    }
  };

  const onMouseUp = (event: MouseEvent): void => {
    if (disposed) return;
    if (event.button === 0 && isDrawing) {
      isDrawing = false;
      callbacks.onDrawRelease();
    }
  };

  const onContextMenu = (event: MouseEvent): void => {
    if (disposed) return;
    if (isInteractiveUiTarget(event.target) || isOverlayOrMenuActive()) return;
    event.preventDefault();
  };

  const onWheel = (event: WheelEvent): void => {
    if (disposed || event.deltaY === 0) return;
    if (isInteractiveUiTarget(event.target) || isOverlayOrMenuActive()) return;
    callbacks.onCycleBow(event.deltaY > 0 ? 1 : -1);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (disposed) return;
    if (
      event.code === 'Space' &&
      (isInteractiveUiTarget(event.target) || isOverlayOrMenuActive())
    ) {
      return;
    }
    switch (event.code) {
      case 'Digit1':
        callbacks.onSelectBow('hunter');
        break;
      case 'Digit2':
        callbacks.onSelectBow('willow');
        break;
      case 'Digit3':
        callbacks.onSelectBow('bone');
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
      case 'Space':
        if (event.code === 'Space') event.preventDefault();
        if (!focusHeld) {
          focusHeld = true;
          callbacks.onFocusChange(true);
        }
        break;
      case 'KeyQ':
        if (isDrawing) {
          isDrawing = false;
          callbacks.onDrawCancel();
        }
        break;
      case 'KeyR':
        callbacks.onRetry();
        break;
      default:
        break;
    }
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    if (disposed) return;
    if (
      event.code === 'ShiftLeft' ||
      event.code === 'ShiftRight' ||
      event.code === 'Space'
    ) {
      if (focusHeld) {
        focusHeld = false;
        callbacks.onFocusChange(false);
      }
    }
  };

  const onWindowBlur = (): void => {
    if (disposed) return;
    if (isDrawing) {
      isDrawing = false;
      callbacks.onDrawCancel();
    }
    if (focusHeld) {
      focusHeld = false;
      callbacks.onFocusChange(false);
    }
  };

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('wheel', onWheel, { passive: true });
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('mousedown', onMouseDown);
    window.removeEventListener('mouseup', onMouseUp);
    window.removeEventListener('contextmenu', onContextMenu);
    window.removeEventListener('wheel', onWheel);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
  };

  return { dispose };
}
