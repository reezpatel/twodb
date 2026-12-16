package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestHeliumBinaryDetection(t *testing.T) {
	for _, tc := range []struct {
		path string
		want bool
	}{
		{"/nix/store/helium/bin/helium", true},
		{"/Applications/Helium.app/Contents/MacOS/Helium", true},
		{"/usr/bin/chromium", false},
		{"", false},
	} {
		if got := isHeliumBinary(tc.path); got != tc.want {
			t.Errorf("%q: got %v, want %v", tc.path, got, tc.want)
		}
	}
}

func TestPrepareHeliumProfileEnablesOnlyExtensionService(t *testing.T) {
	profile := t.TempDir()
	path := filepath.Join(profile, "Default", "Preferences")
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(`{"helium":{"services":{"web_push":true,"bangs":false},"custom":"keep"},"other":42}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := prepareHeliumProfile(profile); err != nil {
		t.Fatal(err)
	}
	var preferences map[string]any
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &preferences); err != nil {
		t.Fatal(err)
	}
	services := preferences["helium"].(map[string]any)["services"].(map[string]any)
	for _, key := range []string{"enabled", "user_consented", "ext_proxy", "web_push"} {
		if services[key] != true {
			t.Errorf("services.%s = %#v, want true", key, services[key])
		}
	}
	if services["bangs"] != false {
		t.Error("unrelated bangs preference changed")
	}
	if preferences["helium"].(map[string]any)["custom"] != "keep" || preferences["other"] != float64(42) {
		t.Error("existing preferences not preserved")
	}
	// Existing profiles get the setting on the next runner-managed restart too.
	if err := prepareHeliumProfile(profile); err != nil {
		t.Fatal(err)
	}
}

func TestPrepareHeliumProfileRejectsMalformedExistingPreferences(t *testing.T) {
	profile := t.TempDir()
	if err := os.MkdirAll(filepath.Join(profile, "Default"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(profile, "Default", "Preferences"), []byte("not JSON"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := prepareHeliumProfile(profile); err == nil {
		t.Fatal("expected malformed preferences to be reported, not overwritten")
	}
}
