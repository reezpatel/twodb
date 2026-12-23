package main

import (
	"context"
	"time"

	"github.com/shirou/gopsutil/v4/cpu"
	"github.com/shirou/gopsutil/v4/disk"
	"github.com/shirou/gopsutil/v4/host"
	"github.com/shirou/gopsutil/v4/mem"
	"github.com/shirou/gopsutil/v4/net"
)

// Host telemetry is collected by the runner, never by executing commands through Dispatch.
type hostStats struct {
	Hostname string       `json:"hostname"`
	OS       string       `json:"os"`
	Platform string       `json:"platform"`
	Version  string       `json:"version"`
	CPU      cpuStats     `json:"cpu"`
	Memory   memoryStats  `json:"memory"`
	Disks    []diskStats  `json:"disks"`
	Network  networkStats `json:"network"`
}

type cpuStats struct {
	Cores       int     `json:"cores"`
	Model       string  `json:"model"`
	UsedPercent float64 `json:"usedPercent"`
}

type memoryStats struct {
	TotalBytes  uint64  `json:"totalBytes"`
	UsedBytes   uint64  `json:"usedBytes"`
	UsedPercent float64 `json:"usedPercent"`
}

type networkStats struct {
	ReceiveBytesPerSecond  float64 `json:"receiveBytesPerSecond"`
	TransmitBytesPerSecond float64 `json:"transmitBytesPerSecond"`
}

type diskStats struct {
	Name        string  `json:"name"`
	Mountpoint  string  `json:"mountpoint"`
	TotalBytes  uint64  `json:"totalBytes"`
	UsedBytes   uint64  `json:"usedBytes"`
	UsedPercent float64 `json:"usedPercent"`
}

func collectHostStats() hostStats {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	stats := hostStats{}
	if info, err := host.InfoWithContext(ctx); err == nil {
		stats.Hostname = info.Hostname
		stats.OS = info.OS
		stats.Platform = info.Platform
		stats.Version = info.PlatformVersion
	}
	if cores, err := cpu.CountsWithContext(ctx, true); err == nil {
		stats.CPU.Cores = cores
	}
	if info, err := cpu.InfoWithContext(ctx); err == nil && len(info) > 0 {
		stats.CPU.Model = info[0].ModelName
	}
	if percent, err := cpu.PercentWithContext(ctx, 200*time.Millisecond, false); err == nil && len(percent) > 0 {
		stats.CPU.UsedPercent = percent[0]
	}
	if usage, err := mem.VirtualMemoryWithContext(ctx); err == nil {
		stats.Memory = memoryStats{TotalBytes: usage.Total, UsedBytes: usage.Used, UsedPercent: usage.UsedPercent}
	}
	if before, err := net.IOCountersWithContext(ctx, false); err == nil && len(before) > 0 {
		started := time.Now()
		time.Sleep(200 * time.Millisecond)
		if after, err := net.IOCountersWithContext(ctx, false); err == nil && len(after) > 0 {
			elapsed := time.Since(started).Seconds()
			if elapsed > 0 && after[0].BytesRecv >= before[0].BytesRecv && after[0].BytesSent >= before[0].BytesSent {
				stats.Network.ReceiveBytesPerSecond = float64(after[0].BytesRecv-before[0].BytesRecv) / elapsed
				stats.Network.TransmitBytesPerSecond = float64(after[0].BytesSent-before[0].BytesSent) / elapsed
			}
		}
	}
	if partitions, err := disk.PartitionsWithContext(ctx, false); err == nil {
		for _, partition := range partitions {
			usage, err := disk.UsageWithContext(ctx, partition.Mountpoint)
			if err != nil || usage.Total == 0 {
				continue
			}
			stats.Disks = append(stats.Disks, diskStats{
				Name: partition.Device, Mountpoint: partition.Mountpoint,
				TotalBytes: usage.Total, UsedBytes: usage.Used, UsedPercent: usage.UsedPercent,
			})
		}
	}
	return stats
}
