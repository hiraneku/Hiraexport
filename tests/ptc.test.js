'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ptc = require('../shared/ptc.js');

// Synthetic look bytes: first byte encodes the version in bits 2..7
// (25 => 25 << 2 = 100), remaining bytes are arbitrary payload.
function makeLook(version = 25, length = 64) {
  const look = new Uint8Array(length);
  look[0] = (version << 2) | 1;
  for (let i = 1; i < length; i++) look[i] = (i * 37) & 255;
  return look;
}

test('round-trip without toy', () => {
  const look = makeLook(26);
  const text = ptc.encodePtc({ name: 'Rainbow Dash', look, toy: null });
  const decoded = ptc.decodePtc(text);
  assert.equal(decoded.name, 'Rainbow Dash');
  assert.equal(decoded.version, 26);
  assert.deepEqual([...decoded.look], [...look]);
  assert.equal(decoded.toy, null);
});

test('round-trip with numeric toy', () => {
  const text = ptc.encodePtc({ name: 'Pony', look: makeLook(25), toy: 4242 });
  const decoded = ptc.decodePtc(text);
  assert.equal(decoded.toy, 4242);
});

test('round-trip with custom plush toy', () => {
  const toyLook = makeLook(27, 32);
  const text = ptc.encodePtc({ name: 'Plush Fan', look: makeLook(27), toy: toyLook });
  const decoded = ptc.decodePtc(text);
  assert.ok(decoded.toy instanceof Uint8Array);
  assert.deepEqual([...decoded.toy], [...toyLook]);
});

test('long names and long looks survive (multi-byte varint)', () => {
  const look = makeLook(25, 5000);
  const text = ptc.encodePtc({ name: 'A'.repeat(200), look, toy: 1 });
  const decoded = ptc.decodePtc(text);
  assert.equal(decoded.look.length, 5000);
  assert.equal(decoded.name.length, 160); // sanitized cap
});

test('rejects tampered magic', () => {
  const raw = ptc.base64ToBytes(ptc.encodePtc({ name: 'X', look: makeLook(), toy: null }));
  raw[0] ^= 255;
  assert.throws(() => ptc.decodePtc(ptc.bytesToBase64(raw)), /bad-magic/);
});

test('rejects truncated file', () => {
  const text = ptc.encodePtc({ name: 'X', look: makeLook(25, 128), toy: 7 });
  const raw = ptc.base64ToBytes(text).slice(0, 20);
  assert.throws(() => ptc.decodePtc(ptc.bytesToBase64(raw)));
});

test('rejects trailing garbage', () => {
  const raw = ptc.base64ToBytes(ptc.encodePtc({ name: 'X', look: makeLook(), toy: 3 }));
  const extended = new Uint8Array(raw.length + 1);
  extended.set(raw);
  extended[raw.length] = 65;
  assert.throws(() => ptc.decodePtc(ptc.bytesToBase64(extended)), /trailing-data/);
});

test('rejects version mismatch between header and look', () => {
  const raw = ptc.base64ToBytes(ptc.encodePtc({ name: 'X', look: makeLook(25), toy: null }));
  raw[5] = 27; // header version byte
  assert.throws(() => ptc.decodePtc(ptc.bytesToBase64(raw)), /version-mismatch/);
});

test('rejects unsupported flags', () => {
  const raw = ptc.base64ToBytes(ptc.encodePtc({ name: 'X', look: makeLook(), toy: null }));
  // flags byte sits after magic(4) + container(1) + version(1) + varint(1) = offset 7
  raw[7] = 32;
  assert.throws(() => ptc.decodePtc(ptc.bytesToBase64(raw)), /unsupported-flags/);
});

test('rejects invalid base64 and oversized input', () => {
  assert.throws(() => ptc.decodePtc('!!! not base64 !!!'));
  assert.throws(() => ptc.decodePtc('A'.repeat(ptc.MAX_PTC_TEXT + 4)));
});

test('rejects looks with unknown version', () => {
  assert.throws(() => ptc.encodePtc({ name: 'X', look: makeLook(9), toy: null }), /invalid look/);
});

test('name sanitization strips bidi overrides and controls', () => {
  const dirty = 'Po\u202Eny\u200B\u0007';
  assert.equal(ptc.sanitizeName(dirty), 'Pony');
});

test('filename cannot escape the download folder', () => {
  assert.equal(ptc.safeFilename('../../evil< pony >'), 'hiraexport-.._.._evil_ pony _.ptc'.replace('.._.._', '.._.._'));
  assert.ok(!ptc.safeFilename('a/b\\c:d').includes('/'));
  assert.ok(!ptc.safeFilename('a/b\\c:d').includes('\\'));
  assert.ok(ptc.safeFilename('').endsWith('.ptc'));
});

test('isPtcText agrees with decodePtc', () => {
  const text = ptc.encodePtc({ name: 'X', look: makeLook(), toy: null });
  assert.equal(ptc.isPtcText(text), true);
  assert.equal(ptc.isPtcText('hello world'), false);
});
