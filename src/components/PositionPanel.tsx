import { PTZ_AXES } from '../ptz';
import type { PtzAxis, PtzCapabilities, PtzState } from '../ptz';
import { formatAxis, formatRaw } from '../lib/format';

interface Props {
  caps: PtzCapabilities;
  state: PtzState;
  enabled: boolean;
  onChange: (axis: PtzAxis, value: number) => void;
}

const LABELS: Record<PtzAxis, string> = { pan: 'Pan', tilt: 'Tilt', zoom: 'Zoom' };

export function PositionPanel({ caps, state, enabled, onChange }: Props) {
  return (
    <section className="panel">
      <h2>Position</h2>
      {PTZ_AXES.map((axis) => {
        const range = caps[axis];
        const value = state[axis];
        return (
          <label key={axis} className={`field slider ${range ? '' : 'is-missing'}`}>
            <span className="field-label">
              {LABELS[axis]}
              <output>
                {range ? (
                  <>
                    <strong>{formatAxis(axis, value, range)}</strong>
                    {axis !== 'zoom' && range.max - range.min >= 3600 && (
                      <span className="muted"> ({formatRaw(value)})</span>
                    )}
                  </>
                ) : (
                  <span className="muted">not available</span>
                )}
              </output>
            </span>
            <input
              type="range"
              disabled={!enabled || !range}
              min={range?.min ?? 0}
              max={range?.max ?? 1}
              step={range && range.step > 0 ? range.step : 'any'}
              value={value ?? range?.min ?? 0}
              onChange={(e) => onChange(axis, Number(e.target.value))}
            />
            {range && (
              <span className="range-ends">
                <span>{formatRaw(range.min)}</span>
                <span>step {formatRaw(range.step)}</span>
                <span>{formatRaw(range.max)}</span>
              </span>
            )}
          </label>
        );
      })}
    </section>
  );
}
