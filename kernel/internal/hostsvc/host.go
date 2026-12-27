package hostsvc

import (
	"encoding/json"
	"net"
	"os"
	"runtime"
	"sync"
	"time"

	"xation/kernel/internal/wire"
)

type Backend interface {
	Status() []wire.PluginStatus
	Dependents(name string) []wire.Dependent
	Reload(name string) ([]wire.Dependent, error)
	Load(name string) (wire.PluginStatus, error)
	Unload(name string, force bool) ([]wire.Dependent, error)
}

type Service struct {
	listener net.Listener
	address  string
	token    string
	backend  Backend
	once     sync.Once
}

func New(backend Backend, token string) (*Service, error) {
	listener, address, err := wire.ListenLocal("host")
	if err != nil {
		return nil, err
	}
	service := &Service{listener: listener, address: address, token: token, backend: backend}
	go service.acceptLoop()
	return service, nil
}

func (s *Service) Binding() (string, string, bool) { return s.address, s.token, true }

func (s *Service) acceptLoop() {
	for {
		conn, err := s.listener.Accept()
		if err != nil {
			return
		}
		go s.handle(conn)
	}
}

func (s *Service) handle(conn net.Conn) {
	defer conn.Close()
	conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	hello, err := wire.ReadMessage(conn)
	if err != nil || hello.Type != "connect" || hello.Token != s.token {
		return
	}
	conn.SetReadDeadline(time.Time{})
	for {
		message, err := wire.ReadMessage(conn)
		if err != nil {
			return
		}
		if message.Type == "request" {
			s.dispatch(conn, message)
		}
	}
}

type targetInput struct {
	Name  string `json:"name"`
	Force bool   `json:"force"`
}

func writeErr(conn net.Conn, id, reason string) {
	_ = wire.WriteMessage(conn, wire.Message{Type: "error", ID: id, Reason: reason})
}

func (s *Service) dispatch(conn net.Conn, message wire.Message) {
	var input targetInput
	_ = json.Unmarshal(message.Payload, &input)
	var (
		result any
		err    error
	)

	switch message.Method {
	case "status":
		result = s.backend.Status()
	case "dependents":
		result = map[string]any{"dependents": s.backend.Dependents(input.Name)}
	case "reload":
		dependents, callErr := s.backend.Reload(input.Name)
		result, err = map[string]any{"dependents": dependents}, callErr
	case "load":
		status, callErr := s.backend.Load(input.Name)
		result, err = map[string]any{"plugin": status}, callErr
	case "unload":
		dependents, callErr := s.backend.Unload(input.Name, input.Force)
		result, err = map[string]any{"dependents": dependents}, callErr
	default:
		writeErr(conn, message.ID, "没有这个方法。下一步：用 status")
		return
	}

	if err != nil {
		writeErr(conn, message.ID, err.Error())
		return
	}
	payload, marshalErr := json.Marshal(result)
	if marshalErr != nil {
		writeErr(conn, message.ID, "响应无法编码")
		return
	}
	_ = wire.WriteMessage(conn, wire.Message{Type: "response", ID: message.ID, Payload: payload})
}

func (s *Service) Close() {
	s.once.Do(func() {
		_ = s.listener.Close()
		if runtime.GOOS != "windows" && len(s.address) > 0 {
			_ = os.Remove(s.address)
		}
	})
}
