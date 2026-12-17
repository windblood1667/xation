package kernel

import (
	"os"
	"path/filepath"
	"testing"
)

func parallelModel() *Plugin {
	p := plugin("model", map[string]string{"chat-model": "1.0.0"}, nil)
	p.Manifest.ParallelStart = true
	return p
}
func TestReloadKeepsPluginsActiveAndConsumersBound(t *testing.T) {
	supervisor := testSupervisor("normal")
	defer supervisor.Shutdown()

	supervisor.SetLoader(func(dir string) (*Plugin, error) {
		return parallelModel(), nil
	})

	model := parallelModel()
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
		return parallelModel(), nil
	})

	if err := supervisor.Boot([]*Plugin{parallelModel()}); err != nil {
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
		t.Fatalf("unchanged address must retain its binding")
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

func TestFaultCandidateFailureLeavesOriginalProcessRunning(t *testing.T) {
	s := testSupervisor("normal")
	defer s.Shutdown()
	if err := s.Boot([]*Plugin{parallelModel()}); err != nil {
		t.Fatal(err)
	}
	before := s.byName["model"]
	s.SetLoader(func(string) (*Plugin, error) { return parallelModel(), nil })
	s.launcher = helperLauncher("bad-name")
	_, err := s.Reload("model")
	mustContain(t, err, "不符")
	if endpoint, err := s.Registry().Consume("chat-model", "^1.0.0"); err != nil || endpoint != before || s.StateOf("model") != StateActive {
		t.Fatal("旧实例未保留")
	}
	select {
	case <-before.exited:
		t.Fatal("旧进程已经退出")
	default:
	}
	s.SetLoader(func(string) (*Plugin, error) { p := parallelModel(); p.Manifest.ParallelStart = false; return p, nil })
	_, err = s.Reload("model")
	mustContain(t, err, "重启")
	if s.byName["model"] != before {
		t.Fatal("拒绝重载时替换了原进程")
	}
}
func TestFaultCrashRevokesAndManualRecovery(t *testing.T) {
	s := testSupervisor("normal")
	defer s.Shutdown()
	if s.StateOf("model") != StateUnknown {
		t.Fatal("未知插件状态不正确")
	}
	if err := s.Boot([]*Plugin{parallelModel()}); err != nil {
		t.Fatal(err)
	}
	before := s.byName["model"]
	if err := before.cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	<-before.exited
	if s.Registry().Has("chat-model") || s.StateOf("model") != StateFailed {
		t.Fatal("崩溃后未撤销登记")
	}
	s.SetLoader(func(string) (*Plugin, error) { return parallelModel(), nil })
	if _, err := s.Reload("model"); err != nil {
		t.Fatal(err)
	}
	if s.StateOf("model") != StateActive {
		t.Fatal("手动恢复失败")
	}
}
