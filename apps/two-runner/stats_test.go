package main

import "testing"

func TestCollectHostStats(t *testing.T) {
	stats := collectHostStats()
	if stats.Hostname == "" {
		t.Fatal("expected the host name")
	}
	if stats.OS == "" {
		t.Fatal("expected the operating system")
	}
	if stats.CPU.Cores < 1 {
		t.Fatalf("expected at least one CPU core, got %d", stats.CPU.Cores)
	}
	if stats.CPU.UsedPercent < 0 || stats.CPU.UsedPercent > 100 {
		t.Fatalf("invalid CPU percentage %f", stats.CPU.UsedPercent)
	}
	if stats.Memory.TotalBytes == 0 || stats.Memory.UsedBytes > stats.Memory.TotalBytes {
		t.Fatalf("invalid memory stats: %+v", stats.Memory)
	}
	for _, disk := range stats.Disks {
		if disk.Mountpoint == "" || disk.TotalBytes == 0 || disk.UsedBytes > disk.TotalBytes {
			t.Fatalf("invalid disk stats: %+v", disk)
		}
		if disk.UsedPercent < 0 || disk.UsedPercent > 100 {
			t.Fatalf("invalid disk percentage %f", disk.UsedPercent)
		}
	}
}
