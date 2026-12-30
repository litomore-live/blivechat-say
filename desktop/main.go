// LitoMore Live is a menu bar host for the speech console.
package main

import (
	"bufio"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

//go:embed assets
var assets embed.FS

type Status struct {
	Mode  string `json:"mode"`
	State string `json:"state"`
	Room  string `json:"room"`
	Port  int    `json:"port"`
}

func (s Status) ready() bool {
	switch s.State {
	case "attached", "idle", "live", "connecting", "auth", "limit", "lost":
		return s.Port > 0 && s.Port <= 65535
	}
	return false
}

func (s Status) url() string {
	return fmt.Sprintf("http://127.0.0.1:%d/", s.Port)
}

func (s Status) activeRoom() bool { return s.State == "connecting" || s.State == "live" }

func (s Status) canStart() bool {
	return s.Mode != "attach" && !s.ready() && s.State != "starting" && s.State != "stopping"
}

type Desktop struct {
	mode           string
	lastCheck      time.Time
	checking       bool
	mu             sync.Mutex
	status         Status
	input          io.WriteCloser
	done           chan struct{}
	cmd            *exec.Cmd
	dir, resources string
	tray           *mygo.Tray
	console        *mygo.Window
}

func (d *Desktop) Status() Status {
	if d.mode == "attach" {
		d.checkConsole(false)
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	s := d.status
	s.Mode = d.mode
	return s
}

func (d *Desktop) publish(s Status) {
	d.mu.Lock()
	defer d.mu.Unlock()
	// The host can still flush room updates after stdin is closed.
	if d.status.State != "stopping" {
		d.status = s
	}
}

func (d *Desktop) start() error {
	if d.mode == "attach" {
		return errors.New("直连模式由原 BLiveChat 管理服务")
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.done != nil {
		return errors.New("服务正在运行")
	}
	d.status = Status{State: "failed"}
	bin := filepath.Join(d.resources, "python/bin/python3.12")
	cmd := exec.Command(bin, "-I", "-B", "-u", filepath.Join(d.resources, "host.py"))
	cmd.Dir = d.dir
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	stderr, err := os.OpenFile(filepath.Join(d.dir, "desktop.log"), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0600)
	if err != nil {
		return err
	}
	defer stderr.Close()
	cmd.Stderr = stderr
	in, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	d.status = Status{State: "starting"}
	done := make(chan struct{})
	d.cmd, d.input, d.done = cmd, in, done
	go func() {
		scan := bufio.NewScanner(stdout)
		for scan.Scan() {
			var s Status
			if json.Unmarshal(scan.Bytes(), &s) == nil && s.State != "" {
				d.publish(s)
			}
		}
		err := cmd.Wait()
		// On a crash, stop only descendants of this private process group.
		if err != nil {
			syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		}
		d.mu.Lock()
		if d.status.State == "stopping" {
			d.status = Status{State: "stopped"}
		} else if d.status.State == "starting" || d.status.ready() {
			d.status = Status{State: "failed"}
		}
		d.cmd, d.input, d.done = nil, nil, nil
		close(done)
		d.mu.Unlock()
	}()
	return nil
}

func (d *Desktop) stop() {
	if d.mode == "attach" {
		return
	}
	d.mu.Lock()
	cmd, done := d.cmd, d.done
	if d.input != nil {
		d.status = Status{State: "stopping"}
		d.input.Close()
		d.input = nil
	}
	d.mu.Unlock()
	if done != nil {
		select {
		case <-done:
		case <-time.After(8 * time.Second):
			syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
			<-done
		}
	}
}

func (d *Desktop) Connect(kind, value string) error {
	if d.mode == "attach" {
		return errors.New("请在原 BLiveChat 服务中管理直播间")
	}
	value = strings.TrimSpace(value)
	switch kind {
	case "room":
		id, err := strconv.ParseUint(value, 10, 53)
		if err != nil || id == 0 {
			return errors.New("请输入有效的数字房间号")
		}
	case "auth":
		if value == "" || len(value) > 256 || strings.ContainsAny(value, " \r\n\t") {
			return errors.New("请输入有效的身份码")
		}
	case "stop":
		value = ""
	default:
		return errors.New("未知连接方式")
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.input == nil || !d.status.ready() {
		return errors.New("请等语音服务启动完成")
	}
	if kind != "stop" && d.status.activeRoom() {
		return errors.New("请先断开当前房间")
	}
	return json.NewEncoder(d.input).Encode(map[string]string{"kind": kind, "value": value})
}

func (d *Desktop) Open(target string) error {
	if d.mode == "attach" && target != "console" && target != "browser" {
		return errors.New("直连模式仅支持打开现有语音控制台")
	}
	if target == "logs" {
		return mygo.Shell.OpenPath(d.dir)
	}
	s := d.Status()
	if !s.ready() && !(d.mode == "attach" && target == "console") {
		return errors.New("语音服务尚未就绪")
	}
	switch target {
	case "browser":
		return mygo.Shell.OpenExternal(s.url())
	case "host":
		return mygo.Shell.OpenExternal("http://127.0.0.1:12458/")
	case "console":
		// Window state is touched only on the main thread.
		mygo.App.WhenReady(func() {
			if d.console == nil {
				title := "blivechat-say"
				switch d.mode {
				case "attach":
					title += " · 直连 3210 · 修改实时生效"
				case "clone":
					title += " · 临时副本"
				}
				d.console = d.newConsole(title)
				d.console.OnClosed(func() { d.console = nil })
			}
			if d.console.IsMinimized() {
				d.console.Restore()
			}
			d.console.Show()
			d.console.Focus()
		})
		return nil
	}
	return errors.New("未知页面")
}

func main() {
	mygo.App.SetName("LitoMore Live")
	if !mygo.App.RequestSingleInstanceLock() {
		return
	}
	exe, err := os.Executable()
	if err != nil {
		log.Fatal(err)
	}
	base, err := os.UserConfigDir()
	if err != nil {
		log.Fatal(err)
	}
	mode := ""
	dir := filepath.Join(base, "LitoMore Live")
	resources := filepath.Join(filepath.Dir(exe), "../Resources")
	if dev := os.Getenv("BLIVECHAT_SAY_DEV_DIR"); mygo.IsDev() && dev != "" {
		resources = filepath.Join(dev, "Resources")
		mode = os.Getenv("BLIVECHAT_SAY_DEV_MODE")
		dir = filepath.Join(dev, "profile")
		if mode == "clone" {
			dir = os.Getenv("BLIVECHAT_SAY_DEV_PROFILE")
			if !filepath.IsAbs(dir) {
				log.Fatal("Missing temporary profile")
			}
		}
	}
	if mode != "attach" {
		if err := os.MkdirAll(dir, 0700); err != nil {
			log.Fatal(err)
		}
	}
	d := &Desktop{mode: mode, dir: dir, resources: resources, status: Status{State: "starting"}}
	if mode == "attach" {
		d.status.Port = attachedPort
	}
	var window *mygo.Window
	show := func() {
		if mode == "attach" {
			d.Open("console")
			return
		}
		if window != nil {
			if window.IsMinimized() {
				window.Restore()
			}
			window.Show()
			window.Focus()
		}
	}
	mygo.App.OnActivate(func(visible bool) {
		if !visible {
			show()
		}
	})
	mygo.App.OnSecondInstance(func([]string, string) { show() })
	mygo.App.WhenReady(func() {
		icon, _ := assets.ReadFile("assets/tray.png")
		item := func(label string, fn func()) *mygo.MenuItem {
			return &mygo.MenuItem{Label: label, Click: func(*mygo.MenuItem, *mygo.Window) { fn() }}
		}
		var items []*mygo.MenuItem
		if mode == "attach" {
			items = append(items, item("打开实时控制台 · 3210", show))
		} else {
			consoleLabel := "打开语音控制台"
			if mode == "clone" {
				consoleLabel = "打开控制台 · 临时副本"
			}
			items = append(items, item("直播间连接", show), item(consoleLabel, func() {
				if d.Open("console") != nil {
					show()
				}
			}))
		}
		browser := item("在浏览器中打开控制台", func() { go d.Open("browser") })
		items = append(items, browser)
		var host, disconnect, start, stop *mygo.MenuItem
		if mode != "attach" {
			host = item("打开 BLiveChat", func() { go d.Open("host") })
			disconnect = item("断开当前房间", func() { go d.Connect("stop", "") })
			start = item("启动服务", func() {
				if err := d.start(); err != nil {
					log.Print(err)
					show()
				}
			})
			stop = item("停止服务", func() { go d.stop() })
			items = append(items, host, mygo.Separator(), disconnect, start, stop,
				item("打开数据目录", func() { go d.Open("logs") }))
		}
		items = append(items, mygo.Separator(), &mygo.MenuItem{Role: mygo.RoleQuit, Label: "退出 LitoMore Live"})
		tray, err := mygo.NewTray(mygo.TrayOptions{Icon: icon, ToolTip: "LitoMore Live", Menu: mygo.NewMenu(items)})
		if err != nil {
			log.Print(err)
		} else {
			tray.OnMenuWillOpen(func() {
				st := d.Status()
				browser.SetEnabled(st.ready())
				if mode != "attach" {
					host.SetEnabled(st.ready())
					disconnect.SetEnabled(st.activeRoom())
					start.SetVisible(st.canStart())
					stop.SetVisible(!st.canStart())
					stop.SetEnabled(st.ready())
				}
			})
		}
		d.tray = tray
		if mode == "attach" {
			show()
			return
		}
		window = mygo.NewWindow(mygo.WindowOptions{
			Title: "LitoMore Live", Content: ui.View(func() { d.launcher(window) }), Frameless: true, CornerRadius: 18,
			Width: 482, Height: 436, MinWidth: 438, MinHeight: 436,
		})
		window.OnClose(func(e *mygo.CloseEvent) {
			if !e.Quitting && tray != nil {
				e.PreventDefault()
				window.Hide()
			}
		})
		if err := d.start(); err != nil {
			log.Print(err)
		}
	})
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGTERM, os.Interrupt)
	go func() { <-signals; mygo.App.Quit() }()
	err = mygo.App.Run()
	d.stop()
	if err != nil {
		log.Fatal(err)
	}
}
