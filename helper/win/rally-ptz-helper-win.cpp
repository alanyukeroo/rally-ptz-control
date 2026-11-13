// rally-ptz-helper (Windows): lets the Rally PTZ web app use the Logitech Rally's own
// Home / presets, which browsers can't reach. Pan/tilt/zoom itself already works in
// Chrome/Edge on Windows, so this helper only adds:
//
//   GET  /health        -> { ok, version, platform, camera, device }
//   GET  /capabilities  -> { device, rallyCommands }       (no ranges: the browser moves the camera)
//   GET  /state         -> { pan, tilt, zoom }             (camera-reported, driver units; used to detect "stopped moving")
//   POST /rally/command body { command: set-home|go-home|save-preset|goto-preset, slot? } -> { ok }
//   POST /uninstall     body { confirm: "remove" } -> removes the installed helper and exits
//
// Camera access: Media Foundation -> IKsControl. The Logitech commands go to the extension
// unit {FFE52D21-8030-4E2C-82D9-F587D00540BD}, selector 2, as a 1-byte SET (same bytes as macOS:
// 0x01 set Home, 0x02 go Home, 0x04-0x0B save preset 1-8, 0x0C-0x13 go to preset 1-8).
//
// Usage:  rally-ptz-helper.exe            run the server (no window; logs to %LOCALAPPDATA%\RallyPTZ\helper.log)
//         rally-ptz-helper.exe probe      print what it finds and exit
//         rally-ptz-helper.exe --version
//         rally-ptz-helper.exe command 02     send one Logitech command byte (manual testing)
//         rally-ptz-helper.exe --origins https://example.com   extra allowed origin(s)
// Env:    PORT (default 47800), RALLY_PTZ_ORIGINS (extra allowed origins, comma-separated)
//
// Build (from macOS/Linux): see helper/win/build.sh

#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfobjects.h>

#include <cctype>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <string>

#define HELPER_VERSION "w1"
#define DEFAULT_PORT 47800
#define RUN_VALUE_NAME L"RallyPTZHelper"

// ---------------------------------------------------------------- KS definitions (self-contained)

struct KsProp {  // == KSPROPERTY / KSIDENTIFIER
  GUID Set;
  ULONG Id;
  ULONG Flags;
};
struct KsPropNode {  // == KSP_NODE
  KsProp Property;
  ULONG NodeId;
  ULONG Reserved;
};
struct KsCameraControl {  // == KSPROPERTY_CAMERACONTROL_S
  KsProp Property;
  LONG Value;
  ULONG Flags;
  ULONG Capabilities;
};

static const ULONG KSPROPERTY_TYPE_GET = 0x00000001;
static const ULONG KSPROPERTY_TYPE_SET = 0x00000002;
static const ULONG KSPROPERTY_TYPE_SETSUPPORT = 0x00000100;
static const ULONG KSPROPERTY_TYPE_TOPOLOGY = 0x10000000;

// {28F54685-06FD-11D2-B27A-00A0C9223196}
static const GUID IID_IKsControl_ = {0x28f54685, 0x06fd, 0x11d2, {0xb2, 0x7a, 0x00, 0xa0, 0xc9, 0x22, 0x31, 0x96}};
// {C6E13370-30AC-11d0-A18C-00A0C9118956}
static const GUID PROPSETID_VIDCAP_CAMERACONTROL_ = {0xc6e13370, 0x30ac, 0x11d0, {0xa1, 0x8c, 0x00, 0xa0, 0xc9, 0x11, 0x89, 0x56}};
// Logitech peripheral extension unit {FFE52D21-8030-4E2C-82D9-F587D00540BD}
static const GUID LOGI_PERIPHERAL_XU = {0xffe52d21, 0x8030, 0x4e2c, {0x82, 0xd9, 0xf5, 0x87, 0xd0, 0x05, 0x40, 0xbd}};
static const ULONG LOGI_CMD_SELECTOR = 2;
static const ULONG CAMCTRL_PAN = 0, CAMCTRL_TILT = 1, CAMCTRL_ZOOM = 3;

struct IKsControlX : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE KsProperty(KsProp *Property, ULONG PropertyLength, LPVOID PropertyData,
                                               ULONG DataLength, ULONG *BytesReturned) = 0;
  virtual HRESULT STDMETHODCALLTYPE KsMethod(void *Method, ULONG MethodLength, LPVOID MethodData, ULONG DataLength,
                                             ULONG *BytesReturned) = 0;
  virtual HRESULT STDMETHODCALLTYPE KsEvent(void *Event, ULONG EventLength, LPVOID EventData, ULONG DataLength,
                                            ULONG *BytesReturned) = 0;
};

// ---------------------------------------------------------------- logging

static FILE *g_log = nullptr;

static void logf_(const char *fmt, ...) {
  FILE *out = g_log ? g_log : stderr;
  char ts[32];
  time_t now = time(nullptr);
  strftime(ts, sizeof ts, "%Y-%m-%d %H:%M:%S", localtime(&now));
  fprintf(out, "[%s] ", ts);
  va_list ap;
  va_start(ap, fmt);
  vfprintf(out, fmt, ap);
  va_end(ap);
  fputc('\n', out);
  fflush(out);
}

static std::string utf8(const wchar_t *w) {
  if (!w) return "";
  int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr);
  std::string s(n > 0 ? n - 1 : 0, '\0');
  if (n > 1) WideCharToMultiByte(CP_UTF8, 0, w, -1, &s[0], n, nullptr, nullptr);
  return s;
}

static std::wstring localAppDir() {
  wchar_t buf[MAX_PATH];
  DWORD n = GetEnvironmentVariableW(L"LOCALAPPDATA", buf, MAX_PATH);
  std::wstring base = (n > 0 && n < MAX_PATH) ? buf : L".";
  return base + L"\\RallyPTZ";
}

// ---------------------------------------------------------------- camera

/** An opened Rally video source. Opened per request and released right after, so the helper
 *  never holds the camera while Teams/Zoom/the browser are using it. */
struct Camera {
  IMFActivate *activate = nullptr;
  IMFMediaSource *source = nullptr;
  IKsControlX *ks = nullptr;
  std::string name;
  ULONG xuNode = (ULONG)-1;

  ~Camera() {
    if (ks) ks->Release();
    if (source) {
      source->Shutdown();
      source->Release();
    }
    if (activate) {
      activate->ShutdownObject();
      activate->Release();
    }
  }

  bool open() {
    IMFAttributes *attr = nullptr;
    if (FAILED(MFCreateAttributes(&attr, 1))) return false;
    attr->SetGUID(MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE, MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID);
    IMFActivate **devs = nullptr;
    UINT32 count = 0;
    HRESULT hr = MFEnumDeviceSources(attr, &devs, &count);
    attr->Release();
    if (FAILED(hr)) return false;
    for (UINT32 i = 0; i < count; i++) {
      WCHAR *wname = nullptr;
      UINT32 len = 0;
      bool pick = false;
      if (!activate && SUCCEEDED(devs[i]->GetAllocatedString(MF_DEVSOURCE_ATTRIBUTE_FRIENDLY_NAME, &wname, &len))) {
        pick = wcsstr(wname, L"Rally") != nullptr;
        if (pick) name = utf8(wname);
        CoTaskMemFree(wname);
      }
      if (pick) activate = devs[i];
      else devs[i]->Release();
    }
    CoTaskMemFree(devs);
    if (!activate) return false;
    if (FAILED(activate->ActivateObject(__uuidof(IMFMediaSource), (void **)&source))) return false;
    if (FAILED(source->QueryInterface(IID_IKsControl_, (void **)&ks))) return false;
    findXuNode();
    return true;
  }

  /** The Logitech extension unit's node in the driver topology (probe node IDs). */
  void findXuNode() {
    for (ULONG node = 0; node < 64; node++) {
      KsPropNode p = {};
      p.Property.Set = LOGI_PERIPHERAL_XU;
      p.Property.Id = LOGI_CMD_SELECTOR;
      p.Property.Flags = KSPROPERTY_TYPE_SETSUPPORT | KSPROPERTY_TYPE_TOPOLOGY;
      p.NodeId = node;
      ULONG ret = 0;
      if (SUCCEEDED(ks->KsProperty(&p.Property, sizeof p, nullptr, 0, &ret))) {
        xuNode = node;
        return;
      }
    }
    // Fallback: a harmless read of another control in the same unit (selector 1, 4 bytes).
    for (ULONG node = 0; node < 64; node++) {
      KsPropNode p = {};
      p.Property.Set = LOGI_PERIPHERAL_XU;
      p.Property.Id = 1;
      p.Property.Flags = KSPROPERTY_TYPE_GET | KSPROPERTY_TYPE_TOPOLOGY;
      p.NodeId = node;
      BYTE buf[4] = {};
      ULONG ret = 0;
      if (SUCCEEDED(ks->KsProperty(&p.Property, sizeof p, buf, sizeof buf, &ret))) {
        xuNode = node;
        return;
      }
    }
  }

  bool hasCommands() const { return xuNode != (ULONG)-1; }

  HRESULT command(BYTE cmd) {
    if (!hasCommands()) return E_NOTIMPL;
    KsPropNode p = {};
    p.Property.Set = LOGI_PERIPHERAL_XU;
    p.Property.Id = LOGI_CMD_SELECTOR;
    p.Property.Flags = KSPROPERTY_TYPE_SET | KSPROPERTY_TYPE_TOPOLOGY;
    p.NodeId = xuNode;
    ULONG ret = 0;
    return ks->KsProperty(&p.Property, sizeof p, &cmd, 1, &ret);
  }

  bool getControl(ULONG id, LONG *value) {
    KsCameraControl c = {};
    c.Property.Set = PROPSETID_VIDCAP_CAMERACONTROL_;
    c.Property.Id = id;
    c.Property.Flags = KSPROPERTY_TYPE_GET;
    ULONG ret = 0;
    if (FAILED(ks->KsProperty(&c.Property, sizeof c, &c, sizeof c, &ret))) return false;
    *value = c.Value;
    return true;
  }
};

// ---------------------------------------------------------------- HTTP

static std::string g_extraOrigins;
static bool g_uninstallRequested = false;
static const char *BUILTIN_ORIGINS[] = {"https://rally-ptz-control.vercel.app", nullptr};
static const char *PREVIEW_PREFIX = "https://rally-ptz-control-";
static const char *PREVIEW_SUFFIX = "-alanyukeroos-projects.vercel.app";

static bool originInList(const std::string &o, const std::string &list) {
  size_t start = 0;
  while (start <= list.size()) {
    size_t end = list.find(',', start);
    if (end == std::string::npos) end = list.size();
    std::string item = list.substr(start, end - start);
    while (!item.empty() && item.front() == ' ') item.erase(item.begin());
    while (!item.empty() && item.back() == ' ') item.pop_back();
    if (!item.empty() && item == o) return true;
    start = end + 1;
  }
  return false;
}

static bool originAllowed(const std::string &o) {
  const char *hosts[] = {"http://localhost", "https://localhost", "http://127.0.0.1", "https://127.0.0.1", nullptr};
  for (int i = 0; hosts[i]; i++) {
    size_t n = strlen(hosts[i]);
    if (o.compare(0, n, hosts[i]) == 0) {
      std::string rest = o.substr(n);
      if (rest.empty()) return true;
      if (rest[0] == ':' && rest.size() > 1) {
        bool digits = true;
        for (size_t k = 1; k < rest.size(); k++) digits = digits && isdigit((unsigned char)rest[k]);
        if (digits) return true;
      }
    }
  }
  for (int i = 0; BUILTIN_ORIGINS[i]; i++)
    if (o == BUILTIN_ORIGINS[i]) return true;
  size_t lp = strlen(PREVIEW_PREFIX), ls = strlen(PREVIEW_SUFFIX);
  if (o.size() > lp + ls && o.compare(0, lp, PREVIEW_PREFIX) == 0 && o.compare(o.size() - ls, ls, PREVIEW_SUFFIX) == 0) {
    for (size_t k = lp; k < o.size() - ls; k++)
      if (!isalnum((unsigned char)o[k]) && o[k] != '-') return false;
    return true;
  }
  return originInList(o, g_extraOrigins);
}

static std::string header(const std::string &req, const char *name) {
  size_t pos = req.find("\r\n");
  size_t ln = strlen(name);
  while (pos != std::string::npos && pos + 2 < req.size()) {
    size_t lineStart = pos + 2;
    size_t lineEnd = req.find("\r\n", lineStart);
    if (lineEnd == std::string::npos || lineEnd == lineStart) break;
    if (lineEnd - lineStart > ln && _strnicmp(req.c_str() + lineStart, name, ln) == 0 && req[lineStart + ln] == ':') {
      std::string v = req.substr(lineStart + ln + 1, lineEnd - lineStart - ln - 1);
      while (!v.empty() && (v.front() == ' ' || v.front() == '\t')) v.erase(v.begin());
      return v;
    }
    pos = lineEnd;
  }
  return "";
}

static const char *statusText(int s) {
  switch (s) {
    case 200: return "OK";
    case 204: return "No Content";
    case 400: return "Bad Request";
    case 403: return "Forbidden";
    case 404: return "Not Found";
    case 413: return "Payload Too Large";
    case 501: return "Not Implemented";
    default: return "Service Unavailable";
  }
}

static void respond(SOCKET fd, int status, const std::string &origin, const char *extra, const std::string &body) {
  std::string h = "HTTP/1.1 " + std::to_string(status) + " " + statusText(status) +
                  "\r\nContent-Type: application/json\r\nCache-Control: no-store\r\nVary: Origin\r\n";
  if (!origin.empty()) h += "Access-Control-Allow-Origin: " + origin + "\r\n";
  if (extra) h += extra;
  h += "Content-Length: " + std::to_string(body.size()) + "\r\nConnection: close\r\n\r\n";
  h += body;
  send(fd, h.data(), (int)h.size(), 0);
}

static double jsonNum(const std::string &body, const char *key) {
  std::string pat = std::string("\"") + key + "\"";
  size_t p = body.find(pat);
  if (p == std::string::npos) return NAN;
  p = body.find(':', p + pat.size());
  if (p == std::string::npos) return NAN;
  const char *s = body.c_str() + p + 1;
  char *end;
  double v = strtod(s, &end);
  return end == s ? NAN : v;
}

static int logiCommandFrom(const std::string &body) {
  size_t c = body.find("\"command\"");
  if (c == std::string::npos) return -1;
  size_t q = body.find('"', body.find(':', c) + 1);
  if (q == std::string::npos) return -1;
  std::string rest = body.substr(q + 1);
  double slot = jsonNum(body, "slot");
  int n = std::isnan(slot) ? 0 : (int)slot;
  auto starts = [&](const char *w) { return rest.compare(0, strlen(w), w) == 0; };
  if (starts("set-home\"")) return 0x01;
  if (starts("go-home\"")) return 0x02;
  if (n >= 1 && n <= 8 && starts("save-preset\"")) return 0x03 + n;
  if (n >= 1 && n <= 8 && starts("goto-preset\"")) return 0x0B + n;
  return -1;
}

static std::string jsonEscape(const std::string &s) {
  std::string o;
  for (char ch : s) {
    if (ch == '"' || ch == '\\') o += '\\';
    if ((unsigned char)ch >= 0x20) o += ch;
  }
  return o;
}

static const char *UNAVAILABLE = "{\"ok\":false,\"error\":\"Rally camera not found or not responding\"}";

static void handle(SOCKET fd) {
  std::string req;
  char buf[4096];
  long clen = 0;
  size_t hdrEnd = std::string::npos;
  while (req.size() < 16384) {
    int r = recv(fd, buf, sizeof buf, 0);
    if (r <= 0) break;
    req.append(buf, r);
    if (hdrEnd == std::string::npos && (hdrEnd = req.find("\r\n\r\n")) != std::string::npos) {
      std::string cl = header(req, "Content-Length");
      clen = cl.empty() ? 0 : strtol(cl.c_str(), nullptr, 10);
      if (clen < 0 || clen > 8192) {
        respond(fd, 413, "", nullptr, "{\"ok\":false,\"error\":\"Body too large\"}");
        return;
      }
    }
    if (hdrEnd != std::string::npos && (long)(req.size() - hdrEnd - 4) >= clen) break;
  }
  if (hdrEnd == std::string::npos) return;

  char method[8] = "", pathBuf[256] = "";
  sscanf(req.c_str(), "%7s %255s", method, pathBuf);
  std::string path = pathBuf;
  if (path.find('?') != std::string::npos) path = path.substr(0, path.find('?'));
  std::string body = req.substr(hdrEnd + 4);

  std::string originHdr = header(req, "Origin");
  std::string origin = (!originHdr.empty() && originAllowed(originHdr)) ? originHdr : "";
  if (!originHdr.empty() && origin.empty()) {
    logf_("rejected origin %s", originHdr.c_str());
    respond(fd, 403, "", nullptr, "{\"ok\":false,\"error\":\"Origin not allowed\"}");
    return;
  }

  if (!strcmp(method, "OPTIONS")) {
    respond(fd, 204, origin,
            "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
            "Access-Control-Allow-Headers: Content-Type\r\n"
            "Access-Control-Allow-Private-Network: true\r\n"
            "Access-Control-Max-Age: 600\r\n",
            "");
    return;
  }

  if (!strcmp(method, "POST") && path == "/uninstall") {
    if (body.find("\"remove\"") == std::string::npos) {
      respond(fd, 400, origin, nullptr, "{\"ok\":false,\"error\":\"Send {\\\"confirm\\\":\\\"remove\\\"}\"}");
    } else {
      respond(fd, 200, origin, nullptr, "{\"ok\":true}");
      g_uninstallRequested = true;
    }
    return;
  }

  Camera cam;
  bool ok = cam.open();
  if (!strcmp(method, "GET") && path == "/health") {
    respond(fd, 200, origin, nullptr,
            std::string("{\"ok\":true,\"version\":\"") + HELPER_VERSION + "\",\"platform\":\"windows\",\"camera\":" +
                (ok ? "true" : "false") + ",\"device\":\"" + jsonEscape(ok ? cam.name : "") + "\"}");
  } else if (!strcmp(method, "GET") && path == "/capabilities") {
    if (!ok) respond(fd, 503, origin, nullptr, UNAVAILABLE);
    else
      respond(fd, 200, origin, nullptr,
              "{\"device\":\"" + jsonEscape(cam.name) + "\",\"rallyCommands\":" +
                  (cam.hasCommands() ? "true" : "false") + "}");
  } else if (!strcmp(method, "GET") && path == "/state") {
    LONG pan = 0, tilt = 0, zoom = 0;
    if (!ok || !cam.getControl(CAMCTRL_PAN, &pan) || !cam.getControl(CAMCTRL_TILT, &tilt) ||
        !cam.getControl(CAMCTRL_ZOOM, &zoom))
      respond(fd, 503, origin, nullptr, UNAVAILABLE);
    else
      respond(fd, 200, origin, nullptr,
              "{\"pan\":" + std::to_string(pan) + ",\"tilt\":" + std::to_string(tilt) + ",\"zoom\":" +
                  std::to_string(zoom) + "}");
  } else if (!strcmp(method, "POST") && path == "/rally/command") {
    int cmd = logiCommandFrom(body);
    if (cmd < 0) respond(fd, 400, origin, nullptr, "{\"ok\":false,\"error\":\"Unknown command\"}");
    else if (!ok) respond(fd, 503, origin, nullptr, UNAVAILABLE);
    else if (!cam.hasCommands())
      respond(fd, 501, origin, nullptr, "{\"ok\":false,\"error\":\"This camera has no Logitech preset/Home control\"}");
    else {
      HRESULT hr = cam.command((BYTE)cmd);
      if (FAILED(hr)) {
        char msg[128];
        snprintf(msg, sizeof msg, "{\"ok\":false,\"error\":\"Camera refused the command (0x%08lx)\"}", (unsigned long)hr);
        respond(fd, 503, origin, nullptr, msg);
      } else {
        logf_("rally command 0x%02x", cmd);
        respond(fd, 200, origin, nullptr, "{\"ok\":true}");
      }
    }
  } else {
    respond(fd, 404, origin, nullptr, "{\"ok\":false,\"error\":\"Not found\"}");
  }
}

// ---------------------------------------------------------------- self-uninstall

static void uninstallSelf() {
  std::wstring dir = localAppDir();
  std::wstring installed = dir + L"\\rally-ptz-helper.exe";
  wchar_t self[MAX_PATH];
  GetModuleFileNameW(nullptr, self, MAX_PATH);
  HKEY key;
  if (RegOpenKeyExW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Run", 0, KEY_SET_VALUE, &key) ==
      ERROR_SUCCESS) {
    RegDeleteValueW(key, RUN_VALUE_NAME);
    RegCloseKey(key);
  }
  if (_wcsicmp(self, installed.c_str()) != 0) {
    logf_("uninstall requested, but this isn't the installed copy; just exiting");
    ExitProcess(0);
  }
  logf_("uninstalling: removing %s", utf8(dir.c_str()).c_str());
  if (g_log) {
    fclose(g_log);
    g_log = nullptr;
  }
  // A running .exe can't delete itself: let a hidden cmd do it once we've exited.
  std::wstring cmd = L"cmd.exe /c ping -n 3 127.0.0.1 >nul & rmdir /s /q \"" + dir + L"\"";
  STARTUPINFOW si = {};
  si.cb = sizeof si;
  PROCESS_INFORMATION pi = {};
  if (CreateProcessW(nullptr, &cmd[0], nullptr, nullptr, FALSE, CREATE_NO_WINDOW | DETACHED_PROCESS, nullptr, nullptr,
                     &si, &pi)) {
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
  }
  ExitProcess(0);
}

// ---------------------------------------------------------------- main

static int serve(int port) {
  WSADATA wsa;
  WSAStartup(MAKEWORD(2, 2), &wsa);
  SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  sockaddr_in addr = {};
  addr.sin_family = AF_INET;
  addr.sin_port = htons((u_short)port);
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  // No SO_REUSEADDR: on Windows that would let a second copy steal the port.
  if (bind(s, (sockaddr *)&addr, sizeof addr) == SOCKET_ERROR) {
    logf_("cannot listen on 127.0.0.1:%d (already running?)", port);
    return 1;
  }
  listen(s, 16);
  logf_("Rally PTZ helper %s (Windows) listening on http://127.0.0.1:%d", HELPER_VERSION, port);
  {
    Camera cam;
    if (cam.open())
      logf_("camera: %s (Logitech commands %s)", cam.name.c_str(), cam.hasCommands() ? "available" : "NOT found");
    else
      logf_("Rally camera not found yet; will retry on each request");
  }
  for (;;) {
    SOCKET c = accept(s, nullptr, nullptr);
    if (c == INVALID_SOCKET) continue;
    DWORD tv = 2000;
    setsockopt(c, SOL_SOCKET, SO_RCVTIMEO, (const char *)&tv, sizeof tv);
    setsockopt(c, SOL_SOCKET, SO_SNDTIMEO, (const char *)&tv, sizeof tv);
    handle(c);
    closesocket(c);
    if (g_uninstallRequested) uninstallSelf();
  }
}

static void attachConsoleForOutput() {
  if (AttachConsole(ATTACH_PARENT_PROCESS)) {
    freopen("CONOUT$", "w", stdout);
    freopen("CONOUT$", "w", stderr);
  }
}

int WINAPI WinMain(HINSTANCE, HINSTANCE, LPSTR, int) {
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  MFStartup(MF_VERSION);

  char extra[2048];
  if (GetEnvironmentVariableA("RALLY_PTZ_ORIGINS", extra, sizeof extra) > 0) g_extraOrigins = extra;
  // --origins <list>: used by the installer's auto-start entry (the Run key can't set env vars).
  for (int i = 1; i + 1 < __argc; i++) {
    if (!strcmp(__argv[i], "--origins")) {
      if (!g_extraOrigins.empty()) g_extraOrigins += ",";
      g_extraOrigins += __argv[i + 1];
    }
  }

  const char *arg = __argc > 1 ? __argv[1] : "";
  if (!strcmp(arg, "--version") || !strcmp(arg, "-v")) {
    attachConsoleForOutput();
    printf("rally-ptz-helper %s (windows)\n", HELPER_VERSION);
    return 0;
  }
  if (!strcmp(arg, "probe")) {
    attachConsoleForOutput();
    Camera cam;
    if (!cam.open()) {
      printf("{\"ok\":false,\"error\":\"Rally camera not found\"}\n");
      return 2;
    }
    LONG pan = 0, tilt = 0, zoom = 0;
    bool pt = cam.getControl(CAMCTRL_PAN, &pan) && cam.getControl(CAMCTRL_TILT, &tilt);
    bool z = cam.getControl(CAMCTRL_ZOOM, &zoom);
    printf("{\"ok\":true,\"device\":\"%s\",\"rallyCommands\":%s,\"xuNode\":%ld,\"pan\":%ld,\"tilt\":%ld,\"zoom\":%ld,"
           "\"readPanTilt\":%s,\"readZoom\":%s}\n",
           jsonEscape(cam.name).c_str(), cam.hasCommands() ? "true" : "false", cam.hasCommands() ? (long)cam.xuNode : -1L,
           pan, tilt, zoom, pt ? "true" : "false", z ? "true" : "false");
    return 0;
  }
  if (!strcmp(arg, "command") && __argc > 2) {  // e.g. command 02 (go Home), for manual testing
    attachConsoleForOutput();
    Camera cam;
    if (!cam.open() || !cam.hasCommands()) {
      printf("camera or Logitech control not found\n");
      return 2;
    }
    BYTE b = (BYTE)strtol(__argv[2], nullptr, 16);
    HRESULT hr = cam.command(b);
    printf("command 0x%02x -> 0x%08lx\n", b, (unsigned long)hr);
    return FAILED(hr) ? 1 : 0;
  }

  std::wstring dir = localAppDir();
  CreateDirectoryW(dir.c_str(), nullptr);
  g_log = _wfopen((dir + L"\\helper.log").c_str(), L"a");
  char portBuf[16];
  int port = GetEnvironmentVariableA("PORT", portBuf, sizeof portBuf) > 0 ? atoi(portBuf) : DEFAULT_PORT;
  return serve(port);
}
