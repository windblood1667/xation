package kernel

import (
	"fmt"
	"sort"
	"strings"

	"github.com/Masterminds/semver/v3"
)

type Plugin struct {
	Dir      string
	Manifest *Manifest
}

func PlanOrder(plugins []*Plugin, builtins map[string]string) ([]*Plugin, error) {
	providers := make(map[string]*Plugin, len(plugins))

	for _, plugin := range plugins {
		for capability := range plugin.Manifest.Provides {
			if _, builtin := builtins[capability]; builtin {
				return nil, &DependencyError{
					Plugin:     plugin.Manifest.Name,
					Capability: capability,
					Reason:     "该能力由内核自带，插件不能再提供",
				}
			}
			if other, taken := providers[capability]; taken {
				return nil, &DependencyError{
					Plugin:     plugin.Manifest.Name,
					Capability: capability,
					Reason:     "被重复提供，已由 " + other.Manifest.Name + " 提供",
				}
			}
			providers[capability] = plugin
		}
	}

	position := make(map[*Plugin]int, len(plugins))
	for index, plugin := range plugins {
		position[plugin] = index
	}

	indegree := make(map[*Plugin]int, len(plugins))
	dependents := make(map[*Plugin][]*Plugin, len(plugins))
	for _, plugin := range plugins {
		indegree[plugin] = 0
	}

	for _, plugin := range plugins {
		if err := linkDependencies(plugin, plugin.Manifest.Requires, providers, builtins, true, indegree, dependents); err != nil {
			return nil, err
		}
		if err := linkDependencies(plugin, plugin.Manifest.OptionalRequires, providers, nil, false, indegree, dependents); err != nil {
			return nil, err
		}
	}

	ready := make([]*Plugin, 0, len(plugins))
	for _, plugin := range plugins {
		if indegree[plugin] == 0 {
			ready = append(ready, plugin)
		}
	}

	ordered := make([]*Plugin, 0, len(plugins))
	for len(ready) > 0 {
		sort.SliceStable(ready, func(left, right int) bool {
			return position[ready[left]] < position[ready[right]]
		})

		next := ready[0]
		ready = ready[1:]
		ordered = append(ordered, next)

		for _, dependent := range dependents[next] {
			indegree[dependent]--
			if indegree[dependent] == 0 {
				ready = append(ready, dependent)
			}
		}
	}

	if len(ordered) != len(plugins) {
		remaining := make([]string, 0, len(plugins)-len(ordered))
		for _, plugin := range plugins {
			placed := false
			for _, done := range ordered {
				if done == plugin {
					placed = true
					break
				}
			}
			if !placed {
				remaining = append(remaining, plugin.Manifest.Name)
			}
		}

		return nil, &DependencyError{
			Plugin:     strings.Join(remaining, "、"),
			Capability: "循环依赖",
			Reason:     "这些插件互相依赖，无法确定顺序：" + strings.Join(remaining, "、"),
		}
	}

	return ordered, nil
}

func linkDependencies(
	plugin *Plugin,
	requires map[string]string,
	providers map[string]*Plugin,
	builtins map[string]string,
	required bool,
	indegree map[*Plugin]int,
	dependents map[*Plugin][]*Plugin,
) error {
	for capability, constraint := range requires {
		provider, found := providers[capability]
		if !found {
			if version, builtin := builtins[capability]; builtin {
				wanted, _ := semver.NewConstraint(constraint)
				provided, _ := semver.StrictNewVersion(version)
				if !wanted.Check(provided) {
					return &DependencyError{
						Plugin:     plugin.Manifest.Name,
						Capability: capability,
						Reason:     "内核自带版本 " + version + " 不满足 " + constraint,
					}
				}
				continue
			}
			if !required {
				continue
			}
			return &DependencyError{
				Plugin:     plugin.Manifest.Name,
				Capability: capability,
				Reason:     "没有插件提供该能力",
			}
		}

		if provider == plugin {
			return &DependencyError{
				Plugin:     plugin.Manifest.Name,
				Capability: capability,
				Reason:     "不能依赖自己提供的能力",
			}
		}

		provided, _ := semver.StrictNewVersion(provider.Manifest.Provides[capability])
		wanted, _ := semver.NewConstraint(constraint)
		if !wanted.Check(provided) {
			return &DependencyError{
				Plugin:     plugin.Manifest.Name,
				Capability: capability,
				Reason: fmt.Sprintf(
					"要求 %s，但 %s 提供的是 %s",
					constraint,
					provider.Manifest.Name,
					provider.Manifest.Provides[capability],
				),
			}
		}

		indegree[plugin]++
		dependents[provider] = append(dependents[provider], plugin)
	}
	return nil
}
