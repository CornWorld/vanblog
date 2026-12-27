// Package article provides article-specific business logic
// that goes beyond pb's automatic CRUD API.
package article

import (
	"cmp"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/cornworld/vanblog/internal/audit"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// canManagePosts returns true if the request's auth record is admin or has
// the article:update permission (or "all"). Returns false for anonymous.
func canManagePosts(auth *core.Record) bool {
	if auth == nil {
		return false
	}
	if auth.GetString("role") == "admin" {
		return true
	}
	for _, p := range auth.GetStringSlice("permissions") {
		if p == "article:update" || p == "all" {
			return true
		}
	}
	return false
}

// canDeletePosts gates *physical* deletion (purge): admin or article:delete.
// Tighter than canManagePosts because purge is irreversible — restoring a
// soft-deleted post is a normal editor action, but permanently removing one
// is a destructive operation that warrants its own permission bit.
func canDeletePosts(auth *core.Record) bool {
	if auth == nil {
		return false
	}
	if auth.GetString("role") == "admin" {
		return true
	}
	for _, p := range auth.GetStringSlice("permissions") {
		if p == "article:delete" || p == "all" {
			return true
		}
	}
	return false
}

// Manager handles article operations.
type Manager struct {
	app core.App
	// unlockAttempts throttles failed password guesses on /posts/{id}/unlock.
	unlockAttempts attemptLimiter
}

// New creates an article Manager and registers its pb hook subscriptions.
//
// Hooks:
//   - OnRecordAfterCreateSuccess/UpdateSuccess/DeleteSuccess("posts"):
//     invalidate Astro SSR cache so readers see the change immediately.
//   - OnServe: register /api/vanblog/timeline and /api/vanblog/search.
//   - OnServe: start the durable revalidate retry loop (see
//     startRevalidateRetry — replays failed cache invalidations).
func New(app core.App) *Manager {
	m := &Manager{app: app}
	RegisterContentHygieneHooks(app)
	m.handlePostsCacheInvalidation(app)
	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		se.Router.GET("/api/vanblog/timeline", m.handleTimelineEndpoint)
		se.Router.GET("/api/vanblog/search", m.handleSearchEndpoint)
		se.Router.GET("/api/vanblog/posts/trash", m.handleTrashEndpoint)
		se.Router.POST("/api/vanblog/posts/{id}/restore", m.handleRestoreEndpoint)
		se.Router.POST("/api/vanblog/posts/{id}/unlock", m.handleUnlock)
		se.Router.POST("/api/vanblog/posts/{id}/purge", m.handlePurgeEndpoint)
		startRevalidateRetry(se.App)
		return se.Next()
	})
	return m
}

// handlePostsCacheInvalidation wires Astro cache revalidation to posts CRUD.
// Each handler runs in a goroutine so the request isn't blocked on Astro's
// response.
func (m *Manager) handlePostsCacheInvalidation(app core.App) {
	invalidate := func() { goRevalidate(app, []string{"posts", "feed"}) }
	app.OnRecordAfterCreateSuccess("posts").BindFunc(func(e *core.RecordEvent) error {
		invalidate()
		return e.Next()
	})
	app.OnRecordAfterUpdateSuccess("posts").BindFunc(func(e *core.RecordEvent) error {
		invalidate()
		return e.Next()
	})
	app.OnRecordAfterDeleteSuccess("posts").BindFunc(func(e *core.RecordEvent) error {
		invalidate()
		return e.Next()
	})
	// 失效通知本体(go revalidateAstroCache)保持 Go 层。失败进入
	// pb_data/revalidate.pending.json 持久重试(astro_revalidate.go)——
	// 原每日自愈 cron(pb_hooks/selfheal.pb.js)已被它取代并删除。
}

func (m *Manager) handleTimelineEndpoint(e *core.RequestEvent) error {
	timeline, err := m.GetTimeline()
	if err != nil {
		return e.JSON(http.StatusInternalServerError, err.Error())
	}
	return e.JSON(http.StatusOK, timeline)
}

func (m *Manager) handleSearchEndpoint(e *core.RequestEvent) error {
	q := e.Request.URL.Query().Get("q")
	if q == "" {
		return e.JSON(http.StatusBadRequest, "missing param 'q'")
	}
	results, err := m.Search(q, 20)
	if err != nil {
		return e.JSON(http.StatusInternalServerError, err.Error())
	}
	return e.JSON(http.StatusOK, results)
}

// TimelineEntry represents articles grouped by year and month.
type TimelineEntry struct {
	Year   int            `json:"year"`
	Count  int            `json:"count"`
	Months []MonthSummary `json:"months"`
}

// MonthSummary represents articles in a single month.
type MonthSummary struct {
	Month  int           `json:"month"`
	Count  int           `json:"count"`
	Titles []PostSummary `json:"titles"`
}

// PostSummary is a lightweight article representation.
type PostSummary struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Pathname  string `json:"pathname"`
	CreatedAt string `json:"createdAt"`
}

// SearchResult represents a search hit.
type SearchResult struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Path  string `json:"path"`
	// Summary is a plain-text excerpt centered on the first query match (or
	// leading prose when the match is title-only).
	Summary string `json:"summary,omitempty"`
	// CreatedAt (YYYY-MM-DD) feeds the theme's search-result list date column
	// (vendor ArticleList renders dayjs(createdAt)).
	CreatedAt string `json:"createdAt"`
}

// GetTimeline returns published articles grouped by year → month.
// This replaces the original article.provider.ts getTimeLineInfo().
func (m *Manager) GetTimeline() ([]TimelineEntry, error) {
	records, err := FindPublicPosts(m.app, "", "-created", 0, 0, nil)
	if err != nil {
		return nil, fmt.Errorf("article: timeline query failed: %w", err)
	}

	// Group by year → month
	type monthKey struct{ year, month int }

	yearMap := map[int]map[monthKey][]PostSummary{}
	yearOrder := []int{}

	for _, r := range records {
		created := r.GetDateTime("created").Time()
		y := created.Year()
		mk := monthKey{y, int(created.Month())}

		if _, ok := yearMap[y]; !ok {
			yearMap[y] = map[monthKey][]PostSummary{}
			yearOrder = append(yearOrder, y)
		}
		yearMap[y][mk] = append(yearMap[y][mk], PostSummary{
			ID:        r.Id,
			Title:     r.GetString("title"),
			Pathname:  r.GetString("pathname"),
			CreatedAt: created.Format("2006-01-02"),
		})
	}

	// Build sorted result
	result := make([]TimelineEntry, 0, len(yearOrder))
	for _, y := range yearOrder {
		entry := TimelineEntry{Year: y}
		months := yearMap[y]
		monthKeys := make([]monthKey, 0, len(months))
		for k := range months {
			monthKeys = append(monthKeys, k)
		}
		// Sort months descending
		slices.SortFunc(monthKeys, func(a, b monthKey) int {
			return cmp.Compare(b.month, a.month)
		})

		for _, mk := range monthKeys {
			summaries := months[mk]
			entry.Months = append(entry.Months, MonthSummary{
				Month:  mk.month,
				Count:  len(summaries),
				Titles: summaries,
			})
			entry.Count += len(summaries)
		}
		result = append(result, entry)
	}

	return result, nil
}

// Search performs a simple LIKE search across title and content.
// For a production blog with many articles, consider SQLite FTS5,
// but LIKE is sufficient for personal blogs (< 10k articles).
func (m *Manager) Search(query string, limit int) ([]SearchResult, error) {
	query = strings.TrimSpace(query)
	if query == "" {
		return []SearchResult{}, nil
	}
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}

	// Query title matches first so newer body-only matches can never crowd out
	// older exact/title hits before the limit cap is applied.
	titleRecords, err := FindPublicPosts(m.app, "title~{:query}",
		"-created", limit, 0, dbx.Params{"query": query})
	if err != nil {
		return nil, fmt.Errorf("article: search title query failed: %w", err)
	}

	results := make([]SearchResult, 0, limit)
	seen := make(map[string]struct{}, len(titleRecords))
	toHit := func(r *core.Record) SearchResult {
		return SearchResult{
			ID:        r.Id,
			Title:     r.GetString("title"),
			Path:      r.GetString("pathname"),
			Summary:   buildSearchSnippet(r.GetString("content"), query, searchSnippetMaxRunes),
			CreatedAt: r.GetDateTime("created").Time().Format("2006-01-02"),
		}
	}
	for _, r := range titleRecords {
		seen[r.Id] = struct{}{}
		results = append(results, toHit(r))
	}
	if len(results) >= limit {
		return results[:limit], nil
	}

	// Fill remaining slots with deduplicated content matches.
	bodyRecords, err := FindPublicPosts(m.app, "content~{:query}",
		"-created", limit+len(seen), 0, dbx.Params{"query": query})
	if err != nil {
		return nil, fmt.Errorf("article: search content query failed: %w", err)
	}
	for _, r := range bodyRecords {
		if _, dup := seen[r.Id]; dup {
			continue
		}
		seen[r.Id] = struct{}{}
		results = append(results, toHit(r))
		if len(results) >= limit {
			break
		}
	}
	return results, nil
}

// Publish changes a post's status from draft to published.
func (m *Manager) Publish(postID string) error {
	post, err := m.app.FindRecordById("posts", postID)
	if err != nil {
		return fmt.Errorf("article: post not found: %w", err)
	}

	if post.GetString("status") == "published" {
		return nil // already published, no-op
	}

	post.Set("status", "published")
	return m.app.Save(post)
}

// Unpublish changes a post's status back to draft.
func (m *Manager) Unpublish(postID string) error {
	post, err := m.app.FindRecordById("posts", postID)
	if err != nil {
		return fmt.Errorf("article: post not found: %w", err)
	}

	post.Set("status", "draft")
	return m.app.Save(post)
}

// ListTrash returns soft-deleted posts (deleted=true), newest update first.
func (m *Manager) ListTrash(limit, offset int) ([]*core.Record, error) {
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}

	records, err := m.app.FindRecordsByFilter(
		"posts",
		"deleted=true",
		"-updated",
		limit, offset,
	)
	if err != nil {
		return nil, fmt.Errorf("article: trash query failed: %w", err)
	}
	return records, nil
}

// Restore clears the soft-delete flag on a post. Returns an error if the
// post is not currently deleted so the UI can show a meaningful message.
func (m *Manager) Restore(postID string) error {
	post, err := m.app.FindRecordById("posts", postID)
	if err != nil {
		return fmt.Errorf("article: post not found: %w", err)
	}
	if !post.GetBool("deleted") {
		return fmt.Errorf("article: post %s is not deleted", postID)
	}
	post.Set("deleted", false)
	return m.app.Save(post)
}

// trashEntry is a lightweight representation of a soft-deleted post.
type trashEntry struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Status  string `json:"status"`
	Updated string `json:"updated"`
}

func (m *Manager) handleTrashEndpoint(e *core.RequestEvent) error {
	if !canManagePosts(e.Auth) {
		return e.ForbiddenError("admin or article:update required", "")
	}

	records, err := m.ListTrash(100, 0)
	if err != nil {
		return e.JSON(http.StatusInternalServerError, err.Error())
	}

	out := make([]trashEntry, 0, len(records))
	for _, r := range records {
		out = append(out, trashEntry{
			ID:      r.Id,
			Title:   r.GetString("title"),
			Status:  r.GetString("status"),
			Updated: r.GetDateTime("updated").Time().Format("2006-01-02T15:04:05Z07:00"),
		})
	}
	return e.JSON(http.StatusOK, out)
}

func (m *Manager) handleRestoreEndpoint(e *core.RequestEvent) error {
	if !canManagePosts(e.Auth) {
		return e.ForbiddenError("admin or article:update required", "")
	}

	id := e.Request.PathValue("id")
	if id == "" {
		return e.BadRequestError("missing path parameter {id}", "")
	}

	if err := m.Restore(id); err != nil {
		// "is not deleted" is a client-side mistake → 400; anything else → 500.
		if strings.Contains(err.Error(), "is not deleted") {
			return e.BadRequestError(err.Error(), "")
		}
		return e.JSON(http.StatusInternalServerError, err.Error())
	}

	// Mirror handlePostsCacheInvalidation: invalidate Astro cache async.
	goRevalidate(m.app, []string{"posts", "feed"})
	return e.JSON(http.StatusOK, map[string]any{"ok": true, "id": id})
}

// Purge permanently removes a post record. Unlike Restore, this is
// irreversible — the post and all its revisions are gone. Gated by
// canDeletePosts (admin or article:delete) rather than canManagePosts
// because of the destructive nature.
func (m *Manager) Purge(postID string) error {
	_, err := m.purgeRecord(postID)
	return err
}

func (m *Manager) purgeRecord(postID string) (*core.Record, error) {
	post, err := m.app.FindRecordById("posts", postID)
	if err != nil {
		return nil, fmt.Errorf("article: post not found: %w", err)
	}
	if !post.GetBool("deleted") {
		// Force callers through /admin/trash → purge to avoid accidentally
		// hard-deleting an active post. They must soft-delete first.
		return nil, fmt.Errorf("article: post %s is not deleted; soft-delete first", postID)
	}
	if err := m.app.Delete(post); err != nil {
		return nil, fmt.Errorf("article: purge failed: %w", err)
	}
	return post, nil
}

func (m *Manager) handlePurgeEndpoint(e *core.RequestEvent) error {
	if !canDeletePosts(e.Auth) {
		return e.ForbiddenError("admin or article:delete required", "")
	}

	id := e.Request.PathValue("id")
	if id == "" {
		return e.BadRequestError("missing path parameter {id}", "")
	}

	post, err := m.purgeRecord(id)
	if err != nil {
		if strings.Contains(err.Error(), "is not deleted") {
			return e.BadRequestError(err.Error(), "")
		}
		if strings.Contains(err.Error(), "not found") {
			return e.NotFoundError(err.Error(), "")
		}
		return e.JSON(http.StatusInternalServerError, err.Error())
	}
	audit.RecordDelete(m.app, e, "posts", post)
	goRevalidate(m.app, []string{"posts", "feed"})

	return e.JSON(http.StatusOK, map[string]any{"ok": true, "id": id})
}
