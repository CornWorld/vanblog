import type PocketBase from "pocketbase";
import type {
  TimelineEntry,
  SearchResult,
  TLSStatus,
  MigrationResult,
  TrashEntry,
  PackFrontendManifest,
  ThemeSettingsResponse,
} from "./types";
import type { PostExpand, RouteRule, Site } from "./models";
import type { PaletteMeta } from "./theme";

// PocketBase js-sdk's send() parses non-JSON responses into objects.
// For feed/sitemap (XML) endpoints we use raw fetch to get the text.
async function fetchText(pb: PocketBase, path: string): Promise<string> {
  const res = await fetch(pb.buildUrl(path));
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return res.text();
}

/** Strip markdown and HTML from content, truncating to max characters. */
export function stripMarkdown(md: string | undefined, max = 160): string {
  if (!md) return "";
  const text = md
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]*>/g, "")
    .replace(/[#*_`~[\]()!>-]/g, "")
    .replace(/\n+/g, " ")
    .trim();
  return text.length > max ? text.slice(0, max) + "..." : text;
}

// Vanblog built-in services, same level as pb's collection(), files(), etc.
export interface BackupFile {
  key: string;
  size: number;
  modified: string;
}

export interface VanblogServices {
  // setup is the first-run bootstrap flow. status() reports whether any
  // admin exists yet; complete() claims the first admin slot. Refuses
  // once the system has at least one admin.
  setup: {
    status(): Promise<{
      bootstrap: boolean;
      capabilities?: { artalk?: boolean };
    }>;
    complete(req: {
      username: string;
      email: string;
      password: string;
      passwordConfirm: string;
      comments?: {
        provider: "disabled" | "artalk";
        artalkSite?: string;
        artalkEmail?: string;
        artalkPassword?: string;
        artalkPasswordConfirm?: string;
      };
    }): Promise<{ ok: boolean; adminId?: string; error?: string }>;
  };
  feed: {
    rss(): Promise<string>;
    atom(): Promise<string>;
    sitemap(): Promise<string>;
  };
  timeline: {
    list(): Promise<TimelineEntry[]>;
  };
  search: {
    query(q: string, opts?: { limit?: number }): Promise<SearchResult[]>;
  };
  tls: {
    status(): Promise<TLSStatus>;
  };
  migrate: {
    import(
      data: Blob | ArrayBuffer | ArrayBufferView
    ): Promise<MigrationResult>;
  };
  posts: {
    listPublished(
      page: number,
      perPage: number,
      opts?: {
        category?: string;
        tag?: string;
        sort?: string;
        expand?: string;
        fields?: string;
      }
    ): Promise<{
      items: PostExpand[];
      totalItems: number;
      totalPages: number;
    }>;
    trash(): Promise<TrashEntry[]>;
    restore(id: string): Promise<void>;
    purge(id: string): Promise<void>;
  };
  site: {
    get(): Promise<Site | null>;
    update(id: string, patch: Partial<Site>): Promise<Site>;
  };
  media: {
    delete(id: string): Promise<void>;
  };
  categories: {
    delete(id: string): Promise<void>;
  };
  tags: {
    delete(id: string): Promise<void>;
  };
  users: {
    delete(id: string): Promise<void>;
  };
  backups: {
    list(): Promise<BackupFile[]>;
    create(): Promise<{ key: string }>;
    downloadUrl(key: string): Promise<string>;
    delete(key: string): Promise<void>;
    restore(key: string): Promise<{ accepted: boolean; key: string }>;
  };
  themes: {
    // reload re-syncs Caddy after the themes directory changed at runtime
    // (e.g. an operator dropped a new theme into VANBLOG_THEMES_DIR), so the
    // file_server routes for the newly-added theme take effect without a
    // container restart. Response shape matches routing.apply().
    reload(): Promise<{
      applied: boolean;
      restart_needed: boolean;
      error?: string;
    }>;
    /** Merged theme settings (schema defaults ← stored row), anonymous read. */
    settings(theme: string): Promise<ThemeSettingsResponse>;
    /** Validate + upsert theme settings values (admin-only server-side). */
    saveSettings(
      theme: string,
      values: Record<string, unknown>
    ): Promise<ThemeSettingsResponse>;
  };
  palettes: {
    /** List installed palettes (name / label / version / type). */
    list(): Promise<PaletteMeta[]>;
  };
  packs: {
    /**
     * Runtime pack-frontend manifest: pack nav metadata plus the
     * styles/scripts every pack injects into public pages. Served live
     * from the merged (builtin + user) pack directories — a pack dropped
     * into VANBLOG_PACKS_DIR shows up here after its PB restart, no theme
     * rebuild involved. Go sets `Cache-Control: max-age=10`; keep the
     * Node-side layout cache (app/src/lib/pack-frontend.ts) in sync.
     */
    frontend(): Promise<PackFrontendManifest>;
  };
  routing: {
    list(): Promise<{ rules: RouteRule[]; allowlist: string[] }>;
    // status returns the routing subsystem health: caddyLastError from site
    // table, caddy reachability, and the count of rules pending in the DB.
    // The admin UI uses this for the top-of-page health banner.
    status(): Promise<{
      caddyLastError?: string;
      caddy_reachable: boolean;
      pending_rules: number;
    }>;
    // audits returns the most recent routing-related audit entries — used
    // for the "what changed lately" panel at the top of /admin/routing.
    // Entries cover replace / rollback events with before/after rule IDs.
    audits(): Promise<{
      items: Array<{
        created: string;
        action: string;
        result: "success" | "failure";
        detail?: Record<string, unknown>;
        actorName?: string;
      }>;
    }>;
    // render returns the diagnostic view of what vanblog would push to
    // Caddy right now. userRoutes = TranslateAll output of just the
    // user's rules (small, focused); fullConfig = complete caddyadmin
    // Config (vanblog internals + user rules + TLS, what Caddy receives).
    // Read-only — operator/dev uses this to inspect the actual translation.
    render(): Promise<{
      userRoutes: Record<string, unknown>[];
      fullConfig?: Record<string, unknown>;
      error?: string;
    }>;
    // replace writes the rule set to site.routing and immediately pushes to
    // running Caddy. On push failure, the DB is rolled back to its
    // pre-replace value and the response carries ok=false + rolled_back=true
    // + a non-empty error string.
    replace(
      rules: RouteRule[],
      allowlist: string[]
    ): Promise<{
      ok: boolean;
      applied: boolean;
      restart_needed: boolean;
      rolled_back?: boolean;
      error?: string;
    }>;
    validate(
      rule: RouteRule,
      allowlist?: string[]
    ): Promise<{ ok: boolean; error?: string }>;
    apply(): Promise<{
      applied: boolean;
      restart_needed: boolean;
      error?: string;
    }>;
  };
  // mcp exposes admin-only MCP tool endpoints for theme/palette authoring
  // (read/list/write files, PB schema/query introspection, override_check). All
  // require an admin session; pb_query is strictly read-only. Paths must stay
  // inside the whitelist (themes/<name>/src, hooks/palettes/<name>).
  mcp: {
    readFile(path: string): Promise<{
      ok: boolean;
      content: string;
      truncated?: boolean;
      error?: string;
    }>;
    listDir(path: string): Promise<{
      ok: boolean;
      entries: { name: string; isDir: boolean }[];
      error?: string;
    }>;
    writeFile(
      path: string,
      content: string
    ): Promise<{ ok: boolean; error?: string }>;
    pbSchema(collection: string): Promise<{
      ok: boolean;
      collection: Record<string, unknown>;
      error?: string;
    }>;
    pbQuery(
      collection: string,
      opts?: { filter?: string; page?: number; perPage?: number }
    ): Promise<{
      ok: boolean;
      items: Record<string, unknown>[];
      totalItems: number;
      totalPages: number;
      page: number;
      perPage: number;
      error?: string;
    }>;
    overrideCheck(theme: string): Promise<string>;
    build(
      theme: string,
      opts?: { check?: boolean }
    ): Promise<{
      ok: boolean;
      theme: string;
      durationMs: number;
      output: string;
      truncated?: boolean;
      error?: string;
    }>;
    preview(
      theme: string,
      path?: string
    ): Promise<{
      ok: boolean;
      theme: string;
      path: string;
      previewPath: string;
      status: number;
      contentType: string;
      body: string;
      truncated?: boolean;
      error?: string;
    }>;
  };
  // system exposes admin-only service management endpoints (restart).
  // restart sends SIGUSR1 to the entrypoint supervisor, which kills and
  // relaunches PocketBase so newly-added Pack hooks are loaded. The caller
  // must poll /api/health afterwards (~5-15s downtime).
  system: {
    restart(): Promise<{ accepted: boolean; message: string }>;
  };
}

// A generic service namespace (for user-extended APIs)
export type ServiceNamespace = Record<string, (...args: any[]) => Promise<any>>;

// The full client type: PocketBase instance + vanblog services + extension namespaces
export type VanblogClient = PocketBase & {
  vanblog: VanblogServices;
} & Record<string, any>; // extension namespaces via client.extend()

// Factory: create vanblog services bound to a pb instance
export function createVanblogServices(pb: PocketBase): VanblogServices {
  return {
    feed: {
      rss: () => fetchText(pb, "/api/feed.xml"),
      atom: () => fetchText(pb, "/api/atom.xml"),
      sitemap: () => fetchText(pb, "/api/sitemap.xml"),
    },
    setup: {
      status: () =>
        pb.send("/api/vanblog/setup/status", { method: "GET" }) as Promise<{
          bootstrap: boolean;
          capabilities?: { artalk?: boolean };
        }>,
      complete: (req) =>
        pb.send("/api/vanblog/setup/complete", {
          method: "POST",
          body: req,
        }) as Promise<{
          ok: boolean;
          adminId?: string;
          error?: string;
        }>,
    },
    timeline: {
      list: () =>
        pb.send("/api/vanblog/timeline", { method: "GET" }) as Promise<
          TimelineEntry[]
        >,
    },
    search: {
      query: (q: string, opts?: { limit?: number }) =>
        pb.send("/api/vanblog/search", {
          method: "GET",
          params: { q, ...(opts?.limit ? { limit: opts.limit } : {}) },
        }) as Promise<SearchResult[]>,
    },
    tls: {
      status: () =>
        pb.send("/api/vanblog/tls/status", {
          method: "GET",
        }) as Promise<TLSStatus>,
    },
    migrate: {
      import: async (data: Blob | ArrayBuffer | ArrayBufferView) => {
        const headers: Record<string, string> = {
          "Content-Type": "application/zip",
        };
        if (pb.authStore?.token) {
          headers.Authorization = pb.authStore.token;
        }
        const res = await fetch(pb.buildURL("/api/vanblog/migrate/import"), {
          method: "POST",
          headers,
          body: data as BodyInit,
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(
            (payload as { message?: string } | null)?.message ||
              `/api/vanblog/migrate/import returned ${res.status}`
          );
        }
        return payload as MigrationResult;
      },
    },
    posts: {
      listPublished: (page, perPage, opts) => {
        let filter = 'status = "published" && deleted = false';
        if (opts?.category) filter += ` && category = "${opts.category}"`;
        if (opts?.tag) filter += ` && tags:each ?= "${opts.tag}"`;
        return pb.collection("posts").getList<PostExpand>(page, perPage, {
          filter,
          sort: opts?.sort || "-created",
          expand: opts?.expand,
          fields: opts?.fields,
        });
      },
      trash: () =>
        pb.send("/api/vanblog/posts/trash", { method: "GET" }) as Promise<
          TrashEntry[]
        >,
      restore: (id: string) =>
        pb.send(`/api/vanblog/posts/${id}/restore`, {
          method: "POST",
        }) as Promise<void>,
      purge: (id: string) =>
        pb.send(`/api/vanblog/posts/${id}/purge`, {
          method: "POST",
        }) as Promise<void>,
    },
    site: {
      get: async (): Promise<Site | null> => {
        const res = await pb.collection("site").getList<Site>(1, 1);
        return res.items[0] ?? null;
      },
      update: (id: string, patch: Partial<Site>) =>
        pb.collection("site").update<Site>(id, patch),
    },
    media: {
      delete: (id: string) =>
        pb.send(`/api/vanblog/media/${id}`, {
          method: "DELETE",
        }) as Promise<void>,
    },
    categories: {
      delete: (id: string) =>
        pb.send(`/api/vanblog/categories/${id}`, {
          method: "DELETE",
        }) as Promise<void>,
    },
    tags: {
      delete: (id: string) =>
        pb.send(`/api/vanblog/tags/${id}`, {
          method: "DELETE",
        }) as Promise<void>,
    },
    users: {
      delete: (id: string) =>
        pb.send(`/api/vanblog/users/${id}`, {
          method: "DELETE",
        }) as Promise<void>,
    },
    backups: {
      list: () =>
        pb.send("/api/vanblog/backups", { method: "GET" }) as Promise<
          BackupFile[]
        >,
      create: () =>
        pb.send("/api/vanblog/backups", { method: "POST" }) as Promise<{
          key: string;
        }>,
      downloadUrl: async (key: string) => {
        const token = await pb.files.getToken();
        const url = pb.buildUrl(
          `/api/vanblog/backups/${encodeURIComponent(key)}/download`
        );
        return `${url}?token=${encodeURIComponent(token)}`;
      },
      delete: (key: string) =>
        pb.send(`/api/vanblog/backups/${encodeURIComponent(key)}`, {
          method: "DELETE",
        }) as Promise<void>,
      restore: (key: string) =>
        pb.send(`/api/vanblog/backups/${encodeURIComponent(key)}/restore`, {
          method: "POST",
        }) as Promise<{ accepted: boolean; key: string }>,
    },
    themes: {
      reload: () =>
        pb.send("/api/vanblog/themes/reload", {
          method: "POST",
        }) as Promise<{
          applied: boolean;
          restart_needed: boolean;
          error?: string;
        }>,
      settings: (theme: string) =>
        pb.send(`/api/vanblog/theme-settings/${encodeURIComponent(theme)}`, {
          method: "GET",
        }) as Promise<ThemeSettingsResponse>,
      saveSettings: (theme: string, values: Record<string, unknown>) =>
        pb.send(`/api/vanblog/theme-settings/${encodeURIComponent(theme)}`, {
          method: "PUT",
          body: { values },
        }) as Promise<ThemeSettingsResponse>,
    },
    palettes: {
      list: async () => {
        const res = await (pb.send("/api/palettes", {
          method: "GET",
        }) as Promise<{
          palettes?: PaletteMeta[];
        }>);
        return res.palettes ?? [];
      },
    },
    packs: {
      frontend: () =>
        pb.send("/api/vanblog/packs/frontend", {
          method: "GET",
        }) as Promise<PackFrontendManifest>,
    },
    routing: {
      list: () =>
        pb.send("/api/vanblog/routing/rules", { method: "GET" }) as Promise<{
          rules: RouteRule[];
          allowlist: string[];
        }>,
      status: () =>
        pb.send("/api/vanblog/routing/status", { method: "GET" }) as Promise<{
          caddyLastError?: string;
          caddy_reachable: boolean;
          pending_rules: number;
        }>,
      audits: () =>
        pb.send("/api/vanblog/routing/audits", { method: "GET" }) as Promise<{
          items: Array<{
            created: string;
            action: string;
            result: "success" | "failure";
            detail?: Record<string, unknown>;
            actorName?: string;
          }>;
        }>,
      render: () =>
        pb.send("/api/vanblog/routing/render", { method: "GET" }) as Promise<{
          userRoutes: Record<string, unknown>[];
          fullConfig?: Record<string, unknown>;
          error?: string;
        }>,
      replace: (rules, allowlist) =>
        pb.send("/api/vanblog/routing/rules", {
          method: "PUT",
          body: { rules, allowlist },
        }) as Promise<{
          ok: boolean;
          applied: boolean;
          restart_needed: boolean;
          rolled_back?: boolean;
          error?: string;
        }>,
      validate: (rule, allowlist = []) =>
        pb.send("/api/vanblog/routing/validate", {
          method: "POST",
          body: { rule, allowlist },
        }) as Promise<{ ok: boolean; error?: string }>,
      apply: () =>
        pb.send("/api/vanblog/routing/apply", {
          method: "POST",
        }) as Promise<{
          applied: boolean;
          restart_needed: boolean;
          error?: string;
        }>,
    },
    mcp: {
      readFile: (path) =>
        pb.send("/api/vanblog/mcp/read_file", {
          method: "POST",
          body: { path },
        }) as Promise<{
          ok: boolean;
          content: string;
          truncated?: boolean;
          error?: string;
        }>,
      listDir: (path) =>
        pb.send("/api/vanblog/mcp/list_dir", {
          method: "POST",
          body: { path },
        }) as Promise<{
          ok: boolean;
          entries: { name: string; isDir: boolean }[];
          error?: string;
        }>,
      writeFile: (path, content) =>
        pb.send("/api/vanblog/mcp/write_file", {
          method: "POST",
          body: { path, content },
        }) as Promise<{ ok: boolean; error?: string }>,
      pbSchema: (collection) =>
        pb.send("/api/vanblog/mcp/pb_schema", {
          method: "GET",
          params: { collection },
        }) as Promise<{
          ok: boolean;
          collection: Record<string, unknown>;
          error?: string;
        }>,
      pbQuery: (collection, opts = {}) =>
        pb.send("/api/vanblog/mcp/pb_query", {
          method: "GET",
          params: {
            collection,
            ...(opts.filter ? { filter: opts.filter } : {}),
            ...(opts.page ? { page: opts.page } : {}),
            ...(opts.perPage ? { perPage: opts.perPage } : {}),
          },
        }) as Promise<{
          ok: boolean;
          items: Record<string, unknown>[];
          totalItems: number;
          totalPages: number;
          page: number;
          perPage: number;
          error?: string;
        }>,
      // override_check returns text/plain, so raw fetch (like feed/sitemap) is
      // used instead of pb.send (which parses JSON).
      overrideCheck: async (theme) => {
        const url = pb.buildUrl(
          `/api/vanblog/mcp/override_check?theme=${encodeURIComponent(theme)}`
        );
        const res = await fetch(url, {
          headers: pb.authStore?.token
            ? { Authorization: pb.authStore.token }
            : undefined,
        });
        if (!res.ok)
          throw new Error(
            `/api/vanblog/mcp/override_check returned ${res.status}`
          );
        return res.text();
      },
      build: (theme, opts = {}) =>
        pb.send("/api/vanblog/mcp/build", {
          method: "POST",
          body: { theme, ...(opts.check ? { check: true } : {}) },
        }) as Promise<{
          ok: boolean;
          theme: string;
          durationMs: number;
          output: string;
          truncated?: boolean;
          error?: string;
        }>,
      preview: (theme, path = "/") =>
        pb.send("/api/vanblog/mcp/preview", {
          method: "POST",
          body: { theme, path },
        }) as Promise<{
          ok: boolean;
          theme: string;
          path: string;
          previewPath: string;
          status: number;
          contentType: string;
          body: string;
          truncated?: boolean;
          error?: string;
        }>,
    },
    system: {
      restart: () =>
        pb.send("/api/vanblog/system/restart", {
          method: "POST",
        }) as Promise<{ accepted: boolean; message: string }>,
    },
  };
}
