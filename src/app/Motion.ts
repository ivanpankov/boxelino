import type { SchemeQuery } from './Theme';

/** What the operating system asks for. */
export const MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export interface MotionEnvironment {
  /** `window.matchMedia`; without it, motion is not reduced. */
  matchMedia?: (query: string) => SchemeQuery;
}

/**
 * Whether the operating system asks for reduced motion, followed while the app runs. The stylesheet
 * follows it by itself; this is for what moves in script, which the app passes on
 * (`CameraController.setReducedMotion`).
 */
export class Motion {
  private readonly query: SchemeQuery | null;
  private readonly listeners = new Set<() => void>();
  private asked: boolean;

  constructor(environment: MotionEnvironment = {}) {
    this.query = environment.matchMedia?.(MOTION_QUERY) ?? null;
    this.asked = this.query?.matches ?? false;
    this.query?.addEventListener('change', () => {
      const next = this.query!.matches;
      if (next === this.asked) return;
      this.asked = next;
      for (const listener of this.listeners) listener();
    });
  }

  get reduced(): boolean {
    return this.asked;
  }

  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }
}
