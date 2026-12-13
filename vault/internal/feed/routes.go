package feed

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/cornworld/vanblog/internal/site"
	"github.com/pocketbase/pocketbase/core"
)

// Service registers the RSS/Atom/sitemap HTTP routes.
type Service struct {
	app core.App
}

// New creates a feed Service and registers RSS/Atom/sitemap routes.
// Feeds are generated per-request; caching is delegated to Astro SSR.
func New(app core.App) *Service {
	s := &Service{app: app}
	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		se.Router.GET("/api/feed.xml", s.serveRSS)
		se.Router.GET("/api/atom.xml", s.serveAtom)
		se.Router.GET("/api/feed.json", s.serveJSONFeed)
		se.Router.GET("/api/sitemap.xml", s.serveSitemap)
		se.Router.GET("/api/llms.txt", s.serveLLMsTxt)
		se.Router.GET("/api/llms-full.txt", s.serveLLMsFullTxt)
		se.Router.GET("/api/posts/{slug}", s.servePostMarkdown)
		// 根路径别名:上游原版后端在站点根服务 /feed.xml 等(vendor RssButton/
		// AuthorCard 与 BaseLayout auto-discovery 的既有 URL 契约),Caddy 把
		// 这组 ReservedPaths 反代到 pb(见 caddy config_builder),与 /api/*
		// 同源。缺省不服务会让 RSS 按钮 404(2026-09-11 parity 验证发现)。
		se.Router.GET("/feed.xml", s.serveRSS)
		se.Router.GET("/atom.xml", s.serveAtom)
		se.Router.GET("/feed.json", s.serveJSONFeed)
		se.Router.GET("/sitemap.xml", s.serveSitemap)
		se.Router.GET("/llms.txt", s.serveLLMsTxt)
		se.Router.GET("/llms-full.txt", s.serveLLMsFullTxt)
		se.Router.GET("/post/{slug}", s.servePostMarkdown)
		se.Router.GET("/posts/{slug}", s.servePostMarkdown)
		return se.Next()
	})
	return s
}

// feedLimit reads site.displayOptions.feedLimit, clamped to [1,100].
// 缺省 20(上游原版可配,本仓曾写死);越界/读失败回缺省。
func feedLimit(app core.App) int {
	const def, max = 20, 100
	v, err := site.DisplayNumber(app, "feedLimit")
	if err != nil || v < 1 || v > max {
		return def
	}
	return int(v)
}

func (s *Service) serveRSS(e *core.RequestEvent) error {
	data, err := GenerateRSS(s.app, feedLimit(s.app))
	if err != nil {
		return e.String(http.StatusInternalServerError, "rss failed")
	}
	return e.Blob(http.StatusOK, "application/rss+xml; charset=utf-8", data)
}

func (s *Service) serveAtom(e *core.RequestEvent) error {
	data, err := GenerateAtom(s.app, feedLimit(s.app))
	if err != nil {
		return e.String(http.StatusInternalServerError, "atom failed")
	}
	return e.Blob(http.StatusOK, "application/atom+xml; charset=utf-8", data)
}

func (s *Service) serveSitemap(e *core.RequestEvent) error {
	data, err := GenerateSitemap(s.app)
	if err != nil {
		return e.String(http.StatusInternalServerError, "sitemap failed")
	}
	return e.Blob(http.StatusOK, "application/xml", data)
}

func (s *Service) serveJSONFeed(e *core.RequestEvent) error {
	data, err := GenerateJSONFeed(s.app, feedLimit(s.app))
	if err != nil {
		return e.String(http.StatusInternalServerError, "json feed failed")
	}
	return e.Blob(http.StatusOK, "application/feed+json; charset=utf-8", data)
}

func (s *Service) serveLLMsTxt(e *core.RequestEvent) error {
	data, err := GenerateLLMsTxt(s.app)
	if err != nil {
		return e.String(http.StatusInternalServerError, "llms.txt failed")
	}
	return e.Blob(http.StatusOK, "text/plain; charset=utf-8", data)
}

func (s *Service) serveLLMsFullTxt(e *core.RequestEvent) error {
	data, err := GenerateLLMsFullTxt(s.app)
	if err != nil {
		return e.String(http.StatusInternalServerError, "llms-full.txt failed")
	}
	return e.Blob(http.StatusOK, "text/plain; charset=utf-8", data)
}

func (s *Service) servePostMarkdown(e *core.RequestEvent) error {
	rawSlug := e.Request.PathValue("slug")
	if !strings.HasSuffix(rawSlug, ".md") {
		return e.String(http.StatusNotFound, "not found")
	}
	data, canonical, err := GeneratePostMarkdown(s.app, rawSlug)
	if err != nil {
		return e.String(http.StatusInternalServerError, "post markdown failed")
	}
	if data == nil {
		return e.String(http.StatusNotFound, "not found")
	}
	e.Response.Header().Set("X-Robots-Tag", "noindex")
	if canonical != "" {
		e.Response.Header().Set("Link", fmt.Sprintf("<%s>; rel=\"canonical\"", canonical))
	}
	return e.Blob(http.StatusOK, "text/markdown; charset=utf-8", data)
}
