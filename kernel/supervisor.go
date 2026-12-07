package main

import (
	"crypto/rand"
	"encoding/hex"
	"io"
	"sync"
	"time"
)

type Supervisor struct {
	launcher         Launcher
	handshakeTimeout time.Duration
	log              io.Writer
	registry         *Registry

	mu      sync.Mutex
	running []*runningProcess
	byName  map[string]*runningProcess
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

func (s *Supervisor) Registry() *Registry {
	return s.registry
}

func newToken() string {
	buffer := make([]byte, 16)
	if _, err := rand.Read(buffer); err != nil {
		return ""
	}
	return hex.EncodeToString(buffer)
}

func (s *Supervisor) Boot(plugins []*Plugin) error {
	order, err := PlanOrder(plugins)
	if err != nil {
		return err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	for _, plugin := range order {
		process, err := startProcess(plugin, s.launcher, s.handshakeTimeout, s.log)
		if err != nil {
			s.shutdownLocked()
			return err
		}

		process.token = newToken()

		bindings, err := s.bindingsFor(plugin)
		if err != nil {
			process.stop(2 * time.Second)
			s.shutdownLocked()
			return err
		}

		welcome := Message{
			Type:     "welcome",
			Protocol: ProtocolVersion,
			Token:    process.token,
			Bindings: bindings,
		}
		if err := WriteMessage(process.stdin, welcome); err != nil {
			process.stop(2 * time.Second)
			s.shutdownLocked()
			return err
		}

		s.running = append(s.running, process)
		s.byName[plugin.Manifest.Name] = process

		for capability, version := range plugin.Manifest.Provides {
			revoke, err := s.registry.Provide(capability, version, process)
			if err != nil {
				process.stop(2 * time.Second)
				s.shutdownLocked()
				return err
			}
			_ = revoke
		}
	}

	return nil
}

func (s *Supervisor) bindingsFor(plugin *Plugin) (map[string]Binding, error) {
	bindings := make(map[string]Binding, len(plugin.Manifest.Requires))

	for capability, constraint := range plugin.Manifest.Requires {
		endpoint, err := s.registry.Consume(capability, constraint)
		if err != nil {
			return nil, err
		}

		provider, ok := endpoint.(*runningProcess)
		if !ok || provider.listen == "" {
			return nil, &DependencyError{
				Plugin:     plugin.Manifest.Name,
				Capability: capability,
				Reason:     "提供者没有报告监听地址",
			}
		}

		bindings[capability] = Binding{
			Address: provider.listen,
			Token:   provider.token,
		}
	}

	return bindings, nil
}

func (s *Supervisor) Shutdown() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.shutdownLocked()
}

func (s *Supervisor) shutdownLocked() {
	for index := len(s.running) - 1; index >= 0; index-- {
		s.running[index].stop(5 * time.Second)
	}
	s.running = nil
	s.byName = make(map[string]*runningProcess)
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
