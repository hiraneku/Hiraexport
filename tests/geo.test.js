'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const geo = require('../shared/geo.js');

test('distance is euclidean and null-safe', () => {
  assert.equal(geo.distance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  assert.equal(geo.distance(null, { x: 3, y: 4 }), null);
  assert.equal(geo.distance({ x: 0, y: 0 }, { x: Infinity, y: 0 }), null);
});

test('compass follows screen orientation (y down)', () => {
  const origin = { x: 100, y: 100 };
  assert.equal(geo.compass(origin, { x: 200, y: 100 }), 'E');
  assert.equal(geo.compass(origin, { x: 100, y: 200 }), 'S');
  assert.equal(geo.compass(origin, { x: 0, y: 100 }), 'W');
  assert.equal(geo.compass(origin, { x: 100, y: 0 }), 'N');
  assert.equal(geo.compass(origin, { x: 200, y: 200 }), 'SE');
  assert.equal(geo.compass(origin, origin), 'here');
  assert.equal(geo.compass(null, origin), null);
});

test('trend compares distances', () => {
  assert.equal(geo.trend(10, 5), 'closer');
  assert.equal(geo.trend(5, 10), 'farther');
  assert.equal(geo.trend(5, 5), 'same');
  assert.equal(geo.trend(null, 5), null);
});
