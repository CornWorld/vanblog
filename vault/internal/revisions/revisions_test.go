package revisions

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	_ "github.com/cornworld/vanblog/pb_migrations"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
)

// Test against in-process PocketBase (same pattern as verify_*.go scripts).
func setupApp(t *testing.T) core.App {
	t.Helper()
	tmpDir, _ := os.MkdirTemp("", "pb-revisions-test")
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

func createTestPost(t *testing.T, app core.App, title, content, status string) *core.Record {
	t.Helper()
	col, _ := app.FindCollectionByNameOrId("posts")
	r := core.NewRecord(col)
	r.Set("title", title)
	r.Set("content", content)
	r.Set("status", status)
	if err := app.Save(r); err != nil {
		t.Fatalf("create post: %v", err)
	}
	return r
}

func TestCaptureAndList(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)

	post := createTestPost(t, app, "Original", "Hello world", "published")

	// Capture before update
	if err := mgr.CaptureBeforeUpdate(post, ReasonManual, ""); err != nil {
		t.Fatalf("CaptureBeforeUpdate: %v", err)
	}

	// Update post
	post.Set("title", "Updated")
	post.Set("content", "New content")
	if err := app.Save(post); err != nil {
		t.Fatal(err)
	}

	// List revisions
	revs, err := mgr.List(post.Id, 10)
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(revs) != 1 {
		t.Fatalf("expected 1 revision, got %d", len(revs))
	}

	// Verify snapshot contains OLD values
	snap, err := ExtractSnapshot(revs[0])
	if err != nil {
		t.Fatalf("ExtractSnapshot: %v", err)
	}
	if snap.Title != "Original" {
		t.Errorf("snapshot title = %q, want %q", snap.Title, "Original")
	}
	if snap.Content != "Hello world" {
		t.Errorf("snapshot content = %q, want %q", snap.Content, "Hello world")
	}
}

func TestMultipleCaptures(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)

	post := createTestPost(t, app, "v1", "content1", "draft")

	// v1 → v2
	if err := mgr.CaptureBeforeUpdate(post, ReasonAutoSave, ""); err != nil {
		t.Fatal(err)
	}
	post.Set("title", "v2")
	post.Set("content", "content2")
	if err := app.Save(post); err != nil {
		t.Fatal(err)
	}
	time.Sleep(10 * time.Millisecond)

	// v2 → v3
	if err := mgr.CaptureBeforeUpdate(post, ReasonAutoSave, ""); err != nil {
		t.Fatal(err)
	}
	post.Set("title", "v3")
	post.Set("content", "content3")
	if err := app.Save(post); err != nil {
		t.Fatal(err)
	}
	time.Sleep(10 * time.Millisecond)

	// v3 → published
	if err := mgr.CaptureBeforeUpdate(post, ReasonPublish, ""); err != nil {
		t.Fatal(err)
	}
	post.Set("status", "published")
	if err := app.Save(post); err != nil {
		t.Fatal(err)
	}

	revs, _ := mgr.List(post.Id, 10)
	if len(revs) != 3 {
		t.Fatalf("expected 3 revisions, got %d", len(revs))
	}

	// Most recent first
	snap0, _ := ExtractSnapshot(revs[0])
	if snap0.Title != "v3" {
		t.Errorf("newest revision should have v3, got %q", snap0.Title)
	}

	snap2, _ := ExtractSnapshot(revs[2])
	if snap2.Title != "v1" {
		t.Errorf("oldest revision should have v1, got %q", snap2.Title)
	}

	// Check reasons
	if revs[0].GetString("reason") != string(ReasonPublish) {
		t.Errorf("newest reason = %q, want %q", revs[0].GetString("reason"), ReasonPublish)
	}
	if revs[2].GetString("reason") != string(ReasonAutoSave) {
		t.Errorf("oldest reason = %q, want %q", revs[2].GetString("reason"), ReasonAutoSave)
	}
}

func TestRestore(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)

	post := createTestPost(t, app, "v1", "original content", "published")

	// Save a revision
	if err := mgr.CaptureBeforeUpdate(post, ReasonManual, ""); err != nil {
		t.Fatal(err)
	}
	post.Set("title", "v2")
	post.Set("content", "modified content")
	if err := app.Save(post); err != nil {
		t.Fatal(err)
	}

	// Verify current state is v2
	current, _ := app.FindRecordById("posts", post.Id)
	if current.GetString("title") != "v2" {
		t.Fatalf("current should be v2 before restore")
	}

	// Get the revision (has v1 snapshot)
	revs, _ := mgr.List(post.Id, 10)
	if len(revs) != 1 {
		t.Fatalf("expected 1 revision, got %d", len(revs))
	}

	// Restore
	if err := mgr.Restore(revs[0].Id, ""); err != nil {
		t.Fatalf("Restore: %v", err)
	}

	// Verify post is back to v1
	restored, _ := app.FindRecordById("posts", post.Id)
	if restored.GetString("title") != "v1" {
		t.Errorf("after restore, title = %q, want %q", restored.GetString("title"), "v1")
	}
	if restored.GetString("content") != "original content" {
		t.Errorf("after restore, content = %q, want %q", restored.GetString("content"), "original content")
	}

	// Verify git-like behavior: restore created a NEW revision
	allRevs, _ := mgr.List(post.Id, 10)
	if len(allRevs) != 2 {
		t.Fatalf("expected 2 revisions after restore, got %d", len(allRevs))
	}

	// Find the restore revision by reason (don't rely on sort order —
	// pb created field is second-precision, so two revisions created
	// in the same second have unstable sort order)
	var restoreRev *core.Record
	for _, r := range allRevs {
		if r.GetString("reason") == string(ReasonRestore) {
			restoreRev = r
			break
		}
	}
	if restoreRev == nil {
		t.Fatal("expected a revision with reason='restore'")
	}
	snap, _ := ExtractSnapshot(restoreRev)
	if snap.Title != "v2" {
		t.Errorf("restore snapshot should capture v2 (pre-restore state), got %q", snap.Title)
	}
}

func TestShouldSnapshot(t *testing.T) {
	app := setupApp(t)

	// Create two records to simulate old vs new
	col, _ := app.FindCollectionByNameOrId("posts")

	oldRec := core.NewRecord(col)
	oldRec.Set("title", "original")
	oldRec.Set("content", "original body")
	oldRec.Set("status", "published")
	oldRec.Set("viewCount", 10)

	// Same content → no snapshot
	newRec := core.NewRecord(col)
	newRec.Set("title", "original")
	newRec.Set("content", "original body")
	newRec.Set("status", "published")
	newRec.Set("viewCount", 999) // only viewCount changed
	if ShouldSnapshot(oldRec, newRec) {
		t.Error("should NOT snapshot when only viewCount changed")
	}

	// Title changed → snapshot
	newRec2 := core.NewRecord(col)
	newRec2.Set("title", "changed")
	newRec2.Set("content", "original body")
	newRec2.Set("status", "published")
	if !ShouldSnapshot(oldRec, newRec2) {
		t.Error("should snapshot when title changed")
	}

	// Content changed → snapshot
	newRec3 := core.NewRecord(col)
	newRec3.Set("title", "original")
	newRec3.Set("content", "changed body")
	newRec3.Set("status", "published")
	if !ShouldSnapshot(oldRec, newRec3) {
		t.Error("should snapshot when content changed")
	}

	// Status changed → snapshot
	newRec4 := core.NewRecord(col)
	newRec4.Set("title", "original")
	newRec4.Set("content", "original body")
	newRec4.Set("status", "draft")
	if !ShouldSnapshot(oldRec, newRec4) {
		t.Error("should snapshot when status changed")
	}
}

func TestCleanup(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)

	post := createTestPost(t, app, "title", "content", "published")

	// Create 5 revisions
	for i := range 5 {
		if err := mgr.CaptureBeforeUpdate(post, ReasonAutoSave, ""); err != nil {
			t.Fatal(err)
		}
		post.Set("title", "v"+string(rune('0'+i+1)))
		if err := app.Save(post); err != nil {
			t.Fatal(err)
		}
		time.Sleep(10 * time.Millisecond)
	}

	revs, _ := mgr.List(post.Id, 10)
	if len(revs) != 5 {
		t.Fatalf("expected 5 revisions before cleanup, got %d", len(revs))
	}

	// Cleanup: keep only 3
	if err := mgr.Cleanup(post.Id, 3); err != nil {
		t.Fatalf("Cleanup: %v", err)
	}

	revs, _ = mgr.List(post.Id, 10)
	if len(revs) != 3 {
		t.Fatalf("expected 3 revisions after cleanup, got %d", len(revs))
	}

	// Verify oldest were deleted (remaining should be the 3 newest: v2, v3, v4)
	snap0, _ := ExtractSnapshot(revs[0])
	if snap0.Title != "v4" {
		t.Errorf("newest remaining should have snapshot v4, got %q", snap0.Title)
	}
}

func TestExtractSnapshot(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)

	post := createTestPost(t, app, "Test", "Body", "published")
	if err := mgr.CaptureBeforeUpdate(post, ReasonManual, ""); err != nil {
		t.Fatal(err)
	}

	revs, _ := mgr.List(post.Id, 1)
	if len(revs) == 0 {
		t.Fatal("no revision found")
	}

	snap, err := ExtractSnapshot(revs[0])
	if err != nil {
		t.Fatalf("ExtractSnapshot: %v", err)
	}

	if snap.Title != "Test" || snap.Content != "Body" || snap.Status != "published" {
		t.Errorf("snapshot mismatch: %+v", snap)
	}

	// Verify raw JSON is valid
	rawJSON := revs[0].GetString("snapshot")
	var check map[string]any
	if err := json.Unmarshal([]byte(rawJSON), &check); err != nil {
		t.Errorf("snapshot JSON invalid: %v", err)
	}
}

func setRetention(t *testing.T, app core.App, field string, v any) {
	t.Helper()
	siteRec, err := app.FindFirstRecordByFilter("site", "")
	if err != nil {
		t.Fatalf("site get: %v", err)
	}
	siteRec.Set(field, v)
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("site save: %v", err)
	}
}

// TestRetentionConfig 钉住配置语义(顶层字段 site.revisionsRetention,
// admin 设置页既有编辑器):缺省 50;0/缺省值=50;负数=不限。
func TestRetentionConfig(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)

	if got := mgr.MaxKeep(); got != 50 {
		t.Fatalf("default retention = %d, want 50", got)
	}
	setRetention(t, app, "revisionsRetention", 2)
	if got := mgr.MaxKeep(); got != 2 {
		t.Fatalf("configured retention = %d, want 2", got)
	}
	setRetention(t, app, "revisionsRetention", 0)
	if got := mgr.MaxKeep(); got != 50 {
		t.Fatalf("zero retention = %d, want 50 (default)", got)
	}
	setRetention(t, app, "revisionsRetention", -5)
	if got := mgr.MaxKeep(); got != 0 {
		t.Fatalf("negative retention = %d, want 0 (unlimited)", got)
	}
}

// TestRevisionsEnabledGate 钉住开关:site.revisionsEnabled=false 时更新
// 钩子不捕获修订(admin 设置页「启用」此前只有 UI 没有执行面)。
func TestRevisionsEnabledGate(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)
	post := createTestPost(t, app, "Original", "Hello world", "published")
	setRetention(t, app, "revisionsEnabled", false)

	postsCol, err := app.FindCollectionByNameOrId("posts")
	if err != nil {
		t.Fatalf("posts collection: %v", err)
	}
	ev := &core.RecordRequestEvent{
		Record:     post,
		Collection: postsCol,
		RequestEvent: &core.RequestEvent{
			App:      app,
			Request:  httptest.NewRequest("PATCH", "/api/collections/posts/records/"+post.Id, nil),
			Response: httptest.NewRecorder(),
		},
	}
	if err := app.OnRecordUpdateRequest("posts").Trigger(ev, func(e *core.RecordRequestEvent) error { return e.Next() }); err != nil {
		t.Fatalf("trigger update hook: %v", err)
	}
	revs, err := mgr.List(post.Id, 10)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(revs) != 0 {
		t.Fatalf("revisions with revisionsEnabled=false = %d, want 0", len(revs))
	}
}

// TestRetentionTrimsOnUpdateHook 钉住接线:post 更新钩子捕获修订后按
// site.revisionsRetention 裁剪(修复「Cleanup 死代码、修订无限增长」缺口)。
func TestRetentionTrimsOnUpdateHook(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)
	post := createTestPost(t, app, "Original", "Hello world", "published")
	setRetention(t, app, "revisionsRetention", 2)

	postsCol, err := app.FindCollectionByNameOrId("posts")
	if err != nil {
		t.Fatalf("posts collection: %v", err)
	}
	trigger := func(nextTitle string) {
		updated := post.Fresh()
		updated.Set("title", nextTitle)
		ev := &core.RecordRequestEvent{
			Record:     updated,
			Collection: postsCol,
			RequestEvent: &core.RequestEvent{
				App:      app,
				Request:  httptest.NewRequest("PATCH", "/api/collections/posts/records/"+post.Id, nil),
				Response: httptest.NewRecorder(),
			},
		}
		if err := app.OnRecordUpdateRequest("posts").Trigger(ev, func(e *core.RecordRequestEvent) error { return e.Next() }); err != nil {
			t.Fatalf("trigger update hook: %v", err)
		}
	}

	for i := 0; i < 4; i++ {
		trigger(fmt.Sprintf("Updated-%d", i+1))
	}
	revs, err := mgr.List(post.Id, 10)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(revs) != 2 {
		t.Fatalf("revisions after 4 updates with maxKeep=2 = %d, want 2", len(revs))
	}
}

// TestRejectedUpdateDoesNotCaptureOrPrune 钉住 CORN-17 #05:下游拒绝更新时
// 不得写入新快照、也不得执行 Cleanup 淘汰仅存的可恢复历史。
func TestRejectedUpdateDoesNotCaptureOrPrune(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)
	post := createTestPost(t, app, "v1", "body-v1", "published")
	setRetention(t, app, "revisionsRetention", 1)

	// Pre-seed history "v1" and advance post to "v2".
	if err := mgr.CaptureBeforeUpdate(post, ReasonManual, ""); err != nil {
		t.Fatalf("capture v1: %v", err)
	}
	post.Set("title", "v2")
	post.Set("content", "body-v2")
	if err := app.Save(post); err != nil {
		t.Fatalf("save v2: %v", err)
	}
	time.Sleep(15 * time.Millisecond)

	postsCol, err := app.FindCollectionByNameOrId("posts")
	if err != nil {
		t.Fatalf("posts collection: %v", err)
	}
	updated := post.Fresh()
	updated.Set("title", "v3-rejected")
	ev := &core.RecordRequestEvent{
		Record:     updated,
		Collection: postsCol,
		RequestEvent: &core.RequestEvent{
			App:      app,
			Request:  httptest.NewRequest("PATCH", "/api/collections/posts/records/"+post.Id, nil),
			Response: httptest.NewRecorder(),
		},
	}
	wantErr := errors.New("downstream rejected")
	err = app.OnRecordUpdateRequest("posts").Trigger(ev, func(e *core.RecordRequestEvent) error {
		return wantErr
	})
	if !errors.Is(err, wantErr) {
		t.Fatalf("expected error %v, got %v", wantErr, err)
	}

	revs, err := mgr.List(post.Id, 10)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(revs) != 1 {
		t.Fatalf("revisions after rejected update = %d, want 1", len(revs))
	}
	snap, err := ExtractSnapshot(revs[0])
	if err != nil {
		t.Fatalf("extract: %v", err)
	}
	if snap.Title != "v1" {
		t.Fatalf("recoverable history v1 evicted on rejected update; got %q", snap.Title)
	}
}

// TestNoOpUpdateSkipsCaptureAndPrune 钉住无实质改动(title/content/status 均未变)
// 不产生重复快照，也不挤掉既有历史。
func TestNoOpUpdateSkipsCaptureAndPrune(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)
	post := createTestPost(t, app, "v1", "body-v1", "published")
	setRetention(t, app, "revisionsRetention", 1)

	if err := mgr.CaptureBeforeUpdate(post, ReasonManual, ""); err != nil {
		t.Fatalf("capture v1: %v", err)
	}
	post.Set("title", "v2")
	if err := app.Save(post); err != nil {
		t.Fatalf("save v2: %v", err)
	}
	time.Sleep(15 * time.Millisecond)

	postsCol, err := app.FindCollectionByNameOrId("posts")
	if err != nil {
		t.Fatalf("posts collection: %v", err)
	}
	noopRec := post.Fresh()
	noopRec.Set("viewCount", 42)
	ev := &core.RecordRequestEvent{
		Record:     noopRec,
		Collection: postsCol,
		RequestEvent: &core.RequestEvent{
			App:      app,
			Request:  httptest.NewRequest("PATCH", "/api/collections/posts/records/"+post.Id, nil),
			Response: httptest.NewRecorder(),
		},
	}
	if err := app.OnRecordUpdateRequest("posts").Trigger(ev, func(e *core.RecordRequestEvent) error { return e.Next() }); err != nil {
		t.Fatalf("trigger noop update: %v", err)
	}

	revs, err := mgr.List(post.Id, 10)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(revs) != 1 {
		t.Fatalf("revisions after no-op update = %d, want 1", len(revs))
	}
	snap, err := ExtractSnapshot(revs[0])
	if err != nil {
		t.Fatalf("extract: %v", err)
	}
	if snap.Title != "v1" {
		t.Fatalf("history v1 evicted by no-op update; got %q", snap.Title)
	}
}

// TestCleanupSkippedWhenSiteUnreadable 钉住 fail-closed 分支:site 记录
// 读不到时捕获照常、裁剪跳过——瞬时读失败不得用缺省 50 触发超裁
// (与 backupKeep 读失败跳过同姿态)。retention=2 且 51 次更新后仍
// 应有 51 份:site 在场会裁到 2,旧 fail-open 行为会裁到 50。
func TestCleanupSkippedWhenSiteUnreadable(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)
	post := createTestPost(t, app, "Original", "Hello world", "published")
	setRetention(t, app, "revisionsRetention", 2)

	siteRec, err := app.FindFirstRecordByFilter("site", "")
	if err != nil {
		t.Fatalf("find site: %v", err)
	}
	if err := app.Delete(siteRec); err != nil {
		t.Fatalf("delete site record: %v", err)
	}

	postsCol, err := app.FindCollectionByNameOrId("posts")
	if err != nil {
		t.Fatalf("posts collection: %v", err)
	}
	for i := 0; i < 51; i++ {
		updated := post.Fresh()
		updated.Set("title", fmt.Sprintf("Updated-%d", i+1))
		ev := &core.RecordRequestEvent{
			Record:     updated,
			Collection: postsCol,
			RequestEvent: &core.RequestEvent{
				App:      app,
				Request:  httptest.NewRequest("PATCH", "/api/collections/posts/records/"+post.Id, nil),
				Response: httptest.NewRecorder(),
			},
		}
		if err := app.OnRecordUpdateRequest("posts").Trigger(ev, func(e *core.RecordRequestEvent) error { return e.Next() }); err != nil {
			t.Fatalf("trigger update hook: %v", err)
		}
	}
	revs, err := mgr.List(post.Id, 100)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(revs) != 51 {
		t.Fatalf("revisions with site unreadable = %d, want 51 (captured, not pruned)", len(revs))
	}
}

// TestListSortsBeforeLimit guards CORN-17 #124: List(postID, limit) must sort
// newest-first in SQL before applying LIMIT so small limits return the latest
// revision instead of the oldest rows.
func TestListSortsBeforeLimit(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)
	post := createTestPost(t, app, "v1", "body-1", "published")

	for i, title := range []string{"rev-oldest", "rev-middle", "rev-newest"} {
		if i > 0 {
			time.Sleep(15 * time.Millisecond)
		}
		post.Set("title", title)
		if err := mgr.CaptureBeforeUpdate(post, ReasonManual, ""); err != nil {
			t.Fatalf("capture %s: %v", title, err)
		}
	}

	got, err := mgr.List(post.Id, 1)
	if err != nil {
		t.Fatalf("List(1): %v", err)
	}
	if len(got) != 1 {
		t.Fatalf("len(List(1)) = %d, want 1", len(got))
	}
	snap, err := ExtractSnapshot(got[0])
	if err != nil {
		t.Fatalf("ExtractSnapshot: %v", err)
	}
	if snap.Title != "rev-newest" {
		t.Fatalf("List(1) returned %q, want newest %q", snap.Title, "rev-newest")
	}
}
