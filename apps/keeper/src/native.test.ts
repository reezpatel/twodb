import { transformWithOxc } from "vite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

void test("native attachment rows are not acknowledged before bytes are durable", async () => {
  const folder = await mkdtemp(join(tmpdir(), "keeper-native-test-"));
  try {
    const source = fileURLToPath(new URL("./native.ts", import.meta.url));
    const compiled = await transformWithOxc(await readFile(source, "utf8"), source, { lang: "ts", jsx: { runtime: "automatic" } });
    const local = (path: string) => pathToFileURL(fileURLToPath(new URL(path, new URL("../../../", import.meta.url)))).href;
    const rewritten = compiled.code
      .replace('from "@twodb/app-kit/lib"', `from ${JSON.stringify(local("webapp/app-kit/src/lib/index.ts"))}`)
      .replace('from "@twodb/app-kit/native/host"', `from ${JSON.stringify(local("webapp/app-kit/src/native/host.ts"))}`)
      .replace('from "@twodb/app-kit/native"', `from ${JSON.stringify(local("webapp/app-kit/src/native/bridge.ts"))}`)
      .replace('from "./areas.ts"', `from ${JSON.stringify(local("apps/keeper/src/areas.ts"))}`);
    const output = join(folder, "native.mjs");
    await writeFile(output, rewritten);
    const { keeperHost } = await import(pathToFileURL(output).href);
    const attachment = { attachment: { id: "a", board_id: "b", pin_id: "p", file: "f", name: "a.txt", kind: "text/plain", size: 5, added_by: "u", created_at: 1, place: "a0" } };
    const sent: { method: string; params: unknown; file: Blob }[] = [];
    const host = keeperHost("home", [], { onSaved() {}, onProblem() {} }, async (_home, method, params, file) => { sent.push({ method, params, file }); });
    await host.call("keeper.pin.attachment.add", attachment);
    const link = { url: `new:${encodeURIComponent(JSON.stringify({ table: "keeper__pin_attachment", key: ["a"], file: "f", size: 5, kind: "text/plain" }))}`, headers: [] };
    const file = new Blob(["hello"], { type: "text/plain" });
    let progress = 0;
    await host.sendFile(link, file, (part: number) => { progress = part; });
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.method, "keeper.pin.attachment.add");
    assert.deepEqual(sent[0]?.params, attachment);
    assert.equal(await sent[0]?.file.text(), "hello");
    assert.equal(progress, 1);
    await assert.rejects(() => host.sendFile(link, file, () => {}), /no longer being added/);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

void test("Android capture always asks MediaProjection before saving", async () => {
  const base = fileURLToPath(new URL("../src-tauri/gen/android/app/src/main/", import.meta.url));
  const [host, activity, manifest] = await Promise.all([
    readFile(join(base, "java/io/twodb/keeper/NativeIntake.kt"), "utf8"),
    readFile(join(base, "java/io/twodb/keeper/CaptureActivity.kt"), "utf8"),
    readFile(join(base, "AndroidManifest.xml"), "utf8"),
  ]);
  const command = host.slice(host.indexOf("@Command fun capture"), host.indexOf("companion object"));
  assert.match(command, /CaptureActivity::class\.java/);
  assert.doesNotMatch(command, /nativeBegin|Incoming\.put|begin\(/);
  assert.match(activity, /createScreenCaptureIntent\(\)/);
  assert.match(activity, /resultCode != RESULT_OK[\s\S]{0,90}Screenshot permission was not granted/);
  assert.match(activity, /NativeIntake\.begin\(/);
  assert.doesNotMatch(manifest, /BIND_ACCESSIBILITY_SERVICE|android\.accessibilityservice|openAccessibility/);
});

void test("cold Share is transparent, saves in the background, and always completes", async () => {
  const base = fileURLToPath(new URL("../src-tauri/gen/android/app/src/main/java/io/twodb/keeper/", import.meta.url));
  const [main, bootstrap, share, intake, native, proguard] = await Promise.all([
    ...["MainActivity.kt", "NativeBootstrap.kt", "ShareActivity.kt", "NativeIntake.kt"].map((file) => readFile(join(base, file), "utf8")),
    readFile(fileURLToPath(new URL("../src-tauri/src/native.rs", import.meta.url)), "utf8"),
    readFile(fileURLToPath(new URL("../src-tauri/gen/android/app/proguard-rules.pro", import.meta.url)), "utf8"),
  ]);
  assert.doesNotMatch(main, /moveTaskToBack/);
  assert.match(main, /if \(NativeBootstrap\.headless\(intent\)\) setTheme\(R\.style\.Theme_keeper_app_Translucent\)/);
  assert.match(main, /NativeBootstrap\.attach\(this, intent\)[\s\S]{0,80}super\.onCreate/);
  assert.match(bootstrap, /FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS/);
  const completion = bootstrap.slice(bootstrap.indexOf("fun complete"));
  assert.match(completion, /if \(reuse\) activity\.moveTaskToBack\(true\) else activity\.finish\(\)/);
  assert.match(intake, /NativeBootstrap\.complete\(ok\)/);
  assert.match(intake, /catch \(e: Exception\)[\s\S]{0,300}NativeBootstrap\.complete\(false\)/);
  assert.match(share, /val request = request \?: Incoming\.fromShare\(this, intent\)/);
  assert.match(native, /native_destination_with_name/);
  assert.match(native, /format!\("Save to \{board_name\} board"\)/);
  assert.match(proguard, /-keepclassmembers class io\.twodb\.keeper\.NativeIntake \{\s*public static \*;\s*\}/);
});

void test("the Quick Settings tile closes the shade before consented capture", async () => {
  const base = fileURLToPath(new URL("../src-tauri/gen/android/app/src/main/", import.meta.url));
  const [tile, manifest] = await Promise.all([
    readFile(join(base, "java/io/twodb/keeper/ScreenshotTileService.kt"), "utf8"),
    readFile(join(base, "AndroidManifest.xml"), "utf8"),
  ]);
  assert.match(tile, /class ScreenshotTileService : TileService\(\)/);
  assert.match(tile, /Intent\(this, CaptureActivity::class\.java\)/);
  assert.match(tile, /keeper:\/\/capture/);
  assert.match(tile, /PendingIntent\.FLAG_IMMUTABLE/);
  assert.match(tile, /startActivityAndCollapse\(/);
  const service = manifest.match(/<service\s+android:name="\.ScreenshotTileService"[\s\S]*?<\/service>/)?.[0] ?? "";
  assert.match(service, /android:permission="android\.permission\.BIND_QUICK_SETTINGS_TILE"/);
  assert.match(service, /android\.service\.quicksettings\.action\.QS_TILE/);
  assert.doesNotMatch(service, /TOGGLEABLE_TILE/);
  assert.match(tile, /Tile\.STATE_INACTIVE/);
  assert.doesNotMatch(tile, /STATE_ACTIVE|KeeperTile/);
});
