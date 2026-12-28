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
