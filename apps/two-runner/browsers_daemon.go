package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

// killDaemon stops the Browser MCP daemon of an instance. The daemon is a separate process the MCP server starts; it outlives
// the server (it idles out after 10 minutes), so the runner stops it explicitly. Its PID is in <home>/daemon-<port>.json.
func killDaemon(home string, port int) {
	// A stale daemon-<port>.json can name a PID the OS has since reused. The daemon holds its port while alive, so only act
	// when something is listening there.
	if portFree(port) {
		return
	}
	b, err := os.ReadFile(filepath.Join(home, "daemon-"+itoa(port)+".json"))
	if err != nil {
		return
	}
	var info struct {
		PID int `json:"pid"`
	}
	if json.Unmarshal(b, &info) != nil || info.PID <= 1 {
		return
	}
	proc, err := os.FindProcess(info.PID)
	if err != nil {
		return
	}
	_ = proc.Signal(syscall.SIGTERM)
	time.AfterFunc(3*time.Second, func() { _ = proc.Signal(syscall.SIGKILL) })
}
