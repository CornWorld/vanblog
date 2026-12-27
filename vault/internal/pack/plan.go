package pack

import (
	"fmt"
	"io/fs"
	"path"
	"regexp"
)

const (
	BackupStrategyPocketBase = "pocketbase-create-backup-before-migration"

	// BackupScopePocketBase documents what a pre-migration backup covers.
	// NOTE: PocketBase's CreateBackup does NOT accept a custom scope — it
	// snapshots the entire pb_data directory, excluding only the internal
	// backups/temp/notify/autocert/lostFound subdirectories. This constant is
	// a diagnostic description for Plan.BackupScope, not a configurable
	// filter. The real executor (BackupBeforePendingMigrations) calls
	// app.CreateBackup, which always captures the whole pb_data dir.
	BackupScopePocketBase = "entire pb_data dir (CreateBackup; excludes backups/temp/notify/autocert/lostFound)"
)

var migrationIDPattern = regexp.MustCompile(`(^|/)([0-9]{3,})[^/]*$`)

// Plan is a read-only deployment preflight for a resolved Pack. It does not
// activate code, run migrations, or modify PocketBase data.
type Plan struct {
	Name            string
	Version         string
	Source          Source
	SourceHash      string
	Freshness       string
	Artifact        string
	MigrationFiles  []string
	MigrationIDs    []string
	MigrationTarget string
	BackupRequired  bool
	BackupStrategy  string
	BackupScope     string
	State           string
	Reason          string
}

// Plans derives deployment diagnostics for resolved Packs without booting the
// application or executing any Pack lifecycle operation.
func Plans(packs []Pack) ([]Plan, error) {
	plans := make([]Plan, 0, len(packs))
	for _, item := range packs {
		if err := Validate(item); err != nil {
			return nil, err
		}
		hash, err := Fingerprint(item)
		if err != nil {
			return nil, fmt.Errorf("fingerprint pack %q: %w", item.Name, err)
		}
		freshness, freshnessErr := ArtifactFreshness(item)
		if freshnessErr != nil {
			freshness = "invalid"
		}
		migrations, migrationIDs, migrationTarget, migrationErr := migrationFiles(item)
		if migrationErr != nil {
			return nil, fmt.Errorf("inspect migrations for pack %q: %w", item.Name, migrationErr)
		}
		state := "ready"
		reason := "source and artifact can be reviewed for deployment"
		if !HasSchemaArtifact(item) && hasSchemaSource(item) {
			state = "needs-build"
			reason = "schema.ts exists but schema.js is missing; run vanblog pack build"
		} else if freshness == "stale" || freshness == "unknown" || freshness == "invalid" {
			state = "needs-rebuild"
			reason = "schema artifact freshness is " + freshness
		}
		backupRequired := len(migrations) > 0
		backupStrategy, backupScope := "none", ""
		if backupRequired {
			backupStrategy = BackupStrategyPocketBase
			backupScope = BackupScopePocketBase
		}
		plans = append(plans, Plan{
			Name: item.Name, Version: item.Version, Source: item.Source,
			SourceHash: hash, Freshness: freshness, Artifact: artifactState(item),
			MigrationFiles: migrations, MigrationIDs: migrationIDs, MigrationTarget: migrationTarget,
			BackupRequired: backupRequired, BackupStrategy: backupStrategy, BackupScope: backupScope,
			State: state, Reason: reason,
		})
	}
	return plans, nil
}

func artifactState(p Pack) string {
	if HasSchemaArtifact(p) {
		return "schema.js"
	}
	return "none"
}

func hasSchemaSource(p Pack) bool {
	_, err := fs.Stat(p.FS, "schema.ts")
	return err == nil
}

// migrationFiles delegates to packMigrationFiles (shared with StageMigrations)
// so deployment plans and runtime migration staging agree on directory
// precedence (migrations/ before migration/), flat layout, and .js-only rules.
func migrationFiles(item Pack) ([]string, []string, string, error) {
	dir, names, err := packMigrationFiles(item)
	if err != nil {
		return nil, nil, "", err
	}
	files := make([]string, 0, len(names))
	ids := make([]string, 0, len(names))
	for _, name := range names {
		files = append(files, path.Join(dir, name))
		match := migrationIDPattern.FindStringSubmatch(name)
		ids = append(ids, match[2])
	}
	target := ""
	if len(ids) > 0 {
		target = ids[len(ids)-1]
	}
	return files, ids, target, nil
}
