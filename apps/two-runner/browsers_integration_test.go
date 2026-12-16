//go:build integration && linux

package main

// End-to-end test of the browsers capability against a real Chromium, Xvfb, Browser MCP and the Chrome Web Store.
// Run on a host that has them:
//
//	TWO_RUNNER_IT_CHROMIUM=$(command -v chromium) go test -tags integration -run TestBrowsers -v -timeout 10m ./...
//
// It needs network access (the Web Store CRX and the npm registry) and node/npm, Xvfb, openbox, x11vnc, websockify and a noVNC dir on PATH.

import (
	"bytes"
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func itManager(t *testing.T) *browserManager {
	t.Helper()
	bin := os.Getenv("TWO_RUNNER_IT_CHROMIUM")
	if bin == "" {
		t.Skip("set TWO_RUNNER_IT_CHROMIUM to a Chromium binary")
	}
	base := 9650
	if v := os.Getenv("TWO_RUNNER_IT_PORT_BASE"); v != "" {
		if n, err := parsePortRange(v); err == nil {
			base = n.lo
		}
	}
	m := newBrowserManager(browserOptions{
		Dir:        t.TempDir(),
		Ports:      portRange{base, base + 49},
		BrowserBin: bin,
		MCPVersion: "2.5.0",
		ExtURL:     "https://clients2.google.com/service/update2/crx?response=redirect&prodversion=140.0.0.0&acceptformat=crx2,crx3&x=id%3Dbjfgambnhccakkhmkepdoekmckoijdlc%26uc",
	})
	t.Cleanup(m.shutdown)
	return m
}

func callInstance(t *testing.T, port int, name string, args map[string]any) (bool, string) {
	t.Helper()
	body, _ := json.Marshal(map[string]any{"name": name, "arguments": args})
	res, err := http.Post("http://127.0.0.1:"+itoa(port)+"/mcp/call", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var out struct {
		OK    bool   `json:"ok"`
		Text  string `json:"text"`
		Error string `json:"error"`
	}
	_ = json.NewDecoder(res.Body).Decode(&out)
	return out.OK, out.Text + out.Error
}

// converged waits until every wanted space is running (or fails the test on error / timeout).
func converged(t *testing.T, m *browserManager, want int) []BrowserInstance {
	t.Helper()
	deadline := time.Now().Add(4 * time.Minute)
	for {
		list := m.list()
		ready := 0
		for _, in := range list {
			if in.State == browserError {
				t.Fatalf("%s failed: %s", in.Space, in.Error)
			}
			if in.State == browserRunning {
				ready++
			}
		}
		if ready == want && len(list) == want {
			return list
		}
		if time.Now().After(deadline) {
			t.Fatalf("not converged to %d running instances: %+v", want, list)
		}
		time.Sleep(500 * time.Millisecond)
	}
}

func TestBrowsersEndToEnd(t *testing.T) {
	m := itManager(t)
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Minute)
	defer cancel()

	// ensure returns at once with placeholders; the work happens in the background.
	list, err := m.ensure(ctx, []string{"space_a", "space_b"})
	if err != nil {
		t.Fatalf("ensure: %v", err)
	}
	if len(list) != 2 || list[0].State != browserStarting {
		t.Fatalf("ensure should return two starting placeholders at once, got %+v", list)
	}
	list = converged(t, m, 2)
	if strings.Contains(strings.ToLower(os.Getenv("TWO_RUNNER_IT_CHROMIUM")), "helium") {
		// Verify the real profile (not only the preferences file) permits the
		// Helium extension proxy used by Chrome Web Store installs.
		raw, err := os.ReadFile(filepath.Join(m.opts.Dir, "spaces", "space_a", "profile", "Default", "Preferences"))
		if err != nil {
			t.Fatal(err)
		}
		var prefs map[string]any
		if err := json.Unmarshal(raw, &prefs); err != nil {
			t.Fatal(err)
		}
		services := prefs["helium"].(map[string]any)["services"].(map[string]any)
		for _, key := range []string{"enabled", "user_consented", "ext_proxy"} {
			if services[key] != true {
				t.Fatalf("Helium extension services preference %s = %#v", key, services[key])
			}
		}
	}
	ports := map[int]string{}
	for _, in := range list {
		if in.State != browserRunning || !in.Paired {
			t.Fatalf("%s should be running and paired with no human click: %+v", in.Space, in)
		}
		for _, p := range []int{in.CDPPort, in.DaemonPort, in.HTTPPort, in.VNCPort, in.NoVNCPort} {
			if other, dup := ports[p]; dup {
				t.Fatalf("port %d used by both %s and %s", p, other, in.Space)
			}
			ports[p] = in.Space
		}
	}

	// Drive each instance through its HTTP API.
	for _, in := range list {
		ok, text := callInstance(t, in.HTTPPort, "browser_goto", map[string]any{"url": "https://example.com"})
		if !ok || !strings.Contains(text, "Example Domain") {
			t.Fatalf("%s goto: ok=%v %q", in.Space, ok, text)
		}
	}

	// Typed MCP metadata and compound command calls work without the generic browser command tool.
	for _, in := range list {
		res, err := http.Get("http://127.0.0.1:" + itoa(in.HTTPPort) + "/mcp/tools")
		if err != nil {
			t.Fatal(err)
		}
		var listed struct {
			Tools []browserToolSpec `json:"tools"`
		}
		_ = json.NewDecoder(res.Body).Decode(&listed)
		res.Body.Close()
		if len(listed.Tools) < 20 {
			t.Fatalf("typed MCP catalog: got %d tools", len(listed.Tools))
		}
		for _, tool := range listed.Tools {
			if tool.Name == "browser" {
				t.Fatal("aggregate browser tool must not be advertised")
			}
		}
		// Browser MCP's extension currently omits example.com's h1 from the
		// accessibility tree. Read page text/title, which are supported by the
		// installed server; selector behavior is covered by serialization tests.
		if ok, text := callInstance(t, in.HTTPPort, "browser_get_text", nil); !ok || !strings.Contains(text, "documentation examples") {
			t.Fatalf("%s typed get_text: ok=%v %q", in.Space, ok, text)
		}
		if ok, text := callInstance(t, in.HTTPPort, "browser_get_title", nil); !ok || !strings.Contains(text, "Example Domain") {
			t.Fatalf("%s typed get_title: ok=%v %q", in.Space, ok, text)
		}
	}

	// The noVNC page is served for each instance.
	for _, in := range list {
		res, err := http.Get("http://127.0.0.1:" + itoa(in.NoVNCPort) + "/vnc.html")
		if err != nil || res.StatusCode != 200 {
			t.Fatalf("%s noVNC: %v %v", in.Space, err, res)
		}
		res.Body.Close()
	}

	// Isolation: one daemon per space, so each sees exactly one browser (b1) and never another space's.
	for _, in := range list {
		ok, text := callInstance(t, in.HTTPPort, "browser_profiles_list", nil)
		if !ok || !strings.Contains(text, "b1") || strings.Contains(text, "b2") {
			t.Fatalf("%s must see only its own browser: ok=%v %q", in.Space, ok, text)
		}
	}

	// Removing a space from the desired set stops it but keeps the other, on the same ports.
	before := m.saved["space_a"]
	if _, err = m.ensure(ctx, []string{"space_a"}); err != nil {
		t.Fatal(err)
	}
	list = converged(t, m, 1)
	if list[0].Space != "space_a" {
		t.Fatalf("converge to one space: %+v", list)
	}
	if list[0].HTTPPort != before.HTTPPort {
		t.Fatal("a kept space must keep its ports")
	}
	if !portFree(m.saved["space_b"].HTTPPort) {
		t.Fatal("the removed space must have released its API port")
	}

	// Restart the whole instance: the profile keeps the pairing, so no Allow is needed the second time.
	m.stop("space_a", false)
	if _, err = m.ensure(ctx, []string{"space_a"}); err != nil {
		t.Fatal(err)
	}
	list = converged(t, m, 1)
	if ok, text := callInstance(t, list[0].HTTPPort, "browser_goto", map[string]any{"url": "https://example.com"}); !ok {
		t.Fatalf("after restart: %q", text)
	}

	// Wipe removes the profile and forgets the ports.
	m.stop("space_a", true)
	if _, ok := m.saved["space_a"]; ok {
		t.Fatal("wipe must forget the space")
	}
	// Helium can still have exiting child processes with cwd or files in the
	// profile when stop returns. Wipe is asynchronous in that case; wait for
	// RemoveAll to finish rather than turning normal process teardown into a
	// flaky integration failure.
	deadline := time.Now().Add(10 * time.Second)
	for {
		_, err := os.Stat(m.opts.Dir + "/spaces/space_a")
		if os.IsNotExist(err) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("wipe must delete the profile directory: %v", err)
		}
		time.Sleep(100 * time.Millisecond)
	}
}

// Proton Pass is a normal preinstalled extension, independent of Browser MCP's
// daemon/pairing lifecycle. This verifies the downloaded signed package loads
// with the standard Web Store identity in a real managed Helium profile.
func TestProtonPassLoadsInHelium(t *testing.T) {
	bin := os.Getenv("TWO_RUNNER_IT_CHROMIUM")
	if bin == "" || !strings.Contains(strings.ToLower(bin), "helium") {
		t.Skip("set TWO_RUNNER_IT_CHROMIUM to a Helium binary")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	dir := t.TempDir()
	protonDir, err := installProtonPass(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	disp, err := startDisplay("proton_it", &BrowserInstance{VNCPort: 0, NoVNCPort: 0}, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer disp.stop()
	profile := filepath.Join(dir, "profile")
	if err := prepareHeliumProfile(profile); err != nil {
		t.Fatal(err)
	}
	port, err := freePortForTest()
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(bin,
		"--user-data-dir="+profile,
		"--remote-debugging-port="+itoa(port),
		"--remote-allow-origins=*",
		"--load-extension="+protonDir,
		"--disable-extensions-except="+protonDir,
		"--no-first-run", "--no-default-browser-check", "--password-store=basic", "--use-mock-keychain",
		"--window-size=1280,900", "about:blank",
	)
	cmd.Env = append(spawnEnv(), disp.env...)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cmd.Process.Kill(); _, _ = cmd.Process.Wait() }()
	m := &browserManager{}
	cdp, err := m.dialCDPRetry(ctx, port)
	if err != nil {
		t.Fatal(err)
	}
	defer cdp.Close()
	if _, err := cdp.extensionWorker(ctx, protonPassStoreID); err != nil {
		t.Fatalf("Proton Pass service worker was not loaded: %v", err)
	}
}

func freePortForTest() (int, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port, nil
}
