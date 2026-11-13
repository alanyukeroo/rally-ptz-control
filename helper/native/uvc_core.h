// UVC pan/tilt/zoom for the Logitech Rally on macOS, via IOKit control requests.
// Shared by the CLI helper (uvcptz.c) and the Tauri desktop app (desktop/src-tauri).
#pragma once
#include <stdint.h>

// Index into the value arrays below.
enum { UVC_CUR = 0, UVC_MIN = 1, UVC_MAX = 2, UVC_RES = 3, UVC_DEF = 4 };

typedef struct {
  int32_t has_pantilt;
  int32_t has_zoom;
  int32_t pan[5];   // cur, min, max, res(step), def (arc-seconds)
  int32_t tilt[5];
  int32_t zoom[5];
} uvc_info;

// Find the first "… Rally … Camera" USB device and parse its UVC camera terminal.
// Returns 0 on success. Writes the USB product name into `name`.
int uvc_open(char *name, int name_len);
void uvc_close(void);

// Read current values (full != 0 also reads min/max/step/default). Returns 0 or an IOReturn.
int uvc_read(uvc_info *out, int full);

// Absolute move. Axes with set_* == 0 are left alone. Returns 0 or an IOReturn.
int uvc_set(int set_pantilt, int32_t pan, int32_t tilt, int set_zoom, int32_t zoom);

// Logitech PTZ commands stored in the camera itself (same as the Rally remote).
// Values: 0x01 set Home, 0x02 go Home, 0x04..0x0B save preset 1..8, 0x0C..0x13 go to preset 1..8.
// Sent to the Logitech peripheral extension unit {FFE52D21-8030-4E2C-82D9-F587D00540BD}, selector 2.
// Verified on Logi Rally Camera 046d:0881; not documented by Logitech.
#define UVC_LOGI_SET_HOME 0x01
#define UVC_LOGI_GO_HOME 0x02
#define UVC_LOGI_SAVE_PRESET(n) (0x03 + (n))  // n = 1..8
#define UVC_LOGI_GOTO_PRESET(n) (0x0B + (n))  // n = 1..8
int uvc_has_logi_commands(void);
// Returns 0 or an IOReturn / -1 when the camera has no Logitech peripheral unit.
int uvc_logi_command(uint8_t cmd);
