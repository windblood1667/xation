package kernel

import (
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestHelperProcess(t *testing.T) {
	if os.Getenv("XATION_HELPER") != "1" {
		return
	}

	mode := os.Getenv("XATION_HELPER_MODE")

	switch mode {
	case "hang":
		time.Sleep(time.Hour)
	case "exit-early":
		os.Exit(7)
	case "stderr-noise":
		fmt.Fprintln(os.Stderr, "console-noise")
		os.Exit(0)
	}

	name := os.Getenv("XATION_HELPER_NAME")
	version := os.Getenv("XATION_HELPER_VERSION")

	provides := map[string]string{}
	_ = json.Unmarshal([]byte(os.Getenv("XATION_HELPER_PROVIDES")), &provides)

	if mode == "bad-name" {
		name = "impostor"
	}

	listen := "127.0.0.1:1"
	if mode == "no-listen" {
		listen = ""
	}

	hello := Message{
		Type:     "hello",
		Protocol: ProtocolVersion,
		Name:     name,
		Version:  version,
		Provides: provides,
		Listen:   listen,
		Method:   "resolve",
	}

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

	if err := WriteMessage(conn, hello); err != nil {
		os.Exit(1)
	}

	if _, err := ReadMessage(conn); err != nil {
		os.Exit(1)
	}
	if err := WriteMessage(conn, Message{Type: "ready"}); err != nil {
		os.Exit(1)
	}

	if mode == "crash-after-welcome" {
		time.Sleep(100 * time.Millisecond)
		os.Exit(3)
	}

	for {
		message, err := ReadMessage(conn)
		if err != nil {
			os.Exit(0)
		}
		if message.Type == "shutdown" {
			os.Exit(0)
		}
	}
}

func helperLauncher(mode string) Launcher {
	return func(plugin *Plugin) (*exec.Cmd, error) {
		provides, err := json.Marshal(plugin.Manifest.Provides)
		if err != nil {
			return nil, err
		}

		cmd := exec.Command(os.Args[0], "-test.run=TestHelperProcess")
		cmd.Env = append(os.Environ(),
			"XATION_HELPER=1",
			"XATION_HELPER_MODE="+mode,
			"XATION_HELPER_NAME="+plugin.Manifest.Name,
			"XATION_HELPER_VERSION="+plugin.Manifest.Version,
			"XATION_HELPER_PROVIDES="+string(provides),
		)
		cmd.Stderr = io.Discard
		return cmd, nil
	}
}

func testSupervisor(mode string) *Supervisor {
	return NewSupervisor(helperLauncher(mode), 2*time.Second, io.Discard)
}

func TestConsoleStderrUsesLogWriter(t *testing.T) {
	log := &safeBuffer{}
	target := plugin("console", nil, nil)
	cmd, err := spawnProcess(target, helperLauncher("stderr-noise"), t.TempDir(), true, log)
	if err != nil {
		t.Fatalf("spawn: %v", err)
	}
	if err := cmd.Wait(); err != nil {
		t.Fatalf("wait: %v", err)
	}
	if !strings.Contains(log.String(), "console-noise") {
		t.Fatalf("console stderr = %q, want console-noise in log", log.String())
	}
}

func bootFixtures(t *testing.T, supervisor *Supervisor) {
	t.Helper()

	model := plugin("model", map[string]string{"chat-model": "1.0.0"}, nil)
	loop := plugin("loop", nil, map[string]string{"chat-model": "^1.0.0"})

	if err := supervisor.Boot([]*Plugin{loop, model}); err != nil {
		t.Fatalf("boot: %v", err)
	}
}

func TestBootStartsEveryPluginAndBindsCapabilities(t *testing.T) {
	supervisor := testSupervisor("normal")
	defer supervisor.Shutdown()

	bootFixtures(t, supervisor)

	if state := supervisor.StateOf("model"); state != StateActive {
		t.Fatalf("model state = %s, want active", state)
	}
	if state := supervisor.StateOf("loop"); state != StateActive {
		t.Fatalf("loop state = %s, want active", state)
	}

	endpoint, err := supervisor.Registry().Consume("chat-model", "^1.0.0")
	if err != nil {
		t.Fatalf("consume: %v", err)
	}
	if _, ok := endpoint.(*runningProcess); !ok {
		t.Fatalf("endpoint has unexpected type %T", endpoint)
	}
}

func TestFaultHandshakeMismatchFailsBoot(t *testing.T) {
	supervisor := testSupervisor("bad-name")
	defer supervisor.Shutdown()

	model := plugin("model", map[string]string{"chat-model": "1.0.0"}, nil)

	err := supervisor.Boot([]*Plugin{model})
	mustContain(t, err, "不符")
}

func TestFaultHandshakeTimeoutFailsBoot(t *testing.T) {
	supervisor := NewSupervisor(helperLauncher("hang"), 200*time.Millisecond, io.Discard)
	defer supervisor.Shutdown()

	model := plugin("model", map[string]string{"chat-model": "1.0.0"}, nil)

	err := supervisor.Boot([]*Plugin{model})
	mustContain(t, err, "超时")
}

func TestFaultEarlyExitFailsBoot(t *testing.T) {
	supervisor := testSupervisor("exit-early")
	defer supervisor.Shutdown()

	model := plugin("model", map[string]string{"chat-model": "1.0.0"}, nil)

	err := supervisor.Boot([]*Plugin{model})
	if err == nil {
		t.Fatal("expected an error when the plugin exits before handshake")
	}
}

func TestFaultCrashAfterBootMarksPluginFailed(t *testing.T) {
	supervisor := testSupervisor("crash-after-welcome")
	defer supervisor.Shutdown()

	model := plugin("model", map[string]string{"chat-model": "1.0.0"}, nil)
	if err := supervisor.Boot([]*Plugin{model}); err != nil {
		t.Fatalf("boot: %v", err)
	}

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if supervisor.StateOf("model") == StateFailed {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}

	t.Fatalf("model state = %s, want failed", supervisor.StateOf("model"))
}

func TestFaultShutdownStopsEveryPlugin(t *testing.T) {
	supervisor := testSupervisor("normal")
	bootFixtures(t, supervisor)

	supervisor.Shutdown()

	if state := supervisor.StateOf("model"); state != StateStopped && state != StatePending {
		t.Fatalf("model state = %s, want stopped", state)
	}
}

func TestDefaultLauncherRequiresMain(t *testing.T) {
	launcher := DefaultLauncher("node")

	_, err := launcher(&Plugin{Dir: "/plugins/x", Manifest: &Manifest{Name: "x", Version: "1.0.0"}})
	mustContain(t, err, "main")
}

func TestFaultShutdownRevokesRegistrations(t *testing.T) {
	supervisor := testSupervisor("normal")
	model := plugin("model", map[string]string{"chat-model": "1.0.0"}, nil)

	if err := supervisor.Boot([]*Plugin{model}); err != nil {
		t.Fatalf("boot: %v", err)
	}

	supervisor.Shutdown()

	if _, err := supervisor.Registry().Consume("chat-model", ""); err == nil {
		t.Fatal("停机后能力仍然可用：登记没有回收")
	}
}

func TestStatusListsRunningPlugins(t *testing.T) {
	supervisor := testSupervisor("normal")
	defer supervisor.Shutdown()

	model := plugin("model", map[string]string{"chat-model": "1.0.0"}, nil)
	channel := plugin("channel", map[string]string{"channel": "1.0.0"}, map[string]string{"host": "^1.0.0"})

	if err := supervisor.Boot([]*Plugin{model, channel}); err != nil {
		t.Fatalf("boot: %v", err)
	}

	status := supervisor.Status()
	if len(status) != 2 {
		t.Fatalf("status = %v", status)
	}
	if status[0].Name != "channel" || status[0].State != StateActive {
		t.Fatalf("first status = %+v", status[0])
	}
}

type stubEndpoint struct {
	address string
	token   string
}

func (e stubEndpoint) Binding() (string, string, bool) {
	return e.address, e.token, e.address != ""
}

func TestBindingsIncludePresentOptionalProviders(t *testing.T) {
	s := NewSupervisor(DefaultLauncher("node"), time.Second, io.Discard)
	if _, err := s.registry.Provide("a", "1.0.0", stubEndpoint{address: "addr", token: "tok"}); err != nil {
		t.Fatalf("provide: %v", err)
	}

	consumer := pluginWithOptional(
		"consumer",
		nil,
		nil,
		map[string]string{"a": "^1.0.0", "b": "^1.0.0"},
	)
	bindings, err := s.bindingsFor(consumer)
	if err != nil {
		t.Fatalf("bindings: %v", err)
	}

	if bindings["a"].Address != "addr" || bindings["a"].Token != "tok" {
		t.Fatalf("present optional binding = %+v", bindings["a"])
	}
	if _, found := bindings["b"]; found {
		t.Fatalf("missing optional provider should not be bound: %+v", bindings)
	}
}

func TestBootStartsIndependentPluginsConcurrently(t *testing.T) {
	arrivals := make(chan string, 2)
	release := make(chan struct{})
	var releaseOnce sync.Once

	launcher := func(plugin *Plugin) (*exec.Cmd, error) {
		arrivals <- plugin.Manifest.Name
		select {
		case <-release:
		case <-time.After(2 * time.Second):
			return nil, fmt.Errorf("independent plugin launch did not overlap")
		}
		return helperLauncher("normal")(plugin)
	}
	supervisor := NewSupervisor(launcher, 3*time.Second, io.Discard)
	defer supervisor.Shutdown()

	plugins := []*Plugin{
		plugin("first", nil, nil),
		plugin("second", nil, nil),
	}
	go func() {
		<-arrivals
		<-arrivals
		releaseOnce.Do(func() { close(release) })
	}()

	if err := supervisor.Boot(plugins); err != nil {
		t.Fatalf("boot independent plugins concurrently: %v", err)
	}
}
