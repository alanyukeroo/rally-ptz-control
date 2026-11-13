#include "uvc_core.h"

#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/IOCFPlugIn.h>
#include <IOKit/IOKitLib.h>
#include <IOKit/usb/IOUSBLib.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define UVC_SET_CUR 0x01
#define UVC_GET_CUR 0x81
#define UVC_GET_MIN 0x82
#define UVC_GET_MAX 0x83
#define UVC_GET_RES 0x84
#define UVC_GET_DEF 0x87
#define CT_ZOOM_ABSOLUTE 0x0B
#define CT_PANTILT_ABSOLUTE 0x0D

typedef IOUSBDeviceInterface650 **Dev;

static Dev g_dev;
static int g_vc_if = -1, g_ct_id = -1;
static uint32_t g_ct_controls;
static int g_logi_xu = -1;  // Logitech peripheral extension unit (presets / Home), if present

// Logitech peripheral XU {FFE52D21-8030-4E2C-82D9-F587D00540BD}, as it appears in the descriptor.
static const uint8_t LOGI_PERIPHERAL_GUID[16] = {0x21, 0x2d, 0xe5, 0xff, 0x30, 0x80, 0x2c, 0x4e,
                                                 0x82, 0xd9, 0xf5, 0x87, 0xd0, 0x05, 0x40, 0xbd};
#define LOGI_PANTILT_CMD_SEL 0x02

static IOReturn req(int dir_in, uint8_t type, uint8_t recip, uint8_t bRequest, uint16_t wValue,
                    uint16_t wIndex, void *buf, uint16_t len) {
  IOUSBDevRequest r = {0};
  r.bmRequestType = USBmakebmRequestType(dir_in ? kUSBIn : kUSBOut, type, recip);
  r.bRequest = bRequest;
  r.wValue = wValue;
  r.wIndex = wIndex;
  r.wLength = len;
  r.pData = buf;
  return (*g_dev)->DeviceRequest(g_dev, &r);
}

// Control requests go to the device's default pipe, so they work even though
// macOS's UVCAssistant holds the video interfaces exclusively.
static int find_device(char *name_out, int name_len) {
  io_iterator_t it;
  if (IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching("IOUSBHostDevice"), &it) != KERN_SUCCESS)
    return -1;
  io_service_t svc;
  int found = -1;
  while ((svc = IOIteratorNext(it))) {
    if (found < 0) {
      char name[128] = "";
      CFTypeRef ref = IORegistryEntryCreateCFProperty(svc, CFSTR("USB Product Name"), NULL, 0);
      if (ref && CFGetTypeID(ref) == CFStringGetTypeID())
        CFStringGetCString(ref, name, sizeof name, kCFStringEncodingUTF8);
      if (ref) CFRelease(ref);
      if (strstr(name, "Rally") && strstr(name, "Camera")) {
        IOCFPlugInInterface **plug = NULL;
        SInt32 score;
        if (IOCreatePlugInInterfaceForService(svc, kIOUSBDeviceUserClientTypeID, kIOCFPlugInInterfaceID, &plug,
                                              &score) == KERN_SUCCESS &&
            plug) {
          (*plug)->QueryInterface(plug, CFUUIDGetUUIDBytes(kIOUSBDeviceInterfaceID650), (LPVOID *)&g_dev);
          (*plug)->Release(plug);
          if (g_dev) {
            found = 0;
            if (name_out && name_len > 0) snprintf(name_out, name_len, "%s", name);
          }
        }
      }
    }
    IOObjectRelease(svc);
  }
  IOObjectRelease(it);
  return found;
}

static int parse_descriptors(void) {
  uint8_t head[9];
  if (req(1, kUSBStandard, kUSBDevice, kUSBRqGetDescriptor, kUSBConfDesc << 8, 0, head, 9)) return -1;
  uint16_t total = head[2] | (head[3] << 8);
  uint8_t *d = malloc(total);
  if (!d) return -1;
  if (req(1, kUSBStandard, kUSBDevice, kUSBRqGetDescriptor, kUSBConfDesc << 8, 0, d, total)) {
    free(d);
    return -1;
  }
  int cur_if = -1, cur_class = -1, cur_sub = -1;
  g_ct_id = -1;
  g_logi_xu = -1;
  for (int i = 0; i + 2 <= total && d[i] >= 2; i += d[i]) {
    uint8_t len = d[i], type = d[i + 1];
    if (type == 0x04 && len >= 9) {  // interface
      cur_if = d[i + 2];
      cur_class = d[i + 5];
      cur_sub = d[i + 6];
    } else if (type == 0x24 && cur_class == 0x0E && cur_sub == 0x01 && len >= 15 && d[i + 2] == 0x02) {
      uint16_t ttype = d[i + 4] | (d[i + 5] << 8);  // VC_INPUT_TERMINAL
      if (ttype == 0x0201 && g_ct_id < 0) {         // ITT_CAMERA
        g_vc_if = cur_if;
        g_ct_id = d[i + 3];
        g_ct_controls = 0;
        for (int b = 0; b < d[i + 14] && b < 4; b++) g_ct_controls |= (uint32_t)d[i + 15 + b] << (8 * b);
      }
    } else if (type == 0x24 && cur_class == 0x0E && cur_sub == 0x01 && len >= 24 && d[i + 2] == 0x06 &&
               i + 20 <= total && !memcmp(d + i + 4, LOGI_PERIPHERAL_GUID, 16)) {  // VC_EXTENSION_UNIT
      g_logi_xu = d[i + 3];
    }
  }
  free(d);
  return g_ct_id < 0 ? -1 : 0;
}

int uvc_open(char *name, int name_len) {
  uvc_close();
  if (find_device(name, name_len) < 0) return -1;
  if (parse_descriptors() < 0) {
    uvc_close();
    return -2;
  }
  return 0;
}

void uvc_close(void) {
  if (g_dev) (*g_dev)->Release(g_dev);
  g_dev = NULL;
  g_ct_id = -1;
  g_logi_xu = -1;
}

int uvc_has_logi_commands(void) { return g_dev && g_logi_xu >= 0; }

int uvc_logi_command(uint8_t cmd) {
  if (!g_dev || g_logi_xu < 0) return -1;
  return req(0, kUSBClass, kUSBInterface, UVC_SET_CUR, LOGI_PANTILT_CMD_SEL << 8, (g_logi_xu << 8) | g_vc_if, &cmd, 1);
}

static IOReturn get_ctrl(uint8_t op, uint8_t sel, void *buf, uint16_t len) {
  return req(1, kUSBClass, kUSBInterface, op, sel << 8, (g_ct_id << 8) | g_vc_if, buf, len);
}

static int32_t le32(const uint8_t *p) {
  return (int32_t)((uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24));
}

int uvc_read(uvc_info *out, int full) {
  if (!g_dev) return -1;
  static const uint8_t ops[5] = {UVC_GET_CUR, UVC_GET_MIN, UVC_GET_MAX, UVC_GET_RES, UVC_GET_DEF};
  int n = full ? 5 : 1;
  memset(out, 0, sizeof *out);
  out->has_pantilt = !!(g_ct_controls & (1u << 11));
  out->has_zoom = !!(g_ct_controls & (1u << 9));
  uint8_t b[8];
  for (int k = 0; k < n; k++) {
    if (out->has_pantilt) {
      memset(b, 0, 8);
      IOReturn e = get_ctrl(ops[k], CT_PANTILT_ABSOLUTE, b, 8);
      if (e && k == 0) return e;
      out->pan[k] = le32(b);
      out->tilt[k] = le32(b + 4);
    }
    if (out->has_zoom) {
      memset(b, 0, 2);
      IOReturn e = get_ctrl(ops[k], CT_ZOOM_ABSOLUTE, b, 2);
      if (e && k == 0) return e;
      out->zoom[k] = (uint16_t)(b[0] | (b[1] << 8));
    }
  }
  return 0;
}

int uvc_set(int set_pantilt, int32_t pan, int32_t tilt, int set_zoom, int32_t zoom) {
  if (!g_dev) return -1;
  uint16_t idx = (g_ct_id << 8) | g_vc_if;
  if (set_pantilt) {
    uint8_t o[8];
    for (int i = 0; i < 4; i++) {
      o[i] = (pan >> (8 * i)) & 0xff;
      o[4 + i] = (tilt >> (8 * i)) & 0xff;
    }
    IOReturn e = req(0, kUSBClass, kUSBInterface, UVC_SET_CUR, CT_PANTILT_ABSOLUTE << 8, idx, o, 8);
    if (e) return e;
  }
  if (set_zoom) {
    uint8_t o[2] = {zoom & 0xff, (zoom >> 8) & 0xff};
    IOReturn e = req(0, kUSBClass, kUSBInterface, UVC_SET_CUR, CT_ZOOM_ABSOLUTE << 8, idx, o, 2);
    if (e) return e;
  }
  return 0;
}
