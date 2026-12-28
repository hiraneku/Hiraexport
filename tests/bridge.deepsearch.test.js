'use strict';
/*
 * Deep-discovery tests for bridge/bridge.js: loads the bridge in a vm
 * context with a stubbed window/document (no network), builds fake
 * Angular-ish injector graphs INSIDE the page realm (so the Map probe
 * sees them) with mangled field names everywhere, and checks that the
 * player list is populated from regions found through the chain:
 *   captured provider map -> child injector --qq(parent, mangled)-->
 *   root injector --zz(records, mangled)--> game --bb--> map --aa--> regions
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

  return { ctx, call };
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

const GRAPH = (gameExtra) => `
class FakeGameService {}
class InjectorToken {}
const regions = [{ x: 0, y: 0, tiles: new Uint8Array(64), entities: [
  { j: 111, B: 'Alice', x: 10, y: 20, options: [] },
  { j: 222, B: 'Bob', x: 30, y: 40, options: [] }
]}];
const fakeMap = { aa: regions };
const game = Object.assign({ bb: fakeMap, events: {}, R: { isConnected: true } }, ${gameExtra});
const rootInjector = { zz: new Map() };
rootInjector.zz.set(FakeGameService, { factory: () => game, value: game, multi: false });
const childInjector = { zz: new Map(), qq: rootInjector };
childInjector.zz.set(InjectorToken, { factory: () => childInjector, value: childInjector, multi: false });
childInjector.zz.set(class ChildSvc {}, { factory: () => ({}), value: { note: 'child' }, multi: false });
globalThis.__fake = { regions, fakeMap, game };
`;

test('deep search: regions found through mangled injector chain populate the list', async () => {
  const { ctx, call } = loadBridge();
  try {
    vm.runInContext(GRAPH('{}'), ctx);
    const list = await waitForPlayers(call, 2);
    assert.equal(JSON.stringify(list.players.map((p) => p.name).sort()), JSON.stringify(['Alice', 'Bob']));
    assert.ok(list.debug.regions >= 1, `regions=${list.debug.regions}`);
    assert.ok(list.debug.inj >= 2, `inj=${list.debug.inj}`);
    assert.ok(list.debug.ek.includes('B'), `ek=${list.debug.ek}`);
    const pos = await call('position', { id: '111' });
    assert.equal(pos.found, true);
    assert.equal(pos.target.x, 10);
    assert.equal(pos.target.y, 20);
    assert.equal(pos.target.precision, 'exact');
  } finally {
    ctx.__hiraexportBridge?.stop?.();
  }
});

test('deep search: game promoted when its holder chain references the map', async () => {
  const { ctx, call } = loadBridge();
  try {
    vm.runInContext(GRAPH('{ map: fakeMap, yb: { Xi: [] } }'), ctx);
    const list = await waitForPlayers(call, 2);
    assert.equal(JSON.stringify(list.players.map((p) => p.name).sort()), JSON.stringify(['Alice', 'Bob']));
    assert.equal(list.debug.gameFound, true);
    const status = await call('status', {});
    assert.equal(status.gameFound, true);
    assert.equal(status.ready, true);
  } finally {
    ctx.__hiraexportBridge?.stop?.();
  }
});

test('deep search: BFS harvests entities beyond shallow resolution depth', async () => {
  const { ctx, call } = loadBridge();
  try {
    vm.runInContext(`
class FakeGameService {}
class InjectorToken {}
const regions = [{ x: 0, y: 0, tiles: new Uint8Array(64), entities: [
  { j: 111, B: 'Alice', x: 10, y: 20, options: [] },
  { j: 222, B: 'Bob', x: 30, y: 40, options: [] }
]}];
const fakeMap = { aa: regions };
let node = fakeMap;
for (let i = 0; i < 7; i++) node = { n: node };
const game = { bb: node, events: {}, R: { isConnected: true } };
const rootInjector = { zz: new Map() };
rootInjector.zz.set(FakeGameService, { factory: () => game, value: game, multi: false });
const childInjector = { zz: new Map(), qq: rootInjector };
childInjector.zz.set(InjectorToken, { factory: () => childInjector, value: childInjector, multi: false });
`, ctx);
    const list = await waitForPlayers(call, 2);
    assert.equal(JSON.stringify(list.players.map((p) => p.name).sort()), JSON.stringify(['Alice', 'Bob']));
    assert.ok(list.debug.regions >= 1, `regions=${list.debug.regions}`);
    assert.ok(list.debug.disc >= 2, `disc=${list.debug.disc}`);
    assert.equal(list.debug.gameFound, false);
  } finally {
    ctx.__hiraexportBridge?.stop?.();
  }
});

test('deep search: server-list entries are never harvested as players', async () => {
  const { ctx, call } = loadBridge();
  try {
    vm.runInContext(`
class FakeGameService {}
class InjectorToken {}
class ServerListService {}
const fakeMap = { aa: [] };
const game = { bb: fakeMap, events: {}, R: { isConnected: true } };
const serverService = { servers: [
  { id: 1, name: 'Safe server', population: 42 },
  { id: 2, name: '18+ Russian', population: 7 },
  { id: 3, name: 'Safe Indonesian', population: 99 }
]};
const rootInjector = { zz: new Map() };
rootInjector.zz.set(FakeGameService, { factory: () => game, value: game, multi: false });
rootInjector.zz.set(ServerListService, { factory: () => serverService, value: serverService, multi: false });
const childInjector = { zz: new Map(), qq: rootInjector };
childInjector.zz.set(InjectorToken, { factory: () => childInjector, value: childInjector, multi: false });
`, ctx);
    // Give the deep search time to walk the graph, then verify the
    // server entries were visited but NOT harvested as players.
    const deadline = Date.now() + 4000;
    let list = null;
    while (Date.now() < deadline) {
      list = await call('listPlayers', {});
      if (list.debug.deep > 0 && list.debug.inj > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(list.players.length, 0);
    assert.equal(list.debug.disc, 0);
    assert.ok(list.debug.deep > 0, `deep=${list.debug.deep}`);
    assert.ok(list.debug.inj > 0, `inj=${list.debug.inj}`);
  } finally {
    ctx.__hiraexportBridge?.stop?.();
  }
});
