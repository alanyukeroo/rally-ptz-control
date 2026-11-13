import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCamera, isRallyLabel } from './hooks/useCamera';
import { usePtzAutoSync, usePtzError, usePtzState } from './hooks/usePtz';
import { usePersistentState } from './hooks/usePersistentState';
import { usePresets } from './hooks/usePresets';
import { useRoom } from './hooks/useRoom';
import { useEnvInfo } from './hooks/useEnvInfo';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import type { Direction } from './hooks/useKeyboardShortcuts';
import { getPtzSupport, isMac } from './lib/env';
import { formatAxis } from './lib/format';
import { homeValue, nudgeAmount, PTZ_AXES, removeMacHelper } from './ptz';
import type { PtzAxis, PtzCapabilities, PtzController } from './ptz';
import { VideoPreview } from './components/VideoPreview';
import { MovePanel } from './components/MovePanel';
import { PositionPanel } from './components/PositionPanel';
import { PresetPanel } from './components/PresetPanel';
import { StatusMessages } from './components/StatusMessages';
import { DebugPanel } from './components/DebugPanel';
import { QuickGuide } from './components/QuickGuide';
import { AdvancedPanel } from './components/AdvancedPanel';
import { WindowsHelperSetup } from './components/WindowsHelperSetup';
import { useDeviceHome } from './hooks/useDeviceHome';

const NO_CAPS: PtzCapabilities = {};

export default function App() {
  const cam = useCamera();
  const env = useEnvInfo();
  const support = useMemo(() => getPtzSupport(), []);
  const ctrl = cam.controller;
  const caps = useMemo(() => ctrl?.getCapabilities() ?? NO_CAPS, [ctrl]);
  const ptz = usePtzState(ctrl);
  const ptzError = usePtzError(ctrl);
  usePtzAutoSync(ctrl);
  const [room, setRoom] = useRoom();
  const presets = usePresets(cam.deviceLabel, room);

  const [stepPct, setStepPct] = usePersistentState<number>('rally-ptz:stepPct', 5);
  // Quick guide: opens by itself on the first visit; the header button brings it back.
  const [guideOpen, setGuideOpen] = usePersistentState<boolean>('rally-ptz:guideOpen', true);
  const [invertPan, setInvertPan] = usePersistentState<boolean>('rally-ptz:invertPan', false);
  const [invertTilt, setInvertTilt] = usePersistentState<boolean>('rally-ptz:invertTilt', false);

  const live = cam.status === 'live' && !!ctrl;

  const nudge = useCallback(
    (axis: PtzAxis, dir: 1 | -1) => {
      const range = caps[axis];
      if (!ctrl || !range) return;
      // Build on the latest target (not the last reported value) so held moves stay smooth.
      const current = ctrl.getState()[axis] ?? homeValue(axis, range);
      void ctrl.setState({ [axis]: current + dir * nudgeAmount(range, stepPct) });
    },
    [ctrl, caps, stepPct],
  );

  const move = useCallback(
    (d: Direction) => {
      // Spec: positive pan turns clockwise seen from above (right), positive tilt points up.
      if (d === 'left') nudge('pan', invertPan ? 1 : -1);
      if (d === 'right') nudge('pan', invertPan ? -1 : 1);
      if (d === 'up') nudge('tilt', invertTilt ? -1 : 1);
      if (d === 'down') nudge('tilt', invertTilt ? 1 : -1);
    },
    [nudge, invertPan, invertTilt],
  );

  const zoom = useCallback((dir: 1 | -1) => nudge('zoom', dir), [nudge]);
  const home = useCallback(() => void ctrl?.home(), [ctrl]);

  const setAxis = useCallback(
    (axis: PtzAxis, value: number) => {
      if (axis === 'pan') void ctrl?.setPan(value);
      if (axis === 'tilt') void ctrl?.setTilt(value);
      if (axis === 'zoom') void ctrl?.setZoom(value);
    },
    [ctrl],
  );

  const recall = useCallback(
    (i: number) => {
      const p = presets.slots[i];
      if (p && ctrl) void ctrl.setState({ pan: p.pan, tilt: p.tilt, zoom: p.zoom });
    },
    [ctrl, presets.slots],
  );

  const savePreset = useCallback(
    (i: number) => {
      if (ctrl) presets.save(i, ctrl.getState());
    },
    [ctrl, presets],
  );

  useKeyboardShortcuts({ move, zoom, home, recallPreset: recall });

  // The Rally's own Home (power-on position), set through the Mac or Windows helper like the Rally remote does.
  const rallyHome = useDeviceHome(ctrl, cam.track);
  const deviceHome = rallyHome.deviceHome;
  const [homeMsg, setHomeMsg] = useState<{ kind: 'busy' | 'ok' | 'error'; text: string } | null>(null);
  const [homeSaved, setHomeSaved] = useState(false);
  const makeRallyHome = useCallback(
    async (i: number | null) => {
      if (!deviceHome) return;
      const p = i === null ? null : presets.slots[i];
      const what = p ? `“${p.name}”` : 'the current position';
      const ok = window.confirm(
        `Make ${what} the Rally’s Home?\n\n` +
          (p ? 'The camera moves there, then ' : 'The Rally ') +
          'saves it as its power-on position, like holding Home on the Rally remote. ' +
          'Everyone who uses the Rally afterwards starts there, on any laptop.',
      );
      if (!ok) return;
      setHomeMsg({ kind: 'busy', text: p ? `Moving to ${what} and saving it as Home…` : 'Saving as Home…' });
      try {
        await deviceHome.set(p ? { pan: p.pan, tilt: p.tilt, zoom: p.zoom } : undefined);
        setHomeMsg({ kind: 'ok', text: `Saved: ${what} is now the Rally’s Home. The Rally beeps to confirm.` });
        setHomeSaved(true);
      } catch (e) {
        setHomeMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
      }
    },
    [deviceHome, presets.slots],
  );
  const goRallyHome = useCallback(async () => {
    try {
      await deviceHome?.go();
      setHomeMsg(null);
    } catch (e) {
      setHomeMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
  }, [deviceHome]);

  // Auto-recall: once per connected camera (each new controller), go to the chosen preset.
  // This puts the Rally back after it was unplugged, moved by Zoom, or used on another laptop.
  const autoRecalledFor = useRef<PtzController | null>(null);
  useEffect(() => {
    if (!ctrl || !ctrl.isAvailable || !presets.loaded) return;
    if (autoRecalledFor.current === ctrl) return;
    autoRecalledFor.current = ctrl;
    const i = presets.autoRecall;
    const p = i === null ? null : presets.slots[i];
    if (p) void ctrl.setState({ pan: p.pan, tilt: p.tilt, zoom: p.zoom });
  }, [ctrl, presets.loaded, presets.autoRecall, presets.slots]);

  const isRally = !!cam.deviceLabel && isRallyLabel(cam.deviceLabel);
  const errorText = cam.error ? `${cam.error.kind}${cam.error.name ? ` (${cam.error.name})` : ''}` : null;

  const overlay =
    cam.status === 'starting' ? (
      <span>Starting camera… If Chrome asks, choose <b>Allow</b> to use and move your camera.</span>
    ) : cam.status === 'error' ? (
      <span>No video</span>
    ) : (
      <span>Waiting for camera…</span>
    );

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden>
            ◎
          </span>
          Rally PTZ
        </div>
        <label className="device-select">
          <span className="sr-only">Camera</span>
          <select
            value={cam.deviceId ?? ''}
            onChange={(e) => cam.selectDevice(e.target.value)}
            disabled={cam.devices.length === 0}
          >
            {!cam.deviceId && <option value="">Select a camera…</option>}
            {cam.devices.map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `Camera ${i + 1}`}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={`btn small ${guideOpen ? '' : 'ghost'}`}
          onClick={() => setGuideOpen(!guideOpen)}
          aria-expanded={guideOpen}
        >
          Guide
        </button>
        <span className={`pill pill-${cam.status}`}>
          {cam.status === 'live'
            ? ctrl?.kind === 'helper'
              ? 'Live · Mac helper'
              : 'Live'
            : cam.status === 'starting'
              ? 'Connecting'
              : cam.status === 'error'
                ? 'Error'
                : 'Idle'}
        </span>
      </header>

      <StatusMessages
        support={support}
        status={cam.status}
        error={cam.error}
        controller={ctrl}
        caps={caps}
        deviceLabel={cam.deviceLabel}
        isRally={isRally}
        hasDevices={cam.devices.length > 0}
        browser={env.browser}
        os={env.os}
        ptzPermission={env.ptzPermission}
        ptzError={ptzError}
        awaitingHelper={cam.awaitingHelper}
        onRetry={cam.retry}
      />

      {guideOpen && (
        <QuickGuide
          onClose={() => setGuideOpen(false)}
          state={{
            isMac: isMac(env.os),
            cameraLive: cam.status === 'live',
            isRally,
            helperConnected: ctrl?.kind === 'helper' || rallyHome.windowsConnected,
            rallyHomeAvailable: !!deviceHome,
            canMove: live && !!ctrl?.isAvailable,
            hasPreset: presets.slots.some(Boolean),
            homeSaved,
          }}
        />
      )}

      <main className="layout">
        <div className="stage">
          <VideoPreview stream={cam.stream} overlay={overlay}>
            {live && ctrl.isAvailable && (
              <div className="readout">
                {PTZ_AXES.filter((a) => caps[a]).map((a) => (
                  <span key={a}>
                    {a[0].toUpperCase()} <b>{formatAxis(a, ptz[a], caps[a])}</b>
                  </span>
                ))}
              </div>
            )}
          </VideoPreview>
          <PresetPanel
            slots={presets.slots}
            caps={caps}
            enabled={live && ctrl.isAvailable}
            room={room}
            status={presets.status}
            error={presets.error}
            hasPin={presets.hasPin}
            autoRecall={presets.autoRecall}
            onRoom={setRoom}
            onAutoRecall={presets.setAutoRecall}
            onSetPin={(pin) => void presets.setPin(pin)}
            canSetRallyHome={live && !!deviceHome}
            rallyHomeSetup={
              live && rallyHome.windowsSetupAvailable ? (
                <WindowsHelperSetup wanted={rallyHome.windowsWanted} onStart={rallyHome.startWindowsSetup} />
              ) : null
            }
            homeMsg={homeMsg}
            onMakeRallyHome={(i) => void makeRallyHome(i)}
            onGoRallyHome={() => void goRallyHome()}
            onRecall={recall}
            onSave={savePreset}
            onRename={presets.rename}
            onClear={presets.clear}
          />
        </div>

        <aside className="controls">
          <MovePanel
            caps={caps}
            enabled={live}
            onMove={move}
            onZoom={zoom}
            onHome={home}
            stepPct={stepPct}
            onStepPct={setStepPct}
            invertPan={invertPan}
            onInvertPan={setInvertPan}
            invertTilt={invertTilt}
            onInvertTilt={setInvertTilt}
          />
          <PositionPanel caps={caps} state={ptz} enabled={live} onChange={setAxis} />
          <section className="panel shortcuts">
            <h2>Keyboard</h2>
            <ul>
              <li><kbd>←</kbd><kbd>→</kbd><kbd>↑</kbd><kbd>↓</kbd> pan / tilt</li>
              <li><kbd>+</kbd><kbd>−</kbd> zoom</li>
              <li><kbd>0</kbd> home</li>
              <li><kbd>1</kbd>–<kbd>6</kbd> presets</li>
            </ul>
          </section>
        </aside>
      </main>

      <DebugPanel
        env={env}
        support={support}
        status={cam.status}
        errorText={errorText}
        devices={cam.devices}
        deviceId={cam.deviceId}
        deviceLabel={cam.deviceLabel}
        track={cam.track}
        controller={ctrl}
        ptzState={ptz}
      />

      <AdvancedPanel
        helperConnected={ctrl?.kind === 'helper' || rallyHome.windowsConnected}
        onRemoveHelper={async () => {
          await removeMacHelper();
          // Give it a moment to exit, then reconnect: the page falls back to the one-time setup.
          await new Promise((r) => setTimeout(r, 1500));
          cam.retry();
        }}
      />
    </div>
  );
}
