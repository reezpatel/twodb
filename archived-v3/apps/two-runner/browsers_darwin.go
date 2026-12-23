//go:build darwin

package main

// macOS display back end: there is no Xvfb. The browser runs in the logged-in user's GUI session (the runner is a launchd user
// agent), so instances share one desktop and cannot be viewed one by one. A person uses macOS Screen Sharing on the host.

import (
	"os"
	"strings"
)

type displayHandle struct {
	env      []string
	password string
}

func (d *displayHandle) stop() {}

func displayPrerequisites() []string { return nil }

func startDisplay(string, *BrowserInstance, string) (*displayHandle, error) { return nil, nil }

func chromeExtraArgs() []string { return strings.Fields(os.Getenv("TWO_RUNNER_BROWSER_ARGS")) }
