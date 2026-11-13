import { DEFAULT_HELPER_URL } from './HelperPtzController';
import { isTauri } from './TauriPtzController';
import type { DeviceHome, PtzController, PtzState } from './types';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Windows + Rally in a normal browser: moves go through the browser, Home through the Windows helper. */
export function canUseWindowsHelper(track: MediaStreamTrack | null): boolean {
  return !!track && !isTauri() && /Windows/i.test(navigator.userAgent) && /rally/i.test(track.label);
}

async function post(baseUrl: string, path: string, body: unknown): Promise<void> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Helper returned HTTP ${res.status}`);
  }
}

async function readState(baseUrl: string): Promise<PtzState | null> {
  try {
    const res = await fetch(`${baseUrl}/state`, { cache: 'no-store', signal: AbortSignal.timeout(2000) });
    return res.ok ? ((await res.json()) as PtzState) : null;
  } catch {
    return null;
  }
}

/** Wait until the motors stop: two identical camera-reported positions in a row. */
async function waitUntilStopped(baseUrl: string, timeoutMs: number): Promise<void> {
  await sleep(1500);
  const deadline = performance.now() + timeoutMs;
  let last = '';
  let same = 0;
  while (performance.now() < deadline) {
    const s = await readState(baseUrl);
    if (!s) {
      await sleep(4000); // can't read the position: give the motors a fixed amount of time
      return;
    }
    const key = `${s.pan},${s.tilt},${s.zoom}`;
    same = key === last ? same + 1 : 0;
    last = key;
    if (same >= 1) return;
    await sleep(500);
  }
}

/**
 * Connect to the Windows helper. The returned DeviceHome moves the camera through the
 * browser controller (Chrome/Edge PTZ), then asks the helper to save it as the Rally's Home.
 */
export async function connectWindowsDeviceHome(
  ctrl: PtzController,
  baseUrl = DEFAULT_HELPER_URL,
): Promise<DeviceHome | null> {
  try {
    const res = await fetch(`${baseUrl}/capabilities`, { cache: 'no-store', signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    const caps = (await res.json()) as { rallyCommands?: boolean };
    if (!caps.rallyCommands) return null;
  } catch {
    return null;
  }
  return {
    async set(target) {
      if (target) {
        await ctrl.setState(target);
        await waitUntilStopped(baseUrl, 15000);
      }
      await post(baseUrl, '/rally/command', { command: 'set-home' });
    },
    go: () => post(baseUrl, '/rally/command', { command: 'go-home' }),
  };
}
