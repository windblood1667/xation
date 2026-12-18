package kernel

import (
	"reflect"
	"strings"
	"testing"
)

func plugin(name string, provides, requires map[string]string) *Plugin {
	return &Plugin{
		Dir: "/plugins/" + name,
		Manifest: &Manifest{
			Name:     name,
			Version:  "1.0.0",
			Provides: provides,
			Requires: requires,
		},
	}
}

func pluginWithOptional(
	name string,
	provides, requires, optionalRequires map[string]string,
) *Plugin {
	return &Plugin{
		Dir: "/plugins/" + name,
		Manifest: &Manifest{
			Name:             name,
			Version:          "1.0.0",
			Provides:         provides,
			Requires:         requires,
			OptionalRequires: optionalRequires,
		},
	}
}

func names(plugins []*Plugin) []string {
	out := make([]string, len(plugins))
	for i, p := range plugins {
		out[i] = p.Manifest.Name
	}
	return out
}

func TestPlanOrderFollowsDependenciesAndInputOrder(t *testing.T) {
	loop := plugin("loop", nil, map[string]string{"chat-model": "^1.0.0", "channel": "^1.0.0"})
	model := plugin("model", map[string]string{"chat-model": "1.0.0"}, nil)
	channel := plugin("channel", map[string]string{"channel": "1.0.0"}, nil)

	order, err := PlanOrder([]*Plugin{loop, model, channel}, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	want := []string{"model", "channel", "loop"}
	if !reflect.DeepEqual(names(order), want) {
		t.Fatalf("order = %v, want %v", names(order), want)
	}
}

func TestPlanOrderRejectsMissingProvider(t *testing.T) {
	loop := plugin("loop", nil, map[string]string{"chat-model": "^1.0.0"})

	_, err := PlanOrder([]*Plugin{loop}, nil)
	mustContain(t, err, "chat-model")
}

func TestPlanOrderRejectsDuplicateProvider(t *testing.T) {
	first := plugin("first", map[string]string{"a": "1.0.0"}, nil)
	second := plugin("second", map[string]string{"a": "1.0.0"}, nil)

	_, err := PlanOrder([]*Plugin{first, second}, nil)
	mustContain(t, err, "a")
}

func TestPlanOrderRejectsSelfDependency(t *testing.T) {
	selfish := plugin("selfish", map[string]string{"a": "1.0.0"}, map[string]string{"a": "^1.0.0"})

	_, err := PlanOrder([]*Plugin{selfish}, nil)
	mustContain(t, err, "a")
}

func TestPlanOrderRejectsUnsatisifedRange(t *testing.T) {
	model := plugin("model", map[string]string{"chat-model": "1.0.0"}, nil)
	loop := plugin("loop", nil, map[string]string{"chat-model": "^2.0.0"})

	_, err := PlanOrder([]*Plugin{model, loop}, nil)
	mustContain(t, err, "^2.0.0")
}

func TestPlanOrderRejectsCycleAndNamesBoth(t *testing.T) {
	a := plugin("a", map[string]string{"a-cap": "1.0.0"}, map[string]string{"b-cap": "^1.0.0"})
	b := plugin("b", map[string]string{"b-cap": "1.0.0"}, map[string]string{"a-cap": "^1.0.0"})

	_, err := PlanOrder([]*Plugin{a, b}, nil)
	mustContain(t, err, "a")
	mustContain(t, err, "b")
}

func TestPlanOrderErrorMentionsNextStep(t *testing.T) {
	_, err := PlanOrder([]*Plugin{plugin("loop", nil, map[string]string{"chat-model": "^1.0.0"})}, nil)
	if err == nil || !strings.Contains(err.Error(), "下一步") {
		t.Fatalf("error must tell the user what to do next, got %v", err)
	}
}

func TestPlanOrderRejectsPluginProvidingBuiltin(t *testing.T) {
	builtin := plugin("host", map[string]string{"host": "1.0.0"}, nil)

	_, err := PlanOrder([]*Plugin{builtin}, builtinCapabilities())
	mustContain(t, err, "内核自带")
}

func TestPlanOrderUsesBuiltinForRequirements(t *testing.T) {
	consumer := plugin("consumer", nil, map[string]string{"host": "^1.0.0"})

	order, err := PlanOrder([]*Plugin{consumer}, builtinCapabilities())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(order) != 1 {
		t.Fatalf("order = %v", names(order))
	}
}

func TestPlanOrderSkipsMissingOptionalProvider(t *testing.T) {
	router := pluginWithOptional(
		"router",
		map[string]string{"session": "1.0.0"},
		nil,
		map[string]string{"session-tree": "^1.0.0"},
	)

	order, err := PlanOrder([]*Plugin{router}, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !reflect.DeepEqual(names(order), []string{"router"}) {
		t.Fatalf("order = %v", names(order))
	}
}

func TestPlanOrderOrdersPresentOptionalProviderFirst(t *testing.T) {
	tree := plugin("tree", map[string]string{"session-tree": "1.0.0"}, nil)
	router := pluginWithOptional(
		"router",
		map[string]string{"session": "1.0.0"},
		nil,
		map[string]string{"session-tree": "^1.0.0"},
	)

	order, err := PlanOrder([]*Plugin{router, tree}, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !reflect.DeepEqual(names(order), []string{"tree", "router"}) {
		t.Fatalf("order = %v", names(order))
	}
}

func TestPlanOrderRejectsMismatchedOptionalVersion(t *testing.T) {
	tree := plugin("tree", map[string]string{"session-tree": "1.0.0"}, nil)
	router := pluginWithOptional(
		"router",
		map[string]string{"session": "1.0.0"},
		nil,
		map[string]string{"session-tree": "^2.0.0"},
	)

	_, err := PlanOrder([]*Plugin{router, tree}, nil)
	mustContain(t, err, "^2.0.0")
}

func TestPlanOrderRejectsOptionalSelfDependency(t *testing.T) {
	selfish := pluginWithOptional(
		"selfish",
		map[string]string{"session": "1.0.0"},
		nil,
		map[string]string{"session": "^1.0.0"},
	)

	_, err := PlanOrder([]*Plugin{selfish}, nil)
	mustContain(t, err, "session")
}
func TestPlanOrderMalformedVersions(t *testing.T) {
	for _, tc := range [][2]string{{"invalid", "1.0.0"}, {"^1.0.0", "invalid"}} {
		p := plugin("consumer", nil, map[string]string{"a": tc[0]})
		_, err := PlanOrder([]*Plugin{p}, map[string]string{"a": tc[1]})
		mustContain(t, err, "版本")
	}
}

func TestBootWavesKeepDependenciesOrderedAndGroupIndependentPlugins(t *testing.T) {
	provider := plugin("provider", map[string]string{"a": "1.0.0"}, nil)
	optional := plugin("optional", map[string]string{"b": "1.0.0"}, nil)
	consumer := pluginWithOptional(
		"consumer",
		nil,
		map[string]string{"a": "^1.0.0"},
		map[string]string{"b": "^1.0.0"},
	)
	independent := plugin("independent", nil, nil)
	order, err := PlanOrder([]*Plugin{consumer, independent, optional, provider}, nil)
	if err != nil {
		t.Fatalf("plan plugins: %v", err)
	}

	got := bootWaves(order)
	if len(got) != 2 {
		t.Fatalf("boot wave count = %d, want 2: %v", len(got), got)
	}
	if want := []string{"independent", "optional", "provider"}; !reflect.DeepEqual(names(got[0]), want) {
		t.Fatalf("first boot wave = %v, want %v", names(got[0]), want)
	}
	if want := []string{"consumer"}; !reflect.DeepEqual(names(got[1]), want) {
		t.Fatalf("second boot wave = %v, want %v", names(got[1]), want)
	}
}
