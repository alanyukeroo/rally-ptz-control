import type { PtzAxis, PtzRange } from '../ptz';

function trim(n: number, digits: number): string {
  return Number(n.toFixed(digits)).toString();
}

/**
 * The spec defines pan/tilt in arc-seconds (3600 per degree). When the range looks like
 * arc-seconds, show degrees too. Some drivers report other units, so the raw value is always shown.
 */
export function formatAxis(axis: PtzAxis, value: number | undefined, range?: PtzRange): string {
  if (value === undefined) return '–';
  if (axis !== 'zoom' && range && range.max - range.min >= 3600) {
    return `${trim(value / 3600, 1)}°`;
  }
  return trim(value, 2);
}

export function formatRaw(value: number | undefined): string {
  return value === undefined ? '–' : trim(value, 3);
}
