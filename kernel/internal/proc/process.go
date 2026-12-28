package proc

import (
	"fmt"
	"io"
	"net"
	"os/exec"
	"sync"
	"time"

	"xation/kernel/internal/wire"
)

type Process struct {
	writes    sync.Mutex
	Dir       string
	Manifest  *wire.Manifest
	Cmd       *exec.Cmd
	Conn      net.Conn
	Listen    string
	Token     string
	State     wire.PluginState
	Reason    string
	Discovery bool
	Retiring  bool
	Exited    chan struct{}
	Log       io.Writer
}

func (p *Process) Binding() (string, string, bool) {
	return p.Listen, p.Token, p.Listen != ""
}

func (p *Process) Send(msg wire.Message, deadline time.Time) error {
	p.writes.Lock()
	defer p.writes.Unlock()
	p.Conn.SetWriteDeadline(deadline)
	return wire.WriteMessage(p.Conn, msg)
}

func (p *Process) Stop(deadline time.Time) {
	if p.Conn != nil {
		_ = p.Send(wire.Message{Type: "shutdown"}, deadline)
		_ = p.Conn.Close()
	}
	select {
	case <-p.Exited:
		return
	case <-time.After(time.Until(deadline)):
		if p.Cmd != nil && p.Cmd.Process != nil {
			_ = p.Cmd.Process.Kill()
		}
	}
	select {
	case <-p.Exited:
	case <-time.After(250 * time.Millisecond):
		fmt.Fprintf(p.Log, "插件 %s 未确认退出。下一步：检查进程状态\n", p.Manifest.Name)
	}
}

func (p *Process) ReplyResolve(req wire.Message, lookup func(name string) (wire.Binding, bool)) {
	go func() {
		reply := wire.Message{Type: "resolved", ID: req.ID}
		if binding, ok := lookup(req.Name); ok {
			reply.Bindings = map[string]wire.Binding{req.Name: binding}
		}
		_ = p.Send(reply, time.Now().Add(10*time.Second))
	}()
}

func (p *Process) ServeControl(lookup func(name string) (wire.Binding, bool), onIdle func()) {
	for {
		req, err := wire.ReadMessage(p.Conn)
		if err != nil {
			return
		}
		switch req.Type {
		case "idle":
			if onIdle != nil {
				go onIdle()
			}
		case "resolve":
			p.ReplyResolve(req, lookup)
		default:
			return
		}
	}
}
