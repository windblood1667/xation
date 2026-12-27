package kernel

import (
	"context"
	"crypto/rand"
	"fmt"
	"io"
	"sort"
	"sync"
	"time"

	"xation/kernel/internal/graph"
	"xation/kernel/internal/hostsvc"
	"xation/kernel/internal/proc"
	"xation/kernel/internal/wire"
)

type Supervisor struct {
	mu                   sync.Mutex
	launcher             Launcher
	loader               func(string) (*Plugin, error)
	handshakeTimeout     time.Duration
	log                  io.Writer
	registry             *Registry
	console, pluginsRoot string
	byName               map[string]*runningProcess
	history              map[string]PluginStatus
	busy                 map[string]bool
	host                 *hostsvc.Service
	revoke               func()
	ctx                  context.Context
	cancel               context.CancelFunc
	ops                  sync.WaitGroup
	booting              bool
	closed               chan struct{}
}

func NewSupervisor(launcher Launcher, timeout time.Duration, log io.Writer) *Supervisor {
	ctx, cancel := context.WithCancel(context.Background())
	return &Supervisor{
		launcher: launcher, handshakeTimeout: timeout, log: log, registry: NewRegistry(),
		byName: make(map[string]*runningProcess), history: make(map[string]PluginStatus),
		busy: make(map[string]bool), ctx: ctx, cancel: cancel, closed: make(chan struct{}),
	}
}

func (s *Supervisor) SetConsole(name string) { s.console = name }
func (s *Supervisor) Registry() *Registry    { return s.registry }
func builtinCapabilities() map[string]string { return map[string]string{"host": "1.0.0"} }
func BuiltinCapabilities() map[string]string { return builtinCapabilities() }
func newToken() string                       { return rand.Text() }
func (s *Supervisor) SetPluginsRoot(root string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pluginsRoot = root
}
func (s *Supervisor) SetLoader(fn func(string) (*Plugin, error)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.loader = fn
}

func (s *Supervisor) Boot(plugins []*Plugin) (err error) {
	order, err := PlanOrder(plugins, builtinCapabilities())
	if err != nil {
		return err
	}
	s.mu.Lock()
	if s.booting || s.host != nil || s.ctx.Err() != nil {
		s.mu.Unlock()
		return fmt.Errorf("宿主不可重复启动。下一步：重新创建宿主")
	}
	s.booting = true
	s.ops.Add(1)
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.booting = false
		s.mu.Unlock()
		s.ops.Done()
		if err != nil {
			s.Shutdown()
		}
	}()
	host, err := hostsvc.New(s, newToken())
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.host = host
	s.revoke, err = s.registry.Provide("host", "1.0.0", host)
	s.mu.Unlock()
	if err != nil {
		return err
	}
	for _, wave := range graph.BootWaves(order) {
		waveErrors := make([]error, len(wave))
		var started sync.WaitGroup
		started.Add(len(wave))
		for index, plugin := range wave {
			go func(index int, plugin *Plugin) {
				defer started.Done()
				_, waveErrors[index] = s.activate(plugin, nil)
			}(index, plugin)
		}
		started.Wait()
		for _, waveErr := range waveErrors {
			if waveErr != nil {
				return waveErr
			}
		}
	}
	return nil
}

func (s *Supervisor) activate(plugin *Plugin, old *runningProcess) (PluginStatus, error) {
	if err := s.ctx.Err(); err != nil {
		return PluginStatus{}, err
	}
	process, err := s.launch(s.ctx, plugin, old)
	if err != nil {
		return PluginStatus{}, err
	}
	s.mu.Lock()
	status, err := s.commit(process, old)
	s.mu.Unlock()
	if err != nil {
		process.Stop(time.Now())
		return status, err
	}
	if process.Discovery {
		go s.resolve(process)
	}
	if old != nil {
		old.Stop(time.Now().Add(4 * time.Second))
	}
	return status, nil
}

func (s *Supervisor) commit(process, old *runningProcess) (PluginStatus, error) {
	manifest := process.Manifest
	if s.ctx.Err() != nil || s.byName[manifest.Name] != old || process.State == StateFailed {
		return PluginStatus{}, proc.HandshakeError(manifest, "启动期间状态发生变化")
	}
	if old != nil && old.Listen != process.Listen {
		for _, dep := range s.dependentsLocked(manifest.Name) {
			if !s.byName[dep.Plugin].Discovery {
				return PluginStatus{}, proc.HandshakeError(manifest, "已有消费者不支持地址刷新，请重启")
			}
		}
	}
	if old != nil && (!process.Discovery || process.Listen == "") {
		return PluginStatus{}, proc.HandshakeError(manifest, "候选缺少就绪确认或监听地址，请重启")
	}
	target := &Plugin{Dir: process.Dir, Manifest: manifest}
	if !s.booting {
		if err := s.validate(target, old); err != nil {
			return PluginStatus{}, err
		}
	}
	if _, err := s.bindingsFor(target); err != nil {
		return PluginStatus{}, err
	}
	var oldEndpoint any
	var oldProvides map[string]string
	if old != nil {
		oldEndpoint, oldProvides = old, old.Manifest.Provides
	}
	if err := s.registry.Replace(oldEndpoint, oldProvides, process, manifest.Provides); err != nil {
		return PluginStatus{}, err
	}
	process.State = StateActive
	s.byName[manifest.Name] = process
	delete(s.history, manifest.Name)
	return statusOf(process), nil
}

func (s *Supervisor) bindingsFor(plugin *Plugin) (map[string]Binding, error) {
	out := make(map[string]Binding)
	for i, deps := range []map[string]string{plugin.Manifest.Requires, plugin.Manifest.OptionalRequires} {
		for capability, constraint := range deps {
			if i == 1 && !s.registry.Has(capability) {
				continue
			}
			binding, err := s.bindingFor(plugin, capability, constraint)
			if err != nil {
				return nil, err
			}
			out[capability] = binding
		}
	}
	return out, nil
}

func (s *Supervisor) bindingFor(plugin *Plugin, capability, constraint string) (Binding, error) {
	raw, err := s.registry.Consume(capability, constraint)
	if err != nil {
		return Binding{}, err
	}
	if provider, ok := raw.(Endpoint); ok {
		if address, token, valid := provider.Binding(); valid && address != "" {
			return Binding{Address: address, Token: token}, nil
		}
	}
	return Binding{}, &DependencyError{Plugin: plugin.Manifest.Name, Capability: capability, Reason: "提供者没有报告监听地址"}
}

func (s *Supervisor) Shutdown() {
	s.mu.Lock()
	if s.ctx.Err() != nil {
		s.mu.Unlock()
		<-s.closed
		return
	}
	s.cancel()
	defer close(s.closed)
	deadline := time.Now().Add(4 * time.Second)
	var groups [][]*runningProcess
	for len(s.byName) > 0 {
		var group []*runningProcess
		for name, process := range s.byName {
			if process.State == StateFailed || len(s.dependentsLocked(name)) == 0 {
				group = append(group, process)
			}
		}
		if len(group) == 0 {
			panic("依赖图出现循环")
		}
		for _, process := range group {
			s.detach(process)
		}
		groups = append(groups, group)
	}
	s.mu.Unlock()
	done := make(chan struct{})
	go func() { s.ops.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(time.Second):
		fmt.Fprintln(s.logWriter(), "插件操作未完成。下一步：检查启动日志")
	}
	s.mu.Lock()
	host, revoke := s.host, s.revoke
	s.mu.Unlock()
	if revoke != nil {
		revoke()
	}
	if host != nil {
		host.Close()
	}
	for index, group := range groups {
		end := time.Now().Add(time.Until(deadline) / time.Duration(len(groups)-index))
		var wg sync.WaitGroup
		for _, process := range group {
			wg.Go(func() { process.Stop(end) })
		}
		wg.Wait()
	}
}

func (s *Supervisor) logWriter() io.Writer {
	if s.log != nil {
		return s.log
	}
	return io.Discard
}

func (s *Supervisor) WaitConsole() {
	s.mu.Lock()
	process := s.byName[s.console]
	s.mu.Unlock()
	if process != nil {
		<-process.Exited
	}
}

func statusOf(process *runningProcess) PluginStatus {
	manifest := process.Manifest
	return wire.PluginStatus{
		Name: manifest.Name, Version: manifest.Version, State: process.State,
		Provides: manifest.Provides, Requires: manifest.Requires, Reason: process.Reason,
	}
}

func (s *Supervisor) Status() []PluginStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]PluginStatus, 0, len(s.byName))
	for _, process := range s.byName {
		out = append(out, statusOf(process))
	}
	for _, entry := range s.history {
		if entry.State == StateFailed {
			out = append(out, entry)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func (s *Supervisor) StateOf(name string) PluginState {
	s.mu.Lock()
	defer s.mu.Unlock()
	if process := s.byName[name]; process != nil {
		return process.State
	}
	if s.busy[name] {
		return StatePending
	}
	if entry, ok := s.history[name]; ok {
		return entry.State
	}
	return StateUnknown
}
