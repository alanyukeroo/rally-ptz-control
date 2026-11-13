import type { ReactNode } from 'react';

export interface GuideState {
  isMac: boolean;
  cameraLive: boolean;
  isRally: boolean;
  helperConnected: boolean;
  canMove: boolean;
  hasPreset: boolean;
  homeSaved: boolean;
}

interface Step {
  done: boolean;
  title: string;
  body: ReactNode;
}

function macSteps(s: GuideState): Step[] {
  return [
    {
      done: s.cameraLive && s.isRally,
      title: 'Plug the Rally into this Mac',
      body: (
        <>
          If Chrome asks, choose <b>Allow</b> for the camera. Make sure <b>Logi Rally Camera</b> is selected in the
          camera menu at the top right.
        </>
      ),
    },
    {
      done: s.helperConnected,
      title: 'Install the Mac helper (once per Mac)',
      body: (
        <>
          Follow the <b>“One-time setup”</b> box above: click <b>Copy setup command</b>, open Terminal, paste, press
          Return. This page connects by itself and the label at the top right changes to <b>Live · Mac helper</b>.
        </>
      ),
    },
    {
      done: s.hasPreset,
      title: 'Aim the camera, then save it as a preset',
      body: (
        <>
          Use the arrow buttons, <b>+ / −</b> to zoom, or the sliders on the right. When it looks right, click{' '}
          <b>Save here</b> on one of the preset slots below the video.
        </>
      ),
    },
    {
      done: s.homeSaved,
      title: 'Make that preset the Rally’s Home',
      body: (
        <>
          Click <b>🏠 Home</b> on that preset and confirm. The camera moves to the preset, then the Rally{' '}
          <b>beeps</b> to confirm Home is saved. From now on the Rally starts in this position every time it powers
          on, on any laptop.
        </>
      ),
    },
  ];
}

function otherSteps(s: GuideState): Step[] {
  return [
    {
      done: s.cameraLive && s.isRally,
      title: 'Plug the Rally into this laptop',
      body: (
        <>
          Open this page in <b>Chrome or Edge</b> and choose <b>Allow</b> for “use and move your camera”. Make sure{' '}
          <b>Logi Rally Camera</b> is selected in the camera menu at the top right.
        </>
      ),
    },
    {
      done: s.hasPreset,
      title: 'Aim the camera and save presets',
      body: (
        <>
          Use the arrow buttons, <b>+ / −</b> to zoom, or the sliders. Click <b>Save here</b> to save a position, then
          press <b>1–6</b> to recall it any time.
        </>
      ),
    },
  ];
}

interface Props {
  state: GuideState;
  onClose: () => void;
}

/** Step-by-step guide that ticks itself off as the page detects each step being done. */
export function QuickGuide({ state, onClose }: Props) {
  const steps = state.isMac ? macSteps(state) : otherSteps(state);
  const doneCount = steps.filter((s) => s.done).length;
  const allDone = doneCount === steps.length;
  const current = steps.findIndex((s) => !s.done);

  return (
    <section className="panel guide" aria-label="Quick guide">
      <div className="guide-head">
        <h2>
          Quick guide <span className="muted small">{state.isMac ? 'Mac' : 'Windows / other'}</span>
        </h2>
        <span className="guide-progress">
          {doneCount}/{steps.length} done
        </span>
        <button type="button" className="btn small ghost" onClick={onClose} aria-label="Close guide">
          Close
        </button>
      </div>

      <ol className="guide-steps">
        {steps.map((s, i) => (
          <li key={s.title} className={`guide-step ${s.done ? 'is-done' : ''} ${i === current ? 'is-current' : ''}`}>
            <span className="guide-check" aria-hidden>
              {s.done ? '✓' : i + 1}
            </span>
            <div>
              <strong>{s.title}</strong>
              {!s.done && <p>{s.body}</p>}
            </div>
          </li>
        ))}
      </ol>

      {allDone && (
        <p className="guide-done">
          {state.isMac
            ? '🎉 All set! The Rally’s Home is saved. Everyone who uses this room starts from that position.'
            : '🎉 All set! Your presets are saved in this browser.'}
        </p>
      )}

      <ul className="guide-notes">
        {!state.isMac && (
          <li>
            Changing the <b>Rally Home</b> (the default position for everyone) needs a <b>Mac</b>. A Home that’s
            already set still applies on this laptop.
          </li>
        )}
        <li>
          Some Windows laptops with AI camera features (<b>Windows Studio Effects → Automatic framing</b>) zoom and
          reframe the picture on their own. Turn it off in <b>Quick Settings → Studio Effects</b> to keep the Rally
          Home framing.
        </li>
        <li>The built-in Windows <b>Camera</b> app also resets zoom. The Home itself isn’t erased.</li>
        <li>Presets on this page are saved per laptop/browser. Only the Rally Home applies to everyone.</li>
      </ul>
    </section>
  );
}
