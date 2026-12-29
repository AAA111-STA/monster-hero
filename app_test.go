package main

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDesktopAPIProxy(t *testing.T) {
	a := NewApp()
	engineSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-GIS-Token") != a.engineToken {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.Method == http.MethodPost {
			if r.ContentLength <= 0 {
				t.Errorf("expected positive Content-Length on POST, got %d", r.ContentLength)
			}
			body, _ := io.ReadAll(r.Body)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(body)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true,"path":"` + r.URL.RequestURI() + `"}`))
	}))
	defer engineSrv.Close()
	bridgeSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-GIS-Token") != a.engineToken {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"plugins":[{"id":"codex"}]}`))
	}))
	defer bridgeSrv.Close()
	a.engineURL = engineSrv.URL
	a.bridgeURL = bridgeSrv.URL

	// Reject missing/invalid token and SSE /events endpoint
	for _, tc := range []struct {
		path  string
		token string
	}{
		{"/__studio/engine/health", ""},
		{"/__studio/engine/health", "wrong-token"},
		{"/__studio/bridge/events", a.engineToken},
	} {
		req := httptest.NewRequest(http.MethodGet, tc.path, nil)
		if tc.token != "" {
			req.Header.Set("X-GIS-Token", tc.token)
		}
		rec := httptest.NewRecorder()
		a.desktopAPI(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s (token=%q): expected 403, got %d", tc.path, tc.token, rec.Code)
		}
	}

	// Valid GET with query string
	req := httptest.NewRequest(http.MethodGet, "/__studio/engine/health?check=1", nil)
	req.Header.Set("X-GIS-Token", a.engineToken)
	rec := httptest.NewRecorder()
	a.desktopAPI(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "/health?check=1") {
		t.Fatalf("engine GET proxy failed: %d %s", rec.Code, rec.Body.String())
	}

	// Valid POST with unknown incoming ContentLength (-1, simulating WebView2 COM stream)
	postReq := httptest.NewRequest(http.MethodPost, "/__studio/engine/execute", strings.NewReader(`{"code":"1+1"}`))
	postReq.ContentLength = -1
	postReq.Header.Set("Content-Type", "application/json")
	postReq.Header.Set("X-GIS-Token", a.engineToken)
	postRec := httptest.NewRecorder()
	a.desktopAPI(postRec, postReq)
	if postRec.Code != http.StatusOK || postRec.Body.String() != `{"code":"1+1"}` {
		t.Fatalf("engine POST proxy failed: %d %s", postRec.Code, postRec.Body.String())
	}

	// Valid bridge GET
	bReq := httptest.NewRequest(http.MethodGet, "/__studio/bridge/agent-plugins/catalog", nil)
	bReq.Header.Set("X-GIS-Token", a.engineToken)
	bRec := httptest.NewRecorder()
	a.desktopAPI(bRec, bReq)
	if bRec.Code != http.StatusOK || !strings.Contains(bRec.Body.String(), `"codex"`) {
		t.Fatalf("bridge GET proxy failed: %d %s", bRec.Code, bRec.Body.String())
	}
}

func TestHTTPFailure(t *testing.T) {
	a := NewApp()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-GIS-Token") != a.engineToken {
			t.Error("missing session")
		}
		w.WriteHeader(401)
	}))
	defer srv.Close()
	a.engineURL = srv.URL
	if _, err := a.ResetKernel(); err == nil {
		t.Error("reset reported success")
	}
}
func TestDesktop(t *testing.T) {
	if os.Getenv("STUDIO_INTEGRATION") != "1" {
		t.Skip("requires desktop runtime")
	}
	a := NewApp()
	if root := os.Getenv("STUDIO_TEST_ROOT"); root != "" {
		a.projectDir = root
	}
	dir := t.TempDir()
	chrome, _ := filepath.Glob(filepath.Join(os.Getenv("LOCALAPPDATA"), "ms-playwright", "chromium-*", "chrome-win64", "chrome.exe"))
	cwd, _ := os.Getwd()
	browserEnv := os.Environ()
	for _, k := range []string{"LOCALAPPDATA", "USERPROFILE", "APPDATA", "HOME", "GIS_STUDIO_HOME", "MPLCONFIGDIR"} {
		t.Setenv(k, dir)
	}
	a.home = dir
	// Ensure neither client uses a fixed port even if both preferred ports are taken.
	for _, addr := range []string{"127.0.0.1:18765", "127.0.0.1:18766"} {
		if listener, err := net.Listen("tcp4", addr); err == nil {
			defer listener.Close()
		}
	}
	if err := a.startServices(); err != nil {
		t.Fatal(err)
	}
	defer a.shutdown(context.Background())
	runtime := a.GetEngineRuntime()
	for _, key := range []string{"error", "bridgeError"} {
		if runtime[key] != "" {
			for _, name := range []string{"engine", "bridge"} {
				b, _ := os.ReadFile(filepath.Join(dir, "logs", name+".log"))
				if len(b) > 1100 {
					b = b[len(b)-1100:]
				}
				t.Log(string(b))
			}
			t.Fatal(runtime[key])
		}
	}
	t.Log("services ready", a.engineURL, a.bridgeURL)
	if a.engineURL == "http://127.0.0.1:18765" || a.bridgeURL == "http://127.0.0.1:18766" {
		t.Fatal("fallback ports not used")
	}
	for _, file := range []string{"a/model.py", "b/model.py", "中文 目录/t.R", "analysis.ipynb"} {
		if err := a.SaveScript(file, file); err != nil {
			t.Fatal(err)
		}
	}
	for _, file := range []string{"a/model.py", "b/model.py", "中文 目录/t.R", "analysis.ipynb"} {
		b, e := a.ReadScript(file)
		if e != nil || b != file {
			t.Fatal(b, e)
		}
	}
	f := filepath.Join(dir, "degrees.csv")
	os.WriteFile(f, []byte("lon,lat,value\n106,29,1\n107,30,2\n"), 0600)
	if _, e := a.LoadVectorFile(f); e == nil || !strings.Contains(e.Error(), "缺少源坐标系") {
		t.Fatalf("CSV without a CRS must request one: %v", e)
	}
	if _, e := a.engine("/load-file", map[string]string{"path": f, "sourceCrs": "EPSG:4326"}); e != nil {
		t.Fatal(e)
	}
	if b, e := a.ExecutePython("print(12*3)", false); e != nil || !strings.Contains(b, "36") {
		t.Fatal(e)
	}
	for _, ep := range []string{"/agent-plugins/catalog", "/mcp/native-status", "/skills/library-catalog", "/health"} {
		b, e := a.request(a.httpClient, a.bridgeURL+ep, nil)
		if e != nil {
			t.Fatal(ep, e)
		}
		var v map[string]any
		if err := json.Unmarshal([]byte(b), &v); err != nil {
			t.Fatal(err)
		}
		n := 0
		for key, val := range v {
			if arr, ok := val.([]any); ok {
				t.Log(key, len(arr))
				n += len(arr)
				if key == "packs" {
					sum := 0
					for _, r := range arr {
						if num, ok := r.(map[string]any)["totalSkills"].(float64); ok {
							sum += int(num)
						}
					}
					t.Log("catalog skills", sum)
				}
			}
		}
		if ep == "/health" {
			t.Log("kernelReady", v["kernelReady"])
			if v["kernelReady"] != true {
				t.Error("kernel unavailable", v["lastError"])
			}
		} else if n == 0 {
			t.Error("empty catalog", ep)
		}
	}
	if os.Getenv("STUDIO_UI_TEST") == "1" {
		if len(chrome) == 0 {
			for _, file := range []string{os.Getenv("GIS_CHROME"), filepath.Join(os.Getenv("ProgramFiles(x86)"), "Microsoft/Edge/Application/msedge.exe"), filepath.Join(os.Getenv("ProgramFiles"), "Google/Chrome/Application/chrome.exe")} {
				if stat, err := os.Stat(file); err == nil && !stat.IsDir() {
					chrome = append(chrome, file)
					break
				}
			}
		}
		if len(chrome) == 0 {
			t.Fatal("browser required for STUDIO_UI_TEST; set GIS_CHROME")
		}
		proxySrv := httptest.NewServer(http.HandlerFunc(a.desktopAPI))
		defer proxySrv.Close()
		jsonData, _ := json.Marshal(runtime)
		command := exec.Command(filepath.Join(cwd, "build/qa/browser/Scripts/python.exe"), "tests/test_ui.py")
		command.Env = append(browserEnv, "PYTHONUTF8=1", "GIS_UI_TEST_RUNTIME="+string(jsonData), "GIS_UI_TEST_PROXY="+proxySrv.URL, "GIS_CHROME="+chrome[0])
		b, err := command.CombinedOutput()
		t.Log(string(b))
		if err != nil {
			t.Error("interface smoke test failed", err)
		}
	}
	result, e := a.request(a.httpClient, a.bridgeURL+"/host-tool", map[string]any{"name": "gis_list_layers"})
	if e != nil || !strings.Contains(result, "degrees") {
		t.Error("bridge list", e)
	}
	if _, err := a.ResetKernel(); err != nil {
		t.Fatal(err)
	}
	if b, _ := a.GetEngineStatus(); !strings.Contains(b, "\"layerCount\": 0") {
		t.Error("layer count")
	}
	a.shutdown(context.Background())
	time.Sleep(750 * time.Millisecond)
	for _, url := range []string{a.engineURL, a.bridgeURL} {
		if _, e := a.request(a.httpClient, url+"/session", nil); e == nil {
			t.Error("service survived exit")
		}
	}
}

func TestReleaseCheck(t *testing.T) {
	for _, v := range []string{"0.1.0", "0.2.0", "3.invalid", "1.2.0-rc", "2.0", "999.0.-1"} {
		if newer(v) {
			t.Error(v)
		}
	}
	if !newer("0.10.0") || !newer("1.0.0") {
		t.Error("semantic order")
	}
	if validHTTPS("http://example.com") || validHTTPS("file:///test") || !validHTTPS("https://example.com/manifest") {
		t.Error("scheme")
	}
}
