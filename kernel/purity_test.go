package kernel

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// 内核不该认识的领域词。message 和 token 不在此列：
// 前者是分帧术语，后者是一次性凭据，都不是模型语义。
var bannedWords = []string{"llm", "prompt", "session", "openai", "anthropic", "chat", "completion"}

func kernelSources(t *testing.T) []string {
	t.Helper()

	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatalf("glob: %v", err)
	}

	sources := make([]string, 0, len(files))
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		sources = append(sources, file)
	}

	return sources
}

func TestKernelHasNoDomainWords(t *testing.T) {
	for _, file := range kernelSources(t) {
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
	total := 0

	for _, file := range kernelSources(t) {
		data, err := os.ReadFile(file)
		if err != nil {
			t.Fatalf("read %s: %v", file, err)
		}
		total += codeLines(string(data))
	}

	t.Logf("内核正文 %d 行（软目标 600，硬上限 1200）", total)

	if total > 1200 {
		t.Fatalf("内核膨胀到 %d 行。下一步：先做减法，能变成插件的移出去", total)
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
