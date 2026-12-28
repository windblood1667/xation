package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"

	kernel "xation/kernel"
)

func main() {
	args := os.Args[1:]
	if len(args) == 0 {
		runBoot("", "", "")
		return
	}

	switch args[0] {
	case "plugins":
		if len(args) != 2 {
			usage()
		}
		runList(args[1])
	case "plan":
		if len(args) != 2 {
			usage()
		}
		runPlan(args[1])
	case "boot":
		runtime := "node"
		console := ""
		rest := args[1:]
		for len(rest) >= 2 {
			if rest[0] == "--runtime" {
				runtime = rest[1]
				rest = rest[2:]
				continue
			}
			if rest[0] == "--console" {
				console = rest[1]
				rest = rest[2:]
				continue
			}
			break
		}
		if len(rest) != 1 {
			usage()
		}
		runBoot(runtime, console, rest[0])
	default:
		usage()
	}
}

func usage() {
	fmt.Fprintln(os.Stderr, "用法：xation | xation plugins <插件目录> | xation plan <插件目录> | xation boot [--runtime 路径] [--console 插件名] <插件目录>")
	os.Exit(2)
}

func runList(root string) {
	_, order, err := loadOrder(root)
	if err != nil {
		fail(err)
	}

	for _, plugin := range order {
		fmt.Printf("%s@%s  %s\n", plugin.Manifest.Name, plugin.Manifest.Version, plugin.Manifest.Main)
		if len(plugin.Manifest.Provides) > 0 {
			fmt.Printf("  提供: %s\n", formatCapabilities(plugin.Manifest.Provides))
		}
		if len(plugin.Manifest.Requires) > 0 {
			fmt.Printf("  需要: %s\n", formatCapabilities(plugin.Manifest.Requires))
		}
	}
}

func formatCapabilities(capabilities map[string]string) string {
	parts := make([]string, 0, len(capabilities))
	for name, version := range capabilities {
		parts = append(parts, name+"@"+version)
	}
	sort.Strings(parts)
	return strings.Join(parts, ", ")
}

func runPlan(root string) {
	_, order, err := loadOrder(root)
	if err != nil {
		fail(err)
	}

	for index, plugin := range order {
		fmt.Printf("%d. %s@%s\n", index+1, plugin.Manifest.Name, plugin.Manifest.Version)
	}
}

func loadOrder(root string) ([]*kernel.Plugin, []*kernel.Plugin, error) {
	plugins, err := loadPlugins(root)
	if err != nil {
		return nil, nil, err
	}
	order, err := kernel.PlanOrder(plugins, kernel.BuiltinCapabilities())
	return plugins, order, err
}

func runBoot(runtime, console, root string) {
	seedHome()
	_ = os.Setenv("XATION_HOME", homeDir())

	if runtime == "" {
		runtime = defaultRuntime()
	}

	if root == "" {
		root = defaultPluginsDir()
	}
	_ = os.Setenv("XATION_PLUGINS_DIR", root)

	plugins, order, err := loadOrder(root)
	if err != nil {
		fail(err)
	}

	if console == "" {
		console = defaultConsole(plugins)
	}

	// 控制台插件只有在真正接管终端时才独占屏幕；管道模式下仍要输出启动摘要，
	// 否则脚本与冒烟测试拿不到插件状态和退出信息。
	ownsTerminal := console != "" && stdoutIsTerminal()
	var logWriter io.Writer = os.Stderr
	if ownsTerminal {
		if file, err := openInteractiveLog(homeDir()); err == nil {
			defer file.Close()
			logWriter = file
		} else {
			fmt.Fprintf(os.Stderr, "无法打开插件日志：%v；下一步：检查数据目录是否可写\n", err)
		}
	}

	supervisor := kernel.NewSupervisor(kernel.DefaultLauncher(runtime), 10*time.Second, logWriter)
	supervisor.SetConsole(console)
	supervisor.SetPluginsRoot(root)
	supervisor.SetLoader(loadPluginDirectory)
	if raw := os.Getenv("XATION_IDLE_RETIRE_MS"); raw != "" {
		if ms, parseErr := strconv.ParseInt(raw, 10, 64); parseErr == nil && ms > 0 {
			supervisor.SetIdleTimeout(time.Duration(ms) * time.Millisecond)
		}
	}
	if err := supervisor.Boot(plugins); err != nil {
		supervisor.Shutdown()
		fail(err)
	}

	if !ownsTerminal {
		for _, plugin := range order {
			state := supervisor.StateOf(plugin.Manifest.Name)
			mark := "✗"
			if state == kernel.StateActive {
				mark = "✓"
			} else if state == kernel.StateStandby {
				mark = "○"
			}
			fmt.Printf("%s %s@%s（%s）\n", mark, plugin.Manifest.Name, plugin.Manifest.Version, state)
		}
	}

	if console != "" {
		supervisor.WaitConsole()
	}

	supervisor.Shutdown()
	if !ownsTerminal {
		fmt.Println("已全部退出")
	}
}

func stdoutIsTerminal() bool {
	info, err := os.Stdout.Stat()
	if err != nil {
		return false
	}
	return info.Mode()&os.ModeCharDevice != 0
}

func executableDir() string {
	executable, err := os.Executable()
	if err != nil {
		return "."
	}
	return filepath.Dir(executable)
}

func homeDir() string {
	if configured := os.Getenv("XATION_HOME"); configured != "" {
		return configured
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return filepath.Join(executableDir(), ".xation")
	}
	return filepath.Join(home, ".xation")
}

func openInteractiveLog(home string) (*os.File, error) {
	dir := filepath.Join(home, "logs")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	return os.OpenFile(filepath.Join(dir, "kernel.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
}

func seedHome() {
	template, home := filepath.Join(executableDir(), ".xation"), homeDir()
	// Nothing to seed when the template already is the data root.
	if seedMissing(template, home) {
		fmt.Fprintf(os.Stderr, "首次运行：已初始化 %s\n", home)
	}
}

// seedMissing copies only entries absent from home, so existing user data is
// never overwritten by an upgrade template.
func seedMissing(template, home string) bool {
	entries, err := os.ReadDir(template)
	if err != nil {
		return false
	}
	if err := os.MkdirAll(home, 0o755); err != nil {
		return false
	}

	seeded := false
	for _, entry := range entries {
		target := filepath.Join(home, entry.Name())
		if _, err := os.Stat(target); err == nil {
			continue
		}
		source := filepath.Join(template, entry.Name())
		if entry.IsDir() {
			if os.CopyFS(target, os.DirFS(source)) == nil {
				seeded = true
			}
		} else if data, readErr := os.ReadFile(source); readErr == nil && os.WriteFile(target, data, 0o644) == nil {
			seeded = true
		}
	}
	return seeded
}

func defaultRuntime() string {
	name := "node"
	if runtime.GOOS == "windows" {
		name = "node.exe"
	}

	candidate := filepath.Join(homeDir(), "runtime", name)
	if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
		return candidate
	}

	return "node"
}

func defaultPluginsDir() string {
	candidate := filepath.Join(homeDir(), "plugins")
	if info, err := os.Stat(candidate); err == nil && info.IsDir() {
		return candidate
	}
	return "plugins"
}

func defaultConsole(plugins []*kernel.Plugin) string {
	found := ""
	for _, plugin := range plugins {
		if _, ok := plugin.Manifest.Provides["channel"]; ok {
			if found != "" {
				return ""
			}
			found = plugin.Manifest.Name
		}
	}
	return found
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}
