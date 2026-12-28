package visits

import (
	"os"
	"testing"

	_ "github.com/cornworld/vanblog/pb_migrations"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
)

func setupApp(t *testing.T) core.App {
	t.Helper()
	tmpDir, _ := os.MkdirTemp("", "pb-visits-test")
	t.Cleanup(func() { os.RemoveAll(tmpDir) })

	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("Migration: %v", err)
	}
	return app
}

func createTestPost(t *testing.T, app core.App, title string) *core.Record {
	t.Helper()
	col, _ := app.FindCollectionByNameOrId("posts")
	r := core.NewRecord(col)
	r.Set("title", title)
	r.Set("status", "published")
	if err := app.Save(r); err != nil {
		t.Fatalf("create post: %v", err)
	}
	return r
}

func TestIncrement_NewPath(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)

	if err := mgr.Increment("/hello-world", ""); err != nil {
		t.Fatalf("Increment: %v", err)
	}

	// Verify visit record created
	records, _ := app.FindRecordsByFilter("visits", "", "", 0, 0)
	if len(records) != 1 {
		t.Fatalf("expected 1 visit record, got %d", len(records))
	}
	if records[0].GetInt("views") != 1 {
		t.Errorf("views = %d, want 1", records[0].GetInt("views"))
	}
}

func TestIncrement_ExistingPath(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)

	// First view
	if err := mgr.Increment("/page", ""); err != nil {
		t.Fatal(err)
	}
	// Second view
	if err := mgr.Increment("/page", ""); err != nil {
		t.Fatal(err)
	}
	// Third view
	if err := mgr.Increment("/page", ""); err != nil {
		t.Fatal(err)
	}

	records, _ := app.FindRecordsByFilter("visits", "path='/page'", "", 0, 0)
	if len(records) != 1 {
		t.Fatalf("expected 1 record, got %d", len(records))
	}
	if records[0].GetInt("views") != 3 {
		t.Errorf("views = %d, want 3", records[0].GetInt("views"))
	}
}

func TestIncrement_WithPost(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)

	post := createTestPost(t, app, "Test Post")

	// Visit with post association
	if err := mgr.Increment("/test-post", post.Id); err != nil {
		t.Fatal(err)
	}
	if err := mgr.Increment("/test-post", post.Id); err != nil {
		t.Fatal(err)
	}

	// Check post viewCount was incremented
	updatedPost, _ := app.FindRecordById("posts", post.Id)
	if updatedPost.GetInt("viewCount") != 2 {
		t.Errorf("post viewCount = %d, want 2", updatedPost.GetInt("viewCount"))
	}
}

func TestIncrement_MultiplePaths(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)

	if err := mgr.Increment("/page-a", ""); err != nil {
		t.Fatal(err)
	}
	if err := mgr.Increment("/page-a", ""); err != nil {
		t.Fatal(err)
	}
	if err := mgr.Increment("/page-b", ""); err != nil {
		t.Fatal(err)
	}

	records, _ := app.FindRecordsByFilter("visits", "", "", 0, 0)
	if len(records) != 2 {
		t.Errorf("expected 2 visit records (2 unique paths), got %d", len(records))
	}
}

func TestGetTopPosts(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)

	p1 := createTestPost(t, app, "Popular")
	p2 := createTestPost(t, app, "Medium")
	p3 := createTestPost(t, app, "Less Popular")

	// Give them different view counts
	p1.Set("viewCount", 100)
	if err := app.Save(p1); err != nil {
		t.Fatal(err)
	}
	p2.Set("viewCount", 50)
	if err := app.Save(p2); err != nil {
		t.Fatal(err)
	}
	p3.Set("viewCount", 10)
	if err := app.Save(p3); err != nil {
		t.Fatal(err)
	}

	top, err := mgr.GetTopPosts(2)
	if err != nil {
		t.Fatalf("GetTopPosts: %v", err)
	}
	if len(top) != 2 {
		t.Fatalf("expected 2 top posts, got %d", len(top))
	}
	if top[0].GetString("title") != "Popular" {
		t.Errorf("top post = %q, want %q", top[0].GetString("title"), "Popular")
	}
	if top[1].GetString("title") != "Medium" {
		t.Errorf("2nd post = %q, want %q", top[1].GetString("title"), "Medium")
	}
}

func TestAggregateDaily(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)

	// Create some per-path visits for today
	if err := mgr.Increment("/page-a", ""); err != nil {
		t.Fatal(err)
	}
	if err := mgr.Increment("/page-a", ""); err != nil {
		t.Fatal(err)
	}
	if err := mgr.Increment("/page-b", ""); err != nil {
		t.Fatal(err)
	}

	// Aggregate (twice to confirm idempotency and zero double-counting — CORN-17 #123)
	if err := mgr.AggregateDaily(""); err != nil {
		t.Fatalf("AggregateDaily (1st): %v", err)
	}
	if err := mgr.AggregateDaily(""); err != nil {
		t.Fatalf("AggregateDaily (2nd): %v", err)
	}

	// Check summary: must sum per-path rows only, never double-count the path="" aggregate row.
	views, uniques, err := mgr.GetDailySummary("")
	if err != nil {
		t.Fatalf("GetDailySummary: %v", err)
	}
	if views != 3 {
		t.Errorf("daily views = %d, want exactly 3", views)
	}
	if uniques != 2 {
		t.Errorf("daily uniques = %d, want exactly 2", uniques)
	}
	t.Logf("daily summary: views=%d, uniques=%d", views, uniques)
}

// TestCronDailyAggregateRegistered pins the cron wiring: visits.New must
// register the nightly aggregation in app.Cron() (the same registry jsvm's
// cronAdd binds to). Guards against the JS-era regression class where the
// job silently lived only in pb_hooks.
func TestCronDailyAggregateRegistered(t *testing.T) {
	app := setupApp(t)
	New(app)

	found := false
	for _, job := range app.Cron().Jobs() {
		if job.Id() == "visits-daily-aggregate" {
			found = true
		}
	}
	if !found {
		t.Fatal("cron job visits-daily-aggregate not registered in app.Cron()")
	}
}
