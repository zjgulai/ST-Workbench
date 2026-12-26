/**
 * 右侧可调宽抽屉纯几何计算模块（无 React/DOM 依赖，可供 Node 单元测试直接导入）。
 */

export const DRAWER_DEFAULT_WIDTH = 460;
export const DRAWER_MIN_WIDTH = 380;
export const DRAWER_MAX_WIDTH = 680;
export const DRAWER_HYSTERESIS_PX = 4;
export const DRAWER_SNAP_TARGETS = [440, 580] as const;
export const DRAWER_SNAP_TOLERANCE_PX = 10;
export const DRAWER_MAX_VIEWPORT_RATIO = 0.92;

export function clampDrawerWidth(
  width: number,
  viewportWidth?: number,
  minWidth = DRAWER_MIN_WIDTH,
  maxWidth = DRAWER_MAX_WIDTH,
): number {
  const safeInput = Number.isFinite(width) ? width : DRAWER_DEFAULT_WIDTH;
  const viewportCap =
    typeof viewportWidth === "number" &&
    Number.isFinite(viewportWidth) &&
    viewportWidth > 0
      ? Math.floor(viewportWidth * DRAWER_MAX_VIEWPORT_RATIO)
      : maxWidth;
  const effectiveMax = Math.max(minWidth, Math.min(maxWidth, viewportCap));
  const rounded = Math.round(safeInput);
  return Math.max(minWidth, Math.min(effectiveMax, rounded));
}

export function applyDrawerSnap(
  width: number,
  targets: readonly number[] = DRAWER_SNAP_TARGETS,
  tolerancePx = DRAWER_SNAP_TOLERANCE_PX,
): number {
  if (!Number.isFinite(width)) return DRAWER_DEFAULT_WIDTH;
  for (const target of targets) {
    if (Math.abs(width - target) <= tolerancePx) {
      return target;
    }
  }
  return Math.round(width);
}

export function shouldStartDrawerDrag(
  deltaX: number,
  hysteresisPx = DRAWER_HYSTERESIS_PX,
): boolean {
  return Number.isFinite(deltaX) && Math.abs(deltaX) >= hysteresisPx;
}

export function resolveDraggedDrawerWidth(
  startWidth: number,
  startClientX: number,
  currentClientX: number,
  viewportWidth?: number,
  minWidth = DRAWER_MIN_WIDTH,
  maxWidth = DRAWER_MAX_WIDTH,
): number {
  const rawWidth = startWidth + (startClientX - currentClientX);
  const snapped = applyDrawerSnap(rawWidth);
  return clampDrawerWidth(snapped, viewportWidth, minWidth, maxWidth);
}
