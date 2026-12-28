package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"

	"github.com/Masterminds/semver/v3"

	kernel "xation/kernel"
)

var namePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]*$`)

func ParseManifest(data []byte) (*kernel.Manifest, error) {
	var manifest kernel.Manifest
	if err := json.Unmarshal(data, &manifest); err != nil {
		return nil, &kernel.ManifestError{Field: "(json)", Reason: err.Error()}
	}

	if !namePattern.MatchString(manifest.Name) {
		return nil, &kernel.ManifestError{
			Field:  "name",
			Reason: "必须是非空的小写标识，只能含小写字母、数字、点、下划线、连字符",
		}
	}

	if _, err := semver.StrictNewVersion(manifest.Version); err != nil {
		return nil, &kernel.ManifestError{Field: "version", Reason: "必须是完整的语义化版本，例如 1.0.0"}
	}

	for capability, version := range manifest.Provides {
		if _, err := semver.StrictNewVersion(version); err != nil {
			return nil, &kernel.ManifestError{
				Field:  "provides." + capability,
				Reason: "必须是完整的语义化版本，例如 1.0.0",
			}
		}
	}

	for field, constraints := range map[string]map[string]string{
		"requires":         manifest.Requires,
		"optionalRequires": manifest.OptionalRequires,
	} {
		for capability, constraint := range constraints {
			if _, err := semver.NewConstraint(constraint); err != nil {
				return nil, &kernel.ManifestError{
					Field:  field + "." + capability,
					Reason: "必须是合法的版本范围，例如 ^1.0.0",
				}
			}
			if field == "optionalRequires" {
				if _, both := manifest.Requires[capability]; both {
					return nil, &kernel.ManifestError{
						Field:  field + "." + capability,
						Reason: "同一个能力不能同时出现在 requires 和 optionalRequires",
					}
				}
			}
		}
	}

	if manifest.Startup != "" && manifest.Startup != "eager" {
		return nil, &kernel.ManifestError{Field: "startup", Reason: "只能为空或 eager"}
	}

	return &manifest, nil
}

func loadPluginDirectory(dir string) (*kernel.Plugin, error) {
	target := filepath.Join(dir, "manifest.json")
	data, err := os.ReadFile(target)
	if err != nil {
		return nil, fmt.Errorf("读取 %s 失败：%v。下一步：检查文件权限", target, err)
	}

	manifest, err := ParseManifest(data)
	if err != nil {
		return nil, fmt.Errorf("%s：%v", target, err)
	}

	return &kernel.Plugin{Dir: dir, Manifest: manifest}, nil
}

func loadPlugins(root string) ([]*kernel.Plugin, error) {
	manifests, err := filepath.Glob(filepath.Join(root, "*", "manifest.json"))
	if err != nil {
		return nil, err
	}
	if len(manifests) == 0 {
		return nil, fmt.Errorf("插件目录里没有找到任何 manifest.json。下一步：确认路径 %s 下有插件子目录", root)
	}

	plugins := make([]*kernel.Plugin, 0, len(manifests))
	for _, path := range manifests {
		plugin, err := loadPluginDirectory(filepath.Dir(path))
		if err != nil {
			return nil, err
		}
		plugins = append(plugins, plugin)
	}

	return plugins, nil
}
