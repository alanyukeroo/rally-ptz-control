import type { PtzAxis, PtzRange } from './types';

/** Clamp into [min, max] and snap to the device's step grid. */
export function clampSnap(value: number, range: PtzRange): number {
  const clamped = Math.min(range.max, Math.max(range.min, value));
  if (!(range.step > 0)) return clamped;
  const snapped = range.min + Math.round((clamped - range.min) / range.step) * range.step;
  // toFixed guards against float drift like 0.30000000000000004
  return Math.min(range.max, Math.max(range.min, Number(snapped.toFixed(6))));
}

/** Home position: pan/tilt centred (0 when the range contains it), zoom fully out. */
export function homeValue(axis: PtzAxis, range: PtzRange): number {
  if (axis === 'zoom') return range.min;
  const centre = range.min <= 0 && range.max >= 0 ? 0 : (range.min + range.max) / 2;
  return clampSnap(centre, range);
}

/** One nudge = `percent` of the full range, but never less than one device step. */
export function nudgeAmount(range: PtzRange, percent: number): number {
  const raw = ((range.max - range.min) * percent) / 100;
  return Math.max(range.step > 0 ? range.step : 0, raw);
}

/** 0–100 position within the range. */
export function percentOf(value: number, range: PtzRange): number {
  return ((value - range.min) / (range.max - range.min)) * 100;
}
