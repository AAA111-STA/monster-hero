package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// WebView2 may deny a page permission to contact loopback. Serve only these
// two fixed local destinations through the app's own origin.
func (a *App) desktopAPI(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	engineURL, bridgeURL, appCtx := a.engineURL, a.bridgeURL, a.ctx
	a.mu.Unlock()

	var base, path string
	switch {
	case strings.HasPrefix(r.URL.Path, "/__studio/engine/"):
		base, path = engineURL, strings.TrimPrefix(r.URL.EscapedPath(), "/__studio/engine")
	case strings.HasPrefix(r.URL.Path, "/__studio/bridge/"):
		base, path = bridgeURL, strings.TrimPrefix(r.URL.EscapedPath(), "/__studio/bridge")
	default:
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	if base == "" || path == "/events" || !strings.HasPrefix(path, "/") || r.Header.Get("X-GIS-Token") != a.engineToken {
		http.Error(w, "Invalid desktop session", http.StatusForbidden)
		return
	}
	if r.URL.RawQuery != "" {
		path += "?" + r.URL.RawQuery
	}
	req, err := http.NewRequestWithContext(r.Context(), r.Method, base+path, r.Body)
	if err != nil {
		http.Error(w, "Invalid local request", http.StatusBadRequest)
		return
	}
	for _, k := range []string{"Content-Type", "Authorization", "X-GIS-Token", "X-GIS-Workspace"} {
		if v := r.Header.Get(k); v != "" {
			req.Header.Set(k, v)
		}
	}
	// The Python server uses Content-Length to frame POST requests. WebView2
	// provides the body as a COM stream with no reliable length.
	if r.Body != nil && r.Method != http.MethodGet && r.Method != http.MethodHead {
		data, err := io.ReadAll(r.Body)
		if err != nil {
			http.Error(w, "Could not read request", http.StatusBadRequest)
			return
		}
		req.Body = io.NopCloser(bytes.NewReader(data))
		req.ContentLength = int64(len(data))
	}
	res, err := http.DefaultTransport.RoundTrip(req)
	if err != nil {
		http.Error(w, "Local service unavailable", http.StatusBadGateway)
		return
	}
	defer res.Body.Close()
	if ct := res.Header.Get("Content-Type"); ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	if cd := res.Header.Get("Content-Disposition"); cd != "" {
		w.Header().Set("Content-Disposition", cd)
	}
	w.WriteHeader(res.StatusCode)
	id := r.Header.Get("X-GIS-Stream")
	if path == "/agent-plugins/run-stream" && id != "" && res.StatusCode == http.StatusOK && appCtx != nil {
		lines := bufio.NewReader(res.Body)
		for {
			line, err := lines.ReadString('\n')
			var message struct{ Type string }
			if json.Unmarshal([]byte(line), &message) == nil {
				if message.Type == "error" || message.Type == "done" {
					_, _ = io.WriteString(w, line)
				} else {
					runtime.EventsEmit(appCtx, "studio-stream-"+id, line)
				}
			}
			if err != nil {
				return
			}
		}
	}
	_, _ = io.Copy(w, res.Body)
}

// Wails on Windows buffers responses until the handler returns. Deliver SSE
// events on the native channel, reconnecting if the bridge starts later.
func (a *App) relayEvents(ctx context.Context) {
	for {
		a.mu.Lock()
		closed := a.closed
		bridgeURL := a.bridgeURL
		a.mu.Unlock()
		if closed || bridgeURL == "" || ctx.Err() != nil {
			return
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, bridgeURL+"/events", nil)
		if err != nil {
			return
		}
		req.Header.Set("X-GIS-Token", a.engineToken)
		res, err := http.DefaultTransport.RoundTrip(req)
		if err == nil {
			if res.StatusCode == http.StatusOK {
				reader := bufio.NewReader(res.Body)
				for {
					line, err := reader.ReadString('\n')
					if strings.HasPrefix(line, "data:") {
						runtime.EventsEmit(ctx, "studio-bridge", strings.TrimSpace(line[5:]))
					}
					if err != nil {
						break
					}
				}
			}
			res.Body.Close()
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(1500 * time.Millisecond):
		}
	}
}
