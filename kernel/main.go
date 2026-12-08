package main

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"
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
	plugins, err := LoadPlugins(root)
	if err != nil {
		fail(err)
	}

	order, err := PlanOrder(plugins, builtinCapabilities())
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
	names := make([]string, 0, len(capabilities))
	for name := range capabilities {
		names = append(names, name)
	}
	sort.Strings(names)

	parts := make([]string, 0, len(names))
	for _, name := range names {
		parts = append(parts, name+"@"+capabilities[name])
	}
	return strings.Join(parts, ", ")
}

func runPlan(root string) {
	plugins, err := LoadPlugins(root)
	if err != nil {
		fail(err)
	}

	order, err := PlanOrder(plugins, builtinCapabilities())
	if err != nil {
		fail(err)
	}

	for index, plugin := range order {
		fmt.Printf("%d. %s@%s\n", index+1, plugin.Manifest.Name, plugin.Manifest.Version)
	}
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

	plugins, err := LoadPlugins(root)
	if err != nil {
		fail(err)
	}

	order, err := PlanOrder(plugins, builtinCapabilities())
	if err != nil {
		fail(err)
	}

	if console == "" {
		console = defaultConsole(plugins)
	}

	supervisor := NewSupervisor(DefaultLauncher(runtime), 5*time.Second, os.Stderr)
	supervisor.SetConsole(console)
	if err := supervisor.Boot(plugins); err != nil {
		supervisor.Shutdown()
		fail(err)
	}

	// 控制台插件只有在真正接管终端时才独占屏幕；管道模式下仍要输出启动摘要，
	// 否则脚本与冒烟测试拿不到插件状态和退出信息。
	ownsTerminal := console != "" && stdoutIsTerminal()

	if !ownsTerminal {
		for _, plugin := range order {
			state := supervisor.StateOf(plugin.Manifest.Name)
			mark := "✗"
			if state == StateActive {
				mark = "✓"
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

func seedHome() {
	if os.Getenv("XATION_HOME") != "" {
		return
	}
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
		var copyErr error
		if entry.IsDir() {
			copyErr = os.CopyFS(target, os.DirFS(source))
		} else if data, readErr := os.ReadFile(source); readErr != nil {
			copyErr = readErr
		} else {
			copyErr = os.WriteFile(target, data, 0o644)
		}
		if copyErr == nil {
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

func defaultConsole(plugins []*Plugin) string {
	found := ""
	for _, plugin := range plugins {
		if _, provides := plugin.Manifest.Provides["channel"]; !provides {
			continue
		}
		if found != "" {
			return ""
		}
		found = plugin.Manifest.Name
	}
	return found
}

func LoadPlugins(root string) ([]*Plugin, error) {
	manifests, err := filepath.Glob(filepath.Join(root, "*", "manifest.json"))
	if err != nil {
		return nil, err
	}
	if len(manifests) == 0 {
		return nil, fmt.Errorf("插件目录里没有找到任何 manifest.json。下一步：确认路径 %s 下有插件子目录", root)
	}

	plugins := make([]*Plugin, 0, len(manifests))
	for _, path := range manifests {
		data, err := os.ReadFile(path)
		if err != nil {
			return nil, fmt.Errorf("读取 %s 失败：%v。下一步：检查文件权限", path, err)
		}

		manifest, err := ParseManifest(data)
		if err != nil {
			return nil, fmt.Errorf("%s：%v", path, err)
		}

		plugins = append(plugins, &Plugin{Dir: filepath.Dir(path), Manifest: manifest})
	}

	return plugins, nil
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}
