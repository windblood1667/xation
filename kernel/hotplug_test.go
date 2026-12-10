package kernel

import (
	"os"
	"path/filepath"
	"testing"
)

func TestReloadKeepsPluginsActiveAndConsumersBound(t *testing.T) {
	supervisor := testSupervisor("normal")
	defer supervisor.Shutdown()

	supervisor.SetLoader(func(dir string) (*Plugin, error) {
		return plugin("model", map[string]string{"chat-model": "1.0.0"}, nil), nil
	})

	model := plugin("model", map[string]string{"chat-model": "1.0.0"}, nil)
	loop := plugin("loop", nil, map[string]string{"chat-model": "^1.0.0"})
	if err := supervisor.Boot([]*Plugin{model, loop}); err != nil {
		t.Fatalf("boot: %v", err)
	}

	before, err := supervisor.Registry().Consume("chat-model", "^1.0.0")
	if err != nil {
		t.Fatalf("consume: %v", err)
	}

	dependents, err := supervisor.Reload("model")
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	if len(dependents) != 1 || dependents[0].Plugin != "loop" {
		t.Fatalf("dependents = %+v, want loop", dependents)
	}
	if state := supervisor.StateOf("model"); state != StateActive {
		t.Fatalf("model state = %s, want active", state)
	}

	after, err := supervisor.Registry().Consume("chat-model", "^1.0.0")
	if err != nil {
		t.Fatalf("consume after reload: %v", err)
	}
	if before == after {
		t.Fatal("reload kept the old process registered")
	}
}

func TestReloadReusesListenAddressAndToken(t *testing.T) {
	supervisor := testSupervisor("normal")
	defer supervisor.Shutdown()

	supervisor.SetLoader(func(dir string) (*Plugin, error) {
		return plugin("model", map[string]string{"chat-model": "1.0.0"}, nil), nil
	})

	if err := supervisor.Boot([]*Plugin{plugin("model", map[string]string{"chat-model": "1.0.0"}, nil)}); err != nil {
		t.Fatalf("boot: %v", err)
	}

	first := supervisor.byName["model"]
	if first == nil {
		t.Fatal("model is not tracked")
	}
	listen, token := first.listen, first.token

	if _, err := supervisor.Reload("model"); err != nil {
		t.Fatalf("reload: %v", err)
	}

	second := supervisor.byName["model"]
	if second == nil {
		t.Fatal("model is not tracked after reload")
	}
	if second.listen != listen || second.token != token {
		t.Fatalf("binding changed: %s/%s -> %s/%s", listen, token, second.listen, second.token)
	}
}

func TestUnloadRefusesDependentsUnlessForced(t *testing.T) {
	supervisor := testSupervisor("normal")
	defer supervisor.Shutdown()

	model := plugin("model", map[string]string{"chat-model": "1.0.0"}, nil)
	loop := plugin("loop", nil, map[string]string{"chat-model": "^1.0.0"})
	if err := supervisor.Boot([]*Plugin{model, loop}); err != nil {
		t.Fatalf("boot: %v", err)
	}

	if _, err := supervisor.Unload("model", false); err == nil {
		t.Fatal("unload should refuse while a consumer is active")
	}
	if state := supervisor.StateOf("model"); state != StateActive {
		t.Fatalf("model state after refused unload = %s", state)
	}

	if _, err := supervisor.Unload("model", true); err != nil {
		t.Fatalf("forced unload: %v", err)
	}
	if _, err := supervisor.Registry().Consume("chat-model", ""); err == nil {
		t.Fatal("capability is still registered after unload")
	}
}

func TestUnloadRefusesConsolePlugin(t *testing.T) {
	supervisor := testSupervisor("normal")
	defer supervisor.Shutdown()
	supervisor.SetConsole("channel")

	channel := plugin("channel", map[string]string{"channel": "1.0.0"}, map[string]string{"host": "^1.0.0"})
	if err := supervisor.Boot([]*Plugin{channel}); err != nil {
		t.Fatalf("boot: %v", err)
	}

	if _, err := supervisor.Unload("channel", true); err == nil {
		t.Fatal("unload should refuse the active console plugin")
	}
	if _, err := supervisor.Reload("channel"); err == nil {
		t.Fatal("reload should refuse the active console plugin")
	}
}

func TestLoadStartsAnInstalledPlugin(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "extra"), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}

	supervisor := testSupervisor("normal")
	defer supervisor.Shutdown()
	supervisor.SetPluginsRoot(root)
	supervisor.SetLoader(func(dir string) (*Plugin, error) {
		return &Plugin{
			Dir:      dir,
			Manifest: &Manifest{Name: "extra", Version: "1.0.0", Provides: map[string]string{"extra": "1.0.0"}},
		}, nil
	})

	if err := supervisor.Boot(nil); err != nil {
		t.Fatalf("boot: %v", err)
	}

	status, err := supervisor.Load("extra")
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if status.Name != "extra" || status.State != StateActive {
		t.Fatalf("status = %+v", status)
	}
	if state := supervisor.StateOf("extra"); state != StateActive {
		t.Fatalf("extra state = %s", state)
	}
}
