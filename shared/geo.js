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
