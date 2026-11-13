import type { ReactNode } from 'react';
import type { CameraError, CameraStatus } from '../hooks/useCamera';
import type { PtzCapabilities, PtzController } from '../ptz';
import { browserSupportsPanTilt, isMac } from '../lib/env';
import { isTauri } from '../ptz';
import type { PtzSupport } from '../lib/env';
import { MacHelperSetup } from './MacHelperSetup';

interface Message {
  id: string;
  level: 'error' | 'warn' | 'info';
  title: string;
  body?: ReactNode;
  action?: { label: string; onClick: () => void };
}

interface Props {
  support: PtzSupport;
  status: CameraStatus;
  error: CameraError | null;
  controller: PtzController | null;
  caps: PtzCapabilities;
  deviceLabel: string | null;
  isRally: boolean;
  hasDevices: boolean;
  browser: string;
  os: string;
  ptzPermission: string;
  ptzError: string | null;
  /** macOS + Rally without PTZ: show the one-time helper setup. */
  awaitingHelper: boolean;
  onRetry: () => void;
}

function errorMessage(e: CameraError, onRetry: () => void): Message {
  const retry = { label: 'Try again', onClick: onRetry };
  switch (e.kind) {
    case 'insecure':
      return {
        id: 'err',
        level: 'error',
        title: 'This page needs a secure connection',
        body: 'Camera access only works over HTTPS or on http://localhost.',
      };
    case 'no-media-devices':
      return {
        id: 'err',
        level: 'error',
        title: 'Camera access isn’t available in this browser',
        body: 'Please open this in Chrome or Edge.',
      };
    case 'permission':
      return {
        id: 'err',
        level: 'error',
        title: 'Camera permission was blocked',
        body: (
          <>
            Click the camera icon in the address bar (or the site settings icon), allow <b>Camera</b> and{' '}
            <b>“Use and move your camera”</b>, then try again. On macOS also check System Settings → Privacy
            &amp; Security → Camera for your browser.
          </>
        ),
        action: retry,
      };
    case 'busy':
      return {
        id: 'err',
        level: 'error',
        title: 'The camera is in use by another app',
        body: 'Close Zoom, Teams, Meet in another tab, Logi Tune or any other app using the Rally, then try again.',
        action: retry,
      };
    case 'not-found':
      return {
        id: 'err',
        level: 'error',
        title: 'No camera found',
        body: 'Connect the Rally over USB. It reconnects automatically when it shows up.',
        action: retry,
      };
    case 'unplugged':
      return {
        id: 'err',
        level: 'error',
        title: 'Camera disconnected',
        body: 'The camera was unplugged or turned off. It reconnects automatically when it’s plugged back in.',
        action: retry,
      };
    default:
      return {
        id: 'err',
        level: 'error',
        title: 'Couldn’t start the camera',
        body: `${e.name ? `${e.name}: ` : ''}${e.message}`,
        action: retry,
      };
  }
}

export function StatusMessages(p: Props) {
  const messages: Message[] = [];
  // In the desktop app PTZ goes through native code, whatever the WebView engine supports.
  const browserOk = browserSupportsPanTilt(p.support) || isTauri();

  if (!browserOk) {
    messages.push({
      id: 'browser',
      level: 'error',
      title: 'Please open this in Chrome or Edge',
      body:
        'This browser doesn’t support the Camera Pan/Tilt/Zoom API (Safari and Firefox don’t). ' +
        'The preview may work, but the camera can’t be moved from here.',
    });
  }

  if (p.error) messages.push(errorMessage(p.error, p.onRetry));

  if (p.awaitingHelper) {
    messages.push({
      id: 'mac-setup',
      level: 'info',
      title: 'One-time setup to move the Rally from this Mac',
      body: (
        <>
          macOS doesn’t let browsers control the Rally’s pan, tilt and zoom, so a tiny helper does it for this page.
          <MacHelperSetup />
        </>
      ),
    });
  } else if (p.status === 'live' && p.controller && browserOk && !p.caps.pan && !p.caps.tilt) {
    const label = p.deviceLabel ? `“${p.deviceLabel}”` : 'this camera';
    messages.push({
      id: 'no-pantilt',
      level: 'warn',
      title: p.caps.zoom ? 'Pan/tilt not available. Zoom still works.' : 'PTZ controls aren’t available',
      body: (
        <>
          {p.browser} on {p.os} isn’t exposing pan/tilt for {label}.
          {isTauri() ? (
            <> Rally Control couldn’t reach the camera’s controls. Unplug and reconnect the Rally, then press Reconnect.</>
          ) : isMac(p.os) && p.isRally ? (
            <>
              {' '}macOS doesn’t pass the Rally’s controls to the browser. Start the local helper in a terminal,
              then press Reconnect:
              <pre className="cmd">npm run helper</pre>
            </>
          ) : (
            <>
              {' '}Possible causes:
              <ul>
                {p.ptzPermission === 'denied' && (
                  <li>The “move your camera” permission is blocked for this site.</li>
                )}
                {isMac(p.os) && <li>macOS often doesn’t pass PTZ controls through to the browser.</li>}
                {p.isRally && <li>The Rally’s own power adapter isn’t connected.</li>}
                {!p.isRally && <li>This camera may not support PTZ.</li>}
              </ul>
            </>
          )}
          Open the debug panel below to compare capabilities between machines.
        </>
      ),
      action: { label: 'Reconnect', onClick: p.onRetry },
    });
  }

  if (p.status === 'live' && p.hasDevices && p.deviceLabel && !p.isRally) {
    messages.push({
      id: 'not-rally',
      level: 'info',
      title: 'No Rally camera selected',
      body: `Using “${p.deviceLabel}”. Pick the Rally from the camera menu if it’s connected.`,
    });
  }

  if (p.ptzError) {
    messages.push({ id: 'ptz-error', level: 'warn', title: 'The camera rejected a move', body: p.ptzError });
  }

  if (messages.length === 0) return null;
  return (
    <div className="messages" role="status" aria-live="polite">
      {messages.map((m) => (
        <div key={m.id} className={`message message-${m.level}`}>
          <div className="message-text">
            <strong>{m.title}</strong>
            {m.body && <div className="message-body">{m.body}</div>}
          </div>
          {m.action && (
            <button type="button" className="btn small" onClick={m.action.onClick}>
              {m.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
