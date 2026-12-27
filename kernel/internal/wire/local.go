package wire

import (
	"crypto/rand"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"runtime"
)

func ExecutableDir() string {
	executable, err := os.Executable()
	if err != nil {
		return "."
	}
	return filepath.Dir(executable)
}

func HomeDir() string {
	if configured := os.Getenv("XATION_HOME"); configured != "" {
		return configured
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return filepath.Join(ExecutableDir(), ".xation")
	}
	return filepath.Join(home, ".xation")
}

func RuntimeDir() (string, error) {
	dir := os.Getenv("XDG_RUNTIME_DIR")
	if dir == "" {
		dir = filepath.Join(HomeDir(), "run")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	return dir, nil
}

func ListenLocal(prefix string) (net.Listener, string, error) {
	if runtime.GOOS == "windows" {
		// Windows 上 Go 标准库不支持命名管道，控制通道临时走本机回环。
		listener, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			return nil, "", fmt.Errorf("无法打开本机端点：%v。下一步：检查回环是否被禁用", err)
		}
		return listener, "tcp:" + listener.Addr().String(), nil
	}

	dir, err := RuntimeDir()
	if err != nil {
		return nil, "", err
	}

	socket := filepath.Join(dir, fmt.Sprintf("%s-%d-%s.sock", prefix, os.Getpid(), rand.Text()[:12]))
	listener, err := net.Listen("unix", socket)
	if err != nil {
		return nil, "", fmt.Errorf("无法监听 %s：%v。下一步：检查该目录是否可写", socket, err)
	}

	return listener, socket, nil
}
