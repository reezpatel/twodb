package main

// Fresh Helium profiles disable extension downloads until the user enables
// Helium services. A runner-managed profile has no onboarding session, so set
// only the three preferences required by Helium's extension-download proxy.
// Other services (push, spellcheck and browser updates) stay at their defaults.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

func isHeliumBinary(path string) bool {
	return strings.Contains(strings.ToLower(filepath.Base(path)), "helium")
}

func prepareHeliumProfile(profile string) error {
	path := filepath.Join(profile, "Default", "Preferences")
	preferences := map[string]any{}
	if raw, err := os.ReadFile(path); err == nil {
		if err := json.Unmarshal(raw, &preferences); err != nil {
			return fmt.Errorf("reading Helium profile preferences: %w", err)
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	helium, _ := preferences["helium"].(map[string]any)
	if helium == nil {
		helium = map[string]any{}
	}
	services, _ := helium["services"].(map[string]any)
	if services == nil {
		services = map[string]any{}
	}
	// Verified against Helium's ShouldAccessServices and
	// ShouldAccessExtensionService: all three must be true.
	services["enabled"] = true
	services["user_consented"] = true
	services["ext_proxy"] = true
	helium["services"] = services
	preferences["helium"] = helium
	encoded, err := json.MarshalIndent(preferences, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, encoded, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
