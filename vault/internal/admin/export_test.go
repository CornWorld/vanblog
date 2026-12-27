package admin

import (
	"archive/zip"
	"bytes"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"github.com/cornworld/vanblog/internal/migrationschema"
	_ "github.com/cornworld/vanblog/pb_migrations"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
)

func TestBuildExportPost(t *testing.T) {
	tmpDir := t.TempDir()
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("Migrations: %v", err)
	}

	catCol, _ := app.FindCollectionByNameOrId("categories")
	cat := core.NewRecord(catCol)
	cat.Set("name", "dev")
	if err := app.Save(cat); err != nil {
		t.Fatalf("save category: %v", err)
	}

	tagCol, _ := app.FindCollectionByNameOrId("tags")
	tagGo := core.NewRecord(tagCol)
	tagGo.Set("name", "go")
	if err := app.Save(tagGo); err != nil {
		t.Fatalf("save tag go: %v", err)
	}
	tagWeb := core.NewRecord(tagCol)
	tagWeb.Set("name", "web")
	if err := app.Save(tagWeb); err != nil {
		t.Fatalf("save tag web: %v", err)
	}

	postCol, _ := app.FindCollectionByNameOrId("posts")
	post := core.NewRecord(postCol)
	post.Set("title", "Test")
	post.Set("content", "hello")
	post.Set("status", "published")
	post.Set("pathname", "test")
	post.Set("private", true)
	post.Set("password", "secret")
	post.Set("top", 1)
	post.Set("category", cat.Id)
	post.Set("tags", []string{tagGo.Id, tagWeb.Id})
	post.Set("meta", map[string]any{"cover": "https://cdn.example/c.png", "subtitle": "sub"})
	if err := app.Save(post); err != nil {
		t.Fatalf("save post: %v", err)
	}

	ep := buildExportPost(app, post)

	if ep.Title != "Test" || ep.Status != "published" || ep.Pathname != "test" {
		t.Errorf("unexpected ep: %+v", ep)
	}
	if !ep.Private || ep.Password != "secret" {
		t.Errorf("private/password not preserved: %+v", ep)
	}
	if ep.Category != "dev" {
		t.Errorf("Category = %q, want dev", ep.Category)
	}
	if !reflect.DeepEqual(ep.Tags, []string{"go", "web"}) {
		t.Errorf("Tags = %v, want [go web]", ep.Tags)
	}
	if ep.Meta["cover"] != "https://cdn.example/c.png" || ep.Meta["subtitle"] != "sub" {
		t.Errorf("Meta not preserved: %+v", ep.Meta)
	}

	// Verify buildExportPost returns migrationschema.Post
	var _ migrationschema.Post = ep
}

// TestCustomDeleteWritesAuditRow guards CORN-17 #49: DELETE /api/vanblog/{categories,tags,users}/{id}
// calls app.Delete directly and must still record an audit row.
func TestCustomDeleteWritesAuditRow(t *testing.T) {
	tmpDir := t.TempDir()
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("Migrations: %v", err)
	}
	mgr := &Manager{app: app}

	usersCol, _ := app.FindCollectionByNameOrId("users")
	adminUser := core.NewRecord(usersCol)
	adminUser.Set("email", "admin@example.com")
	adminUser.Set("username", "admin")
	adminUser.Set("password", "secret123456")
	adminUser.Set("role", "admin")
	if err := app.Save(adminUser); err != nil {
		t.Fatalf("save admin: %v", err)
	}

	tagCol, _ := app.FindCollectionByNameOrId("tags")
	tag := core.NewRecord(tagCol)
	tag.Set("name", "to-delete")
	if err := app.Save(tag); err != nil {
		t.Fatalf("save tag: %v", err)
	}

	req := httptest.NewRequest(http.MethodDelete, "/api/vanblog/tags/"+tag.Id, nil)
	req.SetPathValue("id", tag.Id)
	rec := httptest.NewRecorder()
	ev := &core.RequestEvent{App: app, Auth: adminUser, Request: req, Response: rec}
	if err := mgr.handleDeleteTag(ev); err != nil {
		t.Fatalf("handleDeleteTag: %v", err)
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}

	audits, err := app.FindRecordsByFilter("audits", "action='tag.delete'", "-created", 10, 0)
	if err != nil {
		t.Fatalf("query audits: %v", err)
	}
	if len(audits) != 1 || audits[0].GetString("actor") != adminUser.Id {
		t.Fatalf("expected 1 tag.delete audit by admin, got %d", len(audits))
	}
}

// TestPendingRestoreBlocksDeleteAndConflict guards CORN-17 #45: claiming
// storeKeyPendingRestore prevents concurrent delete or duplicate restore.
func TestPendingRestoreBlocksDeleteAndConflict(t *testing.T) {
	tmpDir := t.TempDir()
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("Migrations: %v", err)
	}
	mgr := &Manager{app: app}

	usersCol, _ := app.FindCollectionByNameOrId("users")
	adminUser := core.NewRecord(usersCol)
	adminUser.Set("role", "admin")

	const key = "vanblog_backup_20261227_000000.zip"
	app.Store().Set(storeKeyPendingRestore, key)
	defer app.Store().Remove(storeKeyPendingRestore)

	if !backupConflict(app) || !isBackupInUse(app, key) {
		t.Fatal("expected pending restore to mark conflict and in-use")
	}

	req := httptest.NewRequest(http.MethodDelete, "/api/vanblog/backups/"+key, nil)
	req.SetPathValue("key", key)
	rec := httptest.NewRecorder()
	ev := &core.RequestEvent{App: app, Auth: adminUser, Request: req, Response: rec}
	if err := mgr.handleDeleteBackup(ev); err != nil {
		t.Fatalf("handleDeleteBackup: %v", err)
	}
	if rec.Code != http.StatusConflict {
		t.Fatalf("delete during pending restore returned %d, want 409", rec.Code)
	}
}

// TestExportPostReportsMissingImages guards CORN-17 #50: an export with missing
// media files records missing_images.json and sets X-Vanblog-Export-Missing-Images
// instead of silently serving an ambiguous archive.
func TestExportPostReportsMissingImages(t *testing.T) {
	tmpDir := t.TempDir()
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("Migrations: %v", err)
	}
	mgr := &Manager{app: app}

	postCol, _ := app.FindCollectionByNameOrId("posts")
	post := core.NewRecord(postCol)
	post.Set("title", "MissingMedia")
	post.Set("content", `<img src="/api/files/media/nonexistent/gone.png">`)
	post.Set("status", "published")
	if err := app.Save(post); err != nil {
		t.Fatalf("save post: %v", err)
	}

	usersCol, _ := app.FindCollectionByNameOrId("users")
	adminUser := core.NewRecord(usersCol)
	adminUser.Set("role", "admin")

	req := httptest.NewRequest(http.MethodGet, "/api/vanblog/export/post/"+post.Id, nil)
	req.SetPathValue("id", post.Id)
	rec := httptest.NewRecorder()
	ev := &core.RequestEvent{App: app, Auth: adminUser, Request: req, Response: rec}
	if err := mgr.handleExportPost(ev); err != nil {
		t.Fatalf("handleExportPost: %v", err)
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("X-Vanblog-Export-Missing-Images"); got != "1" {
		t.Fatalf("X-Vanblog-Export-Missing-Images = %q, want 1", got)
	}
	zr, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len()))
	if err != nil {
		t.Fatalf("open returned zip: %v", err)
	}
	foundManifest := false
	for _, f := range zr.File {
		if f.Name == "missing_images.json" {
			foundManifest = true
		}
	}
	if !foundManifest {
		t.Fatal("expected missing_images.json inside export zip when images could not be read")
	}
}
