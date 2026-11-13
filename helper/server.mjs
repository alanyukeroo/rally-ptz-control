#!/usr/bin/env node
// Rally PTZ helper for macOS.
//
// macOS's UVCAssistant doesn't pass the Rally's pan/tilt/zoom controls through to
// Chrome, but they can still be driven with UVC control requests over USB. This
// helper wraps the small native tool in ./native (uvcptz) and exposes it on
// http://127.0.0.1:47800 for the web app's HelperPtzController.
//
//   GET  /health        -> { ok, version, device }
//   GET  /capabilities  -> { device, pan: {min,max,step}, tilt: {...}, zoom: {...} }
//   GET  /state         -> { pan, tilt, zoom }
//   POST /state         body { pan?, tilt?, zoom? } -> { ok }
//   POST /home          -> { ok }
//
// Env: PORT (default 47800), RALLY_PTZ_ORIGINS (comma-separated extra allowed
// origins, e.g. your deployed https://… site). Localhost origins are always allowed.

import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const VERSION = 1;
const PORT = Number(process.env.PORT || 47800);
const HOST = '127.0.0.1';
const SRCS = ['uvcptz.c', 'uvc_core.c', 'uvc_core.h'].map((f) => fileURLToPath(new URL(`./native/${f}`, import.meta.url)));
const BIN = fileURLToPath(new URL('./native/uvcptz', import.meta.url));
const EXTRA_ORIGINS = (process.env.RALLY_PTZ_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

if (process.platform !== 'darwin') {
  console.error('The Rally PTZ helper is only needed (and only works) on macOS.');
  process.exit(1);
}

function buildNative() {
  const stale = !existsSync(BIN) || SRCS.some((f) => statSync(BIN).mtimeMs < statSync(f).mtimeMs);
  if (!stale) return;
  console.log('Building native uvcptz…');
  execFileSync(
    'clang',
    ['-O2', '-Wno-deprecated-declarations', '-framework', 'IOKit', '-framework', 'CoreFoundation', '-o', BIN, SRCS[0], SRCS[1]],
    { stdio: 'inherit' },
  );
}

/** Long-lived `uvcptz serve` process, one command at a time. */
class Native {
  proc = null;
  lines = null;
  waiters = [];
  chain = Promise.resolve();
  caps = null;

  async start() {
    if (this.proc) return;
    const proc = spawn(BIN, ['serve'], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.proc = proc;
    this.lines = createInterface({ input: proc.stdout });
    this.lines.on('line', (line) => this.waiters.shift()?.resolve(line));
    proc.on('exit', () => {
      if (this.proc === proc) this.proc = null;
      this.caps = null;
      for (const w of this.waiters.splice(0)) w.reject(new Error('Camera not available'));
    });
    const first = JSON.parse(await this.nextLine(3000));
    if (!first.ready) {
      this.stop();
      throw new Error(first.error || 'Camera not available');
    }
  }

  stop() {
    this.proc?.kill();
    this.proc = null;
    this.caps = null;
  }

  nextLine(timeoutMs) {
    return new Promise((resolve, reject) => {
      const w = { resolve, reject };
      this.waiters.push(w);
      setTimeout(() => {
        const i = this.waiters.indexOf(w);
        if (i >= 0) {
          this.waiters.splice(i, 1);
          reject(new Error('Camera did not respond'));
        }
      }, timeoutMs);
    });
  }

  /** Serialised command → parsed JSON reply. Restarts the native process after failures (e.g. replug). */
  send(cmd) {
    const run = async () => {
      await this.start();
      this.proc.stdin.write(cmd + '\n');
      const reply = JSON.parse(await this.nextLine(3000));
      if (!reply.ok) {
        this.stop();
        throw new Error(reply.error || 'Camera command failed');
      }
      return reply;
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  async capabilities() {
    if (!this.caps) {
      const r = await this.send('caps');
      const range = (a) => (a ? { min: a.min, max: a.max, step: a.step, def: a.def } : undefined);
      this.caps = { device: r.device, pan: range(r.pan), tilt: range(r.tilt), zoom: range(r.zoom) };
    }
    return this.caps;
  }

  async state() {
    const r = await this.send('get');
    return { pan: r.pan?.cur, tilt: r.tilt?.cur, zoom: r.zoom?.cur };
  }

  async set({ pan, tilt, zoom }) {
    const caps = await this.capabilities();
    const fmt = (v, range) => {
      if (typeof v !== 'number' || !Number.isFinite(v) || !range) return '-';
      return String(Math.round(Math.min(range.max, Math.max(range.min, v))));
    };
    await this.send(`set ${fmt(pan, caps.pan)} ${fmt(tilt, caps.tilt)} ${fmt(zoom, caps.zoom)}`);
  }
}

const native = new Native();

function allowedOrigin(origin) {
  if (!origin) return null;
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) return origin;
  return EXTRA_ORIGINS.includes(origin) ? origin : null;
}

function send(res, status, body, origin) {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Origin' };
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 10_000) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const origin = allowedOrigin(req.headers.origin);
  if (req.headers.origin && !origin) return send(res, 403, { ok: false, error: 'Origin not allowed' }, null);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': origin || '',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Private-Network': 'true',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    });
    return res.end();
  }

  const path = new URL(req.url, 'http://x').pathname;
  try {
    if (req.method === 'GET' && path === '/health') {
      const caps = await native.capabilities();
      return send(res, 200, { ok: true, version: VERSION, device: caps.device }, origin);
    }
    if (req.method === 'GET' && path === '/capabilities') return send(res, 200, await native.capabilities(), origin);
    if (req.method === 'GET' && path === '/state') return send(res, 200, await native.state(), origin);
    if (req.method === 'POST' && path === '/state') {
      await native.set(await readBody(req));
      return send(res, 200, { ok: true }, origin);
    }
    if (req.method === 'POST' && path === '/home') {
      const c = await native.capabilities();
      await native.set({ pan: c.pan?.def ?? 0, tilt: c.tilt?.def ?? 0, zoom: c.zoom?.def ?? c.zoom?.min });
      return send(res, 200, { ok: true }, origin);
    }
    send(res, 404, { ok: false, error: 'Not found' }, origin);
  } catch (err) {
    send(res, 503, { ok: false, error: err instanceof Error ? err.message : String(err) }, origin);
  }
});

buildNative();
server.listen(PORT, HOST, async () => {
  console.log(`Rally PTZ helper listening on http://${HOST}:${PORT}`);
  if (EXTRA_ORIGINS.length) console.log(`Extra allowed origins: ${EXTRA_ORIGINS.join(', ')}`);
  try {
    const caps = await native.capabilities();
    console.log(`Camera: ${caps.device}`, JSON.stringify({ pan: caps.pan, tilt: caps.tilt, zoom: caps.zoom }));
  } catch (e) {
    console.log(`No camera yet (${e.message}). Plug in the Rally; it will be picked up on the next request.`);
  }
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    native.stop();
    process.exit(0);
  });
}
