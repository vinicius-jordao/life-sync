package main

import (
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
)

func TestParseLsofOutputTCPListening(t *testing.T) {
	raw := `COMMAND     PID   USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME
core      39690  hello   10u  IPv4 0x123456789abcdef0      0t0  12345 TCP 127.0.0.1:43123 (LISTEN)
node      40001  hello   12u  IPv4 0x123456789abcde11      0t0  12346 TCP *:7000 (LISTEN)
node      40002  hello   13u  IPv4 0x123456789abcde12      0t0  12347 TCP *:9000 (ESTABLISHED)`

	rows, err := parseLsofOutput(raw, "tcp")
	if err != nil {
		t.Fatalf("unexpected parse error: %v", err)
	}

	if len(rows) != 2 {
		t.Fatalf("expected 2 listening rows, got %d", len(rows))
	}

	if rows[0].Protocol != "tcp" || rows[0].Port != 43123 || rows[0].Host != "127.0.0.1" || rows[0].State != "LISTEN" {
		t.Fatalf("unexpected first row: %+v", rows[0])
	}

	if rows[1].Port != 7000 || rows[1].Host != "*" {
		t.Fatalf("unexpected wildcard row: %+v", rows[1])
	}
}

func TestParseLsofOutputUDPFiltersRemoteFlow(t *testing.T) {
	raw := `COMMAND     PID   USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME
mDNSResponder 73 _mdnsresponder   22u  IPv4 0x123456789abcdef0      0t0  22222 UDP *:5353
bootpd   120 root   8u  IPv4 0x123456789abcde11      0t0  22223 UDP 192.168.1.10:68->192.168.1.1:67`

	rows, err := parseLsofOutput(raw, "udp")
	if err != nil {
		t.Fatalf("unexpected parse error: %v", err)
	}

	if len(rows) != 1 {
		t.Fatalf("expected 1 UDP bound row, got %d", len(rows))
	}

	row := rows[0]
	if row.Protocol != "udp" || row.Port != 5353 || row.Host != "*" || row.State != "BOUND" {
		t.Fatalf("unexpected udp row: %+v", row)
	}
}

func TestParseLsofOutputIgnoresInvalidRows(t *testing.T) {
	raw := `COMMAND     PID   USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME
core      39690  hello   10u  IPv4 0x123456789abcdef0      0t0  33333 TCP invalid-entry`

	rows, err := parseLsofOutput(raw, "tcp")
	if err != nil {
		t.Fatalf("unexpected parse error: %v", err)
	}
	if len(rows) != 0 {
		t.Fatalf("expected 0 rows for invalid line, got %d", len(rows))
	}
}

func TestDedupeAndSortMacOSPorts(t *testing.T) {
	rows := []macOSPortEntry{
		{Protocol: "tcp", Port: 9000, ProcessName: "zeta", PID: 222, User: "hello", Host: "*", State: "LISTEN", Endpoint: "*:9000"},
		{Protocol: "tcp", Port: 7000, ProcessName: "alpha", PID: 100, User: "hello", Host: "127.0.0.1", State: "LISTEN", Endpoint: "127.0.0.1:7000"},
		{Protocol: "tcp", Port: 7000, ProcessName: "alpha", PID: 100, User: "hello", Host: "127.0.0.1", State: "LISTEN", Endpoint: "127.0.0.1:7000"},
		{Protocol: "udp", Port: 53, ProcessName: "dns", PID: 90, User: "root", Host: "*", State: "BOUND", Endpoint: "*:53"},
	}

	got := dedupeAndSortMacOSPorts(rows)
	expected := []macOSPortEntry{
		{Protocol: "udp", Port: 53, ProcessName: "dns", PID: 90, User: "root", Host: "*", State: "BOUND", Endpoint: "*:53"},
		{Protocol: "tcp", Port: 7000, ProcessName: "alpha", PID: 100, User: "hello", Host: "127.0.0.1", State: "LISTEN", Endpoint: "127.0.0.1:7000"},
		{Protocol: "tcp", Port: 9000, ProcessName: "zeta", PID: 222, User: "hello", Host: "*", State: "LISTEN", Endpoint: "*:9000"},
	}

	if !reflect.DeepEqual(got, expected) {
		t.Fatalf("unexpected dedupe/sort result\nexpected=%+v\ngot=%+v", expected, got)
	}
}

func TestHandleMacOSPortsRejectsInvalidProtocol(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/integrations/macos/ports?protocol=icmp", nil)
	rec := httptest.NewRecorder()

	handleMacOSPorts(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected status %d, got %d", http.StatusBadRequest, rec.Code)
	}
}
