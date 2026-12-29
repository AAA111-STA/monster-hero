package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
	"strconv"
)

// Both values are supplied by the release pipeline. Local builds never contact an update server.
var releaseFeed, publisherThumbprint string

const desktopVersion = "0.2.0"

type release struct {
	Version string
	URL     string
	SHA256  string
}

func validHTTPS(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil
}

func newer(version string) bool {
	v := strings.Split(version, ".")
	cur := strings.Split(desktopVersion, ".")
	if len(v) != 3 {
		return false
	}
	cmp := 0
	for i, part := range v {
		a, err := strconv.Atoi(part)
		if err != nil || a < 0 || strconv.Itoa(a) != part {
			return false
		}
		b, _ := strconv.Atoi(cur[i])
		if cmp == 0 {
			cmp = a - b
		}
	}
	return cmp > 0
}

func verifyPublisher(path string) error {
	script := "$s=Get-AuthenticodeSignature -LiteralPath $env:STUDIO_PACKAGE; if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Thumbprint -ne $env:STUDIO_PUBLISHER){exit 1}"
	cmd := exec.Command("powershell.exe", "-NonInteractive", "-NoProfile", "-Command", script)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	cmd.Env = append(os.Environ(), "STUDIO_PACKAGE="+path, "STUDIO_PUBLISHER="+publisherThumbprint)
	return cmd.Run()
}

func (a *App) onReady(ctx context.Context) {
	if validHTTPS(releaseFeed) && publisherThumbprint != "" {
		go func() {
			if err := a.checkUpdate(ctx); err != nil {
				a.appendLog("app.log", "update check: "+err.Error())
			}
		}()
	}
}

func (a *App) checkUpdate(ctx context.Context) error {
	client := &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if !validHTTPS(req.URL.String()) || len(via) > 4 {
			return errors.New("invalid release redirect")
		}
		return nil
	}}
	response, err := client.Get(releaseFeed)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		return errors.New(response.Status)
	}
	var info release
	if err = json.NewDecoder(io.LimitReader(response.Body, 65536)).Decode(&info); err != nil {
		return err
	}
	if !newer(info.Version) {
		return nil
	}
	if !validHTTPS(info.URL) || len(info.SHA256) != 64 {
		return errors.New("invalid update manifest")
	}
	answer, err := runtime.MessageDialog(ctx, runtime.MessageDialogOptions{Type: runtime.QuestionDialog, Title: "GIS Studio", Message: fmt.Sprintf("版本 %s 已发布。现在下载并验证安装包吗？旧版本和工程会保留。", info.Version)})
	if err != nil || answer != "Yes" {
		return err
	}
	client.Timeout = 30 * time.Minute
	res, err := client.Get(info.URL)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return errors.New(res.Status)
	}
	tmp, err := os.CreateTemp("", "GISStudio-Setup-*.exe")
	if err != nil {
		return err
	}
	ok := false
	defer func() {
		if !ok {
			os.Remove(tmp.Name())
		}
	}()
	hash := sha256.New()
	n, copyErr := io.Copy(io.MultiWriter(tmp, hash), io.LimitReader(res.Body, 4<<30))
	err = tmp.Close()
	if copyErr != nil {
		return copyErr
	}
	if err != nil {
		return err
	}
	if n >= 4<<30 || !strings.EqualFold(hex.EncodeToString(hash.Sum(nil)), info.SHA256) {
		return errors.New("installer checksum mismatch")
	}
	if err = verifyPublisher(tmp.Name()); err != nil {
		return errors.New("installer publisher mismatch")
	}
	cmd := exec.Command(filepath.Clean(tmp.Name()))
	if err = cmd.Start(); err != nil {
		return err
	}
	ok = true
	return cmd.Process.Release()
}
