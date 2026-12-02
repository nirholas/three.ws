package main

import (
	"os"
	"slices"
	"testing"

	"gopkg.in/yaml.v3"
)

func TestReleasePublishesVerifierMetadataInLicensedArchives(t *testing.T) {
	data, err := os.ReadFile("../../.goreleaser.yaml")
	if err != nil {
		t.Fatal(err)
	}
	var release struct {
		Archives []struct {
			Files []string `yaml:"files"`
		} `yaml:"archives"`
		Release struct {
			ExtraFiles []struct {
				Glob string `yaml:"glob"`
			} `yaml:"extra_files"`
		} `yaml:"release"`
	}
	if err := yaml.Unmarshal(data, &release); err != nil {
		t.Fatal(err)
	}
	if len(release.Archives) == 0 {
		t.Fatal("release must configure licensed archives")
	}
	for _, archive := range release.Archives {
		for _, name := range legalFiles {
			if !slices.Contains(archive.Files, name) {
				t.Fatalf("archive configuration must include %s", name)
			}
		}
	}
	metadataPublished := false
	for _, file := range release.Release.ExtraFiles {
		metadataPublished = metadataPublished || file.Glob == "./dist/metadata.json"
	}
	if !metadataPublished {
		t.Fatal("published downloads would be missing the archive verifier's metadata")
	}
}
