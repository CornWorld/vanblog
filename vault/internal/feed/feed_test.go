package feed

import (
	"encoding/json"
	"encoding/xml"
	"fmt"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	_ "github.com/cornworld/vanblog/pb_migrations"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
)

func setupApp(t *testing.T) core.App {
	t.Helper()
	tmpDir, _ := os.MkdirTemp("", "pb-feed-test")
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

func createPost(t *testing.T, app core.App, title string) {
	t.Helper()
	col, _ := app.FindCollectionByNameOrId("posts")
	r := core.NewRecord(col)
	r.Set("title", title)
	r.Set("content", "body")
	r.Set("status", "published")
	r.Set("pathname", "/"+strings.ToLower(title))
	if err := app.Save(r); err != nil {
		t.Fatal(err)
	}
}

func TestGenerateRSS(t *testing.T) {
	app := setupApp(t)
	createPost(t, app, "Hello")
	createPost(t, app, "World")

	data, err := GenerateRSS(app, 10)
	if err != nil {
		t.Fatalf("GenerateRSS: %v", err)
	}
	xmlStr := string(data)
	if !strings.Contains(xmlStr, "<rss") {
		t.Error("expected RSS XML")
	}
	if !strings.Contains(xmlStr, "Hello") {
		t.Error("RSS should contain post 'Hello'")
	}
	if !strings.Contains(xmlStr, "World") {
		t.Error("RSS should contain post 'World'")
	}
}

func TestGenerateRSS_Empty(t *testing.T) {
	app := setupApp(t)

	data, err := GenerateRSS(app, 10)
	if err != nil {
		t.Fatalf("GenerateRSS empty: %v", err)
	}
	if !strings.Contains(string(data), "<rss") {
		t.Error("empty RSS should still be valid XML")
	}
}

func TestGenerateSitemap(t *testing.T) {
	app := setupApp(t)
	createPost(t, app, "PostA")
	createPost(t, app, "PostB")

	data, err := GenerateSitemap(app)
	if err != nil {
		t.Fatalf("GenerateSitemap: %v", err)
	}
	xmlStr := string(data)
	if !strings.Contains(xmlStr, "<urlset") {
		t.Error("expected sitemap XML")
	}
	if !strings.Contains(xmlStr, "posta") {
		t.Error("sitemap should contain post-a URL")
	}
}

func TestGenerateAtom(t *testing.T) {
	app := setupApp(t)
	createPost(t, app, "Atom Test")

	data, err := GenerateAtom(app, 10)
	if err != nil {
		t.Fatalf("GenerateAtom: %v", err)
	}
	if !strings.Contains(string(data), "<feed") {
		t.Error("expected Atom XML")
	}
	if !strings.Contains(string(data), "Atom Test") {
		t.Error("Atom should contain post title")
	}
}

func setFeedLimit(t *testing.T, app core.App, v int) {
	t.Helper()
	siteRec, err := app.FindFirstRecordByFilter("site", "")
	if err != nil {
		t.Fatalf("site get: %v", err)
	}
	var opts map[string]any
	if raw := siteRec.GetString("displayOptions"); raw != "" {
		_ = json.Unmarshal([]byte(raw), &opts)
	}
	if opts == nil {
		opts = map[string]any{}
	}
	opts["feedLimit"] = v
	b, _ := json.Marshal(opts)
	siteRec.Set("displayOptions", string(b))
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("site save: %v", err)
	}
}

// TestFeedLimitFromSiteConfig 钉住:RSS 路由按 displayOptions.feedLimit
// 出条目(缺省 20;越界回缺省;上界 100)。
func TestFeedLimitFromSiteConfig(t *testing.T) {
	app := setupApp(t)
	for i := 0; i < 5; i++ {
		createPost(t, app, fmt.Sprintf("Post%d", i))
	}
	s := New(app)

	serveRSSBody := func() string {
		rec := httptest.NewRecorder()
		ev := &core.RequestEvent{
			App:      app,
			Request:  httptest.NewRequest("GET", "/api/feed.xml", nil),
			Response: rec,
		}
		if err := s.serveRSS(ev); err != nil {
			t.Fatalf("serveRSS: %v", err)
		}
		return rec.Body.String()
	}
	count := func(body string) int { return strings.Count(body, "<item>") }

	// 缺省 20 → 5 篇全出。
	if got := count(serveRSSBody()); got != 5 {
		t.Fatalf("default feed items = %d, want 5", got)
	}

	// feedLimit=3 → 恰 3 条。
	setFeedLimit(t, app, 3)
	if got := count(serveRSSBody()); got != 3 {
		t.Fatalf("feed items with feedLimit=3 = %d, want 3", got)
	}

	// 越界(500 > 100)→ 回缺省 20 → 5 篇全出。
	setFeedLimit(t, app, 500)
	if got := count(serveRSSBody()); got != 5 {
		t.Fatalf("feed items with out-of-range feedLimit = %d, want 5", got)
	}

	// Atom 同规则。
	setFeedLimit(t, app, 2)
	rec := httptest.NewRecorder()
	ev := &core.RequestEvent{
		App:      app,
		Request:  httptest.NewRequest("GET", "/api/atom.xml", nil),
		Response: rec,
	}
	if err := s.serveAtom(ev); err != nil {
		t.Fatalf("serveAtom: %v", err)
	}
	if got := strings.Count(rec.Body.String(), "<entry>"); got != 2 {
		t.Fatalf("atom entries with feedLimit=2 = %d, want 2", got)
	}
}

func TestGenerateJSONFeedAndLLMs(t *testing.T) {
	app := setupApp(t)
	createPost(t, app, "Alpha")
	createPost(t, app, "Beta")

	s := New(app)

	// /feed.json
	rec := httptest.NewRecorder()
	if err := s.serveJSONFeed(&core.RequestEvent{
		App:      app,
		Request:  httptest.NewRequest("GET", "/feed.json", nil),
		Response: rec,
	}); err != nil {
		t.Fatalf("serveJSONFeed: %v", err)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/feed+json") {
		t.Errorf("JSON Feed Content-Type = %q, want application/feed+json", ct)
	}
	var doc jsonFeedDoc
	if err := json.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
		t.Fatalf("unmarshal json feed: %v", err)
	}
	if doc.Version != "https://jsonfeed.org/version/1.1" {
		t.Errorf("version = %q", doc.Version)
	}
	if len(doc.Items) != 2 {
		t.Errorf("items = %d, want 2", len(doc.Items))
	}

	// /llms.txt
	rec = httptest.NewRecorder()
	if err := s.serveLLMsTxt(&core.RequestEvent{
		App:      app,
		Request:  httptest.NewRequest("GET", "/llms.txt", nil),
		Response: rec,
	}); err != nil {
		t.Fatalf("serveLLMsTxt: %v", err)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "text/plain") {
		t.Errorf("llms.txt Content-Type = %q, want text/plain", ct)
	}
	llmsBody := rec.Body.String()
	for _, want := range []string{"/feed.xml", "/feed.json", "/llms-full.txt", "[Alpha]", "[Beta]"} {
		if !strings.Contains(llmsBody, want) {
			t.Errorf("llms.txt missing %q", want)
		}
	}

	// /llms-full.txt
	rec = httptest.NewRecorder()
	if err := s.serveLLMsFullTxt(&core.RequestEvent{
		App:      app,
		Request:  httptest.NewRequest("GET", "/llms-full.txt", nil),
		Response: rec,
	}); err != nil {
		t.Fatalf("serveLLMsFullTxt: %v", err)
	}
	fullBody := rec.Body.String()
	for _, want := range []string{"## Alpha", "## Beta", "body"} {
		if !strings.Contains(fullBody, want) {
			t.Errorf("llms-full.txt missing %q", want)
		}
	}

	// /post/{slug}.md happy path
	req := httptest.NewRequest("GET", "/post/alpha.md", nil)
	req.SetPathValue("slug", "alpha.md")
	rec = httptest.NewRecorder()
	if err := s.servePostMarkdown(&core.RequestEvent{
		App:      app,
		Request:  req,
		Response: rec,
	}); err != nil {
		t.Fatalf("servePostMarkdown: %v", err)
	}
	if rec.Code != 200 {
		t.Fatalf("servePostMarkdown status = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "text/markdown") {
		t.Errorf("Content-Type = %q, want text/markdown", ct)
	}
	if robots := rec.Header().Get("X-Robots-Tag"); robots != "noindex" {
		t.Errorf("X-Robots-Tag = %q, want noindex", robots)
	}
	if link := rec.Header().Get("Link"); !strings.Contains(link, `rel="canonical"`) {
		t.Errorf("Link = %q, want canonical rel", link)
	}
	if body := rec.Body.String(); !strings.Contains(body, `title: "Alpha"`) || !strings.Contains(body, "body") {
		t.Errorf("unexpected markdown body: %q", body)
	}

	// non-.md suffix must return 404
	req = httptest.NewRequest("GET", "/post/alpha", nil)
	req.SetPathValue("slug", "alpha")
	rec = httptest.NewRecorder()
	if err := s.servePostMarkdown(&core.RequestEvent{
		App:      app,
		Request:  req,
		Response: rec,
	}); err != nil {
		t.Fatalf("servePostMarkdown non-.md: %v", err)
	}
	if rec.Code != 404 {
		t.Errorf("non-.md status = %d, want 404", rec.Code)
	}
}

// setPostDates pins created/updated to fixed timestamps for feed-semantics
// assertions. created/updated are autodate fields: record.Set() is a no-op
// there, so use SetRaw (the supported route, see pocketbase
// core/field_autodate.go) — a value different from the stored one survives
// the autodate intercept on save.
func setPostDates(t *testing.T, app core.App, title string, fields map[string]string) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("posts")
	if err != nil {
		t.Fatalf("find posts collection: %v", err)
	}
	r, err := app.FindFirstRecordByFilter(col, "title = {:title}", dbx.Params{"title": title})
	if err != nil {
		t.Fatalf("find post %q: %v", title, err)
	}
	for k, v := range fields {
		r.SetRaw(k, v)
	}
	if err := app.Save(r); err != nil {
		t.Fatalf("save post %q: %v", title, err)
	}
}

// clearPostUpdated nulls the updated column via raw SQL. posts.updated is an
// OnUpdate-only autodate field, so pb's create interception leaves it empty
// until an update-path save runs; clearing here keeps the zero-updated state
// deterministic regardless of any later re-save.
func clearPostUpdated(t *testing.T, app core.App, title string) {
	t.Helper()
	_, err := app.DB().NewQuery("UPDATE posts SET updated = '' WHERE title = {:t}").
		Bind(dbx.Params{"t": title}).Execute()
	if err != nil {
		t.Fatalf("clear updated of %q: %v", title, err)
	}
}

// TestFeedTimestampsFollowUpdated pins the feed time semantics aligned with
// upstream rss.provider.ts (updatedAt || createdAt): item pubDate / Atom entry
// updated expose the article updated time and fall back to created when unset;
// feed-level updated is the max of item updateds. Covers: no updated, updated
// present, updated earlier than created (reported as-is, no clamping), and the
// mixed-collection max.
func TestFeedTimestampsFollowUpdated(t *testing.T) {
	app := setupApp(t)
	// Newest created, no updated -> item time falls back to created.
	createPost(t, app, "NoUpdate")
	setPostDates(t, app, "NoUpdate", map[string]string{"created": "2026-06-01 08:00:00.000Z"})
	clearPostUpdated(t, app, "NoUpdate")
	// Older created but a newer updated -> item and feed-level times take it.
	createPost(t, app, "WithUpdate")
	setPostDates(t, app, "WithUpdate", map[string]string{
		"created": "2026-05-01 08:00:00.000Z",
		"updated": "2027-01-01 00:00:00.000Z",
	})
	// Updated earlier than created -> reported as-is.
	createPost(t, app, "EarlierUpdate")
	setPostDates(t, app, "EarlierUpdate", map[string]string{
		"created": "2026-04-01 08:00:00.000Z",
		"updated": "2020-01-01 00:00:00.000Z",
	})

	rssData, err := GenerateRSS(app, 10)
	if err != nil {
		t.Fatalf("GenerateRSS: %v", err)
	}
	var rssDoc struct {
		Channel struct {
			LastBuildDate string `xml:"lastBuildDate"`
			Items         []struct {
				Title   string `xml:"title"`
				PubDate string `xml:"pubDate"`
			} `xml:"item"`
		} `xml:"channel"`
	}
	if err := xml.Unmarshal(rssData, &rssDoc); err != nil {
		t.Fatalf("unmarshal RSS: %v\n%s", err, rssData)
	}
	if want := "Fri, 01 Jan 2027 00:00:00 +0000"; rssDoc.Channel.LastBuildDate != want {
		t.Errorf("RSS lastBuildDate = %q, want %q", rssDoc.Channel.LastBuildDate, want)
	}
	rssByTitle := make(map[string]string, len(rssDoc.Channel.Items))
	for _, item := range rssDoc.Channel.Items {
		rssByTitle[item.Title] = item.PubDate
	}
	for title, want := range map[string]string{
		"NoUpdate":      "Mon, 01 Jun 2026 08:00:00 +0000", // zero updated falls back to created
		"WithUpdate":    "Fri, 01 Jan 2027 00:00:00 +0000", // updated wins over created
		"EarlierUpdate": "Wed, 01 Jan 2020 00:00:00 +0000", // updated earlier than created as-is
	} {
		if got := rssByTitle[title]; got != want {
			t.Errorf("RSS item %q pubDate = %q, want %q", title, got, want)
		}
	}

	atomData, err := GenerateAtom(app, 10)
	if err != nil {
		t.Fatalf("GenerateAtom: %v", err)
	}
	var atomDoc struct {
		Updated string `xml:"updated"`
		Entries []struct {
			Title   string `xml:"title"`
			Updated string `xml:"updated"`
		} `xml:"entry"`
	}
	if err := xml.Unmarshal(atomData, &atomDoc); err != nil {
		t.Fatalf("unmarshal Atom: %v\n%s", err, atomData)
	}
	if want := "2027-01-01T00:00:00Z"; atomDoc.Updated != want {
		t.Errorf("Atom feed updated = %q, want %q", atomDoc.Updated, want)
	}
	atomByTitle := make(map[string]string, len(atomDoc.Entries))
	for _, entry := range atomDoc.Entries {
		atomByTitle[entry.Title] = entry.Updated
	}
	for title, want := range map[string]string{
		"NoUpdate":      "2026-06-01T08:00:00Z", // zero updated falls back to created
		"WithUpdate":    "2027-01-01T00:00:00Z", // updated wins over created
		"EarlierUpdate": "2020-01-01T00:00:00Z", // updated earlier than created as-is
	} {
		if got := atomByTitle[title]; got != want {
			t.Errorf("Atom entry %q updated = %q, want %q", title, got, want)
		}
	}
}

// TestFeedsNormalizeBarePathnameAndSitemapPropagatesError guards CORN-17 #33 & #34.
func TestFeedsNormalizeBarePathnameAndSitemapPropagatesError(t *testing.T) {
	app := setupApp(t)
	siteRec, err := app.FindFirstRecordByFilter("site", "")
	if err != nil {
		t.Fatalf("site: %v", err)
	}
	siteRec.Set("baseUrl", "https://blog.example")
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("save site: %v", err)
	}

	col, _ := app.FindCollectionByNameOrId("posts")
	p := core.NewRecord(col)
	p.Set("title", "BareSlug")
	p.Set("content", "hello")
	p.Set("status", "published")
	p.Set("pathname", "dated-post") // bare slug without leading slash
	if err := app.Save(p); err != nil {
		t.Fatalf("save post: %v", err)
	}

	wantURL := "https://blog.example/dated-post"
	badURL := "https://blog.exampledated-post"

	for name, gen := range map[string]func() ([]byte, error){
		"rss":     func() ([]byte, error) { return GenerateRSS(app, 10) },
		"atom":    func() ([]byte, error) { return GenerateAtom(app, 10) },
		"sitemap": func() ([]byte, error) { return GenerateSitemap(app) },
	} {
		body, err := gen()
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		s := string(body)
		if strings.Contains(s, badURL) {
			t.Errorf("%s corrupted host with bare pathname: %s", name, s)
		}
		if !strings.Contains(s, wantURL) {
			t.Errorf("%s missing normalized URL %q: %s", name, wantURL, s)
		}
	}

	// #34: Clearing posts.ListRule makes FindPublicPosts fail; GenerateSitemap must propagate error.
	col.ListRule = nil
	if err := app.Save(col); err != nil {
		t.Fatalf("clear listRule: %v", err)
	}
	if _, err := GenerateSitemap(app); err == nil {
		t.Fatal("GenerateSitemap swallowed FindPublicPosts error instead of returning it")
	}
}
