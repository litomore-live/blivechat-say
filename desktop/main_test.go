package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

type messages struct{ bytes.Buffer }

func (*messages) Close() error { return nil }

func TestConnectionCommands(t *testing.T) {
	out := &messages{}
	d := &Desktop{input: out}
	if d.Connect("room", "123") == nil {
		t.Fatal("accepted room before startup")
	}
	d.status = Status{State: "idle", Port: 3218}
	for _, request := range [][2]string{{"room", "abc"}, {"room", "0"}, {"room", "-3"}, {"auth", ""}, {"auth", "a b"}, {"other", "123"}} {
		if d.Connect(request[0], request[1]) == nil {
			t.Errorf("accepted invalid command %v", request)
		}
	}
	if out.Len() != 0 {
		t.Fatal("invalid command reached host")
	}
	if err := d.Connect("auth", " test-code "); err != nil {
		t.Fatal(err)
	}
	var request struct{ Kind, Value string }
	if err := json.Unmarshal(out.Bytes(), &request); err != nil || request.Kind != "auth" || request.Value != "test-code" {
		t.Fatalf("unexpected request: %v %v", request, err)
	}
	if d.Status().Room != "" {
		t.Fatal("identity leaked into status")
	}
	d.status.State = "live"
	if d.Connect("room", "123") == nil {
		t.Fatal("replaced active room without disconnecting")
	}
	out.Reset()
	if err := d.Connect("stop", "ignored"); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(out.Bytes(), &request); err != nil || request.Kind != "stop" || request.Value != "" {
		t.Fatalf("unexpected disconnect: %v %v", request, err)
	}
}

func TestLocalServiceLifecycle(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "python/bin")
	if err := os.MkdirAll(bin, 0700); err != nil {
		t.Fatal(err)
	}
	// Imitate the host's status stream, including a late update after EOF.
	script := `#!/bin/sh
echo '{"state":"idle","port":3218}'
cat >/dev/null
echo '{"state":"live","port":3218,"room":"123"}'
sleep 0.1
`
	if err := os.WriteFile(filepath.Join(bin, "python3.12"), []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	d := &Desktop{dir: dir, resources: dir}
	defer d.stop()
	wait := func(state string) {
		t.Helper()
		for limit := time.Now().Add(3 * time.Second); time.Now().Before(limit); {
			if d.Status().State == state {
				return
			}
			time.Sleep(5 * time.Millisecond)
		}
		t.Fatalf("wanted %s, got %+v", state, d.Status())
	}
	if err := d.start(); err != nil {
		t.Fatal(err)
	}
	wait("idle")
	if d.start() == nil {
		t.Fatal("started two hosts")
	}
	go d.stop()
	wait("stopping")
	if d.start() == nil || d.Connect("room", "123") == nil {
		t.Fatal("accepted commands during shutdown")
	}
	wait("stopped")
	if !d.Status().canStart() || d.Status().ready() {
		t.Fatal("stopped service cannot be restarted")
	}
	if err := d.start(); err != nil {
		t.Fatal(err)
	}
	wait("idle")
	d.stop()
	wait("stopped")
}
