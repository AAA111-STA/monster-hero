//go:build !windows

package main

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"time"
)

type unixJob struct {
	mu    sync.Mutex
	procs []*os.Process
}

func newPlatformJob() (any, error) {
	return &unixJob{}, nil
}

func closePlatformJob(j any) {
	job, ok := j.(*unixJob)
	if !ok || job == nil {
		return
	}
	job.mu.Lock()
	procs := append([]*os.Process(nil), job.procs...)
	job.procs = nil
	job.mu.Unlock()
	for _, p := range procs {
		if p == nil {
			continue
		}
		// Each service is started in its own process group, so signalling -pid
		// also stops the child processes it spawned (kernel, MCP helpers).
		_ = syscall.Kill(-p.Pid, syscall.SIGTERM)
		pid := p.Pid
		time.AfterFunc(1500*time.Millisecond, func() {
			_ = syscall.Kill(-pid, syscall.SIGKILL)
		})
	}
}

func prepareCommand(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
}

func trackProcess(j any, p *os.Process) error {
	job, ok := j.(*unixJob)
	if !ok || job == nil {
		return errors.New("process registry not initialised")
	}
	job.mu.Lock()
	job.procs = append(job.procs, p)
	job.mu.Unlock()
	return nil
}

func pythonExecutableCandidates(projectDir, exeDir string) []string {
	paths := []string{
		filepath.Join(projectDir, "runtime", "python", "bin", "python3"),
		filepath.Join(projectDir, "runtime", "venv", "bin", "python3"),
		filepath.Join(projectDir, "python", "bin", "python3"),
		filepath.Join(projectDir, "venv", "bin", "python3"),
		filepath.Join(projectDir, ".venv", "bin", "python3"),
	}
	if exeDir != "" {
		paths = append(paths,
			filepath.Join(exeDir, "runtime", "python", "bin", "python3"),
			filepath.Join(exeDir, "python", "bin", "python3"),
		)
	}
	return paths
}

func nodeExecutable(projectDir string) string {
	for _, rel := range []string{
		filepath.Join("agent-runtime", "node", "bin", "node"),
		filepath.Join("agent-runtime", "node", "node"),
	} {
		bundled := filepath.Join(projectDir, rel)
		if st, err := os.Stat(bundled); err == nil && !st.IsDir() {
			return bundled
		}
	}
	if p, err := exec.LookPath("node"); err == nil {
		return p
	}
	return "node"
}

func defaultUserDataDir() string {
	base, err := os.UserConfigDir()
	if err != nil || base == "" {
		if home, herr := os.UserHomeDir(); herr == nil {
			base = filepath.Join(home, "Library", "Application Support")
		} else {
			base = os.TempDir()
		}
	}
	return filepath.Join(base, "GISStudio", "UserData")
}

func updatesSupported() bool { return false }

func verifyPublisher(string) error {
	return errors.New("self-update is currently available on Windows only")
}
