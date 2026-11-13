import { useCallback, useEffect, useRef, useState } from 'react';
import { connectHelperFor, createPtzController, shouldUseHelper } from '../ptz';
import type { PtzController } from '../ptz';

export type CameraErrorKind =
  | 'insecure'
  | 'no-media-devices'
  | 'permission'
  | 'busy'
  | 'not-found'
  | 'unplugged'
  | 'other';

export interface CameraError {
  kind: CameraErrorKind;
  message: string;
  /** DOMException name, when there is one */
  name?: string;
}

export type CameraStatus = 'idle' | 'starting' | 'live' | 'error';

export function isRallyLabel(label: string): boolean {
  return /rally/i.test(label);
}

function pickRally(list: MediaDeviceInfo[]): MediaDeviceInfo | undefined {
  return list.find((d) => isRallyLabel(d.label));
}

function mapError(err: unknown): CameraError {
  const name = err instanceof Error ? err.name : '';
  const detail = err instanceof Error ? err.message : String(err);
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return { kind: 'permission', name, message: detail };
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return { kind: 'busy', name, message: detail };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return { kind: 'not-found', name, message: detail };
    default:
      return { kind: 'other', name, message: detail || 'Unknown error' };
  }
}

const UNPLUGGED: CameraError = {
  kind: 'unplugged',
  message: 'The camera was disconnected.',
};

/** The video constraints that make Chrome/Edge ask to "use and move your camera". */
function buildConstraints(deviceId: string | null): MediaStreamConstraints {
  const video: Record<string, unknown> = {
    pan: true,
    tilt: true,
    zoom: true,
    width: { ideal: 1920 },
    height: { ideal: 1080 },
  };
  if (deviceId) video.deviceId = { exact: deviceId };
  return { video: video as MediaTrackConstraints, audio: false };
}

export interface UseCamera {
  status: CameraStatus;
  error: CameraError | null;
  devices: MediaDeviceInfo[];
  deviceId: string | null;
  deviceLabel: string | null;
  stream: MediaStream | null;
  track: MediaStreamTrack | null;
  controller: PtzController | null;
  selectDevice: (deviceId: string) => void;
  retry: () => void;
  /** macOS + Rally with no PTZ yet: the page is watching for the Mac helper to appear. */
  awaitingHelper: boolean;
}

/**
 * Owns the camera stream: permission, device list, Rally auto-selection, clean
 * restarts on device change, and unplug/replug handling. It also creates the
 * PtzController for the active track.
 */
export function useCamera(): UseCamera {
  const [status, setStatus] = useState<CameraStatus>('idle');
  const [error, setError] = useState<CameraError | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [controller, setController] = useState<PtzController | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const controllerRef = useRef<PtzController | null>(null);
  const deviceIdRef = useRef<string | null>(null);
  const errorRef = useRef<CameraError | null>(null);
  const requestRef = useRef(0);

  const fail = useCallback((e: CameraError) => {
    errorRef.current = e;
    setError(e);
    setStatus('error');
  }, []);

  const refreshDevices = useCallback(async (): Promise<MediaDeviceInfo[]> => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const video = all.filter((d) => d.kind === 'videoinput');
      setDevices(video);
      return video;
    } catch {
      return [];
    }
  }, []);

  const stopCurrent = useCallback(() => {
    const s = streamRef.current;
    streamRef.current = null;
    if (s) {
      for (const t of s.getTracks()) {
        t.onended = null;
        t.stop();
      }
    }
    controllerRef.current?.dispose();
    controllerRef.current = null;
    setController(null);
    setStream(null);
  }, []);

  /** Stop whatever is running and open `id` (or the browser's default camera when null). */
  const start = useCallback(
    async (id: string | null) => {
      const request = ++requestRef.current;
      stopCurrent();
      errorRef.current = null;
      setError(null);
      setStatus('starting');
      if (id) {
        deviceIdRef.current = id;
        setDeviceId(id);
      }

      let s: MediaStream;
      try {
        s = await navigator.mediaDevices.getUserMedia(buildConstraints(id));
      } catch (err) {
        if (request !== requestRef.current) return null;
        fail(mapError(err));
        void refreshDevices();
        return null;
      }
      if (request !== requestRef.current) {
        s.getTracks().forEach((t) => t.stop());
        return null;
      }

      const track = s.getVideoTracks()[0];
      streamRef.current = s;
      track.onended = () => {
        // Fires when the device goes away or the OS revokes access, not on our own stop().
        if (streamRef.current !== s) return;
        stopCurrent();
        fail(UNPLUGGED);
      };

      setStream(s);
      setStatus('live');

      const actualId = track.getSettings().deviceId ?? id;
      deviceIdRef.current = actualId ?? null;
      setDeviceId(actualId ?? null);

      // Labels are only available after permission, so list again now.
      const list = await refreshDevices();
      if (request !== requestRef.current) return null;

      // Browser PTZ when available, otherwise the local helper (async: it probes localhost).
      const ctrl = await createPtzController(track);
      if (request !== requestRef.current || streamRef.current !== s) {
        ctrl.dispose();
        return null;
      }
      controllerRef.current = ctrl;
      setController(ctrl);
      return { track, list, actualId };
    },
    [fail, refreshDevices, stopCurrent],
  );

  // Initial start: open the camera, then switch to the Rally if it wasn't the default.
  useEffect(() => {
    if (!window.isSecureContext) {
      fail({
        kind: 'insecure',
        message: 'Camera access needs HTTPS or http://localhost.',
      });
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      fail({
        kind: 'no-media-devices',
        message: 'This browser does not expose navigator.mediaDevices.',
      });
      return;
    }

    let cancelled = false;
    void (async () => {
      const before = await refreshDevices();
      if (cancelled) return;
      const result = await start(pickRally(before)?.deviceId ?? null);
      if (cancelled || !result) return;
      const rally = pickRally(result.list);
      if (rally && rally.deviceId !== result.actualId) await start(rally.deviceId);
    })();

    return () => {
      cancelled = true;
      // Invalidate in-flight starts (a counter, not a DOM ref).
      // eslint-disable-next-line react-hooks/exhaustive-deps
      requestRef.current++;
      stopCurrent();
    };
  }, [fail, refreshDevices, start, stopCurrent]);

  // Mac helper auto-connect: while the browser gives no pan/tilt for a Rally on macOS,
  // keep checking for the helper, then swap it in without restarting the video.
  const track = stream?.getVideoTracks()[0] ?? null;
  const awaitingHelper =
    status === 'live' &&
    !!controller &&
    !!track &&
    controller.kind === 'browser' &&
    !controller.getCapabilities().pan &&
    !controller.getCapabilities().tilt &&
    shouldUseHelper(track);

  useEffect(() => {
    if (!awaitingHelper || !track || !controller) return;
    let cancelled = false;
    let busy = false;
    const timer = window.setInterval(async () => {
      if (busy) return;
      busy = true;
      const helper = await connectHelperFor(track);
      busy = false;
      if (!helper) return;
      if (cancelled || controllerRef.current !== controller) {
        helper.dispose();
        return;
      }
      controller.dispose();
      controllerRef.current = helper;
      setController(helper);
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [awaitingHelper, track, controller]);

  // Hot-plug handling.
  useEffect(() => {
    const md = navigator.mediaDevices;
    if (!md?.addEventListener) return;
    const onChange = async () => {
      const list = await refreshDevices();
      const current = deviceIdRef.current;
      const live = streamRef.current !== null;
      const errKind = errorRef.current?.kind;

      if (live && current && !list.some((d) => d.deviceId === current)) {
        stopCurrent();
        fail(UNPLUGGED);
        return;
      }
      if (!live && (errKind === 'unplugged' || errKind === 'not-found')) {
        // Came back (or a Rally was plugged in): reconnect automatically.
        const target = list.find((d) => d.deviceId === current) ?? pickRally(list);
        if (target) void start(target.deviceId);
      }
    };
    md.addEventListener('devicechange', onChange);
    return () => md.removeEventListener('devicechange', onChange);
  }, [fail, refreshDevices, start, stopCurrent]);

  const selectDevice = useCallback((id: string) => void start(id), [start]);
  const retry = useCallback(() => void start(deviceIdRef.current), [start]);

  const deviceLabel =
    devices.find((d) => d.deviceId === deviceId)?.label || track?.label || null;

  return {
    status,
    error,
    devices,
    deviceId,
    deviceLabel,
    stream,
    track,
    controller,
    awaitingHelper,
    selectDevice,
    retry,
  };
}
