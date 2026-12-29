package main

import (
	"encoding/hex"
	"maps"
	"net/url"
	"slices"
	"strings"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func (c *console) services() {
	all := c.providers()
	ui.Row().Style(flex, s.Align(s.Stretch)).Children(func() {
		ui.ScrollView().Style(s.Width(211), s.Padding(13), s.Gap(6), s.Background(white), s.BorderWidth(0, 1, 0, 0), s.BorderColor(line)).Children(func() {
			for i, p := range all {
				if i == 0 || i == 2 {
					name := c.t("免密钥", "No key needed")
					if i == 2 {
						name = c.t("需要服务凭据", "Credentials required")
					}
					ui.Text(name).Style(note, s.Padding(8))
				}
				ui.ButtonBase().Label(p.Name).Style(s.Padding(10), s.Radius(9), s.Background(func() s.Color {
					if c.service.Get() == p.ID {
						return lilac
					}
					return white
				}), s.Hover(s.Background(lilac))).OnClick(func() { c.service.Set(p.ID) }).Children(func() {
					row(func() {
						dot := mint
						if len(p.Missing) > 0 {
							dot = s.Hex("#ffbb76")
						}
						ui.Box().Style(s.Size(9), s.Background(dot), s.BorderColor(ink), s.BorderWidth(1), s.Radius(6))
						ui.Text(p.Name).Style(bold)
					})
				})
			}
		})
		ui.DynamicOn(c.service.Get, func(id string) {
			for _, p := range all {
				if p.ID == id {
					scroll(func() { c.serviceEditor(p) })
					return
				}
			}
		})
	})
}

func (c *console) toggleFish(on bool) {
	var result struct{ Revision string }
	c.busy.Set(true)
	c.send("fish-audio", object{"revision": c.current.Revision, "enabled": on}, &result, func(err error) {
		c.busy.Set(false)
		if err != nil {
			c.notify(err.Error(), true)
			return
		}
		c.current.Revision = result.Revision
		c.current.Config["fishAudioEnabled"] = on
		c.notify(c.t("Fish Audio 开关已生效", "Fish Audio updated"), false)
	})
}

func (c *console) serviceEditor(p provider) {
	cfg := c.current.Config
	id := p.ID
	fish := id == "fish"
	available := len(p.Env) == 0 || includes(cfg, "enabledProviders", id)
	allowed := includes(cfg, "voiceCommandProviders", id)
	if fish {
		available = cfg["fishAudioEnabled"] == true
		allowed = cfg["allowFishAudioVoiceCommands"] == true
	}
	active := ui.NewSignal(available)
	choice := ui.NewSignal("")
	if id == "edge" && c.voices[id] == nil {
		ui.Current().Post(func() { c.loadVoices(id) })
	}
	ui.Watch(c.catalog.Get, func(_, _ int) {
		if options := c.options(p); id != "native" && choice.Peek() == "" && len(options) > 0 {
			choice.Set(options[0].key())
		}
	})
	group(p.Name+"  ·  "+p.Model, func() {
		if id == "mimo" {
			ui.Text(c.t("限时免费，需使用小米 MiMo 普通 API Key。同一账号下该模型每分钟最多 100 次请求，仅支持预置音色。",
				"Free for a limited time with a standard MiMo API key. Up to 100 requests per minute per account for this model. Preset voices only.")).Style(note)
		}
		if len(p.Env) > 0 {
			title := c.t("启用服务（保存后生效）", "Enable service on save")
			if fish {
				title = c.t("启用 Fish Audio（立即生效）", "Enable Fish Audio immediately")
			}
			liveSwitch(active, title).OnChange(func() {
				if fish {
					c.toggleFish(active.Peek())
				} else {
					member(cfg, "enabledProviders", id, active.Peek())
					c.edit()
				}
			})
		}
		toggle(c.t("允许观众用 /voice 换音", "Allow /voice commands"), allowed, func(on bool) {
			if fish {
				cfg["allowFishAudioVoiceCommands"] = on
			} else {
				member(cfg, "voiceCommandProviders", id, on)
			}
			c.edit()
		}).Disabled(func() bool { return !active.Get() })
		ui.Text(func() string {
			key := choice.Get()
			if key == "" {
				key = id + ":…"
			}
			if id == "native" {
				return c.t("系统音色无需前缀", "System voices need no prefix") + "   /voice Tingting"
			}
			return c.t("前缀 ", "Prefix ") + id + ":     /voice " + key
		}).Style(note)
		if id != "native" {
			label := c.t("合成超时（秒）", "Timeout (s)")
			if fish {
				c.number(cfg, "fishAudioTimeoutSeconds", label, "60", false)
			} else {
				c.number(obj(cfg, "providerTimeoutSeconds"), id, label, "30", false)
			}
		}
		if len(p.Env) > 0 {
			rule()
			ui.Text(c.t("服务凭据 · 主机环境变量", "Required environment variables")).Style(bold)
			for _, env := range p.Env {
				missing := slices.Contains(p.Missing, env)
				status, color := c.t("已配置", "Configured"), purple
				if missing {
					status, color = c.t("缺失", "Missing"), red
				}
				ui.Text(status+"   "+env).Style(note, s.TextColor(color))
			}
		} else {
			ui.Text(c.t("无需 API Key", "No API key needed")).Style(note)
		}
		if strings.HasPrefix(p.Docs, "https://") {
			button(c.t("服务文档 ↗", "Documentation ↗")).Style(s.AlignSelf(s.Start)).OnClick(func() { go mygo.Shell.OpenExternal(p.Docs) })
		}
	})
	group(c.t("选择音色与试听", "Voice preview"), func() {
		c.voicePicker(choice, id, choice.Set)
		button(c.t("设为默认音色", "Use as default")).Style(s.AlignSelf(s.Start)).Disabled(func() bool { return !active.Get() || choice.Get() == "" && id != "native" }).OnClick(func() {
			obj(cfg, "default")["voice"] = choice.Peek()
			c.edit()
			c.notify(c.t("已选为默认音色，保存后生效", "Default selected. Save to apply."), false)
		})
		ui.Show(func() bool { return active.Get() && len(p.Missing) == 0 && (choice.Get() != "" || id == "native") }, func() {
			c.preview("", choice)
		}, func() {
			ui.Text(c.t("启用服务并配置凭据后可试听。", "Enable this service and configure credentials to preview.")).Style(note)
		})
	})
	if len(p.Env) > 0 && !p.PresetsOnly {
		c.customVoices(p, choice)
	}
}

func (c *console) customVoices(p provider, choice *ui.Signal[string]) {
	cfg := c.current.Config
	prefix := p.ID + ":"
	fish := p.ID == "fish"
	lib := obj(cfg, "providerVoiceNames")
	if fish {
		lib = obj(cfg, "fishAudioVoices")
	}
	group(c.t("自定义音色 ID", "Custom voice IDs"), func() {
		id, label := ui.NewSignal(""), ui.NewSignal("")
		key := func() string {
			v := strings.TrimPrefix(strings.TrimSpace(id.Peek()), prefix)
			if fish {
				return strings.ToLower(v)
			}
			return v
		}
		valid := func() bool {
			k := key()
			if !fish {
				return k != ""
			}
			_, err := hex.DecodeString(k)
			if len(k) != 32 || err != nil {
				c.notify(c.t("请输入 32 位十六进制模型 ID", "Enter a 32-digit hexadecimal model ID"), true)
				return false
			}
			return true
		}
		input(id).Placeholder(prefix + "…").Label("Voice ID")
		row(func() {
			input(label).Placeholder(c.t("名称（选填）", "Optional name")).Style(flex)
			if fish {
				button(c.t("获取名称", "Look up")).OnClick(func() {
					if !valid() {
						return
					}
					k := key()
					var v struct{ Title string }
					c.send("fish-model?id="+url.QueryEscape(k), nil, &v, func(err error) {
						if err != nil {
							c.notify(err.Error(), true)
						} else if key() == k {
							label.Set(v.Title)
						}
					})
				})
			}
			primary(c.t("添加", "Add")).OnClick(func() {
				if !valid() {
					return
				}
				k := key()
				full := prefix + k
				for _, v := range c.options(p) {
					if v.key() == full {
						c.notify(c.t("该 ID 已存在", "Already in library"), true)
						return
					}
				}
				name := strings.TrimSpace(label.Peek())
				if fish {
					lib[k] = name
					c.audioDirty = true
				} else {
					member(cfg, "customProviderVoices", full, true)
					if name != "" {
						lib[full] = name
					}
				}
				choice.Set(full)
				c.edit()
				c.catalog.Set(c.catalog.Peek() + 1)
				id.Set("")
				label.Set("")
			})
		})
		ui.DynamicOn(c.catalog.Get, func(_ int) {
			keys := slices.Sorted(maps.Keys(lib))
			if !fish {
				keys = list(cfg, "customProviderVoices")
			}
			for _, k := range keys {
				if !fish && !strings.HasPrefix(k, prefix) {
					continue
				}
				name := str(lib[k])
				if name == "" {
					name = k
				}
				voiceID := k
				if fish {
					voiceID = prefix + k
				}
				row(func() {
					button(name).Tooltip(voiceID).Style(flex).OnClick(func() { choice.Set(voiceID) })
					button(c.t("复制 ID", "Copy ID")).OnClick(func() { mygo.Clipboard.WriteText(voiceID) })
					button(c.t("移除", "Remove")).OnClick(func() {
						delete(lib, k)
						if fish {
							c.audioDirty = true
						} else {
							member(cfg, "customProviderVoices", k, false)
						}
						if choice.Peek() == voiceID {
							choice.Set("")
						}
						c.edit()
						c.catalog.Set(c.catalog.Peek() + 1)
					})
				})
			}
		})
	})
}
