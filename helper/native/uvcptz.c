// uvcptz: CLI around uvc_core for the Node helper (helper/server.mjs).
//   uvcptz probe                          -> JSON with ranges + current values
//   uvcptz set <pan|-> <tilt|-> <zoom|->  -> absolute move
//   uvcptz serve                          -> line protocol on stdin/stdout: get | caps | set p t z
// Build: clang -O2 -framework IOKit -framework CoreFoundation -o uvcptz uvcptz.c uvc_core.c
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "uvc_core.h"

static char g_name[128];

static void print_state(int full) {
  uvc_info s;
  int e = uvc_read(&s, full);
  if (e) {
    printf("{\"ok\":false,\"error\":\"read 0x%x\"}\n", e);
    fflush(stdout);
    return;
  }
  printf("{\"ok\":true,\"device\":\"%s\"", g_name);
  const char *names[3] = {"pan", "tilt", "zoom"};
  int32_t *vals[3] = {s.pan, s.tilt, s.zoom};
  int has[3] = {s.has_pantilt, s.has_pantilt, s.has_zoom};
  for (int a = 0; a < 3; a++) {
    if (!has[a]) continue;
    printf(",\"%s\":{\"cur\":%d", names[a], vals[a][UVC_CUR]);
    if (full)
      printf(",\"min\":%d,\"max\":%d,\"step\":%d,\"def\":%d", vals[a][UVC_MIN], vals[a][UVC_MAX], vals[a][UVC_RES],
             vals[a][UVC_DEF]);
    printf("}");
  }
  printf("}\n");
  fflush(stdout);
}

static int do_set(const char *sp, const char *st, const char *sz) {
  int want_pt = strcmp(sp, "-") || strcmp(st, "-");
  int want_z = strcmp(sz, "-") != 0;
  int32_t pan = 0, tilt = 0;
  if (want_pt) {
    uvc_info cur;
    if (uvc_read(&cur, 0) == 0) {
      pan = cur.pan[UVC_CUR];
      tilt = cur.tilt[UVC_CUR];
    }
    if (strcmp(sp, "-")) pan = atoi(sp);
    if (strcmp(st, "-")) tilt = atoi(st);
  }
  int e = uvc_set(want_pt, pan, tilt, want_z, want_z ? atoi(sz) : 0);
  if (e)
    printf("{\"ok\":false,\"error\":\"set 0x%x\"}\n", e);
  else
    printf("{\"ok\":true}\n");
  fflush(stdout);
  return e ? -1 : 0;
}

int main(int argc, char **argv) {
  const char *cmd = argc > 1 ? argv[1] : "probe";
  int r = uvc_open(g_name, sizeof g_name);
  if (r == -1) { printf("{\"ok\":false,\"error\":\"Rally camera not found\"}\n"); return 2; }
  if (r < 0) { printf("{\"ok\":false,\"error\":\"no UVC camera terminal\"}\n"); return 3; }

  if (!strcmp(cmd, "probe")) { print_state(1); return 0; }
  if (!strcmp(cmd, "set") && argc >= 5) return do_set(argv[2], argv[3], argv[4]) ? 1 : 0;
  if (!strcmp(cmd, "serve")) {
    char line[256];
    printf("{\"ready\":true}\n");
    fflush(stdout);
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
