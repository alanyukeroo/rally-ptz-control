import { useCallback, useState } from 'react';
import { loadJSON, saveJSON } from '../lib/storage';
import type { PtzState } from '../ptz';

export const PRESET_COUNT = 6;

export interface Preset {
  name: string;
  pan?: number;
  tilt?: number;
  zoom?: number;
  savedAt: number;
}

export type PresetSlots = (Preset | null)[];

const storageKey = (label: string) => `rally-ptz:presets:${label}`;

function sanitize(raw: unknown): PresetSlots {
  const out: PresetSlots = Array.from({ length: PRESET_COUNT }, () => null);
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i < PRESET_COUNT; i++) {
    const p = raw[i] as Partial<Preset> | null | undefined;
    if (!p || typeof p !== 'object') continue;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    out[i] = {
      name: typeof p.name === 'string' ? p.name : `Preset ${i + 1}`,
      pan: num(p.pan),
      tilt: num(p.tilt),
      zoom: num(p.zoom),
      savedAt: num(p.savedAt) ?? 0,
    };
  }
  return out;
}

function load(label: string | null): PresetSlots {
  return sanitize(label ? loadJSON<unknown>(storageKey(label), null) : null);
}

/** Preset slots persisted in localStorage, keyed by camera label. */
export function usePresets(deviceLabel: string | null) {
  const [loadedFor, setLoadedFor] = useState(deviceLabel);
  const [slots, setSlots] = useState<PresetSlots>(() => load(deviceLabel));

  // Reload when the camera changes (adjusting state during render; see React docs).
  if (loadedFor !== deviceLabel) {
    setLoadedFor(deviceLabel);
    setSlots(load(deviceLabel));
  }

  const update = useCallback(
    (fn: (prev: PresetSlots) => PresetSlots) => {
      setSlots((prev) => {
        const next = fn(prev);
        if (deviceLabel) saveJSON(storageKey(deviceLabel), next);
        return next;
      });
    },
    [deviceLabel],
  );

  const save = useCallback(
    (index: number, state: PtzState) =>
      update((prev) =>
        prev.map((p, i) =>
          i === index
            ? {
                name: p?.name ?? `Preset ${index + 1}`,
                pan: state.pan,
                tilt: state.tilt,
                zoom: state.zoom,
                savedAt: Date.now(),
              }
            : p,
        ),
      ),
    [update],
  );

  const rename = useCallback(
    (index: number, name: string) =>
      update((prev) => prev.map((p, i) => (i === index && p ? { ...p, name } : p))),
    [update],
  );

  const clear = useCallback(
    (index: number) => update((prev) => prev.map((p, i) => (i === index ? null : p))),
    [update],
  );

  return { slots, save, rename, clear, persistent: deviceLabel !== null };
}
