package kernel

import (
	"context"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"time"
)

func runtimeDir() (string, error) {
	dir := os.Getenv("XDG_RUNTIME_DIR")
	if dir == "" {
		dir = filepath.Join(homeDir(), "run")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	return dir, nil
}

func listenLocal(prefix string) (net.Listener, string, error) {
	if runtime.GOOS == "windows" {
		// Windows 上 Go 标准库不支持命名管道，控制通道临时走本机回环。
		listener, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			return nil, "", fmt.Errorf("无法打开本机端点：%v。下一步：检查回环是否被禁用", err)
		}
		return listener, "tcp:" + listener.Addr().String(), nil
	}

	dir, err := runtimeDir()
	if err != nil {
		return nil, "", err
	}

	socket := filepath.Join(dir, fmt.Sprintf("%s-%d-%s.sock", prefix, os.Getpid(), newToken()[:12]))
	listener, err := net.Listen("unix", socket)
	if err != nil {
		return nil, "", fmt.Errorf("无法监听 %s：%v。下一步：检查该目录是否可写", socket, err)
	}

	return listener, socket, nil
}

// 每次启动独享一个短期监听器，不存在跨代的握手队列。
func (s *Supervisor) launch(ctx context.Context, plugin *Plugin, old *runningProcess) (*runningProcess, error) {
	listener, endpoint, err := listenLocal("control")
	if err != nil {
		return nil, err
	}
	defer listener.Close()
	if runtime.GOOS != "windows" {
		endpoint = "unix:" + endpoint
	}
	ctx, cancel := context.WithTimeout(ctx, s.handshakeTimeout)
	defer cancel()
	defer context.AfterFunc(ctx, func() { listener.Close() })()
	m := plugin.Manifest
	cmd, err := spawnProcess(plugin, s.launcher, endpoint, m.Name == s.console, s.log)
	if err != nil {
		return nil, err
	}
	p := &runningProcess{manifest: m, dir: plugin.Dir, cmd: cmd, token: newToken(), exited: make(chan struct{}), state: StatePending, log: s.logWriter()}
	if old != nil {
		p.token = old.token
	}
	go func() {
		err := cmd.Wait()
		cancel()
		s.mu.Lock()
		p.state = StateFailed
		if s.byName[m.Name] == p {
			s.registry.replace(p, nil)
			p.reason = fmt.Sprintf("插件 %s 退出：%v。下一步：检查日志后手动重载", m.Name, err)
			if p.conn != nil {
				p.conn.Close()
			}
		}
		close(p.exited)
		s.mu.Unlock()
	}()
	conn, err := listener.Accept()
	if err == nil {
		p.conn = conn
		deadline, _ := ctx.Deadline()
		conn.SetDeadline(deadline)
		stop := context.AfterFunc(ctx, func() { conn.Close() })
		err = s.handshake(p, plugin)
		if stop() && err == nil {
			conn.SetDeadline(time.Time{})
			return p, nil
		}
	}
	expired := ctx.Err() == context.DeadlineExceeded || os.IsTimeout(err)
	p.stop(time.Now())
	if expired {
		return nil, handshakeError(m, "握手超时")
	}
	return nil, handshakeError(m, fmt.Sprint(err))
}
func (s *Supervisor) handshake(p *runningProcess, plugin *Plugin) error {
	hello, err := ReadMessage(p.conn)
	if err != nil {
		return err
	}
	if err = verifyHello(p.manifest, hello); err != nil {
		return err
	}
	p.listen = hello.Listen
	bindings, err := s.bindingsFor(plugin)
	if err != nil {
		return err
	}
	if err = WriteMessage(p.conn, Message{Type: "welcome", Protocol: ProtocolVersion, Token: p.token, Bindings: bindings, Method: "resolve"}); err != nil {
		return err
	}
	if hello.Method == "resolve" {
		ready, err := ReadMessage(p.conn)
		if err != nil || ready.Type != "ready" {
			return handshakeError(p.manifest, "启动未确认")
		}
		p.discovery = true
	}
	return nil
}
func (s *Supervisor) resolve(p *runningProcess) {
	for {
		req, err := ReadMessage(p.conn)
		if err != nil || req.Type != "resolve" {
			return
		}
		s.mu.Lock()
		m := p.manifest
		c, ok := m.Requires[req.Name]
		if !ok {
			c, ok = m.OptionalRequires[req.Name]
		}
		reply := Message{Type: "resolved", ID: req.ID}
		if ok && s.byName[m.Name] == p && p.state == StateActive {
			b, err := s.bindingFor(&Plugin{p.dir, m}, req.Name, c)
			if err == nil {
				reply.Bindings = map[string]Binding{req.Name: b}
			}
		}
		s.mu.Unlock()
		if p.send(reply, time.Now().Add(time.Second)) != nil {
			return
		}
	}
}
