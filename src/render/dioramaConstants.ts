export const MAX_DEVICE_PIXEL_RATIO = 2;

export const RENDER_ORDER = Object.freeze({
  SKY: 0,
  FAR_RIDGE: 10,
  MID_MIST: 20,
  TOWER_AND_LANDMARKS: 30,
  NEAR_MIST: 40,
  PLATFORM_AND_PROPS: 50,
  ACTORS: 60,
  PROJECTILES_AND_VFX: 70,
  GOD_RAYS: 80,
  FOREGROUND_FRAME: 90,
});

export type RenderOrderKey = keyof typeof RENDER_ORDER;

export function clampDevicePixelRatio(dpr: number): number {
  if (!Number.isFinite(dpr) || dpr <= 0) {
    return 1;
  }
  return Math.max(1, Math.min(MAX_DEVICE_PIXEL_RATIO, dpr));
}
