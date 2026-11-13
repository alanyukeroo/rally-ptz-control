import { PTZ_AXES } from './types';
import type { PtzCapabilities, PtzRange, PtzState } from './types';
import { CoalescingPtzController } from './CoalescingPtzController';

function toRange(value: unknown): PtzRange | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const r = value as { min?: unknown; max?: unknown; step?: unknown };
  // An empty MediaSettingsRange means "supported, but no PTZ permission / no range": treat as unavailable.
  if (typeof r.min !== 'number' || typeof r.max !== 'number' || !(r.max > r.min)) return undefined;
  return { min: r.min, max: r.max, step: typeof r.step === 'number' && r.step > 0 ? r.step : 0 };
}

function capsFromTrack(track: MediaStreamTrack): PtzCapabilities {
  const raw =
    typeof track.getCapabilities === 'function'
      ? (track.getCapabilities() as unknown as Record<string, unknown>)
      : {};
  const caps: PtzCapabilities = {};
  for (const axis of PTZ_AXES) {
    const range = toRange(raw[axis]);
    if (range) caps[axis] = range;
  }
  return caps;
}

function settingsFromTrack(track: MediaStreamTrack, caps: PtzCapabilities): PtzState {
  const settings = track.getSettings() as unknown as Record<string, unknown>;
  const out: PtzState = {};
  for (const axis of PTZ_AXES) {
    const v = settings[axis];
    if (caps[axis] && typeof v === 'number') out[axis] = v;
  }
  return out;
}

/**
 * PTZ via the W3C Camera PTZ API: track.getCapabilities() for ranges and
 * track.applyConstraints({ advanced: [{ pan, tilt, zoom }] }) to move.
 */
export class BrowserPtzController extends CoalescingPtzController {
  readonly kind = 'browser' as const;
  private readonly track: MediaStreamTrack;

  constructor(track: MediaStreamTrack, options: { minIntervalMs?: number } = {}) {
    const caps = capsFromTrack(track);
    super(caps, settingsFromTrack(track, caps), options.minIntervalMs ?? 50);
    this.track = track;
  }

  /** True when the browser exposes pan or tilt for this track. */
  get hasPanTilt(): boolean {
    return !!(this.caps.pan || this.caps.tilt);
  }

  protected async apply(batch: PtzState): Promise<void> {
    try {
      await this.track.applyConstraints({ advanced: [batch as unknown as MediaTrackConstraintSet] });
    } catch (err) {
      if (err instanceof Error && err.name === 'SecurityError' && document.visibilityState === 'hidden') {
        err.message = 'PTZ changes are blocked while the tab is hidden.';
      }
      throw err;
    }
  }

  protected async readActual(): Promise<PtzState | null> {
    return this.track.readyState === 'live' ? settingsFromTrack(this.track, this.caps) : null;
  }

  protected afterDrain() {
    if (this.track.readyState !== 'live') return;
    this.state = { ...this.state, ...settingsFromTrack(this.track, this.caps) };
    this.emit();
  }
}
