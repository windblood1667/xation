package kernel

import (
	"fmt"
	"io"
	"maps"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"time"
)

type PluginState string

const (
	StateUnknown PluginState = "unknown"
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
	writes    sync.Mutex
	dir       string
	manifest  *Manifest
	cmd       *exec.Cmd
	conn      net.Conn
	listen    string
	token     string
	state     PluginState
	reason    string
	discovery bool
	exited    chan struct{}
}

func (p *runningProcess) Binding() (string, string, bool) {
	return p.listen, p.token, p.listen != ""
}

func spawnProcess(plugin *Plugin, launcher Launcher, controlPath string, console bool, log io.Writer, extra ...string) (*exec.Cmd, error) {
	cmd, err := launcher(plugin)
	if err != nil {
		return nil, err
	}

	if cmd.Env == nil {
		cmd.Env = os.Environ()
	}
	cmd.Env = append(cmd.Env, "XATION_CONTROL="+controlPath)
	cmd.Env = append(cmd.Env, extra...)

	if console {
		cmd.Stdin = os.Stdin
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
	} else {
		cmd.Stdout = io.Discard
		if log == nil {
			log = os.Stderr
		}
		cmd.Stderr = log
	}

	cmd.WaitDelay = 250 * time.Millisecond
	if err := cmd.Start(); err != nil {
		return nil, &DependencyError{
			Plugin:     plugin.Manifest.Name,
			Capability: "进程",
			Reason:     "无法启动：" + err.Error(),
		}
	}

	return cmd, nil
}

func handshakeError(manifest *Manifest, reason string) error {
	return &DependencyError{Plugin: manifest.Name, Capability: "握手", Reason: reason}
}

func verifyHello(manifest *Manifest, hello Message) error {
	if hello.Type != "hello" {
		return handshakeError(manifest, fmt.Sprintf("期望 hello，收到 %q", hello.Type))
	}

	if hello.Protocol != ProtocolVersion {
		return handshakeError(manifest, fmt.Sprintf("协议版本 %d，宿主支持 %d", hello.Protocol, ProtocolVersion))
	}

	if hello.Name != manifest.Name || hello.Version != manifest.Version {
		return handshakeError(manifest, fmt.Sprintf("自报 %s@%s，与清单 %s@%s 不符", hello.Name, hello.Version, manifest.Name, manifest.Version))
	}

	if !sameCapabilities(hello.Provides, manifest.Provides) {
		return handshakeError(manifest, "自报的能力与清单声明不一致")
	}

	return nil
}

func sameCapabilities(left, right map[string]string) bool {
	return maps.Equal(left, right)
}

func (p *runningProcess) send(msg Message, deadline time.Time) error {
	p.writes.Lock()
	defer p.writes.Unlock()
	p.conn.SetWriteDeadline(deadline)
	return WriteMessage(p.conn, msg)
}
func (p *runningProcess) stop(deadline time.Time) {
	if p.conn != nil {
		p.send(Message{Type: "shutdown"}, deadline)
		p.conn.Close()
	}
	select {
	case <-p.exited:
		return
	case <-time.After(time.Until(deadline)):
		if p.cmd != nil && p.cmd.Process != nil {
			p.cmd.Process.Kill()
		}
	}
	select {
	case <-p.exited:
	case <-time.After(250 * time.Millisecond):
		fmt.Fprintf(os.Stderr, "插件 %s 未确认退出。下一步：检查进程状态\n", p.manifest.Name)
	}
}
