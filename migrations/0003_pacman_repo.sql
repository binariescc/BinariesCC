-- binaries.cc Arch Linux pacman repository metadata & multi-arch artifacts (Stage 5)

CREATE TABLE IF NOT EXISTS artifacts_v3 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  package_slug TEXT NOT NULL REFERENCES packages(slug) ON DELETE CASCADE,
  format TEXT NOT NULL CHECK (format IN ('tarball', 'arch', 'deb', 'rpm')),
  arch TEXT NOT NULL DEFAULT 'x86_64' CHECK (arch IN ('x86_64', 'aarch64')),
  filename TEXT NOT NULL,
  pkgrel INTEGER NOT NULL DEFAULT 1 CHECK (pkgrel >= 1),
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  installed_size INTEGER NOT NULL DEFAULT 0 CHECK (installed_size >= 0),
  build_date INTEGER NOT NULL DEFAULT 0 CHECK (build_date >= 0),
  packager TEXT NOT NULL DEFAULT 'binaries.cc <maintainers@binaries.cc>',
  depends_json TEXT NOT NULL DEFAULT '[]',
  files_json TEXT NOT NULL DEFAULT '[]',
  sha256 TEXT NOT NULL,
  pgp_sig_b64 TEXT,
  vk_doc TEXT,
  mirror_url TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (vk_doc IS NOT NULL OR mirror_url IS NOT NULL),
  UNIQUE (package_slug, format, arch)
);

INSERT INTO artifacts_v3 (
  id, package_slug, format, arch, filename, pkgrel, size_bytes,
  installed_size, build_date, packager, depends_json, files_json,
  sha256, pgp_sig_b64, vk_doc, mirror_url, created_at
)
SELECT
  id,
  package_slug,
  format,
  CASE WHEN filename LIKE '%aarch64%' THEN 'aarch64' ELSE 'x86_64' END,
  filename,
  1,
  size_bytes,
  0,
  0,
  'binaries.cc <maintainers@binaries.cc>',
  '[]',
  '[]',
  sha256,
  NULL,
  vk_doc,
  mirror_url,
  created_at
FROM artifacts;

DROP TABLE artifacts;
ALTER TABLE artifacts_v3 RENAME TO artifacts;

CREATE INDEX IF NOT EXISTS idx_artifacts_package_slug ON artifacts(package_slug);
CREATE INDEX IF NOT EXISTS idx_artifacts_repo_lookup ON artifacts(format, arch, filename);
