/**
 * Apple Fluid Interfaces 1D spring solver parameterized by (dampingRatio, response).
 * Interruptible by nature: retargeting preserves live position and velocity seamlessly.
 */

export interface SpringConfig {
  /** 1.0 = critically damped (no bounce). < 1.0 = under-damped overshoot. */
  readonly dampingRatio: number;
  /** Approximate response speed in seconds (lower = snappier). */
  readonly response: number;
}

export const SPRING_CALM: SpringConfig = { dampingRatio: 1.0, response: 0.36 };
export const SPRING_SNAPPY: SpringConfig = { dampingRatio: 0.84, response: 0.22 };
export const SPRING_PLAYFUL: SpringConfig = { dampingRatio: 0.74, response: 0.4 };

export class Spring1D {
  value: number;
  velocity = 0;
  target: number;
  config: SpringConfig;

  constructor(initial: number, config: SpringConfig = SPRING_CALM) {
    this.value = initial;
    this.target = initial;
    this.config = { ...config };
  }

  setTarget(target: number, config?: SpringConfig): void {
    this.target = target;
    if (config) {
      this.config = { ...config };
    }
  }

  snap(value: number): void {
    this.value = value;
    this.target = value;
    this.velocity = 0;
  }

  impulse(deltaVelocity: number): void {
    this.velocity += deltaVelocity;
  }

  /** Sub-stepped semi-implicit Euler integration for frame-rate-independent stability. */
  step(dt: number): number {
    const clampedDt = Math.min(Math.max(dt, 0), 0.05);
    const omega = (2 * Math.PI) / Math.max(this.config.response, 0.04);
    const stiffness = omega * omega;
    const damping = 2 * this.config.dampingRatio * omega;

    const subSteps = 3;
    const h = clampedDt / subSteps;

    for (let i = 0; i < subSteps; i++) {
      const displacement = this.value - this.target;
      const acceleration = -stiffness * displacement - damping * this.velocity;
      this.velocity += acceleration * h;
      this.value += this.velocity * h;
    }

    return this.value;
  }

  isSettled(posEps = 0.0005, velEps = 0.002): boolean {
    return (
      Math.abs(this.value - this.target) < posEps &&
      Math.abs(this.velocity) < velEps
    );
  }
}

export interface SpringLoop {
  start(): void;
  stop(): void;
}

/**
 * Demand-driven rAF driver that stops automatically when `onFrame(dt)` returns true.
 * Guarantees zero idle CPU across every spring animation in the application.
 */
export function createSpringLoop(onFrame: (dt: number) => boolean): SpringLoop {
  let rafId: number | null = null;
  let lastTime = 0;

  const tick = (now: number) => {
    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    rafId = onFrame(dt) ? null : requestAnimationFrame(tick);
  };

  return {
    start() {
      if (rafId !== null) return;
      lastTime = performance.now();
      rafId = requestAnimationFrame(tick);
    },
    stop() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    },
  };
}
