package main

import (
	"os"
	"path/filepath"
	"testing"
)

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", filepath.Dir(path), err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

func TestSeedMissingFillsMissingEntriesWithoutOverwriting(t *testing.T) {
	template := t.TempDir()
	home := t.TempDir()

	writeFile(t, filepath.Join(template, "config.json"), "template-config")
	writeFile(t, filepath.Join(template, "plugins", "demo", "manifest.json"), `{"name":"demo"}`)
	writeFile(t, filepath.Join(home, "config.json"), "user-config")

	if !seedMissing(template, home) {
		t.Fatal("expected seeding to report changes")
	}

	data, err := os.ReadFile(filepath.Join(home, "config.json"))
	if err != nil {
		t.Fatalf("read config: %v", err)
	}
	if string(data) != "user-config" {
		t.Fatalf("existing config was overwritten: %q", data)
	}

	manifest, err := os.ReadFile(filepath.Join(home, "plugins", "demo", "manifest.json"))
	if err != nil {
		t.Fatalf("missing plugin manifest after seed: %v", err)
	}
	if string(manifest) != `{"name":"demo"}` {
		t.Fatalf("unexpected manifest content: %q", manifest)
	}
}

func TestSeedMissingIsQuietWhenEverythingExists(t *testing.T) {
	template := t.TempDir()
	home := t.TempDir()

	writeFile(t, filepath.Join(template, "version"), "0.0.1")
	writeFile(t, filepath.Join(home, "version"), "0.0.1")

	if seedMissing(template, home) {
		t.Fatal("expected no changes when home already has every entry")
	}
	if seedMissing(filepath.Join(template, "absent"), home) {
		t.Fatal("expected no changes when template is missing")
	}
}
