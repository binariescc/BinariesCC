export const ARTIFACT_FORMATS = ['tarball', 'arch', 'deb', 'rpm', 'apk'] as const;

export type ArtifactFormat = (typeof ARTIFACT_FORMATS)[number];

export interface Env {
  DB: D1Database;
  VK_TOKEN?: string;
  WEBHOOK_SECRET?: string;
  ADMIN_EMAILS?: string;
  ADMIN_GITHUB_LOGINS?: string;
  ADMIN_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GITHUB_OAUTH_CLIENT_ID?: string;
  GITHUB_OAUTH_CLIENT_SECRET?: string;
  GOOGLE_REFRESH_TOKEN?: string;
  GOOGLE_STAGING_FOLDER_ID?: string;
  GH_PAT?: string;
  GH_BUILDER_REPO?: string;
  REPO_GPG_SEED_B64?: string;
  REPO_GPG_FPR?: string;
  APK_RSA_PKCS8_B64?: string;
}

export function isArtifactFormat(value: string): value is ArtifactFormat {
  return (ARTIFACT_FORMATS as readonly string[]).includes(value);
}

export function isValidSlug(value: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,63}$/.test(value);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let unitIdx = 0;
  while (val >= 1024 && unitIdx < units.length - 1) {
    val /= 1024;
    unitIdx++;
  }
  return `${val >= 100 ? val.toFixed(1) : val.toFixed(2).replace(/\.00$/, '.0')} ${units[unitIdx]}`;
}

export function jsonResponse(
  data: unknown,
  init: ResponseInit = {}
): Response {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json; charset=utf-8');
  }
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function errorResponse(status: number, error: string): Response {
  return jsonResponse({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
}
