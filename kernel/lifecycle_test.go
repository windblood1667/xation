package kernel

import (
	"encoding/json"
	"io"
	"net"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"xation/kernel/internal/lifecycle"
)

func TestLifecycleHelperProcess(t *testing.T) {
	if os.Getenv("XATION_LC_HELPER") != "1" {
		return
	}
	name := os.Getenv("XATION_LC_NAME")
	provides := map[string]string{}
	_ = json.Unmarshal([]byte(os.Getenv("XATION_LC_PROVIDES")), &provides)
	resolveOnReady := os.Getenv("XATION_LC_RESOLVE_ON_READY")
	sendIdle := os.Getenv("XATION_LC_SEND_IDLE") == "1"
	crashAfter := os.Getenv("XATION_LC_CRASH") == "1"

	endpoint := os.Getenv("XATION_CONTROL")
	network, address := "unix", strings.TrimPrefix(endpoint, "unix:")
	if strings.HasPrefix(endpoint, "tcp:") {
		network, address = "tcp", strings.TrimPrefix(endpoint, "tcp:")
	}
	conn, err := net.Dial(network, address)
	if err != nil {
		os.Exit(8)
	}
	defer conn.Close()

	hello := Message{
		Type: "hello", Protocol: ProtocolVersion, Name: name, Version: "1.0.0",
		Provides: provides, Listen: "127.0.0.1:9", Method: "resolve",
	}
	if err := WriteMessage(conn, hello); err != nil {
		os.Exit(1)
	}
	welcome, err := ReadMessage(conn)
	if err != nil {
		os.Exit(1)
	}
	if resolveOnReady != "" {
		if err := WriteMessage(conn, Message{Type: "resolve", ID: "init-1", Name: resolveOnReady}); err != nil {
			os.Exit(2)
		}
		reply, err := ReadMessage(conn)
		if err != nil || reply.Type != "resolved" || reply.Bindings[resolveOnReady].Address == "" {
			os.Exit(3)
		}
	}
	if err := WriteMessage(conn, Message{Type: "ready"}); err != nil {
		os.Exit(1)
	}
	if crashAfter {
		time.Sleep(80 * time.Millisecond)
		os.Exit(4)
	}
	if sendIdle {
		delay := 80 * time.Millisecond
		if welcome.IdleRetireMs > 0 {
			delay = time.Duration(welcome.IdleRetireMs) * time.Millisecond
		}
		time.Sleep(delay)
		_ = WriteMessage(conn, Message{Type: "idle"})
	}
	for {
		msg, err := ReadMessage(conn)
		if err != nil || msg.Type == "shutdown" {
			os.Exit(0)
		}
	}
}

func lcLauncher(counts *sync.Map, opts map[string]map[string]string) Launcher {
	return func(p *Plugin) (*exec.Cmd, error) {
		if counts != nil {
			val, _ := counts.LoadOrStore(p.Manifest.Name, new(atomic.Int64))
			val.(*atomic.Int64).Add(1)
		}
		provides, _ := json.Marshal(p.Manifest.Provides)
		env := append(os.Environ(),
			"XATION_LC_HELPER=1",
			"XATION_LC_NAME="+p.Manifest.Name,
			"XATION_LC_PROVIDES="+string(provides),
		)
		for k, v := range opts[p.Manifest.Name] {
			env = append(env, k+"="+v)
		}
		cmd := exec.Command(os.Args[0], "-test.run=TestLifecycleHelperProcess")
		cmd.Env = env
		cmd.Stderr = io.Discard
		return cmd, nil
	}
}

func countFor(counts *sync.Map, name string) int64 {
	val, ok := counts.Load(name)
	if !ok {
		return 0
	}
	return val.(*atomic.Int64).Load()
}

func waitForState(t *testing.T, s *Supervisor, name string, want PluginState) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if s.StateOf(name) == want {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("plugin %s state = %s, want %s", name, s.StateOf(name), want)
}

func TestClassifyAutoLazyAndEagerExceptions(t *testing.T) {
	base := plugin("base", map[string]string{"base": "1.0.0"}, nil)
	eagerOpt := plugin("eager-opt", map[string]string{"opt": "1.0.0"}, map[string]string{"base": "^1.0.0"})
	eagerOpt.Manifest.Startup = "eager"
	leaf := plugin("leaf", map[string]string{"leaf": "1.0.0"}, nil)
	console := plugin("console", map[string]string{"ui": "1.0.0"}, map[string]string{"opt": "^1.0.0"})

	eager, standby := lifecycle.Classify([]*Plugin{base, eagerOpt, leaf, console}, "console")
	eagerNames := make(map[string]bool)
	for _, p := range eager {
		eagerNames[p.Manifest.Name] = true
	}
	standbyNames := make(map[string]bool)
	for _, p := range standby {
		standbyNames[p.Manifest.Name] = true
	}
	if !eagerNames["console"] || !eagerNames["eager-opt"] || !eagerNames["leaf"] {
		t.Fatalf("unexpected eager set: %v", eagerNames)
	}
	if !standbyNames["base"] || len(standbyNames) != 1 {
		t.Fatalf("unexpected standby set: %v", standbyNames)
	}
}

func TestLazyBootLeavesPassivePluginsStandbyAndWakesOnResolve(t *testing.T) {
	var counts sync.Map
	s := NewSupervisor(lcLauncher(&counts, nil), 3*time.Second, io.Discard)
	s.SetConsole("console")
	defer s.Shutdown()

	svc := plugin("svc", map[string]string{"svc": "1.0.0"}, nil)
	console := plugin("console", map[string]string{"console": "1.0.0"}, map[string]string{"svc": "^1.0.0"})
	if err := s.Boot([]*Plugin{svc, console}); err != nil {
		t.Fatalf("boot: %v", err)
	}
	if s.StateOf("console") != StateActive {
		t.Fatalf("console = %s, want active", s.StateOf("console"))
	}
	if s.StateOf("svc") != StateStandby {
		t.Fatalf("svc = %s, want standby", s.StateOf("svc"))
	}
	if got := countFor(&counts, "svc"); got != 0 {
		t.Fatalf("svc launched %d times on boot, want 0", got)
	}
	binding, ok := s.resolveCapability(s.byName["console"], "svc", false)
	if !ok || binding.Address == "" {
		t.Fatalf("resolve failed: ok=%v binding=%+v", ok, binding)
	}
	if s.StateOf("svc") != StateActive || countFor(&counts, "svc") != 1 {
		t.Fatalf("svc state=%s launches=%d", s.StateOf("svc"), countFor(&counts, "svc"))
	}
}

func TestConcurrentResolveCoalescesSingleWake(t *testing.T) {
	var counts sync.Map
	s := NewSupervisor(lcLauncher(&counts, nil), 3*time.Second, io.Discard)
	s.SetLazy(true)
	defer s.Shutdown()

	svc := plugin("svc", map[string]string{"svc": "1.0.0"}, nil)
	caller := plugin("caller", map[string]string{"caller": "1.0.0"}, map[string]string{"svc": "^1.0.0"})
	if err := s.Boot([]*Plugin{svc, caller}); err != nil {
		t.Fatalf("boot: %v", err)
	}

	var wg sync.WaitGroup
	results := make([]Binding, 6)
	oks := make([]bool, 6)
	for i := range 6 {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			results[i], oks[i] = s.resolveCapability(s.byName["caller"], "svc", false)
		}(i)
	}
	wg.Wait()
	for i := range 6 {
		if !oks[i] || results[i].Address == "" {
			t.Fatalf("caller %d resolve failed", i)
		}
	}
	if got := countFor(&counts, "svc"); got != 1 {
		t.Fatalf("svc launched %d times under concurrent wake, want 1", got)
	}
}

func TestTransitiveStandbyWakeDuringHandshake(t *testing.T) {
	var counts sync.Map
	opts := map[string]map[string]string{
		"console": {"XATION_LC_RESOLVE_ON_READY": "mid"},
		"mid":     {"XATION_LC_RESOLVE_ON_READY": "leaf"},
	}
	s := NewSupervisor(lcLauncher(&counts, opts), 4*time.Second, io.Discard)
	s.SetConsole("console")
	defer s.Shutdown()

	leaf := plugin("leaf", map[string]string{"leaf": "1.0.0"}, nil)
	mid := plugin("mid", map[string]string{"mid": "1.0.0"}, map[string]string{"leaf": "^1.0.0"})
	console := plugin("console", map[string]string{"console": "1.0.0"}, map[string]string{"mid": "^1.0.0"})
	if err := s.Boot([]*Plugin{leaf, mid, console}); err != nil {
		t.Fatalf("boot: %v", err)
	}
	for _, name := range []string{"console", "mid", "leaf"} {
		if s.StateOf(name) != StateActive {
			t.Fatalf("%s = %s, want active", name, s.StateOf(name))
		}
	}
}

func TestIdleRetireTransitionsToStandbyAndRewakes(t *testing.T) {
	var counts sync.Map
	opts := map[string]map[string]string{
		"svc": {"XATION_LC_SEND_IDLE": "1"},
	}
	s := NewSupervisor(lcLauncher(&counts, opts), 3*time.Second, io.Discard)
	s.SetLazy(true)
	s.SetIdleTimeout(120 * time.Millisecond)
	defer s.Shutdown()

	svc := plugin("svc", map[string]string{"svc": "1.0.0"}, nil)
	svc.Manifest.IdleRetire = true
	caller := plugin("caller", map[string]string{"caller": "1.0.0"}, map[string]string{"svc": "^1.0.0"})
	if err := s.Boot([]*Plugin{svc, caller}); err != nil {
		t.Fatalf("boot: %v", err)
	}

	if _, ok := s.resolveCapability(s.byName["caller"], "svc", false); !ok {
		t.Fatal("initial wake failed")
	}
	waitForState(t, s, "svc", StateStandby)

	if _, ok := s.resolveCapability(s.byName["caller"], "svc", false); !ok {
		t.Fatal("rewake failed")
	}
	if s.StateOf("svc") != StateActive || countFor(&counts, "svc") != 2 {
		t.Fatalf("svc state=%s launches=%d, want active/2", s.StateOf("svc"), countFor(&counts, "svc"))
	}
}

func TestConservativePluginNeverRetiresOnIdle(t *testing.T) {
	var counts sync.Map
	opts := map[string]map[string]string{
		"svc": {"XATION_LC_SEND_IDLE": "1"},
	}
	s := NewSupervisor(lcLauncher(&counts, opts), 3*time.Second, io.Discard)
	s.SetLazy(true)
	s.SetIdleTimeout(80 * time.Millisecond)
	defer s.Shutdown()

	svc := plugin("svc", map[string]string{"svc": "1.0.0"}, nil)
	caller := plugin("caller", map[string]string{"caller": "1.0.0"}, map[string]string{"svc": "^1.0.0"})
	if err := s.Boot([]*Plugin{svc, caller}); err != nil {
		t.Fatalf("boot: %v", err)
	}
	if _, ok := s.resolveCapability(s.byName["caller"], "svc", false); !ok {
		t.Fatal("wake failed")
	}
	time.Sleep(220 * time.Millisecond)
	if s.StateOf("svc") != StateActive {
		t.Fatalf("conservative plugin retired: state=%s", s.StateOf("svc"))
	}
}

func TestCrashDuringActiveMarksFailedNotStandby(t *testing.T) {
	var counts sync.Map
	opts := map[string]map[string]string{
		"svc": {"XATION_LC_CRASH": "1"},
	}
	s := NewSupervisor(lcLauncher(&counts, opts), 3*time.Second, io.Discard)
	s.SetLazy(true)
	defer s.Shutdown()

	svc := plugin("svc", map[string]string{"svc": "1.0.0"}, nil)
	svc.Manifest.IdleRetire = true
	caller := plugin("caller", map[string]string{"caller": "1.0.0"}, map[string]string{"svc": "^1.0.0"})
	if err := s.Boot([]*Plugin{svc, caller}); err != nil {
		t.Fatalf("boot: %v", err)
	}
	if _, ok := s.resolveCapability(s.byName["caller"], "svc", false); !ok {
		t.Fatal("wake failed")
	}
	waitForState(t, s, "svc", StateFailed)
}

func TestStandbyReloadUnloadAndShutdown(t *testing.T) {
	var counts sync.Map
	s := NewSupervisor(lcLauncher(&counts, nil), 3*time.Second, io.Discard)
	s.SetLazy(true)
	s.SetLoader(func(dir string) (*Plugin, error) {
		p := plugin("svc", map[string]string{"svc": "1.0.0"}, nil)
		p.Dir = dir
		p.Manifest.Version = "1.1.0"
		return p, nil
	})
	defer s.Shutdown()

	svc := plugin("svc", map[string]string{"svc": "1.0.0"}, nil)
	caller := plugin("caller", map[string]string{"caller": "1.0.0"}, map[string]string{"svc": "^1.0.0"})
	if err := s.Boot([]*Plugin{svc, caller}); err != nil {
		t.Fatalf("boot: %v", err)
	}
	if _, err := s.Reload("svc"); err != nil {
		t.Fatalf("reload standby: %v", err)
	}
	if s.StateOf("svc") != StateStandby || countFor(&counts, "svc") != 0 {
		t.Fatalf("standby reload spawned process or changed state: %s/%d", s.StateOf("svc"), countFor(&counts, "svc"))
	}
	if _, err := s.Unload("svc", false); err == nil {
		t.Fatal("unload standby with consumer should fail without force")
	}
	if _, err := s.Unload("svc", true); err != nil {
		t.Fatalf("force unload standby: %v", err)
	}
	if s.StateOf("svc") != StateStopped {
		t.Fatalf("after unload state = %s, want stopped", s.StateOf("svc"))
	}
}
