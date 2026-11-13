// uvcptz: read/write UVC pan/tilt/zoom on macOS via IOKit control requests.
// Usage:
//   uvcptz probe                     -> JSON with descriptor info + ranges + current values
//   uvcptz serve                     -> line protocol on stdin/stdout (used by the helper server)
//        commands: "get" | "set <pan|-> <tilt|-> <zoom|->"
// Build: clang -O2 -framework IOKit -framework CoreFoundation -o uvcptz uvcptz.c
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/IOKitLib.h>
#include <IOKit/IOCFPlugIn.h>
#include <IOKit/usb/IOUSBLib.h>

#define UVC_GET_CUR 0x81
#define UVC_GET_MIN 0x82
#define UVC_GET_MAX 0x83
#define UVC_GET_RES 0x84
#define UVC_GET_INFO 0x86
#define UVC_GET_DEF 0x87
#define UVC_SET_CUR 0x01
#define CT_ZOOM_ABSOLUTE 0x0B
#define CT_PANTILT_ABSOLUTE 0x0D

typedef IOUSBDeviceInterface650 **Dev;

static Dev g_dev;
static int g_vcIf = -1, g_ctId = -1;
static uint32_t g_ctControls;
static char g_name[128] = "";

static int find_device(uint16_t vid, uint16_t pid_or_0) {
  CFMutableDictionaryRef match = IOServiceMatching("IOUSBHostDevice");
  (void)vid;  // filter by name/product below; property matching on idVendor is unreliable here
  io_iterator_t it;
  if (IOServiceGetMatchingServices(kIOMainPortDefault, match, &it) != KERN_SUCCESS) return -1;
  io_service_t svc;
  int found = -1;
  while ((svc = IOIteratorNext(it))) {
    CFTypeRef nameRef = IORegistryEntryCreateCFProperty(svc, CFSTR("USB Product Name"), NULL, 0);
    char name[128] = "";
    if (nameRef && CFGetTypeID(nameRef) == CFStringGetTypeID())
      CFStringGetCString(nameRef, name, sizeof name, kCFStringEncodingUTF8);
    if (nameRef) CFRelease(nameRef);
    CFTypeRef pidRef = IORegistryEntryCreateCFProperty(svc, CFSTR("idProduct"), NULL, 0);
    int pid = 0;
    if (pidRef) { CFNumberGetValue(pidRef, kCFNumberIntType, &pid); CFRelease(pidRef); }
    if (getenv("UVCPTZ_DEBUG")) fprintf(stderr, "saw '%s' pid=%d\n", name, pid);
    int wanted = pid_or_0 ? pid == pid_or_0 : (strstr(name, "Rally") && strstr(name, "Camera"));
    if (wanted && found < 0) {
      IOCFPlugInInterface **plug = NULL;
      SInt32 score;
      kern_return_t pk = IOCreatePlugInInterfaceForService(svc, kIOUSBDeviceUserClientTypeID, kIOCFPlugInInterfaceID, &plug, &score);
      if (getenv("UVCPTZ_DEBUG")) fprintf(stderr, "match '%s' pid=%d plugin=0x%x\n", name, pid, pk);
      if (pk == KERN_SUCCESS && plug) {
        (*plug)->QueryInterface(plug, CFUUIDGetUUIDBytes(kIOUSBDeviceInterfaceID650), (LPVOID *)&g_dev);
        (*plug)->Release(plug);
        if (g_dev) { found = 0; snprintf(g_name, sizeof g_name, "%s", name); }
      }
    }
    IOObjectRelease(svc);
  }
  IOObjectRelease(it);
  return found;
}

static IOReturn req(uint8_t dir_in, uint8_t bRequest, uint16_t wValue, uint16_t wIndex, void *buf, uint16_t len, uint8_t type_class, uint8_t recip) {
  IOUSBDevRequest r = {0};
  r.bmRequestType = USBmakebmRequestType(dir_in ? kUSBIn : kUSBOut, type_class, recip);
  r.bRequest = bRequest;
  r.wValue = wValue;
  r.wIndex = wIndex;
  r.wLength = len;
  r.pData = buf;
  return (*g_dev)->DeviceRequest(g_dev, &r);
}

static int parse_descriptors(void) {
  uint8_t head[9];
  IOReturn kr = req(1, kUSBRqGetDescriptor, (kUSBConfDesc << 8) | 0, 0, head, 9, kUSBStandard, kUSBDevice);
  if (kr) { fprintf(stderr, "GET_DESCRIPTOR failed 0x%x\n", kr); return -1; }
  uint16_t total = head[2] | (head[3] << 8);
  uint8_t *d = malloc(total);
  kr = req(1, kUSBRqGetDescriptor, (kUSBConfDesc << 8) | 0, 0, d, total, kUSBStandard, kUSBDevice);
  if (kr) { fprintf(stderr, "GET_DESCRIPTOR(full) failed 0x%x\n", kr); free(d); return -1; }
  int curIf = -1, curClass = -1, curSub = -1;
  for (int i = 0; i + 2 <= total && d[i] >= 2; i += d[i]) {
    uint8_t len = d[i], type = d[i + 1];
    if (type == 0x04 && len >= 9) { curIf = d[i + 2]; curClass = d[i + 5]; curSub = d[i + 6]; }
    else if (type == 0x24 && curClass == 0x0E && curSub == 0x01 && len >= 3) {
      uint8_t sub = d[i + 2];
      if (sub == 0x02 && len >= 15) {  // VC_INPUT_TERMINAL
        uint16_t ttype = d[i + 4] | (d[i + 5] << 8);
        if (ttype == 0x0201 && g_ctId < 0) {  // ITT_CAMERA
          g_vcIf = curIf;
          g_ctId = d[i + 3];
          uint8_t n = d[i + 14];
          g_ctControls = 0;
          for (int b = 0; b < n && b < 4; b++) g_ctControls |= (uint32_t)d[i + 15 + b] << (8 * b);
        }
      }
    }
  }
  free(d);
  return g_ctId < 0 ? -1 : 0;
}

static IOReturn get_ctrl(uint8_t op, uint8_t sel, void *buf, uint16_t len) {
  return req(1, op, sel << 8, (g_ctId << 8) | g_vcIf, buf, len, kUSBClass, kUSBInterface);
}
static IOReturn set_ctrl(uint8_t sel, void *buf, uint16_t len) {
  return req(0, UVC_SET_CUR, sel << 8, (g_ctId << 8) | g_vcIf, buf, len, kUSBClass, kUSBInterface);
}

static int32_t le32(const uint8_t *p) { return (int32_t)(p[0] | (p[1] << 8) | (p[2] << 16) | ((uint32_t)p[3] << 24)); }
static uint16_t le16(const uint8_t *p) { return (uint16_t)(p[0] | (p[1] << 8)); }

// Prints {"pan":{...},"tilt":{...},"zoom":{...}} with min/max/step/cur/def
static void print_state(int full) {
  uint8_t b[8];
  printf("{\"ok\":true,\"device\":\"%s\"", g_name);
  if (g_ctControls & (1u << 11)) {
    int32_t v[5][2] = {{0}}; IOReturn e[5];
    uint8_t ops[5] = {UVC_GET_CUR, UVC_GET_MIN, UVC_GET_MAX, UVC_GET_RES, UVC_GET_DEF};
    for (int k = 0; k < (full ? 5 : 1); k++) { memset(b, 0, 8); e[k] = get_ctrl(ops[k], CT_PANTILT_ABSOLUTE, b, 8); v[k][0] = le32(b); v[k][1] = le32(b + 4); }
    if (e[0]) printf(",\"pantiltError\":\"0x%x\"", e[0]);
    for (int a = 0; a < 2; a++) {
      printf(",\"%s\":{\"cur\":%d", a ? "tilt" : "pan", v[0][a]);
      if (full) printf(",\"min\":%d,\"max\":%d,\"step\":%d,\"def\":%d", v[1][a], v[2][a], v[3][a], v[4][a]);
      printf("}");
    }
  }
  if (g_ctControls & (1u << 9)) {
    uint16_t z[5] = {0}; IOReturn e0 = 0;
    uint8_t ops[5] = {UVC_GET_CUR, UVC_GET_MIN, UVC_GET_MAX, UVC_GET_RES, UVC_GET_DEF};
    for (int k = 0; k < (full ? 5 : 1); k++) { memset(b, 0, 2); IOReturn e = get_ctrl(ops[k], CT_ZOOM_ABSOLUTE, b, 2); if (k == 0) e0 = e; z[k] = le16(b); }
    if (e0) printf(",\"zoomError\":\"0x%x\"", e0);
    printf(",\"zoom\":{\"cur\":%u", z[0]);
    if (full) printf(",\"min\":%u,\"max\":%u,\"step\":%u,\"def\":%u", z[1], z[2], z[3], z[4]);
    printf("}");
  }
  printf("}\n");
  fflush(stdout);
}

static int do_set(const char *sp, const char *st, const char *sz) {
  uint8_t b[8];
  if (strcmp(sp, "-") || strcmp(st, "-")) {
    if (get_ctrl(UVC_GET_CUR, CT_PANTILT_ABSOLUTE, b, 8)) return -1;
    int32_t pan = strcmp(sp, "-") ? atoi(sp) : le32(b);
    int32_t tilt = strcmp(st, "-") ? atoi(st) : le32(b + 4);
    uint8_t o[8] = {pan & 0xff, (pan >> 8) & 0xff, (pan >> 16) & 0xff, (pan >> 24) & 0xff,
                    tilt & 0xff, (tilt >> 8) & 0xff, (tilt >> 16) & 0xff, (tilt >> 24) & 0xff};
    IOReturn e = set_ctrl(CT_PANTILT_ABSOLUTE, o, 8);
    if (e) { printf("{\"ok\":false,\"error\":\"SET pantilt 0x%x\"}\n", e); fflush(stdout); return -1; }
  }
  if (strcmp(sz, "-")) {
    int z = atoi(sz);
    uint8_t o[2] = {z & 0xff, (z >> 8) & 0xff};
    IOReturn e = set_ctrl(CT_ZOOM_ABSOLUTE, o, 2);
    if (e) { printf("{\"ok\":false,\"error\":\"SET zoom 0x%x\"}\n", e); fflush(stdout); return -1; }
  }
  printf("{\"ok\":true}\n");
  fflush(stdout);
  return 0;
}

int main(int argc, char **argv) {
  const char *cmd = argc > 1 ? argv[1] : "probe";
  if (find_device(0x046d, 0) < 0) { printf("{\"ok\":false,\"error\":\"Rally camera not found\"}\n"); return 2; }
  if (parse_descriptors() < 0) { printf("{\"ok\":false,\"error\":\"no UVC camera terminal\"}\n"); return 3; }
  if (!strcmp(cmd, "probe")) {
    fprintf(stderr, "vc interface %d, camera terminal %d, bmControls 0x%08x (zoomAbs=%d panTiltAbs=%d)\n",
            g_vcIf, g_ctId, g_ctControls, !!(g_ctControls & (1u << 9)), !!(g_ctControls & (1u << 11)));
    print_state(1);
    return 0;
  }
  if (!strcmp(cmd, "set") && argc >= 5) return do_set(argv[2], argv[3], argv[4]) ? 1 : 0;
  if (!strcmp(cmd, "serve")) {
    char line[256];
    printf("{\"ready\":true}\n"); fflush(stdout);
    while (fgets(line, sizeof line, stdin)) {
      char a[32] = "", p[32] = "-", t[32] = "-", z[32] = "-";
      sscanf(line, "%31s %31s %31s %31s", a, p, t, z);
      if (!strcmp(a, "get")) print_state(0);
      else if (!strcmp(a, "caps")) print_state(1);
      else if (!strcmp(a, "set")) do_set(p, t, z);
      else { printf("{\"ok\":false,\"error\":\"unknown command\"}\n"); fflush(stdout); }
    }
    return 0;
  }
  fprintf(stderr, "usage: uvcptz probe | set <pan|-> <tilt|-> <zoom|-> | serve\n");
  return 1;
}
