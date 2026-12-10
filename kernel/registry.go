package kernel

import "github.com/Masterminds/semver/v3"

type entry struct {
	version  string
	endpoint any
}

type Registry struct {
	entries map[string]entry
}

func NewRegistry() *Registry {
	return &Registry{entries: make(map[string]entry)}
}

func (r *Registry) Provide(capability, version string, endpoint any) (func(), error) {
	if _, taken := r.entries[capability]; taken {
		return nil, &ContractError{
			Capability: capability,
			Reason:     "已经被提供过；同一时间只允许一个实现",
		}
	}

	r.entries[capability] = entry{version: version, endpoint: endpoint}

	revoked := false
	return func() {
		if revoked {
			return
		}
		revoked = true
		delete(r.entries, capability)
	}, nil
}

func (r *Registry) Has(capability string) bool {
	_, ok := r.entries[capability]
	return ok
}

func (r *Registry) Consume(capability, constraint string) (any, error) {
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
