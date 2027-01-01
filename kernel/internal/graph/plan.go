package graph

import (
	"sort"
	"strings"

	"github.com/Masterminds/semver/v3"

	"xation/kernel/internal/wire"
)

func Dependents(target *wire.Manifest, candidates []*wire.Manifest) []wire.Dependent {
	out := make([]wire.Dependent, 0, 4)
	for _, candidate := range candidates {
		if candidate == target {
			continue
		}
		if _, ok := candidate.Requires[target.Name]; ok {
			out = append(out, wire.Dependent{Plugin: candidate.Name, Optional: false})
		} else if _, ok := candidate.OptionalRequires[target.Name]; ok {
			out = append(out, wire.Dependent{Plugin: candidate.Name, Optional: true})
		}
	}
	sort.Slice(out, func(left, right int) bool {
		return out[left].Plugin < out[right].Plugin
	})
	return out
}

func depErr(plugin, target, reason string) error {
	return &wire.DependencyError{Plugin: plugin, Target: target, Reason: reason}
}

func PlanOrder(plugins []*wire.Plugin, builtins map[string]string) ([]*wire.Plugin, error) {
	byName := make(map[string]*wire.Plugin, len(plugins))
	edges := make(map[*wire.Plugin]map[*wire.Plugin]bool, len(plugins))

	for _, plugin := range plugins {
		name := plugin.Manifest.Name
		if byName[name] != nil {
			return nil, &wire.ManifestError{Field: "name", Reason: "插件重名：" + name}
		}
		if _, reserved := builtins[name]; reserved {
			return nil, depErr(name, name, "不能与内核自带服务重名")
		}
		if _, err := semver.StrictNewVersion(plugin.Manifest.Version); err != nil {
			return nil, &wire.ManifestError{Field: "version", Reason: "版本不合法：" + plugin.Manifest.Version}
		}
		byName[name] = plugin
		edges[plugin] = make(map[*wire.Plugin]bool)
	}

	for _, plugin := range plugins {
		manifest := plugin.Manifest
		for i, deps := range []map[string]string{manifest.Requires, manifest.OptionalRequires} {
			for target, constraint := range deps {
				required, err := semver.NewConstraint(constraint)
				if err != nil {
					return nil, depErr(manifest.Name, target, "版本范围不合法："+constraint)
				}
				version, ok := builtins[target]
				if source := byName[target]; source != nil {
					if source == plugin {
						return nil, depErr(manifest.Name, target, "不能依赖自身")
					}
					edges[plugin][source] = true
					version, ok = source.Manifest.Version, true
				}
				if !ok && i == 1 {
					continue
				}
				if !ok {
					return nil, depErr(manifest.Name, target, "插件未安装")
				}
				parsed, err := semver.StrictNewVersion(version)
				if err != nil || !required.Check(parsed) {
					return nil, depErr(manifest.Name, target, "版本 "+version+" 不满足 "+constraint)
				}
			}
		}
	}

	// 每轮选择输入中第一个就绪项，保持稳定顺序。
	var order []*wire.Plugin
	for len(edges) > 0 {
		var next *wire.Plugin
		for _, plugin := range plugins {
			if deps, ok := edges[plugin]; ok && len(deps) == 0 {
				next = plugin
				break
			}
		}
		if next == nil {
			var blocked []string
			for _, plugin := range plugins {
				if edges[plugin] != nil {
					blocked = append(blocked, plugin.Manifest.Name)
				}
			}
			return nil, depErr(strings.Join(blocked, "、"), "循环依赖", "无法确定启动顺序")
		}
		delete(edges, next)
		for _, deps := range edges {
			delete(deps, next)
		}
		order = append(order, next)
	}

	return order, nil
}

func BootWaves(order []*wire.Plugin) [][]*wire.Plugin {
	if len(order) == 0 {
		return nil
	}

	byName := make(map[string]*wire.Plugin, len(order))
	for _, plugin := range order {
		byName[plugin.Manifest.Name] = plugin
	}

	levels := make(map[string]int, len(order))
	waves := make([][]*wire.Plugin, 0, len(order))
	for _, plugin := range order {
		level := 0
		for _, dependencies := range []map[string]string{
			plugin.Manifest.Requires,
			plugin.Manifest.OptionalRequires,
		} {
			for target := range dependencies {
				if dep := byName[target]; dep != nil {
					if depLevel := levels[dep.Manifest.Name] + 1; depLevel > level {
						level = depLevel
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

func BootWavesForConsole(order []*wire.Plugin, console string) [][]*wire.Plugin {
	if console != "" {
		var consolePlugin *wire.Plugin
		dependedOn := false
		nonConsole := make([]*wire.Plugin, 0, len(order))
		for _, p := range order {
			if p.Manifest.Name == console {
				consolePlugin = p
				continue
			}
			_, req := p.Manifest.Requires[console]
			_, opt := p.Manifest.OptionalRequires[console]
			dependedOn = dependedOn || req || opt
			nonConsole = append(nonConsole, p)
		}
		if consolePlugin != nil && !dependedOn {
			return append(BootWaves(nonConsole), []*wire.Plugin{consolePlugin})
		}
	}
	return BootWaves(order)
}
