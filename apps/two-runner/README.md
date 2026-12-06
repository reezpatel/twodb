# two-runner

The machine-side agent for **Dispatch**: it dials the TwoDB gateway over one outbound WebSocket and runs commands, detached
jobs and (optionally) Firecracker microvms for your workspace. Nothing needs to listen on the node.

```
two-runner --gateway http://slayer.lan.nb:6400 --enroll-file /run/secrets/twodb-enroll --name build-box
```

## Connecting

`--gateway` is any address that reaches the TwoDB gateway (the console host). That can be a **private NetBird name or IP** —
the gateway does not have to be public. Use `https://` when it is.

|                                                     |                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Enrollment token** (`--enroll` / `--enroll-file`) | Create one in Dispatch → Enrollment tokens. One token enrolls any number of machines. It is used **only while the machine has no runner key**: the first connect mints a per-runner key, saved in `<state>/runner.key`; restarts reuse it, so a token left in your config never creates duplicates. If the runner is deleted in Dispatch, the stale key is rejected and the machine enrolls again by itself. |
| **Runner key** (`--key` / `--key-file`)             | A single runner created with "Add runner" in Dispatch. Always used, nothing is persisted.                                                                                                                                                                                                                                                                                                                    |

Every option also has an environment variable: `TWO_RUNNER_GATEWAY`, `_NAME`, `_ENROLL`, `_ENROLL_FILE`, `_KEY`, `_KEY_FILE`,
`_STATE`, `_MICROVM=true`. Prefer the `*_FILE` forms so secrets stay out of process listings and the Nix store.
Other flags: `--name` (default hostname), `--microvm` (needs `/dev/kvm` + `firecracker`), `--vm-net` (guest internet via NAT'd tap — Linux,
needs `CAP_NET_ADMIN` + `/dev/net/tun` + `ip`/`iptables`), `--state` (default `~/.two-runner`), `--version`.

## Nix / NixOS

```nix
# flake.nix
inputs.twodb.url = "github:reezpatel/twodb";

# NixOS (nix-darwin: inputs.twodb.darwinModules.two-runner)
imports = [ inputs.twodb.nixosModules.two-runner ];
services.two-runner = {
  enable = true;
  gateway = "http://slayer.lan.nb:6400";                  # NetBird name or IP of the gateway
  name = "build-box";                                     # default: networking.hostName
  enrollTokenFile = config.age.secrets.twodb-enroll.path; # or keyFile = ... for a per-runner key
  # microvm = true;                                       # adds the kvm group + firecracker
  # user = "me"; extraGroups = [ "docker" ]; extraPackages = [ pkgs.nodejs ];
  # after = [ "netbird-default.service" ];                # start after the NetBird client
};
```

The token/key **file path** is the only thing in your config — the secret never enters the Nix store. On NixOS the service reads it
through systemd `LoadCredential`, so a root-only agenix/sops file works for the unprivileged `two-runner` user.
Commands Dispatch runs execute as `services.two-runner.user` (default: a dedicated unprivileged user) — choose it deliberately.

### Microvms (NixOS / Linux only)

`microvm = true;` (or `microvm.enable = true;`) hosts Firecracker microvms. The guest assets are built by Nix — nothing to download or
build by hand: `packages.two-vm-kernel` (Firecracker's CI kernel 6.1), `packages.two-vm-rootfs` (busybox + the agent, 2 GiB ext4) and
`packages.two-vm-agent` (static). The module adds the runner user to `kvm`, and sets `TWO_RUNNER_FC_BIN/KERNEL/ROOTFS`. Override
`microvm.kernel`, `microvm.rootfs` or `microvm.firecracker` to use your own. The machine needs `/dev/kvm` (bare metal, or nested virtualization).
macOS runners have no such option: they run commands, jobs and terminals only.

**Guest internet** is on by default (`microvm.network = true;`, or `--vm-net` / `TWO_RUNNER_VM_NET=true` outside Nix): the runner gives each VM a
tap (`fc-vm<n>`) and masquerades onto the host's default route, so the guest gets **outbound-only** internet. Each VM is a point-to-point /30
(`172.16.<n+1>.1/30`, host `.1`, guest `.2` via udhcpc) capped at 100 Mbps by a Firecracker rate limiter; the guest rootfs ships a static `curl`
and a CA bundle, so HTTPS works out of the box. Nothing is reachable inbound, and the guest can't reach the host's own services (no bridge) — but
it CAN reach anything the host routes to, including your LAN. Set `microvm.network = false;` to keep VMs vsock-only (no network device at all).
Host requirements: `CAP_NET_ADMIN` (the module grants it), `/dev/net/tun` (the module creates it when missing), `ip` + `iptables` on PATH (added
by the module), and `net.ipv4.ip_forward` (the module enables it).

Outside Nix: `TWO_RUNNER_FC_BIN` (or `firecracker` on `$PATH`, or `<state>/firecracker`), `TWO_RUNNER_KERNEL`, `TWO_RUNNER_ROOTFS`
(see `apps/dispatch/scripts/build-rootfs.sh`).

Just the binary: `nix run github:reezpatel/twodb#two-runner -- --help`.

## Build

```
go build -o two-runner .            # or: nix build .#two-runner
go build -ldflags "-X main.version=1.2.3" ...
```

When `go.mod`/`go.sum` change, update `vendorHash` in `flake.nix` (set it to `lib.fakeHash`, run `nix build .#two-runner`, paste the printed hash).
