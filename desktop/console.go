package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

type console struct {
	api                                      api
	cancel                                   context.CancelFunc
	connection                               *ui.Signal[Status]
	window                                   *mygo.Window
	desktop                                  *Desktop
	page, locale, message, selected, service *ui.Signal[string]
	dirty, busy, playing, alert              *ui.Signal[bool]
	render, catalog                          *ui.Signal[int]
	current                                  snapshot
	voices                                   map[string][]voice
	loading                                  map[string]bool
	changes                                  object
	audioDirty                               bool
	sample                                   *ui.Signal[string]
	live                                     *ui.Signal[map[string]viewer]
	fallback                                 any
	refreshing                               bool
}
type section struct{ key, zh, en string }

var pages = []section{
	{"viewers", "观众管理", "Viewers"}, {"voice", "音色与试听", "Voices"}, {"services", "语音服务", "Services"},
	{"events", "播报事件", "Events"}, {"rules", "换音规则", "Voice rules"}, {"history", "运行日志", "Activity log"},
}

func (c *console) t(zh, en string) string {
	if c.locale.Peek() == "简体中文" {
		return zh
	}
	return en
}
func (c *console) name(p section) string          { return c.t(p.zh, p.en) }
func (c *console) notify(msg string, failed bool) { c.alert.Set(failed); c.message.Set(msg) }
func (c *console) edit()                          { c.dirty.Set(true); c.message.Set("") }
func (c *console) rebuild()                       { c.render.Set(c.render.Peek() + 1) }
func (c *console) update()                        { c.edit(); c.rebuild() }
func (c *console) confirm(zh, en string) bool {
	res, err := mygo.Dialog.Message(mygo.MessageOptions{Parent: c.window, Title: "LitoMore Live", Message: c.t(zh, en), Buttons: []string{c.t("取消", "Cancel"), c.t("继续", "Continue")}, DefaultButton: 0, CancelButton: 0})
	return err == nil && res.Button == 1
}

// Capture the connection as well as the payload. A stopped service can be
// started again in the same window while a request is in flight.
func (c *console) send(path string, payload object, dest any, finish func(error)) {
	client := c.api
	if client.ctx == nil || client.ctx.Err() != nil {
		return
	}
	var data []byte
	if payload != nil {
		var err error
		data, err = json.Marshal(payload)
		if err != nil {
			finish(err)
			return
		}
	}
	owner := ui.Current()
	zh := c.locale.Peek() == "简体中文"
	go func() {
		err := client.request(path, data, dest, zh)
		if client.ctx.Err() != nil {
			return
		}
		owner.Post(func() {
			if client.ctx.Err() == nil {
				finish(err)
			}
		})
	}()
}

func (c *console) settings(save bool) {
	if c.busy.Peek() {
		return
	}
	if !save && c.dirty.Peek() && !c.confirm("放弃未保存的更改并重新载入？", "Discard changes and reload?") {
		return
	}
	var body object
	if save {
		body = c.current.update(c.changes, c.audioDirty)
	}
	var next snapshot
	c.busy.Set(true)
	c.notify("", false)
	c.send("settings", body, &next, func(err error) {
		c.busy.Set(false)
		if err != nil {
			c.notify(err.Error(), true)
			return
		}
		if next.Config == nil || next.Revision == "" || obj(next.Config, "default") == nil {
			c.notify(c.t("无法识别配置", "Invalid settings response"), true)
			return
		}
		restart := save && c.current.Config["followWebFallback"] != c.fallback
		c.current = next
		c.fallback = next.Config["followWebFallback"]
		c.dirty.Set(false)
		c.changes = object{}
		c.audioDirty = false
		c.rebuild()
		if save {
			c.live.Set(next.ViewerState)
			c.notify(c.t("设置已保存", "Settings saved"), false)
			if restart {
				c.notify(c.t("已保存，重启服务后生效", "Saved. Restart the host to apply."), false)
			}
		} else {
			c.refreshViewers()
		}
	})
}

func (c *console) loadVoices(id string) {
	if c.loading[id] {
		return
	}
	c.loading[id] = true
	c.catalog.Set(c.catalog.Peek() + 1)
	var rows []voice
	c.send("voices?source="+id, nil, &rows, func(err error) {
		c.loading[id] = false
		if err != nil {
			c.notify(err.Error(), true)
		} else {
			c.voices[id] = rows
		}
		c.catalog.Set(c.catalog.Peek() + 1)
	})
}

func (d *Desktop) newConsole(title string) *mygo.Window {
	c := &console{desktop: d}
	c.window = mygo.NewWindow(mygo.WindowOptions{Title: title, Width: 1120, Height: 780, MinWidth: 940, MinHeight: 630,
		Frameless: true, CornerRadius: 18, Content: ui.View(c.view)})
	c.window.OnClose(func(e *mygo.CloseEvent) {
		if d.mode == "attach" && !e.Quitting && d.tray != nil {
			e.PreventDefault()
			c.window.Hide()
			return
		}
		if c.dirty != nil && c.dirty.Peek() && !c.confirm("放弃未保存的更改？", "Discard unsaved changes?") {
			e.PreventDefault()
		}
	})
	c.window.OnClosed(func() {
		if c.cancel != nil {
			c.cancel()
		}
	})
	return c.window
}

func (c *console) initSignals() {
	applyTheme()
	c.voices = map[string][]voice{}
	c.loading = map[string]bool{}
	c.connection = ui.NewSignal(Status{State: "starting"})
	c.page = ui.NewSignal("viewers")
	c.selected = ui.NewSignal("")
	c.service = ui.NewSignal("native")
	c.message = ui.NewSignal("")
	c.busy = ui.NewSignal(false)
	c.dirty = ui.NewSignal(false)
	c.playing = ui.NewSignal(false)
	c.alert = ui.NewSignal(false)
	c.render = ui.NewSignal(0)
	c.catalog = ui.NewSignal(0)
	c.live = ui.NewSignalFunc(map[string]viewer{}, nil)
}
func (c *console) view() {
	c.initSignals()
	home, _ := os.UserConfigDir()
	prefs := filepath.Join(home, "LitoMore Live", "language")
	if dev := os.Getenv("BLIVECHAT_SAY_DEV_DIR"); mygo.IsDev() && dev != "" {
		prefs = filepath.Join(dev, "language")
	}
	lang, _ := os.ReadFile(prefs)
	code := "简体中文"
	if string(lang) == "English" {
		code = "English"
	}
	c.locale = ui.NewSignal(code)
	c.sample = ui.NewSignal("")
	ui.DynamicOn(c.locale.Get, func(_ string) { c.layout(prefs) })
	ui.Current().Post(c.syncConnection)
	every(500*time.Millisecond, c.syncConnection)
	every(3*time.Second, func() {
		if c.connection.Peek().ready() && c.page.Peek() == "viewers" && !c.busy.Peek() && c.window.IsVisible() {
			c.refreshViewers()
		}
	})
}

func (c *console) syncConnection() {
	next, prev := c.desktop.Status(), c.connection.Peek()
	// Room changes don't affect an open settings page.
	if next == prev || (next.ready() && prev.ready() && next.Port == prev.Port) {
		return
	}
	if c.cancel != nil {
		c.cancel()
		c.cancel = nil
		c.refreshing = false
		clear(c.loading)
		c.busy.Set(false)
		c.playing.Set(false)
		c.notify("", false)
	}
	if next.ready() {
		c.api.base = next.url()
		c.api.ctx, c.cancel = context.WithCancel(context.Background())
		if !c.dirty.Peek() {
			c.settings(false)
		} else {
			c.refreshViewers()
		}
		c.loadVoices("native")
		c.loadVoices("fish")
	}
	c.connection.Set(next)
}

func (c *console) unavailable(st Status) {
	ui.Column().Style(flex, s.Align(s.Center), s.Justify(s.Center), s.Gap(16)).Children(func() {
		ui.Image(radio).Style(s.Width(100), s.Height(60))
		switch {
		case c.desktop.mode == "attach":
			if st.State == "starting" {
				ui.Text(c.t("正在检查 3210 服务…", "Checking port 3210…")).Style(note)
				return
			}
			ui.Text(c.t("直连服务离线", "Service offline")).Style(bold, s.FontSize(21))
			ui.Text(c.t("请在原 BLiveChat 中启动语音服务。控制台会自动重连。", "Start the speech service in BLiveChat. The console will reconnect automatically.")).Style(note)
			primary(c.t("立即重试", "Retry now")).OnClick(func() { c.desktop.checkConsole(true); c.syncConnection() })
		case st.State == "starting":
			ui.Text(c.t("正在启动本地服务…", "Starting local services…")).Style(note)
		case st.State == "stopping":
			ui.Text(c.t("正在停止本地服务…", "Stopping local services…")).Style(note)
		default:
			ui.Text(c.t(stateNames[st.State], "Local services unavailable")).Style(bold, s.FontSize(21))
			primary(c.t("启动服务", "Start services")).OnClick(func() {
				if err := c.desktop.start(); err != nil {
					c.notify(err.Error(), true)
				}
				c.syncConnection()
			})
		}
	})
}

func (c *console) layout(prefs string) {
	ui.Column().Style(full, s.Background(paper), s.TextColor(ink)).Children(func() {
		c.toolbar(prefs)
		c.navigation()
		ui.Show(func() bool { return c.message.Get() != "" }, func() {
			ui.Row().Style(across, s.Padding(8, 24), s.Background(white)).Children(func() {
				ui.Text(c.message).Style(flex, s.TextColor(func() s.Color {
					if c.alert.Get() {
						return red
					}
					return purple
				}))
				button("×").Label("Dismiss").OnClick(func() { c.message.Set("") })
			})
		})
		ui.DynamicOn(func() string {
			return fmt.Sprint(c.page.Get(), c.locale.Get(), c.render.Get(), c.busy.Get(), c.connection.Get().State)
		}, func(_ string) {
			if st := c.connection.Peek(); !st.ready() {
				c.unavailable(st)
				return
			}
			if c.busy.Peek() || c.current.Config == nil {
				ui.Column().Style(flex, s.Align(s.Center), s.Justify(s.Center), s.Gap(18)).Children(func() {
					ui.Image(radio).Style(s.Width(100), s.Height(60))
					if c.busy.Peek() {
						ui.Text(c.t("正在同步设置…", "Syncing settings…")).Style(note)
					} else {
						button(c.t("重新连接", "Retry")).OnClick(func() { c.settings(false) })
					}
				})
				return
			}
			switch c.page.Peek() {
			case "viewers":
				c.viewers()
			case "services":
				c.services()
			case "history":
				c.history()
			case "voice":
				c.speech()
			case "events":
				c.events()
			case "rules":
				c.rules()
			}
		})
	})
}

func (c *console) toolbar(prefs string) {
	ui.Row().DragWindow().Style(across, s.Padding(12, 22), s.Gap(10), s.Background(lilac), s.BorderColor(ink), s.BorderWidth(0, 0, 2, 0)).Draw(grid).Children(func() {
		lights(c.window)
		ui.Row().Style(across, s.Padding(0, 8, 0, 14)).Children(func() {
			ui.Image(logo).Style(s.Size(26))
			ui.Text("LitoMore Live").Style(bold, s.FontSize(17))
		})
		badge, color := white, purple
		if c.desktop.mode == "attach" {
			badge, color = yellow, ink
		}
		ui.Text(c.connectionLabel).Style(bold, s.FontSize(12), s.Background(badge), s.TextColor(color), s.Radius(5), s.Padding(5, 9))
		spacer()
		ui.Text(func() string {
			if c.busy.Get() {
				return c.t("同步中…", "Syncing…")
			}
			if c.dirty.Get() {
				return c.t("未保存", "Unsaved")
			}
			return ""
		}).Style(note)
		ui.Select(c.locale, []string{"简体中文", "English"}).Style(dropdown).Label("Language").OnChange(func() {
			_ = os.WriteFile(prefs, []byte(c.locale.Peek()), 0600)
		}).Style(s.Width(116), s.Height(36))
		disabled := func() bool { return !c.connection.Get().ready() || c.busy.Get() }
		button(func() string { return c.t("重新载入", "Reload") }).Disabled(disabled).Style(s.Height(36)).OnClick(func() { c.settings(false) })
		button(func() string { return c.t("保存设置", "Save") }).Style(s.Height(36), s.Background(pink), bold).Disabled(func() bool { return disabled() || !c.dirty.Get() }).OnClick(func() { c.settings(true) })
	})
}

func (c *console) connectionLabel() string {
	st := c.connection.Get()
	label := c.t("本地", "Local")
	switch c.desktop.mode {
	case "attach":
		label = c.t("直连 · 实时生效", "Live changes")
		if st.State == "starting" {
			label = c.t("直连 · 检查中", "Checking")
		} else if !st.ready() {
			label = c.t("直连 · 离线", "Offline")
		}
	case "clone":
		label = c.t("临时副本", "Snapshot")
	case "dev":
		label = c.t("开发", "Dev")
	}
	if st.Port > 0 {
		return fmt.Sprintf("%s · %d", label, st.Port)
	}
	return label
}

// Use the same six pixel icons and active-page styling as ui/src/pixels.tsx.
func (c *console) navigation() {
	press := float32(2)
	if ui.Untrack(ui.Current().Preferences).ReduceMotion {
		press = 0
	}
	ui.Row().Style(across, s.Padding(10, 20, 12, 20), s.Background(white), s.BorderColor(ink), s.BorderWidth(0, 0, 2, 0)).Children(func() {
		for _, p := range pages {
			label := c.name(p)
			tab := ui.ButtonBase().Label(label).OnClick(func() { c.page.Set(p.key) })
			ui.Effect(func() {
				if c.page.Get() == p.key {
					tab.Current(ui.CurrentPage)
				} else {
					tab.Current(ui.CurrentNone)
				}
			})
			tab.Style(across, s.Direction(s.Horizontal), s.Height(38), s.Padding(0, 10), stroke,
				s.Dynamic(func() s.Attr {
					if c.page.Get() == p.key {
						return s.Of(pop, s.Background(s.Hex("#DFCAFF")), s.Hover(s.Background(s.Hex("#E8DAFF"))))
					}
					return s.Of(s.Background(white), s.BorderColor(white), s.Hover(s.Background(paper)))
				}),
				s.Pressed(s.Translate(press, press), s.Shadow([]s.BoxShadow{}))).Children(func() {
				ui.Image(picture("nav-" + p.key)).Style(s.Size(22))
				ui.Text(label).Style(bold, s.FontSize(14))
			})
		}
		spacer()
		button(c.t("浏览器打开 ↗", "Open in browser ↗")).Disabled(func() bool { return !c.connection.Get().ready() }).OnClick(func() { go c.desktop.Open("browser") })
	})
}
