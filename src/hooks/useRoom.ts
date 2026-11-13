import { useCallback, useState } from 'react';
import { loadJSON, saveJSON } from '../lib/storage';

const STORAGE_KEY = 'rally-ptz:room';

/** "Ruang Rapat 1" -> "ruang-rapat-1". Matches the API's room format. */
export function slugifyRoom(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function initialRoom(): string | null {
  const fromUrl = slugifyRoom(new URLSearchParams(window.location.search).get('room') ?? '');
  if (fromUrl) return fromUrl;
  const stored = loadJSON<unknown>(STORAGE_KEY, null);
  return typeof stored === 'string' && slugifyRoom(stored) ? slugifyRoom(stored) : null;
}

function writeUrl(room: string | null) {
  try {
    const url = new URL(window.location.href);
    if (room) url.searchParams.set('room', room);
    else url.searchParams.delete('room');
    window.history.replaceState(null, '', url);
  } catch {
    // ignore
  }
}

/**
 * The room whose presets are shared. It comes from ?room= in the link (so a bookmark per room
 * works) or from the last room used in this browser. null = presets stay on this laptop only.
 */
export function useRoom() {
  const [room, setRoomState] = useState<string | null>(() => {
    const r = initialRoom();
    if (r) writeUrl(r);
    return r;
  });

  const setRoom = useCallback((input: string) => {
    const r = slugifyRoom(input) || null;
    setRoomState(r);
    saveJSON(STORAGE_KEY, r);
    writeUrl(r);
  }, []);

  return [room, setRoom] as const;
}
