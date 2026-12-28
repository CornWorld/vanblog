// Package revisions provides article version history using a git-like model.
//
// Design philosophy (inspired by git):
//   - Every save creates an immutable snapshot of the old state (like a git object)
//   - Restore creates a NEW revision with reason="restore" (like git revert creates a new commit)
//   - Revisions are never mutated; the current state lives in the posts table
//   - Diff is optional metadata for faster frontend rendering
package revisions

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"slices"

	"github.com/cornworld/vanblog/internal/site"
	"github.com/pocketbase/dbx"

	"github.com/pocketbase/pocketbase/core"
)

// RevisionReason describes why a revision was created.
type RevisionReason string

const (
	ReasonAutoSave RevisionReason = "auto-save" // periodic autosave
	ReasonManual   RevisionReason = "manual"    // user clicked "save version"
	ReasonPublish  RevisionReason = "publish"   // status changed to published
	ReasonRestore  RevisionReason = "restore"   // restored from a previous version
	ReasonImport   RevisionReason = "import"    // data migration
)

// Snapshot captures the complete state of a post at a point in time.
// This is like a git blob — immutable once written.
type Snapshot struct {
	Title   string `json:"title"`
	Content string `json:"content"`
	Status  string `json:"status"`
}

// Manager handles revision operations against a PocketBase app.
type Manager struct {
	app core.App
}

// New creates a revision Manager and registers its pb hook subscriptions.
//
// Hook: OnRecordUpdateRequest("posts") — fires before any post update HTTP
// request. We snapshot the *current* (pre-update) state so it's preserved
// as an immutable revision before the new state overwrites it.
func New(app core.App) *Manager {
	m := &Manager{app: app}
	app.OnRecordUpdateRequest("posts").BindFunc(m.snapshotBeforePostUpdate)
	return m
}

// snapshotBeforePostUpdate captures the current post state as a revision
// when an HTTP update succeeds. The pre-update DB record is read before
// e.Next(), while writing the revision and pruning retention run strictly
// AFTER e.Next() succeeds so failed/rejected updates never evict history.
// Failures are logged but non-fatal — a missing revision is better than a
// blocked post save.
func (m *Manager) snapshotBeforePostUpdate(e *core.RecordRequestEvent) error {
	siteRec, err := site.Get(m.app)
	if err != nil {
		// 读不到站点配置:保持捕获(缺省行为),跳过裁剪。
		siteRec = nil
	}
	if siteRec != nil && !siteRec.GetBool("revisionsEnabled") {
		// 站点设置「修订:启用」关闭 → 不捕获(site.astro 的开关此前
		// 只有 UI 没有执行面,2026-09-18 接线)。
		return e.Next()
	}
	oldRecord, oldErr := m.app.FindRecordById("posts", e.Record.Id)
	if err := e.Next(); err != nil {
		return err
	}
	if oldErr == nil && oldRecord != nil && ShouldSnapshot(oldRecord, e.Record) {
		if err := m.CaptureBeforeUpdate(oldRecord, ReasonAutoSave, ""); err != nil {
			slog.Warn("[revisions] capture failed", "post", e.Record.Id, "err", err)
		} else if siteRec != nil {
			// 保留策略:裁剪到 site.revisionsRetention。修订删除是数据面
			// (归 Go),数值是偏好(归站点配置,admin 设置页既有编辑器,
			// 运行时读取)。复用上面已取的 siteRec——MaxKeep() 会再查一次。
			// 读不到站点配置时跳过裁剪(fail-closed):缺省 50 可能比用户
			// 配置的 revisionsRetention 更狠,瞬时读失败不该触发超裁
			// (与 backups 裁剪的 backupKeep 姿态一致);下次更新自然重试。
			if err := m.Cleanup(e.Record.Id, maxKeepFrom(siteRec)); err != nil {
				slog.Warn("[revisions] cleanup failed", "post", e.Record.Id, "err", err)
			}
		}
	}
	return nil
}

// defaultMaxKeep 与 init 迁移/admin 设置页的缺省一致(50)。此前修订
// 保留是「schema+UI 完整、Go 零执行」的无主缺口——Cleanup 死代码。
const defaultMaxKeep = 50

// MaxKeep reads site.revisionsRetention (top-level field, NOT
// displayOptions——该字段自 init 迁移即存在,admin 设置页可编辑)。
// Absent/zero → defaultMaxKeep;<0 → 0(= 不限,Cleanup 对 <=0 是 no-op)。
// 已持有 site 记录的调用方用 maxKeepFrom,避免重复查询。
func (m *Manager) MaxKeep() int {
	rec, err := site.Get(m.app)
	if err != nil {
		return defaultMaxKeep
	}
	return maxKeepFrom(rec)
}

func maxKeepFrom(siteRec *core.Record) int {
	v := int(siteRec.GetFloat("revisionsRetention"))
	if v == 0 {
		return defaultMaxKeep
	}
	if v < 0 {
		return 0 // unlimited
	}
	return v
}

// CaptureBeforeUpdate takes a snapshot of the current (pre-update) post state
// and writes it as a revision. Call this BEFORE applying the update.
//
// This is the core of the git-like model:
//  1. Read current post from DB (old state)
//  2. Serialize to Snapshot
//  3. Write as immutable revision record
//  4. The caller then proceeds with the update (new state overwrites posts)
//
// If the post has no meaningful changes (e.g. just viewCount update),
// the caller should skip this call via ShouldSnapshot().
func (m *Manager) CaptureBeforeUpdate(post *core.Record, reason RevisionReason, actorID string) error {
	snap := Snapshot{
		Title:   post.GetString("title"),
		Content: post.GetString("content"),
		Status:  post.GetString("status"),
	}

	snapJSON, err := json.Marshal(snap)
	if err != nil {
		return fmt.Errorf("revisions: failed to marshal snapshot: %w", err)
	}

	col, err := m.app.FindCollectionByNameOrId("revisions")
	if err != nil {
		return fmt.Errorf("revisions: collection not found: %w", err)
	}

	record := core.NewRecord(col)
	record.Set("target", post.Id)
	record.Set("snapshot", json.RawMessage(snapJSON))
	record.Set("reason", string(reason))
	if actorID != "" {
		record.Set("authoredBy", actorID)
	}

	if err := m.app.Save(record); err != nil {
		return fmt.Errorf("revisions: failed to save revision: %w", err)
	}

	return nil
}

// ShouldSnapshot determines if a field change warrants creating a revision.
// Trivial changes (viewCount, lastVisitedAt) should NOT create revisions,
// just like git doesn't commit on every file stat update.
func ShouldSnapshot(oldPost, newPost *core.Record) bool {
	// Only snapshot when content-meaningful fields change
	fields := []string{"title", "content", "status"}
	for _, f := range fields {
		if oldPost.GetString(f) != newPost.GetString(f) {
			return true
		}
	}
	return false
}

// List returns revisions for a post, most recent first.
func (m *Manager) List(postID string, limit int) ([]*core.Record, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	records, err := m.app.FindRecordsByFilter(
		"revisions", "target={:postID}", "-created,-id", limit, 0,
		dbx.Params{"postID": postID},
	)
	if err != nil {
		return nil, fmt.Errorf("revisions: query failed: %w", err)
	}
	// Keep explicit stable tiebreaking in case created timestamps match down to the ms.
	slices.SortStableFunc(records, func(a, b *core.Record) int {
		if t := a.GetDateTime("created").Time().Compare(b.GetDateTime("created").Time()); t != 0 {
			return -t // descending: newer first
		}
		if a.Id > b.Id {
			return -1
		}
		if a.Id < b.Id {
			return 1
		}
		return 0
	})
	return records, nil
}

// Get retrieves a specific revision by ID.
func (m *Manager) Get(revisionID string) (*core.Record, error) {
	record, err := m.app.FindRecordById("revisions", revisionID)
	if err != nil {
		return nil, fmt.Errorf("revisions: not found: %w", err)
	}
	return record, nil
}

// Restore applies a revision's snapshot back to the post.
//
// Git-like semantics:
//   - This does NOT delete or revert any revision
//   - It creates a NEW revision capturing the current state (reason="restore")
//   - Then applies the old snapshot to the post
//   - The history is a linear, append-only log — you can always see what happened
//
// The caller (HTTP hook) should call this within OnRecordUpdateRequest,
// so the restore itself triggers CaptureBeforeUpdate for the current state.
func (m *Manager) Restore(revisionID string, actorID string) error {
	revision, err := m.Get(revisionID)
	if err != nil {
		return err
	}

	postID := revision.GetString("target")
	post, err := m.app.FindRecordById("posts", postID)
	if err != nil {
		return fmt.Errorf("revisions: target post not found: %w", err)
	}

	// 1. Capture current state BEFORE restoring (git revert creates a new commit)
	if err := m.CaptureBeforeUpdate(post, ReasonRestore, actorID); err != nil {
		return fmt.Errorf("revisions: failed to capture pre-restore state: %w", err)
	}

	// 2. Parse the snapshot
	snapJSON := revision.GetString("snapshot")
	var snap Snapshot
	if err := json.Unmarshal([]byte(snapJSON), &snap); err != nil {
		return fmt.Errorf("revisions: failed to parse snapshot: %w", err)
	}

	// 3. Apply snapshot to post
	post.Set("title", snap.Title)
	post.Set("content", snap.Content)
	post.Set("status", snap.Status)

	if err := m.app.Save(post); err != nil {
		return fmt.Errorf("revisions: failed to restore post: %w", err)
	}

	return nil
}

// Cleanup enforces the retention policy by deleting old revisions.
// Called periodically (e.g. daily cron) or after each capture.
func (m *Manager) Cleanup(postID string, maxKeep int) error {
	if maxKeep <= 0 {
		return nil // unlimited retention
	}

	records, err := m.app.FindRecordsByFilter(
		"revisions",
		"target={:pid}",
		"",
		0,
		0,
		dbx.Params{"pid": postID},
	)
	if err != nil {
		return fmt.Errorf("revisions: cleanup query failed: %w", err)
	}

	// Sort newest first, then delete everything after maxKeep
	// Sort newest first: by created time, with id as tiebreaker for same-millisecond entries
	slices.SortStableFunc(records, func(a, b *core.Record) int {
		if t := a.GetDateTime("created").Time().Compare(b.GetDateTime("created").Time()); t != 0 {
			return -t // descending: newer first
		}
		if a.Id > b.Id {
			return -1
		}
		if a.Id < b.Id {
			return 1
		}
		return 0
	})

	if len(records) <= maxKeep {
		return nil // within limit
	}

	// Delete oldest records beyond maxKeep
	for i := maxKeep; i < len(records); i++ {
		if err := m.app.Delete(records[i]); err != nil {
			// Log but continue — partial cleanup is better than none
			continue
		}
	}

	return nil
}

// ExtractSnapshot parses the snapshot JSON from a revision record.
func ExtractSnapshot(record *core.Record) (*Snapshot, error) {
	snapJSON := record.GetString("snapshot")
	var snap Snapshot
	if err := json.Unmarshal([]byte(snapJSON), &snap); err != nil {
		return nil, fmt.Errorf("revisions: invalid snapshot JSON: %w", err)
	}
	return &snap, nil
}
