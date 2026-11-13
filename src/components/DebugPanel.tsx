import { useState } from 'react';
import type { EnvInfo } from '../hooks/useEnvInfo';
import type { PtzSupport } from '../lib/env';
import type { PtzController, PtzState } from '../ptz';

interface Props {
  env: EnvInfo;
  support: PtzSupport;
  status: string;
  errorText: string | null;
  devices: MediaDeviceInfo[];
  deviceId: string | null;
  deviceLabel: string | null;
  track: MediaStreamTrack | null;
  controller: PtzController | null;
  /** Passed in so the panel re-renders (and re-reads settings) on every move. */
  ptzState: PtzState;
}

function safe<T>(fn: () => T): T | string {
  try {
    return fn();
  } catch (e) {
    return `error: ${e instanceof Error ? e.message : String(e)}`;
  }
}

export function DebugPanel(p: Props) {
  const [copied, setCopied] = useState(false);

  const report = {
    time: new Date().toISOString(),
    browser: p.env.browser,
    os: p.env.os,
    userAgent: p.env.userAgent,
    secureContext: p.env.secureContext,
    permissions: { camera: p.env.cameraPermission, cameraPanTiltZoom: p.env.ptzPermission },
    supportedConstraints: p.support,
    status: p.status,
    error: p.errorText,
    device: { label: p.deviceLabel, deviceId: p.deviceId },
    devices: p.devices.map((d) => ({ label: d.label || '(no label yet)', deviceId: d.deviceId.slice(0, 12) })),
    controller: p.controller
      ? {
          kind: p.controller.kind,
          isAvailable: p.controller.isAvailable,
          capabilities: p.controller.getCapabilities(),
          target: p.ptzState,
        }
      : null,
    trackCapabilities: p.track ? safe(() => p.track!.getCapabilities()) : null,
    trackSettings: p.track ? safe(() => p.track!.getSettings()) : null,
    trackReadyState: p.track?.readyState ?? null,
  };
  const json = JSON.stringify(report, null, 2);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard blocked; the text is still selectable
    }
  };

  const row = (k: string, v: string | null | undefined) => (
    <>
      <dt>{k}</dt>
      <dd>{v || '–'}</dd>
    </>
  );

  return (
    <details className="panel debug">
      <summary>
        Debug info <span className="muted small">(for comparing Windows vs Mac)</span>
      </summary>
      <div className="debug-body">
        <dl className="kv">
          {row('Browser', p.env.browser)}
          {row('OS', p.env.os)}
          {row('Device', p.deviceLabel)}
          {row('Status', p.status + (p.errorText ? ` · ${p.errorText}` : ''))}
          {row(
            'PTZ constraints known',
            `pan ${p.support.pan ? '✓' : '✗'} · tilt ${p.support.tilt ? '✓' : '✗'} · zoom ${p.support.zoom ? '✓' : '✗'}`,
          )}
          {row('Permission', `camera: ${p.env.cameraPermission} · pan/tilt/zoom: ${p.env.ptzPermission}`)}
          {row(
            'Controller',
            p.controller ? `${p.controller.kind} · available: ${p.controller.isAvailable}` : null,
          )}
        </dl>
        <div className="debug-cols">
          <div>
            <h3>track.getCapabilities()</h3>
            <pre>{JSON.stringify(report.trackCapabilities, null, 2)}</pre>
          </div>
          <div>
            <h3>track.getSettings()</h3>
            <pre>{JSON.stringify(report.trackSettings, null, 2)}</pre>
          </div>
        </div>
        <button type="button" className="btn small" onClick={copy}>
          {copied ? 'Copied ✓' : 'Copy full report as JSON'}
        </button>
      </div>
    </details>
  );
}
