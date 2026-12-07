package main

import (
	"encoding/json"
	"net"
	"runtime"
	"sync"
)

type hostService struct {
	listener   net.Listener
	address    string
	token      string
	supervisor *Supervisor
	closed     chan struct{}
	once       sync.Once
}

func newHostService(supervisor *Supervisor) (*hostService, error) {
	listener, address, err := listenPeer("host")
	if err != nil {
		return nil, err
	}

	service := &hostService{
		listener:   listener,
		address:    address,
		token:      newToken(),
		supervisor: supervisor,
		closed:     make(chan struct{}),
	}

	go service.acceptLoop()
	return service, nil
}

func (h *hostService) Binding() (string, string, bool) {
	return h.address, h.token, true
}

func (h *hostService) acceptLoop() {
	for {
		conn, err := h.listener.Accept()
		if err != nil {
			return
		}
		go h.handle(conn)
	}
}

func (h *hostService) handle(conn net.Conn) {
	defer conn.Close()

	hello, err := ReadMessage(conn)
	if err != nil || hello.Type != "connect" || hello.Token != h.token {
		return
	}

	for {
		message, err := ReadMessage(conn)
		if err != nil {
			return
		}
		if message.Type != "request" {
			continue
		}

		switch message.Method {
		case "status":
			payload, err := json.Marshal(h.supervisor.Status())
			if err != nil {
				_ = WriteMessage(conn, Message{Type: "error", ID: message.ID, Reason: "状态无法编码"})
				continue
			}
			_ = WriteMessage(conn, Message{Type: "response", ID: message.ID, Payload: payload})
		default:
			_ = WriteMessage(conn, Message{
				Type:   "error",
				ID:     message.ID,
				Reason: "没有这个方法。下一步：用 status",
			})
		}
	}
}

func (h *hostService) Close() {
	h.once.Do(func() {
		close(h.closed)
		_ = h.listener.Close()
		if runtime.GOOS != "windows" && len(h.address) > 0 {
			removeFile(h.address)
		}
	})
}
