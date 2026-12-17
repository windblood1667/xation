package kernel

import (
	"github.com/Masterminds/semver/v3"
	"sync"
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
		return nil, &ContractError{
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
		return nil, &ContractError{Capability: capability, Reason: "当前没有插件提供该能力"}
	}

	if constraint == "" {
		return found.endpoint, nil
	}

	required, err := semver.NewConstraint(constraint)
	if err != nil {
		return nil, &ContractError{Capability: capability, Reason: "版本范围不合法：" + constraint}
	}

	provided, err := semver.StrictNewVersion(found.version)
	if err != nil {
		return nil, &ContractError{Capability: capability, Reason: "提供的版本不合法：" + found.version}
	}

	if !required.Check(provided) {
		return nil, &ContractError{
			Capability: capability,
			Reason:     "版本 " + found.version + " 不满足范围 " + constraint,
		}
	}

	return found.endpoint, nil
}

// 先验证整套能力，再一次性切换；旧进程退出不得撤掉新进程的登记。
func (r *Registry) replace(old, next *runningProcess) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if next != nil {
		for k := range next.manifest.Provides {
			if e, ok := r.entries[k]; ok && e.endpoint != old {
				return &ContractError{k, "能力已被占用"}
			}
		}
	}
	if old != nil {
		for k := range old.manifest.Provides {
			if r.entries[k].endpoint == old {
				delete(r.entries, k)
			}
		}
	}
	if next != nil {
		for k, v := range next.manifest.Provides {
			r.entries[k] = entry{v, next}
		}
	}
	return nil
}
