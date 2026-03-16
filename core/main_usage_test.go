package main

import "testing"

func nearEqual(left float64, right float64, epsilon float64) bool {
	delta := left - right
	if delta < 0 {
		delta = -delta
	}
	return delta <= epsilon
}

func TestParseTopUsageSnapshot(t *testing.T) {
	raw := `Processes: 614 total, 3 running, 610 sleeping, 3361 threads
Load Avg: 2.61, 3.93, 5.49
CPU usage: 12.44% user, 21.68% sys, 65.86% idle
PhysMem: 7244M used (1344M wired, 3475M compressor), 358M unused.
Networks: packets: 648507/742M in, 289073/68M out.`

	cpu, memUsed, memFree, rxBytes, txBytes := parseTopUsageSnapshot(raw)

	if !nearEqual(cpu.UserPct, 12.44, 0.0001) || !nearEqual(cpu.SysPct, 21.68, 0.0001) || !nearEqual(cpu.IdlePct, 65.86, 0.0001) {
		t.Fatalf("unexpected cpu values: %+v", cpu)
	}
	if !nearEqual(cpu.UsedPct, 34.12, 0.0001) {
		t.Fatalf("unexpected used pct: %f", cpu.UsedPct)
	}
	if !nearEqual(cpu.LoadAverage1, 2.61, 0.0001) || !nearEqual(cpu.LoadAverage5, 3.93, 0.0001) || !nearEqual(cpu.LoadAverage15, 5.49, 0.0001) {
		t.Fatalf("unexpected load averages: %+v", cpu)
	}
	if memUsed <= 0 || memFree <= 0 {
		t.Fatalf("expected parsed memory bytes, got used=%d free=%d", memUsed, memFree)
	}
	if rxBytes <= 0 || txBytes <= 0 {
		t.Fatalf("expected parsed network bytes, got rx=%d tx=%d", rxBytes, txBytes)
	}
}

func TestParseHumanBytes(t *testing.T) {
	cases := []struct {
		raw      string
		expected int64
	}{
		{"1K", 1024},
		{"1M", 1024 * 1024},
		{"1G", 1024 * 1024 * 1024},
		{"1.5M", 1572864},
		{"256", 256},
		{"0", 0},
		{"", 0},
		{"abc", 0},
	}

	for _, tc := range cases {
		got := parseHumanBytes(tc.raw)
		if got != tc.expected {
			t.Fatalf("parseHumanBytes(%q) expected %d got %d", tc.raw, tc.expected, got)
		}
	}
}

func TestExtractNamedFloat(t *testing.T) {
	line := `"PerformanceStatistics" = {"Device Utilization %"=27,"Renderer Utilization %"=25,"Tiler Utilization %"=26,"In use system memory"=224247808}`

	if got := extractNamedFloat(line, "Device Utilization %"); got != 27 {
		t.Fatalf("expected 27, got %f", got)
	}
	if got := extractNamedFloat(line, "Renderer Utilization %"); got != 25 {
		t.Fatalf("expected 25, got %f", got)
	}
	if got := extractNamedFloat(line, "In use system memory"); got != 224247808 {
		t.Fatalf("expected 224247808, got %f", got)
	}
}
