package pack

import (
	"testing"
	"testing/fstest"
)

func TestPlansDescribeBuildAndMigrationState(t *testing.T) {
	plans, err := Plans([]Pack{{Name: "demo", Version: "1.0.0", Source: Local, FS: fstest.MapFS{
		"pack.json":         {Data: []byte(`{"name":"demo","version":"1.0.0"}`)},
		"schema.ts":         {Data: []byte("export const models = {}")},
		"migrations/001.js": {Data: []byte("export default {}")},
	}}})
	if err != nil {
		t.Fatal(err)
	}
	if len(plans) != 1 || plans[0].State != "needs-build" || len(plans[0].MigrationFiles) != 1 || plans[0].MigrationTarget != "001" || !plans[0].BackupRequired || plans[0].BackupStrategy != BackupStrategyPocketBase || plans[0].BackupScope != BackupScopePocketBase {
		t.Fatalf("unexpected plan: %+v", plans)
	}
}

func TestPlansDoNotRequireRuntimeLoadability(t *testing.T) {
	plans, err := Plans([]Pack{{Name: "plain", Version: "1.0.0", Source: Local, FS: fstest.MapFS{
		"pack.json": {Data: []byte(`{"name":"plain","version":"1.0.0"}`)},
	}}})
	if err != nil {
		t.Fatal(err)
	}
	if len(plans) != 1 || plans[0].State != "ready" || plans[0].BackupRequired || plans[0].BackupStrategy != "none" || plans[0].BackupScope != "" {
		t.Fatalf("unexpected plan: %+v", plans)
	}
}

// TestPlansMatchStagingMigrationRules guards CORN-17 #38: pack plan must use
// the exact same migration selection and validation rules as StageMigrations
// (migrations/ wins over migration/; non-.js and nested subdirs are rejected).
func TestPlansMatchStagingMigrationRules(t *testing.T) {
	plans, err := Plans([]Pack{{Name: "dual", Version: "1.0.0", Source: Local, FS: fstest.MapFS{
		"pack.json":         {Data: []byte(`{"name":"dual","version":"1.0.0"}`)},
		"migrations/001.js": {Data: []byte("migrate(()=>{})")},
		"migration/002.js":  {Data: []byte("migrate(()=>{})")},
	}}})
	if err != nil {
		t.Fatalf("dual dir plan failed: %v", err)
	}
	if len(plans[0].MigrationFiles) != 1 || plans[0].MigrationFiles[0] != "migrations/001.js" {
		t.Fatalf("MigrationFiles = %v, want [migrations/001.js]", plans[0].MigrationFiles)
	}

	// Non-.js file inside migrations/ must fail plan just like StageMigrations.
	if _, err := Plans([]Pack{{Name: "badext", Version: "1.0.0", Source: Local, FS: fstest.MapFS{
		"pack.json":          {Data: []byte(`{"name":"badext","version":"1.0.0"}`)},
		"migrations/001.txt": {Data: []byte("nope")},
	}}}); err == nil {
		t.Fatal("expected error for non-.js migration file in plan")
	}

	// Nested directory inside migrations/ must fail plan just like StageMigrations.
	if _, err := Plans([]Pack{{Name: "nested", Version: "1.0.0", Source: Local, FS: fstest.MapFS{
		"pack.json":             {Data: []byte(`{"name":"nested","version":"1.0.0"}`)},
		"migrations/sub/001.js": {Data: []byte("migrate(()=>{})")},
	}}}); err == nil {
		t.Fatal("expected error for nested migration subdir in plan")
	}
}
