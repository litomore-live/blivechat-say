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
	var table *ui.TableElement[logItem, int64]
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
	ui.Column().Style(flex, centered(1328), s.Padding(24), s.Gap(14)).Children(func() {
		row(func() {
			searchBox(query).Placeholder(c.t("搜索昵称或内容", "Search messages")).OnSubmit(apply).Style(s.Width(416))
			ui.SelectNamed(kind, keys, func(k string) string { return labels[k] }).Style(dropdown).OnChange(apply).Style(s.Width(148))
			spacer()
			liveSwitch(live, c.t("实时", "Live"))
			primary(c.t("查询", "Search")).OnClick(apply)
		})
		row(func() {
			input(from).Placeholder(c.t("起始时间", "From")).OnSubmit(apply).Style(s.Width(204), s.Height(36)).Tooltip("YYYY-MM-DD HH:MM")
			input(until).Placeholder(c.t("截止时间", "Until")).OnSubmit(apply).Style(s.Width(204), s.Height(36)).Tooltip("YYYY-MM-DD HH:MM")
			spacer()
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
		table = c.logTable(page, labels)
		ui.Row().Style(across, s.Gap(20), s.Justify(s.Center)).Children(func() {
			button(c.t("上一页", "Newer")).Disabled(func() bool { page.Get(); return len(cursors) == 0 }).OnClick(func() {
				if len(cursors) > 0 {
					cursors = cursors[:len(cursors)-1]
					table.Rows.ScrollTo(0, s.Start)
					fetch()
				}
			})
			ui.Text(func() string { page.Get(); return fmt.Sprintf(c.t("第 %d 页", "Page %d"), len(cursors)+1) }).Style(note)
			button(c.t("下一页", "Older")).Disabled(func() bool { return !page.Get().More }).OnClick(func() {
				entries := page.Peek().Entries
				if len(entries) > 0 {
					cursors = append(cursors, entries[len(entries)-1])
					table.Rows.ScrollTo(0, s.Start)
					fetch()
				}
			})
		})
	})
	fetch()
	every(3*time.Second, func() {
		first, _ := table.Rows.Visible()
		if first == 0 && live.Peek() && len(cursors) == 0 && params.Get("until") == "" && c.window.IsVisible() {
			fetch()
		}
	})
}

func (c *console) logMessage(e logItem) string {
	if e.Type != "system" {
		if e.Content != "" {
			return e.Content
		}
		switch e.Type {
		case "enter":
			return c.t("进入了直播间", "Entered the room")
		case "follow":
			return c.t("关注了直播间", "Followed the channel")
		case "like":
			return c.t("点赞了直播间", "Liked the stream")
		case "share":
			return c.t("分享了直播间", "Shared the stream")
		}
		return "—"
	}
	message := e.Content
	switch e.Content {
	case "connected":
		message = c.t("已连接 blivechat", "Connected to blivechat")
	case "disconnected":
		message = c.t("已断开与 blivechat 的连接", "Disconnected from blivechat")
	case "reconnecting":
		message = c.t("正在重新连接 blivechat", "Reconnecting to blivechat")
	case "speechFailed":
		message = c.t("语音播报失败", "Speech playback failed")
	}
	reason := e.Details.Reason
	if e.Details.ReasonEn != "" {
		reason = c.t(reason, e.Details.ReasonEn)
	}
	for _, part := range []string{reason, e.Details.Message} {
		if part != "" {
			message += " · " + part
		}
	}
	return message
}

func logTag(kind string) s.Attr {
	bg, fg := lilac, purple
	switch kind {
	case "text":
		bg, fg = s.Hex("#C9FAF0"), s.Hex("#0F615C")
	case "system":
		bg, fg = s.Hex("#F1EEF4"), muted
	case "member", "paidGift", "freeGift", "superChat":
		bg, fg = s.Hex("#FFE1F4"), s.Hex("#90215B")
	}
	return s.Of(bold, oneLine, s.FontSize(12), s.TextColor(fg), s.Background(bg), s.Radius(4), s.Padding(3, 8))
}

func (c *console) logTable(page *ui.Signal[*historyPage], labels map[string]string) *ui.TableElement[logItem, int64] {
	var table *ui.TableElement[logItem, int64]
	columns := []ui.TableColumn{
		{Title: c.t("时间", "Time"), Width: 164, MinWidth: 108},
		{Title: c.t("事件类型", "Event type"), Width: 112, MinWidth: 80},
		{Title: c.t("观众", "Viewer"), Width: 152, MinWidth: 90},
		{Title: c.t("消息内容", "Message"), MinWidth: 220},
		{Title: c.t("直播间", "Room"), Width: 110, MinWidth: 80},
	}
	copyName := c.t("复制昵称", "Copy name")
	copyMessage := c.t("复制消息内容", "Copy message")
	ui.Column().Style(flex, stroke, s.Radius(10), s.Background(white), s.Overflow(s.Clip)).Children(func() {
		table = ui.Table(func() []logItem { return page.Get().Entries }, func(e logItem) int64 { return e.ID }, columns, func(e logItem, col int) {
			switch col {
			case 0:
				date := time.UnixMilli(e.Time)
				ui.Text(date.Format("2006-01-02")).Style(note, s.FontSize(12), oneLine)
				ui.Text(date.Format("15:04:05")).Style(bold, s.FontSize(12), oneLine)
			case 1:
				ui.Text(labels[e.Type]).Style(logTag(e.Type))
			case 2:
				if e.Author == "" {
					ui.Text("—").Style(note)
					return
				}
				ui.ButtonBase().Label(copyName+" · "+e.Author).Tooltip(e.Author+" · "+copyName).Style(flex, s.Width(0), s.Direction(s.Horizontal), s.Justify(s.Start), s.Align(s.Center), s.Gap(5), s.Padding(0)).OnClick(func() {
					mygo.Clipboard.WriteText(e.Author)
				}).Children(func() {
					ui.Text(e.Author).Style(bold, s.SingleLine(true), s.FontSize(13), s.Hover(s.TextColor(purple)))
					ui.Box().Style(s.Size(13)).AccessHidden(true).Draw(func(p *ui.Painter, r ui.Rect) {
						p.Fill(ui.Rect{X: r.X + 3, Y: r.Y, W: 10, H: 10}, muted, 2)
						p.Fill(ui.Rect{X: r.X + 4.5, Y: r.Y + 1.5, W: 7, H: 7}, white, 1)
						p.Fill(ui.Rect{X: r.X, Y: r.Y + 3, W: 10, H: 10}, muted, 2)
						p.Fill(ui.Rect{X: r.X + 1.5, Y: r.Y + 4.5, W: 7, H: 7}, white, 1)
					})
				})
			case 3:
				message := c.logMessage(e)
				color := ink
				if e.Type == "system" && e.Content == "speechFailed" {
					color = red
				}
				ui.Text(strings.Join(strings.Fields(message), " ")).Style(flex, s.Width(0), s.SingleLine(true), s.FontSize(14), s.TextColor(color)).Tooltip(message)
			case 4:
				room := "—"
				if e.Room != 0 {
					room = fmt.Sprintf("#%d", e.Room)
				}
				ui.Text(room).Style(note, s.SingleLine(true), s.FontSize(12)).TooltipTruncated()
			}
		}).Label(c.t("运行日志", "Activity log")).RowHeight(40).KeepOffset(true).Style(flex)
		table.HeaderCell(func(cell ui.Element, _ int) { cell.Style(s.Background(lilac), s.FontSize(13), bold) })
		table.Rows.RowStyle(s.Of(s.BorderWidth(0, 0, 1, 0), s.BorderColor(line), s.Hover(s.Background(paper))))
		table.CellMenu(func(menu *ui.Menu, e logItem, _ int) {
			menu.Item(copyMessage).OnClick(func() { mygo.Clipboard.WriteText(c.logMessage(e)) })
			if e.Author != "" {
				menu.Item(copyName).OnClick(func() { mygo.Clipboard.WriteText(e.Author) })
			}
		})
		ui.Show(func() bool { return len(page.Get().Entries) == 0 }, func() {
			ui.Text(c.t("没有匹配的记录", "No matching events")).Style(note, s.Position(s.Absolute), s.AlignSelf(s.Center), s.Top(76))
		})
	})
	return table
}
