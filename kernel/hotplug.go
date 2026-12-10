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
	for _, process := range s.running {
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

func (s *Supervisor) loaderFor(dir string) (*Plugin, error) {
	if s.loader == nil {
		return nil, fmt.Errorf("没有配置插件加载器，无法热装载。下一步：检查启动参数")
	}
	return s.loader(dir)
}

func (s *Supervisor) Load(name string) (PluginStatus, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if _, running := s.byName[name]; running {
		return PluginStatus{}, fmt.Errorf("插件 %s 已经在运行。下一步：用 reload 替换它", name)
	}
	if name == "" || name == "." || name == ".." || strings.ContainsAny(name, `/\`) {
		return PluginStatus{}, fmt.Errorf("插件名不合法：%q。下一步：用清单里的 name", name)
	}
	if s.pluginsRoot == "" {
		return PluginStatus{}, fmt.Errorf("没有配置插件目录，无法热装载。下一步：用 --plugins 指定目录")
	}

	plugin, err := s.loaderFor(filepath.Join(s.pluginsRoot, name))
	if err != nil {
		return PluginStatus{}, err
	}
	if plugin.Manifest.Name != name {
		return PluginStatus{}, fmt.Errorf("目录名 %s 与清单 name %s 不一致。下一步：改成一致后重试", name, plugin.Manifest.Name)
	}

	all := make([]*Plugin, 0, len(s.running)+1)
	for _, process := range s.running {
		all = append(all, &Plugin{Dir: process.dir, Manifest: process.manifest})
	}
	all = append(all, plugin)
	if _, err := PlanOrder(all, builtinCapabilities()); err != nil {
		s.markFailedLocked(plugin, err)
		return PluginStatus{}, err
	}
	process, err := s.startLocked(plugin, nil)
	if err != nil {
		s.markFailedLocked(plugin, err)
		return PluginStatus{}, err
	}
	return statusOf(process), nil
}

func (s *Supervisor) Reload(name string) ([]Dependent, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if name == s.console {
		return nil, fmt.Errorf("不能热重载当前控制台插件 %s。下一步：换一个控制台或重启后再操作", name)
	}

	process, found := s.byName[name]
	if !found {
		return nil, fmt.Errorf("插件 %s 没有在运行。下一步：先安装或装载它", name)
	}

	dependents := s.dependentsLocked(name)
	reuse := &reusedBinding{listen: process.listen, token: process.token}
	dir := process.dir
	s.removeLocked(process)

	plugin, err := s.loaderFor(dir)
	if err == nil {
		_, err = s.startLocked(plugin, reuse)
	}
	if err != nil {
		s.markFailedLocked(&Plugin{Dir: dir, Manifest: process.manifest}, err)
		return dependents, err
	}
	return dependents, nil
}

func (s *Supervisor) Unload(name string, force bool) ([]Dependent, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if name == s.console {
		return nil, fmt.Errorf("不能卸载当前控制台插件 %s。下一步：换一个控制台或重启后再操作", name)
	}

	process, found := s.byName[name]
	if !found {
		return nil, fmt.Errorf("插件 %s 没有在运行。下一步：它可能已经卸载或装载失败", name)
	}

	dependents := s.dependentsLocked(name)
	if len(dependents) > 0 && !force {
		names := make([]string, 0, len(dependents))
		for _, dependent := range dependents {
			names = append(names, dependent.Plugin)
		}
		return dependents, &DependencyError{
			Plugin:     name,
			Capability: "卸载",
			Reason:     "还有插件在用它：" + strings.Join(names, "、") + "。下一步：确认风险后加 force 再卸载",
		}
	}

	s.removeLocked(process)
	return dependents, nil
}

func (s *Supervisor) removeLocked(process *runningProcess) {
	for index := len(process.revokes) - 1; index >= 0; index-- {
		process.revokes[index]()
	}
	process.revokes = nil

	delete(s.byName, process.manifest.Name)
	delete(s.failed, process.manifest.Name)
	for index, candidate := range s.running {
		if candidate == process {
			s.running = append(s.running[:index], s.running[index+1:]...)
			break
		}
	}
	process.stop(5 * time.Second)
}

func (s *Supervisor) markFailedLocked(plugin *Plugin, err error) {
	status := statusOf(&runningProcess{manifest: plugin.Manifest})
	status.State = StateFailed
	status.Reason = err.Error()
	s.failed[plugin.Manifest.Name] = status
}
