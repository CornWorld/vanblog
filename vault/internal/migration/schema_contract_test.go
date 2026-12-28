package migration

import (
	"reflect"
	"strings"
	"testing"

	"github.com/cornworld/vanblog/internal/migrationschema"
)

// nonMigratablePostFields documents posts-collection fields intentionally
// excluded from export/import archives (runtime counters, internal flags,
// legacy migration markers, instance-local ownership). Any NEW business field
// added to `posts` migrations must either be added to migrationschema.Post
// (and export/import) OR explicitly classified here — prevents CORN-17 #18
// regressions automatically.
var nonMigratablePostFields = map[string]string{
	"author":        "instance-local user relation; target instance has different user IDs",
	"deleted":       "soft-delete tombstone; only active posts are exported",
	"hasPassword":   "derived boolean computed from password on save/enrich",
	"lastVisitedAt": "runtime analytics timestamp, not authored content",
	"oldId":         "legacy numeric ID used only during one-shot original VanBlog import",
	"viewCount":     "runtime analytics counter, not authored content",
	"visitedCount":  "runtime analytics counter, not authored content",
}

func TestPostsSchemaCoveredByMigrationExport(t *testing.T) {
	app := setupApp(t)
	col, err := app.FindCollectionByNameOrId("posts")
	if err != nil {
		t.Fatalf("find posts collection: %v", err)
	}

	wireFields := map[string]bool{}
	rt := reflect.TypeOf(migrationschema.Post{})
	for i := range rt.NumField() {
		tag := rt.Field(i).Tag.Get("json")
		name := strings.Split(tag, ",")[0]
		if name != "" && name != "-" {
			wireFields[name] = true
		}
	}

	schemaFields := map[string]bool{}
	for _, f := range col.Fields {
		name := f.GetName()
		schemaFields[name] = true
		if wireFields[name] {
			continue
		}
		if _, excluded := nonMigratablePostFields[name]; excluded {
			continue
		}
		t.Errorf("posts field %q is neither in migrationschema.Post nor documented in nonMigratablePostFields — update export/import or classify it explicitly", name)
	}

	// Keep the exclusion map honest too: fail if a documented field no longer exists.
	for name := range nonMigratablePostFields {
		if !schemaFields[name] {
			t.Errorf("nonMigratablePostFields contains unknown posts field %q; clean up stale entry", name)
		}
	}
}
