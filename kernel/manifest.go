package kernel

type Manifest struct {
	ParallelStart    bool              `json:"parallelStart,omitempty"`
	Name             string            `json:"name"`
	Version          string            `json:"version"`
	Main             string            `json:"main"`
	Provides         map[string]string `json:"provides"`
	Requires         map[string]string `json:"requires"`
	OptionalRequires map[string]string `json:"optionalRequires"`
}
