export type PtzAxis = 'pan' | 'tilt' | 'zoom';

export const PTZ_AXES: readonly PtzAxis[] = ['pan', 'tilt', 'zoom'];

/** Range reported by the device (W3C MediaSettingsRange). */
export interface PtzRange {
  min: number;
  max: number;
  /** Smallest increment the device accepts. 0 when the device doesn't report one. */
  step: number;
}

/** Only axes the device actually exposes are present. */
export type PtzCapabilities = Partial<Record<PtzAxis, PtzRange>>;

export type PtzState = Partial<Record<PtzAxis, number>>;

/**
 * Everything the UI needs to drive a PTZ camera. The UI depends only on this
 * interface, so the browser implementation can later be swapped for a local
 * helper app (see HelperPtzController).
 */
export interface PtzController {
  /** Which backend is in use, for display and debugging. */
  readonly kind: 'browser' | 'helper' | 'native';
  /** True when at least one of pan / tilt / zoom can be controlled. */
  readonly isAvailable: boolean;

  getCapabilities(): PtzCapabilities;
  /** Latest requested (target) position. It may run slightly ahead of the camera. */
  getState(): PtzState;

  setPan(value: number): Promise<void>;
  setTilt(value: number): Promise<void>;
  setZoom(value: number): Promise<void>;
  /** Move several axes in one call (used by presets). Unknown axes are ignored. */
  setState(target: PtzState): Promise<void>;
  /** Pan/tilt to centre, zoom fully out. */
  home(): Promise<void>;
  /**
   * Re-read the camera's real position while idle, so moves made elsewhere (Zoom, another
   * laptop, the camera's own reset) show up in the UI. No-op for backends that can't read it.
   */
  refresh(): Promise<void>;
  /**
   * Position stored in the camera itself (the Rally's Home / power-on position), when the backend
   * can reach it. Absent otherwise, so the UI hides those buttons.
   */
  readonly deviceHome?: DeviceHome;

  subscribe(listener: (state: PtzState) => void): () => void;
  onError(listener: (error: Error) => void): () => void;
  dispose(): void;
}

/** The camera's own Home position (what holding Home on the Rally remote saves). */
export interface DeviceHome {
  /** Optionally move to `target` first, wait until the camera gets there, then save it as Home. */
  set(target?: PtzState): Promise<void>;
  /** Move the camera to its saved Home. */
  go(): Promise<void>;
}
