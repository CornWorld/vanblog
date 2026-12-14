/** Vanblog custom Go API response types. */

// ── Go route response types ────────────────────────────────────────────

export interface TimelineEntry {
  year: number;
  count: number;
  months: {
    month: number;
    count: number;
    titles: {
      id: string;
      title: string;
      pathname: string;
      createdAt: string;
    }[];
  }[];
}

export interface SearchResult {
  id: string;
  title: string;
  path: string;
  summary?: string;
  createdAt?: string;
}

export interface TrashEntry {
  id: string;
  title: string;
  status: string;
  updated: string; // RFC3339
}

export interface TLSStatus {
  caddyReachable: boolean;
  allowedDomains: string[];
  allowAll: boolean;
  certificates: {
    domain: string;
    allowed: boolean;
  }[];
  httpsRedirect: boolean;
  onDemandTLS: boolean;
  managementPort: number;
}

export interface MigrationResult {
  /** Number of posts imported. */
  posts: number;
  /** Per-post import errors (non-fatal, import continues). */
  errors: string[];
}

// ── Pack frontend manifest (GET /api/vanblog/packs/frontend) ──────────

export interface PackNav {
  label: string;
  /** Always normalized to /p/<name> by the server. */
  href: string;
}

export interface PackMeta {
  name: string;
  title: string;
  version: string;
  nav: PackNav | null;
}

export interface PackContribution {
  name: string;
  scope: "public";
  /** Stable /pack-static/<pack>/<path> URLs served from the live pack dirs. */
  styles: string[];
  scripts: string[];
}

export interface PackFrontendManifest {
  packs: PackMeta[];
  contributions: PackContribution[];
}

// ── Theme settings (GET/PUT /api/vanblog/theme-settings/<theme>) ──────

export interface ThemeSettingsResponse {
  theme: string;
  /** Full-merged values (schema defaults ← stored row); flat primitive map. */
  values: Record<string, unknown>;
}
