package kernel

import (
	"io"

	"xation/kernel/internal/graph"
	"xation/kernel/internal/proc"
	"xation/kernel/internal/wire"
)

const ProtocolVersion = wire.ProtocolVersion

type (
	Manifest        = wire.Manifest
	Plugin          = wire.Plugin
	ManifestError   = wire.ManifestError
	DependencyError = wire.DependencyError
	RegistryError   = wire.RegistryError
	Binding         = wire.Binding
	Message         = wire.Message
	PluginState     = wire.PluginState
	PluginStatus    = wire.PluginStatus
	Dependent       = wire.Dependent
	Registry        = graph.Registry
	Launcher        = proc.Launcher
	Endpoint        = proc.Endpoint
	runningProcess  = proc.Process
)

const (
	StateUnknown = wire.StateUnknown
	StatePending = wire.StatePending
	StateStandby = wire.StateStandby
	StateActive  = wire.StateActive
	StateFailed  = wire.StateFailed
	StateStopped = wire.StateStopped
)

func WriteMessage(w io.Writer, message Message) error { return wire.WriteMessage(w, message) }
func ReadMessage(r io.Reader) (Message, error)        { return wire.ReadMessage(r) }
func NewRegistry() *Registry                          { return graph.NewRegistry() }
func DefaultLauncher(runtime string) Launcher         { return proc.DefaultLauncher(runtime) }
func bootWaves(order []*Plugin) [][]*Plugin           { return graph.BootWaves(order) }
func planBootWaves(order []*Plugin, console string) [][]*Plugin {
	return graph.BootWavesForConsole(order, console)
}
func PlanOrder(plugins []*Plugin, builtins map[string]string) ([]*Plugin, error) {
	return graph.PlanOrder(plugins, builtins)
}
