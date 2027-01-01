package kernel

import (
	"reflect"
	"strings"
	"testing"
)

func plugin(name string, requires map[string]string) *Plugin {
	return &Plugin{
		Dir: "/plugins/" + name,
		Manifest: &Manifest{
			Name:     name,
			Version:  "1.0.0",
			Requires: requires,
		},
	}
}

func pluginWithOptional(
	name string,
	requires, optionalRequires map[string]string,
) *Plugin {
	return &Plugin{
		Dir: "/plugins/" + name,
		Manifest: &Manifest{
			Name:             name,
			Version:          "1.0.0",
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
	loop := plugin("loop", map[string]string{"model": "^1.0.0", "channel": "^1.0.0"})
	model := plugin("model", nil)
	channel := plugin("channel", nil)

	order, err := PlanOrder([]*Plugin{loop, model, channel}, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	want := []string{"model", "channel", "loop"}
	if !reflect.DeepEqual(names(order), want) {
		t.Fatalf("order = %v, want %v", names(order), want)
	}
}

func TestPlanOrderRejectsMissingDependency(t *testing.T) {
	loop := plugin("loop", map[string]string{"model": "^1.0.0"})

	_, err := PlanOrder([]*Plugin{loop}, nil)
	mustContain(t, err, "model")
}

func TestPlanOrderRejectsDuplicatePluginName(t *testing.T) {
	first := plugin("dup", nil)
	second := plugin("dup", nil)

	_, err := PlanOrder([]*Plugin{first, second}, nil)
	mustContain(t, err, "dup")
}

func TestPlanOrderRejectsSelfDependency(t *testing.T) {
	selfish := plugin("selfish", map[string]string{"selfish": "^1.0.0"})

	_, err := PlanOrder([]*Plugin{selfish}, nil)
	mustContain(t, err, "selfish")
}

func TestPlanOrderRejectsUnsatisfiedRange(t *testing.T) {
	model := plugin("model", nil)
	loop := plugin("loop", map[string]string{"model": "^2.0.0"})

	_, err := PlanOrder([]*Plugin{model, loop}, nil)
	mustContain(t, err, "^2.0.0")
}

func TestPlanOrderRejectsCycleAndNamesBoth(t *testing.T) {
	a := plugin("a", map[string]string{"b": "^1.0.0"})
	b := plugin("b", map[string]string{"a": "^1.0.0"})

	_, err := PlanOrder([]*Plugin{a, b}, nil)
	mustContain(t, err, "a")
	mustContain(t, err, "b")
}

func TestPlanOrderErrorHasNoNextStepSuffix(t *testing.T) {
	_, err := PlanOrder([]*Plugin{plugin("loop", map[string]string{"model": "^1.0.0"})}, nil)
	mustContain(t, err, "loop")
	mustContain(t, err, "model")
	if strings.Contains(err.Error(), "下一步") {
		t.Fatalf("error should not append next-step suffix, got %v", err)
	}
}

func TestPlanOrderRejectsPluginNamedLikeBuiltin(t *testing.T) {
	builtin := plugin("host", nil)

	_, err := PlanOrder([]*Plugin{builtin}, builtinServices())
	mustContain(t, err, "内核自带")
}

func TestPlanOrderRejectsInvalidPluginVersion(t *testing.T) {
	bad := plugin("bad", nil)
	bad.Manifest.Version = "latest"

	_, err := PlanOrder([]*Plugin{bad}, nil)
	mustContain(t, err, "version")
}

func TestPlanOrderUsesBuiltinForRequirements(t *testing.T) {
	consumer := plugin("consumer", map[string]string{"host": "^1.0.0"})

	order, err := PlanOrder([]*Plugin{consumer}, builtinServices())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(order) != 1 {
		t.Fatalf("order = %v", names(order))
	}
}

func TestPlanOrderSkipsMissingOptionalDependency(t *testing.T) {
	router := pluginWithOptional("router", nil, map[string]string{"tree": "^1.0.0"})

	order, err := PlanOrder([]*Plugin{router}, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !reflect.DeepEqual(names(order), []string{"router"}) {
		t.Fatalf("order = %v", names(order))
	}
}

func TestPlanOrderOrdersPresentOptionalDependencyFirst(t *testing.T) {
	tree := plugin("tree", nil)
	router := pluginWithOptional("router", nil, map[string]string{"tree": "^1.0.0"})

	order, err := PlanOrder([]*Plugin{router, tree}, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !reflect.DeepEqual(names(order), []string{"tree", "router"}) {
		t.Fatalf("order = %v", names(order))
	}
}

func TestPlanOrderRejectsMismatchedOptionalVersion(t *testing.T) {
	tree := plugin("tree", nil)
	router := pluginWithOptional("router", nil, map[string]string{"tree": "^2.0.0"})

	_, err := PlanOrder([]*Plugin{router, tree}, nil)
	mustContain(t, err, "^2.0.0")
}

func TestPlanOrderRejectsOptionalSelfDependency(t *testing.T) {
	selfish := pluginWithOptional("selfish", nil, map[string]string{"selfish": "^1.0.0"})

	_, err := PlanOrder([]*Plugin{selfish}, nil)
	mustContain(t, err, "selfish")
}

func TestPlanOrderMalformedVersions(t *testing.T) {
	for _, tc := range [][2]string{{"invalid", "1.0.0"}, {"^1.0.0", "invalid"}} {
		p := plugin("consumer", map[string]string{"a": tc[0]})
		_, err := PlanOrder([]*Plugin{p}, map[string]string{"a": tc[1]})
		mustContain(t, err, "版本")
	}
}

func TestBootWavesKeepDependenciesOrderedAndGroupIndependentPlugins(t *testing.T) {
	provider := plugin("provider", nil)
	optional := plugin("optional", nil)
	consumer := pluginWithOptional(
		"consumer",
		map[string]string{"provider": "^1.0.0"},
		map[string]string{"optional": "^1.0.0"},
	)
	independent := plugin("independent", nil)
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

func TestPlanBootWavesStartsConsoleLast(t *testing.T) {
	a := plugin("a", nil)
	b := plugin("b", map[string]string{"a": "^1.0.0"})
	console := plugin("console", map[string]string{"a": "^1.0.0"})
	console.Manifest.Console = true

	order, err := PlanOrder([]*Plugin{console, b, a}, nil)
	if err != nil {
		t.Fatalf("plan: %v", err)
	}
	waves := planBootWaves(order, "console")
	if len(waves) != 3 {
		t.Fatalf("waves = %d, want 3", len(waves))
	}
	if want := []string{"console"}; !reflect.DeepEqual(names(waves[2]), want) {
		t.Fatalf("final wave = %v, want %v", names(waves[2]), want)
	}
}
