import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { PresetSlots, PresetSyncStatus } from '../hooks/usePresets';
import type { PtzCapabilities } from '../ptz';
import { formatAxis } from '../lib/format';

interface Props {
  slots: PresetSlots;
  caps: PtzCapabilities;
  enabled: boolean;
  room: string | null;
  status: PresetSyncStatus;
  error: string | null;
  hasPin: boolean;
  autoRecall: number | null;
  canSetRallyHome: boolean;
  /** Shown in the Rally Home box when Home can't be set yet (e.g. Windows helper setup). */
  rallyHomeSetup?: ReactNode;
  homeMsg: { kind: 'busy' | 'ok' | 'error'; text: string } | null;
  onMakeRallyHome: (index: number | null) => void;
  onGoRallyHome: () => void;
  onRoom: (room: string) => void;
  onAutoRecall: (index: number | null) => void;
  onSetPin: (pin: string) => void;
  onRecall: (index: number) => void;
  onSave: (index: number) => void;
  onRename: (index: number, name: string) => void;
  onClear: (index: number) => void;
}

const STATUS_TEXT: Record<PresetSyncStatus, string> = {
  local: 'Saved on this laptop only',
  loading: 'Loading room presets…',
  synced: 'Shared · saved online',
  saving: 'Saving…',
  offline: 'Offline · using the last saved copy',
  locked: 'Locked · PIN needed to save',
  error: 'Couldn’t save',
};

function RoomBar(p: Pick<Props, 'room' | 'status' | 'error' | 'hasPin' | 'onRoom' | 'onSetPin'>) {
  const [draft, setDraft] = useState(p.room ?? '');
  useEffect(() => setDraft(p.room ?? ''), [p.room]);
  const commit = () => {
    if (draft.trim() !== (p.room ?? '')) p.onRoom(draft);
  };
  const lock = () => {
    const pin = window.prompt(
      p.hasPin
        ? 'New PIN for this room (leave empty to remove the PIN):'
        : 'Set a PIN for this room. Anyone can still recall presets, but saving will need the PIN (4+ characters):',
    );
    if (pin !== null) p.onSetPin(pin.trim());
  };
  return (
    <div className="room-bar">
      <label className="room-field">
        <span>Room</span>
        <input
          value={draft}
          placeholder="e.g. ruang-rapat-1"
          maxLength={48}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
          aria-label="Room name for shared presets"
        />
      </label>
      <span className={`sync sync-${p.status}`} title={p.error ?? undefined}>
        {STATUS_TEXT[p.status]}
        {p.room && p.hasPin && p.status === 'synced' ? ' · 🔒' : ''}
      </span>
      {p.room && (p.status === 'synced' || p.status === 'locked') && (
        <button type="button" className="btn small ghost" onClick={lock}>
          {p.hasPin ? 'Change PIN' : 'Lock with PIN'}
        </button>
      )}
    </div>
  );
}

export function PresetPanel(p: Props) {
  const { slots, caps, enabled } = p;
  return (
    <section className="panel">
      <h2>
        Presets <span className="muted small">press 1–6 to recall</span>
      </h2>
      <RoomBar {...p} />
      {!p.room && (
        <p className="room-hint">
          Type a room name to share these presets with every laptop that opens this page for that room, even after the
          Rally is disconnected or Zoom has moved it.
        </p>
      )}

      <ol className="presets">
        {slots.map((preset, i) => (
          <li key={i} className={`preset ${preset ? 'is-set' : 'is-empty'}`}>
            <button
              type="button"
              className="btn preset-recall"
              disabled={!enabled || !preset}
              onClick={() => p.onRecall(i)}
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
                onChange={(e) => p.onRename(i, e.target.value)}
              />
            ) : (
              <span className="preset-name placeholder">Preset {i + 1}</span>
            )}
            <div className="preset-actions">
              <button type="button" className="btn small" disabled={!enabled} onClick={() => p.onSave(i)}>
                {preset ? 'Overwrite' : 'Save here'}
              </button>
              {preset && p.canSetRallyHome && (
                <button
                  type="button"
                  className="btn small ghost"
                  disabled={!enabled || p.homeMsg?.kind === 'busy'}
                  onClick={() => p.onMakeRallyHome(i)}
                  title="Make this preset the Rally’s Home (its power-on position, stored in the camera)"
                >
                  🏠 Home
                </button>
              )}
              {preset && (
                <button
                  type="button"
                  className="btn small ghost"
                  onClick={() => p.onClear(i)}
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

      {(p.canSetRallyHome || p.rallyHomeSetup) && (
        <div className="rally-home">
          <span>
            <b>Rally Home</b> <span className="muted">· stored in the camera, used every time it powers on</span>
          </span>
          {!p.canSetRallyHome && p.rallyHomeSetup}
          {p.canSetRallyHome && (
          <div className="rally-home-actions">
            <button type="button" className="btn small" onClick={p.onGoRallyHome} disabled={p.homeMsg?.kind === 'busy'}>
              Go to Rally Home
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => p.onMakeRallyHome(null)}
              disabled={p.homeMsg?.kind === 'busy'}
            >
              Set current position as Home
            </button>
          </div>
          )}
          {p.homeMsg && (
            <p className={`home-msg home-msg-${p.homeMsg.kind}`} role="status">
              {p.homeMsg.kind === 'busy' && <span className="spinner" aria-hidden />} {p.homeMsg.text}
            </p>
          )}
        </div>
      )}

      <label className="auto-recall">
        <span>When the camera connects</span>
        <select
          value={p.autoRecall ?? ''}
          onChange={(e) => p.onAutoRecall(e.target.value === '' ? null : Number(e.target.value))}
        >
          <option value="">Leave it where it is</option>
          {slots.map((preset, i) =>
            preset ? (
              <option key={i} value={i}>
                Go to {i + 1} · {preset.name}
              </option>
            ) : null,
          )}
        </select>
      </label>
    </section>
  );
}
