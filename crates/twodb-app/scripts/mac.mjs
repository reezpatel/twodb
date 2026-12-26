// Builds an app for this Mac, in its folder: pnpm mac [options of `tauri build`]
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const app = process.cwd();
const get = (program, ...args) => execFileSync(program, args, { encoding: "utf8" }).trim();
const target = /^host: (.*)$/m.exec(get("rustc", "-vV"))[1];
if (!target.endsWith("apple-darwin")) throw new Error("This has to run on a Mac.");
const { productName } = JSON.parse(readFileSync(join(app, "src-tauri/tauri.conf.json"), "utf8"));
// A Rust from Nix would link libraries that are only on this machine. Those of the system come first.
const env = {
  ...process.env,
  CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? join(app, "src-tauri/target"),
  RUSTFLAGS: `${process.env.RUSTFLAGS ?? ""} -L native=${get("/usr/bin/xcrun", "--show-sdk-path")}/usr/lib`.trim(),
};
const run = (program, ...args) => execFileSync(program, args, { cwd: app, env, stdio: "inherit" });

run("pnpm", "tauri", "build", "--target", target, ...process.argv.slice(2), "--", "--locked");
const made = join(env.CARGO_TARGET_DIR, target, "release/bundle/macos", `${productName}.app`);
for (const n of readdirSync(join(made, "Contents/MacOS"))) {
  const others = get("/usr/bin/otool", "-L", join(made, "Contents/MacOS", n)).split("\n").slice(1).map((l) => l.trim()).filter((l) => !/^(\/usr\/lib\/|\/System\/)/.test(l));
  if (others.length) throw new Error(`${n} would not run on another Mac:\n${others.join("\n")}`);
}
run("/usr/bin/codesign", "--verify", "--deep", "--strict", made);
console.log(made);
