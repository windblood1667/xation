package kernel

import (
	"encoding/json"
	"net"
	"os"
	"runtime"
	"sync"
	"time"
)

type hostService struct {
	listener   net.Listener
	address    string
	token      string
	supervisor *Supervisor
	once       sync.Once
}

func newHostService(supervisor *Supervisor) (*hostService, error) {
	listener, address, err := listenLocal("host")
	if err != nil {
		return nil, err
	}

	service := &hostService{
		listener:   listener,
		address:    address,
		token:      newToken(),
		supervisor: supervisor,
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

	conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	hello, err := ReadMessage(conn)
	if err != nil || hello.Type != "connect" || hello.Token != h.token {
		return
	}

	conn.SetReadDeadline(time.Time{})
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
			h.respond(conn, message.ID, h.supervisor.Status())
		case "dependents":
			var input struct {
				Name string `json:"name"`
			}
			_ = json.Unmarshal(message.Payload, &input)
			h.respond(conn, message.ID, map[string]any{"dependents": h.supervisor.Dependents(input.Name)})
		case "reload":
			var input struct {
				Name string `json:"name"`
			}
			_ = json.Unmarshal(message.Payload, &input)
			dependents, err := h.supervisor.Reload(input.Name)
			if err != nil {
				h.fail(conn, message.ID, err)
				continue
			}
			h.respond(conn, message.ID, map[string]any{"dependents": dependents})
		case "load":
			var input struct {
				Name string `json:"name"`
			}
			_ = json.Unmarshal(message.Payload, &input)
			status, err := h.supervisor.Load(input.Name)
			if err != nil {
				h.fail(conn, message.ID, err)
				continue
			}
			h.respond(conn, message.ID, map[string]any{"plugin": status})
		case "unload":
			var input struct {
				Name  string `json:"name"`
				Force bool   `json:"force"`
			}
			_ = json.Unmarshal(message.Payload, &input)
			dependents, err := h.supervisor.Unload(input.Name, input.Force)
			if err != nil {
				h.fail(conn, message.ID, err)
				continue
			}
			h.respond(conn, message.ID, map[string]any{"dependents": dependents})
		default:
			_ = WriteMessage(conn, Message{
				Type:   "error",
				ID:     message.ID,
				Reason: "没有这个方法。下一步：用 status",
			})
		}
	}
}

func (h *hostService) respond(conn net.Conn, id string, value any) {
	payload, err := json.Marshal(value)
	if err != nil {
		_ = WriteMessage(conn, Message{Type: "error", ID: id, Reason: "响应无法编码"})
		return
	}
	_ = WriteMessage(conn, Message{Type: "response", ID: id, Payload: payload})
}

func (h *hostService) fail(conn net.Conn, id string, err error) {
	_ = WriteMessage(conn, Message{Type: "error", ID: id, Reason: err.Error()})
}

func (h *hostService) Close() {
	h.once.Do(func() {
		_ = h.listener.Close()
		if runtime.GOOS != "windows" && len(h.address) > 0 {
			_ = os.Remove(h.address)
		}
	})
}
