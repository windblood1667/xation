package proc

import (
	"fmt"
	"io"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"xation/kernel/internal/wire"
)

type Launcher func(plugin *wire.Plugin) (*exec.Cmd, error)

type Endpoint interface {
	Binding() (address string, token string, ok bool)
}

func DefaultLauncher(runtime string) Launcher {
	return func(plugin *wire.Plugin) (*exec.Cmd, error) {
		if plugin.Manifest.Main == "" {
			return nil, &wire.ManifestError{Field: "main", Reason: "必须声明入口文件，例如 index.mjs"}
		}
		entry := plugin.Manifest.Main
		if !filepath.IsAbs(entry) {
			entry = filepath.Join(plugin.Dir, entry)
		}
		return exec.Command(runtime, entry), nil
	}
}

func Spawn(plugin *wire.Plugin, launcher Launcher, controlPath string, console bool, log io.Writer, extra ...string) (*exec.Cmd, error) {
	cmd, err := launcher(plugin)
	if err != nil {
		return nil, err
	}
	if cmd.Env == nil {
		cmd.Env = os.Environ()
	}
	cmd.Env = append(append(cmd.Env, "XATION_CONTROL="+controlPath), extra...)
	if log == nil {
		log = os.Stderr
	}
	if console {
		cmd.Stdin, cmd.Stdout = os.Stdin, os.Stdout
	} else {
		cmd.Stdout = io.Discard
	}
	cmd.Stderr = log
	cmd.WaitDelay = 250 * time.Millisecond
	if err := cmd.Start(); err != nil {
		return nil, &wire.DependencyError{Plugin: plugin.Manifest.Name, Capability: "进程", Reason: "无法启动：" + err.Error()}
	}
	return cmd, nil
}

func HandshakeError(manifest *wire.Manifest, reason string) error {
	return &wire.DependencyError{Plugin: manifest.Name, Capability: "握手", Reason: reason}
}

func VerifyHello(manifest *wire.Manifest, hello wire.Message) error {
	if hello.Type != "hello" {
		return HandshakeError(manifest, fmt.Sprintf("期望 hello，收到 %q", hello.Type))
	}
	if hello.Protocol != wire.ProtocolVersion {
		return HandshakeError(manifest, fmt.Sprintf("协议版本 %d，宿主支持 %d", hello.Protocol, wire.ProtocolVersion))
	}
	if hello.Name != manifest.Name || hello.Version != manifest.Version {
		return HandshakeError(manifest, fmt.Sprintf("自报 %s@%s，与清单 %s@%s 不符", hello.Name, hello.Version, manifest.Name, manifest.Version))
	}
	if !maps.Equal(hello.Provides, manifest.Provides) {
		return HandshakeError(manifest, "自报的能力与清单声明不一致")
	}
	return nil
}

func Handshake(
	process *Process,
	bindingsFor func() (map[string]wire.Binding, error),
	idleRetireMs int64,
	lookup func(name string) (wire.Binding, bool),
) error {
	hello, err := wire.ReadMessage(process.Conn)
	if err != nil {
		return err
	}
	if err = VerifyHello(process.Manifest, hello); err != nil {
		return err
	}
	process.Listen = hello.Listen
	bindings, err := bindingsFor()
	if err != nil {
		return err
	}
	welcome := wire.Message{
		Type: "welcome", Protocol: wire.ProtocolVersion, Token: process.Token,
		Bindings: bindings, Method: "resolve", IdleRetireMs: idleRetireMs,
	}
	if err = process.Send(welcome, time.Now().Add(10*time.Second)); err != nil {
		return err
	}
	if hello.Method == "resolve" {
		for {
			msg, err := wire.ReadMessage(process.Conn)
			if err != nil {
				return HandshakeError(process.Manifest, "启动未确认")
			}
			if msg.Type == "ready" {
				process.Discovery = true
				return nil
			}
			if msg.Type == "resolve" && lookup != nil {
				process.ReplyResolve(msg, lookup)
				continue
			}
			return HandshakeError(process.Manifest, "启动未确认")
		}
	}
	return nil
}
