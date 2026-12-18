package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestProtonPassIsIncludedInManagedExtensionPaths(t *testing.T) {
	m := &browserManager{extDir: "/state/ext/browser-mcp", protonDir: "/state/ext/" + protonPassStoreID}
	paths := m.extensionPaths()
	if paths != m.extDir+string(os.PathListSeparator)+m.protonDir {
		t.Fatalf("extension paths = %q", paths)
	}
	if !strings.Contains(paths, protonPassStoreID) {
		t.Fatal("Proton Pass missing")
	}
}

func TestProtonPassOptionalInstallFailureKeepsBrowserMCP(t *testing.T) {
	m := &browserManager{extDir: "/state/ext/browser-mcp"}
	if got := m.extensionPaths(); got != m.extDir {
		t.Fatalf("extension paths = %q", got)
	}
}

func TestProtonPassSharedCacheLivesOutsideSpaceProfiles(t *testing.T) {
	state := t.TempDir()
	got, err := installProtonPass(t.Context(), state)
	if err != nil {
		t.Skipf("Web Store unavailable for optional live package check: %v", err)
	}
	want := filepath.Join(state, "ext", protonPassStoreID)
	if got != want {
		t.Fatalf("install path = %q, want %q", got, want)
	}
	if strings.Contains(got, "spaces") {
		t.Fatal("Proton Pass package must be shared read-only, not copied into profiles")
	}
}
