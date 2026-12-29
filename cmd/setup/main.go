//go:build windows

// The signed installer contains a ZIP with an offset marker immediately before it.
package main

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
)

const marker = "GIS_STUDIO_OFFLINE_2"

func dialog(message string, flags uint32) int32 {
	title, _ := windows.UTF16PtrFromString("Monster Hero 遥感智能工作台")
	text, _ := windows.UTF16PtrFromString(message)
	n, _ := windows.MessageBox(0, text, title, flags)
	return n
}

func unpack(dest string) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	f, err := os.Open(exe)
	if err != nil {
		return err
	}
	defer f.Close()
	stat, err := f.Stat()
	if err != nil {
		return err
	}
	prefix, err := io.ReadAll(io.LimitReader(f, 16<<20))
	if err != nil {
		return err
	}
	index := bytes.LastIndex(prefix, []byte(marker))
	offset := index + len(marker) + 8
	if index < 0 || offset > len(prefix) {
		return fmt.Errorf("找不到安装资源")
	}
	length := int64(binary.LittleEndian.Uint64(prefix[offset-8 : offset]))
	if length <= 0 || length > stat.Size()-int64(offset) {
		return fmt.Errorf("安装包不完整")
	}
	r, err := zip.NewReader(io.NewSectionReader(f, int64(offset), length), length)
	if err != nil {
		return err
	}
	for _, file := range r.File {
		rel := filepath.FromSlash(file.Name)
		if !filepath.IsLocal(rel) || strings.Contains(rel, ":") || !file.Mode().IsRegular() {
			return fmt.Errorf("不支持的路径 %s", rel)
		}
		path := filepath.Join(dest, rel)
		if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
			return err
		}
		in, err := file.Open()
		if err != nil {
			return err
		}
		out, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
		if err != nil {
			in.Close()
			return err
		}
		_, err = io.Copy(out, in)
		closeErr := out.Close()
		in.Close()
		if err != nil {
			return fmt.Errorf("%s: %w", rel, err)
		}
		if closeErr != nil {
			return closeErr
		}
	}
	for _, rel := range []string{"MonsterHero.exe", "agent-runtime/node/node.exe", "engine/gis_engine.py", "runtime/python/python.exe", "installed.json"} {
		if _, err := os.Stat(filepath.Join(dest, rel)); err != nil {
			return err
		}
	}
	return nil
}

func shortcuts(dir string) error {
	script := "$w=New-Object -ComObject WScript.Shell\n" +
		"$dest = Join-Path ([Environment]::GetFolderPath('Programs')) 'Monster Hero 遥感智能工作台'\n" +
		"New-Item -ItemType Directory -Force -Path $dest | Out-Null\n" +
		"$app=$w.CreateShortcut((Join-Path $dest 'Monster Hero 遥感智能工作台.lnk'))\n" +
		"$app.TargetPath=(Join-Path $env:STUDIO_DEST 'MonsterHero.exe')\n" +
		"$app.WorkingDirectory=$env:STUDIO_DEST\n$app.Save()"
	cmd := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'\n"+script)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	cmd.Env = append(os.Environ(), "STUDIO_DEST="+dir)
	return cmd.Run()
}

func installCommand(dir string) error {
	cmdPath := filepath.Join(dir, "monster-hero.cmd")
	if err := os.WriteFile(cmdPath, []byte("@echo off\r\nstart \"\" \"%~dp0MonsterHero.exe\" %*\r\n"), 0644); err != nil {
		return err
	}
	script := "$ErrorActionPreference='Stop'\n" +
		"$dest=$env:STUDIO_DEST\n" +
		"$p=[Environment]::GetEnvironmentVariable('Path','User')\n" +
		"if(-not $p){$p=''}\n" +
		"$parts=@($p.Split(';') | Where-Object { $_ -and $_.TrimEnd('\\') -ne $dest.TrimEnd('\\') })\n" +
		"$parts += $dest\n" +
		"[Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User')\n"
	cmd := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	cmd.Env = append(os.Environ(), "STUDIO_DEST="+dir)
	return cmd.Run()
}

func main() {
	if len(os.Args) == 3 && os.Args[1] == "--extract" {
		if err := os.Mkdir(os.Args[2], 0755); err != nil {
			os.Exit(2)
		}
		if err := unpack(os.Args[2]); err != nil {
			os.WriteFile(filepath.Join(os.Args[2], "extract-error.txt"), []byte(err.Error()), 0600)
			os.Exit(1)
		}
		return
	}
	base := filepath.Join(os.Getenv("LOCALAPPDATA"), "MonsterHero", "Versions")
	if dialog("安装 Monster Hero 遥感智能工作台 到当前用户目录并创建开始菜单快捷方式？\n\n请预留 6 GB 空间。解压期间请稍候，完成后会有提示。旧版本将保留，可从 Versions 目录启动。", windows.MB_YESNO|windows.MB_ICONQUESTION) != 6 {
		return
	}
	if err := os.MkdirAll(base, 0755); err != nil {
		dialog(err.Error(), windows.MB_ICONERROR)
		return
	}
	dest, err := os.MkdirTemp(base, "0.2.0-"+time.Now().Format("20060102")+"-")
	if err == nil {
		err = unpack(dest)
	}
	if err == nil {
		err = shortcuts(dest)
	}
	if err == nil {
		err = installCommand(dest)
	}
	if err != nil {
		dialog("安装未完成。"+err.Error()+"\n"+dest, windows.MB_ICONERROR)
		return
	}
	dialog("安装完成。可以从开始菜单打开 Monster Hero 遥感智能工作台，或在新终端输入 monster-hero 启动。\n"+dest, windows.MB_ICONINFORMATION)
}
