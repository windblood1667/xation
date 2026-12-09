package main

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
	handshakeTimeout time.Duration
	log              io.Writer
	registry         *Registry
	console          string

	mu      sync.Mutex
	control *controlServer
	running []*runningProcess
	byName  map[string]*runningProcess
	revokes []func()
	host    *hostService
}

func NewSupervisor(launcher Launcher, handshakeTimeout time.Duration, log io.Writer) *Supervisor {
	return &Supervisor{
		launcher:         launcher,
		handshakeTimeout: handshakeTimeout,
		log:              log,
		registry:         NewRegistry(),
		running:          make([]*runningProcess, 0, 8),
		byName:           make(map[string]*runningProcess, 8),
	}
}

func (s *Supervisor) SetConsole(pluginName string) {
	s.console = pluginName
}

func (s *Supervisor) Registry() *Registry {
	return s.registry
}

func builtinCapabilities() map[string]string {
	return map[string]string{"host": "1.0.0"}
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
		cmd, err := spawnProcess(plugin, s.launcher, control.endpoint, plugin.Manifest.Name == s.console, s.log)
		if err != nil {
			return s.failBoot(nil, err, false)
		}

		process := &runningProcess{
			manifest: plugin.Manifest,
			cmd:      cmd,
			exited:   make(chan struct{}),
			state:    StatePending,
			token:    newToken(),
		}
		go process.wait()

		entry, err := control.Await(s.handshakeTimeout)
		if err != nil {
			return s.failBoot(process, err, false)
		}

		process.conn = entry.conn
		if entry.hello.Name != plugin.Manifest.Name {
			return s.failBoot(process, &DependencyError{
				Plugin:     plugin.Manifest.Name,
				Capability: "握手",
				Reason:     "控制通道上先连上来的是 " + entry.hello.Name + "，与清单不符",
			}, false)
		}

		if err := verifyHello(plugin.Manifest, entry.hello); err != nil {
			return s.failBoot(process, err, false)
		}

		process.listen = entry.hello.Listen

		bindings, err := s.bindingsFor(plugin)
		if err != nil {
			return s.failBoot(process, err, true)
		}

		welcome := Message{
			Type:     "welcome",
			Protocol: ProtocolVersion,
			Token:    process.token,
			Bindings: bindings,
		}
		if err := WriteMessage(process.conn, welcome); err != nil {
			return s.failBoot(process, err, true)
		}

		process.setState(StateActive)
		s.running = append(s.running, process)
		s.byName[plugin.Manifest.Name] = process

		for capability, version := range plugin.Manifest.Provides {
			revoke, err := s.registry.Provide(capability, version, process)
			if err != nil {
				return s.failBoot(process, err, true)
			}
			s.revokes = append(s.revokes, revoke)
		}
	}

	return nil
}

func (s *Supervisor) failBoot(process *runningProcess, err error, graceful bool) error {
	if process != nil {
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
			Reason:     "提供者不是可连接的端点",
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

	for index := len(s.running) - 1; index >= 0; index-- {
		s.running[index].stop(5 * time.Second)
	}
	s.running = nil
	s.byName = make(map[string]*runningProcess)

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
}

func (s *Supervisor) Status() []PluginStatus {
	s.mu.Lock()
	defer s.mu.Unlock()

	out := make([]PluginStatus, 0, len(s.running))
	for _, process := range s.running {
		out = append(out, PluginStatus{
			Name:     process.manifest.Name,
			Version:  process.manifest.Version,
			State:    process.State(),
			Provides: process.manifest.Provides,
			Requires: process.manifest.Requires,
		})
	}

	sort.Slice(out, func(left, right int) bool { return out[left].Name < out[right].Name })
	return out
}

func (s *Supervisor) StateOf(name string) PluginState {
	s.mu.Lock()
	process, found := s.byName[name]
	s.mu.Unlock()

	if !found {
		return StatePending
	}
	return process.State()
}
