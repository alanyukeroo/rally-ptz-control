import { useEffect, useState } from 'react';
import { canUseWindowsHelper, connectWindowsDeviceHome } from '../ptz/WindowsDeviceHome';
import type { DeviceHome, PtzController } from '../ptz';
import { usePersistentState } from './usePersistentState';

/**
 * The Rally's own Home, from whichever backend can reach it:
 *  - macOS: the Mac helper controller exposes it directly (ctrl.deviceHome);
 *  - Windows: the browser moves the camera and the Windows helper saves Home.
 * On Windows we only look for the helper after someone asked to set it up (or used it before),
 * because probing localhost makes Chrome ask for local network access.
 */
export function useDeviceHome(ctrl: PtzController | null, track: MediaStreamTrack | null) {
  const windowsEligible = !!ctrl && !ctrl.deviceHome && canUseWindowsHelper(track);
  const [windowsWanted, setWindowsWanted] = usePersistentState<boolean>('rally-ptz:winHelper', false);
  const [found, setFound] = useState<{ ctrl: PtzController; home: DeviceHome } | null>(null);

  useEffect(() => {
    if (!windowsEligible || !windowsWanted || !ctrl) return;
    let cancelled = false;
    let timer: number | undefined;
    const tick = async () => {
      const home = await connectWindowsDeviceHome(ctrl);
      if (cancelled) return;
      if (home) setFound({ ctrl, home });
      else timer = window.setTimeout(tick, 3000);
    };
    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [windowsEligible, windowsWanted, ctrl]);

  const windowsHome = windowsEligible && found?.ctrl === ctrl ? found.home : null;
  return {
    deviceHome: ctrl?.deviceHome ?? windowsHome,
    /** Windows + Rally, helper not connected (yet). */
    windowsSetupAvailable: windowsEligible && !windowsHome,
    windowsWanted,
    windowsConnected: !!windowsHome,
    startWindowsSetup: () => setWindowsWanted(true),
  };
}
