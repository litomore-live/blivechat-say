package main

import (
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// LitoMore Live UI, DESIGN.md and prompts/components at litomore-live/ui@d2f9301.
// Controls stay native to MyGo, including their keyboard and accessibility behavior.
var (
	ink      = s.Hex("#30203E")
	paper    = s.Hex("#F5EFFF")
	white    = s.Hex("#ffffff")
	purple   = s.Hex("#7943C6")
	muted    = s.Hex("#705d83")
	lilac    = s.Hex("#f1e7ff")
	mint     = s.Hex("#B6EDDB")
	pink     = s.Hex("#FFB9D4")
	line     = s.Hex("#e1d6ef")
	red      = s.Hex("#a42a51")
	lavender = s.Hex("#C5A6FF")
	yellow   = s.Hex("#FFE483")
	across   = s.Of(s.Align(s.Center), s.Gap(8))
	full     = s.Of(s.Width(s.Fill), s.Height(s.Fill))
	flex     = s.Of(s.Grow(1), s.MinWidth(0), s.Shrink(1))
	bold     = s.Of(s.FontWeight(s.Bold), s.TextColor(ink))
	note     = s.Of(s.FontSize(13), s.TextColor(muted))
	oneLine  = s.Of(s.MaxLines(1), s.Ellipsis("…"))
	stroke   = s.Of(s.BorderWidth(2), s.BorderColor(ink), s.Radius(6))
	pop      = s.Of(stroke, s.Shadow(s.BoxShadow{X: 2, Y: 2, Color: ink}))
	logo     = picture("speech")
	radio    = picture("radio")
	star     = picture("star")
	listener = picture("listener")
)

func picture(name string) *ui.SVG {
	data, err := assets.ReadFile("assets/" + name + ".svg")
	if err != nil {
		panic(err)
	}
	return ui.MustParseSVG(data)
}

func spacer() { ui.Box().Style(s.Grow(1)) }
func rule()   { ui.Box().Style(s.Height(1), s.Width(s.Fill), s.Background(line)) }

var (
	directoryStyle = s.Of(s.Width(240), s.Padding(14), s.Gap(12), s.Background(white), s.BorderWidth(0, 1, 0, 0), s.BorderColor(line))
	directoryRow   = s.Of(across, s.Padding(9, 6))
	dropdown       = s.Of(stroke, s.Height(36), s.Background(white), s.Hover(s.Background(paper)))
	inputLook      = s.Of(stroke, s.Height(44), s.Padding(0, 12), s.Background(white), s.FontSize(14))
)

func applyTheme() {
	c := ui.Current()
	theme := ui.LightTheme().WithAccent(purple)
	theme.Text, theme.TextMuted, theme.Border = ink, muted, ink
	theme.Surface, theme.SurfaceHover, theme.SurfacePressed = white, paper, lilac
	theme.Focus, theme.FocusRingWidth, theme.FocusRingOffset = purple, 3, 2
	theme.MenuHighlight, theme.MenuHighlightText = lavender, ink
	theme.Selection = lavender
	theme.DisabledOpacity = .66
	if ui.Untrack(c.Preferences).HighContrast {
		theme.TextMuted = ink
		theme.DisabledOpacity = .85
	}
	c.SetTheme(theme)
}
func grid(p *ui.Painter, r ui.Rect) {
	if r.H > 48 {
		r.H -= 2
	}
	color := s.Hex("#E7DAFB")
	for x := r.X + 12; x < r.X+r.W; x += 24 {
		p.Line(x, r.Y, x, r.Y+r.H, 1, color)
	}
	for y := r.Y + 12; y < r.Y+r.H; y += 24 {
		p.Line(r.X, y, r.X+r.W, y, 1, color)
	}
}
func button[V ui.StringValue](label V) ui.Element {
	lift, press := float32(1), float32(2)
	if ui.Untrack(ui.Current().Preferences).ReduceMotion {
		lift, press = 0, 0
	}
	flat := s.Shadow([]s.BoxShadow{})
	return ui.Button(label).Style(pop, bold, s.Background(white), s.Height(34), s.Padding(0, 12),
		s.Hover(s.Background(paper), s.Translate(0, -lift)),
		s.Pressed(s.Background(lilac), s.Translate(press, press), flat),
		s.Disabled(flat, s.Translate(0, 0)))
}
func primary(label string) ui.Element { return button(label).Style(s.Background(lavender)) }
func action(label string, fill s.Color, click func()) ui.Element {
	return button(label).Style(s.Background(fill), s.Height(42), s.Padding(0, 16)).OnClick(click)
}
func input(v *ui.Signal[string]) *ui.TextInputElement {
	field := ui.TextInput(v)
	field.Style(inputLook)
	return field
}
func searchBox(v *ui.Signal[string]) *ui.TextInputElement {
	field := ui.SearchField(v)
	field.Style(stroke, s.Height(36), s.Background(white))
	return field
}
func liveSwitch(v *ui.Signal[bool], label string) ui.Element {
	return ui.SwitchBase(v).Label(label).Style(s.Direction(s.Horizontal), across, s.MinHeight(32), s.HitSlop(4)).Children(func() {
		ui.Text(label).Style(flex, s.FontSize(14))
		ui.Row().Style(stroke, s.Width(44), s.Height(24), s.Padding(2), s.Align(s.Center),
			s.Background(func() s.Color {
				if v.Get() {
					return s.Hex("#8955ED")
				}
				return s.Hex("#ECE6F4")
			})).Children(func() {
			ui.Box().Style(s.Size(16), s.BorderColor(ink), s.BorderWidth(2), s.Radius(3), s.Background(white),
				s.Dynamic(func() s.Attr {
					if v.Get() {
						return s.Translate(20, 0)
					}
					return s.Translate(0, 0)
				}))
		})
	})
}

func centered(width float32) s.Attr {
	return s.Of(s.Width(s.Fill), s.MaxWidth(width), s.AlignSelf(s.Center))
}

func gainSlider(label string, value *ui.Signal[float64]) ui.Element {
	slider := ui.SliderBase(value, 0, 2, ui.SliderOptions{Step: 0.01, LargeStep: 0.1}).Label(label).Style(s.Height(22), s.HitSlop(4), s.Radius(4))
	slider.Draw(func(p *ui.Painter, r ui.Rect) {
		y := r.Y + r.H/2
		x := r.X + 10 + (r.W-20)*float32(value.Peek()/2)
		p.Fill(ui.Rect{X: r.X, Y: y - 5, W: r.W, H: 10}, ink, 4)
		p.Fill(ui.Rect{X: r.X + 2, Y: y - 3, W: r.W - 4, H: 6}, paper, 2)
		p.Fill(ui.Rect{X: r.X + 2, Y: y - 3, W: x - r.X - 2, H: 6}, lavender, 2)
		p.Fill(ui.Rect{X: x - 10, Y: y - 10, W: 20, H: 20}, ink, 4)
		p.Fill(ui.Rect{X: x - 8, Y: y - 8, W: 16, H: 16}, pink, 2)
	})
	ui.Effect(func() { value.Get(); slider.Repaint() })
	return slider
}
