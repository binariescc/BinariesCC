import { errorResponse, jsonResponse, type Env } from '../../../_lib/env';

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB
const SAFE_CONTENT_TYPE_RE = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i;

interface UploadInitBody {
  filename?: unknown;
  sizeBytes?: unknown;
  contentType?: unknown;
}

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

function sanitizeFilename(raw: string): string {
  return raw
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[\\/]+/g, '_')
    .trim()
    .slice(0, 200);
}

async function getGoogleAccessToken(env: Env): Promise<string> {
  const form = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    client_secret: env.GOOGLE_CLIENT_SECRET!,
    refresh_token: env.GOOGLE_REFRESH_TOKEN!,
    grant_type: 'refresh_token',
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });

  const data = (await res.json().catch(() => ({}))) as GoogleTokenResponse;
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || `Google OAuth HTTP ${res.status}`);
  }
  return data.access_token;
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (
    !env.GOOGLE_CLIENT_ID ||
    !env.GOOGLE_CLIENT_SECRET ||
    !env.GOOGLE_REFRESH_TOKEN ||
    !env.GOOGLE_STAGING_FOLDER_ID
  ) {
    return errorResponse(
      503,
      'Google Drive staging credentials are not configured (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, GOOGLE_STAGING_FOLDER_ID)'
    );
  }

  let body: UploadInitBody;
  try {
    body = (await request.json()) as UploadInitBody;
  } catch {
    return errorResponse(400, 'Invalid JSON body');
  }

  const rawFilename = typeof body.filename === 'string' ? body.filename : '';
  const filename = sanitizeFilename(rawFilename);
  if (!filename) {
    return errorResponse(400, 'Missing or invalid filename');
  }

  const sizeBytes =
    typeof body.sizeBytes === 'number' && Number.isInteger(body.sizeBytes)
      ? body.sizeBytes
      : -1;
  if (sizeBytes <= 0 || sizeBytes > MAX_UPLOAD_BYTES) {
    return errorResponse(400, 'sizeBytes must be between 1 byte and 4 GiB');
  }

  const rawType = typeof body.contentType === 'string' ? body.contentType.trim() : '';
  const contentType = SAFE_CONTENT_TYPE_RE.test(rawType)
    ? rawType
    : 'application/octet-stream';

  // Forward exact request Origin so Google Drive attaches CORS headers to the resumable session
  const origin = request.headers.get('Origin')?.trim() || new URL(request.url).origin;

  let accessToken: string;
  try {
    accessToken = await getGoogleAccessToken(env);
  } catch (err) {
    return errorResponse(
      502,
      `Google token exchange failed: ${err instanceof Error ? err.message : 'unknown error'}`
    );
  }

  const driveInitUrl =
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size';

  const initRes = await fetch(driveInitUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      Origin: origin,
      'X-Upload-Content-Type': contentType,
      'X-Upload-Content-Length': String(sizeBytes),
    },
    body: JSON.stringify({
      name: `${Date.now()}-${filename}`,
      parents: [env.GOOGLE_STAGING_FOLDER_ID.trim()],
    }),
  });

  if (!initRes.ok) {
    const errText = await initRes.text().catch(() => '');
    return errorResponse(
      502,
      `Google Drive resumable init failed (${initRes.status}): ${errText.slice(0, 240)}`
    );
  }

  const sessionUri = initRes.headers.get('Location')?.trim() || '';
  if (!sessionUri.startsWith('https://www.googleapis.com/upload/drive/v3/files')) {
    return errorResponse(502, 'Google Drive did not return a valid resumable sessionUri');
  }

  // Never expose Google OAuth tokens to the browser — return only the single-file sessionUri
  return jsonResponse({ sessionUri }, { headers: { 'Cache-Control': 'no-store' } });
};
