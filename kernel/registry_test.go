package kernel

import "testing"

func TestRegistryProvideAndConsume(t *testing.T) {
	registry := NewRegistry()

	if _, err := registry.Provide("chat-model", "1.0.0", "the-model"); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	got, err := registry.Consume("chat-model", "^1.0.0")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != "the-model" {
		t.Fatalf("got %v, want the-model", got)
	}
}

func TestRegistryRejectsDuplicateProvide(t *testing.T) {
	registry := NewRegistry()
	if _, err := registry.Provide("a", "1.0.0", 1); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	_, err := registry.Provide("a", "1.0.0", 2)
	mustContain(t, err, "a")
}

func TestRegistryRejectsUnsatisifedRange(t *testing.T) {
	registry := NewRegistry()
	if _, err := registry.Provide("a", "1.0.0", 1); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	_, err := registry.Consume("a", "^2.0.0")
	mustContain(t, err, "^2.0.0")
}

func TestRegistryRevokeRemovesCapability(t *testing.T) {
	registry := NewRegistry()
	revoke, err := registry.Provide("a", "1.0.0", 1)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	revoke()

	_, err = registry.Consume("a", "")
	mustContain(t, err, "a")
}

func TestRegistryMissingCapabilityNamesIt(t *testing.T) {
	registry := NewRegistry()

	_, err := registry.Consume("chat-model", "")
	mustContain(t, err, "chat-model")
}
