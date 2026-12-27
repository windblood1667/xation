package kernel

import (
	"context"
	"fmt"
	"os"
	"runtime"
	"time"

	"xation/kernel/internal/proc"
	"xation/kernel/internal/wire"
)

var spawnProcess = proc.Spawn

// 每次启动独享一个短期监听器，不存在跨代的握手队列。
func (s *Supervisor) launch(ctx context.Context, plugin *Plugin, old *runningProcess) (*runningProcess, error) {
	listener, endpoint, err := wire.ListenLocal("control")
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
	manifest := plugin.Manifest
	cmd, err := spawnProcess(plugin, s.launcher, endpoint, manifest.Name == s.console, s.log)
	if err != nil {
		return nil, err
	}
	token := newToken()
	if old != nil {
		token = old.Token
	}
	process := &runningProcess{
		Manifest: manifest, Dir: plugin.Dir, Cmd: cmd, Token: token,
		Exited: make(chan struct{}), State: StatePending, Log: s.logWriter(),
	}
	go s.watchExit(process, cancel)
	conn, err := listener.Accept()
	if err == nil {
		process.Conn = conn
		deadline, _ := ctx.Deadline()
		conn.SetDeadline(deadline)
		stop := context.AfterFunc(ctx, func() { conn.Close() })
		err = proc.Handshake(process, func() (map[string]Binding, error) { return s.bindingsFor(plugin) })
		if stop() && err == nil {
			conn.SetDeadline(time.Time{})
			return process, nil
		}
	}
	expired := ctx.Err() == context.DeadlineExceeded || os.IsTimeout(err)
	process.Stop(time.Now())
	if expired {
		return nil, proc.HandshakeError(manifest, "握手超时")
	}
	return nil, proc.HandshakeError(manifest, fmt.Sprint(err))
}

func (s *Supervisor) watchExit(process *runningProcess, cancel context.CancelFunc) {
	err := process.Cmd.Wait()
	cancel()
	s.mu.Lock()
	defer s.mu.Unlock()
	manifest := process.Manifest
	process.State = StateFailed
	if s.byName[manifest.Name] == process {
		_ = s.registry.Replace(process, manifest.Provides, nil, nil)
		process.Reason = fmt.Sprintf("插件 %s 退出：%v。下一步：检查日志后手动重载", manifest.Name, err)
		if process.Conn != nil {
			_ = process.Conn.Close()
		}
	}
	close(process.Exited)
}

func (s *Supervisor) resolve(process *runningProcess) {
	process.ServeResolve(func(name string) (Binding, bool) {
		s.mu.Lock()
		defer s.mu.Unlock()
		manifest := process.Manifest
		constraint, ok := manifest.Requires[name]
		if !ok {
			constraint, ok = manifest.OptionalRequires[name]
		}
		if !ok || s.byName[manifest.Name] != process || process.State != StateActive {
			return Binding{}, false
		}
		binding, err := s.bindingFor(&Plugin{Dir: process.Dir, Manifest: manifest}, name, constraint)
		return binding, err == nil
	})
}
