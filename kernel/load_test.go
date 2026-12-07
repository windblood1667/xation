package main

import (
	"reflect"
	"testing"
)

func TestLoadPluginsAndPlanFromDirectory(t *testing.T) {
	plugins, err := LoadPlugins("testdata/plugins")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(plugins) != 3 {
		t.Fatalf("loaded %d plugins, want 3", len(plugins))
	}

	order, err := PlanOrder(plugins, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	want := []string{"channel-terminal", "model-fake", "loop-basic"}
	if !reflect.DeepEqual(names(order), want) {
		t.Fatalf("order = %v, want %v", names(order), want)
	}
}

func TestLoadPluginsRejectsEmptyDirectory(t *testing.T) {
	if _, err := LoadPlugins("testdata/empty"); err == nil {
		t.Fatal("expected an error for an empty plugin directory")
	}
}
