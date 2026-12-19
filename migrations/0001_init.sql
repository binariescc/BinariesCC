-- binaries.cc Cloudflare D1 schema (Stage 1)

CREATE TABLE IF NOT EXISTS packages (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('apps', 'games', 'dev', 'cli')),
  short_label TEXT NOT NULL,
  tagline TEXT NOT NULL,
  description TEXT NOT NULL,
  license TEXT NOT NULL,
  arch_json TEXT NOT NULL,
  libc TEXT NOT NULL CHECK (libc IN ('static', 'musl', 'glibc', 'appimage')),
  size TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  icon_url TEXT NOT NULL,
  clip_square INTEGER NOT NULL DEFAULT 0,
  binary_url TEXT NOT NULL,
  mirrors_json TEXT NOT NULL DEFAULT '[]',
  repos_json TEXT NOT NULL DEFAULT '{}',
  verified INTEGER NOT NULL DEFAULT 1,
  featured INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  downloads_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS artifacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  package_slug TEXT NOT NULL REFERENCES packages(slug) ON DELETE CASCADE,
  format TEXT NOT NULL CHECK (format IN ('tarball', 'arch', 'deb', 'rpm')),
  filename TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  sha256 TEXT NOT NULL,
  vk_doc TEXT,
  mirror_url TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (vk_doc IS NOT NULL OR mirror_url IS NOT NULL),
  UNIQUE (package_slug, format)
);

CREATE TABLE IF NOT EXISTS build_jobs (
  job_id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'success', 'failed')),
  error_message TEXT,
  gh_run_url TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_packages_updated_at ON packages(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_artifacts_package_slug ON artifacts(package_slug);
CREATE INDEX IF NOT EXISTS idx_build_jobs_created_at ON build_jobs(created_at DESC);
