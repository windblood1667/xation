package kernel

import (
	"crypto/rand"
	"encoding/hex"
	"io"
	"sort"
	"sync"
	"time"
)

type Supervisor struct {
	launcher         Launcher
	loader           func(dir string) (*Plugin, error)
	handshakeTimeout time.Duration
	log              io.Writer
	registry         *Registry
	console          string
	pluginsRoot      string

	mu      sync.Mutex
	control *controlServer
	running []*runningProcess
	byName  map[string]*runningProcess
	failed  map[string]PluginStatus
	revokes []func()
	host    *hostService
}

// reusedBinding lets a restarted plugin keep the address and token consumers
// already hold, so they can reconnect without being rebound.
type reusedBinding struct {
	listen string
	token  string
}

func NewSupervisor(launcher Launcher, handshakeTimeout time.Duration, log io.Writer) *Supervisor {
	return &Supervisor{
		launcher:         launcher,
		handshakeTimeout: handshakeTimeout,
		log:              log,
		registry:         NewRegistry(),
		running:          make([]*runningProcess, 0, 8),
		byName:           make(map[string]*runningProcess, 8),
		failed:           make(map[string]PluginStatus, 4),
	}
}

func (s *Supervisor) SetConsole(pluginName string) {
	s.console = pluginName
}

func (s *Supervisor) SetPluginsRoot(root string) {
	s.mu.Lock()
	s.pluginsRoot = root
	s.mu.Unlock()
}

func (s *Supervisor) SetLoader(loader func(dir string) (*Plugin, error)) {
	s.mu.Lock()
	s.loader = loader
	s.mu.Unlock()
}

func (s *Supervisor) Registry() *Registry {
	return s.registry
}

func builtinCapabilities() map[string]string {
	return map[string]string{"host": "1.0.0"}
}

func BuiltinCapabilities() map[string]string {
	return builtinCapabilities()
}

func newToken() string {
	buffer := make([]byte, 16)
	if _, err := rand.Read(buffer); err != nil {
		return ""
	}
	return hex.EncodeToString(buffer)
}

func (s *Supervisor) Boot(plugins []*Plugin) error {
	order, err := PlanOrder(plugins, builtinCapabilities())
	if err != nil {
		return err
	}

	control, err := newControlServer()
	if err != nil {
		return err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	s.control = control

	host, err := newHostService(s)
	if err != nil {
		return s.failBoot(nil, err, false)
	}
	s.host = host

	revokeHost, err := s.registry.Provide("host", "1.0.0", host)
	if err != nil {
		return s.failBoot(nil, err, false)
	}
	s.revokes = append(s.revokes, revokeHost)

	for _, plugin := range order {
		if _, err := s.startLocked(plugin, nil); err != nil {
			return s.failBoot(nil, err, false)
		}
	}

	return nil
}

func (s *Supervisor) startLocked(plugin *Plugin, reuse *reusedBinding) (*runningProcess, error) {
	env := make([]string, 0, 2)
	token := newToken()
	if reuse != nil {
		env = append(env, "XATION_LISTEN="+reuse.listen, "XATION_TOKEN="+reuse.token)
		token = reuse.token
	}

	cmd, err := spawnProcess(plugin, s.launcher, s.control.endpoint, plugin.Manifest.Name == s.console, s.log, env...)
	if err != nil {
		return nil, err
	}

	process := &runningProcess{
		dir:      plugin.Dir,
		manifest: plugin.Manifest,
		cmd:      cmd,
		exited:   make(chan struct{}),
		state:    StatePending,
		token:    token,
	}
	go process.wait()

	entry, err := s.control.Await(s.handshakeTimeout)
	if err != nil {
		return nil, s.discardLocked(process, err, false)
	}

	process.conn = entry.conn
	if entry.hello.Name != plugin.Manifest.Name {
		return nil, s.discardLocked(process, &DependencyError{
			Plugin:     plugin.Manifest.Name,
			Capability: "握手",
			Reason:     "控制通道上先连上来的是 " + entry.hello.Name + "，与清单不符",
		}, false)
	}

	if err := verifyHello(plugin.Manifest, entry.hello); err != nil {
		return nil, s.discardLocked(process, err, false)
	}

	process.listen = entry.hello.Listen

	bindings, err := s.bindingsFor(plugin)
	if err != nil {
		return nil, s.discardLocked(process, err, true)
	}

	welcome := Message{
		Type:     "welcome",
		Protocol: ProtocolVersion,
		Token:    process.token,
		Bindings: bindings,
	}
	if err := WriteMessage(process.conn, welcome); err != nil {
		return nil, s.discardLocked(process, err, true)
	}

	process.setState(StateActive)
	for capability, version := range plugin.Manifest.Provides {
		revoke, err := s.registry.Provide(capability, version, process)
		if err != nil {
			return nil, s.discardLocked(process, err, true)
		}
		process.revokes = append(process.revokes, revoke)
	}

	s.running = append(s.running, process)
	s.byName[plugin.Manifest.Name] = process
	delete(s.failed, plugin.Manifest.Name)
	return process, nil
}

func (s *Supervisor) discardLocked(process *runningProcess, err error, graceful bool) error {
	for index := len(process.revokes) - 1; index >= 0; index-- {
		process.revokes[index]()
	}
	process.revokes = nil

	if graceful {
		process.stop(2 * time.Second)
	} else {
		if process.conn != nil {
			_ = process.conn.Close()
		}
		if process.cmd.Process != nil {
			_ = process.cmd.Process.Kill()
		}
		<-process.exited
	}
	process.setState(StateStopped)
	return err
}

func (s *Supervisor) failBoot(process *runningProcess, err error, graceful bool) error {
	if process != nil {
		s.discardLocked(process, err, graceful)
	}
	s.shutdownLocked()
	return err
}

func (s *Supervisor) bindingsFor(plugin *Plugin) (map[string]Binding, error) {
	all := make(map[string]string, len(plugin.Manifest.Requires)+len(plugin.Manifest.OptionalRequires))
	for capability, constraint := range plugin.Manifest.Requires {
		all[capability] = constraint
	}
	for capability, constraint := range plugin.Manifest.OptionalRequires {
		if s.registry.Has(capability) {
			all[capability] = constraint
		}
	}

	bindings := make(map[string]Binding, len(all))
	for capability, constraint := range all {
		binding, err := s.bindingFor(plugin, capability, constraint)
		if err != nil {
			return nil, err
		}
		bindings[capability] = binding
	}
	return bindings, nil
}

func (s *Supervisor) bindingFor(plugin *Plugin, capability, constraint string) (Binding, error) {
	endpoint, err := s.registry.Consume(capability, constraint)
	if err != nil {
		return Binding{}, err
	}

	provider, ok := endpoint.(Endpoint)
	if !ok {
		return Binding{}, &DependencyError{
			Plugin:     plugin.Manifest.Name,
			Capability: capability,
			Reason:     "提供者不是可连接的端口",
		}
	}

	address, token, ok := provider.Binding()
	if !ok || address == "" {
		return Binding{}, &DependencyError{
			Plugin:     plugin.Manifest.Name,
			Capability: capability,
			Reason:     "提供者没有报告监听地址",
		}
	}

	return Binding{Address: address, Token: token}, nil
}

func (s *Supervisor) Shutdown() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.shutdownLocked()
}

func (s *Supervisor) shutdownLocked() {
	for _, revoke := range s.revokes {
		revoke()
	}
	s.revokes = nil

	for len(s.running) > 0 {
		s.removeLocked(s.running[len(s.running)-1])
	}
	s.running = nil
	s.byName = make(map[string]*runningProcess)
	s.failed = make(map[string]PluginStatus)

	if s.control != nil {
		s.control.Close()
		s.control = nil
	}

	if s.host != nil {
		s.host.Close()
		s.host = nil
	}
}

func (s *Supervisor) WaitConsole() {
	s.mu.Lock()
	process := s.byName[s.console]
	s.mu.Unlock()

	if process == nil {
		return
	}

	<-process.exited
}

type PluginStatus struct {
	Name     string            `json:"name"`
	Version  string            `json:"version"`
	State    PluginState       `json:"state"`
	Provides map[string]string `json:"provides,omitempty"`
	Requires map[string]string `json:"requires,omitempty"`
	Reason   string            `json:"reason,omitempty"`
}

func statusOf(process *runningProcess) PluginStatus {
	return PluginStatus{
		Name:     process.manifest.Name,
		Version:  process.manifest.Version,
		State:    process.State(),
		Provides: process.manifest.Provides,
		Requires: process.manifest.Requires,
	}
}

func (s *Supervisor) Status() []PluginStatus {
	s.mu.Lock()
	defer s.mu.Unlock()

	out := make([]PluginStatus, 0, len(s.running)+len(s.failed))
	for _, process := range s.running {
		out = append(out, statusOf(process))
	}
	for _, status := range s.failed {
		out = append(out, status)
	}

	sort.Slice(out, func(left, right int) bool { return out[left].Name < out[right].Name })
	return out
}

func (s *Supervisor) StateOf(name string) PluginState {
	s.mu.Lock()
	process, found := s.byName[name]
	failed, missing := s.failed[name]
	s.mu.Unlock()

	if found {
		return process.State()
	}
	if missing {
		return failed.State
	}
	return StatePending
}
