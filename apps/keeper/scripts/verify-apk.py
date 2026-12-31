#!/usr/bin/env python3
"""Fail if a Keeper APK is not the expected native Tauri/Android application."""
import argparse
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path

PACKAGE = "io.twodb.keeper"
LIBRARY = "lib/arm64-v8a/libkeeper_app.so"
EXPORTS = {
    "Java_io_twodb_keeper_NativeIntake_nativeBegin",
    "Java_io_twodb_keeper_NativeIntake_requestReadiness",
}


class Node:
    def __init__(self, tag, attributes):
        self.tag, self.attributes, self.children = tag, attributes, []


def decode(value):
    if value.startswith("(type "):
        value = value.split(")", 1)[1]
    if value == "0xffffffff":
        return "true"
    if value == "0x0":
        return "false"
    if value.startswith("0x"):
        return str(int(value, 16))
    return value


ATTRIBUTE = re.compile(r"^\s*A: (?:[\w.-]+:)?([\w-]+)(?:\([^)]*\))?=(.*?)(?: \(Raw: \"(.*)\"\))?$")


def manifest(aapt, apk):
    """Read the merged manifest, not the source or an unmerged library manifest."""
    text = subprocess.run(
        [str(aapt), "dump", "--values", "xmltree", str(apk), "AndroidManifest.xml"],
        check=True, capture_output=True, text=True,
    ).stdout
    root, stack = Node("root", {}), []
    for line in text.splitlines():
        match = re.match(r"^(\s*)E: ([\w-]+)", line)
        if match:
            node = Node(match[2], {})
            while stack and stack[-1][0] >= len(match[1]):
                stack.pop()
            (stack[-1][1] if stack else root).children.append(node)
            stack.append((len(match[1]), node))
            continue
        match = ATTRIBUTE.match(line)
        if match and stack:
            value = match[3] if match[3] is not None else match[2]
            stack[-1][1].attributes[match[1]] = decode(value.strip().strip('"'))
    return root


def children(node, tag):
    return [child for child in node.children if child.tag == tag]


def named(nodes, name):
    return [node for node in nodes if node.attributes.get("name") == name]


def route(activity, action, scheme=None, host=None):
    for group in children(activity, "intent-filter"):
        if action not in [a.attributes.get("name") for a in children(group, "action")]:
            continue
        routes = children(group, "data")
        if not scheme or any(
            route.attributes.get("scheme") == scheme and route.attributes.get("host") == host
            for route in routes
        ):
            return True
    return False


def verify_quick_settings_tile(application):
    """The release must retain the one-shot, system-bound screenshot action."""
    services = children(application, "service")
    tiles = named(services, f"{PACKAGE}.ScreenshotTileService")
    assert len(tiles) == 1, "The Pin screenshot Quick Settings tile is missing"
    tile = tiles[0]
    assert tile.attributes.get("permission") == "android.permission.BIND_QUICK_SETTINGS_TILE", (
        "Quick Settings must bind the screenshot tile"
    )
    assert tile.attributes.get("exported") == "true", "SystemUI must be able to bind the screenshot tile"
    assert tile.attributes.get("icon"), "The screenshot tile needs an icon"
    assert tile.attributes.get("label"), "The screenshot tile needs a label"
    assert route(tile, "android.service.quicksettings.action.QS_TILE"), "The QS_TILE action is missing"
    metadata = {item.attributes.get("name") for item in children(tile, "meta-data")}
    assert "android.service.quicksettings.TOGGLEABLE_TILE" not in metadata, (
        "Screenshot capture is a one-shot action, not a toggle"
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("apk", type=Path)
    parser.add_argument("--aapt", type=Path, required=True)
    parser.add_argument("--nm", type=Path, required=True)
    parser.add_argument("--version", required=True)
    args = parser.parse_args()
    apk = args.apk.resolve()
    with zipfile.ZipFile(apk) as archive:
        names = archive.namelist()
        libraries = [name for name in names if name.startswith("lib/")]
        assert libraries == [LIBRARY], f"Expected only the ARM64 Tauri library, got {libraries}"
        forbidden = [name for name in names if "flutter" in name.lower() or name.endswith(".dart")]
        assert not forbidden, f"Flutter is not part of Keeper: {forbidden}"
        with tempfile.TemporaryDirectory(prefix="keeper-apk-") as folder:
            archive.extract(LIBRARY, folder)
            exports = subprocess.run(
                [str(args.nm), "-D", "--defined-only", str(Path(folder) / LIBRARY)],
                check=True, capture_output=True, text=True,
            ).stdout
            missing = EXPORTS - set(re.findall(r"\b(Java_io_twodb_keeper_NativeIntake_\w+)$", exports, re.M))
            assert not missing, f"The private native intake bridge is incomplete: {sorted(missing)}"

    tree = manifest(args.aapt, apk)
    manifests = children(tree, "manifest")
    assert len(manifests) == 1, "The APK must contain one Android manifest"
    root = manifests[0]
    assert root.attributes.get("package") == PACKAGE, "Wrong Android package"
    assert root.attributes.get("versionName") == args.version, "APK version does not match the release tag"
    sdk = children(root, "uses-sdk")
    assert len(sdk) == 1 and sdk[0].attributes.get("minSdkVersion") == "24"
    assert sdk[0].attributes.get("targetSdkVersion") == "37"
    permissions = {p.attributes.get("name") for p in children(root, "uses-permission")}
    assert "android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION" in permissions
    assert not any("ACCESSIBILITY" in (p or "").upper() for p in permissions)
    applications = children(root, "application")
    assert len(applications) == 1, "The APK must contain one application"
    application = applications[0]
    assert not children(application, "uses-library") or not any(
        "flutter" in (lib.attributes.get("name") or "").lower()
        for lib in children(application, "uses-library")
    ), "The application must not load Flutter"
    def assert_no_accessibility(node):
        assert not any("accessibility" in value.lower() for value in node.attributes.values()), "Keeper must not declare Accessibility"
        for child in node.children:
            assert_no_accessibility(child)
    assert_no_accessibility(application)
    activities = children(application, "activity")
    services = children(application, "service")
    capture = named(activities, f"{PACKAGE}.CaptureActivity")
    share = named(activities, f"{PACKAGE}.ShareActivity")
    projection = named(services, f"{PACKAGE}.CaptureService")
    assert len(capture) == len(share) == len(projection) == 1, "Capture/share components are missing"
    assert route(capture[0], "android.intent.action.VIEW", "keeper", "capture"), "Capture route is missing"
    assert route(share[0], "android.intent.action.SEND"), "Single-file Share is missing"
    assert route(share[0], "android.intent.action.SEND_MULTIPLE"), "Multiple-file Share is missing"
    assert projection[0].attributes.get("foregroundServiceType") == "32", "MediaProjection foreground service is required"
    assert projection[0].attributes.get("exported") == "false", "CaptureService must remain private"
    verify_quick_settings_tile(application)
    assert not any(
        "accessibility" in str(value).lower()
        for component in [*activities, *services, *children(application, "receiver")]
        for value in component.attributes.values()
    ), "Keeper must not declare an Accessibility component"
    print(f"Keeper {args.version}: signed/unsigned APK structure verified; native ARM64 Tauri, Share and MediaProjection; no Flutter or Accessibility.")


if __name__ == "__main__":
    main()
