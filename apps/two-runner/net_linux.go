//go:build linux

package main

import (
	"fmt"
	"net"
	"os"
	"os/exec"
	"syscall"
	"unsafe"
)

// Per-VM outbound networking (enabled with --vm-net / TWO_RUNNER_VM_NET=true).
//
// Each VM gets a tap device and a point-to-point /30 carved out of 172.16.0.0/16
// (VM n -> 172.16.(n+1).0/30: host .1, guest .2, assigned by udhcpc in the guest).
// Traffic is masqueraded onto the host's default route, so guests get outbound
// internet without any bridge, DHCP server or host address allocation. The runner
// only needs CAP_NET_ADMIN (granted by the NixOS module) — no root.
//
// Deleting the tap also removes its addr/routes and the exact iptables rules
// added here (they are deleted with the same arguments on teardown).

const (
	tunDevice     = "/dev/net/tun"
	iffTap        = 0x0002
	iffNoPI       = 0x1000
	tunSetIFF     = 0x400454ca // TUNSETIFF
	ifNameSize    = 16
	vmMaxTaps     = 253 // one /24 of tap subnets
	vmMasqComment = "twodb-vm"
)

type tapDevice struct {
	name     string
	guestMAC string
	// everything teardown() must undo
	hostCIDR   string
	masqArgs   []string // iptables -A args (minus "-A"), for -D
	filterArgs []string
}

// setupTap creates and wires tap fc-vm<n> for the VM with tap index n
// (cid-3). Idempotent: a tap with that name is reused, and each iptables rule
// is checked (-C) before it is added (-A).
func setupTap(idx int) (*tapDevice, error) {
	if idx < 0 || idx > vmMaxTaps {
		return nil, fmt.Errorf("tap index %d out of range", idx)
	}
	name := fmt.Sprintf("fc-vm%d", idx)
	subnet := idx + 1
	hostIP := fmt.Sprintf("172.16.%d.1", subnet)
	hostCIDR := hostIP + "/30"
	mac := fmt.Sprintf("02:fc:ac:10:%02x:02", subnet)

	t := &tapDevice{name: name, guestMAC: mac, hostCIDR: hostCIDR}
	t.masqArgs = []string{"-t", "nat", "-A", "POSTROUTING", "-s", hostCIDR, "-j", "MASQUERADE", "-m", "comment", "--comment", vmMasqComment}
	t.filterArgs = []string{"-A", "FORWARD", "-i", name, "-j", "ACCEPT", "-m", "comment", "--comment", vmMasqComment}

	existed, err := ensureTap(name)
	if err != nil {
		return nil, err
	}
	if err := run("ip", "link", "set", "dev", name, "up"); err != nil {
		if !existed {
			deleteTap(name)
		}
		return nil, fmt.Errorf("tap %s up: %w", name, err)
	}
	if err := run("ip", "addr", "replace", hostCIDR, "dev", name); err != nil {
		t.teardown()
		return nil, fmt.Errorf("tap %s addr: %w", name, err)
	}
	if err := enableIPv4Forwarding(); err != nil {
		t.teardown()
		return nil, err
	}
	if err := iptablesEnsure(t.masqArgs); err != nil {
		t.teardown()
		return nil, fmt.Errorf("masquerade: %w", err)
	}
	if err := iptablesEnsure(t.filterArgs); err != nil {
		t.teardown()
		return nil, fmt.Errorf("forward: %w", err)
	}
	return t, nil
}

// teardown removes the iptables rules and the tap (which also drops its
// address and routes). Best-effort: every step's error is ignored so one
// failure doesn't leak the rest.
func (t *tapDevice) teardown() {
	iptablesDelete(t.masqArgs)
	iptablesDelete(t.filterArgs)
	deleteTap(t.name)
}

// ensureTap creates the tap if absent. Returns whether it already existed
// (e.g. leaked by a killed runner — reuse is fine, the next lines are
// idempotent).
func ensureTap(name string) (bool, error) {
	if _, err := net.InterfaceByName(name); err == nil {
		return true, nil
	}
	fd, err := syscall.Open(tunDevice, syscall.O_RDWR, 0)
	if err != nil {
		return false, fmt.Errorf("open %s: %w", tunDevice, err)
	}
	// struct ifreq { char name[16]; short flags; ... }
	var ifr [ifNameSize + 64]byte
	copy(ifr[:ifNameSize], name)
	*(*uint16)(unsafe.Pointer(&ifr[ifNameSize])) = iffTap | iffNoPI
	_, _, errno := syscall.Syscall(syscall.SYS_IOCTL, uintptr(fd), tunSetIFF, uintptr(unsafe.Pointer(&ifr[0])))
	syscall.Close(fd)
	if errno != 0 {
		return false, fmt.Errorf("create tap %s: %v", name, errno)
	}
	return false, nil
}

func deleteTap(name string) {
	_ = run("ip", "link", "del", name)
}

func enableIPv4Forwarding() error {
	return os.WriteFile("/proc/sys/net/ipv4/ip_forward", []byte("1\n"), 0o644)
}

// iptablesEnsure adds a rule unless it already exists.
func iptablesEnsure(addArgs []string) error {
	check := append([]string{}, addArgs...)
	for i, a := range check {
		if a == "-A" {
			check[i] = "-C"
			break
		}
	}
	if err := run("iptables", check...); err == nil {
		return nil // already there (e.g. leaked by a previous run)
	}
	return run("iptables", addArgs...)
}

func iptablesDelete(addArgs []string) {
	del := append([]string{}, addArgs...)
	for i, a := range del {
		if a == "-A" {
			del[i] = "-D"
			break
		}
	}
	_ = run("iptables", del...)
}

// netRateLimiter caps each guest NIC at 100 Mbps with a 10 MB burst bucket.
func netRateLimiter() map[string]any {
	return map[string]any{"bandwidth": map[string]any{"size": 10 * 1024 * 1024, "refill_time": 100}}
}

func run(name string, args ...string) error {
	cmd := exec.Command(name, args...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("%s %v: %v: %s", name, args, err, out)
	}
	return nil
}
