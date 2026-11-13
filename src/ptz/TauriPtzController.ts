import { PTZ_AXES } from './types';
import type { PtzCapabilities, PtzRange, PtzState } from './types';
import { CoalescingPtzController } from './CoalescingPtzController';

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/** Tauri v2 injects this into its WebView. Using it directly keeps @tauri-apps/api out of the web build. */
function tauriInvoke(): Invoke | null {
  const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__;
  return typeof internals?.invoke === 'function' ? internals.invoke : null;
}

export function isTauri(): boolean {
  return tauriInvoke() !== null;
}

interface NativeCaps {
  device: string;
  pan?: PtzRange;
  tilt?: PtzRange;
  zoom?: PtzRange;
}

/**
 * PTZ through the Rally Control desktop app (desktop/src-tauri). Rust calls the same UVC code
 * as the helper, but in-process: no localhost server and no browser permission prompts.
 */
export class TauriPtzController extends CoalescingPtzController {
  readonly kind = 'native' as const;
  readonly deviceName: string;
  private readonly invoke: Invoke;

  private constructor(invoke: Invoke, caps: PtzCapabilities, state: PtzState, deviceName: string) {
    super(caps, state, 60);
    this.invoke = invoke;
    this.deviceName = deviceName;
  }

  static async connect(): Promise<TauriPtzController | null> {
    const invoke = tauriInvoke();
    if (!invoke) return null;
    try {
      const raw = await invoke<NativeCaps>('ptz_capabilities');
      const caps: PtzCapabilities = {};
      for (const axis of PTZ_AXES) {
        const r = raw[axis];
        if (r && r.max > r.min) caps[axis] = { min: r.min, max: r.max, step: r.step > 0 ? r.step : 0 };
      }
      if (!PTZ_AXES.some((a) => caps[a])) return null;
      const state = await invoke<PtzState>('ptz_state');
      return new TauriPtzController(invoke, caps, state, raw.device);
    } catch {
      return null;
    }
  }

  matchesLabel(label: string): boolean {
    const a = label.toLowerCase();
    const b = this.deviceName.toLowerCase();
    return (!!b && a.includes(b)) || (/rally/.test(a) && /rally/.test(b));
  }

  protected async readActual(): Promise<PtzState | null> {
    return this.invoke<PtzState>('ptz_state');
  }

  protected async apply(batch: PtzState): Promise<void> {
    try {
      await this.invoke('ptz_set', { target: batch });
    } catch (err) {
      const e = new Error(typeof err === 'string' ? err : String(err));
      e.name = 'NativeError';
      throw e;
    }
  }
}
