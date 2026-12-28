package media

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	_ "github.com/cornworld/vanblog/pb_migrations"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
)

func TestIngestExternalImages(t *testing.T) {
	pngBytes := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xfc\xcf\xc0\x00\x00\x00\x03\x00\x01\x5d\xcc\xdb\xda\x00\x00\x00\x00IEND\xaeB`\x82")
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		if _, err := w.Write(pngBytes); err != nil {
			t.Errorf("write png: %v", err)
		}
	}))
	defer ts.Close()

	tmpDir, _ := os.MkdirTemp("", "pb-ingest-test")
	defer os.RemoveAll(tmpDir)
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("Migrations: %v", err)
	}
	mgr := New(app)

	postCol, _ := app.FindCollectionByNameOrId("posts")
	post := core.NewRecord(postCol)
	post.Set("title", "WithExternalImg")
	imgURL := ts.URL + "/image.png"
	post.Set("content", `<p>x</p><img src="`+imgURL+`">`)
	post.Set("status", "published")
	if err := app.Save(post); err != nil {
		t.Fatalf("save post: %v", err)
	}

	ingested, failed, err := mgr.IngestExternalImages(post.Id)
	if err != nil {
		t.Fatalf("IngestExternalImages: %v", err)
	}
	if ingested != 1 {
		t.Errorf("ingested = %d, want 1", ingested)
	}
	if failed != 0 {
		t.Errorf("failed = %d, want 0", failed)
	}

	reloaded, _ := app.FindRecordById("posts", post.Id)
	newContent := reloaded.GetString("content")
	if strings.Contains(newContent, imgURL) {
		t.Errorf("content still references external URL: %s", newContent)
	}
	if !strings.Contains(newContent, "/api/files/") {
		t.Errorf("content missing local file URL: %s", newContent)
	}

	mediaRecords, _ := app.FindRecordsByFilter("media", "1=1", "created", 0, 0)
	if len(mediaRecords) != 1 {
		t.Fatalf("media records = %d, want 1", len(mediaRecords))
	}
	if mediaRecords[0].GetString("externalUrl") != imgURL {
		t.Errorf("externalUrl = %q, want %q", mediaRecords[0].GetString("externalUrl"), imgURL)
	}

	ingested2, _, err := mgr.IngestExternalImages(post.Id)
	if err != nil {
		t.Fatalf("second ingest: %v", err)
	}
	if ingested2 != 0 {
		t.Errorf("second ingest ingested = %d, want 0 (already localized)", ingested2)
	}
	mediaRecords2, _ := app.FindRecordsByFilter("media", "1=1", "created", 0, 0)
	if len(mediaRecords2) != 1 {
		t.Errorf("media records after 2nd ingest = %d, want 1 (idempotent)", len(mediaRecords2))
	}
}

func TestIngestExternalImages_PreservesConcurrentEdit(t *testing.T) {
	pngBytes := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xfc\xcf\xc0\x00\x00\x00\x03\x00\x01\x5d\xcc\xdb\xda\x00\x00\x00\x00IEND\xaeB`\x82")
	started := make(chan struct{})
	release := make(chan struct{})
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		<-release
		w.Header().Set("Content-Type", "image/png")
		if _, err := w.Write(pngBytes); err != nil {
			t.Errorf("write png: %v", err)
		}
	}))
	defer ts.Close()

	tmpDir := t.TempDir()
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("Migrations: %v", err)
	}
	mgr := New(app)

	postCol, _ := app.FindCollectionByNameOrId("posts")
	post := core.NewRecord(postCol)
	post.Set("title", "OriginalTitle")
	imgURL := ts.URL + "/slow.png"
	post.Set("content", `<p>old</p><img src="`+imgURL+`">`)
	post.Set("status", "published")
	if err := app.Save(post); err != nil {
		t.Fatalf("save post: %v", err)
	}

	type ingestRes struct {
		ingested int
		failed   int
		err      error
	}
	done := make(chan ingestRes, 1)
	go func() {
		ing, fail, err := mgr.IngestExternalImages(post.Id)
		done <- ingestRes{ing, fail, err}
	}()

	// Pause while download is in-flight and simulate an author saving concurrent edits.
	<-started
	concurrent, err := app.FindRecordById("posts", post.Id)
	if err != nil {
		close(release)
		t.Fatalf("find post for concurrent edit: %v", err)
	}
	concurrent.Set("title", "ConcurrentTitle")
	concurrent.Set("content", `<p>old</p><p>concurrent edit</p><img src="`+imgURL+`">`)
	if err := app.Save(concurrent); err != nil {
		close(release)
		t.Fatalf("save concurrent edit: %v", err)
	}
	close(release)

	res := <-done
	if res.err != nil {
		t.Fatalf("IngestExternalImages: %v", res.err)
	}
	if res.ingested != 1 || res.failed != 0 {
		t.Fatalf("got ingested=%d failed=%d, want 1/0", res.ingested, res.failed)
	}

	reloaded, err := app.FindRecordById("posts", post.Id)
	if err != nil {
		t.Fatalf("reload post: %v", err)
	}
	if got := reloaded.GetString("title"); got != "ConcurrentTitle" {
		t.Errorf("concurrent title edit lost: got %q, want %q", got, "ConcurrentTitle")
	}
	body := reloaded.GetString("content")
	if !strings.Contains(body, "<p>concurrent edit</p>") {
		t.Errorf("concurrent paragraph edit lost: %s", body)
	}
	if strings.Contains(body, imgURL) {
		t.Errorf("external URL was not localized: %s", body)
	}
	if !strings.Contains(body, "/api/files/") {
		t.Errorf("localized /api/files/ URL missing: %s", body)
	}
}

func TestIngestExternalImages_ConcurrentImageDeletionNotRestored(t *testing.T) {
	pngBytes := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xfc\xcf\xc0\x00\x00\x00\x03\x00\x01\x5d\xcc\xdb\xda\x00\x00\x00\x00IEND\xaeB`\x82")
	started := make(chan struct{})
	release := make(chan struct{})
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		<-release
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(pngBytes)
	}))
	defer ts.Close()

	tmpDir := t.TempDir()
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("Migrations: %v", err)
	}
	mgr := New(app)

	postCol, _ := app.FindCollectionByNameOrId("posts")
	post := core.NewRecord(postCol)
	post.Set("title", "DeleteImgDuringIngest")
	imgURL := ts.URL + "/removed.png"
	post.Set("content", `<p>before</p><img src="`+imgURL+`">`)
	post.Set("status", "published")
	if err := app.Save(post); err != nil {
		t.Fatalf("save post: %v", err)
	}

	done := make(chan error, 1)
	go func() {
		_, _, err := mgr.IngestExternalImages(post.Id)
		done <- err
	}()

	<-started
	concurrent, err := app.FindRecordById("posts", post.Id)
	if err != nil {
		close(release)
		t.Fatalf("find post: %v", err)
	}
	concurrent.Set("content", `<p>image removed by author</p>`)
	if err := app.Save(concurrent); err != nil {
		close(release)
		t.Fatalf("save concurrent edit: %v", err)
	}
	close(release)

	if err := <-done; err != nil {
		t.Fatalf("IngestExternalImages: %v", err)
	}
	reloaded, err := app.FindRecordById("posts", post.Id)
	if err != nil {
		t.Fatalf("reload post: %v", err)
	}
	if got := reloaded.GetString("content"); got != `<p>image removed by author</p>` {
		t.Errorf("deleted image resurrected or edit overwritten: got %q", got)
	}
}

func TestFindDuplicateByContent_DoesNotRegisterHooks(t *testing.T) {
	tmpDir := t.TempDir()
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("Migrations: %v", err)
	}

	before := app.OnServe().Length()
	for i := 0; i < 5; i++ {
		if _, err := FindDuplicateByContent(app, []byte("probe-bytes")); err != nil {
			t.Fatalf("FindDuplicateByContent: %v", err)
		}
	}
	if after := app.OnServe().Length(); after != before {
		t.Fatalf("FindDuplicateByContent leaked hooks: OnServe length %d -> %d", before, after)
	}
}

func TestIngestExternalImages_RejectsOversizedImage(t *testing.T) {
	// Stream 25MiB + 1 byte without Content-Length; must be rejected instead of
	// silently storing a truncated 25MiB payload.
	const oversize = 25*1024*1024 + 1
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		chunk := make([]byte, 64*1024)
		remaining := oversize
		for remaining > 0 {
			n := len(chunk)
			if n > remaining {
				n = remaining
			}
			if _, err := w.Write(chunk[:n]); err != nil {
				return
			}
			remaining -= n
		}
	}))
	defer ts.Close()

	tmpDir := t.TempDir()
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("Migrations: %v", err)
	}
	mgr := New(app)

	postCol, _ := app.FindCollectionByNameOrId("posts")
	post := core.NewRecord(postCol)
	post.Set("title", "OversizedImg")
	imgURL := ts.URL + "/huge.png"
	post.Set("content", `<img src="`+imgURL+`">`)
	post.Set("status", "published")
	if err := app.Save(post); err != nil {
		t.Fatalf("save post: %v", err)
	}

	ingested, failed, err := mgr.IngestExternalImages(post.Id)
	if err != nil {
		t.Fatalf("IngestExternalImages: %v", err)
	}
	if ingested != 0 || failed != 1 {
		t.Fatalf("got ingested=%d failed=%d, want 0/1", ingested, failed)
	}
	reloaded, _ := app.FindRecordById("posts", post.Id)
	if !strings.Contains(reloaded.GetString("content"), imgURL) {
		t.Errorf("oversized external URL should remain untouched: %s", reloaded.GetString("content"))
	}
}
