import * as fs from "node:fs/promises";
import * as path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import type { ConsoleConfig } from "../config.js";

export interface SandboxLaunch {
  entry: string;
  root: string;
  dataDir: string;
  tempDir: string;
  socketPath: string;
  hostSocketPath: string;
  runtimeFile: string;
}

const executable = async (name: string): Promise<string> => {
  for (const candidate of [path.join("/run/current-system/sw/bin", name), path.join("/usr/bin", name), path.join("/bin", name)]) {
    if (
      await fs
        .access(candidate)
        .then(() => true)
        .catch(() => false)
    )
      return candidate;
  }
  throw new Error(`External plugin sandbox requires ${name}`);
};

export async function spawnPlugin(launch: SandboxLaunch, config: ConsoleConfig, external: boolean): Promise<ChildProcess> {
  const environment = {
    PATH: process.env.PATH ?? "",
    HOME: launch.dataDir,
    TMPDIR: launch.tempDir,
    TWODB_PLUGIN_BOOTSTRAP_FILE: launch.runtimeFile,
    NODE_ENV: "production",
  };
  if (!external)
    return spawn(process.execPath, [`--max-old-space-size=${config.plugins.memoryMb}`, launch.entry], {
      cwd: launch.root,
      env: environment,
      stdio: ["ignore", "inherit", "inherit"],
    });
  if (!config.plugins.sandboxExternal) throw new Error("External plugin refused: PLUGIN_SANDBOX_EXTERNAL must not be disabled");
  if (process.platform !== "linux") throw new Error("External plugins require Linux namespaces; no unsandboxed fallback is allowed");
  const [unshare, prlimit, bash] = await Promise.all([executable("unshare"), executable("prlimit"), executable("bash")]);
  const entry = path.relative(launch.root, launch.entry);
  if (entry.startsWith("..") || path.isAbsolute(entry)) throw new Error("Sandbox entry escapes artifact");
  const originalBootstrap = JSON.parse(await fs.readFile(launch.runtimeFile, "utf8"));
  const sandboxBootstrap = {
    ...originalBootstrap,
    socketPath: `/run/plugin/${path.basename(launch.socketPath)}`,
    hostSocketPath: `/run/host/${path.basename(launch.hostSocketPath)}`,
    dataDir: "/data",
    tempDir: "/tmp",
  };
  const bootstrapCopy = path.join(config.consoleDir, "sandbox-bootstrap", `${path.basename(launch.root)}.json`);
  await fs.mkdir(path.dirname(bootstrapCopy), { recursive: true, mode: 0o700 });
  await fs.writeFile(bootstrapCopy, JSON.stringify(sandboxBootstrap), { mode: 0o600 });
  const script = `
set -euo pipefail
MOUNT=${JSON.stringify(await executable("mount"))}
NEWROOT=/tmp/twodb-root
"$MOUNT" --make-rprivate /
mkdir -p "$NEWROOT"
"$MOUNT" -t tmpfs -o size=64m,mode=755 tmpfs "$NEWROOT"
bind_ro() { mkdir -p "$NEWROOT$2"; "$MOUNT" --rbind "$1" "$NEWROOT$2"; "$MOUNT" -o remount,bind,ro "$NEWROOT$2"; }
bind_file_ro() { mkdir -p "$NEWROOT$(dirname "$2")"; : > "$NEWROOT$2"; "$MOUNT" --bind "$1" "$NEWROOT$2"; "$MOUNT" -o remount,bind,ro "$NEWROOT$2"; }
bind_rw() { mkdir -p "$NEWROOT$2"; "$MOUNT" --bind "$1" "$NEWROOT$2"; }
bind_ro "$ROOT" /plugin
bind_rw "$DATA" /data
bind_rw "$TMP" /tmp
bind_rw "$SOCKET_DIR" /run/plugin
bind_rw "$HOST_SOCKET_DIR" /run/host
bind_file_ro "$BOOTSTRAP" /run/bootstrap.json
for directory in /usr /lib /lib64 /bin /sbin /nix; do if [ -e "$directory" ]; then bind_ro "$directory" "$directory"; fi; done
for file in /etc/resolv.conf /etc/hosts /etc/ssl /etc/passwd; do if [ -d "$file" ]; then bind_ro "$file" "$file"; elif [ -f "$file" ]; then bind_file_ro "$file" "$file"; fi; done
mkdir -p "$NEWROOT/proc"
"$MOUNT" -t proc proc "$NEWROOT/proc"
cd "$NEWROOT/plugin"
export TWODB_PLUGIN_BOOTSTRAP_FILE=/run/bootstrap.json
export HOME=/data
export TMPDIR=/tmp
export NODE_ENV=production
export PATH=/usr/bin:/bin
exec ${JSON.stringify(await executable("chroot"))} "$NEWROOT" ${JSON.stringify(process.execPath)} --max-old-space-size=${config.plugins.memoryMb} ${JSON.stringify(`/plugin/${entry}`)}
`;
  return spawn(
    unshare,
    [
      "--user",
      "--map-root-user",
      "--mount",
      "--net",
      "--pid",
      "--fork",
      "--mount-proc",
      prlimit,
      `--cpu=${config.plugins.cpuSeconds}`,
      `--nproc=${config.plugins.maxProcesses}`,
      `--nofile=${config.plugins.maxOpenFiles}`,
      bash,
      "-c",
      script,
    ],
    {
      env: {
        PATH: "/run/current-system/sw/bin:/usr/bin:/bin",
        ROOT: launch.root,
        DATA: launch.dataDir,
        TMP: launch.tempDir,
        SOCKET_DIR: path.dirname(launch.socketPath),
        HOST_SOCKET_DIR: path.dirname(launch.hostSocketPath),
        BOOTSTRAP: bootstrapCopy,
      },
      stdio: ["ignore", "inherit", "inherit"],
    },
  );
}
