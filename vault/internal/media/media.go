// Package media provides image/file deduplication and article image scanning.
package media

import (
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"

	"github.com/cornworld/vanblog/internal/site"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Manager handles media operations.
type Manager struct {
	app core.App
}

// New creates a media Manager and registers its pb hook subscriptions.
//
// Hooks:
//   - OnServe: push site.s3Config into pb settings so a fresh deploy with a
//     pre-populated config (backup restore, image upgrade) routes uploads to
//     S3 without requiring an admin to re-save the site record.
//   - OnRecordAfterCreateSuccess("media"): compute content-hash sign, dedup against
//     existing records, delete the newer copy if a duplicate is found.
//   - OnRecordAfterUpdateSuccess("site"): re-apply S3 backend so config edits
//     take effect on the next upload without a restart.
//   - OnRecordAfterCreateSuccess("posts") + OnRecordAfterUpdateSuccess("posts"):
//     scan post HTML for <img src> referencing media files and link them.
func New(app core.App) *Manager {
	m := &Manager{app: app}
	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		// Heal residual secret fields in the public site row (restores of
		// pre-isolation backups) before S3 config is read.
		if err := site.HealSecrets(app); err != nil {
			slog.Warn("[media] startup site secret heal failed", "err", err)
		}
		if err := ApplyS3BackendToSettings(app); err != nil {
			slog.Warn("[media] startup S3 sync failed", "err", err)
		}
		se.Router.DELETE("/api/vanblog/media/{id}", m.handleDelete)
		se.Router.POST("/api/vanblog/posts/{id}/ingest-images", m.handleIngestImages)
		return se.Next()
	})
	// Strip credential-bearing fields out of any site write so the public
	// `site` collection can never hold them again (defense in depth on top
	// of the migration). Values are parked in the admin-only site_secrets row.
	stripSiteSecrets := func(e *core.RecordRequestEvent) error {
		// Fail closed: if parking the secrets fails, rejecting the site write
		// is the only safe outcome. Proceeding would persist the
		// credential-bearing fields onto the publicly readable site row — the
		// exact leak this isolation exists to close — while the client got a
		// 200. The admin retries and sees the failure instead.
		if err := site.MoveSecretsFromRecord(m.app, e.Record); err != nil {
			return err
		}
		// Request hooks MUST hand the chain back: stopping here short-circuits
		// pb's default handler — 200 with an empty body and nothing persisted.
		// Found by the e2e journey theme-switch assertions: every admin
		// site-settings save (incl. activeTheme) was silently lost.
		return e.Next()
	}
	app.OnRecordCreateRequest("site").BindFunc(stripSiteSecrets)
	app.OnRecordUpdateRequest("site").BindFunc(stripSiteSecrets)
	app.OnRecordAfterCreateSuccess("media").BindFunc(m.dedupeOnUpload)
	app.OnRecordAfterUpdateSuccess("site").BindFunc(func(e *core.RecordEvent) error {
		go m.reapplyS3Backend()
		return e.Next()
	})
	app.OnRecordAfterCreateSuccess("posts").BindFunc(m.scanPostImages)
	app.OnRecordAfterUpdateSuccess("posts").BindFunc(m.scanPostImages)
	return m
}

// dedupeOnUpload runs after a media record is created. Computes the content
// hash sign of the uploaded file, persists it, then queries for an older
// record with the same sign. If found, the newer record (the one just
// uploaded) is deleted.
//
// Failures are logged but non-fatal — a missing dedup pass is preferable to
// blocking an upload.
func (m *Manager) dedupeOnUpload(e *core.RecordEvent) error {
	record := e.Record
	if record.GetString("file") == "" {
		return e.Next() // skip external URL records
	}
	content, err := m.ReadFileContent(record)
	if err != nil {
		slog.Warn("[media] dedup: failed to read file", "err", err)
		return e.Next()
	}
	sign := ComputeSign(content)
	record.Set("sign", sign)
	if err := m.app.Save(record); err != nil {
		slog.Warn("[media] dedup: failed to save sign", "err", err)
		return e.Next()
	}

	existing, err := findOldestDuplicate(m.app, sign, record.Id)
	if err != nil {
		slog.Warn("[media] dedup: query failed", "err", err)
		return e.Next()
	}
	if existing == nil {
		return e.Next()
	}

	// Deterministic winner: keep the older record (smaller created time).
	// pb Ids are random — adjacent uploads have ~50% chance of inverted Id
	// order, which caused the duplicate to survive half the time. `created`
	// is set by AutodateField and is monotonic per-write, so it's a reliable
	// tiebreaker. On a tie (sub-millisecond writes), fall back to
	// lexicographic Id so both contenders agree on the winner.
	existingCreated := existing.GetDateTime("created").Time()
	recordCreated := record.GetDateTime("created").Time()
	keepExisting := existingCreated.Before(recordCreated) ||
		(existingCreated.Equal(recordCreated) && existing.Id < record.Id)
	if keepExisting {
		slog.Info("[media] dedup: duplicate deleted", "existing", existing.Id, "removed", record.Id)
		if err := m.app.Delete(record); err != nil {
			slog.Warn("[media] dedup: failed to delete duplicate", "existing", existing.Id, "removed", record.Id, "err", err)
		}
	}
	return e.Next()
}

// scanPostImages links <img src> in post HTML to media records.
// Async so the post save response isn't blocked on the scan.
func (m *Manager) scanPostImages(e *core.RecordEvent) error {
	go func() {
		defer func() {
			if r := recover(); r != nil {
				slog.Error("[media] scan: recovered from panic", "post", e.Record.Id, "panic", r)
			}
		}()
		if err := m.ScanArticleImages(e.Record.Id); err != nil {
			slog.Warn("[media] scan: failed for post", "post", e.Record.Id, "err", err)
		}
	}()
	return e.Next()
}

// reapplyS3Backend pushes site.s3Config into pb settings on site update,
// so config changes take effect on the next upload without a restart.
func (m *Manager) reapplyS3Backend() {
	defer func() {
		if r := recover(); r != nil {
			slog.Error("[media] reapply S3 backend recovered from panic", "panic", r)
		}
	}()
	if err := ApplyS3BackendToSettings(m.app); err != nil {
		slog.Warn("[media] reapply S3 backend failed", "err", err)
	}
}

// findOldestDuplicate returns the deterministically oldest media record with
// the given content hash sign, optionally excluding excludeID so a freshly
// saved record never matches itself when an index orders newer rows first.
func findOldestDuplicate(app core.App, sign, excludeID string) (*core.Record, error) {
	filter := "sign={:sign}"
	params := dbx.Params{"sign": sign}
	if excludeID != "" {
		filter = "sign={:sign} && id!={:excludeID}"
		params["excludeID"] = excludeID
	}
	records, err := app.FindRecordsByFilter("media", filter, "+created,+id", 1, 0, params)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		return nil, fmt.Errorf("media: query failed: %w", err)
	}
	if len(records) == 0 {
		return nil, nil
	}
	return records[0], nil
}

// FindDuplicateByContent returns an existing media record whose stored bytes
// hash identically to data, or nil if none. Migration/ingest callers use it to
// reuse already-stored media instead of creating records the dedup hook would
// immediately delete. Stateless: does NOT call New(app) or register any hooks.
func FindDuplicateByContent(app core.App, data []byte) (*core.Record, error) {
	return findOldestDuplicate(app, ComputeSign(data), "")
}

// CheckDuplicate looks up an existing media record by content-hash sign.
// Returns the existing record if found, nil otherwise.
//
// This replaces the original static.provider.ts getOneBySign() behavior.
func (m *Manager) CheckDuplicate(fileContent []byte) (*core.Record, error) {
	return FindDuplicateByContent(m.app, fileContent)
}

// ComputeSign returns the SHA-256 hash hex string of the given content.
// This is used as the deduplication signature.
func ComputeSign(content []byte) string {
	h := sha256.Sum256(content)
	return fmt.Sprintf("%x", h)
}

// CreateRecord creates a new media record with the given parameters.
// Used after CheckDuplicate returns nil (no existing copy).
func (m *Manager) CreateRecord(
	sign string,
	staticType string,
	storageType string,
	fileType string,
	externalUrl string,
	meta []byte,
) (*core.Record, error) {
	col, err := m.app.FindCollectionByNameOrId("media")
	if err != nil {
		return nil, fmt.Errorf("media: collection not found: %w", err)
	}

	record := core.NewRecord(col)
	record.Set("sign", sign)
	record.Set("staticType", staticType)
	record.Set("storageType", storageType)
	record.Set("fileType", fileType)
	if externalUrl != "" {
		record.Set("externalUrl", externalUrl)
	}
	if meta != nil {
		record.Set("meta", meta)
	}

	if err := m.app.Save(record); err != nil {
		return nil, fmt.Errorf("media: save failed: %w", err)
	}
	return record, nil
}

// UploadOrDedup checks for duplicates first, then creates if new.
// Returns (record, isNew).
func (m *Manager) UploadOrDedup(
	fileContent []byte,
	staticType string,
	storageType string,
	fileType string,
	externalUrl string,
) (*core.Record, bool, error) {
	// Check for existing
	existing, err := m.CheckDuplicate(fileContent)
	if err != nil {
		return nil, false, err
	}
	if existing != nil {
		return existing, false, nil // duplicate, return existing
	}

	// Create new
	sign := ComputeSign(fileContent)
	record, err := m.CreateRecord(sign, staticType, storageType, fileType, externalUrl, nil)
	if err != nil {
		return nil, false, err
	}
	return record, true, nil
}
