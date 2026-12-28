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
