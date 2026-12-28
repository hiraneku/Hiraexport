// ==UserScript==
// @name         Hiraexport — Pony Town .ptc (userscript edition)
// @namespace    hiraexport
// @version      0.1.0
// @description  Export/import skin .ptc Pony Town, tracking posisi player, panel melayang di dalam game. Edisi userscript untuk browser yang tidak mendukung extension Chrome (mis. Chrome Android): pasang lewat Tampermonkey/Violentmonkey, lalu buka pony.town.
// @author       Hiraexport contributors
// @match        https://pony.town/*
// @grant        unsafeWindow
// @grant        GM_addElement
// @run-at       document-start
// @noframes
// ==/UserScript==

/* ---- chrome.* shim for userscript sandbox (localStorage-backed) ---- */
(() => {
  if (globalThis.chrome?.storage?.local) return;
  const KEY = 'hiraexport.userscript.storage.v1';
  const readAll = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
  const writeAll = (obj) => { try { localStorage.setItem(KEY, JSON.stringify(obj)); } catch { /* full/blocked: keep in-memory only */ } };
  const listeners = [];
  globalThis.chrome = {
    runtime: { id: 'hiraexport-userscript', onMessage: { addListener() {} } },
    storage: {
      local: {
        get(defaults, callback) {
          const all = readAll();
          const result = {};
          for (const k of Object.keys(defaults || {})) result[k] = k in all ? all[k] : defaults[k];
          if (typeof callback === 'function') callback(result);
          return Promise.resolve(result);
        },
        set(items, callback) {
          const all = readAll();
          Object.assign(all, items || {});
          writeAll(all);
          const changes = {};
          for (const k of Object.keys(items || {})) changes[k] = { newValue: items[k] };
          for (const fn of listeners) { try { fn(changes, 'local'); } catch { /* ignore */ } }
          if (typeof callback === 'function') callback();
          return Promise.resolve();
        }
      },
      onChanged: { addListener(fn) { listeners.push(fn); } }
    }
  };
})();

/* ================= shared/ptc.js ================= */
/*
 * Hiraexport .ptc codec.
 *
 * File format (compatible with the .ptc container used by the Pony Town
 * community tools so files can be imported by copytown.lol as well):
 *
 *   bytes 0..3   magic, little-endian u32 2786829884 (60,166,27,166)
 *   byte  4      container version (4)
 *   byte  5      look version (look[0] >>> 2, currently 25/26/27)
 *   varint+1     literal 1 (header field length used by the format)
 *   byte         flags (bit 4 = a numeric toy id follows the look)
 *   data         character name (UTF-8)
 *   data         look bytes
 *   [u16 LE]     numeric toy id, only when flags bit 4 is set
 *   [trailer]    otherwise, optionally: "CTTOY001" + u32 LE length + JSON
 *                describing a custom (plush) toy look.
 *
 * `data` and the header field are bias-varints: the stored value is
 * (length + 1) encoded as a little-endian base-128 varint.
 *
 * Everything here is defensive: sizes are capped, the look version and
 * look header must agree, trailing garbage is rejected, and names are
 * sanitized against control / bidi-override characters.
 */
(() => {
  'use strict';

  const MAGIC = [60, 166, 27, 166];
  const CONTAINER_VERSION = 4;
  const LOOK_VERSIONS = [25, 26, 27];
  const FLAG_NUMERIC_TOY = 16;
  const MAX_LOOK_BYTES = 65535;
  const MAX_PTC_BYTES = 180000; // decoded size cap
  const MAX_PTC_TEXT = 220000; // base64 text cap
  const MAX_NAME_CHARS = 160;
  const TOY_TRAILER_MAGIC = 'CTTOY001';
  const TOY_SCHEMAS = ['copy-town-toys', 'hiraexport-toys'];
  const utf8 = new TextEncoder();
  const utf8Strict = new TextDecoder('utf-8', { fatal: true });

  function bytesOf(value) {
    if (!value || !ArrayBuffer.isView(value) || value.BYTES_PER_ELEMENT !== 1) return null;
    if (value.byteLength === 0 || value.byteLength > MAX_LOOK_BYTES) return null;
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }

  function lookVersion(look) {
    const raw = bytesOf(look);
    return raw ? raw[0] >>> 2 : -1;
  }

  function validLook(look) {
    const raw = bytesOf(look);
    return Boolean(raw && raw.length >= 2 && LOOK_VERSIONS.includes(raw[0] >>> 2));
  }

  function sanitizeName(value) {
    const cleaned = (typeof value === 'string' ? value : '')
      .normalize('NFC')
      // Strip C0/C1 controls, zero-width and bidi-override/format characters.
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
      .trim()
      .slice(0, MAX_NAME_CHARS);
    return cleaned || 'Pony';
  }

  function safeFilename(value) {
    const base = sanitizeName(value)
      .replace(/[<>:\"/\\|?*\u0000-\u001f\u007f]/g, '_')
      .replace(/[. ]+$/g, '')
      .slice(0, 72);
    return 'hiraexport-' + (base || 'Pony') + '.ptc';
  }

  function bytesToBase64(value) {
    const raw = bytesOf(value) || (value instanceof Uint8Array ? value : null);
    if (!raw) throw new Error('ptc: not bytes');
    if (typeof Buffer !== 'undefined') return Buffer.from(raw).toString('base64');
    let binary = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < raw.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, raw.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  }

  function base64ToBytes(text) {
    if (
      typeof text !== 'string' ||
      text.length === 0 ||
      text.length > MAX_PTC_TEXT ||
      text.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(text)
    ) {
      throw new Error('ptc: invalid base64');
    }
    let binary;
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(text, 'base64');
      // Buffer is lenient; re-encode to verify canonical input.
      if (buf.toString('base64') !== text) throw new Error('ptc: non-canonical base64');
      return new Uint8Array(buf);
    }
    binary = atob(text);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }

  function normalizeToy(toy) {
    if (toy === null || toy === undefined) return null;
    if (Number.isInteger(toy) && toy >= 0 && toy <= 65535) return { kind: 'id', value: toy };
    const raw = bytesOf(toy);
    if (raw && validLook(raw)) return { kind: 'custom', look: new Uint8Array(raw) };
    throw new Error('ptc: invalid toy');
  }

  function encodePtc(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') throw new Error('ptc: invalid snapshot');
    const lookRaw = bytesOf(snapshot.look);
    if (!validLook(lookRaw)) throw new Error('ptc: invalid look');
    const toy = normalizeToy(snapshot.toy);
    const nameBytes = utf8.encode(sanitizeName(snapshot.name));
    const out = [];
    const u8 = (v) => out.push(v & 255);
    const u16le = (v) => { u8(v); u8(v >>> 8); };
    const u32le = (v) => { u16le(v); u16le(v >>> 16); };
    const raw = (arr) => { for (const b of arr) u8(b); };
    // Bias-varint: stores (length + 1).
    const writeLength = (len) => {
      let v = len + 1;
      while (v >= 128) { u8((v & 127) | 128); v >>>= 7; }
      u8(v);
    };
    const writeData = (arr) => { writeLength(arr.length); raw(arr); };

    u32le(2786829884);
    u8(CONTAINER_VERSION);
    u8(lookRaw[0] >>> 2);
    writeLength(1);
    u8(toy && toy.kind === 'id' ? FLAG_NUMERIC_TOY : 0);
    writeData(nameBytes);
    writeData(lookRaw);
    if (toy && toy.kind === 'id') {
      u16le(toy.value);
    } else if (toy && toy.kind === 'custom') {
      const trailer = utf8.encode(JSON.stringify({
        schema: 'hiraexport-toys',
        version: 1,
        characters: [{
          index: 0,
          toy: {
            kind: 'custom',
            codec: 'pony-town-plush',
            lookVersion: lookRaw[0] >>> 2,
            lookBase64: bytesToBase64(toy.look)
          }
        }]
      }));
      raw(utf8.encode(TOY_TRAILER_MAGIC));
      u32le(trailer.length);
      raw(trailer);
    }
    const bytes = Uint8Array.from(out);
    if (bytes.length > MAX_PTC_BYTES) throw new Error('ptc: too large');
    return bytesToBase64(bytes);
  }

  function decodePtc(text) {
    if (typeof text !== 'string') throw new Error('ptc: invalid text');
    const trimmed = text.replace(/\s+/g, '');
    if (trimmed.length === 0 || trimmed.length > MAX_PTC_TEXT) throw new Error('ptc: size limit');
    const bytes = base64ToBytes(trimmed);
    if (bytes.length < 12 || bytes.length > MAX_PTC_BYTES) throw new Error('ptc: size limit');

    let pos = 0;
    const fail = (code) => { throw new Error('ptc: ' + code); };
    const need = (n) => { if (pos + n > bytes.length) fail('truncated'); };
    const u8 = () => { need(1); return bytes[pos++]; };
    const u16le = () => { need(2); const v = bytes[pos] | (bytes[pos + 1] << 8); pos += 2; return v; };
    const u32le = () => {
      need(4);
      const v = (bytes[pos] | (bytes[pos + 1] << 8) | (bytes[pos + 2] << 16) | (bytes[pos + 3] * 16777216)) >>> 0;
      pos += 4;
      return v;
    };
    const readLength = () => {
      let result = 0;
      let shift = 0;
      for (let i = 0; i < 5; i++) {
        const byte = u8();
        result |= (byte & 127) << shift;
        if ((byte & 128) === 0) {
          if (result < 1) fail('bad-length');
          return result - 1;
        }
        shift += 7;
        if (shift > 28) fail('bad-length');
      }
      fail('bad-length');
    };
    const readData = (max) => {
      const len = readLength();
      if (len > max) fail('size limit');
      need(len);
      const slice = bytes.slice(pos, pos + len);
      pos += len;
      return slice;
    };

    const magic = u32le();
    if (
      bytes[0] !== MAGIC[0] || bytes[1] !== MAGIC[1] ||
      bytes[2] !== MAGIC[2] || bytes[3] !== MAGIC[3] || magic !== 2786829884
    ) fail('bad-magic');
    if (u8() !== CONTAINER_VERSION) fail('unsupported-container');
    const version = u8();
    if (!LOOK_VERSIONS.includes(version)) fail('unsupported-look-version');
    if (readLength() !== 1) fail('unsupported-header');
    const flags = u8();
    if (flags !== 0 && flags !== FLAG_NUMERIC_TOY) fail('unsupported-flags');

    let name;
    try {
      name = sanitizeName(utf8Strict.decode(readData(1024)));
    } catch {
      fail('bad-name');
    }
    const look = readData(MAX_LOOK_BYTES);
    if (!validLook(look)) fail('invalid-look');
    if ((look[0] >>> 2) !== version) fail('version-mismatch');

    let toy = null;
    if (flags === FLAG_NUMERIC_TOY) {
      toy = u16le();
    } else if (pos < bytes.length) {
      // Optional custom-toy trailer.
      need(TOY_TRAILER_MAGIC.length + 4);
      const trailerMagic = new TextDecoder().decode(bytes.slice(pos, pos + TOY_TRAILER_MAGIC.length));
      pos += TOY_TRAILER_MAGIC.length;
      if (trailerMagic !== TOY_TRAILER_MAGIC) fail('bad-trailer');
      const trailerLen = u32le();
      if (trailerLen > MAX_PTC_BYTES) fail('size limit');
      need(trailerLen);
      let parsed;
      try {
        parsed = JSON.parse(utf8Strict.decode(bytes.slice(pos, pos + trailerLen)));
      } catch {
        fail('bad-trailer');
      }
      pos += trailerLen;
      const entry = parsed && Array.isArray(parsed.characters) ? parsed.characters[0] : null;
      const toyInfo = entry && entry.toy;
      if (
        !parsed || !TOY_SCHEMAS.includes(parsed.schema) || parsed.version !== 1 ||
        !entry || entry.index !== 0 || !toyInfo ||
        toyInfo.kind !== 'custom' || toyInfo.codec !== 'pony-town-plush' ||
        toyInfo.lookVersion !== version
      ) fail('bad-trailer');
      let toyLook;
      try {
        toyLook = base64ToBytes(toyInfo.lookBase64);
      } catch {
        fail('bad-trailer');
      }
      if (!validLook(toyLook)) fail('bad-trailer');
      toy = toyLook;
    }
    if (pos !== bytes.length) fail('trailing-data');
    return { name, version, look, toy };
  }

  function isPtcText(text) {
    try {
      decodePtc(text);
      return true;
    } catch {
      return false;
    }
  }

  const api = Object.freeze({
    MAGIC,
    CONTAINER_VERSION,
    LOOK_VERSIONS,
    FLAG_NUMERIC_TOY,
    MAX_LOOK_BYTES,
    MAX_PTC_BYTES,
    MAX_PTC_TEXT,
    bytesOf,
    validLook,
    lookVersion,
    sanitizeName,
    safeFilename,
    bytesToBase64,
    base64ToBytes,
    encodePtc,
    decodePtc,
    isPtcText
  });

  globalThis.HiraexportPtc = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();

/* ================= shared/geo.js ================= */
/*
 * Small geometry helpers for the tracking panel. Coordinates are the
 * game's raw world units; the game canvas uses x-right / y-down, so
 * compass directions below follow screen orientation (E, SE, S, ...).
 * This is a relative heading aid only — it never persists positions.
 */
(() => {
  'use strict';

  const COMPASS_8 = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];

  function finitePoint(p) {
    return Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y));
  }

  function distance(a, b) {
    if (!finitePoint(a) || !finitePoint(b)) return null;
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  function compass(from, to) {
    if (!finitePoint(from) || !finitePoint(to)) return null;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    if (dx === 0 && dy === 0) return 'here';
    const degrees = (Math.atan2(dy, dx) * 180) / Math.PI; // 0=E, 90=S (y down)
    const normalized = (degrees + 360) % 360;
    return COMPASS_8[Math.round(normalized / 45) % 8];
  }

  function trend(previous, current) {
    if (previous === null || previous === undefined || current === null || current === undefined) return null;
    if (current < previous - 0.001) return 'closer';
    if (current > previous + 0.001) return 'farther';
    return 'same';
  }

  const api = Object.freeze({ distance, compass, trend, COMPASS_8 });
  globalThis.HiraexportGeo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();

/* ================= bridge/bridge.js (userscript-adapted) ================= */
/*
 * Hiraexport bridge — runs in the MAIN world of pony.town.
 *
 * Responsibilities (all data comes from the already-loaded game client;
 * this file never asks the server for anything new):
 *   - find the Angular game object and the map regions / entities in it
 *   - capture each pony's look bytes when the game queues an appearance
 *     update (some clients encrypt look bytes with a rotating XOR key;
 *     the key/field names are recovered from the game's own bootstrap
 *     script, fetched same-origin with credentials omitted)
 *   - answer panel requests: status, player list, positions, .ptc
 *     snapshots, and applying an imported look to the LOCAL player only
 *
 * Security notes:
 *   - every message is validated (source, origin, type, UUID request id,
 *     action allowlist, payload size) before it is touched
 *   - the only network fetch is the same-origin bootstrap script, capped
 *     at 12 MB with a timeout; no credentials, no third-party hosts
 *   - hooks installed on game objects are restored on stop()
 *   - positions are read on demand and never stored by this file
 */
(() => {
  'use strict';
  if (globalThis.__hiraexportBridge) return;

  const ptc = globalThis.HiraexportPtc;
  if (!ptc) return;

  const REQUEST_TYPE = 'hiraexport:bridge-request';
  const RESULT_TYPE = 'hiraexport:bridge-result';
  const UUID_RE = /^[a-f0-9-]{36}$/;
  const ACTIONS = ['status', 'listPlayers', 'snapshot', 'position', 'apply', 'clicked'];
  const MAX_ENTITIES = 5000;
  const MAX_SPEC_BYTES = 12000000;

  let game = null;
  let spec = null; // { encrypted, dataField, field, key }
  let specUrl = '';
  let specLoading = false;
  let nextSpecTry = 0;

  let looks = new WeakMap(); // pony -> decoded Uint8Array
  const lookObjects = new WeakMap(); // pony -> original look object
  // Ponies captured before the decryption spec is known are kept in a
  // small capped Map (WeakMap is not iterable, and they must be retried
  // once the spec arrives). Entries are removed as soon as they decode.
  const rawLookObjects = new Map(); // pony -> look object awaiting spec
  const MAX_RAW_LOOKS = 500;
  function rememberRaw(pony, lookObj) {
    if (rawLookObjects.has(pony)) rawLookObjects.delete(pony);
    rawLookObjects.set(pony, lookObj);
    while (rawLookObjects.size > MAX_RAW_LOOKS) {
      rawLookObjects.delete(rawLookObjects.keys().next().value);
    }
  }
  const sources = new Map(); // source object -> { method, field, restore }
  let queueSource = null; // { source, method } used to apply our own look

  let discovery = null;
  let nextDiscovery = 0;
  let timer = 0;
  let stopped = false;
  const regionFields = new WeakMap(); // map object -> property name holding regions
  const knownPonies = new Map(); // id -> { pony, lastSeen } captured from look queue
  let domLViews = [];
  let lastTestabilityCount = 0;
  let lastDomContextCount = 0;
  let directRegions = []; // regions array found by deep provider-graph search
  let lastRootsCount = 0;
  let lastDeepVisited = 0;
  let deepState = null;
  let deepSeedSignature = -1;
  let deepReseedAt = 0;
  const discoveredEntities = new Map(); // id -> { entity, lastSeen } from deep search
  let lastClicked = null; // { pony, at } from bridge-side click listener

  /* ---------------- small helpers ---------------- */

  const isObject = (v) => Boolean(v) && typeof v === 'object';
  const pageWin = () => (typeof unsafeWindow !== 'undefined' ? unsafeWindow : window);
  const safeId = (v) => v?.j ?? v?.U ?? v?.id ?? v?._id ?? v?.uid ?? v?.entityId ?? v?.playerId ?? v?.key;
  const idString = (v) => {
    const id = safeId(v);
    if (typeof id === 'number' && Number.isSafeInteger(id)) return String(id);
    if (typeof id === 'string' && id.length > 0 && id.length < 80) return id;
    return null;
  };
  const ponyName = (v) => ptc.sanitizeName(v?.B ?? v?.name ?? v?.displayName ?? v?.username ?? v?.playerName ?? v?.nickname);

  function xorWithKey(raw, key) {
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw[i] ^ ((key >>> ((i % 4) * 8)) & 255);
    return out;
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const DEFAULT_PACE_MS = 450;
  const MAX_PACE_MS = 1000;
  function clampPaceMs(value) {
    if (!Number.isFinite(value)) return DEFAULT_PACE_MS;
    return Math.min(MAX_PACE_MS, Math.max(0, Math.round(value)));
  }

  function readToy(p) {
    const normalize = (toy) => {
      if (Number.isInteger(toy) && toy >= 0 && toy <= 65535) return { kind: 'id', value: toy };
      const raw = ptc.bytesOf(toy);
      if (raw && ptc.validLook(raw)) return { kind: 'custom', lookBase64: ptc.bytesToBase64(raw) };
      return null;
    };
    const typed = Array.isArray(p?.options)
      ? p.options.find((o) => o?.type === 0)
      : (p?.options?.type === 0 ? p.options : null);
    if (typed) return normalize(typed.toy);
    if (p?.options && !Array.isArray(p.options) && p.options.toy !== undefined) return normalize(p.options.toy);
    return null;
  }

  /* ---------------- Angular / game discovery ---------------- */

  // Collect Angular injector "records" maps by probing the page realm's
    // Map.prototype.set: Angular registers providers as records with
    // factory/value/multi own-properties. This finds DI-held services
    // (including the game service) without relying on Angular
    // testabilities, which current builds may not expose. Best-effort:
    // every failure path is caught so the game is never broken.
    const providerMaps = new Set();
    let origPageMapSet = null;
    function installMapProbe() {
      try {
        const PageMap = pageWin().Map || Map;
        if (!PageMap?.prototype?.set || PageMap.prototype.set.__hiraexportProbe) return;
        origPageMapSet = PageMap.prototype.set;
        const original = origPageMapSet;
        const probe = function (k, v) {
          try {
            if (
              v && typeof v === 'object' &&
              Object.hasOwn(v, 'factory') && Object.hasOwn(v, 'value') &&
              (Object.hasOwn(v, 'multi') || typeof k !== 'object' || k?.ngMetadataName === 'InjectionToken')
            ) providerMaps.add(this);
          } catch { /* probe must never break the game */ }
          return Reflect.apply(original, this, arguments);
        };
        probe.__hiraexportProbe = true;
        PageMap.prototype.set = probe;
      } catch { /* probe is best-effort */ }
    }
    function releaseMapProbe() {
      try {
        const PageMap = pageWin().Map || Map;
        if (PageMap?.prototype?.set?.__hiraexportProbe && origPageMapSet) {
          PageMap.prototype.set = origPageMapSet;
        }
      } catch { /* ignore */ }
    }

    // ---------- page-realm probe (userscript sandbox fix) ----------
    // In the userscript edition this bridge runs in the manager's
    // sandbox realm, so patching Map.prototype here would hook the
    // WRONG realm's Map and never see Angular's injector maps (the
    // MV3 edition runs in the MAIN world and is unaffected). Inject a
    // tiny classic script into the page instead so the probe hooks the
    // page realm's own Map and publishes captured maps on
    // window.__hiraexportProviderMaps for the bridge to read.
    const PAGE_PROBE_CODE = [
      '(function () {',
      '  try {',
      '    var W = window;',
      '    if (W.__hiraexportProbeInstalled) return;',
      '    W.__hiraexportProbeInstalled = true;',
      '    var maps = new Set();',
      '    W.__hiraexportProviderMaps = maps;',
      '    var orig = Map.prototype.set;',
      '    var probe = function (k, v) {',
      '      try {',
      "        if (v && typeof v === 'object' && 'factory' in v && (Object.hasOwn(v, 'factory') || Object.hasOwn(v, 'value'))) {",
      '          maps.add(this);',
      '        }',
      '      } catch (e) {}',
      '      return orig.apply(this, arguments);',
      '    };',
      '    probe.__hiraexportProbe = true;',
      '    Map.prototype.set = probe;',
      '    W.__hiraexportProbeOrigSet = orig;',
      '  } catch (e) {}',
      '})();'
    ].join('\n');
    // Page-realm poller: harvests seed objects the sandbox bridge may
    // not be able to see (component instances via __ngContext__ LViews,
    // ng.getComponent, Angular testabilities) and publishes them on
    // window.__hiraexportSeeds. Runs in the page realm, so DOM/Angular
    // access is unrestricted. Stops early once enough seeds are found.
    const PAGE_POLLER_CODE = [
      '(function () {',
      '  try {',
      '    var W = window;',
      '    if (W.__hiraexportPagePoller) return;',
      '    W.__hiraexportPagePoller = true;',
      '    var seeds = W.__hiraexportSeeds || (W.__hiraexportSeeds = []);',
      '    var seenSeed = new Set();',
      '    var seenLv = new Set();',
      '    function addSeed(o) {',
      '      try {',
      "        if (o && typeof o === 'object' && !seenSeed.has(o) && seeds.length < 2000) { seenSeed.add(o); seeds.push(o); }",
      '      } catch (e) {}',
      '    }',
      '    function looksLView(v) {',
      "      return Array.isArray(v) && v.length >= 20 && v[1] && typeof v[1] === 'object' &&",
      "        typeof v[1].type === 'number' && (Array.isArray(v[1].blueprint) || Array.isArray(v[1].data));",
      '    }',
      '    function collectComps(root) {',
      '      if (seenLv.has(root)) return;',
      '      seenLv.add(root);',
      '      var queue = [root];',
      '      var processed = 0;',
      '      while (queue.length && processed < 4000) {',
      '        var lv = queue.shift();',
      '        processed++;',
      "        try { if (lv[8] && typeof lv[8] === 'object') addSeed(lv[8]); } catch (e) {}",
      '        for (var i = 0; i < lv.length; i++) {',
      '          var c = lv[i];',
      '          if (!Array.isArray(c) || seenLv.has(c)) continue;',
      '          seenLv.add(c);',
      '          if (looksLView(c)) queue.push(c);',
      '          else for (var j = 0; j < c.length; j++) {',
      '            var x = c[j];',
      '            if (looksLView(x) && !seenLv.has(x)) { seenLv.add(x); queue.push(x); }',
      '          }',
      '        }',
      '      }',
      '    }',
      '    function scanDom() {',
      '      try {',
      '        var roots = [document];',
      '        var seenRoots = new Set(roots);',
      '        for (var ri = 0; ri < roots.length && ri < 20; ri++) {',
      '          var root = roots[ri];',
      '          var els = [];',
      "          try { els = root.querySelectorAll('*'); } catch (e) {}",
      '          var n = 0;',
      '          for (var i = 0; i < els.length && n < 8000; i++) {',
      '            n++;',
      '            var el = els[i];',
      '            try { if (el.shadowRoot && !seenRoots.has(el.shadowRoot)) { seenRoots.add(el.shadowRoot); roots.push(el.shadowRoot); } } catch (e) {}',
      '            try {',
      "              var ctx = el.__ngContext__;",
      '              if (Array.isArray(ctx)) {',
      '                for (var j = 0; j < ctx.length; j++) if (looksLView(ctx[j])) collectComps(ctx[j]);',
      '              }',
      '            } catch (e) {}',
      '          }',
      '        }',
      '      } catch (e) {}',
      '    }',
      '    function scanNg() {',
      '      try {',
      '        var ng = W.ng;',
      "        if (!ng || typeof ng.getComponent !== 'function') return;",
      "        var sels = ['app-root', 'canvas', 'pony-box', '.pony-box'];",
      '        for (var s = 0; s < sels.length; s++) {',
      '          var els = [];',
      '          try { els = document.querySelectorAll(sels[s]); } catch (e) {}',
      '          for (var i = 0; i < els.length && i < 50; i++) {',
      '            try { var c = ng.getComponent(els[i]); if (c) addSeed(c); } catch (e) {}',
      '          }',
      '        }',
      '      } catch (e) {}',
      '    }',
      '    function scanTestabilities() {',
      '      try {',
      '        var fn = W.getAllAngularTestabilities;',
      "        if (typeof fn !== 'function') return;",
      '        var tests = fn() || [];',
      '        for (var i = 0; i < tests.length; i++) {',
      '          var injector = tests[i] && tests[i]._destroyRef;',
      '          for (var hop = 0; injector && hop < 10; hop++) {',
      '            var records = null;',
      '            try { records = injector.records; } catch (e) {}',
      "            if (records && typeof records.values === 'function') {",
      '              try {',
      '                var it = records.values();',
      '                var step = it.next();',
      '                while (!step.done) {',
      '                  var row = step.value;',
      "                  try { if (row && row.value && typeof row.value === 'object') addSeed(row.value); } catch (e) {}",
      '                  step = it.next();',
      '                }',
      '              } catch (e) {}',
      '            }',
      '            try { injector = injector.parent; } catch (e) { break; }',
      '          }',
      '        }',
      '      } catch (e) {}',
      '    }',
      '    function compForEl(el) {',
      '      try {',
      "        var ng = W.ng;", 
      "        if (ng && typeof ng.getComponent === 'function') {", 
      '          try { var c = ng.getComponent(el); if (c && c.pony) return c; } catch (e) {}',
      '        }',
      '      } catch (e) {}',
      '      try {',
      '        var ctx = el.__ngContext__;',
      '        if (Array.isArray(ctx)) {',
      '          for (var i = 0; i < ctx.length; i++) {',
      '            var lv = ctx[i];',
      '            if (!looksLView(lv)) continue;',
      '            var queue = [lv];',
      '            var seenQ = new Set(queue);',
      '            var processedQ = 0;',
      '            while (queue.length && processedQ < 8000) {',
      '              var cur = queue.shift();',
      '              processedQ++;',
      "              try { if (cur[1] && cur[1].type === 1 && cur[0] === el && cur[8] && cur[8].pony) return cur[8]; } catch (e) {}", 
      '              for (var j = 0; j < cur.length; j++) {',
      '                var ch = cur[j];',
      '                if (!Array.isArray(ch) || seenQ.has(ch)) continue;',
      '                seenQ.add(ch);',
      '                if (looksLView(ch)) queue.push(ch);',
      '                else for (var k = 0; k < ch.length; k++) {',
      '                  var x = ch[k];',
      '                  if (looksLView(x) && !seenQ.has(x)) { seenQ.add(x); queue.push(x); }',
      '                }',
      '              }',
      '            }',
      '          }',
      '        }',
      '      } catch (e) {}',
      '      return null;',
      '    }',
      '    function onPointerDown(e) {',
      '      try {',
      '        var t = e.target;',
      "        if (!t || !t.closest) return;", 
      "        var box = t.closest('pony-box, .pony-box');", 
      '        if (!box) {',
      "          var titled = t.closest('[title=\"Player options\"]');", 
      "          if (titled) box = titled.closest('pony-box, .pony-box') || titled;", 
      '        }',
      '        if (!box) return;',
      '        var comp = compForEl(box);',
      '        var pony = comp && comp.pony ? comp.pony : null;',
      "        var nameText = '';",
      "        try { var nt = box.querySelector('.pony-box-name-text'); if (nt) nameText = nt.textContent || ''; } catch (e) {}",
      "        if (pony || nameText.trim()) W.__hiraexportClicked = { pony: pony, name: nameText.trim(), at: Date.now() };",
      '      } catch (e) {}',
      '    }',
      "    try { document.addEventListener('pointerdown', onPointerDown, true); } catch (e) {}", 
      '    var tries = 0;',
      '    var iv = setInterval(function () {',
      '      tries++;',
      '      scanDom();',
      '      scanNg();',
      '      scanTestabilities();',
      '      if (seeds.length >= 200 || tries > 64) clearInterval(iv);',
      '    }, 250);',
      "    W.__hiraexportStopPoller = function () { try { clearInterval(iv); } catch (e) {} try { document.removeEventListener('pointerdown', onPointerDown, true); } catch (e) {} };",
      '  } catch (e) {}',
      '})();'
    ].join('\n');
    const PAGE_INJECT_CODE = PAGE_PROBE_CODE + '\n' + PAGE_POLLER_CODE;

    function pageProviderMaps() {
      try {
        const s = pageWin().__hiraexportProviderMaps;
        return s && typeof s.forEach === 'function' && typeof s.add === 'function' ? s : null;
      } catch { return null; }
    }
    function pageProbeCount() {
      const s = pageProviderMaps();
      if (!s) return -1;
      try { return s.size; } catch { return -1; }
    }
    function pageSeedsList() {
      try {
        const s = pageWin().__hiraexportSeeds;
        if (!s || typeof s.length !== 'number') return [];
        const out = [];
        const n = Math.min(s.length, 2000);
        for (let i = 0; i < n; i++) {
          const v = s[i];
          if (v && typeof v === 'object') out.push(v);
        }
        return out;
      } catch { return []; }
    }
    function pageSeedCount() {
      try {
        const s = pageWin().__hiraexportSeeds;
        return s && typeof s.length === 'number' ? s.length : -1;
      } catch { return -1; }
    }
    function allProviderMaps() {
      const out = [];
      const seen = new Set();
      const page = pageProviderMaps();
      if (page) {
        try { page.forEach((m) => { if (!seen.has(m)) { seen.add(m); out.push(m); } }); } catch { /* ignore */ }
      }
      for (const m of providerMaps) {
        if (!seen.has(m)) { seen.add(m); out.push(m); }
      }
      return out;
    }
    function installPageProbe() {
      // MV3 MAIN world: the direct patch is already in the page realm.
      if (typeof unsafeWindow === 'undefined') return;
      try { if (pageWin().__hiraexportProbeInstalled) return; } catch { /* ignore */ }
      let done = false;
      try {
        if (typeof GM_addElement === 'function') {
          const el = GM_addElement('script', { textContent: PAGE_INJECT_CODE });
          try { el?.remove?.(); } catch { /* ignore */ }
          done = true;
        }
      } catch { done = false; }
      if (!done) {
        try {
          const host = document.head || document.documentElement;
          if (host) {
            const el = document.createElement('script');
            el.textContent = PAGE_INJECT_CODE;
            host.appendChild(el);
            try { el.remove(); } catch { /* ignore */ }
            done = true;
          }
        } catch { done = false; }
      }
      if (!done) {
        try { pageWin().eval?.(PAGE_INJECT_CODE); } catch { /* ignore */ }
      }
    }
    function releasePageProbe() {
      try {
        const W = pageWin();
        if (W?.__hiraexportProbeInstalled && W.Map?.prototype?.set?.__hiraexportProbe && W.__hiraexportProbeOrigSet) {
          W.Map.prototype.set = W.__hiraexportProbeOrigSet;
        }
      } catch { /* ignore */ }
    }

    function providerRoots() {
      const out = new Set();
      const injectors = [];
      const seen = new Set();
      const ownVal = (v, k) => {
        try { return Object.getOwnPropertyDescriptor(v, k)?.value; } catch { return undefined; }
      };
      const add = (v) => { if (v && typeof v === 'object' && !Array.isArray(v)) out.add(v); };
      const isMap = (v) => Object.prototype.toString.call(v) === '[object Map]';
      for (const records of allProviderMaps()) {
        let rows = [];
        try { rows = [...records.values()]; } catch { continue; }
        for (const row of rows) {
          const v = ownVal(row, 'value');
          add(v);
          if (isMap(ownVal(v, 'records'))) injectors.push(v);
        }
      }
      for (let i = 0; i < injectors.length && i < 32; i++) {
        const inj = injectors[i];
        if (!inj || seen.has(inj)) continue;
        seen.add(inj);
        const rec = ownVal(inj, 'records');
        if (isMap(rec)) {
          try { for (const row of rec.values()) add(ownVal(row, 'value')); } catch { /* ignore */ }
        }
        for (const k of ['parent', 'parentInjector', 'injector']) {
          const p = ownVal(inj, k);
          if (p && typeof p === 'object' && !seen.has(p)) injectors.push(p);
        }
      }
      lastRootsCount = out.size;
      return [...out];
    }

  function readRoots() {
    const roots = [];
    let testabilities = [];
    try {
      testabilities = pageWin().getAllAngularTestabilities?.() || [];
      lastTestabilityCount = Array.isArray(testabilities) ? testabilities.length : 0;
    } catch {
      testabilities = [];
    }
    for (const test of testabilities) {
      let injector = test?._destroyRef;
      for (let hop = 0; injector && hop < 10; hop++, injector = injector.parent) {
        if (Object.prototype.toString.call(injector.records) === '[object Map]') {
          for (const row of injector.records.values()) {
            if (row?.value && typeof row.value === 'object') roots.push(row.value);
          }
        }
      }
    }
    return roots;
  }

  function isRegionLike(value) {
    if (!value || typeof value !== 'object') return false;
    if (Array.isArray(value.entities) || ArrayBuffer.isView(value.tiles)) return true;
    // Alternate shapes: an entity collection (array or Map) under any
    // (possibly mangled) property name.
    let descriptors = null;
    try { descriptors = Object.getOwnPropertyDescriptors(value); } catch { return false; }
    for (const d of Object.values(descriptors)) {
      const val = d?.value;
      if (Array.isArray(val) && val.length > 0 && val.length <= 4096) {
        const first = val[0];
        if (first && typeof first === 'object' && idString(first)) return true;
      } else if (val && Object.prototype.toString.call(val) === '[object Map]') {
        try {
          const first = val.values().next().value;
          if (first && typeof first === 'object' && idString(first)) return true;
        } catch { /* ignore */ }
      }
    }
    return false;
  }

  // Score a candidate regions array: 2 = has entities arrays (strong),
  // 1 = only the classic 8x8 tiles signature, 0 = not a regions collection.
  function regionScore(arr) {
    if (!Array.isArray(arr) || arr.length === 0 || arr.length > 16384) return 0;
    const sample = arr.slice(0, 16);
    let like = 0;
    let withEntities = 0;
    let withTiles64 = 0;
    let withCoords = 0;
    for (const item of sample) {
      if (isRegionLike(item)) like++;
      if (Array.isArray(item?.entities)) withEntities++;
      if (ArrayBuffer.isView(item?.tiles) && item.tiles.length === 64) withTiles64++;
      if (Number.isSafeInteger(item?.x) && Number.isSafeInteger(item?.y)) withCoords++;
    }
    if (like < Math.ceil(sample.length / 2)) return 0;
    if (withEntities > 0) return 2;
    // Tiles signature, or a grid of regions carrying x/y coordinates.
    // (Server/catalogue arrays have neither and never score here.)
    return (withTiles64 > 0 || withCoords >= Math.ceil(sample.length / 2)) ? 1 : 0;
  }

  function regionsOf(map) {
    if (!isObject(map)) return [];
    const cached = regionFields.get(map);
    if (cached) {
      const value = Object.getOwnPropertyDescriptor(map, cached)?.value;
      if (regionScore(value) > 0) return value;
      regionFields.delete(map);
    }
    let best = null;
    let bestScore = 0;
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(map)).slice(0, 200)) {
      const score = regionScore(descriptor.value);
      if (score > bestScore) {
        bestScore = score;
        best = { key, value: descriptor.value };
        if (score === 2) break;
      }
    }
    if (best) {
      regionFields.set(map, best.key);
      return best.value;
    }
    return [];
  }

  // Regions directly on an object, or one hop below it (the usual
    // game-service -> map -> regions shape, under any field names).
  function regionsFromService(s) {
    const direct = regionsOf(s);
    if (direct.length) return direct;
    let props = [];
    try { props = Object.values(Object.getOwnPropertyDescriptors(s)); } catch { props = []; }
    for (const p of props) {
      const v = p?.value;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const r = regionsOf(v);
        if (r.length) return r;
      }
    }
    return [];
  }

  const gameRegionsCache = new WeakMap();
  const failedRegionsCache = new WeakMap(); // object -> epoch ms of last empty resolve

  function resolveRegionsInner(gameLike, seen, depth = 0, budget = { n: 0 }) {
    if (!isObject(gameLike) || seen.has(gameLike) || depth > 5 || ++budget.n > 400) return [];
    seen.add(gameLike);
    let found = regionsOf(gameLike);
    if (!found.length) {
      for (const key of ['map', 'regions', 'world', 'gameMap']) {
        let value;
        try { value = gameLike[key]; } catch { value = undefined; }
        if (Array.isArray(value) && regionScore(value) > 0) { found = value; break; }
        found = resolveRegionsInner(value, seen, depth + 1, budget);
        if (found.length) break;
      }
    }
    if (!found.length) {
      // Mangled property names: any reachable property (recursively,
      // cycle-safe, depth- and budget-capped so discovery stays snappy
      // on large injector graphs) holding a map-like object with
      // regions counts.
      let props = [];
      try { props = Object.values(Object.getOwnPropertyDescriptors(gameLike)).slice(0, 80); } catch { props = []; }
      for (const prop of props) {
        const value = prop?.value;
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          found = resolveRegionsInner(value, seen, depth + 1, budget);
          if (found.length) break;
        }
      }
    }
    if (found.length) gameRegionsCache.set(gameLike, found);
    return found;
  }

  function resolveRegions(gameLike) {
    if (!isObject(gameLike)) return [];
    const cached = gameRegionsCache.get(gameLike);
    if (cached && regionScore(cached) > 0) return cached;
    const failedAt = failedRegionsCache.get(gameLike);
    if (failedAt && Date.now() - failedAt < 5000) return [];
    const found = resolveRegionsInner(gameLike, new Set());
    if (!found.length) failedRegionsCache.set(gameLike, Date.now());
    return found;
  }

  function looksLikeGame(value) {
    if (!isObject(value)) return false;
    if (value?.map && value?.playerCamera?.camera) return true;
    try { return resolveRegions(value).length > 0; } catch { return false; }
  }

  let rootLView = null;
  const ponyByEl = new WeakMap(); // pony-box element -> resolved pony entity
  function looksLikeLView(v) {
    return (
      Array.isArray(v) && v.length >= 20 &&
      v[1] && typeof v[1] === 'object' && typeof v[1].type === 'number' &&
      (Array.isArray(v[1].blueprint) || Array.isArray(v[1].data))
    );
  }
  function findRootLView() {
    if (!game) return null;
    const paths = [
      () => game.bc?.changeDetector?.ta,
      () => game.bc?.changeDetector?._lView,
      () => game.bc?._lView,
      () => game._a?.changeDetector?.ta
    ];
    for (const get of paths) {
      try {
        const v = get();
        if (looksLikeLView(v)) return v;
      } catch { /* ignore */ }
    }
    return null;
  }
  function walkLViewTree(root, element) {
    if (!looksLikeLView(root)) return null;
    const seen = new Set([root]);
    const queue = [root];
    let processed = 0;
    while (queue.length && processed < 20000) {
      const lv = queue.shift();
      processed++;
      if (lv[1]?.type === 1 && lv[0] === element) return lv[8] || null;
      for (let i = 0; i < lv.length; i++) {
        const c = lv[i];
        if (!Array.isArray(c) || seen.has(c)) continue;
        seen.add(c);
        if (looksLikeLView(c)) queue.push(c);
        else for (const x of c) if (looksLikeLView(x) && !seen.has(x)) { seen.add(x); queue.push(x); }
      }
    }
    return null;
  }
  function collectLViewComponents(root, cap) {
    const out = [];
    if (!looksLikeLView(root)) return out;
    const seen = new Set([root]);
    const queue = [root];
    let processed = 0;
    while (queue.length && processed < 4000 && out.length < cap) {
      const lv = queue.shift();
      processed++;
      if (lv[8] && typeof lv[8] === 'object') out.push(lv[8]);
      for (let i = 0; i < lv.length; i++) {
        const c = lv[i];
        if (!Array.isArray(c) || seen.has(c)) continue;
        seen.add(c);
        if (looksLikeLView(c)) queue.push(c);
        else for (const x of c) if (looksLikeLView(x) && !seen.has(x)) { seen.add(x); queue.push(x); }
      }
    }
    return out;
  }
  function resolveComponent(el) {
    if (!el) return null;
    if (!rootLView) rootLView = findRootLView();
    if (rootLView) {
      const comp = walkLViewTree(rootLView, el);
      if (comp) return comp;
    }
    try {
      const c = pageWin().ng?.getComponent?.(el);
      if (c) return c;
    } catch { /* ignore */ }
    return null;
  }

  function shadowRootsOf(doc) {
    const roots = [];
    if (!doc) return roots;
    const seenRoots = new Set([doc]);
    const stack = [doc];
    while (stack.length && roots.length < 20) {
      const rootNode = stack.pop();
      let els = [];
      try { els = rootNode.querySelectorAll('*'); } catch { els = []; }
      let scannedEls = 0;
      for (const el of els) {
        if (++scannedEls > 8000) break;
        let sr = null;
        try { sr = el?.shadowRoot; } catch { sr = null; }
        if (sr && !seenRoots.has(sr)) { seenRoots.add(sr); roots.push(sr); stack.push(sr); }
      }
    }
    return roots;
  }
  function countPonyBoxes(doc) {
    let n = 0;
    try { n += doc.querySelectorAll('pony-box, .pony-box').length; } catch { /* ignore */ }
    for (const sr of shadowRootsOf(doc)) {
      try { n += sr.querySelectorAll('pony-box, .pony-box').length; } catch { /* ignore */ }
      if (n > 5000) break;
    }
    return n;
  }
  function sampleEntityKeys(byId) {
    try {
      const first = byId?.values?.().next?.().value;
      if (first?.entity && typeof first.entity === 'object') {
        return Object.keys(first.entity).slice(0, 24).join(',').slice(0, 160);
      }
    } catch { /* ignore */ }
    return '';
  }

  function ponyFromElement(el) {
    if (!el || typeof el !== 'object') return null;
    let pony = ponyByEl.get(el) || null;
    if (!pony) {
      try { pony = resolveComponent(el)?.pony || null; } catch { pony = null; }
    }
    if (!pony && Array.isArray(el.__ngContext__)) {
      for (const item of el.__ngContext__) {
        if (!looksLikeLView(item)) continue;
        if (!domLViews.includes(item)) domLViews.push(item);
        const comp = walkLViewTree(item, el);
        if (comp?.pony) { pony = comp.pony; break; }
      }
    }
    if (!pony) {
      for (const lv of domLViews) {
        const comp = walkLViewTree(lv, el);
        if (comp?.pony) { pony = comp.pony; break; }
      }
    }
    if (!pony && Array.isArray(el.__ngContext__)) {
      for (const item of el.__ngContext__) {
        if (item?.pony && idString(item.pony)) { pony = item.pony; break; }
        if (item && typeof item === 'object' && idString(item) && (item.B || item.name)) { pony = item; break; }
      }
    }
    if (pony) ponyByEl.set(el, pony);
    return pony;
  }

  function domPonyEntries(byId) {
    let doc = null;
    try { doc = pageWin().document || document; } catch { doc = document; }
    let els = [];
    try { els = [...doc.querySelectorAll('pony-box, .pony-box')]; } catch { els = []; }
    for (const sr of shadowRootsOf(doc)) {
      try { els.push(...sr.querySelectorAll('pony-box, .pony-box')); } catch { /* ignore */ }
    }
    try {
      for (const t of doc.querySelectorAll('[title="Player options"]')) {
        const box = t.closest?.('pony-box, .pony-box');
        if (box && !els.includes(box)) els.push(box);
      }
    } catch { /* ignore */ }
    for (const el of els) {
      const pony = ponyFromElement(el);
      const id = pony ? idString(pony) : null;
      if (id && !byId.has(id) && byId.size < MAX_ENTITIES) byId.set(id, { entity: pony, region: null });
    }
  }

  // Entities of a region: the classic `entities` array, or any
  // array/Map property (any name) whose items look like entities
  // (entitiesById-style collections included).
  function entitiesOfRegion(region) {
    if (!region || typeof region !== 'object') return [];
    if (Array.isArray(region.entities)) return region.entities;
    let descriptors = null;
    try { descriptors = Object.getOwnPropertyDescriptors(region); } catch { return []; }
    for (const d of Object.values(descriptors)) {
      const val = d?.value;
      if (Array.isArray(val) && val.length > 0 && val.length <= 5000) {
        const first = val[0];
        if (first && typeof first === 'object' && idString(first) &&
            (typeof first.B === 'string' || typeof first.name === 'string' || Array.isArray(first.options))) {
          return val;
        }
      }
    }
    for (const d of Object.values(descriptors)) {
      const val = d?.value;
      if (val && Object.prototype.toString.call(val) === '[object Map]') {
        try {
          const first = val.values().next().value;
          if (first && typeof first === 'object' && idString(first)) {
            const out = [];
            for (const item of val.values()) {
              if (out.length >= 5000) break;
              out.push(item);
            }
            return out;
          }
        } catch { /* ignore */ }
      }
    }
    return [];
  }

  /* ---------------- click-to-select ----------------
   * Reference mechanism (skingrabber): a capture-phase pointerdown
   * listener watches clicks on `pony-box` entries (the game's own
   * player list; the component instance holds `.pony`). The page-realm
   * poller does the same inside the page and publishes the clicked
   * pony on window.__hiraexportClicked; this bridge-side listener is
   * the MAIN-world/sandbox fallback. Canvas clicks are hit-tested
   * against known entity positions when a camera transform can be
   * derived (best-effort; the vanilla client does no entity picking).
   */
  function setClicked(pony) {
    if (!pony || typeof pony !== 'object') return;
    const id = idString(pony);
    if (!id) return;
    lastClicked = { pony, name: ponyName(pony), at: Date.now() };
    knownPonies.set(id, { pony, lastSeen: Date.now() });
  }
  function setClickedName(name) {
    if (typeof name !== 'string' || !name.trim()) return;
    const clean = ptc.sanitizeName(name);
    if (!clean) return;
    lastClicked = { pony: null, name: clean, at: Date.now() };
  }
  function readClickedPony() {
    let best = lastClicked;
    try {
      const pub = pageWin().__hiraexportClicked;
      if (pub && typeof pub === 'object' && Number.isFinite(pub.at)) {
        const pubPony = pub.pony && typeof pub.pony === 'object' && idString(pub.pony) ? pub.pony : null;
        const pubName = typeof pub.name === 'string' && pub.name.trim() ? pub.name : null;
        if ((pubPony || pubName) && (!best || pub.at > best.at)) {
          best = { pony: pubPony, name: pubName || (pubPony ? ponyName(pubPony) : null), at: pub.at };
        }
      }
    } catch { /* ignore */ }
    if (!best || (!idString(best.pony) && !best.name)) return null;
    if (Date.now() - best.at > 30 * 60 * 1000) return null;
    return best;
  }
  function clickedDto() {
    const rec = readClickedPony();
    if (!rec) return null;
    const byId = collectEntities();
    let id = rec.pony ? idString(rec.pony) : null;
    let entry = id ? byId.get(id) : null;
    if (!entry && rec.name) {
      const want = ptc.sanitizeName(rec.name).toLowerCase();
      if (want) {
        for (const [eid, e] of byId) {
          if (ponyName(e.entity).toLowerCase() === want) { id = eid; entry = e; break; }
        }
      }
    }
    if (entry) {
      const dto = entityDto(id, entry, idString(findOwn(byId)));
      return { ...dto, at: rec.at };
    }
    if (rec.pony && id) {
      const pos = extractPosition(rec.pony, null);
      return {
        id,
        name: ponyName(rec.pony),
        isSelf: false,
        x: pos ? pos.x : null,
        y: pos ? pos.y : null,
        precision: pos ? pos.precision : 'unknown',
        at: rec.at
      };
    }
    if (rec.name) return { id: null, name: ptc.sanitizeName(rec.name), at: rec.at };
    return null;
  }
  function actionClicked() {
    let regions = 0;
    try { regions = resolveRegions(game).length; } catch { regions = 0; }
    if (!regions && directRegions.length && regionScore(directRegions) > 0) regions = directRegions.length;
    return {
      clicked: clickedDto(),
      debug: { gameFound: Boolean(game), regions, pp: pageProbeCount(), ps: pageSeedCount() }
    };
  }
  function findCamera() {
    const candidates = [game?.playerCamera?.camera, game?.playerCamera, game?.camera];
    for (const cam of candidates) {
      if (!cam || typeof cam !== 'object') continue;
      const x = cam.x;
      const y = Number.isFinite(cam.actualY) ? cam.actualY : cam.y;
      const w = cam.w;
      const h = cam.h;
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        return { x, y, w, h };
      }
    }
    return null;
  }
  function canvasWorldPoint(canvas, clientX, clientY) {
    const cam = findCamera();
    if (!cam || !canvas || typeof canvas.getBoundingClientRect !== 'function') return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const px = cam.x + ((clientX - rect.left) / rect.width) * cam.w;
    const py = cam.y + ((clientY - rect.top) / rect.height) * cam.h;
    // Legacy world->screen scale is a tile multiple; calibrate against
    // the local player, whom the camera keeps near the centre.
    let tile = 32;
    try {
      const byId = collectEntities();
      const own = findOwn(byId);
      const ownPos = own ? extractPosition(own, byId.get(idString(own))?.region) : null;
      if (ownPos) {
        let bestErr = Infinity;
        for (const t of [32, 16, 48, 64, 8]) {
          const err = Math.abs(ownPos.x * t - (cam.x + cam.w / 2)) + Math.abs(ownPos.y * t - (cam.y + cam.h / 2));
          if (err < bestErr) { bestErr = err; tile = t; }
        }
      }
    } catch { /* keep default tile */ }
    return { x: px / tile, y: py / tile, tile };
  }
  function canvasClick(e, canvas) {
    const pt = canvasWorldPoint(canvas, e.clientX, e.clientY);
    if (!pt) return;
    const byId = collectEntities();
    let best = null;
    let bestPx = 48;
    for (const entry of byId.values()) {
      const pos = extractPosition(entry.entity, entry.region);
      if (!pos) continue;
      const d = Math.hypot(pos.x - pt.x, pos.y - pt.y) * pt.tile;
      if (d < bestPx) { bestPx = d; best = entry.entity; }
    }
    if (best) setClicked(best);
  }
  function onBridgePointerDown(e) {
    try {
      const t = e?.target;
      if (!t || typeof t !== 'object') return;
      let box = null;
      try { box = t.closest?.('pony-box, .pony-box') || null; } catch { box = null; }
      if (!box) {
        try {
          const titled = t.closest?.('[title="Player options"]');
          if (titled) box = titled.closest?.('pony-box, .pony-box') || titled;
        } catch { box = null; }
      }
      if (box) {
        const pony = ponyFromElement(box);
        if (pony) {
          setClicked(pony);
        } else {
          try {
            const n = box.querySelector?.('.pony-box-name-text')?.textContent?.trim();
            if (n) setClickedName(n);
          } catch { /* ignore */ }
        }
        return;
      }
      if (t.tagName && String(t.tagName).toUpperCase() === 'CANVAS') canvasClick(e, t);
    } catch { /* click handling must never break the game */ }
  }
  function installClickListener() {
    try { document.addEventListener('pointerdown', onBridgePointerDown, true); } catch { /* ignore */ }
  }
  function removeClickListener() {
    try { document.removeEventListener('pointerdown', onBridgePointerDown, true); } catch { /* ignore */ }
  }

  function collectEntities() {
    const byId = new Map();
    for (const region of resolveRegions(game)) {
      if (byId.size >= MAX_ENTITIES) break;
      for (const entity of entitiesOfRegion(region)) {
        if (byId.size >= MAX_ENTITIES) break;
        const id = idString(entity);
        if (!id || byId.has(id)) continue;
        byId.set(id, { entity, region });
      }
    }
    const fromRegions = byId.size;
    const now = Date.now();
    if (!byId.size && directRegions.length && regionScore(directRegions) > 0) {
      for (const region of directRegions) {
        if (byId.size >= MAX_ENTITIES) break;
        for (const entity of entitiesOfRegion(region)) {
          if (byId.size >= MAX_ENTITIES) break;
          const id = idString(entity);
          if (!id || byId.has(id)) continue;
          byId.set(id, { entity, region });
        }
      }
    }
    for (const [id, rec] of knownPonies) {
      if (byId.has(id)) continue;
      if ((fromRegions > 0 || directRegions.length > 0) && now - rec.lastSeen > 30000) {
        knownPonies.delete(id);
        continue;
      }
      if (byId.size < MAX_ENTITIES) byId.set(id, { entity: rec.pony, region: null });
    }
    {
      const clickedRec = readClickedPony();
      if (clickedRec) {
        const cid = idString(clickedRec.pony);
        if (cid && !byId.has(cid) && byId.size < MAX_ENTITIES) {
          byId.set(cid, { entity: clickedRec.pony, region: null });
        }
      }
    }
    if (!byId.size) {
      for (const [id, rec] of discoveredEntities) {
        if (now - rec.lastSeen > 90000) { discoveredEntities.delete(id); continue; }
        if (byId.size < MAX_ENTITIES && !byId.has(id)) byId.set(id, { entity: rec.entity, region: null });
      }
    }
    try { domPonyEntries(byId); } catch { /* DOM fallback is best-effort */ }
    return byId;
  }

  function extractPosition(entity, region) {
    const pairs = [['x', 'y'], ['px', 'py'], ['_x', '_y'], ['posX', 'posY'], ['worldX', 'worldY']];
    for (const [kx, ky] of pairs) {
      if (Number.isFinite(entity?.[kx]) && Number.isFinite(entity?.[ky])) {
        return { x: entity[kx], y: entity[ky], precision: 'exact' };
      }
    }
    const nestedKeys = ['pos', 'position', 'location', 'loc', 'coords', 'coordinate', 'world'];
    for (const key of nestedKeys) {
      const p = entity?.[key];
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        return { x: p.x, y: p.y, precision: 'exact' };
      }
    }
    // One more level: any nested {x, y} object with sane magnitudes.
    for (const value of Object.values(Object.getOwnPropertyDescriptors(entity || {}))) {
      const child = value?.value;
      if (
        child && typeof child === 'object' && !ArrayBuffer.isView(child) &&
        Number.isFinite(child.x) && Number.isFinite(child.y) &&
        Math.abs(child.x) < 1e6 && Math.abs(child.y) < 1e6
      ) {
        return { x: child.x, y: child.y, precision: 'exact' };
      }
    }
    if (region && Number.isSafeInteger(region.x) && Number.isSafeInteger(region.y)) {
      return { x: region.x, y: region.y, precision: 'region' };
    }
    return null;
  }

  function findOwn(byId) {
    const candidates = [
      game?.C, game?.player, game?.self, game?.currentPlayer,
      game?.localPlayer, game?.me, game?.ownPony
    ];
    const wanted = new Set([...byId.values()].map((entry) => entry.entity));
    for (const candidate of candidates) {
      if (candidate && wanted.has(candidate)) return candidate;
    }
    for (const candidate of candidates) {
      if (candidate && idString(candidate)) return candidate;
    }
    return null;
  }

  function entityDto(id, entry, ownId) {
    const pos = extractPosition(entry.entity, entry.region);
    return {
      id,
      name: ponyName(entry.entity),
      isSelf: ownId !== null && id === ownId,
      x: pos ? pos.x : null,
      y: pos ? pos.y : null,
      precision: pos ? pos.precision : 'unknown'
    };
  }

  /* ---------------- look format (decryption) spec ---------------- */

  function parseSpec(code) {
    if (typeof code !== 'string' || code.length > MAX_SPEC_BYTES) return null;
    const getter = /function\s+[\w$]+\s*\(\s*([\w$]+)\s*\)\s*\{\s*return\s+\1\.([\w$]+)\s*&&\s*\(\s*([\w$]+)\s*\(\s*\1\.([\w$]+)\s*\)\s*,\s*\1\.([\w$]+)\s*=\s*!1\s*\)\s*,\s*\1\.([\w$]+)\s*\}/.exec(code);
    if (!getter) return null;
    const [, , encryptedField, decryptName, dataField, , logicalField] = getter;
    if (!encryptedField || !dataField || !logicalField || !decryptName) return null;
    const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const decrypt = new RegExp(
      'function\\s+' + escape(decryptName) + '\\s*\\(\\s*[\\w$]+\\s*\\)\\s*\\{\\s*return\\s+[\\w$]+\\s*\\(\\s*[\\w$]+\\s*,\\s*([\\w$]+)\\s*\\)\\s*\\}'
    ).exec(code);
    if (!decrypt) return null;
    const token = decrypt[1];
    let literal = null;
    if (/^(0x[0-9a-fA-F]+|\d+)$/.test(token)) {
      literal = token;
    } else {
      const assignment = new RegExp('[,;\\s{]' + escape(token) + '\\s*=\\s*(0x[0-9a-fA-F]+|\\d+)').exec(code);
      literal = assignment ? assignment[1] : null;
    }
    const key = literal ? Number(literal) : 0;
    if (!Number.isInteger(key) || key < 1 || key > 0xffffffff) return null;
    return { encrypted: encryptedField, dataField, field: logicalField, key };
  }

  async function fetchSpec() {
    if (specLoading || spec || Date.now() < nextSpecTry) return;
    nextSpecTry = Date.now() + 15000;
    let urlText = '';
    for (const script of document.scripts || []) {
      try {
        const url = new URL(script.src, location.href);
        if (
          url.origin === location.origin &&
          url.pathname.startsWith('/assets/scripts/') &&
          /bootstrap-[\w-]+\.js$/.test(url.pathname)
        ) {
          urlText = url.href;
          break;
        }
      } catch {
        /* ignore malformed src */
      }
    }
    if (!urlText || urlText === specUrl) return;
    specLoading = true;
    try {
      // Same-origin only, no credentials, hard size + time caps.
      const response = await fetch(urlText, {
        credentials: 'omit',
        cache: 'force-cache',
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) return;
      const declared = Number(response.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > MAX_SPEC_BYTES) return;
      const text = await response.text();
      if (text.length > MAX_SPEC_BYTES) return;
      const parsed = parseSpec(text);
      if (parsed) {
        spec = parsed;
        specUrl = urlText;
        // Anything captured before the spec was known can now be decoded.
        for (const [pony, lookObj] of Array.from(rawLookObjects)) {
          try { capture(pony, lookObj); } catch { /* ignore */ }
        }
      }
    } catch {
      /* offline / blocked — retry later */
    } finally {
      specLoading = false;
    }
  }

  /* ---------------- look capture ---------------- */

  function decodeLook(lookObj) {
    if (!isObject(lookObj)) return null;
    // Current client builds expose the logical look bytes as Ra with an
    // encrypted flag Pc; reading Ra may itself trigger lazy decryption.
    try {
      const ra = ptc.bytesOf(lookObj.Ra);
      if (ra && ptc.validLook(ra) && lookObj.Pc !== true) return new Uint8Array(ra);
      if (ra && spec && lookObj.Pc === true) {
        const dec = xorWithKey(ra, spec.key);
        if (ptc.validLook(dec)) return dec;
      }
    } catch { /* fall through to spec-based decode */ }
    if (spec) {
      // Reading the logical field first matters: the game's getter lazily
      // decrypts the data field and flips the encrypted flag.
      let logical = null;
      try { logical = lookObj[spec.field]; } catch { logical = null; }
      const logicalBytes = ptc.bytesOf(logical);
      if (logicalBytes && ptc.validLook(logicalBytes)) return new Uint8Array(logicalBytes);
      let rawField = null;
      try { rawField = lookObj[spec.dataField]; } catch { rawField = null; }
      const rawBytes = ptc.bytesOf(rawField);
      if (!rawBytes) return null;
      const encrypted = (() => { try { return lookObj[spec.encrypted] === true; } catch { return false; } })();
      if (!encrypted) return ptc.validLook(rawBytes) ? new Uint8Array(rawBytes) : null;
      const plain = xorWithKey(rawBytes, spec.key);
      return ptc.validLook(plain) ? plain : null;
    }
    // Spec not known yet: keep any plausible plain look; undecodable
    // objects are retried once the spec arrives.
    for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(lookObj)).slice(0, 60)) {
      const raw = ptc.bytesOf(descriptor.value);
      if (raw && ptc.validLook(raw)) return new Uint8Array(raw);
    }
    return null;
  }

  function capture(pony, lookObj) {
    if (!isObject(pony) || !isObject(lookObj)) return;
    const cid = idString(pony);
    if (cid) {
      if (knownPonies.has(cid)) knownPonies.delete(cid);
      knownPonies.set(cid, { pony, lastSeen: Date.now() });
      while (knownPonies.size > 1000) knownPonies.delete(knownPonies.keys().next().value);
    }
    lookObjects.set(pony, lookObj);
    const decoded = decodeLook(lookObj);
    if (decoded) {
      looks.set(pony, decoded);
      rawLookObjects.delete(pony);
    } else {
      rememberRaw(pony, lookObj);
    }
  }

  const hookedEvents = new WeakSet();
  let eventDisposers = [];
  function hookGameEvents() {
    if (!game?.events || typeof game.events !== 'object') return;
    for (const key of Object.keys(game.events)) {
      const ev = game.events[key];
      if (!ev || typeof ev !== 'object' || hookedEvents.has(ev) || typeof ev.subscribe !== 'function') continue;
      hookedEvents.add(ev);
      try {
        const off = ev.subscribe((...args) => {
          for (const arg of args) {
            try {
              if (arg?.pony && arg?.look && typeof arg.look === 'object') capture(arg.pony, arg.look);
            } catch { /* ignore */ }
          }
        });
        if (typeof off === 'function') eventDisposers.push(off);
        else if (off && typeof off.unsubscribe === 'function') eventDisposers.push(() => off.unsubscribe());
      } catch { /* ignore */ }
    }
  }
  function releaseGameEvents() {
    for (const dispose of eventDisposers) {
      try { dispose(); } catch { /* ignore */ }
    }
    eventDisposers = [];
  }

  function attach(source) {
    if (!isObject(source) || sources.has(source)) return;
    const proto = Object.getPrototypeOf(source);
    if (!proto) return;
    for (const key of Object.getOwnPropertyNames(proto)) {
      if (key === 'constructor') continue;
      const descriptor = Object.getOwnPropertyDescriptor(proto, key);
      const original = descriptor?.value;
      if (typeof original !== 'function') continue;
      const match = Function.prototype.toString.call(original)
        .match(/this\.([\w$]+)\.push\(\{\s*pony\s*:\s*[\w$]+,\s*look\s*:\s*[\w$]+\s*\}\)/);
      if (!match || !Array.isArray(source[match[1]])) continue;
      const own = Object.getOwnPropertyDescriptor(source, key);
      const invoke = own?.value || original;
      if (typeof invoke !== 'function') continue;
      const field = match[1];
      const wrapped = function (pony, look) {
        try { capture(pony, look); } catch { /* never break the game */ }
        return Reflect.apply(invoke, this, arguments);
      };
      try {
        Object.defineProperty(source, key, { configurable: true, writable: true, value: wrapped });
      } catch {
        continue;
      }
      sources.set(source, {
        method: key,
        field,
        restore() {
          try {
            if (source[key] === wrapped) {
              if (own) Object.defineProperty(source, key, own);
              else delete source[key];
            }
          } catch { /* ignore */ }
          if (queueSource && queueSource.source === source) queueSource = null;
        }
      });
      queueSource = { source, method: key, field };
      if (discovery) discovery.found.add(source);
      return;
    }
  }

  let nextFullSearch = 0;
  let fullSearchFails = 0;

  let nextDomScan = 0;

  function ngContextObjects() {
    const now = Date.now();
    if (now < nextDomScan) return [];
    nextDomScan = now + 1500;
    const out = [];
    const seen = new Set();
    const lviews = [];
    const seenLView = new Set();
    let doc = null;
    try { doc = pageWin().document || document; } catch { doc = document; }
    const pushObj = (item) => {
      if (item && typeof item === 'object' && !Array.isArray(item) && !seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    };
    const pushEl = (el) => {
      const ctx = el?.__ngContext__;
      if (!Array.isArray(ctx)) return;
      for (const item of ctx) {
        if (Array.isArray(item) && looksLikeLView(item)) {
          if (!seenLView.has(item)) { seenLView.add(item); lviews.push(item); }
        } else {
          pushObj(item);
        }
      }
    };
    try {
      const rootComp = pageWin().ng?.getComponent?.(doc.querySelector('app-root'));
      if (rootComp) pushObj(rootComp);
    } catch { /* ignore */ }
    try {
      for (const el of doc.querySelectorAll('app-root, canvas, pony-box, .pony-box')) pushEl(el);
    } catch { /* prioritized scan is best-effort */ }
    let scanned = 0;
    const scanEltRoot = (rootNode) => {
      let els = [];
      try { els = rootNode.querySelectorAll('*'); } catch { els = []; }
      for (const el of els) {
        if (++scanned > 8000 || out.length >= 2000) return;
        pushEl(el);
      }
    };
    scanEltRoot(doc);
    for (const sr of shadowRootsOf(doc)) {
      if (scanned > 8000 || out.length >= 2000) break;
      scanEltRoot(sr);
    }
    // Component instances from the first few LViews are strong seeds:
    // the game view component (and through it the game service) lives
    // in this tree, reachable without any testability registry.
    let walks = 0;
    for (const lv of lviews) {
      if (walks >= 3 || out.length >= 2000) break;
      walks++;
      for (const comp of collectLViewComponents(lv, 400)) pushObj(comp);
    }
    domLViews = lviews;
    lastDomContextCount = out.length;
    return out;
  }

  function findGameFrom(seeds) {
    const exact = seeds.find((v) => v?.map && v?.playerCamera?.camera);
    if (exact) return exact;
    let deepChecked = 0;
    for (const seed of seeds.slice(0, 4000)) {
      if (!isObject(seed)) continue;
      // Cheap shallow check first (own properties only; field-cached).
      try { if (regionsOf(seed).length) return seed; } catch { /* ignore */ }
      // Expensive recursive check is capped; the deep provider-graph
      // search covers the remaining seeds incrementally.
      if (deepChecked >= 250) continue;
      deepChecked++;
      if (looksLikeGame(seed)) return seed;
      let children = [];
      try { children = Object.values(Object.getOwnPropertyDescriptors(seed)).slice(0, 40); } catch { children = []; }
      for (const child of children) {
        const value = child?.value;
        if (value && typeof value === 'object' && looksLikeGame(value)) return value;
      }
    }
    return null;
  }

  /* ---------------- deep provider-graph search ----------------
   * Resumable BFS over every object reachable from the values stored
   * in the captured provider maps (injector records included).
   * Follows ALL object-valued properties, Map values and array items
   * regardless of (possibly mangled) field names, so it can reach the
   * game service / regions array from any captured injector even when
   * parent-injector field names differ. Time-sliced: each step runs
   * for a small budget, then resumes on the next tick. Realm-agnostic
   * checks only (no cross-realm instanceof) for the userscript sandbox.
   */
  const tagOf = (v) => { try { return Object.prototype.toString.call(v); } catch { return ''; } };
  const isMapLike = (v) => tagOf(v) === '[object Map]';
  function isTraversable(v) {
    if (!v || typeof v !== 'object') return false;
    if (ArrayBuffer.isView(v) || tagOf(v) === '[object ArrayBuffer]') return false;
    if (typeof v.nodeType === 'number' && typeof v.nodeName === 'string' && 'ownerDocument' in v) return false;
    try { if (v === pageWin() || v === globalThis || v === document) return false; } catch { /* ignore */ }
    return true;
  }
  function isEntityLike(v) {
    if (!isObject(v) || Array.isArray(v)) return false;
    if (!idString(v)) return false;
    try {
      const d = Object.getOwnPropertyDescriptors(v);
      if (isMapLike(d.records?.value)) return false; // injector
      if (d.factory && d.value) return false; // provider record
      // Server/catalogue entries ({id, name, population, ...}) are not ponies.
      if (d.population || d.playerCount || d.maxPlayers || d.capacity || d.onlinePlayers || d.address || d.hostname) return false;
    } catch { /* ignore */ }
    const hasB = typeof v.B === 'string' && v.B.length > 0;
    const hasName = typeof v.name === 'string' && v.name.length > 0;
    if (!hasB && !hasName) return false;
    // `B` is the pony name field in the current build. A bare `name`
    // field is shared with server/catalogue entries, so it only counts
    // together with a pony-only marker (toy options / look data).
    if (hasB) return true;
    return Array.isArray(v.options) || 'options' in v ||
      v.Ra !== undefined || v.look !== undefined || v.info !== undefined;
  }
  /* Injector closure: starting from the values in captured provider
   * maps, follow injector -> parent-injector links (under ANY field
   * names) and collect every reachable service. Directed walk over
   * Angular's injector tree; results cached for 1.5 s. An object is
   * treated as an injector when one of its own properties (any name)
   * is a Map whose entries look like provider records
   * ({factory, value, ...}). */
  const injectorRecordsKey = new WeakMap();
  let lastInjectorCount = 0;
  let closureCacheAt = 0;
  let closureCache = [];
  function asRecordList(val) {
    if (isMapLike(val)) {
      try {
        const first = val.values().next().value;
        if (first && typeof first === 'object' && 'factory' in first && 'value' in first) return [...val.values()];
      } catch { return null; }
      return null;
    }
    if (Array.isArray(val) && val.length > 0 && val.length <= 10000) {
      const first = val[0];
      if (first && typeof first === 'object' && 'factory' in first && 'value' in first) return val;
    }
    return null;
  }
  function recordsOf(v) {
    if (!isObject(v) || Array.isArray(v)) return null;
    try {
      const cachedKey = injectorRecordsKey.get(v);
      if (cachedKey) {
        const recs = asRecordList(Object.getOwnPropertyDescriptor(v, cachedKey)?.value);
        if (recs) return recs;
      }
      const descriptors = Object.getOwnPropertyDescriptors(v);
      for (const [k, d] of Object.entries(descriptors)) {
        const recs = asRecordList(d?.value);
        if (recs) { injectorRecordsKey.set(v, k); return recs; }
      }
    } catch { /* ignore */ }
    return null;
  }
  function injectorClosure() {
    const now = Date.now();
    if (closureCache.length && now - closureCacheAt < 1500) {
      lastInjectorCount = closureCache.length;
      return closureCache;
    }
    const injectors = [];
    const seen = new Set();
    const queue = [];
    const pushInj = (v) => {
      if (v && typeof v === 'object' && !seen.has(v) && recordsOf(v)) {
        seen.add(v);
        queue.push(v);
        injectors.push(v);
      }
    };
    for (const records of allProviderMaps()) {
      try {
        for (const row of records.values()) {
          let v;
          try { v = row?.value; } catch { continue; }
          pushInj(v);
        }
      } catch { /* ignore */ }
    }
    let idx = 0;
    while (idx < queue.length && injectors.length < 2000) {
      const inj = queue[idx++];
      let descriptors = null;
      try { descriptors = Object.getOwnPropertyDescriptors(inj); } catch { continue; }
      for (const d of Object.values(descriptors)) {
        const val = d?.value;
        if (val && typeof val === 'object') pushInj(val);
      }
    }
    closureCache = injectors;
    closureCacheAt = now;
    lastInjectorCount = injectors.length;
    return injectors;
  }
  function servicesFromInjectors(injectors) {
    const out = new Set();
    for (const inj of injectors) {
      const recs = recordsOf(inj);
      if (!recs) continue;
      for (const row of recs) {
        const v = row?.value;
        if (v && typeof v === 'object' && !Array.isArray(v)) out.add(v);
      }
    }
    return [...out];
  }
  function deepSeeds() {
    const seeds = [];
    const seen = new Set();
    const push = (v) => {
      if (Array.isArray(v)) { for (const item of v) push(item); return; }
      if (isTraversable(v) && !seen.has(v)) { seen.add(v); seeds.push(v); }
    };
    for (const root of readRoots()) push(root);
    for (const s of pageSeedsList()) push(s);
    try {
      for (const inj of injectorClosure()) {
        push(inj);
        const recs = recordsOf(inj);
        if (recs) { for (const row of recs) push(row?.value); }
      }
    } catch { /* ignore */ }
    for (const root of providerRoots()) push(root);
    for (const records of allProviderMaps()) {
      try {
        for (const row of records.values()) {
          let v;
          try { v = row?.value; } catch { continue; }
          push(v);
          try { if (v && isMapLike(v.records)) push(v); } catch { /* ignore */ }
        }
      } catch { /* ignore */ }
    }
    return seeds;
  }
  function startDeepSearch() {
    deepState = {
      queue: deepSeeds().map((v) => [v, 0, null]),
      index: 0,
      seen: new Set(),
      doneAt: 0,
      regionsFound: false,
      regionsAt: 0,
      holder: null,
      via: null
    };
    lastDeepVisited = 0;
    return deepState;
  }
  function finishDeep(found) {
    if (deepState) deepState.doneAt = Date.now();
    return found;
  }
  function deepSearchStep(budgetMs) {
    const now = Date.now();
    if (!deepState || (deepState.doneAt && now - deepState.doneAt > 8000)) {
      // Reseed only when new seed material appeared (new provider maps
      // or component seeds) or occasionally otherwise — avoids endless
      // full-graph rescans (lag) when discovery keeps failing.
      const signature = allProviderMaps().length * 100000 + Math.max(0, pageSeedCount());
      if (!deepState || signature !== deepSeedSignature || now - deepReseedAt > 60000) {
        deepSeedSignature = signature;
        deepReseedAt = now;
        startDeepSearch();
      }
    }
    if (!deepState || !deepState.queue.length) { startDeepSearch(); if (!deepState.queue.length) return null; }
    const began = performance.now();
    const MAX_VISITED = 40000;
    const MAX_DEPTH = 12;
    let promote = null;
    const recordRegions = (arr, holder, via) => {
      if (!deepState.regionsFound) {
        deepState.regionsFound = true;
        deepState.regionsAt = deepState.seen.size;
        deepState.holder = holder;
        deepState.via = via;
        directRegions = arr;
      }
      try {
        if (via && holder) {
          // Promote the holder's parent only when it also looks like the
          // game service (holds an events/store/connection-shaped field),
          // not merely because it references the map holder.
          const desc = Object.getOwnPropertyDescriptors(via);
          const gameish = desc.map?.value === holder || 'events' in desc || 'yb' in desc ||
            'R' in desc || 'playerCamera' in desc;
          if (gameish) promote = via;
        }
        if (!promote && holder && holder.map && holder.events) promote = holder;
      } catch { /* ignore */ }
    };
    let processed = 0;
    while (deepState.index < deepState.queue.length && deepState.seen.size < MAX_VISITED) {
      if ((++processed & 63) === 0 && performance.now() - began > budgetMs) break;
      if (deepState.regionsFound && deepState.seen.size - deepState.regionsAt > 4000) {
        deepState.doneAt = Date.now();
        break;
      }
      const [value, depth, parent] = deepState.queue[deepState.index++];
      if (!isTraversable(value) || deepState.seen.has(value)) continue;
      deepState.seen.add(value);
      lastDeepVisited = deepState.seen.size;
      try {
        if (value.map && value.playerCamera?.camera) return finishDeep({ game: value });
      } catch { /* ignore */ }
      if (isEntityLike(value)) {
        const id = idString(value);
        if (id) {
          if (discoveredEntities.size >= 5000) discoveredEntities.clear();
          discoveredEntities.set(id, { entity: value, lastSeen: now });
        }
      }
      if (depth >= MAX_DEPTH) continue;
      const enqueue = (child) => {
        if (isTraversable(child) && !deepState.seen.has(child) && deepState.queue.length < 60000) {
          deepState.queue.push([child, depth + 1, value]);
        }
      };
      if (Array.isArray(value)) {
        if (regionScore(value) > 0) recordRegions(value, parent, null);
        if (promote) return finishDeep({ game: promote });
        for (let i = 0; i < value.length && i < 2000; i++) enqueue(value[i]);
        continue;
      }
      if (isMapLike(value)) {
        let count = 0;
        try {
          value.forEach((v) => { if (count++ < 2000) enqueue(v); });
        } catch { /* ignore */ }
        continue;
      }
      let descriptors = null;
      try { descriptors = Object.getOwnPropertyDescriptors(value); } catch { continue; }
      const entries = Object.entries(descriptors);
      for (let i = 0; i < entries.length && i < 120; i++) {
        let child;
        try { child = entries[i][1]?.value; } catch { continue; }
        if (!child || typeof child !== 'object') continue;
        if (Array.isArray(child) && regionScore(child) > 0) recordRegions(child, value, parent);
        enqueue(child);
        if (promote) return finishDeep({ game: promote });
      }
    }
    if (deepState.index >= deepState.queue.length || deepState.seen.size >= MAX_VISITED) {
      deepState.doneAt = Date.now();
      if (!deepState.regionsFound) directRegions = [];
    }
    return null;
  }

  function discover() {
    const seeds = readRoots();
    let current = seeds.find((v) => v?.map && v?.playerCamera?.camera) || null;
    const gameOk = Boolean(game && looksLikeGame(game));
    if (!current && !gameOk && Date.now() >= nextFullSearch) {
      nextFullSearch = Date.now() + 1500 + Math.min(fullSearchFails, 3) * 2500;
      current = findGameFrom(providerRoots()) || findGameFrom(pageSeedsList().slice(0, 300)) || findGameFrom(ngContextObjects()) || (seeds.length ? findGameFrom(seeds) : null);
      if (!current) {
        // Injector closure: follow injector->parent links (any field
        // names) from captured provider maps and test every reachable
        // service. Directed and cached; catches the game service even
        // when testabilities/DOM paths are unavailable.
        try {
          const services = servicesFromInjectors(injectorClosure());
          current = findGameFrom(services);
          if (!current) {
            for (const s of services.slice(0, 5000)) {
              const r = regionsFromService(s);
              if (r.length) {
                directRegions = r;
                try { if (s.events || s.map || s.yb) current = s; } catch { /* ignore */ }
                break;
              }
            }
          }
        } catch { /* ignore */ }
      }
      if (!current) fullSearchFails++;
      else fullSearchFails = 0;
    }
    if (!current && !gameOk) {
      // Deep resumable search over everything reachable from the
      // captured provider maps (injector records included). Finds the
      // game service / regions array even when injector parent field
      // names are mangled or Angular testabilities are absent.
      try { current = deepSearchStep(12)?.game || null; } catch { current = null; }
    }
    if (current && current !== game && !gameOk) {
      for (const info of sources.values()) info.restore();
      sources.clear();
      queueSource = null;
      rootLView = null;
      releaseGameEvents();
      game = current;
      fullSearchFails = 0;
      directRegions = [];
      deepState = null;
      discovery = null;
    } else if (!current && game && !gameOk) {
      for (const info of sources.values()) info.restore();
      sources.clear();
      queueSource = null;
      rootLView = null;
      releaseGameEvents();
      game = null;
      directRegions = [];
      deepState = null;
      discovery = null;
    }
    if (!game) return;
    discovery ||= { queue: [[game, 0]], index: 0, seen: new WeakSet(), found: new Set() };
    const began = performance.now();
    for (
      let count = 0;
      count < 300 && discovery.index < discovery.queue.length && discovery.index < 12000 &&
      performance.now() - began < 3;
      count++
    ) {
      const [value, depth] = discovery.queue[discovery.index++];
      if (
        !value || typeof value !== 'object' || discovery.seen.has(value) ||
        value instanceof Node || (typeof value.nodeType === 'number' && typeof value.nodeName === 'string' && 'ownerDocument' in value) || ArrayBuffer.isView(value) || Object.prototype.toString.call(value) === '[object ArrayBuffer]' ||
        Object.prototype.toString.call(value) === '[object Map]' || Object.prototype.toString.call(value) === '[object Set]'
      ) continue;
      discovery.seen.add(value);
      if (!Array.isArray(value)) {
        try { attach(value); } catch { /* ignore */ }
      }
      if (depth >= 5 || sources.has(value)) continue;
      for (const item of Object.values(Object.getOwnPropertyDescriptors(value)).slice(0, 160)) {
        const child = item.value;
        if (child && typeof child === 'object' && discovery.queue.length < 12000) {
          discovery.queue.push([child, depth + 1]);
        }
      }
    }
    if (discovery.found.size || discovery.index >= discovery.queue.length || discovery.index >= 12000) {
      for (const [source, info] of sources) {
        if (!discovery.found.has(source)) {
          info.restore();
          sources.delete(source);
        }
      }
      discovery = null;
      nextDiscovery = Date.now() + (sources.size ? 10000 : 1500);
    }
  }

  function scanQueues() {
    for (const [source, info] of sources) {
      const refs = source[ind];
      if (Array.isArray(refs)) {
        for (const ref of refs.slice(0, 2000)) {
          try { capture(ref?.pony, ref?.look); } catch { /* ignore */ }
        }
      }
    }
  }

  /* ---------------- panel actions ---------------- */

  function actionStatus() {
    let players = 0;
    let regions = 0;
    let entityKeys = '';
    try { const byIdNow = collectEntities(); players = byIdNow.size; entityKeys = sampleEntityKeys(byIdNow); } catch { players = 0; }
    try { regions = resolveRegions(game).length; } catch { regions = 0; }
    if (!regions && directRegions.length && regionScore(directRegions) > 0) regions = directRegions.length;
    let ponyBoxes = 0;
    try { ponyBoxes = countPonyBoxes(pageWin().document || document); } catch { ponyBoxes = 0; }
    return {
      ready: Boolean(game),
      specLoaded: Boolean(spec),
      capturing: sources.size > 0,
      players,
      gameFound: Boolean(game),
      regions,
      knownCaptured: knownPonies.size,
      ponyBoxes,
      providers: allProviderMaps().length,
      tests: lastTestabilityCount,
      domCtx: lastDomContextCount,
      roots: lastRootsCount,
      deep: lastDeepVisited,
      disc: discoveredEntities.size,
      inj: lastInjectorCount,
      ek: entityKeys,
      pp: pageProbeCount(),
      ps: pageSeedCount(),
      clicked: clickedDto()
    };
  }

  function actionList() {
    const byId = collectEntities();
    const entityKeys = sampleEntityKeys(byId);
    const own = findOwn(byId);
    const ownId = own ? idString(own) : null;
    const list = [...byId.entries()].map(([id, entry]) => entityDto(id, entry, ownId));
    list.sort((a, b) => (a.isSelf === b.isSelf ? a.name.localeCompare(b.name) : a.isSelf ? -1 : 1));
    let regions = 0;
    try { regions = resolveRegions(game).length; } catch { regions = 0; }
    if (!regions && directRegions.length && regionScore(directRegions) > 0) regions = directRegions.length;
    let ponyBoxes = 0;
    try { ponyBoxes = countPonyBoxes(pageWin().document || document); } catch { ponyBoxes = 0; }
    return { players: list, selfId: ownId, debug: { gameFound: Boolean(game), regions, knownCaptured: knownPonies.size, ponyBoxes, providers: allProviderMaps().length, tests: lastTestabilityCount, domCtx: lastDomContextCount, roots: lastRootsCount, deep: lastDeepVisited, disc: discoveredEntities.size, inj: lastInjectorCount, ek: entityKeys, pp: pageProbeCount(), ps: pageSeedCount() }, clicked: clickedDto() };
  }

  function actionPosition(id) {
    const byId = collectEntities();
    const own = findOwn(byId);
    const ownId = own ? idString(own) : null;
    const entry = byId.get(id);
    const target = entry ? entityDto(id, entry, ownId) : null;
    let self = null;
    if (ownId && byId.has(ownId)) self = entityDto(ownId, byId.get(ownId), ownId);
    return { found: Boolean(target), target, self };
  }

  function resolveLookViaYb(pony) {
    const Xi = game?.yb?.Xi;
    if (!Array.isArray(Xi) || !Xi.length || !pony) return null;
    const id = idString(pony);
    let best = null;
    let bestScore = 0;
    for (const entry of Xi) {
      const zh = entry?.Zh;
      if (!zh) continue;
      const list = Array.isArray(zh) ? zh : Object.values(zh);
      for (const pair of list) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const [meta, lookObj] = pair;
        if (!lookObj || typeof lookObj !== 'object') continue;
        const dec = decodeLook(lookObj);
        if (!dec) continue;
        let score = 0;
        if (meta === pony) score = 100;
        else if (id && meta != null && String(meta) === id) score = 50;
        else if (meta && typeof meta === 'object') {
          if (meta.pony === pony) score = 100;
          else if (id && (String(meta.j ?? '') === id || String(meta.U ?? '') === id || String(meta.id ?? '') === id)) score = 50;
          else if (pony.J !== undefined && meta.J === pony.J) score = 30;
          else if (pony.B && meta.B === pony.B) score = 20;
        } else if (pony.J !== undefined && meta === pony.J) score = 30;
        else if (pony.B && meta === pony.B) score = 20;
        if (score > bestScore) { bestScore = score; best = dec; }
      }
    }
    return bestScore >= 20 ? best : null;
  }

  function actionSnapshot(id) {
    scanQueues();
    const byId = collectEntities();
    const entry = byId.get(id);
    if (!entry) return { ready: false, reason: 'not-found' };
    let look = looks.get(entry.entity);
    if (!look && rawLookObjects.has(entry.entity)) {
      capture(entry.entity, rawLookObjects.get(entry.entity));
      look = looks.get(entry.entity);
    }
    if (!look) {
      const viaYb = resolveLookViaYb(entry.entity);
      if (viaYb) {
        looks.set(entry.entity, new Uint8Array(viaYb));
        look = viaYb;
      }
    }
    if (!look) return { ready: false, reason: 'look-not-captured', name: ponyName(entry.entity) };
    return {
      ready: true,
      name: ponyName(entry.entity),
      lookBase64: ptc.bytesToBase64(look),
      toy: readToy(entry.entity)
    };
  }

  function decodeToyDto(toy) {
    if (toy === null || toy === undefined) return null;
    if (typeof toy !== 'object') throw new Error('bad-toy');
    if (toy.kind === 'id' && Number.isInteger(toy.value) && toy.value >= 0 && toy.value <= 65535) {
      return { kind: 'id', value: toy.value };
    }
    if (toy.kind === 'custom' && typeof toy.lookBase64 === 'string') {
      const look = ptc.base64ToBytes(toy.lookBase64);
      if (!ptc.validLook(look)) throw new Error('bad-toy');
      return { kind: 'custom', look };
    }
    throw new Error('bad-toy');
  }

  function applyToy(own, toy) {
    if (!toy) return false;
    try {
      const extra = Array.isArray(own.options) ? own.options.find((o) => o?.type === 0) : own.options;
      if (!extra || extra.type !== 0) return false;
      extra.toy = toy.kind === 'id' ? toy.value : new Uint8Array(toy.look);
      return true;
    } catch {
      return false;
    }
  }

  function buildLookObject(plain) {
    // Fresh look object shaped like the ones the game itself builds.
    const obj = {};
    if (!spec) {
      obj.look = new Uint8Array(plain);
      return obj;
    }
    const wasEncrypted = true; // fresh objects built by the game start encrypted
    obj[spec.dataField] = wasEncrypted ? xorWithKey(plain, spec.key) : new Uint8Array(plain);
    obj[spec.encrypted] = wasEncrypted;
    try {
      Object.defineProperty(obj, spec.field, {
        configurable: true, writable: true, enumerable: true,
        value: new Uint8Array(plain)
      });
    } catch { /* logical field read will go through the lazy path instead */ }
    return obj;
  }

  function mutateLookObject(lookObj, plain) {
    if (!spec) return false;
    try {
      const wasEncrypted = (() => { try { return lookObj[spec.encrypted] === true; } catch { return false; } })();
      lookObj[spec.dataField] = wasEncrypted ? xorWithKey(plain, spec.key) : new Uint8Array(plain);
      lookObj[spec.encrypted] = wasEncrypted;
      try {
        Object.defineProperty(lookObj, spec.field, {
          configurable: true, writable: true, enumerable: true,
          value: new Uint8Array(plain)
        });
      } catch {
        try { lookObj[spec.field] = new Uint8Array(plain); } catch { /* ignore */ }
      }
      return true;
    } catch {
      return false;
    }
  }

  async function actionApply(payload) {
    if (!payload || typeof payload.lookBase64 !== 'string' || payload.lookBase64.length > 90000) {
      return { ok: false, error: 'bad-payload' };
    }
    let plain;
    try {
      plain = ptc.base64ToBytes(payload.lookBase64);
    } catch {
      return { ok: false, error: 'bad-look' };
    }
    if (!ptc.validLook(plain)) return { ok: false, error: 'bad-look' };
    let toy;
    try {
      toy = decodeToyDto(payload.toy ?? null);
    } catch {
      return { ok: false, error: 'bad-toy' };
    }

    // Technical pacing between stages (paceMs): applying in one burst can
    // make the client hitch while it processes the appearance change, so
    // each stage is separated by a fixed pause. This is a stability
    // measure only -- fixed interval, same every run, no variation.
    const paceMs = clampPaceMs(payload.paceMs);
    const pace = () => (paceMs > 0 ? sleep(paceMs) : Promise.resolve());

    await pace(); // stage boundary: validation done
    if (!game) return { ok: false, error: 'game-not-ready' };
    scanQueues();
    const byId = collectEntities();
    const own = findOwn(byId);
    if (!own) return { ok: false, error: 'own-player-not-found' };

    await pace(); // stage boundary: local player located
    const existing = lookObjects.get(own);
    let prepared = null;
    let mutated = false;
    if (existing && spec) {
      mutated = mutateLookObject(existing, plain);
      if (mutated) prepared = existing;
    }
    if (!prepared) prepared = buildLookObject(plain);

    await pace(); // stage boundary: look object prepared
    let via = null;
    if (queueSource && typeof queueSource.source?.[queueSource.method] === 'function') {
      try {
        Reflect.apply(queueSource.source[queueSource.method], queueSource.source, [own, prepared]);
        via = 'queue';
      } catch {
        via = null;
      }
    }
    if (!via && mutated) via = 'mutate';
    if (!via) return { ok: false, error: 'apply-unavailable', toyApplied: false };

    await pace(); // stage boundary: appearance queued, let the client process it
    looks.set(own, new Uint8Array(plain));
    const toyApplied = applyToy(own, toy);

    await pace(); // stage boundary: toy applied, let the client render before the panel refreshes
    return { ok: true, via, toyApplied, paceMs };
  }

  /* ---------------- message validation / dispatch ---------------- */

  async function dispatch(action, payload) {
    switch (action) {
      case 'status': return actionStatus();
      case 'listPlayers': return actionList();
      case 'clicked': return actionClicked();
      case 'position': {
        const id = typeof payload?.id === 'string' ? payload.id : '';
        if (!id || id.length > 80) return { found: false, target: null, self: null };
        return actionPosition(id);
      }
      case 'snapshot': {
        const id = typeof payload?.id === 'string' ? payload.id : '';
        if (!id || id.length > 80) return { ready: false, reason: 'bad-id' };
        return actionSnapshot(id);
      }
      case 'apply': return actionApply(payload);
      default: return { ok: false, error: 'unknown-action' };
    }
  }

  const REQUEST_EVENT = 'hiraexport:bridge-request-ce';
  const RESULT_EVENT = 'hiraexport:bridge-result-ce';
  const seenRequests = new Map(); // requestId -> first-seen epoch ms

  // The content side sends every request over BOTH transports (postMessage
  // and a same-window CustomEvent) with the same requestId, because in
  // userscript sandboxes a postMessage event's source may be neither the
  // sandbox window nor unsafeWindow, while a CustomEvent dispatched on
  // the shared window always reaches same-window listeners. Dedupe by
  // requestId guarantees each action (especially staged apply) runs once.
  function seenBefore(requestId) {
    const now = Date.now();
    for (const [id, at] of seenRequests) if (now - at > 60000) seenRequests.delete(id);
    if (seenRequests.has(requestId)) return true;
    seenRequests.set(requestId, now);
    while (seenRequests.size > 200) seenRequests.delete(seenRequests.keys().next().value);
    return false;
  }

  function emitResult(requestId, result) {
    try {
      window.postMessage({ type: RESULT_TYPE, requestId, result }, location.origin);
    } catch { /* page torn down */ }
    try {
      window.dispatchEvent(new CustomEvent(RESULT_EVENT, { detail: { requestId, result } }));
    } catch { /* CustomEvent unavailable in this realm */ }
  }

  async function handleRequest(requestId, action, payload) {
    if (seenBefore(requestId)) return;
    let result;
    try {
      result = await dispatch(action, payload || {});
    } catch {
      result = { ok: false, error: 'bridge-error' };
    }
    emitResult(requestId, result);
  }

  async function receive(event) {
    const data = event.data;
    const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : null;
    if (
      (event.source !== window && event.source !== pageWindow) ||
      event.origin !== location.origin ||
      !data || data.type !== REQUEST_TYPE ||
      !ACTIONS.includes(data.action) ||
      typeof data.requestId !== 'string' || !UUID_RE.test(data.requestId)
    ) return;
    await handleRequest(data.requestId, data.action, data.payload || {});
  }

  async function receiveCustom(event) {
    const detail = event?.detail;
    if (
      !detail || typeof detail !== 'object' ||
      !ACTIONS.includes(detail.action) ||
      typeof detail.requestId !== 'string' || !UUID_RE.test(detail.requestId) ||
      !detail.payload || typeof detail.payload !== 'object'
    ) return;
    await handleRequest(detail.requestId, detail.action, detail.payload);
  }

  /* ---------------- main loop ---------------- */

  function tick() {
    if (stopped) return;
    try {
      if (!spec) void fetchSpec();
      if (discovery || Date.now() >= nextDiscovery) discover();
      if (game) hookGameEvents();
      if (!document.hidden) scanQueues();
    } catch { /* never break the game */ }
    timer = setTimeout(tick, discovery || !sources.size ? 80 : 350);
  }

  addEventListener('message', receive);
  addEventListener(REQUEST_EVENT, receiveCustom);
  globalThis.__hiraexportBridge = {
    version: '0.1.0',
    stop() {
      stopped = true;
      clearTimeout(timer);
      removeEventListener('message', receive);
      removeEventListener(REQUEST_EVENT, receiveCustom);
      releaseGameEvents();
      releaseMapProbe();
      releasePageProbe();
      removeClickListener();
      try { pageWin().__hiraexportStopPoller?.(); } catch { /* ignore */ }
      rootLView = null;
      directRegions = [];
      deepState = null;
      discoveredEntities.clear();
      seenRequests.clear();
      for (const info of sources.values()) info.restore();
      sources.clear();
      queueSource = null;
      looks = new WeakMap();
      rawLookObjects.clear();
      delete globalThis.__hiraexportBridge;
    }
  };
  installClickListener();
  installPageProbe();
  installMapProbe();
  tick();
})();

/* ================= content/content.js ================= */
/*
 * Hiraexport content script (isolated world).
 *
 * Relay between the extension panel and the MAIN-world bridge, plus
 * enforcement of the user's security toggles and rate limits. This file
 * never talks to the network and never writes data derived from other
 * players anywhere except the return value of an explicit user action
 * (export downloads a file the user asked for; positions are relayed
 * ephemerally and are never stored here).
 */
(() => {
  'use strict';
  const ptc = globalThis.HiraexportPtc;
  if (!ptc) return;

  const REQUEST_TYPE = 'hiraexport:bridge-request';
  const RESULT_TYPE = 'hiraexport:bridge-result';
  const REQUEST_EVENT = 'hiraexport:bridge-request-ce';
  const RESULT_EVENT = 'hiraexport:bridge-result-ce';
  const PANEL_TYPE = 'hiraexport:panel';

  const settings = { allowExport: true, allowApply: true, allowTracking: true, paceMs: 450 };
  const pending = new Map(); // requestId -> { resolve, reject, timer }
  const lastCallAt = new Map(); // action -> epoch ms (rate limiting)

  function loadSettings() {
    try {
      chrome.storage?.local.get(
        { hiraexportSettings: null },
        (items) => {
          const saved = items?.hiraexportSettings;
          if (saved && typeof saved === 'object') {
            for (const key of Object.keys(settings)) {
              if (typeof saved[key] === 'boolean') settings[key] = saved[key];
            }
            if (Number.isFinite(saved.paceMs)) {
              settings.paceMs = Math.min(1000, Math.max(0, Math.round(saved.paceMs)));
            }
          }
        }
      );
      chrome.storage?.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes.hiraexportSettings?.newValue) return;
        const saved = changes.hiraexportSettings.newValue;
        for (const key of Object.keys(settings)) {
          if (typeof saved[key] === 'boolean') settings[key] = saved[key];
        }
        if (Number.isFinite(saved.paceMs)) {
          settings.paceMs = Math.min(1000, Math.max(0, Math.round(saved.paceMs)));
        }
      });
    } catch { /* storage unavailable: keep defaults */ }
  }

  function rateLimited(action, minMs) {
    const now = Date.now();
    const last = lastCallAt.get(action) || 0;
    if (now - last < minMs) return true;
    lastCallAt.set(action, now);
    return false;
  }

  function callBridge(action, payload, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error('bridge-timeout'));
      }, timeoutMs);
      pending.set(requestId, { resolve, reject, timer });
      try {
        window.postMessage({ type: REQUEST_TYPE, requestId, action, payload: payload || {} }, location.origin);
      } catch (err) {
        clearTimeout(timer);
        pending.delete(requestId);
        reject(err);
        return;
      }
      try {
        window.dispatchEvent(new CustomEvent(REQUEST_EVENT, { detail: { requestId, action, payload: payload || {} } }));
      } catch { /* postMessage path remains */ }
    });
  }

  function resolvePending(requestId, result) {
    const entry = pending.get(requestId);
    if (!entry) return;
    pending.delete(requestId);
    clearTimeout(entry.timer);
    entry.resolve(result);
  }

  addEventListener('message', (event) => {
    const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : null;
    if ((event.source !== window && event.source !== pageWindow) || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.type !== RESULT_TYPE || typeof data.requestId !== 'string') return;
    resolvePending(data.requestId, data.result);
  });

  // Fallback transport for userscript sandboxes (see bridge): a same-window
  // CustomEvent needs no source-identity check. The bridge dedupes by
  // requestId, so receiving the reply twice is harmless.
  addEventListener(RESULT_EVENT, (event) => {
    const detail = event?.detail;
    if (!detail || typeof detail.requestId !== 'string') return;
    resolvePending(detail.requestId, detail.result);
  });

  function toyFromDto(toy) {
    if (!toy) return null;
    if (toy.kind === 'id') return toy.value;
    if (toy.kind === 'custom') return ptc.base64ToBytes(toy.lookBase64);
    return null;
  }

  async function handle(action, payload) {
    switch (action) {
      case 'ping':
        return { pong: true, settings: { ...settings } };
      case 'status':
        return callBridge('status', {});
      case 'listPlayers': {
        if (!settings.allowExport && !settings.allowTracking) {
          return { players: [], selfId: null, denied: 'tracking-and-export-disabled' };
        }
        if (rateLimited('listPlayers', 400)) return { players: [], selfId: null, denied: 'rate-limited' };
        return callBridge('listPlayers', {});
      }
      case 'clicked': {
        if (rateLimited('clicked', 300)) return { clicked: null, denied: 'rate-limited' };
        return callBridge('clicked', {});
      }
      case 'position': {
        if (!settings.allowTracking) return { found: false, denied: 'tracking-disabled' };
        if (rateLimited('position', 300)) return { found: false, denied: 'rate-limited' };
        return callBridge('position', { id: String(payload?.id || '') });
      }
      case 'exportPtc': {
        if (!settings.allowExport) return { ok: false, error: 'export-disabled' };
        if (rateLimited('exportPtc', 500)) return { ok: false, error: 'rate-limited' };
        const snapshot = await callBridge('snapshot', { id: String(payload?.id || '') }, 6000);
        if (!snapshot?.ready) return { ok: false, error: snapshot?.reason || 'not-ready', name: snapshot?.name };
        let ptcText;
        try {
          ptcText = ptc.encodePtc({
            name: snapshot.name,
            look: ptc.base64ToBytes(snapshot.lookBase64),
            toy: toyFromDto(snapshot.toy)
          });
        } catch {
          return { ok: false, error: 'encode-failed' };
        }
        return {
          ok: true,
          name: ptc.sanitizeName(snapshot.name),
          filename: ptc.safeFilename(snapshot.name),
          ptcText
        };
      }
      case 'apply': {
        if (!settings.allowApply) return { ok: false, error: 'apply-disabled' };
        if (rateLimited('apply', 1500)) return { ok: false, error: 'rate-limited' };
        const lookBase64 = typeof payload?.lookBase64 === 'string' ? payload.lookBase64 : '';
        if (!lookBase64 || lookBase64.length > 90000) return { ok: false, error: 'bad-payload' };
        const paceMs = Number.isFinite(payload?.paceMs)
          ? Math.min(1000, Math.max(0, Math.round(payload.paceMs)))
          : settings.paceMs;
        return callBridge('apply', { lookBase64, toy: payload?.toy ?? null, paceMs }, 12000);
      }
      default:
        return { ok: false, error: 'unknown-action' };
    }
  }

  // Internal API for content/inpage-ui.js (same isolated world, loaded
  // after this file): reuse the one enforcement path for toggles,
  // rate limits, and pacing instead of duplicating bridge calls.
  globalThis.__hiraexportContent = Object.freeze({
    handle,
    getSettings: () => ({ ...settings })
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Only our own extension pages may drive the bridge.
    if (sender.id !== chrome.runtime.id) return false;
    if (!message || message.type !== PANEL_TYPE || typeof message.action !== 'string') return false;
    handle(message.action, message.payload || {})
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : 'error' }));
    return true; // async response
  });

  loadSettings();
})();

/* ================= content/inpage-ui.js ================= */
/*
 * Hiraexport in-page UI (isolated world, Shadow DOM).
 *
 * A floating "H" button injected into pony.town itself, opening a small
 * panel with the same actions as the extension side panel: player list,
 * real-time tracking, .ptc export/import, and the security toggles.
 *
 * This exists because side panels are desktop-only Chrome: on mobile
 * browsers (and anywhere the action button/side panel is unavailable)
 * this in-page panel is the way to reach the UI. The host element lives
 * in the page, but all markup/styles are inside a shadow root, so game
 * CSS cannot leak in and our CSS cannot leak out. Player names are only
 * ever rendered via textContent. Positions are memory-only here too,
 * and polling stops completely when the panel is closed.
 *
 * It reuses content.js (loaded before this file in the same isolated
 * world) through globalThis.__hiraexportContent, so toggles, rate
 * limits, and pacing are enforced in exactly one place.
 */
(() => {
  'use strict';
  const ptc = globalThis.HiraexportPtc;
  const geo = globalThis.HiraexportGeo;
  const api = globalThis.__hiraexportContent;
  if (!ptc || !geo || !api || typeof api.handle !== 'function') return;
  if (document.getElementById('hiraexport-host')) return;

  const STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    button, input, select { font: inherit; }
    .fab {
      position: fixed; right: 14px; bottom: 96px; z-index: 2147483647;
      width: 52px; height: 52px; border-radius: 16px; border: 1px solid rgba(255,255,255,.35);
      background: linear-gradient(135deg, #b388ff, #7c4dff 60%, #5e35b1);
      color: #fff; font-size: 26px; font-weight: 800; cursor: pointer;
      box-shadow: 0 6px 18px rgba(0,0,0,.45); pointer-events: auto;
      display: grid; place-items: center;
    }
    .panel {
      position: fixed; right: 8px; left: 8px; top: 56px; z-index: 2147483647;
      max-height: calc(100dvh - 170px); overflow-y: auto;
      background: #221735; color: #f3edff; border: 1px solid #3a2456; border-radius: 14px;
      padding: 12px 14px; pointer-events: auto;
      font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      box-shadow: 0 12px 40px rgba(0,0,0,.55);
    }
    @media (min-width: 520px) { .panel { left: auto; width: 380px; } }
    .panel.clicking > *:not(.head):not(#clickModeHint):not(#clickModeBtn) { display: none !important; }
    .head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
    .head strong { font-size: 16px; }
    h3 { font-size: 14px; margin: 14px 0 6px; }
    p { margin: 4px 0; }
    .hint { color: #b9a8d9; font-size: 12.5px; }
    .pill { font-size: 12px; font-weight: 700; padding: 2px 9px; border-radius: 999px; background: rgba(255,184,77,.18); color: #ffb84d; }
    .pill.ok { background: rgba(81,216,138,.18); color: #51d88a; }
    .pill.bad { background: rgba(229,83,107,.18); color: #e5536b; }
    input[type="search"], input[type="file"], select {
      width: 100%; margin: 6px 0; padding: 8px 10px; border-radius: 10px;
      border: 1px solid #3a2456; background: #180f28; color: #f3edff;
    }
    select { width: auto; margin-left: auto; }
    .btn {
      font-weight: 700; border-radius: 8px; border: 1px solid transparent; padding: 5px 10px;
      cursor: pointer; background: #7c4dff; color: #fff; font-size: 12.5px;
    }
    .btn:disabled { opacity: .45; cursor: not-allowed; }
    .btn-ghost { background: transparent; border-color: #3a2456; color: #b9a8d9; }
    .btn-danger { background: rgba(229,83,107,.16); color: #e5536b; border-color: rgba(229,83,107,.5); }
    .btn-wide { width: 100%; padding: 9px 14px; font-size: 14px; margin-top: 8px; }
    .btn-wide.armed { background: #e5536b; }
    ul { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .row-item {
      display: flex; align-items: center; gap: 8px; background: #180f28;
      border: 1px solid #3a2456; border-radius: 10px; padding: 7px 10px;
    }
    .pname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .self { color: #51d88a; font-size: 11px; font-weight: 700; }
    .selected-actions { display: flex; gap: 8px; align-items: center; margin-top: 8px; }
    .row-item { cursor: pointer; }
    .row-item.selected { border-color: #a06bff; }
    .track-info div { display: flex; justify-content: space-between; gap: 12px; margin: 3px 0; }
    .track-info dt { color: #b9a8d9; }
    .track-info dd { margin: 0; font-weight: 700; text-align: right; }
    label.toggle { display: flex; gap: 8px; align-items: flex-start; padding: 5px 0; cursor: pointer; }
    label.toggle input { margin-top: 3px; accent-color: #7c4dff; width: 16px; height: 16px; }
    .status { min-height: 18px; font-size: 13px; font-weight: 600; margin-top: 10px; }
    .status.ok { color: #51d88a; }
    .status.err { color: #e5536b; }
    .preview { margin-top: 8px; padding: 10px; border: 1px dashed #a06bff; border-radius: 10px; background: rgba(160,107,255,.1); }
  `;

  const host = document.createElement('div');
  host.id = 'hiraexport-host';
  host.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;z-index:2147483647;pointer-events:none;';
  (document.documentElement || document.body).append(host);
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML =
    '<style>' + STYLE + '</style>' +
    '<button class="fab" id="fab" type="button" aria-label="Hiraexport">H</button>' +
    '<div class="panel" id="panel" hidden>' +
      '<div class="head"><strong>Hiraexport</strong>' +
        '<span><span class="pill" id="conn">memeriksa…</span> ' +
        '<button class="btn btn-ghost" id="close" type="button">Tutup</button></span></div>' +
      '<p class="hint" id="bridgeHint">Memuat…</p>' +

      '<h3>Player di world</h3>' +
      '<div class="selected-actions" id="selectedActions" hidden>' +
        '<span class="pname" id="selectedName"></span>' +
        '<button class="btn btn-ghost" id="trackSelected" type="button">Track</button>' +
        '<button class="btn" id="exportSelected" type="button">.ptc</button>' +
      '</div>' +
      '<button class="btn btn-ghost" id="refresh" type="button">↻ Status</button> ' +
      '<button class="btn btn-ghost" id="clickModeBtn" type="button">🎯 Klik player di game</button>' +
      '<p class="hint" id="clickModeHint" hidden>Klik nama player di daftar game (atau karakter pony-nya di world). Panel menyusut supaya game terlihat; player terpilih otomatis.</p>' +
      '<p class="hint">Klik playernya langsung di game — otomatis terdeteksi, lalu Track/.ptc muncul di sini.</p>' +
      '<p class="hint" id="playerEmpty" hidden>Belum ada player terdeteksi. Aktifkan mode klik lalu klik playernya di game, atau ke area ramai lalu Refresh.</p>' +

      '<div id="trackCard" hidden>' +
        '<h3>Melacak: <span id="trackName">-</span> ' +
          '<button class="btn btn-danger" id="stopTrack" type="button">Stop</button></h3>' +
        '<dl class="track-info">' +
          '<div><dt>Posisi</dt><dd id="trackPos">-</dd></div>' +
          '<div><dt>Jarak dari kamu</dt><dd id="trackDist">-</dd></div>' +
          '<div><dt>Arah</dt><dd id="trackDir">-</dd></div>' +
          '<div><dt>Terakhir diperbarui</dt><dd id="trackUpd">-</dd></div>' +
        '</dl></div>' +

      '<h3>Import .ptc ke karakterku</h3>' +
      '<input type="file" id="file" accept=".ptc,text/plain" aria-label="File .ptc">' +
      '<div class="preview" id="preview" hidden><p><strong id="impName">-</strong></p><p class="hint" id="impMeta">-</p></div>' +
      '<button class="btn btn-wide" id="apply" type="button" disabled>Terapkan ke karakterku</button>' +
      '<p class="hint">Penerapan bertahap di dalam world. Simpan dari editor karakter bila ingin permanen.</p>' +

      '<h3>Keamanan &amp; privasi</h3>' +
      '<label class="toggle"><input type="checkbox" id="setExport" checked> Izinkan export .ptc</label>' +
      '<label class="toggle"><input type="checkbox" id="setApply" checked> Izinkan import / menerapkan .ptc</label>' +
      '<label class="toggle"><input type="checkbox" id="setTracking" checked> Izinkan tracking posisi</label>' +
      '<label class="toggle">Jeda antar tahap penerapan' +
        '<select id="setPace" aria-label="Jeda antar tahap penerapan">' +
          '<option value="0">Instan (0 ms)</option>' +
          '<option value="450">Normal (450 ms)</option>' +
          '<option value="900">Lambat (900 ms)</option>' +
        '</select></label>' +
      '<p class="hint">100% offline. Posisi tidak pernah disimpan. Gunakan tombol ikon extension di toolbar desktop untuk panel samping penuh (termasuk Library lokal).</p>' +
      '<p class="status" id="status" role="status"></p>' +
    '</div>';

  const $ = (id) => root.getElementById(id);
  const els = {
    fab: $('fab'), panel: $('panel'), close: $('close'), conn: $('conn'),
    bridgeHint: $('bridgeHint'), refresh: $('refresh'),
    playerEmpty: $('playerEmpty'), clickModeBtn: $('clickModeBtn'), clickModeHint: $('clickModeHint'),
    selectedActions: $('selectedActions'),
    selectedName: $('selectedName'), trackSelected: $('trackSelected'),
    exportSelected: $('exportSelected'),
    trackCard: $('trackCard'), trackName: $('trackName'), trackPos: $('trackPos'),
    trackDist: $('trackDist'), trackDir: $('trackDir'), trackUpd: $('trackUpd'),
    stopTrack: $('stopTrack'), file: $('file'), preview: $('preview'),
    impName: $('impName'), impMeta: $('impMeta'), apply: $('apply'),
    setExport: $('setExport'), setApply: $('setApply'), setTracking: $('setTracking'),
    setPace: $('setPace'), status: $('status')
  };

  const SETTINGS_KEY = 'hiraexportSettings';
  const LIBRARY_KEY = 'hiraexportLibrary';
  const settings = { allowExport: true, allowApply: true, allowTracking: true, paceMs: 450 };
  let players = [];
  let selectedId = null;
  let selectedPlayerObj = null;
  let lastSelectSignature = '';
  let trackedId = null;
  let previousDistance = null;
  let pendingImport = null;
  let applyArmedUntil = 0;
  let open = false;
  let clickMode = false;
  let clickTimer = 0;
  let lastClickAt = 0;

  function setStatus(text, kind) {
    els.status.textContent = text || '';
    els.status.className = 'status' + (kind ? ' ' + kind : '');
  }

  function setConn(text, kind) {
    els.conn.textContent = text;
    els.conn.className = 'pill' + (kind ? ' ' + kind : '');
  }

  /* settings (shared storage with the side panel; content.js enforces) */
  async function loadSettings() {
    try {
      const items = await chrome.storage.local.get({ [SETTINGS_KEY]: null });
      const saved = items?.[SETTINGS_KEY];
      if (saved && typeof saved === 'object') {
        for (const key of ['allowExport', 'allowApply', 'allowTracking']) {
          if (typeof saved[key] === 'boolean') settings[key] = saved[key];
        }
        if (Number.isFinite(saved.paceMs)) {
          settings.paceMs = Math.min(1000, Math.max(0, Math.round(saved.paceMs)));
        }
      }
    } catch { /* keep defaults */ }
    syncSettingInputs();
    renderSelected();
  }

  async function saveSettings() {
    syncSettingsFromInputs();
    try {
      await chrome.storage.local.set({ [SETTINGS_KEY]: { ...settings } });
    } catch { /* ignore */ }
    if (!settings.allowTracking) stopTracking();
    els.apply.disabled = !pendingImport || !settings.allowApply;
    renderSelected();
  }

  function syncSettingInputs() {
    els.setExport.checked = settings.allowExport;
    els.setApply.checked = settings.allowApply;
    els.setTracking.checked = settings.allowTracking;
    els.setPace.value = String(settings.paceMs);
  }

  function syncSettingsFromInputs() {
    settings.allowExport = els.setExport.checked;
    settings.allowApply = els.setApply.checked;
    settings.allowTracking = els.setTracking.checked;
    settings.paceMs = Math.min(1000, Math.max(0, Number(els.setPace.value) || 0));
  }

  async function addToLibrary(name, ptcText) {
    try {
      const items = await chrome.storage.local.get({ [LIBRARY_KEY]: [] });
      const current = Array.isArray(items?.[LIBRARY_KEY]) ? items[LIBRARY_KEY] : [];
      const entry = {
        id: crypto.randomUUID(),
        name: ptc.sanitizeName(name),
        ptcText: String(ptcText).slice(0, ptc.MAX_PTC_TEXT),
        savedAt: Date.now()
      };
      if (!ptc.isPtcText(entry.ptcText)) return;
      const next = [entry, ...current.filter((e) => e?.ptcText !== entry.ptcText)].slice(0, 20);
      await chrome.storage.local.set({ [LIBRARY_KEY]: next });
    } catch { /* library is a convenience; download already happened */ }
  }

  function downloadText(filename, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = ptc.safeFilename(filename);
    document.documentElement.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function makeButton(label, className, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function selectedPlayer() {
    return selectedPlayerObj;
  }

  function renderSelected() {
    const player = selectedPlayer();
    els.selectedActions.hidden = !player;
    els.playerEmpty.hidden = Boolean(player);
    if (!player) return;
    els.selectedName.textContent = player.name + (player.isSelf ? ' (kamu)' : '');
    const isTracked = trackedId === player.id;
    els.trackSelected.textContent = isTracked ? 'Stop tracking' : 'Track';
    els.trackSelected.disabled = !player.id || (!settings.allowTracking && !isTracked);
    els.exportSelected.disabled = !player.id || !settings.allowExport;
  }

  function selectPlayer(dto) {
    selectedId = dto?.id || null;
    selectedPlayerObj = dto ? {
      id: dto.id || null,
      name: dto.name || 'Pony',
      isSelf: Boolean(dto.isSelf),
      x: dto.x ?? null,
      y: dto.y ?? null,
      precision: dto.precision || 'unknown'
    } : null;
    renderSelected();
  }

  function applyClicked(dto) {
    if (!dto || (!dto.id && !dto.name)) return;
    selectPlayer(dto);
  }

  async function pollClicked() {
    try {
      const r = await api.handle('clicked', {});
      const c = r?.clicked;
      if (!c && r?.debug) {
        els.bridgeHint.textContent = `Mode klik: game=${r.debug.gameFound ? 'terdeteksi' : 'tidak ditemukan'}, pp=${r.debug.pp ?? -1}, ps=${r.debug.ps ?? -1} — klik player di game sekarang.`;
      }
      if (c && c.at > lastClickAt) {
        lastClickAt = c.at;
        applyClicked(c);
        setClickMode(false);
        setStatus('Player terdeteksi dari klik: ' + (c.name || c.id), 'ok');
      }
    } catch { /* click polling is best-effort */ }
  }

  function setClickMode(on) {
    clickMode = Boolean(on);
    els.panel.classList.toggle('clicking', clickMode);
    els.clickModeBtn.textContent = clickMode ? '🎯 Mode klik aktif — ketuk untuk batal' : '🎯 Klik player di game';
    els.clickModeHint.hidden = !clickMode;
    if (clickTimer) { clearInterval(clickTimer); clickTimer = 0; }
    if (clickMode) {
      clickTimer = setInterval(() => void pollClicked(), 600);
      void pollClicked();
    }
  }

  async function checkStatus() {
    try {
      const result = await api.handle('status', {});
      setConn('terhubung', 'ok');
      const clicked = result?.clicked;
      if (clicked && clicked.at > lastClickAt) {
        lastClickAt = clicked.at;
        applyClicked(clicked);
      }
      els.bridgeHint.textContent =
        `Status bridge: game=${result.gameFound ? 'terdeteksi' : 'tidak ditemukan'}, regions=${result.regions}, terlihat=${result.players}, pp=${result.pp ?? -1}, ps=${result.ps ?? -1}` +
        (result.clicked ? `, klik terakhir: ${result.clicked.name || result.clicked.id}` : '');
    } catch (err) {
      setConn('menunggu…', '');
      els.bridgeHint.textContent =
        'Bridge tidak merespons (' + (err?.message || 'error') + '). ' +
        'Muat ulang tab game (F5) lalu buka panel lagi. Jika tetap gagal, kirim pesan dalam kurung ini ke developer.';
    }
  }

  async function exportPlayer(id) {
    if (!settings.allowExport) {
      setStatus('Export dinonaktifkan di pengaturan keamanan.', 'err');
      return;
    }
    setStatus('Mengambil skin player…');
    try {
      const result = await api.handle('exportPtc', { id });
      if (!result?.ok) {
        setStatus(
          result?.error === 'look-not-captured'
            ? 'Skin belum terbaca client. Dekati/klik playernya di game lalu coba lagi.'
            : 'Gagal mengexport skin: ' + (result?.error || 'tidak diketahui'),
          'err'
        );
        return;
      }
      downloadText(result.filename, result.ptcText);
      void addToLibrary(result.name, result.ptcText);
      setStatus(`Skin "${result.name}" diunduh sebagai .ptc.`, 'ok');
    } catch {
      setStatus('Gagal mengambil skin. Coba muat ulang tab game.', 'err');
    }
  }

  function startTracking(player) {
    if (!settings.allowTracking) {
      setStatus('Tracking dinonaktifkan di pengaturan keamanan.', 'err');
      return;
    }
    trackedId = player.id;
    selectedId = player.id;
    previousDistance = null;
    els.trackCard.hidden = false;
    els.trackName.textContent = player.name;
    els.trackPos.textContent = 'memperbarui…';
    els.trackDist.textContent = '-';
    els.trackDir.textContent = '-';
    renderSelected();
    void pollPosition();
  }

  function stopTracking() {
    trackedId = null;
    previousDistance = null;
    els.trackCard.hidden = true;
    renderSelected();
  }

  function formatCoord(v) {
    return Number.isFinite(v) ? String(Math.round(v * 10) / 10) : '-';
  }

  async function pollPosition() {
    if (!open || !trackedId) return;
    try {
      const result = await api.handle('position', { id: trackedId });
      if (!open || !trackedId) return;
      const target = result?.target;
      const self = result?.self;
      if (!result?.found || !target) {
        els.trackPos.textContent = 'tidak lagi terdeteksi (di luar area yang dimuat client)';
        els.trackDist.textContent = '-';
        els.trackDir.textContent = '-';
      } else {
        els.trackPos.textContent = target.precision === 'exact'
          ? `X ${formatCoord(target.x)} • Y ${formatCoord(target.y)}`
          : target.precision === 'region'
            ? `area region X ${target.x}, Y ${target.y} (koordinat exact belum tersedia)`
            : 'posisi tidak terbaca dari client';
        if (target.precision === 'exact' && self && self.precision === 'exact') {
          const dist = geo.distance(self, target);
          const trend = geo.trend(previousDistance, dist);
          previousDistance = dist;
          els.trackDist.textContent = dist === null ? '-' : `${Math.round(dist)} unit${trend === 'closer' ? ' ↓ mendekat' : trend === 'farther' ? ' ↑ menjauh' : ''}`;
          els.trackDir.textContent = geo.compass(self, target) || '-';
        } else {
          els.trackDist.textContent = 'tidak tersedia (butuh koordinat exact)';
          els.trackDir.textContent = '-';
        }
      }
      els.trackUpd.textContent = new Date().toLocaleTimeString('id-ID');
    } catch {
      if (open && trackedId) els.trackPos.textContent = 'gagal memperbarui posisi…';
    }
  }

  function toyDtoFromDecoded(decoded) {
    if (decoded.toy === null || decoded.toy === undefined) return null;
    if (typeof decoded.toy === 'number') return { kind: 'id', value: decoded.toy };
    return { kind: 'custom', lookBase64: ptc.bytesToBase64(decoded.toy) };
  }

  function describeToy(decoded) {
    if (decoded.toy === null || decoded.toy === undefined) return 'tanpa toy/item';
    if (typeof decoded.toy === 'number') return `toy id ${decoded.toy}`;
    return 'custom toy (plush)';
  }

  async function onFileChosen() {
    const file = els.file.files?.[0];
    pendingImport = null;
    els.preview.hidden = true;
    els.apply.disabled = true;
    disarmApply();
    if (!file) return;
    if (file.size > ptc.MAX_PTC_TEXT) {
      setStatus('File terlalu besar untuk .ptc yang valid.', 'err');
      return;
    }
    let text;
    try {
      text = await file.text();
    } catch {
      setStatus('Tidak bisa membaca file yang dipilih.', 'err');
      return;
    }
    try {
      pendingImport = ptc.decodePtc(text);
    } catch (err) {
      setStatus('File .ptc tidak valid: ' + err.message, 'err');
      return;
    }
    els.impName.textContent = pendingImport.name;
    els.impMeta.textContent =
      `versi look ${pendingImport.version} • ${ptc.bytesOf(pendingImport.look)?.length || 0} bytes • ${describeToy(pendingImport)}`;
    els.preview.hidden = false;
    els.apply.disabled = !settings.allowApply;
    setStatus('File .ptc valid. Klik "Terapkan ke karakterku" dua kali untuk konfirmasi.', 'ok');
  }

  function disarmApply() {
    applyArmedUntil = 0;
    els.apply.classList.remove('armed');
    els.apply.textContent = 'Terapkan ke karakterku';
  }

  async function onApplyClicked() {
    if (!pendingImport) return;
    if (!settings.allowApply) {
      setStatus('Import/apply dinonaktifkan di pengaturan keamanan.', 'err');
      return;
    }
    const now = Date.now();
    if (now > applyArmedUntil) {
      applyArmedUntil = now + 5000;
      els.apply.classList.add('armed');
      els.apply.textContent = 'Klik lagi untuk menerapkan ke karakterku';
      setStatus('Konfirmasi: klik sekali lagi dalam 5 detik.', 'err');
      return;
    }
    disarmApply();
    els.apply.disabled = true;
    setStatus(`Menerapkan bertahap (jeda antar tahap ${settings.paceMs} ms)…`);
    try {
      const result = await api.handle('apply', {
        lookBase64: ptc.bytesToBase64(pendingImport.look),
        toy: toyDtoFromDecoded(pendingImport),
        paceMs: settings.paceMs
      });
      if (result?.ok) {
        void addToLibrary(pendingImport.name, ptc.encodePtc({
          name: pendingImport.name,
          look: pendingImport.look,
          toy: pendingImport.toy
        }));
        setStatus('Skin diterapkan ke karaktermu di dalam world. Simpan dari editor karakter bila ingin permanen.', 'ok');
        void checkStatus();
      } else {
        setStatus('Penerapan gagal: ' + (result?.error || 'tidak diketahui') + '. Pastikan kamu berada di dalam world.', 'err');
      }
    } catch {
      setStatus('Gagal menerapkan skin.', 'err');
    } finally {
      els.apply.disabled = !pendingImport || !settings.allowApply;
    }
  }

  function setOpen(next) {
    open = next;
    els.panel.hidden = !next;
    if (!next) {
      stopTracking(); // no polling at all while the panel is closed
      setClickMode(false);
      return;
    }
    void loadSettings();
    void checkStatus();
  }

  els.fab.addEventListener('click', (event) => {
    event.stopPropagation();
    setOpen(!open);
  });
  els.close.addEventListener('click', () => setOpen(false));
  els.refresh.addEventListener('click', () => void checkStatus());
  els.clickModeBtn.addEventListener('click', () => setClickMode(!clickMode));
  els.trackSelected.addEventListener('click', () => {
    const player = selectedPlayer();
    if (!player) return;
    if (trackedId === player.id) stopTracking();
    else startTracking(player);
  });
  els.exportSelected.addEventListener('click', () => {
    if (selectedId) void exportPlayer(selectedId);
  });
  els.stopTrack.addEventListener('click', stopTracking);
  els.file.addEventListener('change', () => void onFileChosen());
  els.apply.addEventListener('click', () => void onApplyClicked());
  els.setExport.addEventListener('change', () => void saveSettings());
  els.setApply.addEventListener('change', () => void saveSettings());
  els.setTracking.addEventListener('change', () => void saveSettings());
  els.setPace.addEventListener('change', () => void saveSettings());

  // Keep game keyboard controls from firing while typing in the panel,
  // and keep clicks on the panel from falling through to the game.
  for (const type of ['keydown', 'keyup', 'pointerdown', 'mousedown', 'touchstart']) {
    els.panel.addEventListener(type, (event) => event.stopPropagation());
  }

  setInterval(() => {
    if (!open || document.hidden || !trackedId) return;
    void pollPosition();
  }, 750);
  setInterval(() => {
    if (applyArmedUntil && Date.now() > applyArmedUntil) disarmApply();
  }, 1000);

  void loadSettings();
})();
