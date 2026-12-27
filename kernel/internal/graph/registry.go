package graph

import (
	"sync"

	"github.com/Masterminds/semver/v3"

	"xation/kernel/internal/wire"
)

type entry struct {
	version  string
	endpoint any
}

type Registry struct {
	mu      sync.Mutex
	entries map[string]entry
}

func NewRegistry() *Registry {
	return &Registry{entries: make(map[string]entry)}
}

func (r *Registry) Provide(capability, version string, endpoint any) (func(), error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, taken := r.entries[capability]; taken {
		return nil, &wire.ContractError{
			Capability: capability,
			Reason:     "已经被提供过；同一时间只允许一个实现",
		}
	}

	r.entries[capability] = entry{version: version, endpoint: endpoint}

	revoked := false
	return func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		if revoked {
			return
		}
		revoked = true
		delete(r.entries, capability)
	}, nil
}

func (r *Registry) Has(capability string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	_, ok := r.entries[capability]
	return ok
}

func (r *Registry) Consume(capability, constraint string) (any, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	found, ok := r.entries[capability]
	if !ok {
		return nil, &wire.ContractError{Capability: capability, Reason: "当前没有插件提供该能力"}
	}

	if constraint == "" {
		return found.endpoint, nil
	}

	required, err := semver.NewConstraint(constraint)
	if err != nil {
		return nil, &wire.ContractError{Capability: capability, Reason: "版本范围不合法：" + constraint}
	}

	provided, err := semver.StrictNewVersion(found.version)
	if err != nil {
		return nil, &wire.ContractError{Capability: capability, Reason: "提供的版本不合法：" + found.version}
	}

	if !required.Check(provided) {
		return nil, &wire.ContractError{
			Capability: capability,
			Reason:     "版本 " + found.version + " 不满足范围 " + constraint,
		}
	}

	return found.endpoint, nil
}

// 先验证整套能力，再一次性切换；旧进程退出不得撤掉新进程的登记。
func (r *Registry) Replace(
	oldEndpoint any,
	oldProvides map[string]string,
	nextEndpoint any,
	nextProvides map[string]string,
) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if nextEndpoint != nil {
		for capability := range nextProvides {
			if existing, ok := r.entries[capability]; ok && existing.endpoint != oldEndpoint {
				return &wire.ContractError{Capability: capability, Reason: "能力已被占用"}
			}
		}
	}
	if oldEndpoint != nil {
		for capability := range oldProvides {
			if r.entries[capability].endpoint == oldEndpoint {
				delete(r.entries, capability)
			}
		}
	}
	if nextEndpoint != nil {
		for capability, version := range nextProvides {
			r.entries[capability] = entry{version: version, endpoint: nextEndpoint}
		}
	}
	return nil
}
