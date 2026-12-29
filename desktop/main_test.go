package main

import (
	"bytes"
	"encoding/json"
	"testing"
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
