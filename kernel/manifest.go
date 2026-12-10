package kernel

type Manifest struct {
	Name             string            `json:"name"`
	Version          string            `json:"version"`
	Main             string            `json:"main"`
	Provides         map[string]string `json:"provides"`
	Requires         map[string]string `json:"requires"`
	OptionalRequires map[string]string `json:"optionalRequires"`
}
