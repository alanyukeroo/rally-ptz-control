import { useCallback, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

interface Props {
  /** Fired once on press, then repeatedly while held. */
  onAction: () => void;
  disabled?: boolean;
  label: string;
  className?: string;
  children: ReactNode;
  /** Delay before auto-repeat starts. A quick click is a single nudge. */
  delayMs?: number;
  intervalMs?: number;
}

export function HoldButton({
  onAction,
  disabled,
  label,
  className,
  children,
  delayMs = 350,
  intervalMs = 90,
}: Props) {
  const actionRef = useRef(onAction);
  useEffect(() => {
    actionRef.current = onAction;
  });
  const timers = useRef<{ delay?: number; repeat?: number }>({});

  const stop = useCallback(() => {
    window.clearTimeout(timers.current.delay);
    window.clearInterval(timers.current.repeat);
    timers.current = {};
  }, []);

  const start = useCallback(() => {
    stop();
    actionRef.current();
    timers.current.delay = window.setTimeout(() => {
      timers.current.repeat = window.setInterval(() => actionRef.current(), intervalMs);
    }, delayMs);
  }, [stop, delayMs, intervalMs]);

  useEffect(() => stop, [stop]);
  useEffect(() => {
    if (disabled) stop();
  }, [disabled, stop]);

  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      title={label}
      disabled={disabled}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start();
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onBlur={stop}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        // detail === 0 means keyboard activation (Enter/Space); pointer presses are handled above.
        if (e.detail === 0) actionRef.current();
      }}
    >
      {children}
    </button>
  );
}
