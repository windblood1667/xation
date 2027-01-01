package main

import (
	"strings"
	"testing"
)

func mustContain(t *testing.T, err error, want string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected an error containing %q, got nil", want)
	}
	if !strings.Contains(err.Error(), want) {
		t.Fatalf("error %q does not contain %q", err.Error(), want)
	}
}

func TestParseManifestRejectsMissingName(t *testing.T) {
	_, err := ParseManifest([]byte(`{"version":"1.0.0"}`))
	mustContain(t, err, "name")
}

func TestParseManifestRejectsNameWithSpace(t *testing.T) {
	_, err := ParseManifest([]byte(`{"name":"a b","version":"1.0.0"}`))
	mustContain(t, err, "name")
}

func TestParseManifestRejectsLooseVersion(t *testing.T) {
	_, err := ParseManifest([]byte(`{"name":"a","version":"1.0"}`))
	mustContain(t, err, "version")
}

func TestParseManifestRejectsBadRange(t *testing.T) {
	_, err := ParseManifest([]byte(`{"name":"a","version":"1.0.0","requires":{"x":"not a range"}}`))
	mustContain(t, err, "requires.x")
}

func TestParseManifestRejectsBadOptionalRange(t *testing.T) {
	_, err := ParseManifest([]byte(`{"name":"a","version":"1.0.0","optionalRequires":{"x":"not a range"}}`))
	mustContain(t, err, "optionalRequires.x")
}

func TestParseManifestRejectsPluginInBothRequiresAndOptional(t *testing.T) {
	_, err := ParseManifest([]byte(`{
		"name":"a",
		"version":"1.0.0",
		"requires":{"x":"^1.0.0"},
		"optionalRequires":{"x":"^1.0.0"}
	}`))
	mustContain(t, err, "optionalRequires.x")
}

func TestParseManifestAcceptsValidManifest(t *testing.T) {
	manifest, err := ParseManifest([]byte(`{
		"name": "plugin-a",
		"version": "1.0.0",
		"console": true,
		"requires": {"channel": "^1.0.0"},
		"optionalRequires": {"session-tree": "^1.0.0"}
	}`))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if manifest.Name != "plugin-a" || !manifest.Console {
		t.Fatalf("unexpected manifest: %+v", manifest)
	}
	if manifest.OptionalRequires["session-tree"] != "^1.0.0" {
		t.Fatalf("optional requirement missing: %+v", manifest)
	}
}
