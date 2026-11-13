import { HoldButton } from './HoldButton';
import type { Direction } from '../hooks/useKeyboardShortcuts';
import type { PtzCapabilities } from '../ptz';

interface Props {
  caps: PtzCapabilities;
  enabled: boolean;
  onMove: (dir: Direction) => void;
  onZoom: (dir: 1 | -1) => void;
  onHome: () => void;
  stepPct: number;
  onStepPct: (v: number) => void;
  invertPan: boolean;
  onInvertPan: (v: boolean) => void;
  invertTilt: boolean;
  onInvertTilt: (v: boolean) => void;
}

const Arrow = ({ rotate }: { rotate: number }) => (
  <svg viewBox="0 0 24 24" width="26" height="26" style={{ transform: `rotate(${rotate}deg)` }} aria-hidden>
    <path d="M12 5l7 8h-4.5v6h-5v-6H5z" fill="currentColor" />
  </svg>
);

export function MovePanel(p: Props) {
  const pan = p.enabled && !!p.caps.pan;
  const tilt = p.enabled && !!p.caps.tilt;
  const zoom = p.enabled && !!p.caps.zoom;
  const any = pan || tilt || zoom;

  return (
    <section className="panel">
      <h2>Move</h2>
      <div className="move-row">
        <div className="dpad">
          <HoldButton className="btn dpad-up" label="Tilt up (↑)" disabled={!tilt} onAction={() => p.onMove('up')}>
            <Arrow rotate={0} />
          </HoldButton>
          <HoldButton className="btn dpad-left" label="Pan left (←)" disabled={!pan} onAction={() => p.onMove('left')}>
            <Arrow rotate={-90} />
          </HoldButton>
          <button type="button" className="btn dpad-home" title="Home (0)" disabled={!any} onClick={p.onHome}>
            Home
          </button>
          <HoldButton className="btn dpad-right" label="Pan right (→)" disabled={!pan} onAction={() => p.onMove('right')}>
            <Arrow rotate={90} />
          </HoldButton>
          <HoldButton className="btn dpad-down" label="Tilt down (↓)" disabled={!tilt} onAction={() => p.onMove('down')}>
            <Arrow rotate={180} />
          </HoldButton>
        </div>
        <div className="zoom-buttons">
          <HoldButton className="btn" label="Zoom in (+)" disabled={!zoom} onAction={() => p.onZoom(1)}>
            <span className="zoom-glyph">+</span>
          </HoldButton>
          <HoldButton className="btn" label="Zoom out (−)" disabled={!zoom} onAction={() => p.onZoom(-1)}>
            <span className="zoom-glyph">−</span>
          </HoldButton>
        </div>
      </div>

      <label className="field">
        <span className="field-label">
          Step size <output>{p.stepPct}% of range</output>
        </span>
        <input
          type="range"
          min={1}
          max={25}
          step={1}
          value={p.stepPct}
          onChange={(e) => p.onStepPct(Number(e.target.value))}
        />
      </label>

      <div className="toggles">
        <label>
          <input type="checkbox" checked={p.invertPan} onChange={(e) => p.onInvertPan(e.target.checked)} /> Invert pan
        </label>
        <label>
          <input type="checkbox" checked={p.invertTilt} onChange={(e) => p.onInvertTilt(e.target.checked)} /> Invert tilt
        </label>
      </div>
    </section>
  );
}
