# Rally PTZ

Control a **Logitech Rally Camera** (or any UVC PTZ webcam) from the browser: pan, tilt, zoom, presets and keyboard shortcuts.
It uses the W3C [Camera PTZ API](https://w3c.github.io/mediacapture-image/#pan): `getUserMedia({ video: { pan: true, tilt: true, zoom: true } })` plus `MediaStreamTrack.applyConstraints()`.

No backend. It's a static site, built with Vite + React + TypeScript.

**Live:** https://rally-ptz-control.vercel.app. Every push to `main` is deployed by Vercel automatically.
On a Mac, start the helper first, allowing the live site: `RALLY_PTZ_ORIGINS=https://rally-ptz-control.vercel.app npm run helper`.
On first visit, Chrome asks for camera ("use and move your camera") and local network access. Allow both.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static output in dist/
npm run preview    # serve dist/ locally
```

Camera access requires a **secure context**: `http://localhost` works for development, and deployed copies must be served over **HTTPS**.
The build uses relative asset paths (`base: './'`), so `dist/` can be hosted from any static host or sub-path (Netlify, Vercel, GitHub Pages, S3 + CloudFront, …).

## Supported browsers

| Browser | Video preview | Pan / Tilt | Zoom |
|---|---|---|---|
| Chrome (desktop) | ✅ | ✅ | ✅ |
| Edge (desktop) | ✅ | ✅ | ✅ |
| Safari | ✅ | ❌ | depends on version |
| Firefox | ✅ | ❌ | ❌ |

The app checks `navigator.mediaDevices.getSupportedConstraints()`. If `pan`/`tilt` aren't known it shows **"Please open this in Chrome or Edge"**.

## macOS: run the PTZ helper

On macOS, Chrome gets video from the Rally but **no pan/tilt/zoom**. Apple's `UVCAssistant` owns the camera's video interfaces exclusively and its camera configuration hides the controls, so `track.getCapabilities()` has no `pan`/`tilt`/`zoom` at all. No browser setting fixes this.

The camera still accepts standard UVC control requests over USB, so a small local helper drives it directly:

```bash
npm run helper     # builds helper/native/uvcptz (needs Xcode Command Line Tools) and listens on 127.0.0.1:47800
npm run dev        # in a second terminal (or: npm run dev:mac to start both)
```

When the browser reports no pan/tilt for the selected camera, the app automatically tries the helper. If the helper's camera matches the one on screen, it's used for all PTZ controls, and the debug panel shows `Controller: helper`. Video still comes from the browser. If the helper wasn't running when the page loaded, start it and press **Reconnect**.

- Tested on macOS 26.6 with Chrome 157 and a Logi Rally Camera (046d:0881): pan ±90°, tilt −90°…+50°, zoom 100–1500, all working while Chrome streams video. No `sudo` needed.
- The helper only listens on `127.0.0.1` and only accepts requests from `localhost` pages. To use it from a deployed site, allow that origin explicitly:
  `RALLY_PTZ_ORIGINS=https://ptz.example.com npm run helper`
- The helper API (`GET /health`, `GET /capabilities`, `GET /state`, `POST /state`, `POST /home`) is documented at the top of `helper/server.mjs`. The native part is `helper/native/uvcptz.c`. You can also use it on its own: `helper/native/uvcptz probe`.
- The helper's URL can be changed at build time with `VITE_PTZ_HELPER_URL`.

## What to expect on first open

1. Chrome/Edge shows a permission prompt asking to **"Use and move your camera"**. That's the combined camera + PTZ permission. Choose **Allow**.
   - If the prompt only says "Use your camera", the browser didn't get PTZ for this request. Check the debug panel.
   - If you blocked it: click the camera / site-settings icon in the address bar, allow **Camera** and **Pan, tilt and zoom**, then press **Try again**.
2. On macOS the browser itself also needs OS camera access: **System Settings → Privacy & Security → Camera**.
3. The app lists cameras and auto-selects the first one whose name contains **"Rally"**. Use the dropdown to switch. The old stream is stopped before the new one starts.

## Controls

- **D-pad**: click to nudge once, press and hold to keep moving. **Home** centres pan/tilt and zooms fully out.
- **Step size**: how far one nudge moves, as a percentage of the device's range (it's never smaller than the device's own step).
- **Sliders**: absolute pan / tilt / zoom. Ranges and steps come from `track.getCapabilities()`, never hard-coded.
- **Invert pan / tilt**: for cameras or drivers that report the opposite direction.
- **Presets**: 6 slots. **Save here** stores the current position. Click a name to rename it, and click the slot (or press 1–6) to recall it. Presets are stored in `localStorage` per camera label, so they survive reloads but stay on that browser/machine.
- **Keyboard**: `← → ↑ ↓` move, `+` / `-` zoom, `0` home, `1`–`6` presets. Shortcuts are ignored while a text field, slider or dropdown has focus.

Camera calls are throttled: while one `applyConstraints()` is in flight, newer values are merged and only the latest is sent (with ≥ 50 ms between calls). Dragging a slider therefore never queues up stale moves.

## Testing on Windows vs Mac (debug panel)

Open **Debug info** at the bottom of the page. It shows:

- Browser and OS (via User-Agent Client Hints, so it tells Windows 10 from 11 and shows the real macOS version)
- Camera and **pan/tilt/zoom** permission states
- Which PTZ constraints the browser knows (`getSupportedConstraints`)
- The selected device's label, `track.getCapabilities()` and live `track.getSettings()`

Suggested test on each machine:

1. Plug in the Rally (with its power adapter) and open the app in Chrome, then in Edge.
2. Allow "use and move your camera".
3. Expand **Debug info** and check that `pan`, `tilt` and `zoom` appear under `getCapabilities()` with `min`/`max`/`step`.
4. Use the D-pad and sliders and confirm `getSettings()` values change and the camera physically moves.
5. Press **Copy full report as JSON** and paste it into your notes or a ticket. Compare the Windows and Mac reports side by side.

If the browser knows PTZ but `getCapabilities()` has no `pan`/`tilt`, the app shows a warning and keeps zoom working if it's exposed.

## Known limitations

- **Safari and Firefox** don't implement pan/tilt in the Camera PTZ API. Use Chrome or Edge.
- **macOS PTZ exposure**: Chrome on macOS doesn't expose the Rally's pan/tilt/zoom. Use the helper (see *macOS: run the PTZ helper*).
- **Camera in use**: if Zoom, Teams, Meet (another tab), Logi Tune or another app holds the camera, especially on Windows, starting the stream fails with a "camera is in use" message. Close the other app and press **Try again**.
- **Power**: the Rally's motors need the **Rally's own power adapter**. Over USB alone, video can work but pan/tilt won't move (or isn't reported).
- **Hidden tab**: browsers block PTZ changes while the tab is in the background.
- **Unplug / replug**: handled automatically via the `devicechange` event and the track's `ended` event. The app reconnects when the camera comes back.
- Pan/tilt units are arc-seconds per the spec (the UI also shows degrees). Some drivers report other units, so raw values are always shown too.
- Presets are per browser profile (`localStorage`), not synced across machines.

## Architecture

```
src/
  ptz/
    types.ts                 PtzController interface (the UI depends only on this)
    BrowserPtzController.ts  Camera PTZ API on a MediaStreamTrack, with throttling/coalescing
    CoalescingPtzController.ts  shared clamp/snap + throttled, latest-value-wins queue
    HelperPtzController.ts   talks to the local helper (helper/server.mjs) on 127.0.0.1:47800
    ptzMath.ts               clamp/snap, home, nudge size
    index.ts                 createPtzController(track): browser PTZ, else helper, else browser (zoom only)
  hooks/
    useCamera.ts             permission, device list, Rally auto-select, restart, unplug handling
    usePtz.ts                subscribe to controller state / errors
    usePresets.ts            preset slots in localStorage, keyed by device label
    useKeyboardShortcuts.ts  arrow / +/- / 0 / 1–6
    useEnvInfo.ts            browser, OS, permission states for the debug panel
  components/                MovePanel (D-pad), PositionPanel (sliders), PresetPanel,
                             StatusMessages, DebugPanel, VideoPreview, HoldButton
```

`PtzController`:

```ts
interface PtzController {
  readonly kind: 'browser' | 'helper';
  readonly isAvailable: boolean;
  getCapabilities(): PtzCapabilities; // { pan?: {min,max,step}, tilt?: …, zoom?: … }
  getState(): PtzState;               // { pan?, tilt?, zoom? }
  setPan(v: number): Promise<void>;
  setTilt(v: number): Promise<void>;
  setZoom(v: number): Promise<void>;
  setState(s: PtzState): Promise<void>;
  home(): Promise<void>;
  subscribe(fn): () => void;
  onError(fn): () => void;
  dispose(): void;
}
```

```
helper/
  server.mjs         Node HTTP server (no dependencies) wrapping the native tool
  native/uvcptz.c    IOKit UVC control requests (CT_PANTILT_ABSOLUTE, CT_ZOOM_ABSOLUTE)
```

The UI only sees `PtzController`, so whether moves go through the browser or the helper is decided in `createPtzController()`.
