package main

import (
	"bytes"
	"os/exec"
	"strings"
	"sync"
	"testing"
	"time"
)

type safeBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *safeBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *safeBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func TestPeerRoutingBetweenNodePlugins(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node 不在 PATH 上，跳过跨语言路由测试")
	}

	log := &safeBuffer{}
	supervisor := NewSupervisor(DefaultLauncher(node), 5*time.Second, log)
	defer supervisor.Shutdown()

	plugins, err := LoadPlugins("testdata/node-plugins")
	if err != nil {
		t.Fatalf("load: %v", err)
	}

	if err := supervisor.Boot(plugins); err != nil {
		t.Fatalf("boot: %v", err)
	}

	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if strings.Contains(log.String(), "ROUTED pong") {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}

	t.Fatalf("两端没有直接连上，插件日志：%s", log.String())
}

func TestBindingRequiresProviderAddress(t *testing.T) {
	supervisor := testSupervisor("no-listen")
	defer supervisor.Shutdown()

	mailbox := plugin("mailbox", map[string]string{"mail": "1.0.0"}, nil)
	consumer := plugin("consumer", nil, map[string]string{"mail": "^1.0.0"})

	err := supervisor.Boot([]*Plugin{consumer, mailbox})
	if err == nil || !strings.Contains(err.Error(), "监听地址") {
		t.Fatalf("expected a missing-address error, got %v", err)
	}
}
