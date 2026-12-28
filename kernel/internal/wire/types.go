package wire

import "fmt"

type Manifest struct {
	ParallelStart    bool              `json:"parallelStart,omitempty"`
	Startup          string            `json:"startup,omitempty"`
	IdleRetire       bool              `json:"idleRetire,omitempty"`
	Name             string            `json:"name"`
	Version          string            `json:"version"`
	Main             string            `json:"main"`
	Provides         map[string]string `json:"provides"`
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
	Name     string            `json:"name"`
	Version  string            `json:"version"`
	State    PluginState       `json:"state"`
	Provides map[string]string `json:"provides,omitempty"`
	Requires map[string]string `json:"requires,omitempty"`
	Reason   string            `json:"reason,omitempty"`
}

// Dependent describes a running plugin that would lose a capability when the
// provider is replaced or removed.
type Dependent struct {
	Plugin     string `json:"plugin"`
	Capability string `json:"capability"`
	Optional   bool   `json:"optional"`
}

func UserError(subject, reason, next string) string {
	return fmt.Sprintf("%s：%s。下一步：%s", subject, reason, next)
}

type ManifestError struct{ Field, Reason string }
type DependencyError struct{ Plugin, Capability, Reason string }
type ContractError struct{ Capability, Reason string }

func (e *ManifestError) Error() string {
	return UserError("清单字段 "+e.Field, e.Reason, "检查插件清单里的该字段")
}
func (e *DependencyError) Error() string {
	return UserError(fmt.Sprintf("插件 %s 依赖 %s", e.Plugin, e.Capability), e.Reason, "检查提供者是否已安装且版本范围匹配")
}
func (e *ContractError) Error() string {
	return UserError("能力 "+e.Capability, e.Reason, "检查能力名与版本范围")
}
