// Package feed generates RSS/Atom feeds and sitemap data from posts.
// It combines article data + site config into feed-ready structures.
//
// All post queries go through article.FindPublicPosts — the single
// definition of public visibility (published + non-deleted + non-private +
// non-locked). Feeds must never hand-roll visibility filters.
package feed

import (
	"cmp"

	"github.com/cornworld/vanblog/internal/article"
	"github.com/cornworld/vanblog/internal/rss"
	"github.com/cornworld/vanblog/internal/site"
	"github.com/cornworld/vanblog/internal/sitemap"
	"github.com/pocketbase/pocketbase/core"
)

// GenerateRSS builds an RSS 2.0 feed from public posts + site config.
func GenerateRSS(app core.App, limit int) ([]byte, error) {
	info, err := site.GetInfo(app)
	if err != nil {
		info = &site.Info{SiteName: "Vanblog", Description: "Vanblog"}
	}

	posts, err := article.FindPublicPosts(app, "", "-created", limit, 0, nil)
	if err != nil {
		return nil, err
	}

	items := make([]rss.FeedItem, len(posts))
	for i, p := range posts {
		path := cmp.Or(p.GetString("pathname"), "/posts/"+p.Id)
		// Feed 时间语义(对齐上游 rss.provider.ts 的 updatedAt || createdAt):
		// 条目时间暴露文章 updated,缺省(零值)由 rss 层回退 created;PubDate 始终携带 created。
		items[i] = rss.FeedItem{
			Title:       p.GetString("title"),
			Link:        info.BaseURL + path,
			Description: excerpt(p.GetString("content")),
			PubDate:     p.GetDateTime("created").Time(),
			Updated:     p.GetDateTime("updated").Time(),
			GUID:        info.BaseURL + path,
			Author:      info.Author,
		}
	}

	return rss.GenerateRSS(rss.Feed{
		Title:       info.SiteName,
		Link:        info.BaseURL,
		Description: info.Description,
		Items:       items,
	})
}

// GenerateAtom builds an Atom 1.0 feed.
func GenerateAtom(app core.App, limit int) ([]byte, error) {
	info, err := site.GetInfo(app)
	if err != nil {
		info = &site.Info{SiteName: "Vanblog", Description: "Vanblog"}
	}

	posts, err := article.FindPublicPosts(app, "", "-created", limit, 0, nil)
	if err != nil {
		return nil, err
	}

	items := make([]rss.FeedItem, len(posts))
	for i, p := range posts {
		path := cmp.Or(p.GetString("pathname"), "/posts/"+p.Id)
		// 同 GenerateRSS:条目时间暴露文章 updated,零值回退 created。
		items[i] = rss.FeedItem{
			Title:       p.GetString("title"),
			Link:        info.BaseURL + path,
			Description: excerpt(p.GetString("content")),
			PubDate:     p.GetDateTime("created").Time(),
			Updated:     p.GetDateTime("updated").Time(),
			GUID:        info.BaseURL + path,
			Author:      info.Author,
		}
	}

	return rss.GenerateAtom(rss.Feed{
		Title:       info.SiteName,
		Link:        info.BaseURL,
		Description: info.Description,
		Items:       items,
	})
}

// GenerateSitemap builds a sitemap.xml from public posts + site config.
func GenerateSitemap(app core.App) ([]byte, error) {
	info, err := site.GetInfo(app)
	baseURL := ""
	if err == nil {
		baseURL = info.BaseURL
	}

	posts, _ := article.FindPublicPosts(app, "", "", 0, 0, nil)

	urls := make([]sitemap.URL, 0, len(posts)+1)
	if baseURL != "" {
		urls = append(urls, sitemap.URL{Loc: baseURL + "/", ChangeFreq: "daily", Priority: 1.0})
	}
	for _, p := range posts {
		path := cmp.Or(p.GetString("pathname"), "/posts/"+p.Id)
		urls = append(urls, sitemap.URL{
			Loc:        baseURL + path,
			LastMod:    p.GetDateTime("updated").Time(),
			ChangeFreq: "weekly",
			Priority:   0.8,
		})
	}

	return sitemap.GenerateSitemap(baseURL, urls)
}

// excerpt returns a plain-text summary of content (first 200 runes).
// Uses rune slicing to avoid splitting multi-byte UTF-8 sequences (e.g. Chinese).
func excerpt(content string) string {
	r := []rune(content)
	if len(r) <= 200 {
		return content
	}
	return string(r[:200]) + "..."
}
