import { useCallback, useEffect, useRef, useState } from 'react';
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

/** Where presets live and how syncing is going. */
export type PresetSyncStatus =
  | 'local' // no room: this browser only
  | 'loading'
  | 'synced'
  | 'saving'
  | 'offline' // room set but the server isn't reachable/configured: using the cached copy
  | 'locked' // room has a PIN and we don't have the right one
  | 'error';

interface Doc {
  slots: PresetSlots;
  autoRecall: number | null;
}

const localKey = (label: string) => `rally-ptz:presets:${label}`;
const localAutoKey = (label: string) => `rally-ptz:autoRecall:${label}`;
const cacheKey = (room: string) => `rally-ptz:room-cache:${room}`;
const pinKey = (room: string) => `rally-ptz:pin:${room}`;

function emptySlots(): PresetSlots {
  return Array.from({ length: PRESET_COUNT }, () => null);
}

function sanitize(raw: unknown): PresetSlots {
  const out = emptySlots();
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

function sanitizeAuto(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < PRESET_COUNT ? v : null;
}

function loadLocal(label: string | null): Doc {
  if (!label) return { slots: emptySlots(), autoRecall: null };
  return {
    slots: sanitize(loadJSON<unknown>(localKey(label), null)),
    autoRecall: sanitizeAuto(loadJSON<unknown>(localAutoKey(label), null)),
  };
}

function loadCache(room: string): Doc | null {
  const raw = loadJSON<{ slots?: unknown; autoRecall?: unknown } | null>(cacheKey(room), null);
  return raw ? { slots: sanitize(raw.slots), autoRecall: sanitizeAuto(raw.autoRecall) } : null;
}

const apiUrl = (room: string) => `/api/presets?room=${encodeURIComponent(room)}`;

/**
 * Preset slots. With a room they're shared through /api/presets (Vercel + Redis), cached
 * locally for offline use. Without a room they stay in this browser, keyed by camera label.
 */
export function usePresets(deviceLabel: string | null, room: string | null) {
  const [doc, setDoc] = useState<Doc>(() => (room ? (loadCache(room) ?? loadLocal(null)) : loadLocal(deviceLabel)));
  const [status, setStatus] = useState<PresetSyncStatus>(room ? 'loading' : 'local');
  const [error, setError] = useState<string | null>(null);
  const [hasPin, setHasPin] = useState(false);
  const [loaded, setLoaded] = useState(!room);

  const docRef = useRef(doc);
  const pushTimer = useRef<number | undefined>(undefined);
  const scopeRef = useRef({ room, deviceLabel });

  // (Re)load whenever the room or camera changes.
  useEffect(() => {
    scopeRef.current = { room, deviceLabel };
    window.clearTimeout(pushTimer.current);
    setError(null);
    if (!room) {
      const d = loadLocal(deviceLabel);
      docRef.current = d;
      setDoc(d);
      setStatus('local');
      setHasPin(false);
      setLoaded(true);
      return;
    }
    let cancelled = false;
    const cached = loadCache(room) ?? { slots: emptySlots(), autoRecall: null };
    docRef.current = cached;
    setDoc(cached);
    setStatus('loading');
    setLoaded(false);
    void (async () => {
      try {
        const res = await fetch(apiUrl(room), { cache: 'no-store', signal: AbortSignal.timeout(6000) });
        const body = (await res.json().catch(() => ({}))) as {
          presets?: unknown;
          autoRecall?: unknown;
          hasPin?: boolean;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
        const d: Doc = body.presets
          ? { slots: sanitize(body.presets), autoRecall: sanitizeAuto(body.autoRecall) }
          : cached; // new room: keep whatever was cached (usually empty)
        docRef.current = d;
        setDoc(d);
        saveJSON(cacheKey(room), d);
        setHasPin(!!body.hasPin);
        setStatus('synced');
      } catch (e) {
        if (cancelled) return;
        setStatus('offline');
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [room, deviceLabel]);

  /** Send the latest doc to the server. `extra` can carry newPin. Asks for the PIN when needed. */
  const push = useCallback(async (extra: { newPin?: string } = {}, askedPin = false): Promise<boolean> => {
    const { room: r } = scopeRef.current;
    if (!r) return true;
    setStatus('saving');
    const pin = loadJSON<string>(pinKey(r), '');
    try {
      const res = await fetch(apiUrl(r), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presets: docRef.current.slots, autoRecall: docRef.current.autoRecall, pin, ...extra }),
        signal: AbortSignal.timeout(8000),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; hasPin?: boolean; pinRequired?: boolean };
      if (scopeRef.current.room !== r) return false;
      if (res.status === 401 && body.pinRequired) {
        if (!askedPin) {
          const entered = window.prompt(`Room “${r}” is locked. Enter its PIN to save:`);
          if (entered) {
            saveJSON(pinKey(r), entered);
            return push(extra, true);
          }
        }
        setStatus('locked');
        setError(body.error || 'PIN required');
        return false;
      }
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      saveJSON(cacheKey(r), docRef.current);
      if (extra.newPin !== undefined) saveJSON(pinKey(r), extra.newPin);
      setHasPin(!!body.hasPin);
      setStatus('synced');
      setError(null);
      return true;
    } catch (e) {
      if (scopeRef.current.room !== r) return false;
      setStatus('error');
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  }, []);

  /** Apply a change locally, persist it, and (for rooms) sync it shortly after. */
  const update = useCallback(
    (fn: (prev: Doc) => Doc, debounceMs = 0) => {
      const next = fn(docRef.current);
      docRef.current = next;
      setDoc(next);
      const { room: r, deviceLabel: label } = scopeRef.current;
      if (!r) {
        if (label) {
          saveJSON(localKey(label), next.slots);
          saveJSON(localAutoKey(label), next.autoRecall);
        }
        return;
      }
      saveJSON(cacheKey(r), next);
      window.clearTimeout(pushTimer.current);
      pushTimer.current = window.setTimeout(() => void push(), debounceMs);
    },
    [push],
  );

  const save = useCallback(
    (index: number, state: PtzState) =>
      update((prev) => ({
        ...prev,
        slots: prev.slots.map((p, i) =>
          i === index
            ? { name: p?.name ?? `Preset ${index + 1}`, pan: state.pan, tilt: state.tilt, zoom: state.zoom, savedAt: Date.now() }
            : p,
        ),
      })),
    [update],
  );

  const rename = useCallback(
    (index: number, name: string) =>
      update(
        (prev) => ({ ...prev, slots: prev.slots.map((p, i) => (i === index && p ? { ...p, name } : p)) }),
        800, // typing: wait until they pause
      ),
    [update],
  );

  const clear = useCallback(
    (index: number) =>
      update((prev) => ({
        slots: prev.slots.map((p, i) => (i === index ? null : p)),
        autoRecall: prev.autoRecall === index ? null : prev.autoRecall,
      })),
    [update],
  );

  const setAutoRecall = useCallback(
    (index: number | null) => update((prev) => ({ ...prev, autoRecall: index })),
    [update],
  );

  /** Lock the room with a PIN (empty string removes it). */
  const setPin = useCallback((newPin: string) => push({ newPin }), [push]);

  // Flush a pending rename when leaving the page.
  useEffect(() => {
    const flush = () => {
      if (pushTimer.current !== undefined) {
        window.clearTimeout(pushTimer.current);
        void push();
      }
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [push]);

  return {
    slots: doc.slots,
    autoRecall: doc.autoRecall,
    save,
    rename,
    clear,
    setAutoRecall,
    setPin,
    room,
    status,
    error,
    hasPin,
    /** True once the first load for this room/camera finished (cached or remote). */
    loaded,
    persistent: !!room || deviceLabel !== null,
  };
}
