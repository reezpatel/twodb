//go:build !linux && !darwin

package main

import (
	"os"
	"strings"
)

// Other platforms (e.g. Windows) are not supported by the browsers capability; these stubs keep the runner building.

type displayHandle struct {
	env      []string
	password string
}

func (d *displayHandle) stop() {}

func displayPrerequisites() []string { return []string{"a supported OS (linux or darwin)"} }

func startDisplay(string, *BrowserInstance, string) (*displayHandle, error) { return nil, nil }

func chromeExtraArgs() []string { return strings.Fields(os.Getenv("TWO_RUNNER_BROWSER_ARGS")) }
