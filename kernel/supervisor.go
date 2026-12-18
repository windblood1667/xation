package kernel

import (
	"context"
	"crypto/rand"
	"fmt"
	"io"
	"sort"
	"sync"
	"time"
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
	host                 *hostService
	revoke               func()
	ctx                  context.Context
	cancel               context.CancelFunc
	ops                  sync.WaitGroup
	booting              bool
	closed               chan struct{}
}

func NewSupervisor(launcher Launcher, timeout time.Duration, log io.Writer) *Supervisor {
	ctx, cancel := context.WithCancel(context.Background())
	return &Supervisor{launcher: launcher, handshakeTimeout: timeout, log: log, registry: NewRegistry(), byName: map[string]*runningProcess{}, history: map[string]PluginStatus{}, busy: map[string]bool{}, ctx: ctx, cancel: cancel, closed: make(chan struct{})}
}
func (s *Supervisor) SetConsole(name string) { s.console = name }
func (s *Supervisor) SetPluginsRoot(root string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pluginsRoot = root
}
func (s *Supervisor) SetLoader(loader func(string) (*Plugin, error)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.loader = loader
}
func (s *Supervisor) Registry() *Registry    { return s.registry }
func builtinCapabilities() map[string]string { return map[string]string{"host": "1.0.0"} }
func BuiltinCapabilities() map[string]string { return builtinCapabilities() }
func newToken() string                       { return rand.Text() }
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
	h, err := newHostService(s)
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.host = h
	s.revoke, err = s.registry.Provide("host", "1.0.0", h)
	s.mu.Unlock()
	if err != nil {
		return err
	}
	for _, wave := range bootWaves(order) {
		waveErrors := make([]error, len(wave))
		var started sync.WaitGroup
		started.Add(len(wave))
		for index, p := range wave {
			go func(index int, plugin *Plugin) {
				defer started.Done()
				_, waveErrors[index] = s.activate(plugin, nil)
			}(index, p)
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

func bootWaves(order []*Plugin) [][]*Plugin {
	if len(order) == 0 {
		return nil
	}

	providers := make(map[string]*Plugin, len(order))
	for _, plugin := range order {
		for capability := range plugin.Manifest.Provides {
			providers[capability] = plugin
		}
	}

	levels := make(map[string]int, len(order))
	waves := make([][]*Plugin, 0, len(order))
	for _, plugin := range order {
		level := 0
		for _, dependencies := range []map[string]string{
			plugin.Manifest.Requires,
			plugin.Manifest.OptionalRequires,
		} {
			for capability := range dependencies {
				if provider := providers[capability]; provider != nil {
					providerLevel := levels[provider.Manifest.Name] + 1
					if providerLevel > level {
						level = providerLevel
					}
				}
			}
		}
		levels[plugin.Manifest.Name] = level
		for len(waves) <= level {
			waves = append(waves, nil)
		}
		waves[level] = append(waves[level], plugin)
	}
	return waves
}

func (s *Supervisor) activate(plugin *Plugin, old *runningProcess) (PluginStatus, error) {
	if err := s.ctx.Err(); err != nil {
		return PluginStatus{}, err
	}
	p, err := s.launch(s.ctx, plugin, old)
	if err != nil {
		return PluginStatus{}, err
	}
	s.mu.Lock()
	status, err := s.commit(p, old)
	s.mu.Unlock()
	if err != nil {
		p.stop(time.Now())
		return status, err
	}
	if p.discovery {
		go s.resolve(p)
	}
	if old != nil {
		old.stop(time.Now().Add(4 * time.Second))
	}
	return status, nil
}
func (s *Supervisor) commit(p, old *runningProcess) (PluginStatus, error) {
	m := p.manifest
	if s.ctx.Err() != nil || s.byName[m.Name] != old || p.state == StateFailed {
		return PluginStatus{}, handshakeError(m, "启动期间状态发生变化")
	}
	if old != nil && old.listen != p.listen {
		for _, dep := range s.dependentsLocked(m.Name) {
			if !s.byName[dep.Plugin].discovery {
				return PluginStatus{}, handshakeError(m, "已有消费者不支持地址刷新，请重启")
			}
		}
	}
	if old != nil && (!p.discovery || p.listen == "") {
		return PluginStatus{}, handshakeError(m, "候选缺少就绪确认或监听地址，请重启")
	}
	if !s.booting {
		if err := s.validate(&Plugin{p.dir, m}, old); err != nil {
			return PluginStatus{}, err
		}
	}
	if _, err := s.bindingsFor(&Plugin{p.dir, m}); err != nil {
		return PluginStatus{}, err
	}
	if err := s.registry.replace(old, p); err != nil {
		return PluginStatus{}, err
	}
	p.state = StateActive
	s.byName[m.Name] = p
	delete(s.history, m.Name)
	return statusOf(p), nil
}
func (s *Supervisor) bindingsFor(p *Plugin) (map[string]Binding, error) {
	out := map[string]Binding{}
	for i, deps := range []map[string]string{p.Manifest.Requires, p.Manifest.OptionalRequires} {
		for k, c := range deps {
			if i == 1 && !s.registry.Has(k) {
				continue
			}
			b, err := s.bindingFor(p, k, c)
			if err != nil {
				return nil, err
			}
			out[k] = b
		}
	}
	return out, nil
}
func (s *Supervisor) bindingFor(p *Plugin, k, c string) (Binding, error) {
	raw, err := s.registry.Consume(k, c)
	if err != nil {
		return Binding{}, err
	}
	if provider, ok := raw.(Endpoint); ok {
		if a, t, valid := provider.Binding(); valid && a != "" {
			return Binding{a, t}, nil
		}
	}
	return Binding{}, &DependencyError{p.Manifest.Name, k, "提供者没有报告监听地址"}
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
	groups := [][]*runningProcess{}
	for len(s.byName) > 0 {
		var group []*runningProcess
		for name, p := range s.byName {
			if p.state == StateFailed || len(s.dependentsLocked(name)) == 0 {
				group = append(group, p)
			}
		}
		if len(group) == 0 {
			panic("依赖图出现循环")
		}
		for _, p := range group {
			s.detach(p)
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
	host := s.host
	if s.revoke != nil {
		s.revoke()
	}
	s.mu.Unlock()
	if host != nil {
		host.Close()
	}
	for i, group := range groups {
		end := time.Now().Add(time.Until(deadline) / time.Duration(len(groups)-i))
		var wg sync.WaitGroup
		for _, p := range group {
			wg.Go(func() { p.stop(end) })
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
	p := s.byName[s.console]
	s.mu.Unlock()
	if p != nil {
		<-p.exited
	}
}

type PluginStatus struct {
	Name     string            `json:"name"`
	Version  string            `json:"version"`
	State    PluginState       `json:"state"`
	Provides map[string]string `json:"provides,omitempty"`
	Requires map[string]string `json:"requires,omitempty"`
	Reason   string            `json:"reason,omitempty"`
}

func statusOf(p *runningProcess) PluginStatus {
	m := p.manifest
	return PluginStatus{m.Name, m.Version, p.state, m.Provides, m.Requires, p.reason}
}
func (s *Supervisor) Status() []PluginStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []PluginStatus{}
	for _, p := range s.byName {
		out = append(out, statusOf(p))
	}
	for _, v := range s.history {
		if v.State == StateFailed {
			out = append(out, v)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}
func (s *Supervisor) StateOf(name string) PluginState {
	s.mu.Lock()
	defer s.mu.Unlock()
	if p := s.byName[name]; p != nil {
		return p.state
	}
	if s.busy[name] {
		return StatePending
	}
	if v, ok := s.history[name]; ok {
		return v.State
	}
	return StateUnknown
}
