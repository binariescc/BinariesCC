-- Persist repack build options (bin_path, deps_json, install_dir, arch_deps, source_url)
-- so "Load into form" in /admin restores every override cleanly on rebuilds.

ALTER TABLE packages ADD COLUMN build_options_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE build_jobs ADD COLUMN build_options_json TEXT NOT NULL DEFAULT '{}';
