import type { PresetSlots } from '../hooks/usePresets';
import type { PtzCapabilities } from '../ptz';
import { formatAxis } from '../lib/format';

interface Props {
  slots: PresetSlots;
  caps: PtzCapabilities;
  enabled: boolean;
  persistent: boolean;
  onRecall: (index: number) => void;
  onSave: (index: number) => void;
  onRename: (index: number, name: string) => void;
  onClear: (index: number) => void;
}

export function PresetPanel({ slots, caps, enabled, persistent, onRecall, onSave, onRename, onClear }: Props) {
  return (
    <section className="panel">
      <h2>
        Presets
        <span className="muted small"> press 1–6 to recall{persistent ? '' : ' · saved only for this session'}</span>
      </h2>
      <ol className="presets">
        {slots.map((preset, i) => (
          <li key={i} className={`preset ${preset ? 'is-set' : 'is-empty'}`}>
            <button
              type="button"
              className="btn preset-recall"
              disabled={!enabled || !preset}
              onClick={() => onRecall(i)}
              title={preset ? `Recall “${preset.name}” (${i + 1})` : 'Empty slot'}
            >
              <span className="preset-key">{i + 1}</span>
              <span className="preset-values">
                {preset
                  ? [
                      caps.pan && `P ${formatAxis('pan', preset.pan, caps.pan)}`,
                      caps.tilt && `T ${formatAxis('tilt', preset.tilt, caps.tilt)}`,
                      caps.zoom && `Z ${formatAxis('zoom', preset.zoom, caps.zoom)}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : 'Empty'}
              </span>
            </button>
            {preset ? (
              <input
                className="preset-name"
                value={preset.name}
                maxLength={40}
                aria-label={`Name of preset ${i + 1}`}
                onChange={(e) => onRename(i, e.target.value)}
              />
            ) : (
              <span className="preset-name placeholder">Preset {i + 1}</span>
            )}
            <div className="preset-actions">
              <button type="button" className="btn small" disabled={!enabled} onClick={() => onSave(i)}>
                {preset ? 'Overwrite' : 'Save here'}
              </button>
              {preset && (
                <button
                  type="button"
                  className="btn small ghost"
                  onClick={() => onClear(i)}
                  aria-label={`Clear preset ${i + 1}`}
                  title="Clear"
                >
                  ✕
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
