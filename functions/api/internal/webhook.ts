import { verifyHmacSha256 } from '../../_lib/crypto';
import {
  errorResponse,
  formatBytes,
  isArtifactFormat,
  isValidSlug,
  jsonResponse,
  type ArtifactFormat,
  type Env,
} from '../../_lib/env';
import { isValidVkDocId } from '../../_lib/vk';
import { VALID_ARCH, VALID_CATEGORIES, VALID_LIBC } from '../../_lib/validation';

interface WebhookArtifactInput {
  format: ArtifactFormat;
  arch: 'x86_64' | 'aarch64';
  filename: string;
  pkgrel: number;
  size_bytes: number;
  installed_size: number;
  build_date: number;
  packager: string;
  depends: string[];
  files: string[];
  repo_meta: Record<string, unknown>;
  sha256: string;
  pgp_sig_b64: string | null;
  vk_doc: string | null;
  mirror_url: string | null;
}

interface WebhookPackageInput {
  slug: string;
  name: string;
  version: string;
  category: 'apps' | 'games' | 'dev' | 'cli';
  short_label: string;
  tagline: string;
  description: string;
  license: string;
  arch: string[];
  libc: 'static' | 'musl' | 'glibc' | 'appimage';
  icon_url?: string;
  clip_square?: boolean;
  mirrors?: { label: string; region: string; url: string }[];
  repos?: Partial<Record<'apt' | 'pacman' | 'dnf' | 'apk', string>>;
}

interface WebhookPayload {
  job_id: string;
  slug?: string;
  version?: string;
  status: 'running' | 'success' | 'failed';
  error_message?: string | null;
  gh_run_url?: string | null;
  package?: WebhookPackageInput;
  artifacts?: WebhookArtifactInput[];
}

const SHA256_RE = /^[a-f0-9]{64}$/i;
const BASE64_RE = /^[A-Za-z0-9+/=]{32,4096}$/;
const DEFAULT_PACKAGER = 'binaries.cc <maintainers@binaries.cc>';

function sanitizeStringArray(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, maxLen);
    if (!clean) continue;
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeRepoMeta(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  try {
    const serialized = JSON.stringify(raw);
    if (!serialized || serialized.length > 16_384) return {};
    return JSON.parse(serialized) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function validateArtifacts(
  list: unknown,
  defaultArch: 'x86_64' | 'aarch64',
  fallbackBuildDate: number
): WebhookArtifactInput[] | null {
  if (!Array.isArray(list)) return null;
  const out: WebhookArtifactInput[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') return null;
    const rec = item as Record<string, unknown>;
    const rawVkDoc =
      typeof rec.vk_doc === 'string' && rec.vk_doc.trim().length > 0
        ? rec.vk_doc.trim()
        : null;
    if (rawVkDoc && !isValidVkDocId(rawVkDoc)) {
      return null;
    }
    const vkDoc = rawVkDoc;
    const mirrorUrl =
      typeof rec.mirror_url === 'string' && rec.mirror_url.trim().startsWith('https://')
        ? rec.mirror_url.trim()
        : null;
    const rawArch = typeof rec.arch === 'string' ? rec.arch.trim() : defaultArch;
    const arch: 'x86_64' | 'aarch64' = VALID_ARCH.has(rawArch)
      ? (rawArch as 'x86_64' | 'aarch64')
      : defaultArch;
    const rawPkgrel =
      typeof rec.pkgrel === 'number' && Number.isInteger(rec.pkgrel) && rec.pkgrel >= 1
        ? rec.pkgrel
        : 1;
    const installedSize =
      typeof rec.installed_size === 'number' &&
      Number.isFinite(rec.installed_size) &&
      rec.installed_size >= 0
        ? Math.floor(rec.installed_size)
        : 0;
    const buildDate =
      typeof rec.build_date === 'number' &&
      Number.isFinite(rec.build_date) &&
      rec.build_date > 0
        ? Math.floor(rec.build_date)
        : fallbackBuildDate;
    const packager =
      typeof rec.packager === 'string' && rec.packager.trim().length > 0
        ? rec.packager.trim().slice(0, 120)
        : DEFAULT_PACKAGER;
    const rawSig =
      typeof rec.pgp_sig_b64 === 'string' ? rec.pgp_sig_b64.replace(/\s+/g, '') : '';
    const pgpSigB64 = rawSig && BASE64_RE.test(rawSig) ? rawSig : null;

    if (
      typeof rec.format !== 'string' ||
      !isArtifactFormat(rec.format) ||
      typeof rec.filename !== 'string' ||
      rec.filename.trim().length === 0 ||
      typeof rec.size_bytes !== 'number' ||
      !Number.isFinite(rec.size_bytes) ||
      rec.size_bytes < 0 ||
      typeof rec.sha256 !== 'string' ||
      !SHA256_RE.test(rec.sha256) ||
      (!vkDoc && !mirrorUrl)
    ) {
      return null;
    }
    out.push({
      format: rec.format as ArtifactFormat,
      arch,
      filename: rec.filename.trim(),
      pkgrel: rawPkgrel,
      size_bytes: Math.floor(rec.size_bytes),
      installed_size: installedSize,
      build_date: buildDate,
      packager,
      depends: sanitizeStringArray(rec.depends, 128, 96),
      files: sanitizeStringArray(rec.files, 500, 240),
      repo_meta: sanitizeRepoMeta(rec.repo_meta),
      sha256: rec.sha256.toLowerCase(),
      pgp_sig_b64: pgpSigB64,
      vk_doc: vkDoc,
      mirror_url: mirrorUrl,
    });
  }
  return out;
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  if (!env.WEBHOOK_SECRET) {
    return errorResponse(503, 'WEBHOOK_SECRET not configured');
  }
  if (!env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  const rawBody = await request.text();
  const validSig = await verifyHmacSha256(
    env.WEBHOOK_SECRET,
    rawBody,
    request.headers.get('X-Signature-256')
  );
  if (!validSig) {
    return errorResponse(401, 'Invalid webhook signature');
  }

  let payload: WebhookPayload;
  try {
    payload = JSON.parse(rawBody) as WebhookPayload;
  } catch {
    return errorResponse(400, 'Invalid JSON body');
  }

  if (
    !payload ||
    typeof payload.job_id !== 'string' ||
    payload.job_id.trim().length === 0 ||
    !['running', 'success', 'failed'].includes(payload.status)
  ) {
    return errorResponse(400, 'Missing or invalid job_id / status');
  }

  const jobId = payload.job_id.trim();
  const nowIso = new Date().toISOString();
  const finishedAt = payload.status === 'running' ? null : nowIso;
  const statements: D1PreparedStatement[] = [];

  if (payload.status === 'success') {
    const pkg = payload.package;
    const incomingArches =
      Array.isArray(pkg?.arch) && pkg.arch.length > 0
        ? pkg.arch.filter((a): a is 'x86_64' | 'aarch64' => VALID_ARCH.has(a))
        : [];
    const primaryArch: 'x86_64' | 'aarch64' = incomingArches[0] ?? 'x86_64';
    const nowEpoch = Math.floor(Date.now() / 1000);
    const artifacts = validateArtifacts(payload.artifacts, primaryArch, nowEpoch);

    if (
      !pkg ||
      !isValidSlug(pkg.slug) ||
      !pkg.name?.trim() ||
      !pkg.version?.trim() ||
      !VALID_CATEGORIES.has(pkg.category) ||
      !VALID_LIBC.has(pkg.libc) ||
      !artifacts ||
      artifacts.length === 0
    ) {
      return errorResponse(400, 'Invalid package metadata or artifacts for success payload');
    }

    const [existingPkg, existingJob] = await Promise.all([
      env.DB.prepare(
        `SELECT arch_json, version, build_options_json FROM packages WHERE slug = ? LIMIT 1`
      )
        .bind(pkg.slug)
        .first<{ arch_json: string; version: string; build_options_json: string }>(),
      env.DB.prepare(`SELECT build_options_json FROM build_jobs WHERE job_id = ? LIMIT 1`)
        .bind(jobId)
        .first<{ build_options_json: string }>(),
    ]);

    const nextBuildOptionsJson = existingJob?.build_options_json
      ? existingJob.build_options_json
      : existingPkg?.build_options_json || '{}';

    const mergedArchSet = new Set<'x86_64' | 'aarch64'>(
      incomingArches.length > 0 ? incomingArches : ['x86_64']
    );
    if (existingPkg && existingPkg.version === pkg.version.trim()) {
      try {
        const prev = JSON.parse(existingPkg.arch_json) as unknown;
        if (Array.isArray(prev)) {
          for (const a of prev) {
            if (typeof a === 'string' && VALID_ARCH.has(a)) {
              mergedArchSet.add(a as 'x86_64' | 'aarch64');
            }
          }
        }
      } catch {
        // ignore malformed prior arch_json
      }
    }
    const archList = ['x86_64', 'aarch64'].filter((a) =>
      mergedArchSet.has(a as 'x86_64' | 'aarch64')
    );

    const primaryArtifact =
      artifacts.find((a) => a.format === 'tarball') ?? artifacts[0];
    const iconUrl =
      pkg.icon_url && pkg.icon_url.trim().length > 0
        ? pkg.icon_url.trim()
        : '/icons/ghostty.png';
    const binaryUrl = `https://binaries.cc/dl/${pkg.slug}/${primaryArtifact.format}`;
    let isSourceForge = false;
    let isHuggingFace = false;
    if (primaryArtifact.mirror_url) {
      try {
        const mirrorHost = new URL(primaryArtifact.mirror_url).hostname.toLowerCase();
        isSourceForge =
          mirrorHost === 'downloads.sourceforge.net' ||
          mirrorHost.endsWith('.sourceforge.net');
        isHuggingFace =
          mirrorHost === 'huggingface.co' ||
          mirrorHost.endsWith('.huggingface.co') ||
          mirrorHost === 'hf.co';
      } catch {
        isSourceForge = false;
        isHuggingFace = false;
      }
    }
    const defaultMirrors = primaryArtifact.mirror_url
      ? [
          {
            label: isSourceForge
              ? 'SourceForge FRS'
              : isHuggingFace
                ? 'Hugging Face Hub'
                : 'binaries.cc Mirror',
            region: isSourceForge
              ? 'Global Mirrors'
              : isHuggingFace
                ? 'Global CDN'
                : 'Direct HTTPS',
            url: binaryUrl,
          },
        ]
      : [
          {
            label: 'binaries.cc Direct',
            region: 'VK Docs Edge',
            url: binaryUrl,
          },
        ];
    const incomingMirrors = Array.isArray(pkg.mirrors)
      ? pkg.mirrors.filter(
          (m): m is { label: string; region: string; url: string } =>
            Boolean(m && typeof m.url === 'string' && m.url.startsWith('https://'))
        )
      : [];
    const seenMirrorUrls = new Set<string>(defaultMirrors.map((m) => m.url));
    const mirrors = [...defaultMirrors];
    for (const m of incomingMirrors) {
      if (seenMirrorUrls.has(m.url) || m.url === primaryArtifact.mirror_url) continue;
      seenMirrorUrls.add(m.url);
      mirrors.push(m);
    }
    const repos = {
      apt: pkg.repos?.apt || `sudo apt install ${pkg.slug}`,
      pacman: pkg.repos?.pacman || `sudo pacman -S binariescc/${pkg.slug}`,
      dnf: pkg.repos?.dnf || `sudo dnf install ${pkg.slug}`,
      apk: pkg.repos?.apk || `sudo apk add ${pkg.slug}`,
    };

    statements.push(
      env.DB.prepare(
        `INSERT INTO packages (
          slug, name, version, category, short_label, tagline, description, license,
          arch_json, libc, size, sha256, icon_url, clip_square, binary_url,
          mirrors_json, repos_json, build_options_json, verified, featured, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)
        ON CONFLICT(slug) DO UPDATE SET
          name = excluded.name,
          version = excluded.version,
          category = excluded.category,
          short_label = excluded.short_label,
          tagline = excluded.tagline,
          description = excluded.description,
          license = excluded.license,
          arch_json = excluded.arch_json,
          libc = excluded.libc,
          size = excluded.size,
          sha256 = excluded.sha256,
          icon_url = excluded.icon_url,
          clip_square = excluded.clip_square,
          binary_url = excluded.binary_url,
          mirrors_json = excluded.mirrors_json,
          repos_json = excluded.repos_json,
          build_options_json = excluded.build_options_json,
          updated_at = excluded.updated_at`
      ).bind(
        pkg.slug,
        pkg.name.trim(),
        pkg.version.trim(),
        pkg.category,
        (pkg.short_label || pkg.category).trim(),
        (pkg.tagline || pkg.description || pkg.name).trim(),
        (pkg.description || pkg.tagline || pkg.name).trim(),
        (pkg.license || 'MIT').trim(),
        JSON.stringify(archList),
        pkg.libc,
        formatBytes(primaryArtifact.size_bytes),
        primaryArtifact.sha256,
        iconUrl,
        pkg.clip_square ? 1 : 0,
        binaryUrl,
        JSON.stringify(mirrors),
        JSON.stringify(repos),
        nextBuildOptionsJson,
        nowIso.slice(0, 10)
      )
    );

    // Drop stale artifacts from a previous package version so pacman never pairs
    // the new version in `packages` with leftover arch/format rows from an older release.
    if (existingPkg && existingPkg.version !== pkg.version.trim()) {
      statements.push(
        env.DB.prepare(`DELETE FROM artifacts WHERE package_slug = ?`).bind(pkg.slug)
      );
    }

    for (const art of artifacts) {
      statements.push(
        env.DB.prepare(
          `INSERT INTO artifacts (
            package_slug, format, arch, filename, pkgrel, size_bytes,
            installed_size, build_date, packager, depends_json, files_json,
            repo_meta_json, sha256, pgp_sig_b64, vk_doc, mirror_url
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(package_slug, format, arch) DO UPDATE SET
            filename = excluded.filename,
            pkgrel = excluded.pkgrel,
            size_bytes = excluded.size_bytes,
            installed_size = excluded.installed_size,
            build_date = excluded.build_date,
            packager = excluded.packager,
            depends_json = excluded.depends_json,
            files_json = excluded.files_json,
            repo_meta_json = excluded.repo_meta_json,
            sha256 = excluded.sha256,
            pgp_sig_b64 = excluded.pgp_sig_b64,
            vk_doc = excluded.vk_doc,
            mirror_url = excluded.mirror_url,
            created_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`
        ).bind(
          pkg.slug,
          art.format,
          art.arch,
          art.filename,
          art.pkgrel,
          art.size_bytes,
          art.installed_size,
          art.build_date,
          art.packager,
          JSON.stringify(art.depends),
          JSON.stringify(art.files),
          JSON.stringify(art.repo_meta),
          art.sha256,
          art.pgp_sig_b64,
          art.vk_doc,
          art.mirror_url
        )
      );
    }
  }

  const jobSlug = payload.package?.slug || payload.slug || 'unknown';
  const jobVersion = payload.package?.version || payload.version || '0.0.0';

  statements.push(
    env.DB.prepare(
      `INSERT INTO build_jobs (job_id, slug, version, status, error_message, gh_run_url, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(job_id) DO UPDATE SET
         status = excluded.status,
         error_message = excluded.error_message,
         gh_run_url = COALESCE(excluded.gh_run_url, build_jobs.gh_run_url),
         finished_at = COALESCE(excluded.finished_at, build_jobs.finished_at)`
    ).bind(
      jobId,
      jobSlug,
      jobVersion,
      payload.status,
      payload.error_message ?? null,
      payload.gh_run_url ?? null,
      finishedAt
    )
  );

  await env.DB.batch(statements);

  return jsonResponse({ ok: true, job_id: jobId, status: payload.status });
};
