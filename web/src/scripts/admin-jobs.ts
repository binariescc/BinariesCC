type JobStatus = 'queued' | 'running' | 'success' | 'failed';

interface BuildJob {
  job_id: string;
  slug: string;
  version: string;
  status: JobStatus;
  error_message: string | null;
  gh_run_url: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface AdminJobsOptions {
  readonly getAuthHeaders: () => Record<string, string>;
  readonly onAuthorized: (mode: string, email?: string) => void;
  readonly onUnauthorized: (
    status: 401 | 403,
    data: { auth_mode?: string; email?: string; error?: string }
  ) => void;
}

export interface AdminJobsController {
  load(silent?: boolean): Promise<void>;
  stopPolling(): void;
}

const POLL_INTERVAL_MS = 5000;

const STATUS_LABELS: Record<JobStatus, string> = {
  queued: 'В очереди',
  running: 'Собирается',
  success: 'Готово',
  failed: 'Ошибка',
};

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/**
 * Fetches, renders, and demand-polls recent `build_jobs` from `/api/admin/jobs`.
 * Automatically pauses polling when no active jobs exist or the tab is hidden.
 */
export function createAdminJobsController(opts: AdminJobsOptions): AdminJobsController {
  const jobsListEl = document.getElementById('jobs-list');
  const jobsCountPill = document.getElementById('jobs-count-pill');
  const jobsPollLabel = document.getElementById('jobs-poll-label');
  const refreshJobsBtn = document.getElementById('btn-refresh-jobs');

  let pollTimer: number | null = null;
  let hasActiveJobs = false;

  const stopPolling = () => {
    if (pollTimer !== null) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
  };

  const renderMessage = (text: string) => {
    if (!jobsListEl) return;
    jobsListEl.replaceChildren();
    const box = document.createElement('div');
    box.className =
      'rounded-[16px] bg-[var(--code-bg)] px-4 py-6 text-center text-[13px] text-[var(--muted-foreground)]';
    box.textContent = text;
    jobsListEl.append(box);
  };

  const renderJobs = (jobs: BuildJob[]) => {
    if (!jobsListEl) return;
    jobsListEl.replaceChildren();

    if (jobsCountPill) jobsCountPill.textContent = String(jobs.length);

    if (jobs.length === 0) {
      renderMessage('Сборок пока нет — запустите первый релиз слева.');
      return;
    }

    for (const job of jobs) {
      const card = document.createElement('div');
      card.className =
        'flex flex-col gap-2.5 rounded-[16px] bg-[var(--code-bg)] p-3.5 shadow-[inset_0_0_0_1px_var(--hairline)]';

      const topRow = document.createElement('div');
      topRow.className = 'flex items-center justify-between gap-2';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'min-w-0 truncate';
      const slugSpan = document.createElement('span');
      slugSpan.className = 'text-[13.5px] font-medium text-[var(--foreground)]';
      slugSpan.textContent = job.slug;
      const verSpan = document.createElement('span');
      verSpan.className = 'mono-num ml-1.5 text-[12px] text-[var(--muted-foreground)]';
      verSpan.textContent = `v${job.version}`;
      titleWrap.append(slugSpan, verSpan);

      const statusBadge = document.createElement('span');
      statusBadge.className = 'job-status-pill shrink-0';
      statusBadge.dataset.status = job.status;
      statusBadge.textContent = STATUS_LABELS[job.status] ?? job.status;

      topRow.append(titleWrap, statusBadge);
      card.append(topRow);

      const metaRow = document.createElement('div');
      metaRow.className =
        'flex items-center justify-between gap-2 text-[11.5px] text-[var(--subtle-foreground)]';

      const timeEl = document.createElement('span');
      timeEl.className = 'mono-num';
      timeEl.textContent = formatTimestamp(job.created_at);
      metaRow.append(timeEl);

      if (job.gh_run_url && job.gh_run_url.startsWith('https://')) {
        const logLink = document.createElement('a');
        logLink.href = job.gh_run_url;
        logLink.target = '_blank';
        logLink.rel = 'noopener noreferrer';
        logLink.className = 'font-medium text-[var(--link-accent)] no-underline hover:underline';
        logLink.textContent = 'Лог Actions ↗';
        metaRow.append(logLink);
      } else {
        const idHint = document.createElement('span');
        idHint.className = 'mono-num';
        idHint.textContent = job.job_id.slice(0, 8);
        metaRow.append(idHint);
      }

      card.append(metaRow);

      if (job.error_message) {
        const errBox = document.createElement('p');
        errBox.className =
          'mono-num m-0 break-words rounded-[10px] bg-[var(--surface)] px-2.5 py-2 text-[11.5px] leading-snug text-[var(--muted-foreground)]';
        errBox.textContent = job.error_message;
        card.append(errBox);
      }

      jobsListEl.append(card);
    }
  };

  const scheduleNextPoll = () => {
    stopPolling();
    if (!hasActiveJobs || document.visibilityState !== 'visible') return;
    pollTimer = window.setTimeout(() => {
      void load(true);
    }, POLL_INTERVAL_MS);
  };

  const load = async (silent = false) => {
    stopPolling();
    try {
      const res = await fetch('/api/admin/jobs', {
        headers: {
          Accept: 'application/json',
          ...opts.getAuthHeaders(),
        },
      });

      const data = (await res.json().catch(() => ({}))) as {
        jobs?: BuildJob[];
        auth_mode?: string;
        auth_email?: string;
        email?: string;
        error?: string;
      };

      if (res.status === 401 || res.status === 403) {
        hasActiveJobs = false;
        opts.onUnauthorized(res.status, data);
        if (jobsPollLabel) {
          jobsPollLabel.textContent = res.status === 401 ? 'Требуется вход' : 'Нет прав';
        }
        renderMessage(
          res.status === 401
            ? 'Войдите, чтобы увидеть историю сборок.'
            : 'История сборок доступна только администраторам.'
        );
        return;
      }

      if (!res.ok) {
        if (!silent && jobsPollLabel) {
          jobsPollLabel.textContent = data.error || `Ошибка HTTP ${res.status}`;
        }
        return;
      }

      opts.onAuthorized(data.auth_mode || 'oauth', data.auth_email);
      const jobs = Array.isArray(data.jobs) ? data.jobs : [];
      renderJobs(jobs);

      hasActiveJobs = jobs.some((j) => j.status === 'queued' || j.status === 'running');
      if (jobsPollLabel) {
        jobsPollLabel.textContent = hasActiveJobs ? 'Автообновление каждые 5 с' : 'Актуально';
      }
      scheduleNextPoll();
    } catch {
      if (!silent && jobsPollLabel) {
        jobsPollLabel.textContent = 'Нет соединения с API';
      }
    }
  };

  refreshJobsBtn?.addEventListener('click', () => {
    void load(false);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && hasActiveJobs) {
      void load(true);
    } else {
      stopPolling();
    }
  });

  return { load, stopPolling };
}
