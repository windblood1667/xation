package main

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"
)

type controlConn struct {
	conn  net.Conn
	hello Message
}

type controlServer struct {
	listener net.Listener
	endpoint string
	incoming chan *controlConn
	closed   chan struct{}
	once     sync.Once
}

func uniqueSuffix() string {
	buffer := make([]byte, 8)
	if _, err := rand.Read(buffer); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(buffer)
}

func runtimeDir() (string, error) {
	dir := os.Getenv("XDG_RUNTIME_DIR")
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		dir = filepath.Join(home, ".xation", "run")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	return dir, nil
}

func listenPeer(prefix string) (net.Listener, string, error) {
	if runtime.GOOS == "windows" {
		listener, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			return nil, "", fmt.Errorf("无法打开本机端点：%v。下一步：检查回环是否被禁用", err)
		}
		return listener, "tcp:" + listener.Addr().String(), nil
	}

	dir, err := runtimeDir()
	if err != nil {
		return nil, "", err
	}

	socket := filepath.Join(dir, fmt.Sprintf("%s-%d-%s.sock", prefix, os.Getpid(), uniqueSuffix()))
	listener, err := net.Listen("unix", socket)
	if err != nil {
		return nil, "", fmt.Errorf("无法监听 %s：%v。下一步：检查该目录是否可写", socket, err)
	}

	return listener, socket, nil
}

func removeFile(path string) {
	_ = os.Remove(path)
}

func newControlServer() (*controlServer, error) {
	var (
		listener net.Listener
		endpoint string
		err      error
	)

	if runtime.GOOS == "windows" {
		// Windows 上 Go 标准库不支持命名管道，控制通道临时走本机回环。
		listener, err = net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			return nil, fmt.Errorf("无法打开控制通道：%v。下一步：检查本机回环是否被禁用", err)
		}
		endpoint = "tcp:" + listener.Addr().String()
	} else {
		dir, dirErr := runtimeDir()
		if dirErr != nil {
			return nil, dirErr
		}

		socket := filepath.Join(dir, fmt.Sprintf("control-%d-%s.sock", os.Getpid(), uniqueSuffix()))
		listener, err = net.Listen("unix", socket)
		if err != nil {
			return nil, fmt.Errorf("无法监听 %s：%v。下一步：检查该目录是否可写", socket, err)
		}
		endpoint = "unix:" + socket
	}

	server := &controlServer{
		listener: listener,
		endpoint: endpoint,
		incoming: make(chan *controlConn, 8),
		closed:   make(chan struct{}),
	}

	go server.acceptLoop()
	return server, nil
}

func (s *controlServer) acceptLoop() {
	for {
		conn, err := s.listener.Accept()
		if err != nil {
			return
		}
		go s.handle(conn)
	}
}

func (s *controlServer) handle(conn net.Conn) {
	hello, err := ReadMessage(conn)
	if err != nil {
		_ = conn.Close()
		return
	}

	entry := &controlConn{conn: conn, hello: hello}

	select {
	case s.incoming <- entry:
	case <-s.closed:
		_ = conn.Close()
	}
}

func (s *controlServer) Await(timeout time.Duration) (*controlConn, error) {
	timer := time.NewTimer(timeout)
	defer timer.Stop()

	select {
	case entry := <-s.incoming:
		return entry, nil
	case <-timer.C:
		return nil, fmt.Errorf("握手超时：插件没有在 %s 内连上控制通道。下一步：检查它是否读取 XATION_CONTROL 环境变量", timeout)
	case <-s.closed:
		return nil, fmt.Errorf("控制通道已关闭")
	}
}

func (s *controlServer) Close() {
	s.once.Do(func() {
		close(s.closed)
		_ = s.listener.Close()
		if runtime.GOOS != "windows" {
			_ = os.Remove(s.endpoint[len("unix:"):])
		}
	})
}
