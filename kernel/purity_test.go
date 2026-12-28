package kernel

import (
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// 内核不该认识的领域词。message 和 token 不在此列：
// 前者是分帧术语，后者是一次性凭据，都不是模型语义。
var bannedWords = []string{"llm", "prompt", "session", "openai", "anthropic", "chat", "completion"}

const (
	maxPackageLines = 550
	maxTotalLines   = 1550
)

func kernelGoFiles(t *testing.T, includeCmd bool) []string {
	t.Helper()

	var sources []string
	err := filepath.WalkDir(".", func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			name := entry.Name()
			if name == ".git" || name == "testdata" {
				return filepath.SkipDir
			}
			if !includeCmd && name == "cmd" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		sources = append(sources, path)
		return nil
	})
	if err != nil {
		t.Fatalf("walk kernel: %v", err)
	}

	sort.Strings(sources)
	return sources
}

func TestKernelHasNoDomainWords(t *testing.T) {
	for _, file := range kernelGoFiles(t, true) {
		data, err := os.ReadFile(file)
		if err != nil {
			t.Fatalf("read %s: %v", file, err)
		}

		lower := strings.ToLower(string(data))
		for _, word := range bannedWords {
			if strings.Contains(lower, word) {
				t.Errorf("%s 出现领域词 %q。下一步：把这段逻辑移到插件，内核只认名字和消息", file, word)
			}
		}
	}
}

func TestKernelDependsOnStdlibPlusOneVersionLibrary(t *testing.T) {
	data, err := os.ReadFile("go.mod")
	if err != nil {
		t.Fatalf("read go.mod: %v", err)
	}

	for _, line := range strings.Split(string(data), "\n") {
		trimmed := strings.TrimSpace(line)
		if !strings.Contains(trimmed, "/") || strings.HasPrefix(trimmed, "module") {
			continue
		}
		if strings.Contains(trimmed, "Masterminds/semver") {
			continue
		}
		t.Errorf("内核引入了额外依赖：%s。下一步：去掉它，或者先在 AGENTS.md 登记理由", trimmed)
	}
}

func TestKernelStaysSmallEnough(t *testing.T) {
	perPackage := make(map[string]int)
	total := 0

	for _, file := range kernelGoFiles(t, false) {
		data, err := os.ReadFile(file)
		if err != nil {
			t.Fatalf("read %s: %v", file, err)
		}
		lines := codeLines(string(data))
		pkg := filepath.Dir(file)
		perPackage[pkg] += lines
		total += lines
	}

	pkgs := make([]string, 0, len(perPackage))
	for pkg := range perPackage {
		pkgs = append(pkgs, pkg)
	}
	sort.Strings(pkgs)

	for _, pkg := range pkgs {
		count := perPackage[pkg]
		t.Logf("内核模块 %s：%d 行（上限 %d）", pkg, count, maxPackageLines)
		if count > maxPackageLines {
			t.Errorf("内核模块 %s 膨胀到 %d 行（上限 %d）。下一步：继续按职责拆分或做减法", pkg, count, maxPackageLines)
		}
	}

	t.Logf("内核合计 %d 行（总上限 %d）", total, maxTotalLines)
	if total > maxTotalLines {
		t.Fatalf("内核合计膨胀到 %d 行（总上限 %d）。下一步：先做减法，能变成插件的移出去", total, maxTotalLines)
	}
}

func codeLines(source string) int {
	count := 0
	insideBlock := false

	for _, line := range strings.Split(source, "\n") {
		trimmed := strings.TrimSpace(line)

		if insideBlock {
			if index := strings.Index(trimmed, "*/"); index >= 0 {
				insideBlock = false
				trimmed = strings.TrimSpace(trimmed[index+2:])
			} else {
				continue
			}
		}

		if strings.HasPrefix(trimmed, "/*") {
			if strings.Contains(trimmed, "*/") {
				trimmed = strings.TrimSpace(trimmed[strings.Index(trimmed, "*/")+2:])
			} else {
				insideBlock = true
				continue
			}
		}

		if trimmed == "" || strings.HasPrefix(trimmed, "//") {
			continue
		}

		count++
	}

	return count
}
