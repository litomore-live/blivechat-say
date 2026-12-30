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
	c := &console{desktop: &Desktop{}, current: snapshot{Config: cfg}, changes: object{}}
	prefs := filepath.Join(t.TempDir(), "locale")
	view := ui.NewTester(func() {
		c.initSignals()
		c.connection.Set(Status{State: "idle", Port: 3218})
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

func TestServiceDirectory(t *testing.T) {
	c := &console{}
	view := ui.NewTester(func() {
		c.initSignals()
		c.locale = ui.NewSignal("简体中文")
		c.serviceDirectory([]provider{
			{ID: "native", Name: "系统音色"},
			{ID: "fish", Name: "Fish Audio", Env: []string{"FISH_AUDIO_S3_PRO_FREE_API_KEY"}},
			{ID: "mimo", Name: "Xiaomi MiMo", Model: "mimo-v2.5-tts", Env: []string{"MIMO_API_KEY"}, Missing: []string{"MIMO_API_KEY"}},
		})
	}, 240, 510)
	defer view.Close()
	click := func(text string) {
		t.Helper()
		if err := view.Click(text); err != nil {
			t.Fatalf("click %s: %v, text %q", text, err, view.Texts())
		}
		view.Frame()
	}
	click("全部服务")
	click("未配置")
	if view.HasText("Fish Audio") || !view.HasText("Xiaomi MiMo") {
		t.Fatalf("credential filter: %q", view.Texts())
	}
	click("Xiaomi MiMo")
	click("搜索语音服务")
	view.Type("V2.5")
	view.Frame()
	if !view.HasText("Xiaomi MiMo") {
		t.Fatalf("model search: %q", view.Texts())
	}
	view.Type("x")
	view.Frame()
	if !view.HasText("没有匹配的服务") || c.service.Peek() != "mimo" || c.dirty.Peek() {
		t.Fatalf("filtering changed the selection or draft: %q", view.Texts())
	}
}

func TestSpeechLayoutAndGainEditing(t *testing.T) {
	gains := object{"native": 1.0, "edge": 1.0, "fish": 1.0}
	c := &console{current: snapshot{Config: object{"default": object{"playbackGains": gains}}}}
	view := ui.NewTester(func() {
		c.initSignals()
		c.locale = ui.NewSignal("English")
		c.sample = ui.NewSignal("")
		c.speech()
	}, 940, 506)
	defer view.Close()
	for _, width := range []float32{940, 1120, 1600} {
		view.Resize(width, 540)
		view.Frame()
		left, ok := view.Find("Default voice")
		right, found := view.Find("Playback gain")
		if !ok || !found || left.Y != right.Y || left.X+left.W >= right.X || right.X+right.W > width || right.X-left.X > 530 {
			t.Fatalf("columns at width %v: %+v %+v", width, left, right)
		}
	}
	if c.audioDirty || c.dirty.Peek() {
		t.Fatal("layout changes edited gain")
	}
	if err := view.Focus("macOS gain value"); err != nil {
		t.Fatal(err)
	}
	view.Key(ui.Cmd, ui.KeyA)
	view.Type("0.735")
	view.Frame()
	if gains["native"] != 0.735 || !c.audioDirty || !c.dirty.Peek() {
		t.Fatalf("typed gain: %v", gains)
	}
	if err := view.Focus("macOS gain"); err != nil {
		t.Fatal(err)
	}
	view.Key(0, ui.KeyEnd)
	view.Frame()
	if gains["native"] != 2.0 || gains["edge"] != 1.0 || gains["fish"] != 1.0 {
		t.Fatalf("slider: %v", gains)
	}
}

func TestLogTable(t *testing.T) {
	c := &console{}
	failure := logItem{ID: 1, Type: "system", Content: "speechFailed"}
	failure.Details.Reason = "请求超时"
	failure.Details.ReasonEn = "Timed out"
	failure.Details.Message = "原始弹幕"
	entries := []logItem{
		{ID: 3, Type: "text", Author: "Mika", Room: 12345, Content: "第一行\n第二行"},
		{ID: 2, Type: "like", Author: "Ada", Room: 12345},
		failure,
	}
	view := ui.NewTester(func() {
		applyTheme()
		c.locale = ui.NewSignal("简体中文")
		c.logTable(ui.NewSignal(&historyPage{Entries: entries}), map[string]string{"text": "普通弹幕", "like": "点赞", "system": "系统"})
	}, 892, 260)
	defer view.Close()
	view.Frame()
	for _, label := range []string{"时间", "事件类型", "观众", "消息内容", "直播间", "第一行 第二行", "点赞了直播间", "语音播报失败 · 请求超时 · 原始弹幕"} {
		if !view.HasText(label) {
			t.Fatalf("missing %q: %q", label, view.Texts())
		}
	}
	message, _ := view.Find("第一行 第二行")
	next, _ := view.Find("点赞了直播间")
	room, ok := view.Find("#12345")
	if !ok || message.H >= next.Y-message.Y || message.X != next.X || room.X <= message.X || room.X+room.W > 892 {
		t.Fatalf("expected a single aligned row: %+v %+v %+v", message, next, room)
	}
}

func TestLauncherServiceActions(t *testing.T) {
	for _, tt := range []struct{ state, action string }{
		{"idle", "停止服务"}, {"live", "停止服务"}, {"stopping", ""}, {"stopped", "启动服务"}, {"failed", "启动服务"},
	} {
		t.Run(tt.state, func(t *testing.T) {
			d := &Desktop{status: Status{State: tt.state, Port: 3218}}
			view := ui.NewTester(func() { d.launcher(nil) }, 438, 436)
			defer view.Close()
			for _, label := range []string{"启动服务", "停止服务"} {
				if view.HasText(label) != (tt.action == label) {
					t.Fatalf("unexpected service action: %q", view.Texts())
				}
			}
			if view.HasText("断开当前房间") != d.Status().activeRoom() {
				t.Fatalf("unexpected room action: %q", view.Texts())
			}
			for _, label := range []string{"语音控制台", "BLiveChat ↗"} {
				info, found := view.AccessNamed(label)
				if !found || info.Disabled == d.Status().ready() || info.Offscreen {
					t.Fatalf("unexpected %s state: %+v", label, info)
				}
			}
		})
	}
}
