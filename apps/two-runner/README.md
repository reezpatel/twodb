# two-runner

The machine-side agent for **Dispatch**: it dials the TwoDB gateway over one outbound WebSocket and runs commands, detached
jobs, terminals, HTTP/WebSocket proxies and optional AI pipelines for your workspace. Nothing needs to listen on the node.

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

Every option also has an environment variable: `TWO_RUNNER_GATEWAY`, `_NAME`, `_ENROLL`, `_ENROLL_FILE`, `_KEY`, `_KEY_FILE`
and `_STATE`. Prefer the `*_FILE` forms so secrets stay out of process listings and the Nix store.
Other flags: `--name` (default hostname), `--pipelines`, `--pipelines-dir`, `--state` (default `~/.two-runner`), `--version`.

## Per-Space browsers

With `--browsers`, each selected TwoDB Space gets a persistent Chromium-compatible browser and Browser MCP daemon. The loopback instance API exposes typed MCP metadata at `GET /mcp/tools` and invokes a named tool with `POST /mcp/call` (`{"name":"browser_goto","arguments":{"url":"https://example.com"}}`). Toolkit turns these into `<instance>_browser_*` agent tools; the aggregate free-form `browser` command is not part of that API. Linux includes an Xvfb/openbox desktop and loopback-only noVNC takeover; macOS uses the logged-in GUI session.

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
  # user = "me"; extraGroups = [ "docker" ]; extraPackages = [ pkgs.nodejs ];
  # after = [ "netbird-default.service" ];                # start after the NetBird client
};
```

The token/key **file path** is the only thing in your config — the secret never enters the Nix store. On NixOS the service reads it
through systemd `LoadCredential`, so a root-only agenix/sops file works for the unprivileged `two-runner` user.
Commands Dispatch runs execute as `services.two-runner.user` (default: a dedicated unprivileged user) — choose it deliberately.

### AI pipelines

Set `pipelines.enable = true;` in the NixOS module or pass `--pipelines` to expose the bundled AI pipelines to Dispatch and Toolkit. The state directory holds the extracted pipelines, their Python environments and the runner key; no KVM, guest images or VM-specific host setup is required.

Just the binary: `nix run github:reezpatel/twodb#two-runner -- --help`.

## Build

```
go build -o two-runner .            # or: nix build .#two-runner
go build -ldflags "-X main.version=1.2.3" ...
```

When `go.mod`/`go.sum` change, update `vendorHash` in `flake.nix` (set it to `lib.fakeHash`, run `nix build .#two-runner`, paste the printed hash).
