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

func (r *Registry) Provide(name, version string, endpoint any) (func(), error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, taken := r.entries[name]; taken {
		return nil, &wire.RegistryError{
			Plugin: name,
			Reason: "已经登记过；同一时间只允许一个实例",
		}
	}

	r.entries[name] = entry{version: version, endpoint: endpoint}

	revoked := false
	return func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		if revoked {
			return
		}
		revoked = true
		delete(r.entries, name)
	}, nil
}

func (r *Registry) Has(name string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	_, ok := r.entries[name]
	return ok
}

func (r *Registry) Consume(name, constraint string) (any, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	found, ok := r.entries[name]
	if !ok {
		return nil, &wire.RegistryError{Plugin: name, Reason: "当前未运行或未安装"}
	}

	if constraint == "" {
		return found.endpoint, nil
	}

	required, err := semver.NewConstraint(constraint)
	if err != nil {
		return nil, &wire.RegistryError{Plugin: name, Reason: "版本范围不合法：" + constraint}
	}

	provided, err := semver.StrictNewVersion(found.version)
	if err != nil {
		return nil, &wire.RegistryError{Plugin: name, Reason: "登记版本不合法：" + found.version}
	}

	if !required.Check(provided) {
		return nil, &wire.RegistryError{
			Plugin: name,
			Reason: "版本 " + found.version + " 不满足范围 " + constraint,
		}
	}

	return found.endpoint, nil
}

// Replace atomically swaps a plugin registration so retiring processes never clear a newer instance.
func (r *Registry) Replace(name string, oldEndpoint any, nextEndpoint any, nextVersion string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if nextEndpoint != nil {
		if existing, ok := r.entries[name]; ok && existing.endpoint != oldEndpoint {
			return &wire.RegistryError{Plugin: name, Reason: "登记已被占用"}
		}
		r.entries[name] = entry{version: nextVersion, endpoint: nextEndpoint}
		return nil
	}
	if oldEndpoint != nil {
		if existing, ok := r.entries[name]; ok && existing.endpoint == oldEndpoint {
			delete(r.entries, name)
		}
	}
	return nil
}
