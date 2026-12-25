// Builds the app for this Mac, with its worker: pnpm --filter @twodb/decode-app mac [options of `tauri build`]
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

const app = join(import.meta.dirname, "..");
const root = join(app, "../..");
const get = (program, ...args) => execFileSync(program, args, { encoding: "utf8" }).trim();
const target = /^host: (.*)$/m.exec(get("rustc", "-vV"))[1];
const names = ["twodb-worker", "twodb-holder", "decode-acp"];
// A Rust from Nix would link libraries that are only on this machine. Those of the system come first.
const env = {
  ...process.env,
  CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? join(root, "target"),
  RUSTFLAGS: `${process.env.RUSTFLAGS ?? ""} -L native=${get("/usr/bin/xcrun", "--show-sdk-path")}/usr/lib`.trim(),
};
const run = (program, args, cwd) => execFileSync(program, args, { cwd, env, stdio: "inherit" });

run("cargo", ["build", "--release", "--locked", "--target", target, ...names.flatMap((n) => ["-p", n])], root);
const programs = join(app, "src-tauri/programs");
mkdirSync(programs, { recursive: true });
for (const n of names) copyFileSync(join(env.CARGO_TARGET_DIR, target, "release", n), join(programs, `${n}-${target}`));
run("pnpm", ["tauri", "build", "--target", target, ...process.argv.slice(2)], app);

const made = join(env.CARGO_TARGET_DIR, target, "release/bundle/macos/Decode.app");
for (const n of readdirSync(join(made, "Contents/MacOS"))) {
  const file = join(made, "Contents/MacOS", n);
  const others = get("/usr/bin/otool", "-L", file).split("\n").slice(1).map((l) => l.trim()).filter((l) => !/^(\/usr\/lib\/|\/System\/)/.test(l));
  if (others.length) throw new Error(`${n} would not run on another Mac:\n${others.join("\n")}`);
}
run("/usr/bin/codesign", ["--verify", "--deep", "--strict", made]);
run(join(made, "Contents/MacOS/twodb-worker"), ["--version"]);
console.log(made);
