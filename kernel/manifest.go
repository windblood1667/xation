package main

import (
	"encoding/json"
	"regexp"

	"github.com/Masterminds/semver/v3"
)

type Manifest struct {
	Name             string            `json:"name"`
	Version          string            `json:"version"`
	Main             string            `json:"main"`
	Provides         map[string]string `json:"provides"`
	Requires         map[string]string `json:"requires"`
	OptionalRequires map[string]string `json:"optionalRequires"`
}

var namePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]*$`)

func ParseManifest(data []byte) (*Manifest, error) {
	var manifest Manifest
	if err := json.Unmarshal(data, &manifest); err != nil {
		return nil, &ManifestError{Field: "(json)", Reason: err.Error()}
	}

	if !namePattern.MatchString(manifest.Name) {
		return nil, &ManifestError{
			Field:  "name",
			Reason: "必须是非空的小写标识，只能含小写字母、数字、点、下划线、连字符",
		}
	}

	if _, err := semver.StrictNewVersion(manifest.Version); err != nil {
		return nil, &ManifestError{Field: "version", Reason: "必须是完整的语义化版本，例如 1.0.0"}
	}

	for capability, version := range manifest.Provides {
		if _, err := semver.StrictNewVersion(version); err != nil {
			return nil, &ManifestError{
				Field:  "provides." + capability,
				Reason: "必须是完整的语义化版本，例如 1.0.0",
			}
		}
	}

	for field, constraints := range map[string]map[string]string{
		"requires":         manifest.Requires,
		"optionalRequires": manifest.OptionalRequires,
	} {
		for capability, constraint := range constraints {
			if _, err := semver.NewConstraint(constraint); err != nil {
				return nil, &ManifestError{
					Field:  field + "." + capability,
					Reason: "必须是合法的版本范围，例如 ^1.0.0",
				}
			}
		}
	}

	for capability := range manifest.OptionalRequires {
		if _, duplicated := manifest.Requires[capability]; duplicated {
			return nil, &ManifestError{
				Field:  "optionalRequires." + capability,
				Reason: "同一个能力不能同时出现在 requires 和 optionalRequires",
			}
		}
	}

	return &manifest, nil
}
