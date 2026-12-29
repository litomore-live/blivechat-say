package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestAttachProbe(t *testing.T) {
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" {
			t.Errorf("unexpected method: %s", r.Method)
		}
		switch r.URL.Path {
		case "/":
			io.WriteString(w, "<title>blivechat-say · Speech console</title>")
		case "/redirect":
			http.Redirect(w, r, "/", http.StatusFound)
		default:
			io.WriteString(w, "<title>Other app</title>")
		}
	}))
	defer service.Close()
	if !consoleAvailable(service.URL) || consoleAvailable(service.URL+"/redirect") || consoleAvailable(service.URL+"/unknown") {
		t.Fatal("expected only the original console to be recognized")
	}
	service.Close()
	if consoleAvailable(service.URL) {
		t.Fatal("offline console marked available")
	}
}

func TestAttachDoesNotControlHost(t *testing.T) {
	out := &messages{}
	d := &Desktop{mode: "attach", input: out, status: Status{State: "attached", Port: attachedPort}, lastCheck: time.Now()}
	if s := d.Status(); !s.ready() || s.url() != "http://127.0.0.1:3210/" || s.Mode != "attach" {
		t.Fatalf("unexpected attach status %+v", s)
	}
	if d.Connect("room", "123") == nil || d.Connect("stop", "") == nil || out.Len() > 0 {
		t.Fatal("sent a room command in attach mode")
	}
	if d.Open("host") == nil || d.Open("logs") == nil {
		t.Fatal("exposed local host controls")
	}
}
