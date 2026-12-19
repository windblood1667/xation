package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOpenInteractiveLogCreatesAndAppends(t *testing.T) {
	home := t.TempDir()

	first, err := openInteractiveLog(home)
	if err != nil {
		t.Fatalf("open first log: %v", err)
	}
	if _, err := first.WriteString("first\n"); err != nil {
		t.Fatalf("write first log: %v", err)
	}
	if err := first.Close(); err != nil {
		t.Fatalf("close first log: %v", err)
	}

	second, err := openInteractiveLog(home)
	if err != nil {
		t.Fatalf("open second log: %v", err)
	}
	if _, err := second.WriteString("second\n"); err != nil {
		t.Fatalf("write second log: %v", err)
	}
	if err := second.Close(); err != nil {
		t.Fatalf("close second log: %v", err)
	}

	data, err := os.ReadFile(filepath.Join(home, "logs", "kernel.log"))
	if err != nil {
		t.Fatalf("read log: %v", err)
	}
	if string(data) != "first\nsecond\n" {
		t.Fatalf("log content = %q, want %q", string(data), "first\nsecond\n")
	}
}
