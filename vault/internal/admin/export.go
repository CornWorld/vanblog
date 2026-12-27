package admin

import (
	"archive/zip"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path"
	"slices"
	"strconv"

	"github.com/cornworld/vanblog/internal/mediaurl"
	"github.com/cornworld/vanblog/internal/migrationschema"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
)

type missingExportImage struct {
	Path  string `json:"path"`
	Error string `json:"error"`
}

// handleExportPost returns a single post + its internal images as a zip.
//
// The zip contains:
//   - post.json: post metadata + rendered content
//   - images/:  binary files for <img src="/api/files/..."> referenced in content
//
// External images (http/https URLs) are NOT downloaded — only pb-hosted files
// are included, since those are the ones the user owns and would lose on
// migration.
func (m *Manager) handleExportPost(e *core.RequestEvent) error {
	if !requireAdmin(e.Auth) {
		return e.ForbiddenError("admin role required", "")
	}

	postID := e.Request.PathValue("id")
	if postID == "" {
		return e.BadRequestError("missing path parameter {id}", "")
	}

	post, err := m.app.FindRecordById("posts", postID)
	if err != nil {
		return e.NotFoundError("post not found", "")
	}

	ep := buildExportPost(m.app, post)
	imagePaths := mediaurl.ExtractAPIFilePaths(post.GetString("content"))

	return m.serveExportZip(
		e,
		fmt.Sprintf("post_%s.zip", postID),
		"post.json",
		ep,
		imagePaths,
	)
}

// handleExportAll exports every non-deleted post + all referenced internal
// images as a zip. This is the "full backup for migration" endpoint.
func (m *Manager) handleExportAll(e *core.RequestEvent) error {
	if !requireAdmin(e.Auth) {
		return e.ForbiddenError("admin role required", "")
	}

	// perPage=0 means "all records" in pb's FindRecordsByFilter
	posts, err := m.app.FindRecordsByFilter("posts", "deleted=false", "-created", 0, 0)
	if err != nil {
		return e.InternalServerError("failed to query posts", "")
	}

	seenImages := make(map[string]struct{})
	allImagePaths := make([]string, 0)
	exportPosts := make([]migrationschema.Post, 0, len(posts))
	for _, p := range posts {
		ep := buildExportPost(m.app, p)
		exportPosts = append(exportPosts, ep)
		for _, imgPath := range mediaurl.ExtractAPIFilePaths(p.GetString("content")) {
			if _, ok := seenImages[imgPath]; !ok {
				seenImages[imgPath] = struct{}{}
				allImagePaths = append(allImagePaths, imgPath)
			}
		}
	}
	slices.Sort(allImagePaths)

	return m.serveExportZip(e, "vanblog_export.zip", "posts.json", exportPosts, allImagePaths)
}

// serveExportZip builds and closes the complete ZIP archive in a temp file
// BEFORE sending HTTP 200 so archive/JSON/filesystem errors return 500 instead
// of a silently truncated 200 download. Individual unreadable image assets are
// never written as truncated entries; they are recorded in missing_images.json
// and flagged via X-Vanblog-Export-Missing-Images.
func (m *Manager) serveExportZip(
	e *core.RequestEvent,
	downloadName string,
	jsonFilename string,
	payload any,
	imagePaths []string,
) error {
	tmpFile, err := os.CreateTemp("", "vanblog-export-*.zip")
	if err != nil {
		return e.InternalServerError("failed to create export archive", err)
	}
	tmpPath := tmpFile.Name()
	defer os.Remove(tmpPath)

	zw := zip.NewWriter(tmpFile)
	if err := writeZipJSON(zw, jsonFilename, payload); err != nil {
		_ = zw.Close()
		_ = tmpFile.Close()
		return e.InternalServerError("failed to write export metadata", err)
	}

	var missing []missingExportImage
	if len(imagePaths) > 0 {
		fsys, err := m.app.NewFilesystem()
		if err != nil {
			_ = zw.Close()
			_ = tmpFile.Close()
			return e.InternalServerError("failed to initialize media storage for export", err)
		}
		defer fsys.Close()
		for _, imgPath := range imagePaths {
			if err := writeZipFileFromFS(zw, fsys, imgPath); err != nil {
				slog.Warn("[export] failed to include image", "path", imgPath, "err", err)
				missing = append(missing, missingExportImage{Path: imgPath, Error: err.Error()})
			}
		}
	}

	if len(missing) > 0 {
		if err := writeZipJSON(zw, "missing_images.json", missing); err != nil {
			_ = zw.Close()
			_ = tmpFile.Close()
			return e.InternalServerError("failed to write missing image manifest", err)
		}
	}

	if err := zw.Close(); err != nil {
		_ = tmpFile.Close()
		return e.InternalServerError("failed to finalize export archive", err)
	}
	info, err := tmpFile.Stat()
	if err != nil {
		_ = tmpFile.Close()
		return e.InternalServerError("failed to stat export archive", err)
	}
	if _, err := tmpFile.Seek(0, io.SeekStart); err != nil {
		_ = tmpFile.Close()
		return e.InternalServerError("failed to rewind export archive", err)
	}
	defer tmpFile.Close()

	e.Response.Header().Set("Content-Type", "application/zip")
	e.Response.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, downloadName))
	e.Response.Header().Set("Content-Length", strconv.FormatInt(info.Size(), 10))
	if len(missing) > 0 {
		e.Response.Header().Set("X-Vanblog-Export-Missing-Images", strconv.Itoa(len(missing)))
	}
	e.Response.WriteHeader(http.StatusOK)
	_, err = io.Copy(e.Response, tmpFile)
	return err
}

// buildExportPost resolves category/tag IDs to names and builds the export shape.
func buildExportPost(app core.App, post *core.Record) migrationschema.Post {
	ep := migrationschema.Post{
		ID:        post.Id,
		Title:     post.GetString("title"),
		Content:   post.GetString("content"),
		Status:    post.GetString("status"),
		Pathname:  post.GetString("pathname"),
		Private:   post.GetBool("private"),
		Password:  post.GetString("password"),
		Top:       post.GetInt("top"),
		Copyright: post.GetString("copyright"),
		Created:   post.GetString("created"),
		Updated:   post.GetString("updated"),
	}

	var meta map[string]any
	if err := post.UnmarshalJSONField("meta", &meta); err == nil && len(meta) > 0 {
		ep.Meta = meta
	}

	if catID := post.GetString("category"); catID != "" {
		if cat, err := app.FindRecordById("categories", catID); err == nil {
			ep.Category = cat.GetString("name")
		}
	}

	ep.Tags = []string{}
	for _, tagID := range post.GetStringSlice("tags") {
		if tag, err := app.FindRecordById("tags", tagID); err == nil {
			ep.Tags = append(ep.Tags, tag.GetString("name"))
		}
	}

	return ep
}

// writeZipJSON marshals v as JSON and writes it to the zip under filename.
func writeZipJSON(zw *zip.Writer, filename string, v any) error {
	data, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	w, err := zw.Create(filename)
	if err != nil {
		return err
	}
	_, err = w.Write(data)
	return err
}

// writeZipFileFromFS reads a complete file from pb's filesystem before creating
// the zip entry so mid-read I/O failures never leave a truncated entry inside
// the archive. srcPath is the pb filesystem path: {collectionId}/{recordId}/{filename}.
func writeZipFileFromFS(zw *zip.Writer, fsys *filesystem.System, srcPath string) error {
	r, err := fsys.GetReader(srcPath)
	if err != nil {
		return err
	}
	data, err := io.ReadAll(r)
	_ = r.Close()
	if err != nil {
		return err
	}

	w, err := zw.Create(path.Join("images", srcPath))
	if err != nil {
		return err
	}

	_, err = w.Write(data)
	return err
}
