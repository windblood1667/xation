package main

import (
	"reflect"
	"testing"

	kernel "xation/kernel"
)

func names(plugins []*kernel.Plugin) []string {
	out := make([]string, len(plugins))
	for index, plugin := range plugins {
		out[index] = plugin.Manifest.Name
	}
	return out
}

func TestLoadPluginsAndPlanFromDirectory(t *testing.T) {
	plugins, err := loadPlugins("../../testdata/plugins")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(plugins) != 3 {
		t.Fatalf("loaded %d plugins, want 3", len(plugins))
	}

	order, err := kernel.PlanOrder(plugins, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	want := []string{"channel-terminal", "model-fake", "loop-basic"}
	if !reflect.DeepEqual(names(order), want) {
		t.Fatalf("order = %v, want %v", names(order), want)
	}
}

func TestLoadPluginsRejectsEmptyDirectory(t *testing.T) {
	if _, err := loadPlugins("../../testdata/empty"); err == nil {
		t.Fatal("expected an error for an empty plugin directory")
	}
}
