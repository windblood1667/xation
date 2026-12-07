package main

import (
	"fmt"
	"os"
	"path/filepath"
)

func main() {
	if len(os.Args) < 3 || os.Args[1] != "plan" {
		fmt.Fprintln(os.Stderr, "用法：xation plan <插件目录>。下一步：传入一个包含插件子目录的路径。")
		os.Exit(2)
	}

	plugins, err := LoadPlugins(os.Args[2])
	if err != nil {
		fail(err)
	}

	order, err := PlanOrder(plugins)
	if err != nil {
		fail(err)
	}

	for index, plugin := range order {
		fmt.Printf("%d. %s@%s\n", index+1, plugin.Manifest.Name, plugin.Manifest.Version)
	}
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
