import { errorResponse, jsonResponse, type Env } from '../../_lib/env';

interface BuildJobRow {
  job_id: string;
  slug: string;
  version: string;
  status: 'queued' | 'running' | 'success' | 'failed';
  error_message: string | null;
  gh_run_url: string | null;
  created_at: string;
  finished_at: string | null;
}

export const onRequestGet: PagesFunction<Env> = async ({ env, data }) => {
  if (!env.DB) {
    return errorResponse(503, 'Database binding unavailable');
  }

  const result = await env.DB.prepare(
    `SELECT job_id, slug, version, status, error_message, gh_run_url, created_at, finished_at
     FROM build_jobs
     ORDER BY created_at DESC
     LIMIT 25`
  ).all<BuildJobRow>();

  const auth = data.adminAuth as { mode?: string; email?: string } | undefined;

  return jsonResponse(
    {
      auth_mode: auth?.mode ?? 'unknown',
      auth_email: auth?.email ?? '',
      jobs: result.results ?? [],
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
};
