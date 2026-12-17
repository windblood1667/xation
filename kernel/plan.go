package kernel

import (
	"github.com/Masterminds/semver/v3"
	"strings"
)

type Plugin struct {
	Dir      string
	Manifest *Manifest
}

func PlanOrder(plugins []*Plugin, builtins map[string]string) ([]*Plugin, error) {
	providers := map[string]*Plugin{}
	names := map[string]bool{}
	edges := map[*Plugin]map[*Plugin]bool{}
	for _, p := range plugins {
		name := p.Manifest.Name
		if names[name] {
			return nil, &ManifestError{"name", "插件重名：" + name}
		}
		names[name] = true
		edges[p] = map[*Plugin]bool{}
		for k, v := range p.Manifest.Provides {
			if _, ok := builtins[k]; ok {
				return nil, &DependencyError{name, k, "不能重复提供内核自带能力"}
			}
			if providers[k] != nil {
				return nil, &DependencyError{name, k, "重复提供，已有 " + providers[k].Manifest.Name}
			}
			if _, err := semver.StrictNewVersion(v); err != nil {
				return nil, &DependencyError{name, k, "版本不合法：" + v}
			}
			providers[k] = p
		}
	}
	for _, p := range plugins {
		m := p.Manifest
		for i, deps := range []map[string]string{m.Requires, m.OptionalRequires} {
			for k, c := range deps {
				required, err := semver.NewConstraint(c)
				if err != nil {
					return nil, &DependencyError{m.Name, k, "版本范围不合法：" + c}
				}
				version, ok := builtins[k]
				if source := providers[k]; source != nil {
					if source == p {
						return nil, &DependencyError{m.Name, k, "不能依赖自身"}
					}
					edges[p][source] = true
					version, ok = source.Manifest.Provides[k]
				}
				if !ok && i == 1 {
					continue
				}
				if !ok {
					return nil, &DependencyError{m.Name, k, "没有插件提供该能力"}
				}
				v, err := semver.StrictNewVersion(version)
				if err != nil || !required.Check(v) {
					return nil, &DependencyError{m.Name, k, "版本 " + version + " 不满足 " + c}
				}
			}
		}
	}
	// 每轮选择输入中第一个就绪项，保持稳定顺序。
	var order []*Plugin
	for len(edges) > 0 {
		var next *Plugin
		for _, p := range plugins {
			if e, ok := edges[p]; ok && len(e) == 0 {
				next = p
				break
			}
		}
		if next == nil {
			var blocked []string
			for _, p := range plugins {
				if edges[p] != nil {
					blocked = append(blocked, p.Manifest.Name)
				}
			}
			return nil, &DependencyError{strings.Join(blocked, "、"), "循环依赖", "无法确定启动顺序"}
		}
		delete(edges, next)
		for _, e := range edges {
			delete(e, next)
		}
		order = append(order, next)
	}
	return order, nil
}
