'use strict';
/*
 * Page-realm discovery tests: the bridge runs in a "sandbox" vm realm
 * while the fake Angular app lives in a separate "page" realm — the
 * exact topology of the userscript edition on a real device.
 * Scenario A: probe injected into the page realm captures injector
 *   maps created afterwards.
 * Scenario B: the probe arrives too late (all injector maps already
 *   created, pp=0); discovery must still succeed via component seeds
 *   harvested by the page-realm poller (__ngContext__ -> LView ->
 *   component instance -> game service).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

const PAGE_GRAPH = `
class FakeGameService {}
class InjectorToken {}
const regions = [{ x: 0, y: 0, tiles: new Uint8Array(64), entities: [
  { j: 111, B: 'Alice', x: 10, y: 20, options: [] },
  { j: 222, B: 'Bob', x: 30, y: 40, options: [] }
]}];
const fakeMap = { aa: regions };
const game = { bb: fakeMap, map: fakeMap, events: {}, yb: { Xi: [] }, R: { isConnected: true } };
const rootInjector = { zz: new Map() };
rootInjector.zz.set(FakeGameService, { factory: () => game, value: game, multi: false });
const childInjector = { zz: new Map(), qq: rootInjector };
childInjector.zz.set(InjectorToken, { factory: () => childInjector, value: childInjector, multi: false });
const comp = { svc: game };
const lv = new Array(24).fill(null);
lv[1] = { type: 1, blueprint: [] };
lv[8] = comp;
const fakeEl = { __ngContext__: [lv], shadowRoot: null };
globalThis.__fakeEl = fakeEl;
lv[0] = fakeEl;
document.querySelectorAll = (sel) => (sel === '*' ? [globalThis.__fakeEl] : []);
`;

function loadTwoRealm() {
  const pageSandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance,
    document: {
      scripts: [],
      hidden: false,
      querySelectorAll: () => [],
      querySelector: () => null,
      addEventListener: (type, fn) => { pageSandbox.__docListeners[type] = fn; },
      removeEventListener: (type, fn) => { if (pageSandbox.__docListeners[type] === fn) delete pageSandbox.__docListeners[type]; }
    },
    location: { origin: 'https://pony.town', href: 'https://pony.town/' }
  };
  pageSandbox.__docListeners = {};
  pageSandbox.window = pageSandbox;
  pageSandbox.globalThis = pageSandbox;
  vm.createContext(pageSandbox);
  const pageWindow = vm.runInContext('globalThis', pageSandbox);

  const posted = [];
  const listeners = {};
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
    document: { scripts: [], hidden: false, querySelectorAll: () => [], querySelector: () => null },
    location: { origin: 'https://pony.town', href: 'https://pony.town/' },
    unsafeWindow: pageWindow,
    GM_addElement: (tag, opts) => {
      vm.runInContext(opts.textContent, pageSandbox);
      return { remove() {} };
    }
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.addEventListener = (type, fn) => { listeners[type] = fn; };
  ctx.removeEventListener = (type) => { delete listeners[type]; };
  ctx.postMessage = (msg, origin) => posted.push({ msg, origin });
  vm.createContext(ctx);
  const innerWindow = vm.runInContext('window', ctx);

  function loadBridge() {
    vm.runInContext(fs.readFileSync(path.join(root, 'shared/ptc.js'), 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(path.join(root, 'bridge/bridge.js'), 'utf8'), ctx);
  }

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

  return { ctx, pageSandbox, loadBridge, call };
}

async function waitForPlayers(call, count) {
  const deadline = Date.now() + 8000;
  let list = null;
  while (Date.now() < deadline) {
    list = await call('listPlayers', {});
    if (list.players.length >= count) return list;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return list;
}

test('page realm: injected probe captures injector maps created after install', async () => {
  const { ctx, pageSandbox, loadBridge, call } = loadTwoRealm();
  try {
    loadBridge();
    vm.runInContext(PAGE_GRAPH, pageSandbox);
    const list = await waitForPlayers(call, 2);
    assert.equal(JSON.stringify(list.players.map((p) => p.name).sort()), JSON.stringify(['Alice', 'Bob']));
    assert.ok(list.debug.pp >= 1, `pp=${list.debug.pp}`);
    assert.ok(list.debug.inj >= 1, `inj=${list.debug.inj}`);
  } finally {
    ctx.__hiraexportBridge?.stop?.();
  }
});

test('page realm: poller component seeds rescue discovery when probe arrives too late', async () => {
  const { ctx, pageSandbox, loadBridge, call } = loadTwoRealm();
  try {
    // Graph built BEFORE the bridge (and its probe) exists: pp must be 0.
    vm.runInContext(PAGE_GRAPH, pageSandbox);
    loadBridge();
    let list = await waitForPlayers(call, 2);
    assert.equal(JSON.stringify(list.players.map((p) => p.name).sort()), JSON.stringify(['Alice', 'Bob']));
    assert.equal(list.debug.pp, 0);
    // The page poller ticks every 250 ms; wait for its first scan.
    const deadline = Date.now() + 4000;
    while (list.debug.ps < 1 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      list = await call('listPlayers', {});
    }
    assert.ok(list.debug.ps >= 1, `ps=${list.debug.ps}`);
    assert.equal(list.debug.pp, 0);
  } finally {
    ctx.__hiraexportBridge?.stop?.();
  }
});

test('page realm: pony-box click in page is published and read by the bridge', async () => {
  const { ctx, pageSandbox, loadBridge, call } = loadTwoRealm();
  try {
    loadBridge();
    vm.runInContext(PAGE_GRAPH, pageSandbox);
    vm.runInContext(`
globalThis.__fakeEl.__ngContext__[0][8] = { pony: { j: 555, B: 'BoxClick', x: 1, y: 2, options: [] } };
globalThis.__fakeEl.closest = function (sel) { return sel.indexOf('pony-box') >= 0 ? globalThis.__fakeEl : null; };
`, pageSandbox);
    const fakeEl = vm.runInContext('globalThis.__fakeEl', pageSandbox);
    const handler = pageSandbox.__docListeners.pointerdown;
    assert.equal(typeof handler, 'function');
    handler({ target: fakeEl });
    const r = await call('clicked', {});
    assert.equal(r.clicked?.id, '555');
    assert.equal(r.clicked?.name, 'BoxClick');
  } finally {
    ctx.__hiraexportBridge?.stop?.();
  }
});
