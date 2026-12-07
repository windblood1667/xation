package main

import (
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"time"
)

type PluginState string

const (
	StatePending PluginState = "pending"
	StateActive  PluginState = "active"
	StateFailed  PluginState = "failed"
	StateStopped PluginState = "stopped"
)

type Launcher func(plugin *Plugin) (*exec.Cmd, error)

func DefaultLauncher(runtime string) Launcher {
	return func(plugin *Plugin) (*exec.Cmd, error) {
		if plugin.Manifest.Main == "" {
			return nil, &ManifestError{Field: "main", Reason: "必须声明入口文件，例如 index.mjs"}
		}

		entry := plugin.Manifest.Main
		if !filepath.IsAbs(entry) {
			entry = filepath.Join(plugin.Dir, entry)
		}

		return exec.Command(runtime, entry), nil
	}
}

type Endpoint interface {
	Binding() (address string, token string, ok bool)
}

type runningProcess struct {
	mu       sync.Mutex
	manifest *Manifest
	cmd      *exec.Cmd
	conn     net.Conn
	listen   string
	token    string
	state    PluginState
	exitErr  error
	exited   chan struct{}
}

func (p *runningProcess) Binding() (string, string, bool) {
	return p.listen, p.token, p.listen != ""
}

func (p *runningProcess) State() PluginState {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.state
}

func (p *runningProcess) setState(state PluginState) {
	p.mu.Lock()
	p.state = state
	p.mu.Unlock()
}

func (p *runningProcess) wait() {
	err := p.cmd.Wait()

	p.mu.Lock()
	p.exitErr = err
	if p.state == StateActive {
		p.state = StateFailed
	}
	p.mu.Unlock()

	close(p.exited)
}

func spawnProcess(plugin *Plugin, launcher Launcher, controlPath string, console bool, log io.Writer) (*exec.Cmd, error) {
	cmd, err := launcher(plugin)
	if err != nil {
		return nil, err
	}

	if cmd.Env == nil {
		cmd.Env = os.Environ()
	}
	cmd.Env = append(cmd.Env, "XATION_CONTROL="+controlPath)

	if console {
		cmd.Stdin = os.Stdin
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
	} else {
		cmd.Stdout = io.Discard
		cmd.Stderr = log
	}

	if err := cmd.Start(); err != nil {
		return nil, &DependencyError{
			Plugin:     plugin.Manifest.Name,
			Capability: "进程",
			Reason:     "无法启动：" + err.Error(),
		}
	}

	return cmd, nil
}

func verifyHello(manifest *Manifest, hello Message) error {
	if hello.Type != "hello" {
		return &DependencyError{
			Plugin:     manifest.Name,
			Capability: "握手",
			Reason:     fmt.Sprintf("期望 hello，收到 %q", hello.Type),
		}
	}

	if hello.Protocol != ProtocolVersion {
		return &DependencyError{
			Plugin:     manifest.Name,
			Capability: "握手",
			Reason:     fmt.Sprintf("协议版本 %d，宿主支持 %d", hello.Protocol, ProtocolVersion),
		}
	}

	if hello.Name != manifest.Name || hello.Version != manifest.Version {
		return &DependencyError{
			Plugin:     manifest.Name,
			Capability: "握手",
			Reason:     fmt.Sprintf("自报 %s@%s，与清单 %s@%s 不符", hello.Name, hello.Version, manifest.Name, manifest.Version),
		}
	}

	if !sameCapabilities(hello.Provides, manifest.Provides) {
		return &DependencyError{
			Plugin:     manifest.Name,
			Capability: "握手",
			Reason:     "自报的能力与清单声明不一致",
		}
	}

	return nil
}

func sameCapabilities(left, right map[string]string) bool {
	if len(left) != len(right) {
		return false
	}
	for capability, version := range left {
		if right[capability] != version {
			return false
		}
	}
	return true
}

func (p *runningProcess) stop(timeout time.Duration) {
	if p.State() == StateStopped {
		return
	}

	_ = WriteMessage(p.conn, Message{Type: "shutdown"})
	_ = p.conn.Close()

	select {
	case <-p.exited:
	case <-time.After(timeout):
		if p.cmd.Process != nil {
			_ = p.cmd.Process.Kill()
		}
		<-p.exited
	}

	p.setState(StateStopped)
}
