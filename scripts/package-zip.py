#!/usr/bin/env python3
"""
Package the Hiraexport extension into hiraexport.zip (repo root).

The zip contains exactly the runtime files of the extension with
manifest.json at the zip root, ready to extract and "Load unpacked"
in Chrome, or to upload as-is. Tests and this script are excluded.

Rule for this repo: after EVERY change to extension code, re-run this
script and commit the regenerated hiraexport.zip together with the
change, so the downloadable zip never lags behind the source.

Usage:  python3 scripts/package-zip.py
Output is deterministic (fixed timestamps, sorted entries): re-running
with no code changes produces a byte-identical zip.
"""
import hashlib
import os
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "hiraexport.zip")

INCLUDE_FILES = [
    "manifest.json",
    "background.js",
    "panel.html",
    "panel.css",
    "panel.js",
    "LICENSE",
    "README.md",
]
INCLUDE_DIRS = [
    "assets",
    "bridge",
    "content",
    "shared",
]
FIXED_DATE = (1980, 1, 1, 0, 0, 0)  # reproducible zip entries


def collect():
    files = []
    for name in INCLUDE_FILES:
        path = os.path.join(ROOT, name)
        if os.path.isfile(path):
            files.append(name)
    for dirname in INCLUDE_DIRS:
        base = os.path.join(ROOT, dirname)
        for dirpath, dirnames, filenames in os.walk(base):
            dirnames.sort()
            for filename in sorted(filenames):
                full = os.path.join(dirpath, filename)
                files.append(os.path.relpath(full, ROOT).replace(os.sep, "/"))
    return sorted(set(files))


def main():
    files = collect()
    if "manifest.json" not in files:
        print("error: manifest.json missing at repo root", file=sys.stderr)
        return 1
    with zipfile.ZipFile(OUT, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name in files:
            info = zipfile.ZipInfo(name, date_time=FIXED_DATE)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            with open(os.path.join(ROOT, name), "rb") as fh:
                zf.writestr(info, fh.read())
    data = open(OUT, "rb").read()
    print(f"wrote {OUT}")
    print(f"  entries : {len(files)}")
    for name in files:
        print(f"    {name}")
    print(f"  size    : {len(data)} bytes")
    print(f"  sha256  : {hashlib.sha256(data).hexdigest()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
