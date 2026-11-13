import { useEffect, useState } from 'react';
import type { PtzController, PtzState } from '../ptz';

/** Re-renders whenever the controller's target position changes. */
export function usePtzState(controller: PtzController | null): PtzState {
  const [state, setState] = useState<PtzState>({});
  useEffect(() => {
    if (!controller) {
      setState({});
      return;
    }
    setState(controller.getState());
    return controller.subscribe(setState);
  }, [controller]);
  return state;
}

/** Most recent applyConstraints() failure, cleared after a few seconds. */
export function usePtzError(controller: PtzController | null, clearAfterMs = 5000): string | null {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    setMessage(null);
    if (!controller) return;
    let timer: number | undefined;
    const off = controller.onError((err) => {
      setMessage(`${err.name}: ${err.message}`);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setMessage(null), clearAfterMs);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [controller, clearAfterMs]);
  return message;
}

/**
 * Keep the UI in sync with the camera's real position while nobody is moving it here,
 * e.g. after Zoom, another laptop or the camera itself moved it. Paused while the tab is hidden.
 */
export function usePtzAutoSync(controller: PtzController | null, intervalMs = 2000) {
  useEffect(() => {
    if (!controller) return;
    const tick = () => {
      if (document.visibilityState === 'visible') void controller.refresh();
    };
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [controller, intervalMs]);
}
