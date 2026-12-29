package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/egoist/mygo/ui"
)

func TestNativeConsole(t *testing.T) {
	cfg := object{"users": object{"Mika": object{}}, "default": object{"playbackGains": object{}}, "events": object{"text": true}}
	c := &console{desktop: &Desktop{}, api: api{base: "http://127.0.0.1:3218/"}, current: snapshot{Config: cfg}, changes: object{}, voices: map[string][]voice{}}
	prefs := filepath.Join(t.TempDir(), "locale")
	view := ui.NewTester(func() {
		c.initSignals()
		c.locale = ui.NewSignal("简体中文")
		c.sample = ui.NewSignal("")
		ui.DynamicOn(c.locale.Get, func(_ string) { c.layout(prefs) })
	}, 1120, 780)
	defer view.Close()
	checkNavigation := func() {
		t.Helper()
		var y, right float32
		for i, page := range pages {
			label := c.name(page)
			r, found := view.Find(label)
			if i == 0 {
				y = r.Y
			}
			if !found || r.W <= 0 || r.X < right || r.Y != y {
				t.Fatalf("missing, wrapped or overlapping tab %q: %+v", label, r)
			}
			right = r.X + r.W
		}
		open, ok := view.Find(c.t("浏览器打开 ↗", "Open in browser ↗"))
		if !ok || open.X < right || open.X+open.W > 940 {
			t.Fatalf("browser action does not fit after navigation: %+v", open)
		}
	}
	view.Resize(940, 630)
	view.Frame()
	checkNavigation()
	click := func(label string) {
		t.Helper()
		if err := view.Click(label); err != nil {
			t.Fatalf("click %s: %v, text %q", label, err, view.Texts())
		}
		view.Frame()
	}
	click("Mika")
	if !view.HasText("锁定音色") {
		t.Fatal("viewer editor did not open")
	}
	click("播报事件")
	click("普通弹幕")
	if !c.dirty.Peek() || obj(cfg, "events")["text"] != false {
		t.Fatal("switch did not update draft")
	}
	click("语音服务")
	click("允许观众用 /voice 换音")
	if !includes(cfg, "voiceCommandProviders", "native") {
		t.Fatal("command authorization did not update")
	}
	click("换音规则")
	click("音色与试听")
	click("简体中文")
	click("English")
	checkNavigation()
	if !view.HasText("Default voice") || !view.HasText("Unsaved") {
		t.Errorf("translation lost draft: %q", view.Texts())
	}
}

func TestNativeSettingsRequest(t *testing.T) {
	original := object{"default": object{"voice": "Alex", "playbackGains": object{"native": 0.8}}, "fishAudioVoices": object{}, "users": object{}}
	s := snapshot{Revision: "rules", AudioRevision: "audio", Config: original}
	if _, has := s.update(nil, false)["audio"]; has {
		t.Fatal("sent untouched audio settings")
	}
	req := s.update(object{"Ada": object{"previous": nil, "voice": "Alex"}}, true)
	if obj(obj(req, "config"), "default")["playbackGains"] != nil || obj(req, "config")["fishAudioVoices"] != nil {
		t.Fatal("audio fields written into rules")
	}
	if obj(original, "default")["playbackGains"] == nil || original["fishAudioVoices"] == nil {
		t.Fatal("mutated loaded settings")
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/settings" || r.Method != "PUT" || r.Header.Get("Content-Type") != "application/json" {
			t.Errorf("wrong request: %s %s", r.Method, r.URL)
		}
		var body object
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		if body["revision"] != "rules" || obj(body, "audio")["revision"] != "audio" || obj(obj(body, "voiceChanges"), "Ada")["voice"] != "Alex" {
			t.Error("lost revisions or viewer changes")
		}
		w.WriteHeader(409)
		_, _ = w.Write([]byte(`{"error":"conflict","errorZh":"冲突"}`))
	}))
	defer server.Close()
	data, _ := json.Marshal(req)
	a := api{ctx: context.Background(), base: server.URL + "/"}
	if err := a.request("settings", data, nil, true); err == nil || err.Error() != "冲突 · HTTP 409" {
		t.Fatalf("lost conflict: %v", err)
	}
}
