#!/usr/bin/env python3
"""Unpack Engage's age-decrypted signing archive into a private CI directory.

No values are printed. The output is GitHub's environment file, with the names
expected by app/build.gradle.kts. This script never has the age identity.
"""
from pathlib import Path, PurePosixPath
import os
import sys
import tarfile


def value(line: str) -> tuple[str, str] | None:
    line = line.strip()
    if not line or line[0] in "#!":
        return None
    escaped = False
    for i, c in enumerate(line):
        if not escaped and c in "=:":
            return line[:i].strip(), line[i + 1:].strip()
        escaped = c == "\\" and not escaped
    return None


def main() -> None:
    archive, folder, env = map(Path, sys.argv[1:4])
    with tarfile.open(archive) as tar:
        members = tar.getmembers()
        for m in members:
            p = PurePosixPath(m.name)
            if p.is_absolute() or ".." in p.parts or m.issym() or m.islnk() or not (m.isfile() or m.isdir()):
                raise SystemExit(f"Unsafe path in the signing archive: {m.name}")
        tar.extractall(folder, members=members, filter="data")
    properties = {}
    for line in (folder / "keystore.properties").read_text().splitlines():
        found = value(line)
        if found:
            properties[found[0]] = found[1]
    names = {"storeFile": "ENGAGE_KEYSTORE", "storePassword": "ENGAGE_KEYSTORE_PASSWORD", "keyAlias": "ENGAGE_KEY_ALIAS", "keyPassword": "ENGAGE_KEY_PASSWORD"}
    missing = set(names) - properties.keys()
    if missing:
        raise SystemExit(f"The signing archive has no {', '.join(sorted(missing))}")
    key = Path(properties["storeFile"])
    if key.is_absolute() or ".." in key.parts:
        raise SystemExit("storeFile must stay in the private signing directory")
    key = folder / key
    if not key.is_file():
        raise SystemExit("The signing archive has no keystore")
    properties["storeFile"] = str(key)
    with env.open("a") as out:
        for old, new in names.items():
            secret = properties[old]
            if "\n" in secret or "\r" in secret:
                raise SystemExit(f"{old} must be a single line")
            out.write(f"{new}={secret}\n")


if __name__ == "__main__":
    main()

