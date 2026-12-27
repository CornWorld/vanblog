package rss

import (
	"encoding/xml"
	"strings"
	"testing"
	"time"
)

func sampleFeed() Feed {
	return Feed{
		Title:       "My Blog",
		Link:        "https://blog.example.com",
		Description: "A tech blog",
		Items: []FeedItem{
			{
				Title:       "First Post",
				Link:        "https://blog.example.com/posts/first",
				Description: "Hello world",
				PubDate:     time.Date(2026, 1, 15, 10, 0, 0, 0, time.UTC),
				Categories:  []string{"Go", "Docker"},
				GUID:        "https://blog.example.com/posts/first",
			},
			{
				Title:       "Second Post",
				Link:        "https://blog.example.com/posts/second",
				Description: "More content",
				PubDate:     time.Date(2026, 2, 20, 14, 30, 0, 0, time.UTC),
				Categories:  []string{"Rust"},
				GUID:        "https://blog.example.com/posts/second",
			},
		},
	}
}

func TestGenerateRSS_ValidXML(t *testing.T) {
	data, err := GenerateRSS(sampleFeed())
	if err != nil {
		t.Fatalf("GenerateRSS failed: %v", err)
	}

	// Verify it's valid XML
	var v any
	if err := xml.Unmarshal(data, &v); err != nil {
		t.Fatalf("invalid XML: %v", err)
	}
}

func TestGenerateRSS_ContainsItems(t *testing.T) {
	data, _ := GenerateRSS(sampleFeed())
	xmlStr := string(data)

	checks := []string{
		"<rss", "version=\"2.0\"",
		"My Blog", "https://blog.example.com",
		"First Post", "Second Post",
		"<category>Go</category>", "<category>Docker</category>",
		"<guid>", "</guid>",
		"<item>", "</item>",
	}
	for _, s := range checks {
		if !strings.Contains(xmlStr, s) {
			t.Errorf("RSS XML missing %q", s)
		}
	}
}

func TestGenerateRSS_EmptyFeed(t *testing.T) {
	feed := Feed{Title: "Empty", Link: "http://example.com"}
	data, err := GenerateRSS(feed)
	if err != nil {
		t.Fatalf("GenerateRSS empty: %v", err)
	}
	if !strings.Contains(string(data), "<rss") {
		t.Error("empty feed should still produce valid RSS")
	}
}

func TestGenerateAtom_ValidXML(t *testing.T) {
	data, err := GenerateAtom(sampleFeed())
	if err != nil {
		t.Fatalf("GenerateAtom failed: %v", err)
	}

	var v any
	if err := xml.Unmarshal(data, &v); err != nil {
		t.Fatalf("invalid XML: %v", err)
	}
}

func TestGenerateAtom_ContainsEntries(t *testing.T) {
	data, _ := GenerateAtom(sampleFeed())
	xmlStr := string(data)

	checks := []string{
		"<feed", "xmlns=\"http://www.w3.org/2005/Atom\"",
		"My Blog",
		"<entry>", "</entry>",
		"First Post", "Second Post",
		"<category", "term=\"Go\"",
	}
	for _, s := range checks {
		if !strings.Contains(xmlStr, s) {
			t.Errorf("Atom XML missing %q", s)
		}
	}
}

func TestGenerateAtom_DateFormat(t *testing.T) {
	data, _ := GenerateAtom(sampleFeed())
	xmlStr := string(data)
	// Atom uses RFC3339 dates
	if !strings.Contains(xmlStr, "2026-01-15T10:00:00") {
		t.Errorf("Atom should have RFC3339 date, got: %s", xmlStr)
	}
}

func TestGenerateRSS_PubDateFallsBackToCreated(t *testing.T) {
	feed := sampleFeed()
	// No Updated set anywhere: pubDate must equal created.
	data, _ := GenerateRSS(feed)
	xmlStr := string(data)
	if !strings.Contains(xmlStr, "<pubDate>Thu, 15 Jan 2026 10:00:00 +0000</pubDate>") {
		t.Errorf("item without Updated should expose created as pubDate, got: %s", xmlStr)
	}
}

func TestGenerateRSS_PubDatePrefersUpdated(t *testing.T) {
	feed := sampleFeed()
	updated := time.Date(2026, 3, 2, 9, 30, 0, 0, time.UTC)
	feed.Items[0].Updated = updated
	data, _ := GenerateRSS(feed)
	if !strings.Contains(string(data), "<pubDate>Mon, 02 Mar 2026 09:30:00 +0000</pubDate>") {
		t.Errorf("item with Updated should expose updated as pubDate, got: %s", string(data))
	}
}

func TestGenerateRSS_PubDateKeepsUpdatedEvenWhenEarlier(t *testing.T) {
	// updated earlier than created is reported as-is (no clamping):
	// the semantic is "updated || created", mirroring upstream.
	feed := sampleFeed()
	feed.Items[0].Updated = time.Date(2025, 6, 1, 8, 0, 0, 0, time.UTC)
	data, _ := GenerateRSS(feed)
	if !strings.Contains(string(data), "<pubDate>Sun, 01 Jun 2025 08:00:00 +0000</pubDate>") {
		t.Errorf("pubDate should report updated even when earlier than created, got: %s", string(data))
	}
}

func TestGenerateRSS_LastBuildDateIsMaxUpdated(t *testing.T) {
	// Mixed collection: items are sorted by created desc, but the second
	// (older) item carries a newer Updated — lastBuildDate must take the max.
	feed := sampleFeed()
	feed.Items[1].Updated = time.Date(2026, 5, 10, 12, 0, 0, 0, time.UTC)
	data, _ := GenerateRSS(feed)
	if !strings.Contains(string(data), "<lastBuildDate>Sun, 10 May 2026 12:00:00 +0000</lastBuildDate>") {
		t.Errorf("lastBuildDate should be the max item updated, got: %s", string(data))
	}
}

func TestGenerateRSS_LastBuildDateFallsBackToMaxCreated(t *testing.T) {
	// No Updated anywhere: lastBuildDate falls back to max created
	// (2026-02-20, the second item), not blindly Items[0].
	data, _ := GenerateRSS(sampleFeed())
	if !strings.Contains(string(data), "<lastBuildDate>Fri, 20 Feb 2026 14:30:00 +0000</lastBuildDate>") {
		t.Errorf("lastBuildDate without Updated should be max created, got: %s", string(data))
	}
}

func TestGenerateAtom_EntryUpdatedFallsBackToCreated(t *testing.T) {
	data, _ := GenerateAtom(sampleFeed())
	xmlStr := string(data)
	if !strings.Contains(xmlStr, "<updated>2026-01-15T10:00:00Z</updated>") {
		t.Errorf("entry without Updated should expose created, got: %s", xmlStr)
	}
}

func TestGenerateAtom_EntryUpdatedPrefersUpdated(t *testing.T) {
	feed := sampleFeed()
	feed.Items[0].Updated = time.Date(2026, 3, 2, 9, 30, 0, 0, time.UTC)
	data, _ := GenerateAtom(feed)
	if !strings.Contains(string(data), "<updated>2026-03-02T09:30:00Z</updated>") {
		t.Errorf("entry with Updated should expose it, got: %s", string(data))
	}
}

func TestGenerateAtom_FeedUpdatedIsMaxUpdated(t *testing.T) {
	// Feed-level updated = max of item updateds (mixed collection).
	feed := sampleFeed()
	feed.Items[1].Updated = time.Date(2026, 5, 10, 12, 0, 0, 0, time.UTC)
	data, _ := GenerateAtom(feed)
	xmlStr := string(data)
	if !strings.Contains(xmlStr, "<updated>2026-05-10T12:00:00Z</updated>") {
		t.Errorf("feed-level updated should be the max item updated, got: %s", xmlStr)
	}
	if strings.Count(xmlStr, "2026-05-10T12:00:00Z") != 2 {
		t.Errorf("max updated should appear at feed level and on its entry, got: %s", xmlStr)
	}
}

func TestGenerateFeeds_AllZeroTimestampsFallBackToNow(t *testing.T) {
	feed := Feed{
		Title: "Zero Dates",
		Link:  "https://blog.example.com",
		Items: []FeedItem{
			{Title: "Undated", Link: "https://blog.example.com/posts/undated", GUID: "u1"},
		},
	}

	rssData, err := GenerateRSS(feed)
	if err != nil {
		t.Fatalf("GenerateRSS: %v", err)
	}
	if strings.Contains(string(rssData), "<lastBuildDate>Mon, 01 Jan 0001") {
		t.Errorf("RSS lastBuildDate should fall back to now when all item dates are zero, got: %s", string(rssData))
	}

	atomData, err := GenerateAtom(feed)
	if err != nil {
		t.Fatalf("GenerateAtom: %v", err)
	}
	var doc struct {
		Updated string `xml:"updated"`
	}
	if err := xml.Unmarshal(atomData, &doc); err != nil {
		t.Fatalf("unmarshal atom: %v", err)
	}
	if strings.HasPrefix(doc.Updated, "0001-") {
		t.Errorf("Atom feed updated should fall back to now when all item dates are zero, got: %q", doc.Updated)
	}
}
