import { useState } from 'react';

const PRODUCTION_ORIGIN = 'https://rally-ptz-control.vercel.app';

function command(script: 'install' | 'uninstall'): string {
  const origin = window.location.origin;
  const url = `${origin}/win/${script}.ps1`;
  if (origin === PRODUCTION_ORIGIN || script === 'uninstall') return `irm ${url} | iex`;
  return `$env:RALLY_PTZ_BASE='${origin}'; irm ${url} | iex`;
}

interface Props {
  wanted: boolean;
  onStart: () => void;
}

/** Windows: one PowerShell command installs the helper that saves the Rally's Home. */
export function WindowsHelperSetup({ wanted, onStart }: Props) {
  const [copied, setCopied] = useState(false);
  const install = command('install');

  if (!wanted) {
    return (
      <div className="win-setup">
        <span className="muted">
          To save the Rally’s Home from this Windows laptop, install a small helper once.
        </span>
        <button type="button" className="btn small" onClick={onStart}>
          Set up
        </button>
      </div>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(install);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard blocked: the command stays selectable
    }
  };

  return (
    <div className="setup win-setup-steps">
      <ol className="setup-steps">
        <li>
          <span className="setup-num">1</span>
          <div>
            <button type="button" className="btn primary" onClick={copy}>
              {copied ? 'Copied ✓' : 'Copy setup command'}
            </button>
            <code className="cmd">{install}</code>
          </div>
        </li>
        <li>
          <span className="setup-num">2</span>
          <div>
            Press <kbd>Win</kbd>, type <b>PowerShell</b>, press <kbd>Enter</kbd>. Paste with <kbd>Ctrl</kbd> <kbd>V</kbd>{' '}
            (or right-click) and press <kbd>Enter</kbd>. No admin rights needed.
          </div>
        </li>
        <li>
          <span className="setup-num">3</span>
          <div>
            <span className="spinner" aria-hidden /> Waiting for the helper… This page connects by itself. If Chrome or
            Edge asks to access devices on your local network, choose <b>Allow</b>.
          </div>
        </li>
      </ol>
      <p className="setup-note">
        Once per laptop. It starts automatically at sign-in, runs only on this computer and only accepts this site. To
        remove it: <code>{command('uninstall')}</code>
      </p>
    </div>
  );
}
