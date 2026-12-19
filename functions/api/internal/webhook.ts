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

interface WebhookArtifactInput {
  format: string;
  filename: string;
  size_bytes: number;
  sha256: string;
  vk_doc?: string | null;
  mirror_url?: string | null;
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

const VALID_CATEGORIES = new Set(['apps', 'games', 'dev', 'cli']);
const VALID_LIBC = new Set(['static', 'musl', 'glibc', 'appimage']);
const SHA256_RE = /^[a-f0-9]{64}$/i;

function validateArtifacts(list: unknown): WebhookArtifactInput[] | null {
  if (!Array.isArray(list)) return null;
  const out: WebhookArtifactInput[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') return null;
    const rec = item as Record<string, unknown>;
    const vkDoc =
      typeof rec.vk_doc === 'string' && rec.vk_doc.trim().length > 0
        ? rec.vk_doc.trim()
        : null;
    const mirrorUrl =
      typeof rec.mirror_url === 'string' && rec.mirror_url.trim().startsWith('https://')
        ? rec.mirror_url.trim()
        : null;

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
      filename: rec.filename.trim(),
      size_bytes: Math.floor(rec.size_bytes),
      sha256: rec.sha256.toLowerCase(),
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
    const artifacts = validateArtifacts(payload.artifacts);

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

    const primaryArtifact =
      artifacts.find((a) => a.format === 'tarball') ?? artifacts[0];
    const archList =
      Array.isArray(pkg.arch) && pkg.arch.length > 0 ? pkg.arch : ['x86_64'];
    const iconUrl =
      pkg.icon_url && pkg.icon_url.trim().length > 0
        ? pkg.icon_url.trim()
        : '/icons/ghostty.png';
    const binaryUrl = `https://binaries.cc/dl/${pkg.slug}/${primaryArtifact.format}`;
    const mirrors =
      Array.isArray(pkg.mirrors) && pkg.mirrors.length > 0
        ? pkg.mirrors
        : [
            {
              label: 'binaries.cc Direct',
              region: 'VK Docs Edge',
              url: binaryUrl,
            },
          ];
    const repos = {
      apt: pkg.repos?.apt || `sudo apt install ${pkg.slug}`,
      pacman: pkg.repos?.pacman || `sudo pacman -S ${pkg.slug}`,
      dnf: pkg.repos?.dnf || `sudo dnf install ${pkg.slug}`,
      apk: pkg.repos?.apk || `sudo apk add ${pkg.slug}`,
    };

    statements.push(
      env.DB.prepare(
        `INSERT INTO packages (
          slug, name, version, category, short_label, tagline, description, license,
          arch_json, libc, size, sha256, icon_url, clip_square, binary_url,
          mirrors_json, repos_json, verified, featured, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)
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
        nowIso.slice(0, 10)
      )
    );

    for (const art of artifacts) {
      statements.push(
        env.DB.prepare(
          `INSERT INTO artifacts (
            package_slug, format, filename, size_bytes, sha256, vk_doc, mirror_url
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(package_slug, format) DO UPDATE SET
            filename = excluded.filename,
            size_bytes = excluded.size_bytes,
            sha256 = excluded.sha256,
            vk_doc = excluded.vk_doc,
            mirror_url = excluded.mirror_url,
            created_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`
        ).bind(
          pkg.slug,
          art.format,
          art.filename,
          art.size_bytes,
          art.sha256,
          art.vk_doc ?? null,
          art.mirror_url ?? null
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

  if (payload.status === 'success' && env.CF_DEPLOY_HOOK) {
    context.waitUntil(
      fetch(env.CF_DEPLOY_HOOK, { method: 'POST' }).catch(() => {})
    );
  }

  return jsonResponse({ ok: true, job_id: jobId, status: payload.status });
};
