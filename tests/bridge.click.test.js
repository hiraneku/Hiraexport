'use strict';
/*
 * Click-to-select tests for bridge/bridge.js: a capture-phase
 * pointerdown on a `pony-box` element (the game's own player-list
 * entry, whose component instance holds `.pony` — the skingrabber
 * mechanism and the legacy PonyBox @Input) must mark that pony as
 * clicked: the `clicked` action reports it, and position/snapshot
 * resolve through it even before regions enumeration finds the pony.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

function loadBridge() {
  const posted = [];
  const listeners = {};
  const docListeners = {};
  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    performance,
    TextEncoder,
    TextDecoder,
    btoa,
    atob,
    URL,
    AbortSignal,
    fetch: async () => { throw new Error('network disabled in test'); },
    Node: class Node {},
    document: {
      scripts: [],
      hidden: false,
      querySelectorAll: () => [],
      querySelector: () => null,
      addEventListener: (type, fn) => { docListeners[type] = fn; },
      removeEventListener: (type, fn) => { if (docListeners[type] === fn) delete docListeners[type]; }
    },
    location: { origin: 'https://pony.town', href: 'https://pony.town/' }
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.addEventListener = (type, fn) => { listeners[type] = fn; };
  ctx.removeEventListener = (type) => { delete listeners[type]; };
  ctx.postMessage = (msg, origin) => posted.push({ msg, origin });
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'shared/ptc.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'bridge/bridge.js'), 'utf8'), ctx);
  const innerWindow = vm.runInContext('window', ctx);

  async function call(action, payload) {
    posted.length = 0;
    const requestId = crypto.randomUUID();
    listeners.message({
      source: innerWindow,
      origin: 'https://pony.town',
      data: { type: 'hiraexport:bridge-request', requestId, action, payload }
    });
    const deadline = Date.now() + 5000;
    for (;;) {
      const reply = posted.find((p) => p.msg.requestId === requestId);
      if (reply) return reply.msg.result;
      if (Date.now() > deadline) assert.fail(`no reply for ${action}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  return { ctx, docListeners, call };
}

test('click: pony-box pointerdown selects the pony (clicked/position/snapshot)', async () => {
  const { ctx, docListeners, call } = loadBridge();
  try {
    assert.equal(typeof docListeners.pointerdown, 'function');
    assert.equal((await call('clicked', {})).clicked, null);

    // Fake pony-box element whose LView component holds `.pony`.
    const lv = new Array(24).fill(null);
    lv[1] = { type: 1, blueprint: [] };
    lv[8] = { pony: { j: 999, B: 'Clicked', x: 5, y: 6, options: [] } };
    const el = { __ngContext__: [lv], closest: (sel) => (sel.includes('pony-box') ? el : null) };
    lv[0] = el;

    docListeners.pointerdown({ target: el });

    const r = await call('clicked', {});
    assert.equal(r.clicked?.id, '999');
    assert.equal(r.clicked?.name, 'Clicked');
    assert.equal(r.clicked?.x, 5);
    assert.equal(r.clicked?.precision, 'exact');
    assert.ok(r.clicked?.at > 0);

    const pos = await call('position', { id: '999' });
    assert.equal(pos.found, true);
    assert.equal(pos.target.name, 'Clicked');

    // Snapshot resolves the clicked entry (no look captured in stub).
    const snap = await call('snapshot', { id: '999' });
    assert.equal(snap.ready, false);
    assert.notEqual(snap.reason, 'not-found');

    // Canvas click without a camera transform: no crash, selection kept.
    docListeners.pointerdown({ target: { tagName: 'CANVAS', closest: () => null } });
    const after = await call('clicked', {});
    assert.equal(after.clicked?.id, '999');

    // Name fallback: a pony-box whose component cannot be resolved still
    // detects by its visible name text (skingrabber's name source).
    const namedEl = {
      __ngContext__: null,
      closest: (sel) => (sel.includes('pony-box') ? namedEl : null),
      querySelector: (sel) => (sel.includes('pony-box-name-text') ? { textContent: 'Named Pony' } : null)
    };
    docListeners.pointerdown({ target: namedEl });
    const named = await call('clicked', {});
    assert.equal(named.clicked?.id, null);
    assert.equal(named.clicked?.name, 'Named Pony');
  } finally {
    ctx.__hiraexportBridge?.stop?.();
  }
});
