package main

// Browser instance port allocation. Every instance needs four loopback ports (CDP, Browser MCP daemon, instance HTTP API,
// and on Linux VNC + noVNC). They are drawn from one configured range, remembered per space so they stay stable across
// restarts, and always checked free before use: the spike hit a port held by an unrelated process, so "free in the state
// file" is not enough.

import (
	"fmt"
	"net"
	"strconv"
	"strings"
)

// portRange is an inclusive range of TCP ports.
type portRange struct{ lo, hi int }

// parsePortRange parses "9300-9399" (or a single port "9300").
func parsePortRange(s string) (portRange, error) {
	s = strings.TrimSpace(s)
	lo, hi, found := strings.Cut(s, "-")
	a, err := strconv.Atoi(strings.TrimSpace(lo))
	if err != nil {
		return portRange{}, fmt.Errorf("bad port range %q", s)
	}
	b := a
	if found {
		if b, err = strconv.Atoi(strings.TrimSpace(hi)); err != nil {
			return portRange{}, fmt.Errorf("bad port range %q", s)
		}
	}
	if a < 1024 || b > 65535 || a > b {
		return portRange{}, fmt.Errorf("port range %q must be within 1024-65535 and ascending", s)
	}
	return portRange{a, b}, nil
}

// portFree reports whether port can be bound on loopback right now (both families, like the daemon does).
func portFree(port int) bool {
	for _, host := range []string{"127.0.0.1", "0.0.0.0"} {
		l, err := net.Listen("tcp", net.JoinHostPort(host, strconv.Itoa(port)))
		if err != nil {
			return false
		}
		_ = l.Close()
	}
	return true
}

// portAllocator hands out distinct ports from a range. Not safe for concurrent use; the manager holds its lock.
type portAllocator struct {
	rng  portRange
	used map[int]bool
	free func(int) bool // injectable for tests
}

func newPortAllocator(rng portRange) *portAllocator {
	return &portAllocator{rng: rng, used: map[int]bool{}, free: portFree}
}

// reserve marks ports as taken (for instances loaded from the state file).
func (a *portAllocator) reserve(ports ...int) {
	for _, p := range ports {
		if p > 0 {
			a.used[p] = true
		}
	}
}

// release frees ports for reuse.
func (a *portAllocator) release(ports ...int) {
	for _, p := range ports {
		delete(a.used, p)
	}
}

// take returns the lowest unused port that is also free on the host.
func (a *portAllocator) take() (int, error) {
	for p := a.rng.lo; p <= a.rng.hi; p++ {
		if a.used[p] || !a.free(p) {
			continue
		}
		a.used[p] = true
		return p, nil
	}
	return 0, fmt.Errorf("no free port in %d-%d", a.rng.lo, a.rng.hi)
}

// takeN returns n distinct ports, releasing any already taken if it runs out.
func (a *portAllocator) takeN(n int) ([]int, error) {
	out := make([]int, 0, n)
	for i := 0; i < n; i++ {
		p, err := a.take()
		if err != nil {
			a.release(out...)
			return nil, err
		}
		out = append(out, p)
	}
	return out, nil
}
