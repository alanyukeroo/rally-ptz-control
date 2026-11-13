//! Native PTZ commands for the web UI (see src/ptz/TauriPtzController.ts).
//!
//! macOS: the Rally's pan/tilt/zoom are driven with UVC control requests (helper/native/uvc_core.c),
//! because the WebView can't see them. Other platforms: the commands report "unsupported" and the
//! UI uses the WebView's own Camera PTZ API (WebView2 on Windows is Chromium).

use serde::{Deserialize, Serialize};

#[derive(Serialize, Clone, Copy)]
pub struct Range {
    min: i32,
    max: i32,
    step: i32,
    def: i32,
}

#[derive(Serialize, Default)]
pub struct Caps {
    device: String,
    pan: Option<Range>,
    tilt: Option<Range>,
    zoom: Option<Range>,
}

#[derive(Serialize, Deserialize, Default)]
pub struct PtzState {
    pan: Option<f64>,
    tilt: Option<f64>,
    zoom: Option<f64>,
}

#[cfg(target_os = "macos")]
mod uvc {
    use super::*;
    use std::ffi::CStr;
    use std::os::raw::{c_char, c_int};
    use std::sync::Mutex;

    #[repr(C)]
    #[derive(Default)]
    struct UvcInfo {
        has_pantilt: i32,
        has_zoom: i32,
        pan: [i32; 5],
        tilt: [i32; 5],
        zoom: [i32; 5],
    }

    extern "C" {
        fn uvc_open(name: *mut c_char, name_len: c_int) -> c_int;
        fn uvc_close();
        fn uvc_read(out: *mut UvcInfo, full: c_int) -> c_int;
        fn uvc_set(set_pt: c_int, pan: i32, tilt: i32, set_zoom: c_int, zoom: i32) -> c_int;
    }

    struct Cam {
        name: Option<String>,
        caps: Option<UvcInfo>,
    }

    // uvc_core keeps global state, so every call goes through this lock.
    static CAM: Mutex<Cam> = Mutex::new(Cam { name: None, caps: None });

    fn open(cam: &mut Cam) -> Result<(), String> {
        if cam.name.is_some() {
            return Ok(());
        }
        let mut buf = [0 as c_char; 128];
        let r = unsafe { uvc_open(buf.as_mut_ptr(), buf.len() as c_int) };
        if r != 0 {
            return Err(if r == -1 { "Rally camera not found".into() } else { "Camera has no PTZ controls".into() });
        }
        let mut info = UvcInfo::default();
        let e = unsafe { uvc_read(&mut info, 1) };
        if e != 0 {
            unsafe { uvc_close() };
            return Err(format!("Couldn't read camera controls (0x{e:x})"));
        }
        cam.name = Some(unsafe { CStr::from_ptr(buf.as_ptr()) }.to_string_lossy().into_owned());
        cam.caps = Some(info);
        Ok(())
    }

    fn reset(cam: &mut Cam) {
        unsafe { uvc_close() };
        cam.name = None;
        cam.caps = None;
    }

    /// Run `f` with an open camera; on failure (e.g. unplug/replug) reopen once and retry.
    fn with_cam<T>(f: impl Fn(&Cam) -> Result<T, String>) -> Result<T, String> {
        let mut cam = CAM.lock().map_err(|_| "camera lock poisoned".to_string())?;
        open(&mut cam)?;
        match f(&cam) {
            Ok(v) => Ok(v),
            Err(_) => {
                reset(&mut cam);
                open(&mut cam)?;
                f(&cam)
            }
        }
    }

    fn range(v: &[i32; 5]) -> Range {
        Range { min: v[1], max: v[2], step: v[3], def: v[4] }
    }

    pub fn capabilities() -> Result<Caps, String> {
        with_cam(|cam| {
            let i = cam.caps.as_ref().unwrap();
            Ok(Caps {
                device: cam.name.clone().unwrap_or_default(),
                pan: (i.has_pantilt != 0).then(|| range(&i.pan)),
                tilt: (i.has_pantilt != 0).then(|| range(&i.tilt)),
                zoom: (i.has_zoom != 0).then(|| range(&i.zoom)),
            })
        })
    }

    pub fn state() -> Result<PtzState, String> {
        with_cam(|_| {
            let mut i = UvcInfo::default();
            let e = unsafe { uvc_read(&mut i, 0) };
            if e != 0 {
                return Err(format!("read failed (0x{e:x})"));
            }
            Ok(PtzState {
                pan: (i.has_pantilt != 0).then(|| i.pan[0] as f64),
                tilt: (i.has_pantilt != 0).then(|| i.tilt[0] as f64),
                zoom: (i.has_zoom != 0).then(|| i.zoom[0] as f64),
            })
        })
    }

    pub fn set(target: &PtzState) -> Result<(), String> {
        with_cam(|cam| {
            let caps = cam.caps.as_ref().unwrap();
            let clamp = |v: f64, r: &[i32; 5]| (v.round() as i64).clamp(r[1] as i64, r[2] as i64) as i32;
            let want_pt = target.pan.is_some() || target.tilt.is_some();
            let (mut pan, mut tilt) = (0, 0);
            if want_pt {
                // Pan and tilt are one control on the wire: fill the missing one with its current value.
                let mut cur = UvcInfo::default();
                if unsafe { uvc_read(&mut cur, 0) } == 0 {
                    pan = cur.pan[0];
                    tilt = cur.tilt[0];
                }
                if let Some(p) = target.pan {
                    pan = clamp(p, &caps.pan);
                }
                if let Some(t) = target.tilt {
                    tilt = clamp(t, &caps.tilt);
                }
            }
            let zoom = target.zoom.map(|z| clamp(z, &caps.zoom));
            let e = unsafe {
                uvc_set(
                    (want_pt && caps.has_pantilt != 0) as c_int,
                    pan,
                    tilt,
                    (zoom.is_some() && caps.has_zoom != 0) as c_int,
                    zoom.unwrap_or(0),
                )
            };
            if e != 0 {
                return Err(format!("move failed (0x{e:x})"));
            }
            Ok(())
        })
    }
}

#[cfg(not(target_os = "macos"))]
mod uvc {
    use super::*;
    const MSG: &str = "Native PTZ is only used on macOS";
    pub fn capabilities() -> Result<Caps, String> {
        Err(MSG.into())
    }
    pub fn state() -> Result<PtzState, String> {
        Err(MSG.into())
    }
    pub fn set(_: &PtzState) -> Result<(), String> {
        Err(MSG.into())
    }
}

// async = run off the main thread, so USB calls never block the UI.
#[tauri::command(async)]
fn ptz_capabilities() -> Result<Caps, String> {
    uvc::capabilities()
}

#[tauri::command(async)]
fn ptz_state() -> Result<PtzState, String> {
    uvc::state()
}

#[tauri::command(async)]
fn ptz_set(target: PtzState) -> Result<(), String> {
    uvc::set(&target)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![ptz_capabilities, ptz_state, ptz_set])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
