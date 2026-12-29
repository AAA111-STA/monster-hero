//go:build windows

package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

func newPlatformJob() (any, error) {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return nil, err
	}
	info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err = windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info))); err != nil {
		windows.CloseHandle(job)
		return nil, err
	}
	return job, nil
}

func closePlatformJob(j any) {
	if h, ok := j.(windows.Handle); ok && h != 0 {
		windows.CloseHandle(h)
	}
}

func prepareCommand(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}

func trackProcess(j any, p *os.Process) error {
	job, ok := j.(windows.Handle)
	if !ok || job == 0 {
		return errors.New("任务对象未初始化")
	}
	h, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(p.Pid))
	if err != nil {
		return err
	}
	defer windows.CloseHandle(h)
	return windows.AssignProcessToJobObject(job, h)
}

func pythonExecutableCandidates(projectDir, exeDir string) []string {
	paths := []string{
		filepath.Join(projectDir, "runtime", "python", "python.exe"),
		filepath.Join(projectDir, "runtime", "venv", "Scripts", "python.exe"),
		filepath.Join(projectDir, "python", "python.exe"),
		filepath.Join(projectDir, "venv", "Scripts", "python.exe"),
		filepath.Join(projectDir, ".venv", "Scripts", "python.exe"),
	}
	if exeDir != "" {
		paths = append(paths,
			filepath.Join(exeDir, "runtime", "python", "python.exe"),
			filepath.Join(exeDir, "python", "python.exe"),
		)
	}
	return paths
}

func nodeExecutable(projectDir string) string {
	bundled := filepath.Join(projectDir, "agent-runtime", "node", "node.exe")
	if st, err := os.Stat(bundled); err == nil && !st.IsDir() {
		return bundled
	}
	if p, err := exec.LookPath("node"); err == nil {
		return p
	}
	return "node"
}

func defaultUserDataDir() string {
	if v := os.Getenv("LOCALAPPDATA"); v != "" {
		return filepath.Join(v, "MonsterHero", "UserData")
	}
	base, err := os.UserConfigDir()
	if err != nil || base == "" {
		base = os.TempDir()
	}
	return filepath.Join(base, "MonsterHero", "UserData")
}

func updatesSupported() bool { return true }

func verifyPublisher(path string) error {
	script := "$s=Get-AuthenticodeSignature -LiteralPath $env:STUDIO_PACKAGE; if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Thumbprint -ne $env:STUDIO_PUBLISHER){exit 1}"
	cmd := exec.Command("powershell.exe", "-NonInteractive", "-NoProfile", "-Command", script)
	prepareCommand(cmd)
	cmd.Env = append(os.Environ(), "STUDIO_PACKAGE="+path, "STUDIO_PUBLISHER="+publisherThumbprint)
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("publisher verification failed: %w", err)
	}
	return nil
}
