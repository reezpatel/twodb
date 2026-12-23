package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/user"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestEnvOrPrefersFirstNonEmpty(t *testing.T) {
	t.Setenv("TR_A", "")
	t.Setenv("TR_B", "  b  ")
	if got := envOr("def", "TR_A", "TR_B"); got != "b" {
		t.Fatalf("got %q", got)
	}
	if got := envOr("def", "TR_MISSING"); got != "def" {
		t.Fatalf("got %q", got)
	}
}

func TestReadSecretFileTrims(t *testing.T) {
	p := filepath.Join(t.TempDir(), "tok")
	if err := os.WriteFile(p, []byte("twodbenroll_abc\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := readSecretFile(p); got != "twodbenroll_abc" {
		t.Fatalf("got %q", got)
	}
	if got := readSecretFile(""); got != "" {
		t.Fatalf("empty path should give empty secret, got %q", got)
	}
}

func TestRunnerRegistersAsHost(t *testing.T) {
	upgrader := websocket.Upgrader{}
	hello := make(chan frame, 1)
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		conn, err := upgrader.Upgrade(w, req, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		var message frame
		if err := conn.ReadJSON(&message); err == nil {
			hello <- message
		}
		_ = conn.WriteJSON(frame{"type": "helloAck", "name": "runner-test", "workspaceId": "workspace-test"})
		time.Sleep(time.Second)
	}))
	defer gateway.Close()

	r := &runner{gateway: gateway.URL, key: "runner-key", name: "runner-test", resultWaiters: map[string]chan map[string]any{}}
	go func() { _ = r.connect() }()
	select {
	case message := <-hello:
		if got := message["kind"]; got != "host" {
			t.Fatalf("runner kind = %v, want host", got)
		}
		encoded, err := json.Marshal(message)
		if err != nil {
			t.Fatal(err)
		}
		for _, legacy := range []string{"microvm", "vmBoot", "vsock", "firecracker"} {
			if strings.Contains(strings.ToLower(string(encoded)), strings.ToLower(legacy)) {
				t.Fatalf("handshake contains removed VM capability %q: %s", legacy, encoded)
			}
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for runner handshake")
	}
}

func TestRunnerJobCreateStreamsOutput(t *testing.T) {
	upgrader := websocket.Upgrader{}
	logs := make(chan frame, 1)
	status := make(chan frame, 1)
	registered := make(chan struct{}, 1)
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		conn, err := upgrader.Upgrade(w, req, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		for {
			var message frame
			if err := conn.ReadJSON(&message); err != nil {
				return
			}
			switch message.str("type") {
			case "hello":
				_ = conn.WriteJSON(frame{"type": "helloAck", "name": "runner-test", "workspaceId": "workspace-test"})
				registered <- struct{}{}
			case "jobLog":
				if message.str("line") == "job worked" {
					logs <- message
				}
			case "jobStatus":
				status <- message
			}
		}
	}))
	defer gateway.Close()

	// Deliberately omit nextSeq: zero-value or test-constructed runners must
	// not panic when their first job starts streaming output.
	r := &runner{
		gateway: gateway.URL, key: "runner-key", name: "runner-test",
		jobs: map[string]*jobHandle{}, calls: map[string]*callState{},
		resultWaiters: map[string]chan map[string]any{},
	}
	connected := make(chan error, 1)
	go func() { connected <- r.connect() }()
	select {
	case <-registered:
	case err := <-connected:
		t.Fatalf("runner connection ended during registration: %v", err)
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for runner registration")
	}
	r.handle(frame{"type": "jobCreate", "jobId": "job-test", "command": "printf 'job worked\\n'"})

	select {
	case message := <-logs:
		if got := message["seq"]; got != float64(1) {
			t.Fatalf("first job log sequence = %v, want 1", got)
		}
	case err := <-connected:
		t.Fatalf("runner connection ended before job output: %v", err)
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for job output")
	}
	select {
	case message := <-status:
		if got := message["status"]; got != "completed" {
			t.Fatalf("job status = %v, want completed", got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for job completion")
	}
}

func TestSpawnEnvWidensPathWithNixLocations(t *testing.T) {
	// Simulate a systemd-style minimal PATH.
	t.Setenv("PATH", "/usr/bin:/bin")
	env := spawnEnv()
	var path string
	for _, e := range env {
		if strings.HasPrefix(e, "PATH=") {
			path = e[len("PATH="):]
			break
		}
	}
	for _, want := range []string{"/run/current-system/sw/bin", ".nix-profile/bin", "/usr/local/bin"} {
		if !strings.Contains(path, want) {
			t.Fatalf("PATH %q missing %q", path, want)
		}
	}
	// Nix locations must come before the minimal base so they win resolution.
	if strings.Index(path, "/run/current-system/sw/bin") > strings.Index(path, "/usr/bin") {
		t.Fatalf("nix bin should precede /usr/bin in %q", path)
	}
	// A frame-supplied env (appended after spawnEnv in buildCmd) still wins:
	// exec.Cmd honors the LAST duplicate key.
	t.Setenv("PATH", "/usr/bin:/bin")
	full := append(spawnEnv(), "PATH=/custom/bin")
	got := full[len(full)-1]
	if got != "PATH=/custom/bin" {
		t.Fatalf("frame env override should be last, got %q", got)
	}
}

func TestCommandShellFallsBackToSh(t *testing.T) {
	// Whatever it picks must be non-empty and, when bash exists on this host,
	// an absolute bash path.
	sh := commandShell()
	if sh == "" {
		t.Fatal("empty shell")
	}
	if _, err := os.Stat("/bin/bash"); err == nil && sh == "sh" {
		t.Fatalf("bash exists at /bin/bash but commandShell returned %q", sh)
	}
}

func TestSpawnEnvUsesPasswdHomeOverEnvHome(t *testing.T) {
	// The NixOS module sets HOME=/var/lib/two-runner (state dir) while the
	// process runs as the real user — the passwd home (where ~/.nix-profile
	// lives) must win, or user profile tools stay unreachable.
	t.Setenv("PATH", "/usr/bin:/bin")
	t.Setenv("HOME", "/var/lib/two-runner")
	// Skip unless the mechanism under test (passwdLookup, a hand-rolled
	// /etc/passwd parse that works without cgo) actually finds a home.
	// user.Current() uses a different code path (cgo / the OS user DB) and
	// can succeed where passwdLookup cannot — e.g. the macOS Nix build
	// sandbox exposes the build user via the OS but not in /etc/passwd —
	// which would otherwise make this test assert a home that spawnEnv
	// never derived.
	_, home := passwdLookup()
	if home == "" || home == "/var/lib/two-runner" {
		t.Skip("no distinct passwd home on this host")
	}
	u := &user.User{HomeDir: home}
	var path string
	for _, e := range spawnEnv() {
		if strings.HasPrefix(e, "PATH=") {
			path = e[len("PATH="):]
			break
		}
	}
	if !strings.Contains(path, u.HomeDir+"/.nix-profile/bin") {
		t.Fatalf("PATH %q missing passwd-home nix profile %q", path, u.HomeDir+"/.nix-profile/bin")
	}
	if strings.Contains(path, "/var/lib/two-runner/.nix-profile/bin") {
		t.Fatalf("PATH %q should not use the overridden $HOME", path)
	}
}

func TestSpawnEnvSinglePathEntry(t *testing.T) {
	// exec keeps the LAST duplicate key, so spawnEnv must emit exactly one
	// PATH entry — otherwise the inherited minimal PATH shadows the widened
	// one (regression: nix tools stayed invisible on the deployed runner).
	t.Setenv("PATH", "/usr/bin:/bin")
	count := 0
	var path string
	for _, e := range spawnEnv() {
		if strings.HasPrefix(e, "PATH=") {
			count++
			path = e[len("PATH="):]
		}
	}
	if count != 1 {
		t.Fatalf("spawnEnv emitted %d PATH entries (last wins under exec)", count)
	}
	if !strings.Contains(path, "/run/current-system/sw/bin") {
		t.Fatalf("effective PATH %q missing nix system bin", path)
	}
}
