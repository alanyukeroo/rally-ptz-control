// rally-ptz-helper: local PTZ bridge for the Logitech Rally camera on macOS.
//
// macOS's UVCAssistant doesn't pass the Rally's pan/tilt/zoom controls through to
// browsers, but the camera still accepts standard UVC control requests over USB.
// This single binary sends those requests (IOKit) and exposes them over HTTP on
// 127.0.0.1:47800 for the web app's HelperPtzController.
//
//   GET  /health        -> { ok, version, device }
//   GET  /capabilities  -> { device, pan: {min,max,step,def}, tilt: {...}, zoom: {...} }
//   GET  /state         -> { pan, tilt, zoom }
//   POST /state         body { pan?, tilt?, zoom? } -> { ok }
//   POST /home          -> { ok }
//   POST /uninstall     body { confirm: "remove" } -> removes the installed helper (LaunchAgent + files) and exits
//   POST /rally/command body { command: set-home|go-home|save-preset|goto-preset, slot? } -> { ok }
//                       (stored in the camera itself, like the Rally remote)
//
// Usage:  rally-ptz-helper            run the server
//         rally-ptz-helper probe      print capabilities + state as JSON and exit
// Env:    PORT                 (default 47800)
//         RALLY_PTZ_ORIGINS    extra allowed origins, comma-separated
//
// UVC access lives in native/uvc_core.c (shared with the desktop app).
// Build (universal): see helper/build.sh

#include "native/uvc_core.h"

#include <arpa/inet.h>
#include <ctype.h>
#include <errno.h>
#include <math.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>
#include <limits.h>
#include <mach-o/dyld.h>
#include <spawn.h>

extern char **environ;

#define HELPER_VERSION "4"
#define DEFAULT_PORT 47800

// Origins that may call the helper besides localhost. Preview deployments of the
// same Vercel project are allowed by pattern (see origin_allowed).
static const char *BUILTIN_ORIGINS[] = {"https://rally-ptz-control.vercel.app", NULL};
static const char *PREVIEW_PREFIX = "https://rally-ptz-control-";
static const char *PREVIEW_SUFFIX = "-alanyukeroos-projects.vercel.app";

// ---------------------------------------------------------------- logging

static void logf_(const char *fmt, ...) {
  char ts[32];
  time_t now = time(NULL);
  strftime(ts, sizeof ts, "%Y-%m-%d %H:%M:%S", localtime(&now));
  fprintf(stderr, "[%s] ", ts);
  va_list ap;
  va_start(ap, fmt);
  vfprintf(stderr, fmt, ap);
  va_end(ap);
  fputc('\n', stderr);
  fflush(stderr);
}

// ---------------------------------------------------------------- camera (shared UVC core)

typedef struct {
  int32_t min, max, step, def;
} Range;

static int g_open = 0;
static char g_name[128] = "";
static uvc_info g_caps;  // min/max/step/def captured when the camera is opened

static void close_camera(void) {
  uvc_close();
  g_open = 0;
}

/** Make sure the camera is open. Re-discovers it after an unplug. */
static int open_camera(void) {
  if (g_open) return 0;
  if (uvc_open(g_name, sizeof g_name) != 0) return -1;
  if (uvc_read(&g_caps, 1) != 0) {
    close_camera();
    return -1;
  }
  g_open = 1;
  logf_("camera: %s (pan/tilt %s, zoom %s)", g_name, g_caps.has_pantilt ? "yes" : "no",
        g_caps.has_zoom ? "yes" : "no");
  return 0;
}

/** Like open_camera(), but also checks a cached handle still answers (e.g. after an unplug). */
static int ensure_camera_alive(void) {
  if (g_open) {
    uvc_info cur;
    if (uvc_read(&cur, 0) == 0) return 0;
    logf_("camera stopped responding; looking for it again");
    close_camera();
  }
  return open_camera();
}

static Range range_of(const int32_t v[5]) { return (Range){v[UVC_MIN], v[UVC_MAX], v[UVC_RES], v[UVC_DEF]}; }

static int32_t clampi(double v, Range r) {
  if (v < r.min) v = r.min;
  if (v > r.max) v = r.max;
  return (int32_t)(v < 0 ? v - 0.5 : v + 0.5);
}

// ---------------------------------------------------------------- JSON bits

static double json_num(const char *body, const char *key);

static void range_json(char *out, size_t n, const char *key, Range r) {
  snprintf(out, n, ",\"%s\":{\"min\":%d,\"max\":%d,\"step\":%d,\"def\":%d}", key, r.min, r.max, r.step, r.def);
}

static void json_escape(char *out, size_t n, const char *s) {
  size_t j = 0;
  for (; *s && j + 2 < n; s++) {
    if (*s == '"' || *s == '\\') out[j++] = '\\';
    if ((unsigned char)*s >= 0x20) out[j++] = *s;
  }
  out[j] = 0;
}

static int caps_json(char *out, size_t n) {
  if (ensure_camera_alive() < 0) return -1;
  char name[160], p[96] = "", t[96] = "", z[96] = "";
  json_escape(name, sizeof name, g_name);
  if (g_caps.has_pantilt) {
    range_json(p, sizeof p, "pan", range_of(g_caps.pan));
    range_json(t, sizeof t, "tilt", range_of(g_caps.tilt));
  }
  if (g_caps.has_zoom) range_json(z, sizeof z, "zoom", range_of(g_caps.zoom));
  snprintf(out, n, "{\"device\":\"%s\"%s%s%s,\"rallyCommands\":%s}", name, p, t, z,
           uvc_has_logi_commands() ? "true" : "false");
  return 0;
}

static int state_json(char *out, size_t n) {
  if (open_camera() < 0) return -1;
  uvc_info cur;
  if (uvc_read(&cur, 0) != 0) {
    close_camera();
    return -1;
  }
  char p[64] = "", z[32] = "";
  if (cur.has_pantilt) snprintf(p, sizeof p, "\"pan\":%d,\"tilt\":%d", cur.pan[UVC_CUR], cur.tilt[UVC_CUR]);
  if (cur.has_zoom) snprintf(z, sizeof z, "%s\"zoom\":%d", p[0] ? "," : "", cur.zoom[UVC_CUR]);
  snprintf(out, n, "{%s%s}", p, z);
  return 0;
}

/** NAN = leave that axis alone. */
static int set_ptz(double pan, double tilt, double zoom) {
  if (open_camera() < 0) return -1;
  int setPT = g_caps.has_pantilt && (!isnan(pan) || !isnan(tilt));
  int setZ = g_caps.has_zoom && !isnan(zoom);
  if (!setPT && !setZ) return 0;
  int32_t p = 0, t = 0;
  if (setPT) {
    uvc_info cur;
    if (uvc_read(&cur, 0) != 0) {
      close_camera();
      return -1;
    }
    p = isnan(pan) ? cur.pan[UVC_CUR] : clampi(pan, range_of(g_caps.pan));
    t = isnan(tilt) ? cur.tilt[UVC_CUR] : clampi(tilt, range_of(g_caps.tilt));
  }
  int32_t z = setZ ? clampi(zoom, range_of(g_caps.zoom)) : 0;
  if (uvc_set(setPT, p, t, setZ, z) != 0) {
    close_camera();
    return -1;
  }
  return 0;
}

/** Body {"command": "set-home" | "go-home" | "save-preset" | "goto-preset", "slot": 1..8} -> Logitech byte, or -1. */
static int logi_command_from(const char *body) {
  if (!body) return -1;
  const char *c = strstr(body, "\"command\"");
  if (!c) return -1;
  c = strchr(c + 9, ':');
  if (!c) return -1;
  c = strchr(c, '"');
  if (!c) return -1;
  c++;
  double slot = json_num(body, "slot");
  int n = isnan(slot) ? 0 : (int)slot;
  if (!strncmp(c, "set-home\"", 9)) return UVC_LOGI_SET_HOME;
  if (!strncmp(c, "go-home\"", 8)) return UVC_LOGI_GO_HOME;
  if (n >= 1 && n <= 8 && !strncmp(c, "save-preset\"", 12)) return UVC_LOGI_SAVE_PRESET(n);
  if (n >= 1 && n <= 8 && !strncmp(c, "goto-preset\"", 12)) return UVC_LOGI_GOTO_PRESET(n);
  return -1;
}

static double json_num(const char *body, const char *key) {
  char pat[32];
  snprintf(pat, sizeof pat, "\"%s\"", key);
  const char *p = body ? strstr(body, pat) : NULL;
  if (!p) return NAN;
  p += strlen(pat);
  while (*p && isspace((unsigned char)*p)) p++;
  if (*p != ':') return NAN;
  p++;
  while (*p && isspace((unsigned char)*p)) p++;
  char *end;
  double v = strtod(p, &end);
  return end == p || !isfinite(v) ? NAN : v;
}

// ---------------------------------------------------------------- self-uninstall

#define AGENT_LABEL "app.rallyptz.helper"

/** True when this process is the copy installed by install.sh (not a dev build in the repo). */
static int installed_paths(char *bin, size_t nb, char *plist, size_t np, char *dir, size_t nd, char *log, size_t nl) {
  const char *home = getenv("HOME");
  if (!home) return 0;
  snprintf(dir, nd, "%s/Library/Application Support/RallyPTZ", home);
  snprintf(bin, nb, "%s/rally-ptz-helper", dir);
  snprintf(plist, np, "%s/Library/LaunchAgents/%s.plist", home, AGENT_LABEL);
  snprintf(log, nl, "%s/Library/Logs/RallyPTZHelper.log", home);
  char self[PATH_MAX], selfReal[PATH_MAX], binReal[PATH_MAX];
  uint32_t size = sizeof self;
  if (_NSGetExecutablePath(self, &size) != 0) return 0;
  if (!realpath(self, selfReal) || !realpath(bin, binReal)) return 0;
  return strcmp(selfReal, binReal) == 0;
}

/** Remove the LaunchAgent and files, then unload ourselves (launchctl bootout ends this process). */
static void uninstall_self(void) {
  char bin[PATH_MAX], plist[PATH_MAX], dir[PATH_MAX], log[PATH_MAX];
  if (!installed_paths(bin, sizeof bin, plist, sizeof plist, dir, sizeof dir, log, sizeof log)) {
    logf_("uninstall requested, but this isn't the installed copy; just exiting");
    exit(0);
  }
  logf_("uninstalling: removing %s and %s", plist, dir);
  unlink(plist);
  unlink(bin);
  rmdir(dir);
  unlink(log);
  char target[64];
  snprintf(target, sizeof target, "gui/%u/%s", getuid(), AGENT_LABEL);
  char *args[] = {"/bin/launchctl", "bootout", target, NULL};
  pid_t pid;
  posix_spawn(&pid, args[0], NULL, NULL, args, environ);
  sleep(2);  // bootout normally terminates us before this returns
  exit(0);
}

// ---------------------------------------------------------------- HTTP

static char g_extraOrigins[2048] = "";
static volatile int g_uninstall_requested = 0;

static int origin_in_list(const char *origin, const char *list) {
  size_t n = strlen(origin);
  for (const char *p = list; p && *p;) {
    while (*p == ',' || *p == ' ') p++;
    const char *e = p;
    while (*e && *e != ',') e++;
    const char *t = e;
    while (t > p && t[-1] == ' ') t--;
    if ((size_t)(t - p) == n && !strncmp(p, origin, n)) return 1;
    p = e;
  }
  return 0;
}

static int origin_allowed(const char *o) {
  const char *hosts[] = {"http://localhost", "https://localhost", "http://127.0.0.1", "https://127.0.0.1", NULL};
  for (int i = 0; hosts[i]; i++) {
    size_t n = strlen(hosts[i]);
    if (!strncmp(o, hosts[i], n)) {
      const char *r = o + n;
      if (!*r) return 1;
      if (*r == ':') {
        r++;
        if (!*r) return 0;
        while (isdigit((unsigned char)*r)) r++;
        if (!*r) return 1;
      }
    }
  }
  for (int i = 0; BUILTIN_ORIGINS[i]; i++)
    if (!strcmp(o, BUILTIN_ORIGINS[i])) return 1;
  size_t lo = strlen(o), lp = strlen(PREVIEW_PREFIX), ls = strlen(PREVIEW_SUFFIX);
  if (lo > lp + ls && !strncmp(o, PREVIEW_PREFIX, lp) && !strcmp(o + lo - ls, PREVIEW_SUFFIX)) {
    for (const char *c = o + lp; c < o + lo - ls; c++)
      if (!isalnum((unsigned char)*c) && *c != '-') return 0;
    return 1;
  }
  return origin_in_list(o, g_extraOrigins);
}

static int get_header(const char *req, const char *name, char *out, size_t n) {
  const char *line = strstr(req, "\r\n");
  size_t ln = strlen(name);
  while (line && line[2] && !(line[2] == '\r' && line[3] == '\n')) {
    line += 2;
    if (!strncasecmp(line, name, ln) && line[ln] == ':') {
      const char *v = line + ln + 1;
      while (*v == ' ' || *v == '\t') v++;
      const char *e = strstr(v, "\r\n");
      size_t len = e ? (size_t)(e - v) : strlen(v);
      if (len >= n) len = n - 1;
      memcpy(out, v, len);
      out[len] = 0;
      return 1;
    }
    line = strstr(line, "\r\n");
  }
  out[0] = 0;
  return 0;
}

static const char *status_text(int s) {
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

static void respond(int fd, int status, const char *origin, const char *extra, const char *body) {
  char head[1024];
  int n = snprintf(head, sizeof head,
                   "HTTP/1.1 %d %s\r\n"
                   "Content-Type: application/json\r\n"
                   "Cache-Control: no-store\r\n"
                   "Vary: Origin\r\n"
                   "%s%s%s"
                   "%s"
                   "Content-Length: %zu\r\n"
                   "Connection: close\r\n\r\n",
                   status, status_text(status), origin ? "Access-Control-Allow-Origin: " : "", origin ? origin : "",
                   origin ? "\r\n" : "", extra ? extra : "", body ? strlen(body) : 0);
  send(fd, head, n, 0);
  if (body) send(fd, body, strlen(body), 0);
}

static void handle(int fd) {
  static char req[16384];
  size_t n = 0;
  long clen = 0;
  char *hdrEnd = NULL;
  while (n < sizeof req - 1) {
    ssize_t r = recv(fd, req + n, sizeof req - 1 - n, 0);
    if (r <= 0) break;
    n += (size_t)r;
    req[n] = 0;
    if (!hdrEnd && (hdrEnd = strstr(req, "\r\n\r\n"))) {
      char cl[32];
      if (get_header(req, "Content-Length", cl, sizeof cl)) clen = strtol(cl, NULL, 10);
      if (clen < 0 || clen > 8192) {
        respond(fd, 413, NULL, NULL, "{\"ok\":false,\"error\":\"Body too large\"}");
        return;
      }
    }
    if (hdrEnd && (long)(n - (size_t)(hdrEnd + 4 - req)) >= clen) break;
  }
  req[n] = 0;
  if (!hdrEnd) return;

  char method[8] = "", path[256] = "";
  sscanf(req, "%7s %255s", method, path);
  char *q = strchr(path, '?');
  if (q) *q = 0;
  const char *body = hdrEnd + 4;

  char originHdr[512];
  int hasOrigin = get_header(req, "Origin", originHdr, sizeof originHdr) && originHdr[0];
  const char *origin = hasOrigin && origin_allowed(originHdr) ? originHdr : NULL;
  if (hasOrigin && !origin) {
    logf_("rejected origin %s", originHdr);
    respond(fd, 403, NULL, NULL, "{\"ok\":false,\"error\":\"Origin not allowed\"}");
    return;
  }

  if (!strcmp(method, "OPTIONS")) {
    respond(fd, 204, origin,
            "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
            "Access-Control-Allow-Headers: Content-Type\r\n"
            "Access-Control-Allow-Private-Network: true\r\n"
            "Access-Control-Max-Age: 600\r\n",
            NULL);
    return;
  }

  static char out[2048];
  const char *unavailable = "{\"ok\":false,\"error\":\"Rally camera not found or not responding\"}";
  if (!strcmp(method, "GET") && !strcmp(path, "/health")) {
    char name[160] = "";
    int ok = ensure_camera_alive() == 0;
    json_escape(name, sizeof name, g_name);
    snprintf(out, sizeof out, "{\"ok\":true,\"version\":\"%s\",\"camera\":%s,\"device\":\"%s\"}", HELPER_VERSION,
             ok ? "true" : "false", ok ? name : "");
    respond(fd, 200, origin, NULL, out);
  } else if (!strcmp(method, "GET") && !strcmp(path, "/capabilities")) {
    if (caps_json(out, sizeof out) < 0) respond(fd, 503, origin, NULL, unavailable);
    else respond(fd, 200, origin, NULL, out);
  } else if (!strcmp(method, "GET") && !strcmp(path, "/state")) {
    if (state_json(out, sizeof out) < 0) respond(fd, 503, origin, NULL, unavailable);
    else respond(fd, 200, origin, NULL, out);
  } else if (!strcmp(method, "POST") && !strcmp(path, "/state")) {
    if (set_ptz(json_num(body, "pan"), json_num(body, "tilt"), json_num(body, "zoom")) < 0)
      respond(fd, 503, origin, NULL, unavailable);
    else respond(fd, 200, origin, NULL, "{\"ok\":true}");
  } else if (!strcmp(method, "POST") && !strcmp(path, "/uninstall")) {
    if (!body || !strstr(body, "\"remove\"")) {
      respond(fd, 400, origin, NULL, "{\"ok\":false,\"error\":\"Send {\\\"confirm\\\":\\\"remove\\\"}\"}");
    } else {
      respond(fd, 200, origin, NULL, "{\"ok\":true}");
      g_uninstall_requested = 1;
    }
  } else if (!strcmp(method, "POST") && !strcmp(path, "/rally/command")) {
    // Commands stored in the camera itself (Home / presets), like the Rally remote.
    int cmd = logi_command_from(body);
    if (cmd < 0) {
      respond(fd, 400, origin, NULL, "{\"ok\":false,\"error\":\"Unknown command\"}");
    } else if (ensure_camera_alive() < 0) {
      respond(fd, 503, origin, NULL, unavailable);
    } else if (!uvc_has_logi_commands()) {
      respond(fd, 501, origin, NULL, "{\"ok\":false,\"error\":\"This camera has no Logitech preset/Home control\"}");
    } else if (uvc_logi_command((uint8_t)cmd) != 0) {
      close_camera();
      respond(fd, 503, origin, NULL, unavailable);
    } else {
      logf_("rally command 0x%02x", cmd);
      respond(fd, 200, origin, NULL, "{\"ok\":true}");
    }
  } else if (!strcmp(method, "POST") && !strcmp(path, "/home")) {
    if (open_camera() < 0 || set_ptz(g_caps.pan[UVC_DEF], g_caps.tilt[UVC_DEF], g_caps.zoom[UVC_DEF]) < 0)
      respond(fd, 503, origin, NULL, unavailable);
    else respond(fd, 200, origin, NULL, "{\"ok\":true}");
  } else {
    respond(fd, 404, origin, NULL, "{\"ok\":false,\"error\":\"Not found\"}");
  }
}

static int serve(int port) {
  int s = socket(AF_INET, SOCK_STREAM, 0);
  if (s < 0) { perror("socket"); return 1; }
  int one = 1;
  setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
  struct sockaddr_in addr = {0};
  addr.sin_family = AF_INET;
  addr.sin_port = htons((uint16_t)port);
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  if (bind(s, (struct sockaddr *)&addr, sizeof addr) < 0) {
    logf_("cannot listen on 127.0.0.1:%d (%s). Is another helper already running?", port, strerror(errno));
    return 1;
  }
  listen(s, 16);
  logf_("Rally PTZ helper v%s listening on http://127.0.0.1:%d", HELPER_VERSION, port);
  if (g_extraOrigins[0]) logf_("extra allowed origins: %s", g_extraOrigins);
  if (open_camera() < 0) logf_("Rally camera not found yet; will retry on each request");

  for (;;) {
    int c = accept(s, NULL, NULL);
    if (c < 0) {
      if (errno == EINTR) continue;
      logf_("accept: %s", strerror(errno));
      continue;
    }
    struct timeval tv = {2, 0};
    setsockopt(c, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
    setsockopt(c, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
    setsockopt(c, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof one);
    handle(c);
    close(c);
    if (g_uninstall_requested) uninstall_self();
  }
}

int main(int argc, char **argv) {
  signal(SIGPIPE, SIG_IGN);
  const char *extra = getenv("RALLY_PTZ_ORIGINS");
  if (extra) snprintf(g_extraOrigins, sizeof g_extraOrigins, "%s", extra);

  if (argc > 1 && !strcmp(argv[1], "probe")) {
    char c[2048], s[256];
    if (caps_json(c, sizeof c) < 0 || state_json(s, sizeof s) < 0) {
      printf("{\"ok\":false,\"error\":\"Rally camera not found or not responding\"}\n");
      return 2;
    }
    printf("{\"ok\":true,\"capabilities\":%s,\"state\":%s}\n", c, s);
    return 0;
  }
  if (argc > 1 && (!strcmp(argv[1], "--version") || !strcmp(argv[1], "-v"))) {
    printf("rally-ptz-helper %s\n", HELPER_VERSION);
    return 0;
  }
  const char *p = getenv("PORT");
  return serve(p ? atoi(p) : DEFAULT_PORT);
}
