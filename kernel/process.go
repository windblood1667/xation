package main

import (
	"fmt"
	"io"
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

type runningProcess struct {
	mu       sync.Mutex
	manifest *Manifest
	cmd      *exec.Cmd
	stdin    io.WriteCloser
	state    PluginState
	exitErr  error
	exited   chan struct{}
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

func startProcess(plugin *Plugin, launcher Launcher, handshakeTimeout time.Duration, log io.Writer) (*runningProcess, error) {
	cmd, err := launcher(plugin)
	if err != nil {
		return nil, err
	}
	cmd.Stderr = log

	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, fmt.Errorf("无法接上插件 %s 的输入：%v", plugin.Manifest.Name, err)
	}

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, fmt.Errorf("无法接上插件 %s 的输出：%v", plugin.Manifest.Name, err)
	}

	if err := cmd.Start(); err != nil {
		return nil, &DependencyError{
			Plugin:     plugin.Manifest.Name,
			Capability: "进程",
			Reason:     "无法启动：" + err.Error(),
		}
	}

	process := &runningProcess{
		manifest: plugin.Manifest,
		cmd:      cmd,
		stdin:    stdin,
		state:    StatePending,
		exited:   make(chan struct{}),
	}

	go process.wait()

	hello, err := readWithTimeout(stdout, handshakeTimeout)
	if err != nil {
		_ = cmd.Process.Kill()
		<-process.exited
		return nil, fmt.Errorf("插件 %s 握手失败：%w", plugin.Manifest.Name, err)
	}

	if err := verifyHello(plugin.Manifest, hello); err != nil {
		process.stop(2 * time.Second)
		return nil, err
	}

	if err := WriteMessage(stdin, Message{Type: "welcome", Protocol: ProtocolVersion}); err != nil {
		process.stop(2 * time.Second)
		return nil, fmt.Errorf("插件 %s 无法接收欢迎消息：%v", plugin.Manifest.Name, err)
	}

	process.setState(StateActive)
	return process, nil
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

func readWithTimeout(reader io.Reader, timeout time.Duration) (Message, error) {
	type result struct {
		message Message
		err     error
	}

	done := make(chan result, 1)
	go func() {
		message, err := ReadMessage(reader)
		done <- result{message: message, err: err}
	}()

	select {
	case outcome := <-done:
		return outcome.message, outcome.err
	case <-time.After(timeout):
		return Message{}, fmt.Errorf("握手超时（%s）。下一步：检查插件是否启动并写出 hello", timeout)
	}
}

func (p *runningProcess) stop(timeout time.Duration) {
	if p.State() == StateStopped {
		return
	}

	_ = WriteMessage(p.stdin, Message{Type: "shutdown"})
	_ = p.stdin.Close()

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
