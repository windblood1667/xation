package kernel

import (
	"fmt"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// Dependent describes a running plugin that would lose a capability when the
// provider is replaced or removed.
type Dependent struct {
	Plugin     string `json:"plugin"`
	Capability string `json:"capability"`
	Optional   bool   `json:"optional"`
}

func (s *Supervisor) dependentsLocked(name string) []Dependent {
	target, found := s.byName[name]
	if !found {
		return nil
	}

	out := make([]Dependent, 0, 4)
	for _, process := range s.byName {
		if process == target {
			continue
		}
		for capability := range process.manifest.Requires {
			if _, ok := target.manifest.Provides[capability]; ok {
				out = append(out, Dependent{Plugin: process.manifest.Name, Capability: capability})
			}
		}
		for capability := range process.manifest.OptionalRequires {
			if _, ok := target.manifest.Provides[capability]; ok {
				out = append(out, Dependent{Plugin: process.manifest.Name, Capability: capability, Optional: true})
			}
		}
	}

	sort.Slice(out, func(left, right int) bool {
		if out[left].Plugin != out[right].Plugin {
			return out[left].Plugin < out[right].Plugin
		}
		return out[left].Capability < out[right].Capability
	})
	return out
}

func (s *Supervisor) Dependents(name string) []Dependent {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.dependentsLocked(name)
}

func (s *Supervisor) validate(plugin *Plugin, old *runningProcess) error {
	all := []*Plugin{plugin}
	for _, p := range s.byName {
		if p != old && p.state == StateActive {
			all = append(all, &Plugin{p.dir, p.manifest})
		}
	}
	_, err := PlanOrder(all, builtinCapabilities())
	return err
}
func (s *Supervisor) Load(name string) (PluginStatus, error) {
	st, _, err := s.change(name, false)
	return st, err
}
func (s *Supervisor) Reload(name string) ([]Dependent, error) {
	_, deps, err := s.change(name, true)
	return deps, err
}
func (s *Supervisor) change(name string, reload bool) (status PluginStatus, deps []Dependent, err error) {
	s.mu.Lock()
	old, root, loader := s.byName[name], s.pluginsRoot, s.loader
	if s.host == nil || s.booting || s.ctx.Err() != nil || s.busy[name] || loader == nil || !filepath.IsLocal(name) || name == "." || strings.ContainsAny(name, `/\`) {
		s.mu.Unlock()
		return status, nil, fmt.Errorf("无法装载 %q。下一步：检查名称和宿主状态", name)
	}
	if old != nil && !reload || old == nil && root == "" {
		s.mu.Unlock()
		return status, nil, fmt.Errorf("插件 %s 状态不符。下一步：检查安装目录或使用 reload", name)
	}
	dir := filepath.Join(root, name)
	if old != nil {
		dir = old.dir
		deps = s.dependentsLocked(name)
	}
	s.busy[name] = true
	s.ops.Add(1)
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.busy, name)
		if err != nil && old == nil {
			s.history[name] = PluginStatus{Name: name, State: StateFailed, Reason: err.Error()}
		}
		s.mu.Unlock()
		s.ops.Done()
	}()
	plugin, err := loader(dir)
	if err != nil {
		return status, deps, err
	}
	if plugin.Manifest.Name != name {
		return status, deps, handshakeError(plugin.Manifest, "目录名与清单不符")
	}
	s.mu.Lock()
	err = s.validate(plugin, old)
	if old != nil && old.state == StateActive && (name == s.console || !old.manifest.ParallelStart || !plugin.Manifest.ParallelStart) {
		err = fmt.Errorf("插件 %s 不能并行试启。下一步：重启应用", name)
	}
	s.mu.Unlock()
	if err == nil {
		status, err = s.activate(plugin, old)
	}
	return status, deps, err
}
func (s *Supervisor) detach(p *runningProcess) {
	s.registry.replace(p, nil)
	delete(s.byName, p.manifest.Name)
	s.history[p.manifest.Name] = PluginStatus{Name: p.manifest.Name, State: StateStopped}
}
func (s *Supervisor) Unload(name string, force bool) ([]Dependent, error) {
	s.mu.Lock()
	p := s.byName[name]
	deps := s.dependentsLocked(name)
	if p == nil || s.busy[name] || s.booting || s.ctx.Err() != nil {
		s.mu.Unlock()
		return nil, fmt.Errorf("无法卸载 %s。下一步：检查运行状态", name)
	}
	if len(deps) > 0 && !force {
		s.mu.Unlock()
		return deps, &DependencyError{name, "卸载", "还有插件在用它"}
	}
	s.busy[name] = true
	s.ops.Add(1)
	s.detach(p)
	s.mu.Unlock()
	p.stop(time.Now().Add(4 * time.Second))
	s.mu.Lock()
	delete(s.busy, name)
	s.mu.Unlock()
	s.ops.Done()
	return deps, nil
}
