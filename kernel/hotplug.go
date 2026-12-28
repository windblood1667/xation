package kernel

import (
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"xation/kernel/internal/proc"
)

func (s *Supervisor) dependentsLocked(name string) []Dependent {
	return s.lc.Dependents(name, s.byName)
}

func (s *Supervisor) Dependents(name string) []Dependent {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.dependentsLocked(name)
}

func (s *Supervisor) validate(plugin *Plugin, old *runningProcess) error {
	_, err := PlanOrder(s.lc.ActivePlugins(s.byName, plugin, old), builtinCapabilities())
	return err
}

func (s *Supervisor) Load(name string) (PluginStatus, error) {
	status, _, err := s.change(name, false)
	return status, err
}

func (s *Supervisor) Reload(name string) ([]Dependent, error) {
	_, deps, err := s.change(name, true)
	return deps, err
}

func (s *Supervisor) change(name string, reload bool) (status PluginStatus, deps []Dependent, err error) {
	s.mu.Lock()
	old, st, root, loader := s.byName[name], s.lc.Standby[name], s.pluginsRoot, s.loader
	exists := old != nil || st != nil
	validName := filepath.IsLocal(name) && name != "." && !strings.ContainsAny(name, `/\`)
	if s.host == nil || s.booting || s.ctx.Err() != nil || s.busy[name] || loader == nil || !validName {
		s.mu.Unlock()
		return status, nil, fmt.Errorf("无法装载 %q。下一步：检查名称和宿主状态", name)
	}
	if (exists && !reload) || (!exists && root == "") {
		s.mu.Unlock()
		return status, nil, fmt.Errorf("插件 %s 状态不符。下一步：检查安装目录或使用 reload", name)
	}
	dir := filepath.Join(root, name)
	if old != nil {
		dir = old.Dir
		deps = s.dependentsLocked(name)
	} else if st != nil {
		dir = st.Plugin.Dir
		deps = s.dependentsLocked(name)
	}
	s.busy[name] = true
	s.ops.Add(1)
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.busy, name)
		if err != nil && !exists {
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
		return status, deps, proc.HandshakeError(plugin.Manifest, "目录名与清单不符")
	}
	s.mu.Lock()
	err = s.validate(plugin, old)
	if err == nil && st != nil && old == nil {
		status = s.lc.ReplaceStandby(s.registry, st, plugin)
		s.mu.Unlock()
		return status, deps, nil
	}
	if old != nil && old.State == StateActive && (name == s.console || !old.Manifest.ParallelStart || !plugin.Manifest.ParallelStart) {
		err = fmt.Errorf("插件 %s 不能并行试启。下一步：重启应用", name)
	}
	s.mu.Unlock()
	if err == nil {
		status, err = s.activate(plugin, old)
	}
	return status, deps, err
}

func (s *Supervisor) detach(process *runningProcess) {
	_ = s.registry.Replace(process, process.Manifest.Provides, nil, nil)
	delete(s.byName, process.Manifest.Name)
	s.lc.Forget(process.Manifest.Name)
	s.history[process.Manifest.Name] = PluginStatus{Name: process.Manifest.Name, State: StateStopped}
}

func (s *Supervisor) Unload(name string, force bool) ([]Dependent, error) {
	s.mu.Lock()
	process, st := s.byName[name], s.lc.Standby[name]
	deps := s.dependentsLocked(name)
	if (process == nil && st == nil) || s.busy[name] || s.booting || s.ctx.Err() != nil {
		s.mu.Unlock()
		return nil, fmt.Errorf("无法卸载 %s。下一步：检查运行状态", name)
	}
	if len(deps) > 0 && !force {
		s.mu.Unlock()
		return deps, &DependencyError{Plugin: name, Capability: "卸载", Reason: "还有插件在用它"}
	}
	if process == nil {
		s.lc.RemoveStandby(s.registry, st)
		s.history[name] = PluginStatus{Name: name, State: StateStopped}
		s.mu.Unlock()
		return deps, nil
	}
	s.busy[name] = true
	s.ops.Add(1)
	s.detach(process)
	s.mu.Unlock()
	process.Stop(time.Now().Add(4 * time.Second))
	s.mu.Lock()
	delete(s.busy, name)
	s.mu.Unlock()
	s.ops.Done()
	return deps, nil
}
