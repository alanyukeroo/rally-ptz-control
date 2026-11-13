import { PTZ_AXES } from './types';
import type { PtzCapabilities, PtzController, PtzState } from './types';
import { clampSnap, homeValue } from './ptzMath';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function hasKeys(obj: object): boolean {
  return Object.keys(obj).length > 0;
}

/**
 * Shared move logic for every backend. Targets are clamped and snapped to the device's
 * step, and the local state updates immediately so the UI feels instant. Device calls are
 * coalesced: while one is in flight, newer targets merge into a single pending batch, so
 * only the latest value per axis is sent, with at least `minIntervalMs` between calls.
 */
export abstract class CoalescingPtzController implements PtzController {
  abstract readonly kind: 'browser' | 'helper' | 'native';
  readonly isAvailable: boolean;

  protected readonly caps: PtzCapabilities;
  protected state: PtzState;
  private readonly minIntervalMs: number;
  private pending: PtzState = {};
  private pumping = false;
  private drain: Promise<void> = Promise.resolve();
  protected disposed = false;
  private readonly listeners = new Set<(state: PtzState) => void>();
  private readonly errorListeners = new Set<(error: Error) => void>();

  protected constructor(caps: PtzCapabilities, initial: PtzState, minIntervalMs: number) {
    this.caps = caps;
    this.state = { ...initial };
    this.minIntervalMs = minIntervalMs;
    this.isAvailable = PTZ_AXES.some((axis) => caps[axis] !== undefined);
  }

  /** Send one merged batch to the device. Throw to report an error. */
  protected abstract apply(batch: PtzState): Promise<void>;

  /** Called when the queue drains. Override to reconcile with what the device reports. */
  protected afterDrain(): void {}

  getCapabilities(): PtzCapabilities {
    return { ...this.caps };
  }

  getState(): PtzState {
    return { ...this.state };
  }

  setPan(value: number) {
    return this.setState({ pan: value });
  }

  setTilt(value: number) {
    return this.setState({ tilt: value });
  }

  setZoom(value: number) {
    return this.setState({ zoom: value });
  }

  home() {
    const target: PtzState = {};
    for (const axis of PTZ_AXES) {
      const range = this.caps[axis];
      if (range) target[axis] = homeValue(axis, range);
    }
    return this.setState(target);
  }

  setState(target: PtzState): Promise<void> {
    if (this.disposed) return Promise.resolve();
    let changed = false;
    for (const axis of PTZ_AXES) {
      const value = target[axis];
      const range = this.caps[axis];
      if (value === undefined || !range || !Number.isFinite(value)) continue;
      const snapped = clampSnap(value, range);
      this.pending[axis] = snapped;
      this.state[axis] = snapped;
      changed = true;
    }
    if (!changed) return this.drain;
    this.emit();
    if (!this.pumping) {
      this.pumping = true;
      this.drain = this.pump();
    }
    return this.drain;
  }

  private async pump(): Promise<void> {
    try {
      while (!this.disposed && hasKeys(this.pending)) {
        const batch = this.pending;
        this.pending = {};
        const started = performance.now();
        try {
          await this.apply(batch);
        } catch (err) {
          this.emitError(err);
        }
        const wait = this.minIntervalMs - (performance.now() - started);
        if (wait > 0) await sleep(wait);
      }
      if (!this.disposed) this.afterDrain();
    } finally {
      // Runs synchronously after the last check above, so no target can be stranded.
      this.pumping = false;
    }
  }

  subscribe(listener: (state: PtzState) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onError(listener: (error: Error) => void) {
    this.errorListeners.add(listener);
    return () => {
      this.errorListeners.delete(listener);
    };
  }

  dispose() {
    this.disposed = true;
    this.pending = {};
    this.listeners.clear();
    this.errorListeners.clear();
  }

  protected emit() {
    const snapshot = this.getState();
    for (const l of this.listeners) l(snapshot);
  }

  protected emitError(err: unknown) {
    const error = err instanceof Error ? err : new Error(String(err));
    for (const l of this.errorListeners) l(error);
  }
}
