package lifecycle

import (
	"context"
	"sort"
	"sync"
	"time"

	"xation/kernel/internal/graph"
	"xation/kernel/internal/proc"
	"xation/kernel/internal/wire"
)

const DefaultIdleTimeout = 3 * time.Minute

type Standby struct{ Plugin *wire.Plugin }

func statusFrom(m *wire.Manifest, state wire.PluginState, reason string) wire.PluginStatus {
	return wire.PluginStatus{Name: m.Name, Version: m.Version, State: state, Provides: m.Provides, Requires: m.Requires, Reason: reason}
}

func (s *Standby) Status() wire.PluginStatus {
	return statusFrom(s.Plugin.Manifest, wire.StateStandby, "")
}
func StatusOf(p *proc.Process) wire.PluginStatus { return statusFrom(p.Manifest, p.State, p.Reason) }

func Classify(order []*wire.Plugin, console string) (eager, standby []*wire.Plugin) {
	providers := make(map[string]string, len(order))
	consumers := make(map[string]int, len(order))
	for _, p := range order {
		for c := range p.Manifest.Provides {
			providers[c] = p.Manifest.Name
		}
	}
	for _, p := range order {
		for _, deps := range []map[string]string{p.Manifest.Requires, p.Manifest.OptionalRequires} {
			for c := range deps {
				if owner, ok := providers[c]; ok && owner != p.Manifest.Name {
					consumers[owner]++
				}
			}
		}
	}
	for _, p := range order {
		if m := p.Manifest; m.Name == console || m.Startup == "eager" || consumers[m.Name] == 0 {
			eager = append(eager, p)
		} else {
			standby = append(standby, p)
		}
	}
	return eager, standby
}

type flight struct {
	done chan struct{}
	proc *proc.Process
	err  error
}

// State holds standby entries, singleflight wake coalescing, and idle-retirement
// timestamps. Callers guard Standby map mutations with the supervisor mutex.
type State struct {
	Lazy        bool
	IdleTimeout time.Duration
	Standby     map[string]*Standby
	mu          sync.Mutex
	calls       map[string]*flight
	last        map[string]time.Time
}

func NewState() *State {
	return &State{IdleTimeout: DefaultIdleTimeout, Standby: map[string]*Standby{}, calls: map[string]*flight{}, last: map[string]time.Time{}}
}

func (st *State) IdleRetireMs(mu *sync.Mutex, m *wire.Manifest) int64 {
	mu.Lock()
	timeout := st.IdleTimeout
	mu.Unlock()
	if !m.IdleRetire || timeout <= 0 {
		return 0
	}
	return timeout.Milliseconds()
}

func (st *State) PrepareBoot(mu *sync.Mutex, reg *graph.Registry, order []*wire.Plugin, console string, lazy bool) ([]*wire.Plugin, error) {
	if !lazy {
		return order, nil
	}
	eager, standby := Classify(order, console)
	mu.Lock()
	defer mu.Unlock()
	for _, p := range standby {
		entry := &Standby{Plugin: p}
		if err := reg.Replace(nil, nil, entry, p.Manifest.Provides); err != nil {
			return nil, err
		}
		st.Standby[p.Manifest.Name] = entry
	}
	return eager, nil
}

func (st *State) Wake(mu *sync.Mutex, active map[string]*proc.Process, ctx context.Context, ops *sync.WaitGroup, p *wire.Plugin, activate func(*wire.Plugin) error) (*proc.Process, error) {
	name := p.Manifest.Name
	st.mu.Lock()
	if existing, ok := st.calls[name]; ok {
		st.mu.Unlock()
		<-existing.done
		return existing.proc, existing.err
	}
	call := &flight{done: make(chan struct{})}
	st.calls[name] = call
	st.mu.Unlock()
	defer func() {
		close(call.done)
		st.mu.Lock()
		delete(st.calls, name)
		st.mu.Unlock()
	}()
	mu.Lock()
	if cur := active[name]; cur != nil && cur.State == wire.StateActive {
		mu.Unlock()
		call.proc = cur
		return cur, nil
	}
	if call.err = ctx.Err(); call.err != nil {
		mu.Unlock()
		return nil, call.err
	}
	ops.Add(1)
	mu.Unlock()
	defer ops.Done()
	if call.err = activate(p); call.err != nil {
		return nil, call.err
	}
	mu.Lock()
	call.proc = active[name]
	mu.Unlock()
	return call.proc, nil
}

func (st *State) Forget(name string) { st.mu.Lock(); delete(st.last, name); st.mu.Unlock() }

func (st *State) touch(name string) { st.mu.Lock(); st.last[name] = time.Now(); st.mu.Unlock() }

func (st *State) canRetire(p *proc.Process, booting bool) bool {
	if booting || !p.Manifest.IdleRetire || p.State != wire.StateActive || st.IdleTimeout <= 0 {
		return false
	}
	st.mu.Lock()
	last, ok := st.last[p.Manifest.Name]
	st.mu.Unlock()
	return !ok || time.Since(last) >= min(st.IdleTimeout/2, 500*time.Millisecond)
}

func (st *State) ClearStandby(reg *graph.Registry) {
	for _, entry := range st.Standby {
		st.RemoveStandby(reg, entry)
	}
}

func (st *State) ReplaceStandby(reg *graph.Registry, old *Standby, next *wire.Plugin) wire.PluginStatus {
	entry := &Standby{Plugin: next}
	_ = reg.Replace(old, old.Plugin.Manifest.Provides, entry, next.Manifest.Provides)
	st.Standby[next.Manifest.Name] = entry
	return entry.Status()
}

func (st *State) RemoveStandby(reg *graph.Registry, entry *Standby) {
	_ = reg.Replace(entry, entry.Plugin.Manifest.Provides, nil, nil)
	delete(st.Standby, entry.Plugin.Manifest.Name)
	st.Forget(entry.Plugin.Manifest.Name)
}

func (st *State) Resolve(mu *sync.Mutex, reg *graph.Registry, active map[string]*proc.Process, caller *proc.Process, name string, allowPending bool, wake func(*wire.Plugin) (*proc.Process, error)) (wire.Binding, bool) {
	mu.Lock()
	m := caller.Manifest
	constraint, ok := m.Requires[name]
	if !ok {
		constraint, ok = m.OptionalRequires[name]
	}
	if !ok || (!allowPending && (active[m.Name] != caller || caller.State != wire.StateActive)) {
		mu.Unlock()
		return wire.Binding{}, false
	}
	raw, err := reg.Consume(name, constraint)
	if err != nil {
		mu.Unlock()
		return wire.Binding{}, false
	}
	if entry, standby := raw.(*Standby); standby {
		mu.Unlock()
		woken, wakeErr := wake(entry.Plugin)
		if wakeErr != nil || woken == nil || woken.Listen == "" {
			return wire.Binding{}, false
		}
		st.touch(entry.Plugin.Manifest.Name)
		return wire.Binding{Address: woken.Listen, Token: woken.Token}, true
	}
	if p, isProc := raw.(*proc.Process); isProc {
		st.touch(p.Manifest.Name)
	}
	mu.Unlock()
	if provider, ok := raw.(proc.Endpoint); ok {
		if addr, tok, valid := provider.Binding(); valid && addr != "" {
			return wire.Binding{Address: addr, Token: tok}, true
		}
	}
	return wire.Binding{}, false
}

func (st *State) Retire(mu *sync.Mutex, reg *graph.Registry, active map[string]*proc.Process, busy map[string]bool, ops *sync.WaitGroup, ctx context.Context, booting *bool, p *proc.Process) bool {
	mu.Lock()
	name := p.Manifest.Name
	if ctx.Err() != nil || active[name] != p || busy[name] || !st.canRetire(p, *booting) {
		mu.Unlock()
		return false
	}
	ops.Add(1)
	entry := &Standby{Plugin: &wire.Plugin{Dir: p.Dir, Manifest: p.Manifest}}
	p.Retiring = true
	_ = reg.Replace(p, p.Manifest.Provides, entry, p.Manifest.Provides)
	st.Standby[name] = entry
	delete(active, name)
	st.Forget(name)
	mu.Unlock()
	defer ops.Done()
	p.Stop(time.Now().Add(4 * time.Second))
	return true
}

func (st *State) Dependents(name string, active map[string]*proc.Process) []wire.Dependent {
	var target *wire.Manifest
	if p := active[name]; p != nil {
		target = p.Manifest
	} else if s := st.Standby[name]; s != nil {
		target = s.Plugin.Manifest
	}
	if target == nil {
		return nil
	}
	candidates := make([]*wire.Manifest, 0, len(active)+len(st.Standby))
	for _, p := range active {
		candidates = append(candidates, p.Manifest)
	}
	for _, s := range st.Standby {
		candidates = append(candidates, s.Plugin.Manifest)
	}
	return graph.Dependents(target, candidates)
}

func (st *State) ActivePlugins(active map[string]*proc.Process, target *wire.Plugin, old *proc.Process) []*wire.Plugin {
	all := []*wire.Plugin{target}
	for _, p := range active {
		if p != old && p.State == wire.StateActive {
			all = append(all, &wire.Plugin{Dir: p.Dir, Manifest: p.Manifest})
		}
	}
	for name, s := range st.Standby {
		if name != target.Manifest.Name {
			all = append(all, s.Plugin)
		}
	}
	return all
}

func (st *State) StatusList(active map[string]*proc.Process, history map[string]wire.PluginStatus) []wire.PluginStatus {
	out := make([]wire.PluginStatus, 0, len(active)+len(st.Standby))
	for _, p := range active {
		out = append(out, StatusOf(p))
	}
	for _, s := range st.Standby {
		out = append(out, s.Status())
	}
	for _, entry := range history {
		if entry.State == wire.StateFailed {
			out = append(out, entry)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func (st *State) StateOf(name string, active map[string]*proc.Process, busy map[string]bool, history map[string]wire.PluginStatus) wire.PluginState {
	if p := active[name]; p != nil {
		return p.State
	}
	if st.Standby[name] != nil {
		return wire.StateStandby
	}
	if busy[name] {
		return wire.StatePending
	}
	if entry, ok := history[name]; ok {
		return entry.State
	}
	return wire.StateUnknown
}
