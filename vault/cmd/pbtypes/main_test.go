package main

import (
	"bytes"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

const vanblogDecls = "../../pb_hooks/lib/vanblog.d.ts"

// vanblogDeclsPath is read relative to the package directory.
func mustRead(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func TestGenerateWritesPocketBaseDeclarations(t *testing.T) {
	dir := t.TempDir()
	data, err := generate(dir)
	if err != nil {
		t.Fatal(err)
	}
	// A throwaway app must be enough: the content is the plugin's embedded
	// file, not something derived from collections or settings.
	for _, want := range []string{"// GENERATED CODE - DO NOT MODIFY BY HAND", "declare var $app: ", "declare function routerAdd", "declare function cronAdd"} {
		if !bytes.Contains(data, []byte(want)) {
			t.Errorf("generated declarations miss %q", want)
		}
	}
	// No hook or migration may have been picked up along the way: the dirs
	// the plugin was pointed at don't exist.
	for _, unexpected := range []string{"pb_hooks", "pb_migrations"} {
		if _, err := os.Stat(filepath.Join(dir, unexpected)); !os.IsNotExist(err) {
			t.Errorf("generate created %s/ (err=%v)", unexpected, err)
		}
	}
}

// vanblog.d.ts is a global script, so whatever it declares at the top level
// shares one scope with PocketBase's types.d.ts. Re-declaring a PocketBase
// global there conflicts with the original ($app used to be) and turns every
// hook file that references it red.
func TestVanblogDeclsDoNotShadowPocketBase(t *testing.T) {
	data, err := generate(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	topLevel := regexp.MustCompile(`(?m)^\s*(?:declare\s+(?:const|let|var|function|class|namespace)|interface|type)\s+([A-Za-z_$][A-Za-z0-9_$]*)`)

	pbNames := map[string]bool{}
	for _, m := range topLevel.FindAllStringSubmatch(string(data), -1) {
		pbNames[m[1]] = true
	}

	var shadowed []string
	for _, m := range topLevel.FindAllStringSubmatch(mustRead(t, vanblogDecls), -1) {
		if pbNames[m[1]] {
			shadowed = append(shadowed, m[1])
		}
	}
	if len(shadowed) > 0 {
		t.Errorf("vanblog.d.ts re-declares PocketBase global(s): %s", strings.Join(shadowed, ", "))
	}
}

// The reference went stale once already, when 0.40 moved types.d.ts out of
// pb_hooks/ into the data dir. Reference paths are relative to the declaring
// file (pb_hooks/lib/), and the data dir is a sibling of pb_hooks/ both in
// the repo (vault/) and in the image (/pb_hooks, /pb_data).
func TestVanblogReferencePointsAtDataDir(t *testing.T) {
	m := regexp.MustCompile(`(?m)^/// <reference path="([^"]+)" />`).FindStringSubmatch(mustRead(t, vanblogDecls))
	if m == nil {
		t.Fatal("vanblog.d.ts has no /// <reference path=... /> directive")
	}
	if target := filepath.FromSlash(m[1]); target != filepath.Join("..", "..", "pb_data", typesFileName) {
		t.Errorf("reference %q does not point at the sibling data dir (../../pb_data/types.d.ts)", m[1])
	}
}

// The command's default output must be that same file: pb_data/ next to
// pb_hooks/ — the layout both the repo (vault/) and the image (/) have.
func TestDefaultOutIsDataDirDeclarations(t *testing.T) {
	out := defaultOut()
	if !filepath.IsAbs(out) {
		t.Skip("-trimpath build: the default is relative to the cwd")
	}
	dataDir := filepath.Clean(filepath.Dir(out))
	if filepath.Base(dataDir) != "pb_data" || filepath.Base(out) != typesFileName {
		t.Fatalf("default output is %q, want <vault>/pb_data/types.d.ts", out)
	}
	for _, sibling := range []string{"pb_hooks" + string(filepath.Separator) + "lib", "go.mod"} {
		if _, err := os.Stat(filepath.Join(filepath.Dir(dataDir), sibling)); err != nil {
			t.Errorf("default output %q: %q is not next to the data dir: %v", out, sibling, err)
		}
	}
}

func TestRunKeepsCurrentFile(t *testing.T) {
	out := filepath.Join(t.TempDir(), "pb_data", typesFileName)

	if err := run(out); err != nil {
		t.Fatal(err)
	}
	first, err := os.Stat(out)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(data, []byte("declare var $app: ")) {
		t.Fatalf("%s was not written with the declarations", out)
	}

	// A second run must not touch an already-current file (no editor reload).
	if err := run(out); err != nil {
		t.Fatal(err)
	}
	second, err := os.Stat(out)
	if err != nil {
		t.Fatal(err)
	}
	if !second.ModTime().Equal(first.ModTime()) {
		t.Errorf("run rewrote an up-to-date file: mtime %v -> %v", first.ModTime(), second.ModTime())
	}
}
