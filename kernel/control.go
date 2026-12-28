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
		idleMs := s.lc.IdleRetireMs(&s.mu, manifest)
		err = proc.Handshake(process, func() (map[string]Binding, error) { return s.bindingsFor(plugin) }, idleMs, func(name string) (Binding, bool) {
			return s.resolveCapability(process, name, true)
		})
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
	if process.Retiring {
		close(process.Exited)
		return
	}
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
	process.ServeControl(func(name string) (Binding, bool) {
		return s.resolveCapability(process, name, false)
	}, func() {
		s.lc.Retire(&s.mu, s.registry, s.byName, s.busy, &s.ops, s.ctx, &s.booting, process)
	})
}

func (s *Supervisor) resolveCapability(process *runningProcess, name string, allowPending bool) (Binding, bool) {
	return s.lc.Resolve(&s.mu, s.registry, s.byName, process, name, allowPending, s.wake)
}

func (s *Supervisor) wake(plugin *Plugin) (*runningProcess, error) {
	return s.lc.Wake(&s.mu, s.byName, s.ctx, &s.ops, plugin, func(p *Plugin) error {
		_, err := s.activate(p, nil)
		return err
	})
}
