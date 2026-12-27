// Package rss provides RSS 2.0 and Atom 1.0 feed generation.
package rss

import (
	"encoding/xml"
	"fmt"
	"time"
)

// Feed represents an RSS 2.0 / Atom 1.0 feed.
type Feed struct {
	Title       string
	Link        string // Site base URL
	Description string
	Items       []FeedItem
}

// FeedItem represents a single article in the feed.
type FeedItem struct {
	Title       string
	Link        string // Full URL to article
	Description string // Excerpt or summary
	PubDate     time.Time
	Updated     time.Time // Article last-update time; zero value falls back to PubDate
	Categories  []string
	GUID        string // Unique identifier (usually the Link)
	Author      string // Author email or name (optional)
}

// effectiveUpdated returns the time feeds expose per item: the article's
// last-update time when set, otherwise the created time (PubDate).
// Matches upstream rss.provider.ts (updatedAt || createdAt).
func effectiveUpdated(item FeedItem) time.Time {
	if item.Updated.IsZero() {
		return item.PubDate
	}
	return item.Updated
}

// latestUpdated returns the max effectiveUpdated across items, or the zero
// time when no item carries a non-zero timestamp. Feed-level
// updated/lastBuildDate uses this instead of the first item's date so an edit
// to an older post still bumps freshness.
func latestUpdated(items []FeedItem) time.Time {
	var latest time.Time
	for _, item := range items {
		if t := effectiveUpdated(item); !t.IsZero() && (latest.IsZero() || t.After(latest)) {
			latest = t
		}
	}
	return latest
}

// GenerateRSS produces RSS 2.0 XML.
func GenerateRSS(feed Feed) ([]byte, error) {
	type rssItem struct {
		XMLName     xml.Name `xml:"item"`
		Title       string   `xml:"title"`
		Link        string   `xml:"link"`
		Description string   `xml:"description"`
		PubDate     string   `xml:"pubDate"`
		Categories  []string `xml:"category"`
		GUID        string   `xml:"guid"`
		Author      string   `xml:"author,omitempty"`
	}

	type rssChannel struct {
		XMLName       xml.Name  `xml:"channel"`
		Title         string    `xml:"title"`
		Link          string    `xml:"link"`
		Description   string    `xml:"description"`
		LastBuildDate string    `xml:"lastBuildDate"`
		Items         []rssItem `xml:"item"`
	}

	type rssDoc struct {
		XMLName xml.Name   `xml:"rss"`
		Version string     `xml:"version,attr"`
		Channel rssChannel `xml:"channel"`
	}

	items := make([]rssItem, len(feed.Items))
	for i, item := range feed.Items {
		pubDate := effectiveUpdated(item).Format(time.RFC1123Z)
		items[i] = rssItem{
			Title:       item.Title,
			Link:        item.Link,
			Description: item.Description,
			PubDate:     pubDate,
			Categories:  item.Categories,
			GUID:        item.GUID,
			Author:      item.Author,
		}
	}

	lastBuild := time.Now().Format(time.RFC1123Z)
	if latest := latestUpdated(feed.Items); !latest.IsZero() {
		lastBuild = latest.Format(time.RFC1123Z)
	}

	doc := rssDoc{
		Version: "2.0",
		Channel: rssChannel{
			Title:         feed.Title,
			Link:          feed.Link,
			Description:   feed.Description,
			LastBuildDate: lastBuild,
			Items:         items,
		},
	}

	output, err := xml.MarshalIndent(doc, "", "  ")
	if err != nil {
		return nil, fmt.Errorf("rss: marshal failed: %w", err)
	}
	return append([]byte(xml.Header), output...), nil
}

// GenerateAtom produces Atom 1.0 XML.
func GenerateAtom(feed Feed) ([]byte, error) {
	type atomLink struct {
		Href string `xml:"href,attr"`
	}

	type atomCategory struct {
		Term string `xml:"term,attr"`
	}

	type atomAuthor struct {
		Name string `xml:"name"`
	}

	type atomEntry struct {
		XMLName    xml.Name       `xml:"entry"`
		Title      string         `xml:"title"`
		Link       atomLink       `xml:"link"`
		ID         string         `xml:"id"`
		Updated    string         `xml:"updated"`
		Summary    string         `xml:"summary"`
		Categories []atomCategory `xml:"category"`
		Author     *atomAuthor    `xml:"author,omitempty"`
	}

	type atomFeed struct {
		XMLName xml.Name    `xml:"feed"`
		Xmlns   string      `xml:"xmlns,attr"`
		Title   string      `xml:"title"`
		Link    atomLink    `xml:"link"`
		ID      string      `xml:"id"`
		Updated string      `xml:"updated"`
		Entries []atomEntry `xml:"entry"`
	}

	entries := make([]atomEntry, len(feed.Items))
	for i, item := range feed.Items {
		cats := make([]atomCategory, len(item.Categories))
		for j, c := range item.Categories {
			cats[j] = atomCategory{Term: c}
		}
		var author *atomAuthor
		if item.Author != "" {
			author = &atomAuthor{Name: item.Author}
		}
		entries[i] = atomEntry{
			Title:      item.Title,
			Link:       atomLink{Href: item.Link},
			ID:         item.GUID,
			Updated:    effectiveUpdated(item).Format(time.RFC3339),
			Summary:    item.Description,
			Categories: cats,
			Author:     author,
		}
	}

	updated := time.Now().Format(time.RFC3339)
	if latest := latestUpdated(feed.Items); !latest.IsZero() {
		updated = latest.Format(time.RFC3339)
	}

	doc := atomFeed{
		Xmlns:   "http://www.w3.org/2005/Atom",
		Title:   feed.Title,
		Link:    atomLink{Href: feed.Link},
		ID:      feed.Link,
		Updated: updated,
		Entries: entries,
	}

	output, err := xml.MarshalIndent(doc, "", "  ")
	if err != nil {
		return nil, fmt.Errorf("rss: atom marshal failed: %w", err)
	}
	return append([]byte(xml.Header), output...), nil
}
