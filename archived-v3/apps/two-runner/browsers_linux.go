//go:build linux

package main

// Linux display back end: every instance gets a private Xvfb screen with openbox, and x11vnc + websockify/noVNC (all bound to
// loopback) so a person can watch and take over. The noVNC page is reached through Dispatch's proxy-ws, never directly.

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type displayHandle struct {
	env      []string
	password string
	procs    []*exec.Cmd
}

func (d *displayHandle) stop() {
	for i := len(d.procs) - 1; i >= 0; i-- {
		if d.procs[i].Process != nil {
			_ = d.procs[i].Process.Kill()
		}
	}
}

func displayPrerequisites() []string {
	var missing []string
	for _, n := range []string{"Xvfb", "openbox", "x11vnc", "websockify"} {
		if _, err := lookPath(n); err != nil {
			missing = append(missing, n)
		}
	}
	if novncDir() == "" {
		missing = append(missing, "noVNC web files (set TWO_RUNNER_NOVNC_DIR)")
	}
	return missing
}

// novncDir finds the noVNC web root: TWO_RUNNER_NOVNC_DIR, or share/webapps/novnc / share/novnc next to a PATH directory
// (how nixpkgs and most distributions lay it out).
func novncDir() string {
	if d := strings.TrimSpace(os.Getenv("TWO_RUNNER_NOVNC_DIR")); d != "" {
		return d
	}
	for _, e := range spawnEnv() {
		if v, ok := strings.CutPrefix(e, "PATH="); ok {
			for _, dir := range filepath.SplitList(v) {
				for _, rel := range []string{"../share/webapps/novnc", "../share/novnc"} {
					c := filepath.Join(dir, rel)
					if _, err := os.Stat(filepath.Join(c, "vnc.html")); err == nil {
						return c
					}
				}
			}
		}
	}
	return ""
}

// freeDisplay picks an X display number nobody holds.
func freeDisplay() int {
	for n := 200; n < 400; n++ {
		if _, err := os.Stat("/tmp/.X" + strconv.Itoa(n) + "-lock"); err == nil {
			continue
		}
		if _, err := os.Stat("/tmp/.X11-unix/X" + strconv.Itoa(n)); err == nil {
			continue
		}
		return n
	}
	return 0
}

func startDisplay(space string, inst *BrowserInstance, dir string) (*displayHandle, error) {
	n := freeDisplay()
	if n == 0 {
		return nil, fmt.Errorf("no free X display number")
	}
	disp := ":" + strconv.Itoa(n)
	d := &displayHandle{env: []string{"DISPLAY=" + disp}}
	fail := func(err error) (*displayHandle, error) { d.stop(); return nil, err }

	run := func(name string, args ...string) (*exec.Cmd, error) {
		bin, err := lookPath(name)
		if err != nil {
			return nil, err
		}
		cmd := exec.Command(bin, args...)
		cmd.Env = append(spawnEnv(), d.env...)
		if err := cmd.Start(); err != nil {
			return nil, err
		}
		d.procs = append(d.procs, cmd)
		go func() { _ = cmd.Wait() }()
		return cmd, nil
	}

	if _, err := run("Xvfb", disp, "-screen", "0", "1280x900x24", "-nolisten", "tcp"); err != nil {
		return fail(err)
	}
	// Wait for the X socket.
	deadline := time.Now().Add(10 * time.Second)
	for {
		if _, err := os.Stat("/tmp/.X11-unix/X" + strconv.Itoa(n)); err == nil {
			break
		}
		if time.Now().After(deadline) {
			return fail(fmt.Errorf("Xvfb %s did not start", disp))
		}
		time.Sleep(100 * time.Millisecond)
	}
	if _, err := run("openbox"); err != nil {
		return fail(err)
	}

	pb := make([]byte, 6)
	_, _ = rand.Read(pb)
	d.password = hex.EncodeToString(pb)
	pwFile := filepath.Join(dir, "vnc.pass")
	if err := os.WriteFile(pwFile, []byte(d.password+"\n"), 0o600); err != nil {
		return fail(err)
	}
	if _, err := run("x11vnc", "-display", disp, "-localhost", "-rfbport", strconv.Itoa(inst.VNCPort), "-passwdfile", pwFile, "-forever", "-shared", "-quiet", "-noxdamage"); err != nil {
		return fail(err)
	}
	if _, err := run("websockify", "--web", novncDir(), "127.0.0.1:"+strconv.Itoa(inst.NoVNCPort), "127.0.0.1:"+strconv.Itoa(inst.VNCPort)); err != nil {
		return fail(err)
	}
	inst.Display = n
	return d, nil
}

func chromeExtraArgs() []string {
	return strings.Fields(os.Getenv("TWO_RUNNER_BROWSER_ARGS"))
}
