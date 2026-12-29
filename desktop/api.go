package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"net/http"
	"slices"
	"strings"
	"time"
)

// The plugin validates settings. Keep unknown fields intact when a running
// plugin and the desktop are at different versions.
type object = map[string]any
type voice struct {
	Name, Identifier, DisplayName, Language, LanguageCode, Culture string
	Aliases                                                        []string
	Enabled                                                        *bool
}
type provider struct {
	ID, Name, Model, Docs string
	PresetsOnly           bool
	Env, Missing          []string
	Voices                []voice
}
type viewer struct {
	Voice            *string
	UsedToday, Limit int
}
type snapshot struct {
	Config                        object
	Path, Revision, AudioRevision string
	Providers                     []provider
	ViewerState                   map[string]viewer
}

type api struct {
	base string
	ctx  context.Context
}

func (a api) request(path string, body []byte, dest any, zh bool) error {
	method := "GET"
	if body != nil {
		method = "PUT"
		if path == "preview" || path == "viewer-profiles" {
			method = "POST"
		}
	}
	req, err := http.NewRequestWithContext(a.ctx, method, a.base+"api/"+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	client := http.Client{Timeout: 90 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	decoder := json.NewDecoder(io.LimitReader(res.Body, 32<<20))
	if res.StatusCode != http.StatusOK {
		var why struct{ Error, ErrorZh string }
		_ = decoder.Decode(&why)
		if zh && why.ErrorZh != "" {
			why.Error = why.ErrorZh
		}
		return fmt.Errorf("%s · HTTP %d", why.Error, res.StatusCode)
	}
	if dest == nil {
		return nil
	}
	return decoder.Decode(dest)
}
func obj(m object, key string) object { v, _ := m[key].(object); return v }
func str(v any) string {
	if v == nil {
		return ""
	}
	return fmt.Sprint(v)
}
func list(m object, key string) []string {
	v, _ := m[key].([]any)
	out := make([]string, len(v))
	for i, item := range v {
		out[i] = str(item)
	}
	return out
}
func includes(m object, key, name string) bool { return slices.Contains(list(m, key), name) }
func member(m object, key, name string, on bool) {
	if includes(m, key, name) == on {
		return
	}
	old, _ := m[key].([]any)
	if on {
		m[key] = append(old, name)
	} else {
		m[key] = slices.DeleteFunc(old, func(v any) bool { return v == name })
	}
}
func (v voice) key() string {
	if v.Identifier != "" {
		return v.Identifier
	}
	return v.Name
}
func (v voice) label() string {
	text := v.DisplayName
	if text == "" {
		text = v.Name
	}
	for _, lang := range []string{v.LanguageCode, v.Language, v.Culture} {
		if lang != "" {
			return text + " · " + strings.ReplaceAll(lang, "_", "-")
		}
	}
	return text
}
func (s snapshot) update(changes object, audioDirty bool) object {
	rules := maps.Clone(s.Config)
	def := maps.Clone(obj(rules, "default"))
	payload := object{"config": rules, "revision": s.Revision, "voiceChanges": changes}
	if audioDirty {
		payload["audio"] = object{"fishAudioVoices": rules["fishAudioVoices"], "playbackGains": def["playbackGains"], "revision": s.AudioRevision}
	}
	delete(def, "playbackGains")
	delete(rules, "fishAudioVoices")
	rules["default"] = def
	return payload
}
func (s snapshot) preview(text, author, id string) object {
	settings := object{}
	for _, key := range []string{"enabledProviders", "customProviderVoices", "providerTimeoutSeconds", "maxLength", "fishAudioVoices", "fishAudioEnabled", "fishAudioTimeoutSeconds"} {
		settings[key] = s.Config[key]
	}
	def := maps.Clone(obj(s.Config, "default"))
	settings["default"] = def
	if author != "" {
		user := object{}
		if id != "" {
			user["voice"] = id
		}
		if gain := obj(obj(s.Config, "users"), author)["playbackGain"]; gain != nil {
			user["playbackGain"] = gain
		}
		settings["users"] = object{author: user}
	} else {
		def["voice"] = id
	}
	return object{"text": text, "author": author, "settings": settings}
}
