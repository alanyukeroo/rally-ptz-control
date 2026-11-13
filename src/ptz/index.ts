import { BrowserPtzController } from './BrowserPtzController';
import { HelperPtzController } from './HelperPtzController';
import { isTauri, TauriPtzController } from './TauriPtzController';
import type { PtzController } from './types';

export type { DeviceHome, PtzAxis, PtzCapabilities, PtzController, PtzRange, PtzState } from './types';
export { PTZ_AXES } from './types';
export { DEFAULT_HELPER_URL, removeMacHelper } from './HelperPtzController';
export { isTauri } from './TauriPtzController';
export * from './ptzMath';

/**
 * Picks the PTZ backend for a camera track:
 *  1. The browser's Camera PTZ API when it exposes pan/tilt (Windows, most setups).
 *  2. Otherwise the local helper app, if it's running (macOS, where UVCAssistant hides the controls).
 *  3. Otherwise the browser controller anyway (zoom only, or nothing).
 */
export async function createPtzController(track: MediaStreamTrack): Promise<PtzController> {
  const browser = new BrowserPtzController(track);
  if (browser.hasPanTilt) return browser;

  // Inside the Rally Control desktop app: native UVC control, in-process.
  if (isTauri()) {
    const native = await TauriPtzController.connect();
    if (native && native.matchesLabel(track.label)) {
      browser.dispose();
      return native;
    }
    return browser;
  }

  const helper = await connectHelperFor(track);
  if (helper) {
    browser.dispose();
    return helper;
  }
  return browser;
}

/** The helper only exists for macOS + Rally. Elsewhere, don't probe localhost (it would trigger a permission prompt). */
export function shouldUseHelper(track: MediaStreamTrack): boolean {
  return !isTauri() && /Mac/i.test(navigator.userAgent) && /rally/i.test(track.label);
}

/** Connect to the local Mac helper for this track, or null when it isn't installed/running. */
export async function connectHelperFor(track: MediaStreamTrack): Promise<PtzController | null> {
  if (!shouldUseHelper(track)) return null;
  const helper = await HelperPtzController.connect();
  // Only when the helper drives the same camera that's on screen (not e.g. the built-in one).
  if (helper && helper.matchesLabel(track.label)) return helper;
  helper?.dispose();
  return null;
}
