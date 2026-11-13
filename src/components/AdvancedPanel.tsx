import { useState } from 'react';

interface Props {
  isMac: boolean;
  helperConnected: boolean;
  onRemoveHelper: () => Promise<void>;
}

/** Collapsed testing tools at the bottom of the page: start over as a brand-new user. */
export function AdvancedPanel({ isMac, helperConnected, onRemoveHelper }: Props) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const removeHelper = async () => {
    if (
      !window.confirm(
        'Remove the Rally PTZ helper from this Mac?\n\nIt stops, its files and auto-start are deleted, and this page goes ' +
          'back to the one-time setup. The Rally’s saved Home is not affected.',
      )
    )
      return;
    setBusy(true);
    setMsg('Removing the helper…');
    try {
      await onRemoveHelper();
      setMsg('Helper removed. This page now shows the one-time setup again.');
    } catch (e) {
      setMsg(`Couldn’t remove it: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const resetPage = () => {
    if (!window.confirm('Clear this page’s saved settings in this browser (presets, guide, step size, room)?')) return;
    try {
      for (const key of Object.keys(window.localStorage)) {
        if (key.startsWith('rally-ptz:')) window.localStorage.removeItem(key);
      }
    } catch {
      // storage blocked: nothing to clear
    }
    window.location.reload();
  };

  return (
    <details className="panel advanced">
      <summary>
        Advanced <span className="muted small">(testing)</span>
      </summary>
      <div className="advanced-body">
        {isMac && (
          <div className="advanced-row">
            <button type="button" className="btn small" onClick={removeHelper} disabled={busy || !helperConnected}>
              Remove Mac helper
            </button>
            <span className="muted small">
              {helperConnected
                ? 'Uninstalls the helper so you can test the first-run setup like a new staff member.'
                : 'No helper connected on this Mac.'}
            </span>
          </div>
        )}
        <div className="advanced-row">
          <button type="button" className="btn small" onClick={resetPage}>
            Reset this page’s settings
          </button>
          <span className="muted small">Clears presets, guide progress and other settings saved in this browser.</span>
        </div>
        {msg && <p className="muted small">{msg}</p>}
      </div>
    </details>
  );
}
