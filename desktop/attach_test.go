package main

import (
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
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
	d.stop()
	if d.input != out || d.start() == nil || !d.Status().ready() {
		t.Fatal("controlled a service in attach mode")
	}
	if d.Open("host") == nil || d.Open("logs") == nil {
		t.Fatal("exposed local host controls")
	}
}

func TestAttachConsoleReconnect(t *testing.T) {
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/settings":
			io.WriteString(w, `{"revision":"1","config":{"default":{},"users":{"Mika":{}}}}`)
		case "/api/voices":
			io.WriteString(w, "[]")
		case "/api/viewer-state":
			io.WriteString(w, "{}")
		default:
			t.Errorf("unexpected request %s", r.URL)
		}
	}))
	defer service.Close()
	d := &Desktop{mode: "attach", status: Status{State: "offline", Port: attachedPort}, lastCheck: time.Now()}
	c := &console{desktop: d}
	var owner *ui.Context
	view := ui.NewTester(func() {
		owner = ui.Current()
		c.initSignals()
		c.locale = ui.NewSignal("简体中文")
		c.layout("")
		owner.Post(c.syncConnection)
	}, 940, 630)
	defer view.Close()
	defer func() {
		if c.cancel != nil {
			c.cancel()
		}
	}()
	view.Frame()
	if !view.HasText("直连 · 离线 · 3210") || !view.HasText("立即重试") || view.HasText("启动服务") || c.api.ctx != nil {
		t.Fatalf("unexpected offline console: %q", view.Texts())
	}
	online := Status{State: "attached", Port: service.Listener.Addr().(*net.TCPAddr).Port}
	d.publish(online)
	owner.Post(c.syncConnection)
	for limit := time.Now().Add(2 * time.Second); time.Now().Before(limit) && !view.HasText("Mika"); {
		view.Frame()
		time.Sleep(5 * time.Millisecond)
	}
	if !view.HasText("Mika") {
		t.Fatalf("did not load on connection: %q", view.Texts())
	}
	session := c.api.ctx
	c.current.Config["maxLength"] = 88
	c.dirty.Set(true)
	d.publish(Status{State: "offline", Port: attachedPort})
	owner.Post(c.syncConnection)
	view.Frame()
	if save, ok := view.AccessNamed("保存设置"); !ok || !save.Disabled || session.Err() == nil || !view.HasText("立即重试") {
		t.Fatalf("lost connection: %q", view.Texts())
	}
	d.publish(online)
	owner.Post(c.syncConnection)
	view.Frame()
	if !view.HasText("Mika") || !view.HasText("未保存") || c.current.Config["maxLength"] != 88 || c.api.ctx.Err() != nil {
		t.Fatalf("draft lost after reconnect: %q", view.Texts())
	}
}
