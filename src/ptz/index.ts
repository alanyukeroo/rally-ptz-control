import { BrowserPtzController } from './BrowserPtzController';
import { HelperPtzController } from './HelperPtzController';
import type { PtzController } from './types';

export type { PtzAxis, PtzCapabilities, PtzController, PtzRange, PtzState } from './types';
export { PTZ_AXES } from './types';
export { DEFAULT_HELPER_URL } from './HelperPtzController';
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

  const helper = await HelperPtzController.connect();
  // Only when the helper drives the same camera that's on screen (not e.g. the built-in one).
  if (helper && helper.matchesLabel(track.label)) {
    browser.dispose();
    return helper;
  }
  return browser;
}
