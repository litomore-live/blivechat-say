package main

import (
	"fmt"
	"slices"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func (c *console) refreshViewers() {
	if c.refreshing {
		return
	}
	c.refreshing = true
	revision := c.current.Revision
	var state map[string]viewer
	c.send("viewer-state", nil, &state, func(err error) {
		c.refreshing = false
		if err != nil {
			c.notify(err.Error(), true)
			return
		}
		if c.current.Revision == revision {
			c.live.Set(state)
		}
	})
}

func (c *console) viewerVoice(name string) string {
	if locked := str(obj(obj(c.current.Config, "users"), name)["voice"]); locked != "" {
		return locked
	}
	if pending := obj(c.changes, name); pending != nil {
		return str(pending["voice"])
	}
	if v := c.live.Peek()[name].Voice; v != nil {
		return *v
	}
	return ""
}
func (c *console) viewers() {
	cfg := c.current.Config
	users := obj(cfg, "users")
	search := ui.NewSignal("")
	filter := ui.NewSignal("all")
	names := ui.NewMemoFunc(func() []string {
		q := strings.ToLower(strings.TrimSpace(search.Get()))
		f := filter.Get()
		known := map[string]bool{}
		for k := range c.live.Get() {
			known[k] = true
		}
		for k := range users {
			known[k] = true
		}
		for k := range c.changes {
			known[k] = true
		}
		for _, k := range []string{"ignoredUsers", "ignoredEnterUsers"} {
			for _, name := range list(cfg, k) {
				known[name] = true
			}
		}
		result := []string{}
		for name := range known {
			if f == "configured" && users[name] == nil {
				continue
			}
			if f == "ignored" && !includes(cfg, "ignoredUsers", name) && !includes(cfg, "ignoredEnterUsers", name) {
				continue
			}
			label := name + " " + str(obj(users, name)["spokenName"]) + " " + c.viewerVoice(name)
			if strings.Contains(strings.ToLower(label), q) {
				result = append(result, name)
			}
		}
		slices.Sort(result)
		return result
	}, slices.Equal)
	ui.Row().Style(flex, s.Align(s.Stretch)).Children(func() {
		ui.Column().Style(s.Width(240), s.Padding(14), s.Gap(12), s.Background(white), s.BorderWidth(0, 1, 0, 0), s.BorderColor(line)).Children(func() {
			row(func() {
				searchBox(search).Placeholder(c.t("搜索或输入昵称", "Search or add")).Style(flex)
				button("+").Label(c.t("添加观众", "Add viewer")).Disabled(func() bool { return strings.TrimSpace(search.Get()) == "" }).OnClick(func() {
					name := strings.TrimSpace(search.Peek())
					if _, ok := users[name]; !ok {
						users[name] = object{}
						c.update()
					}
					c.selected.Set(name)
					search.Set("")
				})
			})
			row(func() {
				labels := map[string]string{"all": c.t("全部", "All"), "configured": c.t("已配置", "Configured"), "ignored": c.t("已忽略", "Ignored")}
				ui.SelectNamed(filter, []string{"all", "configured", "ignored"}, func(s string) string { return labels[s] }).Style(dropdown, flex)
				ui.Text(func() string { return fmt.Sprint(len(names.Get())) }).Style(note)
			})
			ui.List(names, func(name string) string { return name }, func(name string, r ui.ListRow) {
				ui.Row().Style(across, s.Padding(9, 6)).Children(func() {
					ui.Image(logo).Style(s.Size(20))
					ui.Text(name).Style(flex, oneLine)
				})
			}).Select(c.selected).RowLabel(func(s string) string { return s }).Style(s.Grow(1))
		})
		ui.DynamicOn(c.selected.Get, func(name string) {
			if name == "" {
				ui.Column().Style(flex, s.Align(s.Center), s.Justify(s.Center), s.Gap(13)).Children(func() {
					ui.Image(listener).Style(s.Width(128), s.Height(80))
					ui.Text(c.t("观众设置", "Viewer settings")).Style(bold, s.FontSize(21))
					ui.Text(c.t("选择一位观众，或在左侧输入昵称后点击 +", "Select a viewer or enter a name and click +")).Style(note)
				})
				return
			}
			scroll(func() { c.viewerEditor(name, users) })
		})
	})
}

func (c *console) viewerEditor(name string, users object) {
	cfg := c.current.Config
	user := obj(users, name)
	selected := ui.NewSignal(c.viewerVoice(name))
	locked := ui.NewSignal(user["voice"] != nil)
	ui.Watch(func() string {
		if v := c.live.Get()[name].Voice; v != nil {
			return *v
		}
		return ""
	}, func(v, _ string) {
		if !locked.Peek() && c.changes[name] == nil {
			selected.Set(v)
		}
	})
	setVoice := func(id string) {
		if locked.Peek() && id != "" {
			if user == nil {
				user = object{}
				users[name] = user
			}
			user["voice"] = id
			delete(c.changes, name)
		} else {
			locked.Set(false)
			delete(user, "voice")
			var prev any
			if change := obj(c.changes, name); change != nil {
				prev = change["previous"]
			} else if live := c.live.Peek()[name].Voice; live != nil {
				prev = *live
			}
			var next any
			if id != "" {
				next = id
			}
			if next == prev {
				delete(c.changes, name)
			} else {
				c.changes[name] = object{"voice": next, "previous": prev}
			}
		}
		c.edit()
	}
	group(name, func() {
		row(func() {
			ui.Text(func() string {
				v, exists := c.live.Get()[name]
				limit := str(v.Limit)
				if !exists {
					limit = str(user["dailyVoiceChangeLimit"])
					if limit == "" {
						limit = str(obj(cfg, "default")["dailyVoiceChangeLimit"])
					}
				}
				return fmt.Sprintf(c.t("今日换音  %d / %s", "Changes today  %d / %s"), v.UsedToday, limit)
			}).Style(note, flex)
			button(c.t("复制昵称", "Copy name")).OnClick(func() { ui.Current().Clipboard().SetText(name) })
		})
		c.voicePicker(selected, "", setVoice)
		liveSwitch(locked, c.t("锁定音色", "Lock voice")).Disabled(func() bool { return selected.Get() == "" }).OnChange(func() { setVoice(selected.Peek()) })
		c.preview(name, selected)
	})
	group(c.t("播报偏好", "Preferences"), func() {
		for _, k := range []section{{"ignoredUsers", "忽略全部播报", "Mute all"}, {"ignoredEnterUsers", "忽略入场播报", "Mute room entry"}} {
			toggle(c.name(k), includes(cfg, k.key, name), func(v bool) { member(cfg, k.key, name, v); c.edit() })
		}
		if user == nil {
			button(c.t("添加个性化设置", "Customize viewer")).OnClick(func() {
				if users[name] == nil {
					users[name] = object{}
				}
				c.update()
			})
			return
		}
		toggle(c.t("只读弹幕内容", "Read message body only"), user["chatBodyOnly"] == true, func(on bool) { user["chatBodyOnly"] = on; c.edit() })
		for _, k := range []section{{"spokenName", "播报昵称", "Spoken name"}, {"bilibiliUid", "哔哩哔哩 UID", "Bilibili UID"}} {
			textField(c.name(k), str(user[k.key]), c.t("选填", "Optional"), func(value string) {
				if value == "" {
					delete(user, k.key)
				} else {
					user[k.key] = value
				}
				c.edit()
			})
		}
		c.number(user, "playbackGain", c.t("播放增益", "Playback gain"), c.t("继承 · 0 到 2", "Inherit · 0 to 2"), true)
		c.number(user, "dailyVoiceChangeLimit", c.t("每日换音次数", "Daily limit"), c.t("继承全局设置", "Inherit"), true)
	})
	if user != nil {
		c.readings(user)
		button(c.t("移除个性化设置", "Remove preferences")).OnClick(func() {
			if !c.confirm("移除这位观众的个性化设置？", "Remove preferences for this viewer?") {
				return
			}
			delete(users, name)
			delete(c.changes, name)
			c.selected.Set("")
			c.update()
		})
	}
}
