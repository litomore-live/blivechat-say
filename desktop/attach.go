package main

import (
	"io"
	"net/http"
	"strings"
	"time"
)

const attachedPort = 3210

// Only probe the static console. Never request settings, restart the existing
// host, or follow a redirect to another service.
func consoleAvailable(url string) bool {
	client := &http.Client{
		Timeout:       2 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	resp, err := client.Get(url)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return false
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 16384))
	return err == nil && strings.Contains(string(data), "<title>blivechat-say · Speech console</title>")
}

// Called by the console's status poll while attached. Limit the HTTP checks
// independently of the UI's refresh rate.
func (d *Desktop) checkConsole(force bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.checking || (!force && time.Since(d.lastCheck) < 5*time.Second) {
		return
	}
	d.checking = true
	if force && d.status.State == "offline" {
		d.status.State = "starting"
	}
	go func() {
		status := Status{State: "offline", Port: attachedPort}
		if consoleAvailable(status.url()) {
			status.State = "attached"
		}
		d.mu.Lock()
		d.checking = false
		d.lastCheck = time.Now()
		d.status = status
		d.mu.Unlock()
	}()
}
