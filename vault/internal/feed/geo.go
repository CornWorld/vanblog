package feed

import (
	"cmp"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/cornworld/vanblog/internal/article"
	"github.com/cornworld/vanblog/internal/site"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

type jsonFeedAuthor struct {
	Name string `json:"name"`
}

type jsonFeedItem struct {
	ID            string           `json:"id"`
	URL           string           `json:"url"`
	Title         string           `json:"title"`
	Summary       string           `json:"summary,omitempty"`
	ContentText   string           `json:"content_text,omitempty"`
	DatePublished string           `json:"date_published,omitempty"`
	DateModified  string           `json:"date_modified,omitempty"`
	Authors       []jsonFeedAuthor `json:"authors,omitempty"`
}

type jsonFeedDoc struct {
	Version     string           `json:"version"`
	Title       string           `json:"title"`
	HomePageURL string           `json:"home_page_url,omitempty"`
	FeedURL     string           `json:"feed_url,omitempty"`
	Description string           `json:"description,omitempty"`
	Authors     []jsonFeedAuthor `json:"authors,omitempty"`
	Items       []jsonFeedItem   `json:"items"`
}

func siteInfoOrDefault(app core.App) *site.Info {
	info, err := site.GetInfo(app)
	if err != nil {
		return &site.Info{SiteName: "Vanblog", Description: "Vanblog"}
	}
	return info
}

func postURL(baseURL string, p *core.Record) string {
	path := cmp.Or(p.GetString("pathname"), "/posts/"+p.Id)
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	return strings.TrimRight(baseURL, "/") + path
}

// GenerateJSONFeed builds a JSON Feed v1.1 document from public posts.
func GenerateJSONFeed(app core.App, limit int) ([]byte, error) {
	info := siteInfoOrDefault(app)
	posts, err := article.FindPublicPosts(app, "", "-created", limit, 0, nil)
	if err != nil {
		return nil, err
	}

	var authors []jsonFeedAuthor
	if info.Author != "" {
		authors = []jsonFeedAuthor{{Name: info.Author}}
	}

	items := make([]jsonFeedItem, len(posts))
	for i, p := range posts {
		u := postURL(info.BaseURL, p)
		content := p.GetString("content")
		item := jsonFeedItem{
			ID:          u,
			URL:         u,
			Title:       p.GetString("title"),
			Summary:     singleLineExcerpt(content),
			ContentText: content,
			Authors:     authors,
		}
		if created := p.GetDateTime("created").Time(); !created.IsZero() {
			item.DatePublished = created.UTC().Format(time.RFC3339)
		}
		if updated := p.GetDateTime("updated").Time(); !updated.IsZero() {
			item.DateModified = updated.UTC().Format(time.RFC3339)
		}
		items[i] = item
	}

	base := strings.TrimRight(info.BaseURL, "/")
	doc := jsonFeedDoc{
		Version:     "https://jsonfeed.org/version/1.1",
		Title:       info.SiteName,
		HomePageURL: base,
		Description: info.Description,
		Authors:     authors,
		Items:       items,
	}
	if base != "" {
		doc.FeedURL = base + "/feed.json"
	}
	return json.MarshalIndent(doc, "", "  ")
}

// GenerateLLMsTxt builds a concise /llms.txt index following llmstxt.org.
// Strictly queries article.FindPublicPosts so locked/private posts never leak.
func GenerateLLMsTxt(app core.App) ([]byte, error) {
	info := siteInfoOrDefault(app)
	posts, err := article.FindPublicPosts(app, "", "-created", 0, 0, nil)
	if err != nil {
		return nil, err
	}

	base := strings.TrimRight(info.BaseURL, "/")
	var b strings.Builder
	fmt.Fprintf(&b, "# %s\n", info.SiteName)
	if info.Description != "" {
		fmt.Fprintf(&b, "\n> %s\n", strings.ReplaceAll(strings.TrimSpace(info.Description), "\n", " "))
	}

	b.WriteString("\n## Feeds & Discovery\n\n")
	fmt.Fprintf(&b, "- [RSS Feed](%s/feed.xml)\n", base)
	fmt.Fprintf(&b, "- [Atom Feed](%s/atom.xml)\n", base)
	fmt.Fprintf(&b, "- [JSON Feed](%s/feed.json)\n", base)
	fmt.Fprintf(&b, "- [Sitemap](%s/sitemap.xml)\n", base)
	fmt.Fprintf(&b, "- [Full Markdown Corpus](%s/llms-full.txt)\n", base)

	b.WriteString("\n## Posts\n\n")
	for _, p := range posts {
		u := postURL(info.BaseURL, p)
		summary := singleLineExcerpt(p.GetString("content"))
		if summary != "" {
			fmt.Fprintf(&b, "- [%s](%s): %s\n", p.GetString("title"), u, summary)
		} else {
			fmt.Fprintf(&b, "- [%s](%s)\n", p.GetString("title"), u)
		}
	}
	return []byte(b.String()), nil
}

// GenerateLLMsFullTxt builds /llms-full.txt containing the full raw Markdown
// corpus of all public posts. Strictly excludes locked/private/draft posts.
func GenerateLLMsFullTxt(app core.App) ([]byte, error) {
	info := siteInfoOrDefault(app)
	posts, err := article.FindPublicPosts(app, "", "-created", 0, 0, nil)
	if err != nil {
		return nil, err
	}

	var b strings.Builder
	fmt.Fprintf(&b, "# %s\n", info.SiteName)
	if info.Description != "" {
		fmt.Fprintf(&b, "\n> %s\n", strings.ReplaceAll(strings.TrimSpace(info.Description), "\n", " "))
	}

	for _, p := range posts {
		u := postURL(info.BaseURL, p)
		b.WriteString("\n---\n\n")
		fmt.Fprintf(&b, "## %s\n\n", p.GetString("title"))
		fmt.Fprintf(&b, "- URL: %s\n", u)
		if created := p.GetDateTime("created").Time(); !created.IsZero() {
			fmt.Fprintf(&b, "- Published: %s\n", created.UTC().Format(time.RFC3339))
		}
		if content := strings.TrimSpace(p.GetString("content")); content != "" {
			b.WriteString("\n")
			b.WriteString(content)
			b.WriteString("\n")
		}
	}
	return []byte(b.String()), nil
}

// GeneratePostMarkdown looks up a single public post by id or pathname slug
// (accepting both bare slugs and /post/ or /posts/ prefixed pathnames) and
// returns its canonical URL plus raw Markdown with YAML frontmatter.
// Locked, private, draft, and deleted posts are excluded via FindPublicPosts
// and return (nil, "", nil).
func GeneratePostMarkdown(app core.App, slug string) ([]byte, string, error) {
	slug = strings.TrimSpace(strings.TrimSuffix(slug, ".md"))
	if slug == "" {
		return nil, "", nil
	}
	posts, err := article.FindPublicPosts(
		app,
		"id = {:raw} || pathname = {:raw} || pathname = {:slashed} || pathname = {:postPath} || pathname = {:postsPath}",
		"",
		1,
		0,
		dbx.Params{
			"raw":       slug,
			"slashed":   "/" + slug,
			"postPath":  "/post/" + slug,
			"postsPath": "/posts/" + slug,
		},
	)
	if err != nil {
		return nil, "", err
	}
	if len(posts) == 0 {
		return nil, "", nil
	}
	p := posts[0]
	info := siteInfoOrDefault(app)
	canonical := postURL(info.BaseURL, p)

	var b strings.Builder
	b.WriteString("---\n")
	fmt.Fprintf(&b, "title: %q\n", p.GetString("title"))
	if canonical != "" {
		fmt.Fprintf(&b, "url: %q\n", canonical)
	}
	if created := p.GetDateTime("created").Time(); !created.IsZero() {
		fmt.Fprintf(&b, "published: %s\n", created.UTC().Format(time.RFC3339))
	}
	if updated := p.GetDateTime("updated").Time(); !updated.IsZero() {
		fmt.Fprintf(&b, "updated: %s\n", updated.UTC().Format(time.RFC3339))
	}
	b.WriteString("---\n\n")
	b.WriteString(strings.TrimSpace(p.GetString("content")))
	b.WriteString("\n")
	return []byte(b.String()), canonical, nil
}

func singleLineExcerpt(content string) string {
	flat := strings.Join(strings.Fields(content), " ")
	return excerpt(flat)
}
