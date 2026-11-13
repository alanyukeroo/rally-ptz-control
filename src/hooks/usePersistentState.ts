import { useEffect, useState } from 'react';
import { loadJSON, saveJSON } from '../lib/storage';

/** useState backed by localStorage. Falls back to `initial` when the stored value has the wrong type. */
export function usePersistentState<T extends string | number | boolean>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    const stored = loadJSON<unknown>(key, undefined);
    return typeof stored === typeof initial ? (stored as T) : initial;
  });
  useEffect(() => {
    saveJSON(key, value);
  }, [key, value]);
  return [value, setValue] as const;
}
