package wire

import "fmt"

type Manifest struct {
	ParallelStart    bool              `json:"parallelStart,omitempty"`
	Startup          string            `json:"startup,omitempty"`
	IdleRetire       bool              `json:"idleRetire,omitempty"`
	Console          bool              `json:"console,omitempty"`
	Name             string            `json:"name"`
	Version          string            `json:"version"`
	Main             string            `json:"main"`
	Requires         map[string]string `json:"requires"`
	OptionalRequires map[string]string `json:"optionalRequires"`
}

type Plugin struct {
	Dir      string
	Manifest *Manifest
}

type PluginState string

const (
	StateUnknown PluginState = "unknown"
	StatePending PluginState = "pending"
	StateStandby PluginState = "standby"
	StateActive  PluginState = "active"
	StateFailed  PluginState = "failed"
	StateStopped PluginState = "stopped"
)

type PluginStatus struct {
	Name             string            `json:"name"`
	Version          string            `json:"version"`
	State            PluginState       `json:"state"`
	Requires         map[string]string `json:"requires,omitempty"`
	OptionalRequires map[string]string `json:"optionalRequires,omitempty"`
	Reason           string            `json:"reason,omitempty"`
}

// Dependent describes a plugin that depends on another plugin being replaced or removed.
type Dependent struct {
	Plugin   string `json:"plugin"`
	Optional bool   `json:"optional"`
}

func UserError(subject, reason string) string {
	return fmt.Sprintf("%s：%s", subject, reason)
}

type ManifestError struct{ Field, Reason string }
type DependencyError struct{ Plugin, Target, Reason string }
type RegistryError struct{ Plugin, Reason string }

func (e *ManifestError) Error() string {
	return UserError("清单字段 "+e.Field, e.Reason)
}
func (e *DependencyError) Error() string {
	return UserError(fmt.Sprintf("插件 %s 依赖 %s", e.Plugin, e.Target), e.Reason)
}
func (e *RegistryError) Error() string {
	return UserError("插件 "+e.Plugin, e.Reason)
}
