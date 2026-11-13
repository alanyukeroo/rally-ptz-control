# Rally PTZ

Control a **Logitech Rally Camera** (or any UVC PTZ webcam) from the browser: pan, tilt, zoom, presets and keyboard shortcuts.
It uses the W3C [Camera PTZ API](https://w3c.github.io/mediacapture-image/#pan): `getUserMedia({ video: { pan: true, tilt: true, zoom: true } })` plus `MediaStreamTrack.applyConstraints()`.

No backend. It's a static site, built with Vite + React + TypeScript.

**Live:** https://rally-ptz-control.vercel.app. Every push to `main` is deployed by Vercel automatically.
On a Mac, the page shows a one-time setup (one command to paste into Terminal). After that, just open the link.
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

## macOS: one-time helper setup

On macOS, Chrome gets video from the Rally but **no pan/tilt/zoom**. Apple's `UVCAssistant` owns the camera's video interfaces exclusively and its camera configuration hides the controls, so `track.getCapabilities()` has no `pan`/`tilt`/`zoom` at all. No browser setting fixes this.

The camera still accepts standard UVC control requests over USB, so a tiny helper drives it directly.

**What Mac users see:** when the Rally is selected and the browser has no PTZ, the page shows *"One-time setup to move the Rally from this Mac"*:

1. **Copy setup command**:
   ```bash
   curl -fsSL https://rally-ptz-control.vercel.app/mac/install.sh | bash
   ```
2. Paste it into Terminal and press Return.
3. The page keeps checking and switches to the helper by itself, without a reload. The header pill then reads **Live · Mac helper**. If Chrome asks to access devices on the local network, choose **Allow**.

After that, users only open the link. The helper is a LaunchAgent (`app.rallyptz.helper`) that starts at login and restarts if it stops.

- **No Node or Xcode needed**: `public/mac/rally-ptz-helper` is a prebuilt universal binary (Apple Silicon + Intel, macOS 12+). The installer checks its SHA-256 and installs it to `~/Library/Application Support/RallyPTZ/`. Logs go to `~/Library/Logs/RallyPTZHelper.log`.
- **Security**: the helper only listens on `127.0.0.1` and only answers `localhost`, `https://rally-ptz-control.vercel.app` (plus its preview URLs) and the site the installer was downloaded from.
- **Uninstall**: `curl -fsSL https://rally-ptz-control.vercel.app/mac/uninstall.sh | bash`
- **Why a Terminal command and not a download button**: an unsigned app or `.pkg` downloaded in the browser gets blocked by Gatekeeper, while `curl` doesn't add the quarantine flag. With an Apple Developer ID (signing + notarisation), this could become a normal download. The Tauri desktop app in `desktop/` is the other option.
- **Rebuilding the helper**: `sh helper/build.sh` updates `public/mac/rally-ptz-helper` and its `.sha256`. Commit both; Vercel serves them.
- **Developer CLI**: `npm run helper` still runs the Node wrapper around `helper/native/uvcptz` for local debugging. Don't run it while the LaunchAgent is installed, because both use port 47800.
- Tested on macOS 26.6 + Chrome 157 with a Logi Rally Camera (046d:0881): pan ±90°, tilt −90°…+50°, zoom 100–1500, all working while Chrome streams video.

## Rally Home: the camera's own default position

The Rally stores a **Home** position (and presets) in the camera itself. It moves there every time it powers on, whichever laptop it's plugged into. Normally you set it by holding Home on the Rally remote for ~10 s. Without the remote, the web app can do it through the Mac helper:

- **🏠 Home** on a preset: the camera moves to that preset, waits until it's there, then saves it as the Rally's Home.
- **Set current position as Home** and **Go to Rally Home** are in the *Rally Home* box under the presets.
- The Rally beeps to confirm.

Verified on a Logi Rally Camera (046d:0881): Home survived unplugging the USB cable and the power adapter, and stayed put when the Rally was used on a Windows laptop with Zoom, Google Meet and Teams. Two things on Windows can still change the framing without erasing Home: the built-in **Camera app** resets zoom when opened, and laptops with AI camera features (**Windows Studio Effects → Automatic framing**, on Copilot+/NPU laptops) zoom and reframe on their own, so turn it off in Quick Settings → Studio Effects. The camera goes back to Home on its next power-on or with "Go to Rally Home".

### Setting the Rally Home from Windows

On Windows, Chrome/Edge already move the camera, so the Windows helper only adds the camera's own Home. In the **Rally Home** box under the presets, click **Set up**, then copy the command and paste it into PowerShell (no admin needed):

```powershell
irm https://rally-ptz-control.vercel.app/win/install.ps1 | iex
```

- It installs `%LOCALAPPDATA%\RallyPTZ\rally-ptz-helper.exe` (checked against its SHA-256) and adds a per-user sign-in entry (`HKCU\...\Run\RallyPTZHelper`). It listens only on `127.0.0.1:47800` and logs to `%LOCALAPPDATA%\RallyPTZ\helper.log`.
- The page then shows **🏠 Home**, **Go to Rally Home** and **Set current position as Home**. When setting Home from a preset, the browser moves the camera, the helper waits until the camera stops moving, then saves Home.
- The page only looks for the Windows helper after someone clicks **Set up** (or once it's been used in that browser), so Windows users who only move the camera never see Chrome's local-network prompt.
- Remove it with `irm https://rally-ptz-control.vercel.app/win/uninstall.ps1 | iex`, or **Advanced → Remove helper** on the page.
- Built on macOS with mingw-w64: `sh helper/win/build.sh` writes `public/win/rally-ptz-helper.exe` and its `.sha256` (commit both). The code is in `helper/win/rally-ptz-helper-win.cpp` (Media Foundation → `IKsControl` → the Logitech extension unit). It needs Media Foundation, which "N" editions of Windows only have with the Media Feature Pack.
- Manual test on a Windows laptop: `& "$env:LOCALAPPDATA\RallyPTZ\rally-ptz-helper.exe" probe` prints whether the Rally and its Logitech control were found.

### How it works (undocumented Logitech commands)

The commands are the same ones the remote triggers. They're sent as a UVC `SET_CUR` (1 byte) to the Logitech peripheral extension unit `{FFE52D21-8030-4E2C-82D9-F587D00540BD}`, selector `2`. The unit ID is looked up by GUID (it's 11 on this Rally).

| Byte | Meaning | Verified |
|---|---|---|
| `0x01` | Set Home (save current position) | ✅ |
| `0x02` | Go Home | ✅ |
| `0x04`–`0x0B` | Save preset 1–8 in the camera | ✅ slot 1 |
| `0x0C`–`0x13` | Go to preset 1–8 | ✅ slot 1 |

Sources: Chromium's `extensions/browser/api/webcam_private/v4l2_webcam.cc` (Logitech command menu) and soyersoyer/cameractrls (lists 046d:0881 for presets). Each value was then tested on the camera. Logitech doesn't document these, and a firmware update could change them. The helper exposes them as `POST /rally/command {"command":"set-home"|"go-home"|"save-preset"|"goto-preset","slot":n}` (helper v3+). The shared code is in `helper/native/uvc_core.c` (`uvc_logi_command`).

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
- **macOS PTZ exposure**: Chrome on macOS doesn't expose the Rally's pan/tilt/zoom. The page guides Mac users through the one-time helper setup (see *macOS: one-time helper setup*).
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
