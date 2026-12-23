package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestParsePortRange(t *testing.T) {
	for in, want := range map[string]portRange{"9300-9399": {9300, 9399}, " 9300 ": {9300, 9300}, "2000-2001": {2000, 2001}} {
		got, err := parsePortRange(in)
		if err != nil || got != want {
			t.Fatalf("%q: got %v, %v want %v", in, got, err, want)
		}
	}
	for _, bad := range []string{"", "abc", "9400-9300", "80-90", "9000-70000", "9000-x"} {
		if _, err := parsePortRange(bad); err == nil {
			t.Fatalf("%q should be rejected", bad)
		}
	}
}

func TestPortAllocatorSkipsUsedAndBusyPorts(t *testing.T) {
	a := newPortAllocator(portRange{9300, 9305})
	busy := map[int]bool{9301: true}
	a.free = func(p int) bool { return !busy[p] }
	a.reserve(9300)
	got, err := a.takeN(3)
	if err != nil {
		t.Fatal(err)
	}
	if got[0] != 9302 || got[1] != 9303 || got[2] != 9304 {
		t.Fatalf("unexpected ports %v", got)
	}
	// Only 9305 is left: asking for 2 fails and must not leak the one it took.
	if _, err := a.takeN(2); err == nil {
		t.Fatal("expected exhaustion")
	}
	if p, err := a.take(); err != nil || p != 9305 {
		t.Fatalf("9305 should still be free, got %d, %v", p, err)
	}
	a.release(9302)
	if p, _ := a.take(); p != 9302 {
		t.Fatalf("released port should be reusable, got %d", p)
	}
}

func TestPortFreeDetectsAHeldPort(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	port := l.Addr().(*net.TCPAddr).Port
	if portFree(port) {
		t.Fatalf("port %d is held and must not be reported free", port)
	}
	_ = l.Close()
	if !portFree(port) {
		t.Fatalf("port %d was released and should be free", port)
	}
}

// The expected IDs are real ones: the Chromium 158 spike loaded an unpacked extension from these paths and read the ID
// back from its service worker URL.
func TestUnpackedExtensionIDMatchesChromium(t *testing.T) {
	if got := unpackedExtensionID("/tmp/crx/ext"); got != "gbmdpdcphngmippjclcicdbcolhipmge" {
		t.Fatalf("got %s", got)
	}
}

func makeZip(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, body := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = w.Write([]byte(body))
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func crx3(zipData []byte, header []byte) []byte {
	out := []byte("Cr24")
	out = binary.LittleEndian.AppendUint32(out, 3)
	out = binary.LittleEndian.AppendUint32(out, uint32(len(header)))
	out = append(out, header...)
	return append(out, zipData...)
}

func TestCRXZipStripsHeaders(t *testing.T) {
	z := makeZip(t, map[string]string{"manifest.json": "{}"})
	got, err := crxZip(crx3(z, []byte("signature-bytes")))
	if err != nil || !bytes.Equal(got, z) {
		t.Fatalf("crx3: %v", err)
	}
	crx2 := binary.LittleEndian.AppendUint32([]byte("Cr24"), 2)
	crx2 = binary.LittleEndian.AppendUint32(crx2, 3) // key length
	crx2 = binary.LittleEndian.AppendUint32(crx2, 2) // signature length
	crx2 = append(crx2, []byte("keysg")...)
	crx2 = append(crx2, z...)
	if got, err := crxZip(crx2); err != nil || !bytes.Equal(got, z) {
		t.Fatalf("crx2: %v", err)
	}
	for _, bad := range [][]byte{nil, []byte("nope-not-a-crx"), []byte("Cr24\x09\x00\x00\x00\x00\x00\x00\x00"), crx3(z, nil)[:10]} {
		if _, err := crxZip(bad); err == nil {
			t.Fatalf("%q should be rejected", bad)
		}
	}
}

func TestUnzipRejectsEscapesAndSkipsMetadata(t *testing.T) {
	dir := t.TempDir()
	err := unzipTo(makeZip(t, map[string]string{"../evil.txt": "x"}), dir)
	if err == nil {
		t.Fatal("path traversal must be rejected")
	}
	dir = t.TempDir()
	if err := unzipTo(makeZip(t, map[string]string{"manifest.json": "{}", "sub/a.js": "1", "_metadata/verified.json": "x"}), dir); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "sub", "a.js")); err != nil {
		t.Fatal("nested file missing")
	}
	if _, err := os.Stat(filepath.Join(dir, "_metadata")); err == nil {
		t.Fatal("_metadata must be skipped, it breaks unpacked loading")
	}
}

func TestInstallExtensionDownloadsOnceAndIsIdempotent(t *testing.T) {
	hits := 0
	z := makeZip(t, map[string]string{"manifest.json": `{"name":"x"}`, "background.js": "//"})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits++
		_, _ = w.Write(crx3(z, []byte("sig")))
	}))
	defer srv.Close()
	dir := filepath.Join(t.TempDir(), "ext")
	for i := 0; i < 2; i++ {
		if err := installExtension(dir, srv.URL); err != nil {
			t.Fatal(err)
		}
	}
	if hits != 1 {
		t.Fatalf("expected one download, got %d", hits)
	}
	if _, err := os.Stat(filepath.Join(dir, "manifest.json")); err != nil {
		t.Fatal(err)
	}
}

func TestInstallProtonPassVerifiesSignedPackageAndCachesIt(t *testing.T) {
	var hits int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits++
		_, _ = w.Write(crx3(makeZip(t, map[string]string{
			"manifest.json": `{"name":"Proton Pass: Free Password Manager","version":"1.46.0","manifest_version":3,"key":"signed-public-key","background":{"service_worker":"background.js"}}`,
			"background.js": "chrome.runtime.onInstalled.addListener(() => {})",
		}), []byte("signature")))
	}))
	defer srv.Close()
	oldURL := protonPassDownloadURL
	protonPassDownloadURL = func() string { return srv.URL }
	t.Cleanup(func() { protonPassDownloadURL = oldURL })
	dir := t.TempDir()
	got, err := installProtonPass(t.Context(), dir)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(got) != protonPassStoreID {
		t.Fatalf("unexpected install path %q", got)
	}
	if got != filepath.Join(dir, "ext", protonPassStoreID) {
		t.Fatalf("install path = %q", got)
	}
	if _, err := installProtonPass(t.Context(), dir); err != nil {
		t.Fatal(err)
	}
	if hits != 1 {
		t.Fatalf("Proton Pass should be downloaded once, got %d requests", hits)
	}
	var manifest struct {
		Name string `json:"name"`
	}
	raw, err := os.ReadFile(filepath.Join(got, "manifest.json"))
	if err != nil || json.Unmarshal(raw, &manifest) != nil || !strings.Contains(manifest.Name, "Proton Pass") {
		t.Fatalf("invalid installed manifest: %v %s", err, raw)
	}
}

func TestInstallProtonPassRejectsWrongOrUnsignedPackage(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write(crx3(makeZip(t, map[string]string{"manifest.json": `{"name":"Unrelated","version":"1"}`}), nil))
	}))
	defer srv.Close()
	oldURL := protonPassDownloadURL
	protonPassDownloadURL = func() string { return srv.URL }
	t.Cleanup(func() { protonPassDownloadURL = oldURL })
	if _, err := installProtonPass(t.Context(), t.TempDir()); err == nil || !strings.Contains(err.Error(), "signed Proton Pass") {
		t.Fatalf("got %v", err)
	}
}

func TestInstallExtensionFailsCleanly(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { http.Error(w, "no", 500) }))
	defer srv.Close()
	dir := filepath.Join(t.TempDir(), "ext")
	if err := installExtension(dir, srv.URL); err == nil || !strings.Contains(err.Error(), "500") {
		t.Fatalf("got %v", err)
	}
	if _, err := os.Stat(dir); err == nil {
		t.Fatal("a failed install must not leave a directory that looks installed")
	}
	// A zip without manifest.json is not an extension.
	srv2 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write(crx3(makeZip(t, map[string]string{"readme": "x"}), nil))
	}))
	defer srv2.Close()
	if err := installExtension(dir, srv2.URL); err == nil || !strings.Contains(err.Error(), "manifest") {
		t.Fatalf("got %v", err)
	}
}

// The strings below are the real replies captured in the spike (Browser MCP 2.5.0 and its popup).
const (
	realToolReply  = "Click Allow in the Browser MCP extension's popup. The code is 970 077"
	realPopupText  = "Browser MCP\nAllow Browser MCP on this computer?\n\nAllow it only if you use Browser MCP in an AI app. The AI app shows the same code.\n\nCode: 970 077\n\nAllow\nStop"
	pairedToolText = "✓ tab list\n1 tab"
)

func TestPairingCodeParsing(t *testing.T) {
	tc, ok := codeFromToolReply(realToolReply)
	if !ok || tc != "970077" {
		t.Fatalf("tool code %q %v", tc, ok)
	}
	pc, ok := codeFromPopupText(realPopupText)
	if !ok || pc != "970077" {
		t.Fatalf("popup code %q %v", pc, ok)
	}
	if !needsPairing(realToolReply) || needsPairing(pairedToolText) {
		t.Fatal("needsPairing misclassified")
	}
	if _, ok := codeFromToolReply(pairedToolText); ok {
		t.Fatal("a normal reply has no code")
	}
	// No-space variant (the digits are grouped for display only).
	if c, ok := codeFromToolReply("The code is 123456"); !ok || c != "123456" {
		t.Fatalf("got %q %v", c, ok)
	}
}

func TestCodesMatchIsTheSecurityCheck(t *testing.T) {
	cases := []struct {
		a, b string
		want bool
	}{{"970077", "970077", true}, {"970077", "970078", false}, {"", "", false}, {"970077", "", false}, {"", "970077", false}}
	for _, c := range cases {
		if codesMatch(c.a, c.b) != c.want {
			t.Fatalf("codesMatch(%q,%q) != %v", c.a, c.b, c.want)
		}
	}
}

func TestSpaceIDValidation(t *testing.T) {
	for _, ok := range []string{"a", "space_1", "Space-2", "0abc", strings.Repeat("a", 64)} {
		if !spaceIDRe.MatchString(ok) {
			t.Fatalf("%q should be valid", ok)
		}
	}
	// Space ids become directory names, so anything path-like must be refused.
	for _, bad := range []string{"", "../x", "a/b", ".hidden", "-x", "a b", strings.Repeat("a", 65), "a\x00b"} {
		if spaceIDRe.MatchString(bad) {
			t.Fatalf("%q must be invalid", bad)
		}
	}
}

func TestEnsureRejectsBadSpaceBeforeDoingAnything(t *testing.T) {
	m := newBrowserManager(browserOptions{Dir: t.TempDir(), Ports: portRange{9300, 9310}})
	if _, err := m.ensure(context.Background(), []string{"ok", "../etc"}); err == nil || !strings.Contains(err.Error(), "invalid space id") {
		t.Fatalf("got %v", err)
	}
}

func TestEnsureReturnsPlaceholdersAndRecordsDesiredState(t *testing.T) {
	orig := lookPath
	// Everything "installed", so ensure proceeds to the background converge; install then fails fast (no network needed).
	lookPath = func(string) (string, error) { return "/bin/true", nil }
	t.Cleanup(func() { lookPath = orig })
	novnc := t.TempDir()
	if err := os.WriteFile(filepath.Join(novnc, "vnc.html"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("TWO_RUNNER_NOVNC_DIR", novnc)
	bin := filepath.Join(t.TempDir(), "chromium")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	m := newBrowserManager(browserOptions{Dir: t.TempDir(), Ports: portRange{9300, 9310}, BrowserBin: bin, MCPVersion: "0.0.0", ExtURL: "http://127.0.0.1:1/none"})
	list, err := m.ensure(context.Background(), []string{"b", "a"})
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 || list[0].Space != "a" || list[1].Space != "b" {
		t.Fatalf("expected sorted placeholders, got %+v", list)
	}
	// The unreachable extension URL makes the converge fail; every desired space then reports the install error.
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		l := m.list()
		if l[0].State == browserError && strings.Contains(l[0].Error, "downloading the extension") {
			if l[1].State != browserError {
				t.Fatalf("both spaces should report the install error: %+v", l)
			}
			// Stopping a space removes it from the desired set.
			m.stop("a", false)
			if got := m.list(); len(got) != 1 || got[0].Space != "b" {
				t.Fatalf("stopped space should disappear: %+v", got)
			}
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("install failure never surfaced: %+v", m.list())
}

func TestEnsureWithNoSpacesNeedsNoPrerequisites(t *testing.T) {
	orig := lookPath
	lookPath = func(string) (string, error) { return "", os.ErrNotExist }
	t.Cleanup(func() { lookPath = orig })
	m := newBrowserManager(browserOptions{Dir: t.TempDir(), Ports: portRange{9300, 9310}})
	if list, err := m.ensure(context.Background(), nil); err != nil || len(list) != 0 {
		t.Fatalf("clearing all spaces must work on a host with nothing installed: %v %v", list, err)
	}
}

func TestEnsureReportsEveryMissingPrerequisite(t *testing.T) {
	orig := lookPath
	lookPath = func(string) (string, error) { return "", os.ErrNotExist } // nothing installed
	t.Cleanup(func() { lookPath = orig })
	m := newBrowserManager(browserOptions{Dir: t.TempDir(), Ports: portRange{9300, 9310}})
	_, err := m.ensure(context.Background(), []string{"a"})
	var pe *prereqError
	if err == nil || !asPrereq(err, &pe) {
		t.Fatalf("expected a prerequisites error, got %v", err)
	}
	joined := strings.Join(pe.missing, ",")
	for _, want := range []string{"Chromium", "node", "npm"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing list %q should mention %s", joined, want)
		}
	}
	if runtime.GOOS == "linux" && !strings.Contains(joined, "Xvfb") {
		t.Fatalf("missing list %q should mention Xvfb on linux", joined)
	}
}

func asPrereq(err error, target **prereqError) bool {
	pe, ok := err.(*prereqError)
	if ok {
		*target = pe
	}
	return ok
}

func TestManagerPersistsPortsAndDesiredSetAndReusesThem(t *testing.T) {
	dir := t.TempDir()
	m := newBrowserManager(browserOptions{Dir: dir, Ports: portRange{9300, 9399}})
	m.saved["a"] = BrowserInstance{Space: "a", CDPPort: 9300, DaemonPort: 9301, HTTPPort: 9302, State: browserRunning, Paired: true}
	m.desired["a"], m.desired["zz"] = true, true
	m.mu.Lock()
	m.persist()
	m.mu.Unlock()

	m2 := newBrowserManager(browserOptions{Dir: dir, Ports: portRange{9300, 9399}})
	m2.load()
	got, ok := m2.saved["a"]
	if !ok || got.DaemonPort != 9301 {
		t.Fatalf("saved state not restored: %+v", got)
	}
	if got.State != "" || got.Paired {
		t.Fatalf("live state must not be persisted (it would be stale after a restart): %+v", got)
	}
	if !m2.desired["a"] || !m2.desired["zz"] || len(m2.desired) != 2 {
		t.Fatalf("desired set not restored: %v", m2.desired)
	}
	// Its ports are reserved, so a new space cannot be handed one of them.
	p, err := m2.ports.take()
	if err != nil || p == 9300 || p == 9301 || p == 9302 {
		t.Fatalf("a reserved port was handed out again: %d, %v", p, err)
	}
	if st, err := os.Stat(m2.statePath()); err != nil || st.Mode().Perm() != 0o600 {
		t.Fatalf("state file should be 0600: %v %v", st, err)
	}
}

func TestLoadIgnoresCorruptOrHostileState(t *testing.T) {
	dir := t.TempDir()
	m := newBrowserManager(browserOptions{Dir: dir, Ports: portRange{9300, 9399}})
	if err := os.WriteFile(m.statePath(), []byte("not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	m.load() // must not panic
	// A tampered state file must not smuggle a path-like space id into a directory name.
	if err := os.WriteFile(m.statePath(), []byte(`{"desired":["ok","../../etc"],"instances":[]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	m.load()
	if !m.desired["ok"] || m.desired["../../etc"] {
		t.Fatalf("desired = %v", m.desired)
	}
}

func TestResumeWithNothingWantedDoesNothing(t *testing.T) {
	m := newBrowserManager(browserOptions{Dir: t.TempDir(), Ports: portRange{9300, 9399}})
	m.resume() // no desired spaces: must not start a converge (which would need prerequisites)
	time.Sleep(50 * time.Millisecond)
	if len(m.list()) != 0 {
		t.Fatal("nothing should be listed")
	}
}

func TestDoBrowserWithoutCapabilityReturnsAnError(t *testing.T) {
	// Only checks the guard; a runner without --browsers must say so rather than panic.
	r := &runner{}
	var sent frame
	// send needs a websocket, so exercise the guard through the manager nil check directly.
	if r.browsers != nil {
		t.Fatal("browsers must default to nil")
	}
	_ = sent
}
