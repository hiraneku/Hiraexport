#!/usr/bin/env python3
"""
Build hiraexport.user.js -- the userscript edition of Hiraexport.

Why this exists: standard Chrome on Android does not support browser
extensions at all (no install, no content scripts), so the extension
cannot run there. A userscript manager (Tampermonkey / Violentmonkey on
Firefox Android, Edge Android, or desktop) can run this single file on
pony.town instead, including the floating "H" in-page panel.

The bundle reuses the extension sources unchanged wherever possible:
  shared/ptc.js + shared/geo.js   codec + geometry helpers
  bridge/bridge.js                game-internal bridge (3 small
                                    adaptations below for the userscript
                                    sandbox: unsafeWindow testabilities +
                                    realm-agnostic Map/Set/ArrayBuffer
                                    checks, since page objects come from
                                    another JS realm)
  content/content.js              relay/enforcement logic, driven here
                                    through a chrome.storage shim backed
                                    by localStorage (no extension APIs)
  content/inpage-ui.js            the floating panel, unchanged

Usage:  python3 scripts/build-userscript.py
"""
import hashlib
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "hiraexport.user.js")

HEADER = """// ==UserScript==
// @name         Hiraexport — Pony Town .ptc (userscript edition)
// @namespace    hiraexport
// @version      {version}
// @description  Export/import skin .ptc Pony Town, tracking posisi player, panel melayang di dalam game. Edisi userscript untuk browser yang tidak mendukung extension Chrome (mis. Chrome Android): pasang lewat Tampermonkey/Violentmonkey, lalu buka pony.town.
// @author       Hiraexport contributors
// @match        https://pony.town/*
// @grant        unsafeWindow
// @run-at       document-start
// @noframes
// ==/UserScript==
"""

# Minimal chrome.storage/runtime shim so content.js and inpage-ui.js run
# unchanged in a userscript sandbox. Storage lives in the page origin's
# localStorage under one key; get/set support both callback and Promise
# styles (MV3 uses promises, content.js uses a callback).
SHIM = r"""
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
"""

# Realm-agnostic adaptations for bridge.js in the userscript sandbox:
# page objects (Angular testabilities, injector records, entities) come
# from the page realm, where `instanceof Map/Set/ArrayBuffer` against
# this realm's constructors returns false.
BRIDGE_TRANSFORMS = [
    (
        "window.getAllAngularTestabilities?.()",
        "(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window).getAllAngularTestabilities?.()",
    ),
    (
        "injector.records instanceof Map",
        "Object.prototype.toString.call(injector.records) === '[object Map]'",
    ),
    (
        "value instanceof ArrayBuffer",
        "Object.prototype.toString.call(value) === '[object ArrayBuffer]'",
    ),
    (
        "value instanceof Map || value instanceof Set",
        "Object.prototype.toString.call(value) === '[object Map]' || Object.prototype.toString.call(value) === '[object Set]'",
    ),
]


def read(name):
    with open(os.path.join(ROOT, name), "r", encoding="utf-8") as fh:
        return fh.read()


def section(title, code):
    return f"\n/* ================= {title} ================= */\n" + code.rstrip() + "\n"


def main():
    version = json.load(open(os.path.join(ROOT, "manifest.json")))["version"]

    bridge = read("bridge/bridge.js")
    for old, new in BRIDGE_TRANSFORMS:
        assert bridge.count(old) == 1, f"bridge transform anchor not unique/found: {old!r}"
        bridge = bridge.replace(old, new)

    parts = [
        HEADER.format(version=version),
        SHIM,
        section("shared/ptc.js", read("shared/ptc.js")),
        section("shared/geo.js", read("shared/geo.js")),
        section("bridge/bridge.js (userscript-adapted)", bridge),
        section("content/content.js", read("content/content.js")),
        section("content/inpage-ui.js", read("content/inpage-ui.js")),
    ]
    data = "".join(parts).encode("utf-8")
    with open(OUT, "wb") as fh:
        fh.write(data)
    print(f"wrote {OUT}")
    print(f"  version : {version}")
    print(f"  size    : {len(data)} bytes")
    print(f"  sha256  : {hashlib.sha256(data).hexdigest()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
