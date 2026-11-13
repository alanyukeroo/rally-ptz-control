import { useState } from 'react';

const PRODUCTION_ORIGIN = 'https://rally-ptz-control.vercel.app';

function installCommand(script: 'install' | 'uninstall'): string {
  const origin = window.location.origin;
  const url = `${origin}/mac/${script}.sh`;
  if (origin === PRODUCTION_ORIGIN || script === 'uninstall') return `curl -fsSL ${url} | bash`;
  // Dev / preview copies: download the helper from this same site and allow it.
  return `curl -fsSL ${url} | RALLY_PTZ_BASE=${origin} bash`;
}

function CopyButton({ text, label, primary }: { text: string; label: string; primary?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the command stays selectable below.
    }
  };
  return (
    <button type="button" className={`btn ${primary ? 'primary' : 'small'}`} onClick={copy}>
      {copied ? 'Copied ✓' : label}
    </button>
  );
}

/** One-time Mac setup: copy one command, paste it in Terminal, and the page connects by itself. */
export function MacHelperSetup() {
  const install = installCommand('install');
  return (
    <div className="setup">
      <ol className="setup-steps">
        <li>
          <span className="setup-num">1</span>
          <div>
            <CopyButton text={install} label="Copy setup command" primary />
            <code className="cmd">{install}</code>
          </div>
        </li>
        <li>
          <span className="setup-num">2</span>
          <div>
            Open <b>Terminal</b> (press <kbd>⌘</kbd> <kbd>Space</kbd>, type “Terminal”, press <kbd>Return</kbd>),
            paste with <kbd>⌘</kbd> <kbd>V</kbd> and press <kbd>Return</kbd>.
          </div>
        </li>
        <li>
          <span className="setup-num">3</span>
          <div>
            <span className="spinner" aria-hidden /> Waiting for the helper… This page connects by itself. If Chrome
            asks to access devices on your local network, choose <b>Allow</b>.
          </div>
        </li>
      </ol>
      <p className="setup-note">
        Only needed once per Mac. The helper starts automatically at login, runs only on this computer and only
        accepts this site. To remove it later, run{' '}
        <code>{installCommand('uninstall')}</code>
      </p>
    </div>
  );
}
