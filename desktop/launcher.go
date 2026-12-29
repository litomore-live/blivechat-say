package main

import (
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func every(period time.Duration, f func()) {
	c := ui.Current()
	stop := make(chan struct{})
	ui.OnCleanup(func() { close(stop) })
	go func() {
		tick := time.NewTicker(period)
		defer tick.Stop()
		for {
			select {
			case <-stop:
				return
			case <-tick.C:
				c.Post(f)
			}
		}
	}()
}

func lights(w *mygo.Window) {
	hover := ui.NewSignal(false)
	ui.Row().Style(across, s.Gap(7)).OnHover(hover.Set).Children(func() {
		for _, b := range []struct {
			name, symbol, color string
			click               func()
		}{
			{"关闭", "×", "#ff718d", w.Close}, {"最小化", "−", "#ffce60", w.Minimize}, {"缩放", "+", "#56e4bd", w.ToggleMaximize},
		} {
			ui.ButtonBase().Label(b.name).Tooltip(b.name).Style(pop, s.Radius(10), s.Size(17), s.HitSlop(3), s.Padding(0), s.Align(s.Center), s.Justify(s.Center), s.Background(s.Hex(b.color)), s.Shadow(s.BoxShadow{Y: 1, Color: ink})).OnClick(b.click).Children(func() {
				ui.Text(func() string {
					if hover.Get() {
						return b.symbol
					}
					return ""
				}).Style(bold, s.FontSize(12))
			})
		}
	})
}

var stateNames = map[string]string{
	"starting": "启动中", "idle": "服务就绪", "connecting": "连接中", "live": "已连接", "auth": "身份码无效", "limit": "连接已满", "lost": "连接已断开",
	"failed": "启动失败", "console": "控制台异常", "port": "端口占用", "speech": "语音服务异常", "attached": "服务在线", "offline": "服务离线",
}
var hints = map[string]string{
	"starting": "正在启动本地弹幕和语音服务…", "live": "正在接收弹幕。可在语音控制台调整音色、音量和播报规则。",
	"connecting": "等待直播间回应，网络中断时会尝试重连。可随时取消。",
	"auth":       "请确认已开播，重新获取身份码后再试。", "limit": "该房间连接已达上限，请关闭其他连接后重试。", "lost": "请检查网络和直播状态，再重新连接。",
	"port": "本地端口 12458 已占用。请检查其他桌面实例。", "console": "请检查端口 3218 和数据目录中的 desktop.log。", "speech": "语音服务已停止。请查看 desktop.log 后重试。",
	"failed": "启动失败。请打开数据目录查看 desktop.log。", "offline": "未找到语音控制台。请检查 3210 服务，窗口会自动重试。",
	"attached": "请在原 BLiveChat 服务中管理直播间。退出本应用后，原服务会继续运行。",
}

func (d *Desktop) launcher(w *mygo.Window) {
	applyTheme()
	state := ui.NewSignal(d.Status())
	fail := ui.NewSignal("")
	mode := ui.NewSignal(0)
	value := ui.NewSignal("")
	attach := d.mode == "attach"
	every(500*time.Millisecond, func() {
		if v := d.Status(); v != state.Peek() {
			state.Set(v)
			fail.Set("")
		}
	})
	run := func(err error) {
		if err != nil {
			fail.Set(err.Error())
		} else {
			fail.Set("")
		}
	}
	open := func(key string) func() { return func() { run(d.Open(key)) } }
	ui.Column().Style(full, s.Background(white), s.TextColor(ink)).Children(func() {
		ui.Row().DragWindow().Style(across, s.Height(48), s.Padding(0, 23), s.Background(lilac)).Draw(grid).Children(func() {
			lights(w)
			spacer()
			ui.Image(logo).Style(s.Size(21))
			ui.Text("LitoMore Live").Style(bold, s.FontSize(14))
			spacer()
			ui.Box().Style(s.Size(10), s.Radius(6), s.BorderWidth(1), s.BorderColor(ink), s.Background(func() s.Color {
				switch state.Get().State {
				case "attached", "idle", "live":
					return s.Hex("#42e0b7")
				case "starting", "connecting":
					return s.Hex("#ffd562")
				}
				return pink
			}))
			ui.Text(func() string { return stateNames[state.Get().State] }).Style(bold, s.FontSize(12))
		})
		ui.Row().DragWindow().Style(across, s.Background(lilac), s.BorderColor(ink), s.BorderWidth(0, 0, 2, 0), s.Padding(12, 26, 22, 26)).Draw(grid).Children(func() {
			ui.Column().Style(flex, s.Gap(5)).Children(func() {
				caption := "BILIBILI LIVE"
				if attach {
					caption = "127.0.0.1  ·  3210"
				} else if d.mode == "clone" {
					caption = "临时副本  ·  3218"
				}
				ui.Text(caption).Style(bold, s.TextColor(purple), s.FontSize(12))
				ui.Text(func() string {
					if attach {
						return "直连语音控制台"
					}
					if r := state.Get().Room; r != "" {
						return "房间 " + r
					}
					return "连接直播间"
				}).Style(bold, s.FontSize(24))
			})
			ui.Image(radio).Style(s.Width(84), s.Height(56))
		})
		ui.Column().Style(s.Grow(1), s.Padding(20, 24, 16, 24), s.Gap(12)).Children(func() {
			if attach {
				ui.Text("修改会直接影响现有服务").Style(bold, s.Padding(13), s.Background(yellow), s.Radius(8))
			}
			ui.DynamicOn(state.Get, func(st Status) {
				if attach {
					return
				}
				active := st.State == "connecting" || st.State == "live"
				if !st.ready() && st.State != "starting" {
					action("重新启动服务", mint, func() { run(d.Retry()) })
				} else {
					if active {
						action("断开连接", pink, func() { run(d.Connect("stop", "")) })
					} else {
						ui.Segmented(mode, "房间号", "身份码").OnChange(func() { value.Set(""); fail.Set("") }).Style(s.AlignSelf(s.Start))
						submit := func() {
							kind := "room"
							if mode.Peek() == 1 {
								kind = "auth"
							}
							err := d.Connect(kind, value.Peek())
							run(err)
							if err == nil && kind == "auth" {
								value.Set("")
							}
						}
						ui.Row().Style(across).Children(func() {
							input(value).Placeholder(func() string {
								if mode.Get() == 1 {
									return "输入本次直播身份码"
								}
								return "输入直播间房间号"
							}).Password(func() bool { return mode.Get() == 1 }).OnSubmit(submit).Label("直播间").Style(flex, s.Height(44))
							action("连接", pink, submit).Style(s.Width(96)).Disabled(!st.ready())
						})
					}
				}
			})
			ui.Text(func() string {
				if err := fail.Get(); err != "" {
					return err
				}
				if attach && state.Get().State == "starting" {
					return "正在检查 3210 服务…"
				}
				if msg := hints[state.Get().State]; msg != "" {
					return msg
				}
				if mode.Get() == 1 {
					return "身份码仅本次使用。未配置开放平台凭据时，BLiveChat 会将请求转发至上游公共服务。"
				}
				return "房间号模式使用网页连接，可能受平台限制。主播也可以选择身份码连接。"
			}).Style(note, s.MinHeight(42))
			spacer()
			disabled := func() bool { return !state.Get().ready() }
			ui.Row().Style(across, s.Gap(12)).Children(func() {
				action("语音控制台", lavender, open("console")).Disabled(disabled).Style(flex, s.Width(0))
				label, target := "BLiveChat ↗", "host"
				if attach {
					label, target = "浏览器打开 ↗", "browser"
				}
				action(label, white, open(target)).Disabled(disabled).Style(flex, s.Width(0))
			})
			ui.Row().Style(across).Children(func() {
				footer := "关窗后继续运行，可从菜单栏退出。"
				if d.mode == "clone" {
					footer = "退出后删除副本，修改不会写回原配置。"
				}
				ui.Text(footer).Style(flex, note, s.FontSize(12))
				if !attach {
					button("数据目录 ↗").OnClick(open("logs"))
				}
			})
		})
	})
}
