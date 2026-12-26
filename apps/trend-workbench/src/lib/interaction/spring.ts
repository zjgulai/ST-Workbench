export const SPRING_DEFAULT_STIFFNESS = 420;
export const SPRING_DEFAULT_DAMPING = 34;

export type SpringState = Readonly<{
  position: number;
  velocity: number;
}>;

/**
 * 临界阻尼二阶弹簧积分器（纯函数，无 React/DOM 依赖，可供 Node 单元测试直接导入）。
 * 内部使用固定步长子迭代，确保帧间隔抖动时依然数值稳定，且中途切换目标时保留连续速度。
 */
export function stepSpring(
  state: SpringState,
  target: number,
  dtSeconds: number,
  stiffness = SPRING_DEFAULT_STIFFNESS,
  damping = SPRING_DEFAULT_DAMPING,
): SpringState {
  const clampedDt = Math.min(Math.max(dtSeconds, 0), 0.05);
  if (clampedDt === 0) return state;

  const maxStep = 1 / 120;
  let remaining = clampedDt;
  let position = state.position;
  let velocity = state.velocity;

  while (remaining > 0) {
    const step = Math.min(remaining, maxStep);
    const displacement = position - target;
    const acceleration = -stiffness * displacement - damping * velocity;
    velocity += acceleration * step;
    position += velocity * step;
    remaining -= step;
  }

  if (Math.abs(position - target) < 0.01 && Math.abs(velocity) < 0.01) {
    return { position: target, velocity: 0 };
  }

  return { position, velocity };
}

export function isSpringSettled(
  state: SpringState,
  target: number,
  epsilon = 0.05,
): boolean {
  return (
    Math.abs(state.position - target) <= epsilon &&
    Math.abs(state.velocity) <= epsilon
  );
}
