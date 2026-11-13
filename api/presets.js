// Shared presets per room, stored in Redis (Upstash via the Vercel Marketplace).
//
//   GET /api/presets?room=<room>   -> { room, presets, autoRecall, hasPin, updatedAt }
//   PUT /api/presets?room=<room>   body { presets, autoRecall, pin?, newPin? } -> { ok, hasPin, updatedAt }
//
// A room is open until someone sets a PIN (newPin). After that, every change needs that PIN.
// Reading presets never needs a PIN.
//
// Env (added by the Upstash integration): KV_REST_API_URL + KV_REST_API_TOKEN
// (or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN). Optional: PRESETS_SECRET (PIN hash pepper).

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const SECRET = process.env.PRESETS_SECRET || 'rally-ptz';

const PRESET_COUNT = 6;
const ROOM_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const MAX_FAILS = 10; // wrong PINs per room per 10 minutes

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function redis(...command) {
  const res = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(data.error || `Redis HTTP ${res.status}`);
  return data.result;
}

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const pinHash = (room, pin) => sha256(`${SECRET}:${room}:${pin}`);

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e7 ? v : undefined;
}

function sanitizePresets(raw) {
  const out = Array.from({ length: PRESET_COUNT }, () => null);
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i < PRESET_COUNT; i++) {
    const p = raw[i];
    if (!p || typeof p !== 'object') continue;
    out[i] = {
      name: typeof p.name === 'string' ? p.name.slice(0, 40) : `Preset ${i + 1}`,
      pan: num(p.pan),
      tilt: num(p.tilt),
      zoom: num(p.zoom),
      savedAt: num(p.savedAt) ?? Date.now(),
    };
  }
  return out;
}

function sanitizeAutoRecall(v) {
  return Number.isInteger(v) && v >= 0 && v < PRESET_COUNT ? v : null;
}

function roomFrom(request) {
  const room = new URL(request.url).searchParams.get('room') || '';
  return ROOM_RE.test(room) ? room : null;
}

async function loadDoc(room) {
  const raw = await redis('GET', `room:${room}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function notConfigured() {
  return json(503, { error: 'Shared presets aren’t set up yet (no database connected to this Vercel project).' });
}

export async function GET(request) {
  if (!REDIS_URL || !REDIS_TOKEN) return notConfigured();
  const room = roomFrom(request);
  if (!room) return json(400, { error: 'Invalid room name.' });
  try {
    const doc = await loadDoc(room);
    return json(200, {
      room,
      presets: doc ? sanitizePresets(doc.presets) : null,
      autoRecall: doc ? sanitizeAutoRecall(doc.autoRecall) : null,
      hasPin: !!doc?.pinHash,
      updatedAt: doc?.updatedAt ?? null,
    });
  } catch (e) {
    return json(502, { error: `Storage error: ${e.message}` });
  }
}

export async function PUT(request) {
  if (!REDIS_URL || !REDIS_TOKEN) return notConfigured();
  const room = roomFrom(request);
  if (!room) return json(400, { error: 'Invalid room name.' });
  const text = await request.text();
  if (text.length > 20_000) return json(413, { error: 'Too large.' });
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json(400, { error: 'Invalid JSON.' });
  }

  try {
    const doc = await loadDoc(room);
    if (doc?.pinHash) {
      const failKey = `fail:${room}`;
      const fails = Number(await redis('GET', failKey)) || 0;
      if (fails >= MAX_FAILS) return json(429, { error: 'Too many wrong PINs. Try again in 10 minutes.' });
      const pin = typeof body.pin === 'string' ? body.pin : '';
      if (!pin) return json(401, { error: 'This room is locked. Enter its PIN to save.', pinRequired: true });
      if ((await pinHash(room, pin)) !== doc.pinHash) {
        await redis('INCR', failKey);
        await redis('EXPIRE', failKey, 600);
        return json(401, { error: 'Wrong PIN.', pinRequired: true });
      }
    }

    let nextPinHash = doc?.pinHash;
    if (typeof body.newPin === 'string') {
      const np = body.newPin.trim();
      if (np && !/^\S{4,32}$/.test(np)) return json(400, { error: 'PIN must be 4–32 characters, no spaces.' });
      nextPinHash = np ? await pinHash(room, np) : undefined;
    }

    const next = {
      presets: body.presets !== undefined ? sanitizePresets(body.presets) : sanitizePresets(doc?.presets),
      autoRecall: body.autoRecall !== undefined ? sanitizeAutoRecall(body.autoRecall) : sanitizeAutoRecall(doc?.autoRecall),
      pinHash: nextPinHash,
      updatedAt: Date.now(),
    };
    await redis('SET', `room:${room}`, JSON.stringify(next));
    return json(200, { ok: true, hasPin: !!next.pinHash, updatedAt: next.updatedAt });
  } catch (e) {
    return json(502, { error: `Storage error: ${e.message}` });
  }
}
