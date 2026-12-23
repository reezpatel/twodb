package main

// The runner's "browsers" capability: one headed Chromium per TwoDB space, each with its own profile, Browser MCP extension,
// Browser MCP daemon and loopback ports. Dispatch asks for a desired set of spaces (browserEnsure) and the manager converges
// to it; Toolkit then drives an instance through its loopback HTTP API (browsers_api.go), reached via the proxyHttp frame.
//
//	browserEnsure {spaces:[...]}        converge to exactly this set (others are stopped, data kept)
//	browserStop   {space, wipe?}        stop one instance, optionally deleting its profile
//	browserList / browserStatus {space} instance states
//	browserWipe   {space}               stop and delete the profile
//
// Display model: Linux gives every instance its own Xvfb + openbox (+ x11vnc/websockify for viewing); macOS runs the browser in
// the logged-in GUI session (browsers_darwin.go). Pairing is automatic but verified (browsers_pair.go).

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

// Instance states reported to Dispatch.
const (
	browserStarting        = "starting"
	browserRunning         = "running"
	browserNeedsPairing    = "needs_pairing"
	browserPairingMismatch = "pairing_mismatch"
	browserStopped         = "stopped"
	browserError           = "error"
)

var spaceIDRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`)

// browserOptions are the runner flags of the capability.
type browserOptions struct {
	Dir        string // <state>/browsers
	Ports      portRange
	BrowserBin string // chromium binary; auto-detected when empty
	MCPVersion string // @browsermcp/mcp version to install
	ExtURL     string // CRX download URL
}

// BrowserInstance is the persisted and reported state of one space's browser.
type BrowserInstance struct {
	Space      string `json:"space"`
	OS         string `json:"os"`
	State      string `json:"state"`
	Paired     bool   `json:"paired"`
	Display    int    `json:"display,omitempty"`
	VNCPort    int    `json:"vncPort,omitempty"`
	NoVNCPort  int    `json:"noVncPort,omitempty"`
	CDPPort    int    `json:"cdpPort"`
	DaemonPort int    `json:"daemonPort"`
	HTTPPort   int    `json:"httpPort"`
	Error      string `json:"error,omitempty"`
	// ViewerPass is the VNC password of a live Linux instance. Reported by list/status only, never persisted.
	ViewerPass string `json:"viewerPass,omitempty"`
}

// browserProc is the live, in-memory side of an instance.
type browserProc struct {
	inst       BrowserInstance
	display    *displayHandle // Linux only
	chrome     *exec.Cmd
	chromeDone chan error
	browserLog *os.File
	mcp        *mcpClient
	api        *instanceAPI
	cancel     context.CancelFunc
	vncPass    string
	runMu      sync.Mutex // serialises browser tool calls on one instance
	tools      browserToolCache
}

type browserManager struct {
	opts    browserOptions
	node    string
	mu      sync.Mutex
	ports   *portAllocator
	procs   map[string]*browserProc
	saved   map[string]BrowserInstance // port assignments remembered for stopped spaces
	desired map[string]bool            // spaces the last browserEnsure asked for
	errs    map[string]string          // spaces whose start failed before an instance existed
	// installErr is set when installing the extension / MCP server failed.
	installErr string
	convergeMu sync.Mutex // one converge at a time
	extID      string
	extDir     string
	protonDir  string
	mcpEntry   string
}

func newBrowserManager(opts browserOptions) *browserManager {
	return &browserManager{opts: opts, ports: newPortAllocator(opts.Ports), procs: map[string]*browserProc{}, saved: map[string]BrowserInstance{}, desired: map[string]bool{}, errs: map[string]string{}}
}

func (m *browserManager) statePath() string { return filepath.Join(m.opts.Dir, "browsers.json") }

// browsersState is the on-disk state: which spaces are wanted (so a restarted runner brings them back without waiting for
// Toolkit) and the port assignment of every space ever started (so a space keeps its ports).
type browsersState struct {
	Desired   []string          `json:"desired"`
	Instances []BrowserInstance `json:"instances"`
}

func (m *browserManager) load() {
	b, err := os.ReadFile(m.statePath())
	if err != nil {
		return
	}
	var st browsersState
	if json.Unmarshal(b, &st) != nil {
		return
	}
	for _, in := range st.Instances {
		m.saved[in.Space] = in
		m.ports.reserve(in.CDPPort, in.DaemonPort, in.HTTPPort, in.VNCPort, in.NoVNCPort)
	}
	for _, sp := range st.Desired {
		if spaceIDRe.MatchString(sp) {
			m.desired[sp] = true
		}
	}
}

// resume restarts the spaces that were wanted before the runner stopped. Called once at startup.
func (m *browserManager) resume() {
	m.mu.Lock()
	n := len(m.desired)
	m.mu.Unlock()
	if n > 0 {
		log.Printf("browsers: resuming %d space(s) from the previous run", n)
		go m.converge()
	}
}

// persist writes the desired set and port assignments (not live state). Caller holds m.mu.
func (m *browserManager) persist() {
	st := browsersState{Desired: make([]string, 0, len(m.desired)), Instances: make([]BrowserInstance, 0, len(m.saved))}
	for sp := range m.desired {
		st.Desired = append(st.Desired, sp)
	}
	sort.Strings(st.Desired)
	for _, in := range m.saved {
		in.State, in.Paired, in.Error = "", false, ""
		st.Instances = append(st.Instances, in)
	}
	sort.Slice(st.Instances, func(i, j int) bool { return st.Instances[i].Space < st.Instances[j].Space })
	b, _ := json.MarshalIndent(st, "", "  ")
	_ = os.MkdirAll(m.opts.Dir, 0o700)
	if err := os.WriteFile(m.statePath(), b, 0o600); err != nil {
		log.Printf("browsers: persisting state: %v", err)
	}
}

// prerequisites checks the host has what an instance needs and returns every missing item at once.
func (m *browserManager) prerequisites() []string {
	var missing []string
	if m.opts.BrowserBin == "" {
		missing = append(missing, "a Chromium binary (set --browser-bin; branded Chrome 137+ cannot load the extension)")
	} else if _, err := exec.LookPath(m.opts.BrowserBin); err != nil {
		missing = append(missing, "browser binary "+m.opts.BrowserBin)
	}
	if _, err := lookPath("node"); err != nil {
		missing = append(missing, "node")
	}
	if _, err := lookPath("npm"); err != nil {
		missing = append(missing, "npm")
	}
	missing = append(missing, displayPrerequisites()...)
	return missing
}

// lookPath resolves a tool against the runner's widened PATH (spawnEnv), not just its own. A variable so tests can pretend the
// host has nothing installed.
var lookPath = lookPathOnSpawnPath

func lookPathOnSpawnPath(name string) (string, error) {
	for _, e := range spawnEnv() {
		if v, ok := strings.CutPrefix(e, "PATH="); ok {
			for _, dir := range filepath.SplitList(v) {
				p := filepath.Join(dir, name)
				if st, err := os.Stat(p); err == nil && !st.IsDir() && st.Mode()&0o111 != 0 {
					return p, nil
				}
			}
		}
	}
	return "", fmt.Errorf("%s not found", name)
}

// install makes the extension and the MCP server available (idempotent).
func (m *browserManager) install(ctx context.Context) error {
	m.extDir = filepath.Join(m.opts.Dir, "ext", browserMCPStoreID)
	if err := installExtension(m.extDir, m.opts.ExtURL); err != nil {
		return err
	}
	abs, err := filepath.Abs(m.extDir)
	if err != nil {
		return err
	}
	m.extDir = abs
	m.extID = unpackedExtensionID(abs)

	// Proton Pass is provisioned with the browser, not dependent on Helium's
	// interactive services settings. A temporary store/network failure should
	// not take down Browser MCP; a later restart retries the installation.
	protonDir, err := installProtonPass(ctx, m.opts.Dir)
	if err != nil {
		log.Printf("browsers: optional Proton Pass install: %v", err)
	} else {
		m.protonDir = protonDir
	}

	mcpDir := filepath.Join(m.opts.Dir, "mcp", m.opts.MCPVersion)
	entry := filepath.Join(mcpDir, "node_modules", "@browsermcp", "mcp", "dist", "index.js")
	if _, err := os.Stat(entry); err != nil {
		if err := os.MkdirAll(mcpDir, 0o755); err != nil {
			return err
		}
		npm, err := lookPath("npm")
		if err != nil {
			return err
		}
		cmd := exec.CommandContext(ctx, npm, "install", "--prefix", mcpDir, "--no-audit", "--no-fund", "--loglevel=error", "@browsermcp/mcp@"+m.opts.MCPVersion)
		cmd.Env = spawnEnv()
		if out, err := cmd.CombinedOutput(); err != nil {
			return fmt.Errorf("npm install @browsermcp/mcp@%s: %v: %s", m.opts.MCPVersion, err, strings.TrimSpace(string(out)))
		}
	}
	m.mcpEntry = entry
	m.node, _ = lookPath("node")
	return nil
}

// ensure records the desired set of spaces, validates what can be validated synchronously (space ids, host prerequisites), and
// starts converging in the background. It returns at once: installing the extension and starting up to 8 browsers takes far
// longer than a Dispatch call may, so callers poll browserStatus / browserList for progress.
func (m *browserManager) ensure(_ context.Context, spaces []string) ([]BrowserInstance, error) {
	want := map[string]bool{}
	for _, s := range spaces {
		if !spaceIDRe.MatchString(s) {
			return nil, fmt.Errorf("invalid space id %q", s)
		}
		want[s] = true
	}
	if len(want) > 0 {
		if missing := m.prerequisites(); len(missing) > 0 {
			return nil, &prereqError{missing}
		}
	}
	m.mu.Lock()
	m.desired = want
	m.installErr = ""
	for s := range m.errs {
		if !want[s] {
			delete(m.errs, s)
		}
	}
	m.persist()
	m.mu.Unlock()
	go m.converge()
	return m.list(), nil
}

// converge brings the running instances in line with the desired set. Safe to call repeatedly; calls are serialised and each
// one reads the latest desired set, so a burst of ensures ends in the right state.
func (m *browserManager) converge() {
	m.convergeMu.Lock()
	defer m.convergeMu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	defer cancel()

	m.mu.Lock()
	want := make([]string, 0, len(m.desired))
	for s := range m.desired {
		want = append(want, s)
	}
	m.mu.Unlock()
	sort.Strings(want)

	if len(want) > 0 {
		if err := m.install(ctx); err != nil {
			log.Printf("browsers: install: %v", err)
			m.mu.Lock()
			m.installErr = err.Error()
			m.mu.Unlock()
			return
		}
	}
	// Stop what is no longer wanted.
	m.mu.Lock()
	var stale []string
	for s := range m.procs {
		if !m.desired[s] {
			stale = append(stale, s)
		}
	}
	m.mu.Unlock()
	for _, s := range stale {
		m.stop(s, false)
	}
	// Start what is missing, one at a time (each start allocates ports).
	for _, s := range want {
		m.mu.Lock()
		still := m.desired[s]
		p := m.procs[s]
		m.mu.Unlock()
		if !still || (p != nil && p.inst.State != browserError && p.inst.State != browserStopped) {
			continue
		}
		if err := m.start(ctx, s); err != nil {
			m.mu.Lock()
			if _, live := m.procs[s]; !live {
				m.errs[s] = err.Error()
			}
			m.mu.Unlock()
		} else {
			m.mu.Lock()
			delete(m.errs, s)
			m.mu.Unlock()
		}
	}
}

type prereqError struct{ missing []string }

func (e *prereqError) Error() string {
	return "missing prerequisites: " + strings.Join(e.missing, ", ")
}

// start launches (or relaunches) one instance.
func (m *browserManager) start(ctx context.Context, space string) error {
	m.mu.Lock()
	old := m.procs[space]
	m.mu.Unlock()
	if old != nil {
		m.teardown(old)
	}

	m.mu.Lock()
	inst, ok := m.saved[space]
	if !ok || !m.portsStillUsable(inst) {
		if ok {
			m.ports.release(inst.CDPPort, inst.DaemonPort, inst.HTTPPort, inst.VNCPort, inst.NoVNCPort)
		}
		n := 3
		if runtime.GOOS == "linux" {
			n = 5
		}
		ports, err := m.ports.takeN(n)
		if err != nil {
			m.mu.Unlock()
			return err
		}
		inst = BrowserInstance{Space: space, CDPPort: ports[0], DaemonPort: ports[1], HTTPPort: ports[2]}
		if n == 5 {
			inst.VNCPort, inst.NoVNCPort = ports[3], ports[4]
		}
	}
	inst.OS = runtime.GOOS
	inst.State = browserStarting
	inst.Error = ""
	inst.Paired = false
	m.saved[space] = inst
	m.persist()
	pctx, cancel := context.WithCancel(context.Background())
	p := &browserProc{inst: inst, cancel: cancel}
	m.procs[space] = p
	m.mu.Unlock()

	if err := m.launch(ctx, pctx, p); err != nil {
		m.fail(p, err)
		return err
	}
	return nil
}

// portsStillUsable: the saved ports are reused unless something else now holds one of them.
func (m *browserManager) portsStillUsable(in BrowserInstance) bool {
	for _, p := range []int{in.CDPPort, in.DaemonPort, in.HTTPPort, in.VNCPort, in.NoVNCPort} {
		if p > 0 && !portFree(p) {
			return false
		}
	}
	return in.CDPPort > 0 && in.DaemonPort > 0 && in.HTTPPort > 0
}

func (m *browserManager) fail(p *browserProc, err error) {
	log.Printf("browsers: %s: %v", p.inst.Space, err)
	m.mu.Lock()
	p.inst.State = browserError
	p.inst.Error = err.Error()
	m.mu.Unlock()
	m.teardown(p)
}

// launch starts the display, the browser and the MCP server, seeds the port and pairs.
func (m *browserManager) launch(ctx, pctx context.Context, p *browserProc) error {
	space := p.inst.Space
	dir := filepath.Join(m.opts.Dir, "spaces", space)
	profile := filepath.Join(dir, "profile")
	mcpHome := filepath.Join(dir, "mcp")
	for _, d := range []string{profile, mcpHome} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return err
		}
	}

	if isHeliumBinary(m.opts.BrowserBin) {
		if err := prepareHeliumProfile(profile); err != nil {
			return err
		}
	}

	env := spawnEnv()
	disp, err := startDisplay(space, &p.inst, dir)
	if err != nil {
		return err
	}
	p.display = disp
	if disp != nil {
		env = append(env, disp.env...)
		p.vncPass = disp.password
	}

	extensionPaths := m.extensionPaths()
	args := []string{
		"--user-data-dir=" + profile,
		"--remote-debugging-port=" + fmt.Sprint(p.inst.CDPPort),
		"--remote-allow-origins=*",
		"--disable-extensions-except=" + extensionPaths,
		"--load-extension=" + extensionPaths,
		"--no-first-run", "--no-default-browser-check", "--password-store=basic", "--use-mock-keychain",
		"--window-size=1280,900", "about:blank",
	}
	args = append(args, chromeExtraArgs()...)
	logFile, err := os.OpenFile(filepath.Join(dir, "browser.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return fmt.Errorf("opening browser log: %w", err)
	}
	p.browserLog = logFile
	cmd := exec.Command(m.opts.BrowserBin, args...)
	cmd.Env = env
	cmd.Stdout, cmd.Stderr = logFile, logFile
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("starting the browser: %w", err)
	}
	p.chrome = cmd
	p.chromeDone = make(chan error, 1)
	go func() {
		err := cmd.Wait()
		p.chromeDone <- err
		select {
		case <-pctx.Done():
		default:
			m.mu.Lock()
			if p.inst.State != browserError && p.inst.State != browserStopped {
				p.inst.State = browserError
				p.inst.Error = "the browser exited"
			}
			m.mu.Unlock()
		}
	}()

	// Seed the extension's port once the browser answers on its DevTools port.
	cctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	cdp, err := m.dialCDPRetryProcess(cctx, p.inst.CDPPort, p.chromeDone, filepath.Join(dir, "browser.log"))
	if err != nil {
		return fmt.Errorf("connecting to the browser: %w", err)
	}
	defer cdp.Close()
	if err := cdp.seedRelayPort(cctx, m.extID, p.inst.DaemonPort); err != nil {
		return fmt.Errorf("seeding the extension port: %w", err)
	}

	mcp, err := startMCP(cctx, m.node, m.mcpEntry, p.inst.DaemonPort, mcpHome, []string{"BROWSER_MCP_EXTENSION_IDS=" + m.extID})
	if err != nil {
		return err
	}
	p.mcp = mcp

	state, err := m.pair(cctx, p, cdp)
	m.mu.Lock()
	p.inst.State = state
	p.inst.Paired = state == browserRunning
	if err != nil && state != browserRunning {
		p.inst.Error = err.Error()
	}
	m.mu.Unlock()

	api, err := startInstanceAPI(m, p)
	if err != nil {
		return err
	}
	p.api = api
	return nil
}

func (m *browserManager) dialCDPRetry(ctx context.Context, port int) (*cdpClient, error) {
	return m.dialCDPRetryProcess(ctx, port, nil, "")
}

// dialCDPRetryProcess reports why the browser did not start. Its per-space
// stderr is retained after teardown so an early exit or a stuck first-run
// setup can be diagnosed without reproducing it in an interactive shell.
func (m *browserManager) dialCDPRetryProcess(ctx context.Context, port int, done <-chan error, logPath string) (*cdpClient, error) {
	var last error
	for {
		c, err := dialCDP(ctx, port)
		if err == nil {
			return c, nil
		}
		last = err
		if done != nil {
			select {
			case exitErr := <-done:
				return nil, fmt.Errorf("browser exited before DevTools was ready (%v); %s", exitErr, browserLogHint(logPath))
			default:
			}
		}
		select {
		case <-ctx.Done():
			if done != nil {
				return nil, fmt.Errorf("browser did not open DevTools before the startup deadline: %w; %s", last, browserLogHint(logPath))
			}
			return nil, last
		case exitErr := <-done:
			return nil, fmt.Errorf("browser exited before DevTools was ready (%v); %s", exitErr, browserLogHint(logPath))
		case <-time.After(300 * time.Millisecond):
		}
	}
}

func browserLogHint(path string) string {
	if path == "" {
		return "browser stderr unavailable"
	}
	const maxBytes = 12 << 10
	data, err := os.ReadFile(path)
	if err != nil || len(data) == 0 {
		return "browser log: " + path
	}
	if len(data) > maxBytes {
		data = data[len(data)-maxBytes:]
	}
	return "browser log " + path + ": " + strings.TrimSpace(string(data))
}

// pair makes a first call; if the daemon asks for Allow, it verifies and clicks. Already-paired profiles skip the prompt.
func (m *browserManager) pair(ctx context.Context, p *browserProc, cdp *cdpClient) (string, error) {
	var reply string
	var err error
	// The extension needs a moment to find the daemon; the daemon reports "waiting" style replies until it does.
	for i := 0; i < 20; i++ {
		reply, err = p.mcp.browser(ctx, "tab list")
		// The daemon's "Click Allow" prompt comes back as a tool error; that is the expected first-run answer, not a failure.
		if needsPairing(reply) {
			err = nil
			break
		}
		if err == nil {
			break
		}
		time.Sleep(500 * time.Millisecond)
	}
	if err != nil {
		return browserError, err
	}
	if !needsPairing(reply) {
		return browserRunning, nil
	}
	code, ok := codeFromToolReply(reply)
	if !ok {
		return browserNeedsPairing, errNoPairingCode
	}
	if err := pairViaPopup(ctx, cdp, m.extID, code); err != nil {
		if errors.Is(err, errPairingMismatch) {
			return browserPairingMismatch, err
		}
		return browserNeedsPairing, err
	}
	time.Sleep(800 * time.Millisecond)
	reply, err = p.mcp.browser(ctx, "tab list")
	if err != nil && !needsPairing(reply) {
		return browserError, err
	}
	if needsPairing(reply) {
		return browserNeedsPairing, errors.New("Allow was clicked but the daemon still asks for it")
	}
	return browserRunning, nil
}

// teardown stops every process of an instance (idempotent).
func (m *browserManager) teardown(p *browserProc) {
	if p.cancel != nil {
		p.cancel()
	}
	if p.api != nil {
		p.api.Close()
	}
	if p.mcp != nil {
		p.mcp.Close()
	}
	killDaemon(filepath.Join(m.opts.Dir, "spaces", p.inst.Space, "mcp"), p.inst.DaemonPort)
	if p.chrome != nil && p.chrome.Process != nil {
		_ = p.chrome.Process.Kill()
	}
	if p.browserLog != nil {
		_ = p.browserLog.Close()
	}
	if p.display != nil {
		p.display.stop()
	}
}

// stop stops one instance; its port assignment is kept so the space comes back on the same ports.
func (m *browserManager) stop(space string, wipe bool) {
	m.mu.Lock()
	delete(m.desired, space)
	m.persist()
	m.mu.Unlock()
	m.mu.Lock()
	p := m.procs[space]
	delete(m.procs, space)
	delete(m.errs, space)
	inst, saved := m.saved[space]
	m.mu.Unlock()
	if p != nil {
		m.teardown(p)
	}
	if wipe {
		m.mu.Lock()
		if saved {
			m.ports.release(inst.CDPPort, inst.DaemonPort, inst.HTTPPort, inst.VNCPort, inst.NoVNCPort)
		}
		delete(m.saved, space)
		m.persist()
		m.mu.Unlock()
		_ = os.RemoveAll(filepath.Join(m.opts.Dir, "spaces", space))
	}
}

func (m *browserManager) list() []BrowserInstance {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]BrowserInstance, 0, len(m.procs))
	for s, p := range m.procs {
		if m.desired[s] || p.inst.State != browserStopped {
			in := p.inst
			in.ViewerPass = p.vncPass
			out = append(out, in)
		}
	}
	// Desired spaces that have no instance yet: installing, waiting their turn, or failed before they could start.
	for s := range m.desired {
		if _, live := m.procs[s]; live {
			continue
		}
		in := BrowserInstance{Space: s, OS: runtime.GOOS, State: browserStarting}
		if saved, ok := m.saved[s]; ok {
			in = saved
			in.State = browserStarting
		}
		if m.installErr != "" {
			in.State, in.Error = browserError, m.installErr
		} else if e := m.errs[s]; e != "" {
			in.State, in.Error = browserError, e
		}
		out = append(out, in)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Space < out[j].Space })
	return out
}

func (m *browserManager) get(space string) (*browserProc, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	p, ok := m.procs[space]
	return p, ok
}

func (m *browserManager) shutdown() {
	m.mu.Lock()
	procs := make([]*browserProc, 0, len(m.procs))
	for _, p := range m.procs {
		procs = append(procs, p)
	}
	m.mu.Unlock()
	for _, p := range procs {
		m.teardown(p)
	}
}

// doBrowser handles the browser* frames: ack with a `result` frame carrying the instances (or an error).
func (r *runner) doBrowser(f frame) {
	callID := f.str("callId")
	reply := func(res frame) {
		res["type"], res["callId"] = "result", callID
		_ = r.send(res)
	}
	if r.browsers == nil {
		reply(frame{"error": "this runner was started without --browsers"})
		return
	}
	ctx := context.Background()
	m := r.browsers
	switch f.str("type") {
	case "browserEnsure":
		var spaces []string
		if raw, ok := f["spaces"].([]any); ok {
			for _, v := range raw {
				if s, ok := v.(string); ok {
					spaces = append(spaces, s)
				}
			}
		}
		list, err := m.ensure(ctx, spaces)
		out := frame{"instances": list}
		if err != nil {
			var pe *prereqError
			if errors.As(err, &pe) {
				out["code"], out["missing"] = "prerequisites_missing", pe.missing
			}
			out["error"] = err.Error()
		}
		reply(out)
	case "browserStop", "browserWipe":
		m.stop(f.str("space"), f.str("type") == "browserWipe" || f["wipe"] == true)
		reply(frame{"instances": m.list()})
	case "browserStatus":
		var one []BrowserInstance
		for _, in := range m.list() {
			if in.Space == f.str("space") {
				one = append(one, in)
			}
		}
		reply(frame{"instances": append([]BrowserInstance{}, one...)})
	default: // browserList
		reply(frame{"instances": m.list()})
	}
}

// defaultBrowserBin looks for a Chromium on PATH (never branded Google Chrome: it cannot load the extension).
func defaultBrowserBin() string {
	for _, n := range []string{"chromium", "chromium-browser", "ungoogled-chromium"} {
		if p, err := lookPath(n); err == nil {
			return p
		}
	}
	return ""
}

func (m *browserManager) extensionPaths() string {
	paths := []string{m.extDir}
	if m.protonDir != "" {
		paths = append(paths, m.protonDir)
	}
	// Chromium parses both --load-extension and --disable-extensions-except
	// as comma-separated paths, regardless of the OS path-list separator.
	// Using os.PathListSeparator here stalls Helium before it opens CDP when
	// Browser MCP and Proton Pass are loaded together.
	return strings.Join(paths, ",")
}
