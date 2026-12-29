package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"golang.org/x/sys/windows"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

type App struct {
	ctx         context.Context
	mu          sync.Mutex
	job         windows.Handle
	home        string
	bridgeURL   string
	bridgeErr   string
	closed      bool
	pending     bool
	engineURL   string
	engineToken string
	engineErr   string
	projectDir  string
	httpClient  *http.Client
}

type ScriptEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
	Size int64  `json:"size"`
}

// appendLog appends a timestamped line to logs/<name>; logging must never break startup.
func (a *App) appendLog(name string, message string) {
	dir := filepath.Join(a.home, "logs")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return
	}
	f, err := os.OpenFile(filepath.Join(dir, name), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = fmt.Fprintf(f, "%s %s\n", time.Now().Format("2006-01-02 15:04:05"), message)
}

func randomToken() string {
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("gis-%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}

func NewApp() *App {
	cwd, _ := os.Getwd()
	return &App{
		projectDir:  cwd,
		engineToken: randomToken(),
		httpClient:  &http.Client{Timeout: 120 * time.Second},
	}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	a.projectDir = a.resolveProjectDir()
	a.home = os.Getenv("GIS_STUDIO_HOME")
	if a.home == "" {
		a.home = a.projectDir
		if _, err := os.Stat(filepath.Join(a.projectDir, "installed.json")); err == nil {
			a.home = filepath.Join(os.Getenv("LOCALAPPDATA"), "GISStudio", "UserData")
		}
	}
	if err := a.startServices(); err != nil {
		a.mu.Lock()
		a.engineErr = err.Error()
		a.mu.Unlock()
	} else {
		go a.relayEvents(ctx)
	}
}

func (a *App) shutdown(ctx context.Context) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.closed = true
	if a.job != 0 {
		windows.CloseHandle(a.job)
		a.job = 0
	}
}

func (a *App) SetPendingChanges(pending bool) { a.mu.Lock(); a.pending = pending; a.mu.Unlock() }
func (a *App) beforeClose(ctx context.Context) bool {
	a.mu.Lock()
	dirty := a.pending
	a.mu.Unlock()
	if !dirty {
		return false
	}
	choice, err := runtime.MessageDialog(ctx, runtime.MessageDialogOptions{Type: runtime.QuestionDialog, Title: "GIS Studio", Message: "尚有未保存的更改或运行中的任务。确定放弃并退出吗？", Buttons: []string{"Yes", "No"}, DefaultButton: "No", CancelButton: "No"})
	return err != nil || choice != "Yes"
}

func (a *App) resolveProjectDir() string {
	candidates := []string{}
	if exe, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exe)
		candidates = append(candidates, exeDir, filepath.Dir(exeDir), filepath.Dir(filepath.Dir(exeDir)))
	}
	if cwd, err := os.Getwd(); err == nil {
		candidates = append(candidates, cwd)
	}
	for _, dir := range candidates {
		if _, err := os.Stat(filepath.Join(dir, "engine", "gis_engine.py")); err == nil {
			return dir
		}
	}
	return a.projectDir
}

const defaultEnginePort = 18765

func localPort(preferred int) (int, error) {
	l, err := net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(preferred))
	if err != nil {
		l, err = net.Listen("tcp4", "127.0.0.1:0")
	}
	if err != nil {
		return 0, err
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port, nil
}
func resolvePythonExe(projectDir string) string {
	candidates := []string{}
	if v := strings.TrimSpace(os.Getenv("GIS_STUDIO_PYTHON")); v != "" {
		candidates = append(candidates, v)
	}
	// Production layouts: bundled runtime or project virtual environment first.
	bundled := []string{
		filepath.Join(projectDir, "runtime", "python", "python.exe"),
		filepath.Join(projectDir, "runtime", "venv", "Scripts", "python.exe"),
		filepath.Join(projectDir, "python", "python.exe"),
		filepath.Join(projectDir, "venv", "Scripts", "python.exe"),
		filepath.Join(projectDir, ".venv", "Scripts", "python.exe"),
	}
	if exe, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exe)
		bundled = append(bundled,
			filepath.Join(exeDir, "runtime", "python", "python.exe"),
			filepath.Join(exeDir, "python", "python.exe"),
		)
	}
	candidates = append(candidates, bundled...)
	for _, name := range []string{"python", "python3"} {
		if p, err := exec.LookPath(name); err == nil {
			candidates = append(candidates, p)
		}
	}
	for _, c := range candidates {
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			return c
		}
	}
	return "python"
}

func (a *App) startServices() error {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return err
	}
	info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err = windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info))); err != nil {
		windows.CloseHandle(job)
		return err
	}
	a.job = job
	ep, err := localPort(defaultEnginePort)
	if err != nil {
		return err
	}
	bp, err := localPort(18766)
	if err != nil {
		return err
	}
	for bp == ep {
		bp, err = localPort(0)
		if err != nil {
			return err
		}
	}
	a.engineURL = fmt.Sprintf("http://127.0.0.1:%d", ep)
	a.bridgeURL = fmt.Sprintf("http://127.0.0.1:%d", bp)
	python := resolvePythonExe(a.projectDir)
	node := filepath.Join(a.projectDir, "agent-runtime", "node", "node.exe")
	env := append(os.Environ(), "GIS_STUDIO_ENGINE_PORT="+strconv.Itoa(ep), "GIS_STUDIO_AGENT_PORT="+strconv.Itoa(bp),
		"GIS_STUDIO_ENGINE_TOKEN="+a.engineToken, "GIS_STUDIO_ENGINE_URL="+a.engineURL, "GIS_STUDIO_BRIDGE_URL="+a.bridgeURL,
		"GIS_STUDIO_PYTHON="+python, "GIS_STUDIO_HOME="+a.home, "PYTHONUTF8=1", "PYTHONNOUSERSITE=1", "PYTHONDONTWRITEBYTECODE=1")
	if err := os.MkdirAll(filepath.Join(a.home, "logs"), 0755); err != nil {
		return err
	}
	if err := a.launch("engine", python, "engine/gis_engine.py", env); err != nil {
		return err
	}
	if err := a.launch("bridge", node, "agent-bridge/server.mjs", env); err != nil {
		a.mu.Lock()
		a.bridgeErr = err.Error()
		a.mu.Unlock()
	}
	return nil
}

func (a *App) launch(name, bin, entry string, env []string) error {
	cmd := exec.Command(bin, filepath.Join(a.projectDir, entry))
	cmd.Dir = a.projectDir
	cmd.Env = env
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	f, err := os.OpenFile(filepath.Join(a.home, "logs", name+".log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
	if err != nil {
		return err
	}
	defer f.Close()
	cmd.Stdout = f
	cmd.Stderr = f
	if err = cmd.Start(); err != nil {
		return fmt.Errorf("%s 启动失败: %w", name, err)
	}
	h, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(cmd.Process.Pid))
	if err == nil {
		err = windows.AssignProcessToJobObject(a.job, h)
		windows.CloseHandle(h)
	}
	if err != nil {
		cmd.Process.Kill()
		cmd.Wait()
		return err
	}
	a.appendLog("app.log", fmt.Sprintf("%s started pid=%d", name, cmd.Process.Pid))
	go func() {
		err := cmd.Wait()
		a.mu.Lock()
		defer a.mu.Unlock()
		if a.closed {
			return
		}
		msg := fmt.Sprintf("%s 已退出 (%v)，请查看 %s.log 后重启工作台", name, err, name)
		if name == "engine" {
			a.engineErr = msg
		} else {
			a.bridgeErr = msg
		}
		a.appendLog("app.log", msg)
	}()
	return nil
}

func (a *App) waitService(bridge bool) (string, error) {
	deadline := time.Now().Add(55 * time.Second)
	for time.Now().Before(deadline) {
		a.mu.Lock()
		u, detail := a.engineURL, a.engineErr
		if bridge {
			u, detail = a.bridgeURL, a.bridgeErr
		}
		closed := a.closed
		a.mu.Unlock()
		if closed {
			return "", errors.New("服务已关闭")
		}
		if detail != "" {
			return "", errors.New(detail)
		}
		if u == "" {
			return "", errors.New("服务未启动")
		}
		client := &http.Client{Timeout: 1500 * time.Millisecond}
		if _, err := a.request(client, u+"/session", nil); err == nil {
			return u, nil
		}
		time.Sleep(180 * time.Millisecond)
	}
	return "", errors.New("本地服务启动超时，请检查日志")
}

func (a *App) GetEngineRuntime() map[string]string {
	u, e := a.waitService(false)
	out := map[string]string{
		"url":         u,
		"bridgeUrl":   a.bridgeURL,
		"engineProxy": "/__studio/engine",
		"bridgeProxy": "/__studio/bridge",
		"token":       a.engineToken,
	}
	if e != nil {
		out["error"] = e.Error()
	}
	if _, err := a.waitService(true); err != nil {
		out["bridgeError"] = err.Error()
	}
	return out
}
func (a *App) GetWorkspacePath() string { return a.projectDir }

func (a *App) request(client *http.Client, target string, payload any) (string, error) {
	method := "GET"
	var body io.Reader
	if payload != nil {
		b, err := json.Marshal(payload)
		if err != nil {
			return "", err
		}
		body = bytes.NewReader(b)
		method = "POST"
	}
	req, err := http.NewRequest(method, target, body)
	if err != nil {
		return "", err
	}
	req.Header.Set("X-GIS-Token", a.engineToken)
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("HTTP %d: %.800s", resp.StatusCode, data)
	}
	return string(data), nil
}
func (a *App) engine(path string, payload any) (string, error) {
	a.mu.Lock()
	u, detail := a.engineURL, a.engineErr
	a.mu.Unlock()
	if detail != "" {
		return "", errors.New(detail)
	}
	return a.request(a.httpClient, u+path, payload)
}
func (a *App) GetEngineStatus() (string, error) { return a.engine("/health", nil) }
func (a *App) ExecutePython(code string, reset bool) (string, error) {
	return a.engine("/execute", map[string]any{"code": code, "reset": reset})
}
func (a *App) ResetKernel() (string, error) { return a.engine("/reset", struct{}{}) }

func (a *App) PickSpatialFile() (string, error) {
	if a.ctx == nil {
		return "", fmt.Errorf("app context not ready")
	}
	filePath, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Open Vector Spatial Dataset",
		Filters: []runtime.FileFilter{
			{DisplayName: "GIS Vector / Table Files (*.geojson, *.shp, *.gpkg, *.json, *.csv, *.xlsx, *.xls, *.tif, *.tiff, *.zip, *.kml, *.kmz)", Pattern: "*.geojson;*.shp;*.gpkg;*.json;*.csv;*.xlsx;*.xls;*.tif;*.tiff;*.zip;*.kml;*.kmz"},
			{DisplayName: "All Files (*.*)", Pattern: "*.*"},
		},
	})
	if err != nil || filePath == "" {
		return "", err
	}
	return filePath, nil
}
func (a *App) LoadVectorFileDialog() (string, error) {
	filePath, err := a.PickSpatialFile()
	if err != nil || filePath == "" {
		return "", err
	}
	return a.LoadVectorFile(filePath)
}

func (a *App) LoadVectorFile(path string) (string, error) {
	return a.engine("/load-file", map[string]string{"path": path})
}
func (a *App) ListScripts() ([]ScriptEntry, error) {
	data, e := a.engine("/scripts", nil)
	if e != nil {
		return nil, e
	}
	var r struct{ Scripts []ScriptEntry }
	e = json.Unmarshal([]byte(data), &r)
	return r.Scripts, e
}
func (a *App) ReadScript(name string) (string, error) {
	data, e := a.engine("/scripts/"+url.PathEscape(name), nil)
	if e != nil {
		return "", e
	}
	var r struct{ Content string }
	e = json.Unmarshal([]byte(data), &r)
	return r.Content, e
}
func (a *App) SaveScript(name, content string) error {
	_, e := a.engine("/scripts/save", map[string]string{"name": name, "content": content})
	return e
}
func (a *App) CreateScript(name string) (string, error) {
	data, e := a.engine("/scripts/create", map[string]string{"name": name})
	if e != nil {
		return "", e
	}
	var r struct{ Name string }
	e = json.Unmarshal([]byte(data), &r)
	return r.Name, e
}
