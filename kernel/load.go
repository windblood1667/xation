package kernel

import (
	"os"
	"path/filepath"
)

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
