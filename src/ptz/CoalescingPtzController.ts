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
  private lastCommandAt = 0;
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

  /** Read the device's actual position. Return null when the backend can't. */
  protected async readActual(): Promise<PtzState | null> {
    return null;
  }

  /** Motors keep travelling after a command; don't read back during that window. */
  private static readonly SETTLE_MS = 2500;

  async refresh(): Promise<void> {
    const busy = () =>
      this.disposed ||
      this.pumping ||
      hasKeys(this.pending) ||
      performance.now() - this.lastCommandAt < CoalescingPtzController.SETTLE_MS;
    if (busy()) return;
    let actual: PtzState | null;
    try {
      actual = await this.readActual();
    } catch {
      return;
    }
    if (!actual || busy()) return;
    let changed = false;
    for (const axis of PTZ_AXES) {
      const range = this.caps[axis];
      const v = actual[axis];
      const cur = this.state[axis];
      if (!range || typeof v !== 'number' || !Number.isFinite(v)) continue;
      // Ignore the small offset some cameras report (the Rally reads back ~1 step off),
      // but follow real moves made elsewhere.
      const tolerance = Math.max(range.step * 1.5, (range.max - range.min) * 0.01);
      if (cur === undefined || Math.abs(v - cur) > tolerance) {
        this.state[axis] = v;
        changed = true;
      }
    }
    if (changed) this.emit();
  }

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
    this.lastCommandAt = performance.now();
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
