package article

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestBuildSearchSnippetCentersOnMatchAndStripsMarkdown(t *testing.T) {
	prefix := strings.Repeat("这是一段前置背景介绍文字。", 8)
	suffix := strings.Repeat("这是后续补充细节与总结。", 8)
	md := "<!-- more -->\n# 标题\n" + prefix +
		"请参考 [PocketBase 官方文档](https://pocketbase.io/docs) 中的 **SQLite WAL** 调优技巧。" +
		suffix

	got := buildSearchSnippet(md, "sqlite wal", 80)
	if !strings.Contains(got, "SQLite WAL") {
		t.Fatalf("expected snippet to contain matched term, got %q", got)
	}
	if strings.Contains(got, "https://pocketbase.io") {
		t.Fatalf("expected markdown URL stripped from snippet, got %q", got)
	}
	if !strings.HasPrefix(got, "…") || !strings.HasSuffix(got, "…") {
		t.Fatalf("expected centered excerpt with leading and trailing ellipsis, got %q", got)
	}
}

func TestBuildSearchSnippetTitleOnlyFallback(t *testing.T) {
	md := "## 概述\n" + strings.Repeat("普通正文内容，", 30)
	got := buildSearchSnippet(md, "only-in-title", 40)
	if strings.HasPrefix(got, "…") {
		t.Fatalf("leading fallback should not start with ellipsis: %q", got)
	}
	if !strings.HasSuffix(got, "…") {
		t.Fatalf("long fallback should end with ellipsis: %q", got)
	}
}

func TestSearchRanksTitleMatchesBeforeBodyMatchesAndExcludesProtected(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)

	createPost(t, app, "Astro 主题迁移笔记", "文章开头讨论了一些常见细节，最后提到 PocketBase 的钩子机制。", "published", "/body-only")
	time.Sleep(15 * time.Millisecond)
	createPost(t, app, "PocketBase 实战指南", "全面介绍 PocketBase 在博客后端的应用。", "published", "/title-match")

	// Password-protected post must never appear in search results
	r := createPost(t, app, "PocketBase 秘密草稿", "PocketBase 秘密正文", "published", "/locked-secret")
	r.Set("password", "secret123")
	if err := app.Save(r); err != nil {
		t.Fatalf("save locked post: %v", err)
	}

	hits, err := mgr.Search("PocketBase", 10)
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(hits) != 2 {
		t.Fatalf("got %d hits, want 2 (locked post excluded): %+v", len(hits), hits)
	}
	if hits[0].Path != "/title-match" {
		t.Errorf("expected title match first, got %+v", hits[0])
	}
	if hits[1].Path != "/body-only" {
		t.Errorf("expected body-only match second, got %+v", hits[1])
	}
	if !strings.Contains(hits[1].Summary, "PocketBase") {
		t.Errorf("expected body match snippet to include query, got %q", hits[1].Summary)
	}

	// Whitespace-only query returns empty slice cleanly
	empty, err := mgr.Search("   ", 10)
	if err != nil || len(empty) != 0 {
		t.Fatalf("blank query: got len=%d err=%v, want 0 nil", len(empty), err)
	}
}

// TestSearchTitleMatchNotCrowdedOutByNewerBodyMatches guards CORN-17 #35:
// an older post whose title matches must still rank first even when more than
// `limit` newer posts match only in body content.
func TestSearchTitleMatchNotCrowdedOutByNewerBodyMatches(t *testing.T) {
	app := setupApp(t)
	mgr := New(app)

	createPost(t, app, "Go Runtime Deep Dive", "generic body", "published", "/old-title-hit")
	time.Sleep(15 * time.Millisecond)
	for i := 0; i < 5; i++ {
		createPost(t, app, fmt.Sprintf("Unrelated %d", i), "mentions Go Runtime in body", "published", fmt.Sprintf("/new-body-%d", i))
	}

	hits, err := mgr.Search("Go Runtime", 3)
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(hits) != 3 {
		t.Fatalf("got %d hits, want 3", len(hits))
	}
	if hits[0].Path != "/old-title-hit" {
		t.Fatalf("older title hit crowded out: first hit = %+v", hits[0])
	}
}
