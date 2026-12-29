package main

import (
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

type logItem struct {
	ID, Time, Room        int64
	Author, Content, Type string
	Details               struct{ Reason, ReasonEn, Message string }
}
type historyPage struct {
	Entries []logItem
	More    bool
}

func (c *console) history() {
	query, kind := ui.NewSignal(""), ui.NewSignal("")
	from, until := ui.NewSignal(""), ui.NewSignal("")
	live := ui.NewSignal(true)
	page := ui.NewSignal(&historyPage{})
	labels := map[string]string{"": c.t("全部事件", "All events"), "system": c.t("系统", "System")}
	keys := []string{""}
	for _, e := range eventTypes {
		keys = append(keys, e.key)
		labels[e.key] = c.name(e)
	}
	keys = append(keys, "system")
	var cursors []logItem
	params := url.Values{}
	serial := 0
	ui.OnCleanup(func() { serial++ })
	fetch := func() {
		serial++
		call := serial
		path := "history?" + params.Encode()
		if len(cursors) > 0 {
			end := cursors[len(cursors)-1]
			path += fmt.Sprintf("&beforeTime=%d&beforeId=%d", end.Time, end.ID)
		}
		result := &historyPage{}
		c.send(path, nil, result, func(err error) {
			if call != serial {
				return
			}
			if err != nil {
				c.notify(err.Error(), true)
				return
			}
			page.Set(result)
		})
	}
	const layout = "2006-01-02 15:04"
	apply := func() {
		next := url.Values{"q": {strings.TrimSpace(query.Peek())}, "type": {kind.Peek()}}
		for key, raw := range map[string]string{"from": from.Peek(), "until": until.Peek()} {
			if raw == "" {
				continue
			}
			t, err := time.ParseInLocation(layout, raw, time.Local)
			if err != nil {
				c.notify(c.t("时间格式为 YYYY-MM-DD HH:MM", "Use YYYY-MM-DD HH:MM"), true)
				return
			}
			if key == "until" {
				t = t.Add(time.Minute)
			}
			next.Set(key, strconv.FormatInt(t.UnixMilli(), 10))
		}
		params = next
		cursors = nil
		page.Set(&historyPage{})
		c.notify("", false)
		fetch()
	}
	ui.Column().Style(flex, s.Padding(22), s.Gap(14)).Children(func() {
		row(func() {
			searchBox(query).Placeholder(c.t("搜索昵称或内容", "Search messages")).OnSubmit(apply).Style(flex)
			ui.SelectNamed(kind, keys, func(k string) string { return labels[k] }).Style(dropdown).OnChange(apply).Style(s.Width(130))
			liveSwitch(live, c.t("实时", "Live"))
			primary(c.t("查询", "Search")).OnClick(apply)
		})
		row(func() {
			input(from).Placeholder(c.t("起始时间", "From")).OnSubmit(apply).Style(flex, s.Width(0))
			input(until).Placeholder(c.t("截止时间", "Until")).OnSubmit(apply).Style(flex, s.Width(0))
			for i, name := range []string{c.t("近一小时", "Last hour"), c.t("今天", "Today"), c.t("昨天", "Yesterday"), c.t("重置", "Reset")} {
				button(name).OnClick(func() {
					now := time.Now()
					today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local)
					until.Set("")
					switch i {
					case 0:
						from.Set(now.Add(-time.Hour).Format(layout))
					case 1:
						from.Set(today.Format(layout))
					case 2:
						from.Set(today.AddDate(0, 0, -1).Format(layout))
						until.Set(today.Add(-time.Minute).Format(layout))
					case 3:
						from.Set("")
						kind.Set("")
						query.Set("")
					}
					apply()
				})
			}
		})
		ui.Show(func() bool { return len(page.Get().Entries) == 0 }, func() { ui.Text(c.t("没有匹配的记录", "No matching events")).Style(note) })
		ui.List(func() []logItem { return page.Get().Entries }, func(e logItem) int64 { return e.ID }, func(e logItem, _ ui.ListRow) {
			ui.Column().Style(s.Padding(12), s.Gap(5), s.BorderWidth(0, 0, 1, 0), s.BorderColor(line)).Children(func() {
				row(func() {
					ui.Text(time.UnixMilli(e.Time).Format("01-02 15:04:05")).Style(note)
					ui.Text(labels[e.Type]).Style(bold, s.TextColor(purple))
					if e.Room != 0 {
						ui.Text(fmt.Sprintf("#%d", e.Room)).Style(note)
					}
					if e.Author != "" {
						button(e.Author).OnClick(func() { mygo.Clipboard.WriteText(e.Author) })
					}
				})
				text := e.Content
				if e.Type == "system" {
					if c.locale.Peek() == "简体中文" {
						if v := map[string]string{"connected": "已连接", "disconnected": "已断开", "reconnecting": "正在重连", "speechFailed": "播报失败"}[text]; v != "" {
							text = v
						}
					}
					reason := e.Details.Reason
					if e.Details.ReasonEn != "" {
						reason = c.t(reason, e.Details.ReasonEn)
					}
					if reason != "" {
						text += " · " + reason + " " + e.Details.Message
					}
				}
				ui.Text(text)
			})
		}).Style(s.Grow(1), s.Background(white), s.Radius(10))
		row(func() {
			button(c.t("上一页", "Newer")).Disabled(func() bool { page.Get(); return len(cursors) == 0 }).OnClick(func() {
				if len(cursors) > 0 {
					cursors = cursors[:len(cursors)-1]
					fetch()
				}
			})
			spacer()
			button(c.t("下一页", "Older")).Disabled(func() bool { return !page.Get().More }).OnClick(func() {
				entries := page.Peek().Entries
				if len(entries) > 0 {
					cursors = append(cursors, entries[len(entries)-1])
					fetch()
				}
			})
		})
	})
	fetch()
	every(3*time.Second, func() {
		if live.Peek() && len(cursors) == 0 && params.Get("until") == "" && c.window.IsVisible() {
			fetch()
		}
	})
}
