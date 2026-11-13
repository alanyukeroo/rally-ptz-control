import { useEffect, useRef } from 'react';

export type Direction = 'up' | 'down' | 'left' | 'right';

export interface ShortcutHandlers {
  move: (dir: Direction) => void;
  zoom: (dir: 1 | -1) => void;
  home: () => void;
  recallPreset: (index: number) => void;
}

function isTypingTarget(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}

const ARROWS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

/**
 * Arrows move, + / - zoom, 0 home, 1–6 recall presets. Shortcuts are ignored
 * while focus is in a form control (sliders keep their own arrow-key behaviour).
 * Held keys repeat at most every `repeatMs`, matching the D-pad hold rate.
 */
export function useKeyboardShortcuts(handlers: ShortcutHandlers, repeatMs = 90) {
  const ref = useRef(handlers);
  useEffect(() => {
    ref.current = handlers;
  });

  useEffect(() => {
    const lastFired = new Map<string, number>();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target as Element) || isTypingTarget(document.activeElement)) return;

      const h = ref.current;
      let action: (() => void) | null = null;
      const arrow = ARROWS[e.key];
      if (arrow) action = () => h.move(arrow);
      else if (e.key === '+' || e.key === '=') action = () => h.zoom(1);
      else if (e.key === '-' || e.key === '_') action = () => h.zoom(-1);
      else if (e.key === '0') action = () => h.home();
      else if (/^[1-6]$/.test(e.key)) action = () => h.recallPreset(Number(e.key) - 1);
      if (!action) return;

      e.preventDefault();
      if (e.repeat) {
        const now = performance.now();
        if (now - (lastFired.get(e.key) ?? 0) < repeatMs) return;
        lastFired.set(e.key, now);
      } else {
        lastFired.set(e.key, performance.now());
      }
      action();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [repeatMs]);
}
