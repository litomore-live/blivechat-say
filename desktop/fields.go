package main

import (
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// Keep forms at a comfortable reading width on large displays.
func scroll(body func()) {
	ui.ScrollView().Style(flex, s.Padding(24)).Children(func() {
		ui.Column().Style(centered(680), s.Gap(24)).Children(body)
	})
}

// The console's minimum width leaves at least 420 points for each column.
func settingsColumns(left, right func()) {
	ui.ScrollView().Style(flex, s.Padding(24)).Children(func() {
		ui.Row().Style(centered(1000), s.Gap(24), s.Align(s.Start)).Children(func() {
			ui.Column().Style(flex, s.Width(0), s.Gap(24)).Children(left)
			ui.Column().Style(flex, s.Width(0), s.Gap(24)).Children(right)
		})
	})
}

func group(title string, body func()) {
	ui.Column().Style(stroke, s.Radius(10), s.Background(white), s.Shadow(s.BoxShadow{X: 4, Y: 4, Color: ink})).Children(func() {
		ui.Row().Style(across, s.Padding(12, 16), s.Background(lilac), s.BorderWidth(0, 0, 2, 0), s.BorderColor(ink), s.Radius(8, 8, 0, 0)).Children(func() {
			ui.Image(star).Style(s.Size(17))
			ui.Text(title).Style(flex, bold, s.FontSize(17))
		})
		ui.Column().Style(s.Padding(16), s.Gap(12)).Children(body)
	})
}

func row(body func()) { ui.Row().Style(across).Children(body) }
func textField(label, initial, placeholder string, width float32, changed func(string)) {
	v := ui.NewSignal(initial)
	row(func() {
		ui.Text(label).Style(flex, bold, s.FontSize(13))
		input(v).Placeholder(placeholder).OnChange(func() { changed(v.Peek()) }).Label(label).Style(s.Width(width), s.Height(42))
	})
}
func toggle(title string, on bool, change func(bool)) ui.Element {
	v := ui.NewSignal(on)
	return liveSwitch(v, title).OnChange(func() { change(v.Peek()) })
}

func (c *console) number(m object, key, label, placeholder string, optional bool) {
	width := float32(144)
	if key == "ownerRoomId" || key == "rate" {
		width = 196
	}
	textField(label, str(m[key]), placeholder, width, func(text string) {
		text = strings.TrimSpace(text)
		if text == "" && optional {
			if key == "rate" || key == "ownerRoomId" {
				m[key] = nil
			} else {
				delete(m, key)
			}
		} else if val, err := strconv.ParseFloat(text, 64); err == nil {
			m[key] = val
		} else {
			m[key] = text
		}
		c.edit()
	})
}

func (c *console) readings(m object) {
	group(c.t("自定义读音", "Pronunciation"), func() {
		rules := obj(m, "replacements")
		original, reading := ui.NewSignal(""), ui.NewSignal("")
		row(func() {
			input(original).Placeholder(c.t("原文", "Original")).Style(flex, s.Width(0))
			ui.Text("→").Style(note)
			input(reading).Placeholder(c.t("读音，留空则跳过", "Read as, blank to skip")).Style(flex, s.Width(0), s.Grow(1.6))
			button(c.t("添加", "Add")).OnClick(func() {
				key := original.Peek()
				if key == "" {
					return
				}
				if _, exists := rules[key]; exists {
					c.notify(c.t("原文已存在", "Duplicate text"), true)
					return
				}
				if rules == nil {
					rules = object{}
					m["replacements"] = rules
				}
				rules[key] = reading.Peek()
				c.update()
			})
		})
		for _, k := range slices.Sorted(maps.Keys(rules)) {
			row(func() {
				ui.Text(k).Style(flex, s.Width(0))
				v := ui.NewSignal(str(rules[k]))
				input(v).Label(k).OnChange(func() { rules[k] = v.Peek(); c.edit() }).Style(flex, s.Width(0))
				button("−").Label(c.t("移除", "Remove")).OnClick(func() { delete(rules, k); c.update() })
			})
		}
	})
}

func (c *console) providers() []provider {
	all := []provider{{ID: "native", Name: c.t("系统音色", "System voices"), Model: "macOS"}, {ID: "edge", Name: "Microsoft Edge", Model: "Edge TTS"}}
	return append(all, c.current.Providers...)
}
func (c *console) options(p provider) []voice {
	cfg := c.current.Config
	voices := slices.Clone(p.Voices)
	if v, ok := c.voices[p.ID]; ok {
		voices = slices.Clone(v)
	}
	if p.ID == "fish" {
		lib := obj(cfg, "fishAudioVoices")
		for _, k := range slices.Sorted(maps.Keys(lib)) {
			voices = append(voices, voice{Name: "fish:" + k, DisplayName: str(lib[k])})
		}
	} else {
		for _, key := range list(cfg, "customProviderVoices") {
			if strings.HasPrefix(key, p.ID+":") {
				name := str(obj(cfg, "providerVoiceNames")[key])
				if name == "" {
					name = strings.TrimPrefix(key, p.ID+":")
				}
				voices = append(voices, voice{Name: key, DisplayName: p.Name + " · " + name})
			}
		}
	}
	return voices
}
func (c *console) voicePicker(selected *ui.Signal[string], only string, change func(string)) {
	cLabel := c.t("使用默认音色", "Use default voice")
	if only == "native" {
		cLabel = c.t("系统默认", "System default")
	}
	labels := ui.NewMemoFunc(func() map[string]string {
		c.catalog.Get()
		result := map[string]string{"": cLabel}
		for _, p := range c.providers() {
			if only != "" && only != p.ID {
				continue
			}
			if only == "" && p.ID != "fish" && len(p.Env) > 0 && !includes(c.current.Config, "enabledProviders", p.ID) {
				continue
			}
			for _, v := range c.options(p) {
				if v.Enabled != nil && !*v.Enabled {
					continue
				}
				result[v.key()] = v.label()
			}
		}
		return result
	}, maps.Equal)
	row(func() {
		ui.SelectNamed(selected, func() []string {
			names := labels.Get()
			keys := slices.Sorted(maps.Keys(names))
			slices.SortStableFunc(keys, func(a, b string) int {
				if a == "" || b == "" {
					return strings.Compare(a, b)
				}
				return strings.Compare(names[a], names[b])
			})
			return keys
		}, func(id string) string {
			if v := labels.Get()[id]; v != "" {
				return v
			}
			return id
		}).Style(dropdown).Label(c.t("音色", "Voice")).Style(flex, s.Height(37)).OnChange(func() { change(selected.Peek()) })
		if only == "" || only == "edge" {
			button(func() string {
				c.catalog.Get()
				if c.loading["edge"] {
					return "Edge …"
				}
				return "Edge ↻"
			}).Tooltip(c.t("加载或刷新 Edge 音色", "Load Edge voices")).OnClick(func() { c.loadVoices("edge") })
		}
	})
}

func (c *console) preview(author string, selected *ui.Signal[string]) {
	row(func() {
		input(c.sample).Placeholder(c.t("输入试听文本", "Enter sample text")).Style(flex, s.Height(36))
		button(func() string {
			if c.playing.Get() {
				return c.t("试听中…", "Playing…")
			}
			return c.t("试听", "Preview")
		}).Disabled(c.playing).Style(s.Height(36), s.Background(mint), bold).OnClick(func() {
			sample := strings.TrimSpace(c.sample.Peek())
			if sample == "" {
				sample = c.t("你好，欢迎来到直播间！", "Hello, welcome to the stream!")
			}
			c.playing.Set(true)
			c.send("preview", c.current.preview(sample, author, selected.Peek()), nil, func(err error) {
				c.playing.Set(false)
				if err != nil {
					c.notify(err.Error(), true)
				} else {
					c.notify(c.t("试听完成", "Preview finished"), false)
				}
			})
		})
	})
	ui.Text(c.t("在线试听会发送文本给服务商，可能消耗额度。", "Online previews send text to the provider and may use credits.")).Style(note)
}

func (c *console) speech() {
	def := obj(c.current.Config, "default")
	settingsColumns(func() {
		group(c.t("默认音色", "Default voice"), func() {
			selected := ui.NewSignal(str(def["voice"]))
			c.voicePicker(selected, "", func(id string) { def["voice"] = id; c.edit() })
			c.number(def, "rate", c.t("语速（字/分钟）", "Rate (words/min)"), c.t("系统默认", "System default"), true)
			textField(c.t("输出设备", "Output device"), str(def["audioDevice"]), c.t("系统默认", "System default"), 196, func(value string) { def["audioDevice"] = value; c.edit() })
			rule()
			c.preview("", selected)
		})
		c.readings(def)
	}, func() {
		group(c.t("播放增益", "Playback gain"), func() {
			gains := obj(def, "playbackGains")
			c.gainControl(gains, "native", "macOS")
			c.gainControl(gains, "edge", "Microsoft Edge")
			c.gainControl(gains, "fish", "Fish Audio")
			rule()
			ui.Text(c.t("0 静音 · 1 原始音量 · 2 双倍音量", "0 muted · 1 original · 2 double volume")).Style(note)
		})
	})
}

// The slider steps by hundredths. Typed values keep their original precision.
func (c *console) gainControl(gains object, key, label string) {
	initial := str(gains[key])
	if initial == "" {
		initial = "1"
	}
	text := ui.NewSignal(initial)
	start, err := strconv.ParseFloat(initial, 64)
	if err != nil || !(start >= 0 && start <= 2) {
		start = 1
	}
	position := ui.NewSignal(start)
	sync := func(raw string) any {
		value, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
		if err != nil || !(value >= 0 && value <= 2) {
			return raw
		}
		position.Set(value)
		return value
	}
	edit := func(v any) {
		gains[key] = v
		c.audioDirty = true
		c.edit()
	}
	ui.Column().Children(func() {
		row(func() {
			ui.Text(label).Style(flex, bold, s.FontSize(14))
			input(text).Label(label+" "+c.t("增益值", "gain value")).Style(s.Width(82), s.Height(34)).OnChange(func() {
				edit(sync(text.Peek()))
			})
		})
		gainSlider(label+c.t(" 播放增益", " gain"), position).OnChange(func() {
			raw := strconv.FormatFloat(position.Peek(), 'f', 2, 64)
			text.Set(raw)
			edit(sync(raw))
		})
	})
}

var eventTypes = []section{
	{"text", "普通弹幕", "Chat"}, {"enter", "进入直播间", "Room entry"}, {"follow", "关注", "Follow"}, {"like", "点赞", "Like"}, {"share", "分享", "Share"},
	{"superChat", "醒目留言", "Super Chat"}, {"paidGift", "付费礼物", "Paid gifts"}, {"freeGift", "免费礼物", "Free gifts"}, {"member", "大航海", "Membership"},
}

func (c *console) events() {
	cfg := c.current.Config
	events := obj(cfg, "events")
	settingsColumns(func() {
		group(c.t("选择需要播报的事件", "Announcements"), func() {
			for _, e := range eventTypes {
				toggle(c.name(e), events[e.key] == true, func(on bool) { events[e.key] = on; c.edit() })
			}
		})
	}, func() {
		group(c.t("直播间与队列", "Rooms and queue"), func() {
			textField(c.t("直播间列表", "Room IDs"), strings.Join(list(cfg, "roomIds"), ", "), c.t("用逗号分隔，留空为全部", "Comma-separated, blank for all"), 248, func(raw string) {
				ids := []any{}
				for _, v := range strings.Fields(strings.NewReplacer(",", " ", "，", " ").Replace(raw)) {
					n, err := strconv.ParseUint(v, 10, 53)
					if err != nil {
						ids = append(ids, v)
					} else {
						ids = append(ids, n)
					}
				}
				cfg["roomIds"] = ids
				c.edit()
			})
			toggle(c.t("通过网页连接补充互动事件（重启生效）", "Web fallback for interactions (restart required)"), cfg["followWebFallback"] == true, func(v bool) { cfg["followWebFallback"] = v; c.edit() })
			rule()
			for _, k := range []section{{"maxQueueSize", "队列上限", "Queue size"}, {"maxAgeSeconds", "等待时限（秒）", "Max wait (s)"}, {"maxLength", "最大播报字数", "Max characters"}} {
				c.number(cfg, k.key, c.name(k), "", false)
			}
		})
	})
}

func (c *console) rules() {
	cfg := c.current.Config
	settingsColumns(func() {
		group(c.t("观众换音", "Viewer voice changes"), func() {
			c.number(obj(cfg, "default"), "dailyVoiceChangeLimit", c.t("每日换音次数", "Daily limit"), "", false)
			c.number(cfg, "ownerRoomId", c.t("主播房间号", "Owner room"), c.t("可留空", "Optional"), true)
			ui.Text(c.t("观众发送 /voice 加音色名可更换音色。可在语音服务中按服务授权，也可以在观众管理中单独锁定。", "Viewers can send /voice followed by a voice name. Manage access in Services and lock individual voices in Viewers.")).Style(note)
		})
	}, func() {
		group(c.t("指令示例", "Command examples"), func() {
			for _, p := range c.providers() {
				allowed := includes(cfg, "voiceCommandProviders", p.ID)
				if p.ID == "fish" {
					allowed = cfg["allowFishAudioVoiceCommands"] == true
				}
				if !allowed {
					continue
				}
				example := p.ID + ":…"
				if p.ID == "native" {
					example = "Tingting"
				}
				if p.ID == "edge" {
					example = "edge:zh-CN-XiaoxiaoNeural"
				}
				if len(p.Voices) > 0 {
					example = p.Voices[0].Name
				}
				ui.Text(fmt.Sprintf("%s   ·   /voice %s", p.Name, example)).Style(note)
			}
			button(c.t("管理服务", "Manage services")).Style(s.AlignSelf(s.Start)).OnClick(func() { c.page.Set("services") })
		})
	})
}
