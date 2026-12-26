package devseed

import (
	"os"
	"testing"
	"time"

	_ "github.com/cornworld/vanblog/pb_migrations"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
)

func setupTestApp(t *testing.T) core.App {
	t.Helper()
	tmpDir, err := os.MkdirTemp("", "pb-devseed-test")
	if err != nil {
		t.Fatalf("mktemp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(tmpDir) })

	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("RunAppMigrations: %v", err)
	}
	return app
}

func TestSeed_PreservesHistoricalTimestamps(t *testing.T) {
	app := setupTestApp(t)
	start := time.Now().UTC()

	const wantRandom = 8
	if err := Seed(app, wantRandom); err != nil {
		t.Fatalf("Seed: %v", err)
	}

	posts, err := app.FindRecordsByFilter("posts", "deleted = false", "-created", 100, 0)
	if err != nil {
		t.Fatalf("find posts: %v", err)
	}
	if got, want := len(posts), wantRandom+1; got != want {
		t.Fatalf("seeded post count = %d, want %d (random + showcase)", got, want)
	}

	olderThanDay := 0
	for _, p := range posts {
		created := p.GetDateTime("created").Time()
		updated := p.GetDateTime("updated").Time()
		if created.IsZero() {
			t.Errorf("post %q has zero created timestamp", p.GetString("title"))
		}
		if updated.IsZero() {
			t.Errorf("post %q has zero updated timestamp", p.GetString("title"))
		}
		// Seed pins created and updated to the same synthetic timestamp.
		if !created.Equal(updated) {
			t.Errorf("post %q created (%v) != updated (%v)", p.GetString("title"), created, updated)
		}
		if created.After(start.Add(time.Minute)) {
			t.Errorf("post %q created (%v) unexpectedly in the future (start=%v)", p.GetString("title"), created, start)
		}
		if start.Sub(created) > 24*time.Hour {
			olderThanDay++
		}
	}
	// With 9 posts uniformly sampled over 365 days, collapsing all of them to
	// "now" (the old record.Set no-op bug) yields olderThanDay == 0.
	if olderThanDay == 0 {
		t.Fatalf("expected historical timestamps across the past year, but all %d posts were within 24h of now", len(posts))
	}
}

func TestSeed_IdempotentShowcaseAndDates(t *testing.T) {
	app := setupTestApp(t)
	if err := Seed(app, 0); err != nil {
		t.Fatalf("first Seed(0): %v", err)
	}
	const showcase = "Feature Showcase — Markdown 全功能测试"
	first, err := app.FindFirstRecordByFilter("posts", "title = {:t}", dbx.Params{"t": showcase})
	if err != nil {
		t.Fatalf("find showcase: %v", err)
	}
	firstCreated := first.GetDateTime("created").Time()

	if err := Seed(app, 0); err != nil {
		t.Fatalf("second Seed(0): %v", err)
	}
	matches, err := app.FindRecordsByFilter("posts", "title = {:t}", "", 10, 0, dbx.Params{"t": showcase})
	if err != nil {
		t.Fatalf("find showcase after re-seed: %v", err)
	}
	if len(matches) != 1 {
		t.Fatalf("showcase count after re-seed = %d, want 1", len(matches))
	}
	if got := matches[0].GetDateTime("created").Time(); !got.Equal(firstCreated) {
		t.Errorf("showcase created changed across re-seed: got %v, want %v", got, firstCreated)
	}
}
