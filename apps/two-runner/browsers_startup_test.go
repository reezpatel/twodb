package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestBrowserStartupFailureReportsProcessExitAndLog(t *testing.T) {
	logPath := filepath.Join(t.TempDir(), "browser.log")
	if err := os.WriteFile(logPath, []byte("the browser could not load its settings\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	done <- errors.New("exit status 1")
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	_, err := (&browserManager{}).dialCDPRetryProcess(ctx, 65534, done, logPath)
	if err == nil {
		t.Fatal("expected a startup error")
	}
	for _, want := range []string{"browser exited before DevTools", "exit status 1", logPath, "could not load its settings"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("startup error %q does not contain %q", err, want)
		}
	}
}

func TestBrowserStartupDeadlineIncludesLastConnectionErrorAndLog(t *testing.T) {
	logPath := filepath.Join(t.TempDir(), "browser.log")
	if err := os.WriteFile(logPath, []byte("GSettings schema unavailable\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	_, err := (&browserManager{}).dialCDPRetryProcess(ctx, 65534, make(chan error), logPath)
	if err == nil {
		t.Fatal("expected a startup deadline error")
	}
	for _, want := range []string{"did not open DevTools before the startup deadline", "connection refused", logPath, "GSettings schema unavailable"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("startup error %q does not contain %q", err, want)
		}
	}
}

func TestBrowserLogHintRetainsTheLatestOutput(t *testing.T) {
	path := filepath.Join(t.TempDir(), "browser.log")
	if err := os.WriteFile(path, []byte(strings.Repeat("old output\n", 1500)+"latest error\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	got := browserLogHint(path)
	if !strings.Contains(got, "latest error") || strings.HasPrefix(got, "browser log "+path+": old output") {
		t.Fatalf("log hint did not keep its most recent output: %q", got)
	}
}
