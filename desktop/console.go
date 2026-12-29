package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

type console struct {
	api                                      api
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

// Freeze request data before leaving the UI thread. All results are delivered
// to the owning window, even when another console has opened since.
func (c *console) send(path string, payload object, dest any, finish func(error)) {
	var data []byte
	if payload != nil {
		var err error
		data, err = json.Marshal(payload)
		if err != nil {
			finish(err)
			return
		}
	}
	zh := c.locale.Peek() == "简体中文"
	go func() {
		err := c.api.request(path, data, dest, zh)
		if c.api.ctx.Err() != nil {
			return
		}
		c.window.Update(func() {
			if c.api.ctx.Err() == nil {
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

func (d *Desktop) newConsole(title, url string) *mygo.Window {
	ctx, cancel := context.WithCancel(context.Background())
	c := &console{api: api{base: url, ctx: ctx}, desktop: d, voices: map[string][]voice{}, loading: map[string]bool{}}
	c.window = mygo.NewWindow(mygo.WindowOptions{Title: title, Width: 1120, Height: 780, MinWidth: 940, MinHeight: 630,
		Frameless: true, CornerRadius: 18, Content: ui.View(c.view)})
	c.window.OnClose(func(e *mygo.CloseEvent) {
		if c.dirty != nil && c.dirty.Peek() && !c.confirm("放弃未保存的更改？", "Discard unsaved changes?") {
			e.PreventDefault()
		}
	})
	c.window.OnClosed(cancel)
	return c.window
}

func (c *console) initSignals() {
	applyTheme()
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
	ui.Current().Post(func() { c.settings(false); c.loadVoices("native"); c.loadVoices("fish") })
	every(3*time.Second, func() {
		if c.page.Peek() == "viewers" && !c.busy.Peek() && c.window.IsVisible() {
			c.refreshViewers()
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
		ui.DynamicOn(func() string { return fmt.Sprint(c.page.Get(), c.locale.Get(), c.render.Get(), c.busy.Get()) }, func(_ string) {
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
			default:
				scroll(func() {
					switch c.page.Peek() {
					case "voice":
						c.speech()
					case "events":
						c.events()
					case "rules":
						c.rules()
					}
				})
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
		ui.Text(c.connectionLabel()).Style(bold, s.FontSize(12), s.Background(badge), s.TextColor(color), s.Radius(5), s.Padding(5, 9))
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
		button(func() string { return c.t("重新载入", "Reload") }).Disabled(c.busy).Style(s.Height(36)).OnClick(func() { c.settings(false) })
		button(func() string { return c.t("保存设置", "Save") }).Style(s.Height(36), s.Background(pink), bold).Disabled(func() bool { return c.busy.Get() || !c.dirty.Get() }).OnClick(func() { c.settings(true) })
	})
}

func (c *console) connectionLabel() string {
	label := c.t("本地", "Local")
	switch c.desktop.mode {
	case "attach":
		label = c.t("直连 · 实时生效", "Live changes")
	case "clone":
		label = c.t("临时副本", "Snapshot")
	case "dev":
		label = c.t("开发", "Dev")
	}
	return label + " · " + strings.TrimSuffix(strings.TrimPrefix(c.api.base, "http://127.0.0.1:"), "/")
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
		button(c.t("浏览器打开 ↗", "Open in browser ↗")).OnClick(func() { go mygo.Shell.OpenExternal(c.api.base) })
	})
}
