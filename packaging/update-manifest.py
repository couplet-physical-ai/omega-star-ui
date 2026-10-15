#!/usr/bin/env python3
"""client/latest.json for Omegastar's update feed (docs/desktop/updates.md on the server).

  update-manifest.py build <version> <assets-dir> [notes-file] > latest.json
      Builds the manifest from the renamed release files and their .sig files; fails on anything
      the server or the updater would refuse (names, missing signatures, a platform without files).
  update-manifest.py publish? <version> [current]
      Exit 0 when <version> may become latest.json over <current> (absent, older or the same),
      1 when <current> is newer (never move the manifest backwards), 2 on a version that isn't semver.
  update-manifest.py highest < versions
      The highest semver of the lines on stdin (tags, with or without their v).
"""

import datetime
import hashlib
import json
import os
import re
import sys
from pathlib import Path

NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,127}")
SEMVER = re.compile(r"v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?")

# key: (updater artifact, manual installer); {v} is the version.
PLATFORMS = {
    "darwin-aarch64": ("omega-star-{v}-macos-arm64.app.tar.gz", "omega-star-{v}-macos-arm64.dmg"),
    "linux-x86_64": ("omega-star-{v}-linux-amd64.deb", "omega-star-{v}-linux-amd64.deb"),
    "windows-x86_64": ("omega-star-{v}-windows-x64.msi", "omega-star-{v}-windows-x64.msi"),
}


class Refused(Exception):
    pass


def semver(v: str):
    m = SEMVER.fullmatch(v.strip())
    if not m:
        raise Refused(f"not a semver version: {v!r}")
    core = tuple(int(m.group(i)) for i in (1, 2, 3))
    pre = m.group(4)
    if pre is None:
        return (core, 1, [])
    ids = [(0, int(p), "") if p.isdigit() else (1, 0, p) for p in pre.split(".")]
    return (core, 0, ids)


def entry(path: Path, signed: bool) -> dict:
    if not NAME.fullmatch(path.name) or ".." in path.name:
        raise Refused(f"{path.name}: not a plain file name the server accepts")
    data = path.read_bytes()
    out = {"file": path.name, "sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}
    if signed:
        sig = path.with_name(path.name + ".sig")
        if not sig.is_file():
            raise Refused(f"{sig.name} is missing: was TAURI_SIGNING_PRIVATE_KEY set for the build?")
        text = sig.read_text().strip()
        if not text or "\n" in text:
            raise Refused(f"{sig.name} isn't one base64 line")
        out["signature"] = text
    return out


def build(version: str, assets: Path, notes: str, pub_date: str) -> dict:
    if semver(version)[1] == 0 or version.startswith("v"):
        raise Refused(f"release versions are plain X.Y.Z, got {version}")
    platforms, installers = {}, {}
    for key, (updater, installer) in PLATFORMS.items():
        up, inst = assets / updater.format(v=version), assets / installer.format(v=version)
        if up.is_file():
            platforms[key] = entry(up, signed=True)
        if inst.is_file():
            installers[key] = entry(inst, signed=False)
    if not platforms:
        raise Refused(f"no updater files for {version} in {assets}")
    manifest = {"version": version, "pub_date": pub_date, "platforms": platforms, "installers": installers}
    # The release's commit and its time: the app never installs a release older than itself.
    if os.environ.get("RELEASE_COMMIT"):
        manifest["commit"] = os.environ["RELEASE_COMMIT"]
    if os.environ.get("RELEASE_COMMIT_TIME", "").isdigit():
        manifest["commit_time"] = int(os.environ["RELEASE_COMMIT_TIME"])
    if notes.strip():
        manifest["notes"] = notes.strip()
    return manifest


def may_publish(version: str, current: str | None) -> bool:
    return not current or semver(version) >= semver(current)


def highest(lines) -> str | None:
    versions = []
    for line in lines:
        try:
            versions.append((semver(line), line.strip().removeprefix("v")))
        except Refused:
            continue
    return max(versions)[1] if versions else None


def main(argv: list[str]) -> int:
    cmd, args = (argv[0], argv[1:]) if argv else ("", [])
    try:
        if cmd == "build" and len(args) in (2, 3):
            notes = Path(args[2]).read_text() if len(args) == 3 and Path(args[2]).is_file() else ""
            now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            print(json.dumps(build(args[0], Path(args[1]), notes, now), indent=2, ensure_ascii=False))
            return 0
        if cmd == "publish?" and len(args) in (1, 2):
            return 0 if may_publish(args[0], args[1] if len(args) == 2 else None) else 1
        if cmd == "highest" and not args:
            top = highest(sys.stdin)
            if top:
                print(top)
            return 0
    except Refused as e:
        print(f"update-manifest: {e}", file=sys.stderr)
        return 2
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
