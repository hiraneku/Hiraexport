'use strict';
/*
 * Smoke test for bridge/bridge.js: loads the MAIN-world bridge in a vm
 * context with a stubbed window/document (no game, no network) and checks
 * the message protocol: valid requests get replies, forged origins and
 * unknown actions are ignored, and payload guards fire in order.
 * Bridge replies are async (apply is staged with pacing), so the helper
 * waits briefly for each reply; apply tests pass paceMs: 0 to stay fast.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const ptc = require('../shared/ptc.js');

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
    document: { scripts: [], hidden: false },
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
      if (reply) {
        assert.equal(reply.origin, 'https://pony.town');
        return reply.msg.result;
      }
      if (Date.now() > deadline) assert.fail(`no reply for ${action}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  return { ctx, listeners, posted, innerWindow, call };
}

test('bridge loads, answers status/list, rejects forged messages, stages apply', async () => {
  const { ctx, listeners, posted, innerWindow, call } = loadBridge();
  try {
    assert.ok(ctx.__hiraexportBridge, 'bridge global installed');
    assert.equal(typeof listeners.message, 'function');

    const status = await call('status', {});
    assert.equal(
      JSON.stringify(status),
      JSON.stringify({ ready: false, specLoaded: false, capturing: false, players: 0, gameFound: false, regions: 0, knownCaptured: 0, ponyBoxes: 0, providers: 0, tests: 0, domCtx: 0, roots: 0, deep: 0, disc: 0, inj: 0, ek: '', pp: -1, ps: -1, clicked: null })
    );
    assert.equal(JSON.stringify(await call('listPlayers', {})), JSON.stringify({ players: [], selfId: null, debug: { gameFound: false, regions: 0, knownCaptured: 0, ponyBoxes: 0, providers: 0, tests: 0, domCtx: 0, roots: 0, deep: 0, disc: 0, inj: 0, ek: '', pp: -1, ps: -1 }, clicked: null }));
    assert.equal(JSON.stringify(await call('clicked', {})), JSON.stringify({ clicked: null, debug: { gameFound: false, regions: 0, pp: -1, ps: -1 } }));
    assert.equal((await call('position', { id: '123' })).found, false);
    assert.equal((await call('snapshot', { id: '123' })).ready, false);
    assert.equal((await call('snapshot', { id: 5 })).reason, 'bad-id');

    // A structurally valid look passes validation and reaches the
    // game-not-ready guard (there is no game in this stub). paceMs: 0
    // keeps the staged apply instant in the test.
    const look = new Uint8Array(32);
    look[0] = 25 << 2;
    const applied = await call('apply', { lookBase64: ptc.bytesToBase64(look), toy: null, paceMs: 0 });
    assert.equal(applied.ok, false);
    assert.equal(applied.error, 'game-not-ready');
    assert.equal((await call('apply', { lookBase64: 'AAAA', paceMs: 0 })).ok, false);

    // Default pacing (no paceMs) still answers, just after the first pause.
    const paced = await call('apply', { lookBase64: ptc.bytesToBase64(look), toy: null });
    assert.equal(paced.ok, false);
    assert.equal(paced.error, 'game-not-ready');

    // Forged origin and unknown action: bridge must not reply at all.
    posted.length = 0;
    listeners.message({
      source: innerWindow,
      origin: 'https://evil.example',
      data: { type: 'hiraexport:bridge-request', requestId: crypto.randomUUID(), action: 'status', payload: {} }
    });
    listeners.message({
      source: innerWindow,
      origin: 'https://pony.town',
      data: { type: 'hiraexport:bridge-request', requestId: crypto.randomUUID(), action: 'nuke', payload: {} }
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(posted.length, 0);
  } finally {
    ctx.__hiraexportBridge?.stop();
  }
});
