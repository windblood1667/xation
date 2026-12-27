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
		for i, deps := range []map[string]string{candidate.Requires, candidate.OptionalRequires} {
			for capability := range deps {
				if _, ok := target.Provides[capability]; ok {
					out = append(out, wire.Dependent{Plugin: candidate.Name, Capability: capability, Optional: i == 1})
				}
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

func depErr(plugin, capability, reason string) error {
	return &wire.DependencyError{Plugin: plugin, Capability: capability, Reason: reason}
}

func PlanOrder(plugins []*wire.Plugin, builtins map[string]string) ([]*wire.Plugin, error) {
	providers := make(map[string]*wire.Plugin)
	names := make(map[string]bool)
	edges := make(map[*wire.Plugin]map[*wire.Plugin]bool)

	for _, plugin := range plugins {
		name := plugin.Manifest.Name
		if names[name] {
			return nil, &wire.ManifestError{Field: "name", Reason: "插件重名：" + name}
		}
		names[name] = true
		edges[plugin] = make(map[*wire.Plugin]bool)

		for capability, version := range plugin.Manifest.Provides {
			if _, ok := builtins[capability]; ok {
				return nil, depErr(name, capability, "不能重复提供内核自带能力")
			}
			if existing := providers[capability]; existing != nil {
				return nil, depErr(name, capability, "重复提供，已有 "+existing.Manifest.Name)
			}
			if _, err := semver.StrictNewVersion(version); err != nil {
				return nil, depErr(name, capability, "版本不合法："+version)
			}
			providers[capability] = plugin
		}
	}

	for _, plugin := range plugins {
		manifest := plugin.Manifest
		for i, deps := range []map[string]string{manifest.Requires, manifest.OptionalRequires} {
			for capability, constraint := range deps {
				required, err := semver.NewConstraint(constraint)
				if err != nil {
					return nil, depErr(manifest.Name, capability, "版本范围不合法："+constraint)
				}
				version, ok := builtins[capability]
				if source := providers[capability]; source != nil {
					if source == plugin {
						return nil, depErr(manifest.Name, capability, "不能依赖自身")
					}
					edges[plugin][source] = true
					version, ok = source.Manifest.Provides[capability]
				}
				if !ok && i == 1 {
					continue
				}
				if !ok {
					return nil, depErr(manifest.Name, capability, "没有插件提供该能力")
				}
				parsed, err := semver.StrictNewVersion(version)
				if err != nil || !required.Check(parsed) {
					return nil, depErr(manifest.Name, capability, "版本 "+version+" 不满足 "+constraint)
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

	providers := make(map[string]*wire.Plugin, len(order))
	for _, plugin := range order {
		for capability := range plugin.Manifest.Provides {
			providers[capability] = plugin
		}
	}

	levels := make(map[string]int, len(order))
	waves := make([][]*wire.Plugin, 0, len(order))
	for _, plugin := range order {
		level := 0
		for _, dependencies := range []map[string]string{
			plugin.Manifest.Requires,
			plugin.Manifest.OptionalRequires,
		} {
			for capability := range dependencies {
				if provider := providers[capability]; provider != nil {
					if providerLevel := levels[provider.Manifest.Name] + 1; providerLevel > level {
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
