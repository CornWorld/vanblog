package article

import (
	"regexp"
	"strings"
)

const (
	searchSnippetMaxRunes = 120
	searchSnippetLead     = 36
)

var (
	reHTMLComment   = regexp.MustCompile(`(?s)<!--.*?-->`)
	reMarkdownImage = regexp.MustCompile(`!\[([^\]]*)\]\([^)]*\)`)
	reMarkdownLink  = regexp.MustCompile(`\[([^\]]+)\]\([^)]*\)`)
	reCodeFenceLine = regexp.MustCompile("(?m)^[ \\t]*`{3,}[^\\n]*$")
	reContainerLine = regexp.MustCompile(`(?m)^[ \t]*:{3,}[^\n]*$`)
	reHTMLTag       = regexp.MustCompile(`<[^>]+>`)
	reMarkdownNoise = regexp.MustCompile(`[#*>` + "`" + `~_|]+`)
	reWhitespace    = regexp.MustCompile(`\s+`)
)

// stripMarkdownForSnippet turns article markdown into compact plain text for
// search result previews.
func stripMarkdownForSnippet(md string) string {
	if md == "" {
		return ""
	}
	s := reHTMLComment.ReplaceAllString(md, " ")
	s = reMarkdownImage.ReplaceAllString(s, "$1")
	s = reMarkdownLink.ReplaceAllString(s, "$1")
	s = reCodeFenceLine.ReplaceAllString(s, " ")
	s = reContainerLine.ReplaceAllString(s, " ")
	s = reHTMLTag.ReplaceAllString(s, " ")
	s = reMarkdownNoise.ReplaceAllString(s, " ")
	s = reWhitespace.ReplaceAllString(s, " ")
	return strings.TrimSpace(s)
}

// buildSearchSnippet extracts a rune-safe plain-text snippet centered on the
// first case-insensitive match of query in md. Falls back to the leading text
// when query matches only the title.
func buildSearchSnippet(md, query string, maxRunes int) string {
	plain := stripMarkdownForSnippet(md)
	if plain == "" || maxRunes <= 0 {
		return ""
	}
	runes := []rune(plain)
	if len(runes) <= maxRunes {
		return plain
	}

	start := 0
	q := strings.TrimSpace(query)
	if q != "" {
		lowerPlain := strings.ToLower(plain)
		lowerQ := strings.ToLower(q)
		if byteIdx := strings.Index(lowerPlain, lowerQ); byteIdx >= 0 {
			matchRuneIdx := len([]rune(lowerPlain[:byteIdx]))
			if matchRuneIdx > searchSnippetLead {
				start = matchRuneIdx - searchSnippetLead
			}
			if start+maxRunes > len(runes) {
				start = len(runes) - maxRunes
			}
		}
	}

	end := start + maxRunes
	if end > len(runes) {
		end = len(runes)
	}
	snippet := strings.TrimSpace(string(runes[start:end]))
	if start > 0 {
		snippet = "…" + snippet
	}
	if end < len(runes) {
		snippet += "…"
	}
	return snippet
}
