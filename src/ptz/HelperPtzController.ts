import { PTZ_AXES } from './types';
import type { PtzCapabilities, PtzRange, PtzState } from './types';
import { CoalescingPtzController } from './CoalescingPtzController';

/** Where the local helper (helper/server.mjs) listens. Override with VITE_PTZ_HELPER_URL. */
export const DEFAULT_HELPER_URL: string =
  (import.meta.env.VITE_PTZ_HELPER_URL as string | undefined) || 'http://127.0.0.1:47800';

interface HelperCaps {
  device?: string;
  pan?: PtzRange;
  tilt?: PtzRange;
  zoom?: PtzRange;
}

async function getJSON<T>(url: string, timeoutMs: number): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error || `HTTP ${res.status}`);
  return body as T;
}

function normaliseCaps(raw: HelperCaps): PtzCapabilities {
  const caps: PtzCapabilities = {};
  for (const axis of PTZ_AXES) {
    const r = raw[axis];
    if (r && typeof r.min === 'number' && typeof r.max === 'number' && r.max > r.min) {
      caps[axis] = { min: r.min, max: r.max, step: r.step > 0 ? r.step : 0 };
    }
  }
  return caps;
}

/**
 * PTZ through the local helper app (helper/server.mjs), which sends UVC control requests
 * over USB. It's used on macOS, where the browser doesn't expose the Rally's pan/tilt/zoom.
 */
export class HelperPtzController extends CoalescingPtzController {
  readonly kind = 'helper' as const;
  readonly baseUrl: string;
  readonly deviceName: string | undefined;

  private constructor(baseUrl: string, caps: PtzCapabilities, state: PtzState, deviceName?: string) {
    // The helper is quick, but the motors aren't: don't send more than ~12 moves/s.
    super(caps, state, 80);
    this.baseUrl = baseUrl;
    this.deviceName = deviceName;
  }

  /** Connect to a running helper, or return null when none is reachable. */
  static async connect(baseUrl = DEFAULT_HELPER_URL, timeoutMs = 1200): Promise<HelperPtzController | null> {
    try {
      const raw = await getJSON<HelperCaps>(`${baseUrl}/capabilities`, timeoutMs);
      const caps = normaliseCaps(raw);
      if (!PTZ_AXES.some((a) => caps[a])) return null;
      const state = await getJSON<PtzState>(`${baseUrl}/state`, timeoutMs);
      return new HelperPtzController(baseUrl, caps, state, raw.device);
    } catch {
      return null;
    }
  }

  /** Does this browser track label ("Logi Rally Camera (046d:0881)") belong to the helper's camera? */
  matchesLabel(label: string): boolean {
    const a = label.toLowerCase();
    const b = (this.deviceName ?? '').toLowerCase();
    if (b && a.includes(b)) return true;
    return /rally/.test(a) && /rally/.test(b);
  }

  protected async apply(batch: PtzState): Promise<void> {
    const res = await fetch(`${this.baseUrl}/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(batch),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      const err = new Error(body.error || `Helper returned HTTP ${res.status}`);
      err.name = 'HelperError';
      throw err;
    }
  }

  protected async readActual(): Promise<PtzState | null> {
    return getJSON<PtzState>(`${this.baseUrl}/state`, 1500);
  }

  // No afterDrain reconcile: the motors are still travelling when the queue drains,
  // so reading the position back would make the sliders jump backwards.
}
