import type { FeedbackController } from './clipboard';

export interface AdminUserItem {
  id: number;
  email: string | null;
  display_name: string;
  avatar_url: string | null;
  role: 'user' | 'admin';
  preferred_distro: string;
  saved_count: number;
  providers: ('google' | 'github')[];
  pending_invite: boolean;
  is_self: boolean;
  is_env_admin: boolean;
  active_sessions: number;
  created_at: string;
}

export interface AdminUsersController {
  load(silent?: boolean): Promise<void>;
  showUnauthorized(status: 401 | 403): void;
}

export interface AdminUsersOptions {
  readonly getAuthHeaders: () => Record<string, string>;
  readonly feedback: FeedbackController;
  readonly onUnauthorized: (status: 401 | 403, data: { auth_mode?: string; email?: string; error?: string }) => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSvgIcon(paths: string[], viewBox = '0 0 24 24', fill = 'currentColor'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', fill);
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function createProviderBadge(provider: 'google' | 'github' | 'pending'): HTMLElement {
  const pill = document.createElement('span');
  pill.className =
    'inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--secondary)] px-2.5 text-[11.5px] font-medium text-[var(--foreground)]';

  if (provider === 'google') {
    pill.title = 'Вход через Google OAuth';
    pill.setAttribute('aria-label', 'Вход через Google');
    const icon = createSvgIcon([
      'M21.8 12.23c0-.72-.06-1.42-.19-2.09H12v3.96h5.5a4.7 4.7 0 0 1-2.04 3.09v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.52Z',
      'M12 22c2.76 0 5.08-.91 6.77-2.47l-3.3-2.56c-.91.61-2.08.98-3.47.98-2.67 0-4.93-1.8-5.74-4.22H2.85v2.64A10.22 10.22 0 0 0 12 22Z',
      'M6.26 13.73a6.14 6.14 0 0 1 0-3.46V7.63H2.85a10.22 10.22 0 0 0 0 8.74l3.41-2.64Z',
      'M12 6.05c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.07 2.99 14.76 2 12 2A10.22 10.22 0 0 0 2.85 7.63l3.41 2.64c.81-2.42 3.07-4.22 5.74-4.22Z',
    ]);
    const label = document.createElement('span');
    label.textContent = 'Google';
    pill.append(icon, label);
    return pill;
  }

  if (provider === 'github') {
    pill.title = 'Вход через GitHub OAuth';
    pill.setAttribute('aria-label', 'Вход через GitHub');
    const icon = createSvgIcon([
      'M12 2C6.48 2 2 6.58 2 12.24c0 4.52 2.87 8.36 6.84 9.71.5.1.68-.22.68-.49 0-.24-.01-.88-.01-1.73-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.49-1.11-1.49-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.89 1.56 2.34 1.11 2.91.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.14-4.56-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.3.1-2.71 0 0 .84-.28 2.75 1.05A9.35 9.35 0 0 1 12 6.84c.85 0 1.71.12 2.51.35 1.91-1.33 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.6.69.49A10.22 10.22 0 0 0 22 12.24C22 6.58 17.52 2 12 2Z',
    ]);
    const label = document.createElement('span');
    label.textContent = 'GitHub';
    pill.append(icon, label);
    return pill;
  }

  pill.className =
    'inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--secondary)] px-2.5 text-[11.5px] font-medium text-[var(--muted-foreground)]';
  pill.title = 'Роль admin применится при первом входе через Google или GitHub';
  const clockSvg = document.createElementNS(SVG_NS, 'svg');
  clockSvg.setAttribute('viewBox', '0 0 24 24');
  clockSvg.setAttribute('width', '13');
  clockSvg.setAttribute('height', '13');
  clockSvg.setAttribute('fill', 'none');
  clockSvg.setAttribute('stroke', 'currentColor');
  clockSvg.setAttribute('stroke-width', '2');
  clockSvg.setAttribute('stroke-linecap', 'round');
  clockSvg.setAttribute('stroke-linejoin', 'round');
  clockSvg.setAttribute('aria-hidden', 'true');
  const circle = document.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', '12');
  circle.setAttribute('cy', '12');
  circle.setAttribute('r', '9');
  const poly = document.createElementNS(SVG_NS, 'polyline');
  poly.setAttribute('points', '12 7 12 12 15 14');
  clockSvg.append(circle, poly);

  const label = document.createElement('span');
  label.textContent = 'Ожидает входа';
  pill.append(clockSvg, label);
  return pill;
}

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: 'short',
  }).format(date);
}

export function createAdminUsersController(opts: AdminUsersOptions): AdminUsersController {
  const listEl = document.getElementById('users-list');
  const countPill = document.getElementById('users-count-pill');
  const tabCountEl = document.getElementById('admin-tab-users-count');
  const statusEl = document.getElementById('users-status-label');
  const refreshBtn = document.getElementById('btn-refresh-users');
  const addForm = document.getElementById('add-admin-form') as HTMLFormElement | null;
  const emailInput = document.getElementById('add-admin-email') as HTMLInputElement | null;
  const addBtn = document.getElementById('btn-add-admin') as HTMLButtonElement | null;
  const errorEl = document.getElementById('users-error');

  const setError = (msg: string | null) => {
    if (!errorEl) return;
    if (!msg) {
      errorEl.textContent = '';
      errorEl.classList.add('hidden');
      return;
    }
    errorEl.textContent = msg;
    errorEl.classList.remove('hidden');
  };

  const renderMessage = (text: string) => {
    if (!listEl) return;
    listEl.replaceChildren();
    const box = document.createElement('div');
    box.className =
      'rounded-[16px] bg-[var(--code-bg)] px-4 py-8 text-center text-[13px] text-[var(--muted-foreground)]';
    box.textContent = text;
    listEl.append(box);
  };

  const mutateRole = async (user: AdminUserItem, nextRole: 'admin' | 'user', btn: HTMLButtonElement) => {
    btn.disabled = true;
    setError(null);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...opts.getAuthHeaders(),
        },
        body: JSON.stringify({ user_id: user.id, role: nextRole }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || `Ошибка изменения роли (HTTP ${res.status})`);
        return;
      }
      opts.feedback.showToast(
        nextRole === 'admin'
          ? `${user.display_name} назначен администратором`
          : `Права администратора сняты с ${user.display_name}`
      );
      await load(true);
    } catch {
      setError('Сетевая ошибка при обновлении роли');
    } finally {
      btn.disabled = false;
    }
  };

  const deleteInvite = async (user: AdminUserItem, btn: HTMLButtonElement) => {
    btn.disabled = true;
    setError(null);
    try {
      const res = await fetch(`/api/admin/users?id=${encodeURIComponent(String(user.id))}`, {
        method: 'DELETE',
        headers: opts.getAuthHeaders(),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || `Ошибка удаления приглашения (HTTP ${res.status})`);
        return;
      }
      opts.feedback.showToast('Приглашение отменено');
      await load(true);
    } catch {
      setError('Сетевая ошибка при отмене приглашения');
    } finally {
      btn.disabled = false;
    }
  };

  const renderUsers = (users: AdminUserItem[]) => {
    if (!listEl) return;
    listEl.replaceChildren();

    const adminCount = users.filter((u) => u.role === 'admin').length;
    if (countPill) countPill.textContent = String(users.length);
    if (tabCountEl) tabCountEl.textContent = String(users.length);
    if (statusEl) {
      statusEl.textContent = `Админов: ${adminCount} · всего: ${users.length}`;
    }

    if (users.length === 0) {
      renderMessage('Пользователей пока нет — они появятся после первого входа через Google или GitHub.');
      return;
    }

    for (const user of users) {
      const row = document.createElement('div');
      row.className =
        'flex flex-col justify-between gap-3 rounded-[16px] bg-[var(--code-bg)] px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--hairline)] sm:flex-row sm:items-center';

      // Left: avatar + identity
      const left = document.createElement('div');
      left.className = 'flex min-w-0 items-center gap-3';

      if (user.avatar_url) {
        const img = document.createElement('img');
        img.src = user.avatar_url;
        img.alt = user.display_name;
        img.referrerPolicy = 'no-referrer';
        img.className = 'size-9 shrink-0 rounded-full bg-[var(--secondary)] object-cover';
        left.append(img);
      } else {
        const fallback = document.createElement('div');
        fallback.className =
          'flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--secondary)] text-[13px] font-medium text-[var(--foreground)]';
        fallback.textContent = (user.display_name || user.email || '?').charAt(0).toUpperCase();
        left.append(fallback);
      }

      const info = document.createElement('div');
      info.className = 'min-w-0';

      const nameRow = document.createElement('div');
      nameRow.className = 'flex flex-wrap items-center gap-2';

      const nameEl = document.createElement('span');
      nameEl.className = 'truncate text-[13.5px] font-medium text-[var(--foreground)]';
      nameEl.textContent = user.display_name;
      nameRow.append(nameEl);

      const roleBadge = document.createElement('span');
      roleBadge.className = 'job-status-pill';
      if (user.role === 'admin') {
        roleBadge.dataset.status = 'running';
        roleBadge.textContent = user.is_env_admin ? 'owner' : 'admin';
      } else {
        roleBadge.textContent = 'user';
      }
      nameRow.append(roleBadge);

      if (user.is_self) {
        const selfTag = document.createElement('span');
        selfTag.className = 'text-[11px] text-[var(--subtle-foreground)]';
        selfTag.textContent = 'это вы';
        nameRow.append(selfTag);
      }

      const subRow = document.createElement('div');
      subRow.className =
        'mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--muted-foreground)]';

      const emailEl = document.createElement('span');
      emailEl.className = 'truncate';
      emailEl.textContent = user.email || 'без email';
      subRow.append(emailEl);

      const metaEl = document.createElement('span');
      metaEl.className = 'mono-num text-[11.5px] text-[var(--subtle-foreground)]';
      metaEl.textContent = user.pending_invite
        ? `добавлен ${formatShortDate(user.created_at)}`
        : `· ${user.preferred_distro} · ${user.saved_count} сохр. · ${formatShortDate(user.created_at)}`;
      subRow.append(metaEl);

      info.append(nameRow, subRow);
      left.append(info);

      // Right: auth method badges + role action
      const right = document.createElement('div');
      right.className = 'flex flex-wrap items-center gap-2 sm:shrink-0';

      const providersWrap = document.createElement('div');
      providersWrap.className = 'flex items-center gap-1.5';
      if (user.providers.length > 0) {
        for (const p of user.providers) {
          providersWrap.append(createProviderBadge(p));
        }
      } else {
        providersWrap.append(createProviderBadge('pending'));
      }
      right.append(providersWrap);

      if (user.pending_invite) {
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'pill-btn-ghost h-8 px-3 text-[12px]';
        cancelBtn.textContent = 'Отменить';
        cancelBtn.addEventListener('click', () => {
          void deleteInvite(user, cancelBtn);
        });
        right.append(cancelBtn);
      } else if (!user.is_self && !user.is_env_admin) {
        const roleBtn = document.createElement('button');
        roleBtn.type = 'button';
        if (user.role === 'admin') {
          roleBtn.className = 'pill-btn-ghost h-8 px-3 text-[12px]';
          roleBtn.textContent = 'Снять права';
          roleBtn.addEventListener('click', () => {
            void mutateRole(user, 'user', roleBtn);
          });
        } else {
          roleBtn.className = 'pill-btn-soft h-8 px-3.5 text-[12px]';
          roleBtn.textContent = 'Сделать админом';
          roleBtn.addEventListener('click', () => {
            void mutateRole(user, 'admin', roleBtn);
          });
        }
        right.append(roleBtn);
      }

      row.append(left, right);
      listEl.append(row);
    }
  };

  const showUnauthorized = (status: 401 | 403) => {
    if (statusEl) statusEl.textContent = status === 401 ? 'Требуется вход' : 'Нет прав';
    renderMessage(
      status === 401
        ? 'Войдите, чтобы управлять пользователями и ролями.'
        : 'Список пользователей доступен только администраторам.'
    );
  };

  const load = async (silent = false) => {
    if (!silent) setError(null);
    try {
      const res = await fetch('/api/admin/users', {
        headers: {
          Accept: 'application/json',
          ...opts.getAuthHeaders(),
        },
      });
      const data = (await res.json().catch(() => ({}))) as {
        users?: AdminUserItem[];
        auth_mode?: string;
        email?: string;
        error?: string;
      };

      if (res.status === 401 || res.status === 403) {
        showUnauthorized(res.status);
        opts.onUnauthorized(res.status, data);
        return;
      }

      if (!res.ok) {
        if (!silent) setError(data.error || `Не удалось загрузить пользователей (HTTP ${res.status})`);
        return;
      }

      renderUsers(Array.isArray(data.users) ? data.users : []);
    } catch {
      if (!silent) setError('Нет соединения с API пользователей');
    }
  };

  refreshBtn?.addEventListener('click', () => {
    void load(false);
  });

  addForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = emailInput?.value.trim().toLowerCase() || '';
    if (!email) {
      setError('Введите email пользователя');
      emailInput?.focus();
      return;
    }

    setError(null);
    if (addBtn) addBtn.disabled = true;
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...opts.getAuthHeaders(),
        },
        body: JSON.stringify({ email }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        action?: 'promoted' | 'invited' | 'already_admin';
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || `Ошибка назначения админа (HTTP ${res.status})`);
        return;
      }

      if (emailInput) emailInput.value = '';
      const toastMsg =
        data.action === 'promoted'
          ? `${email} повышен до администратора`
          : data.action === 'already_admin'
            ? `${email} уже является администратором`
            : `${email} добавлен — права включатся при первом входе`;
      opts.feedback.showToast(toastMsg);
      await load(true);
    } catch {
      setError('Сетевая ошибка при добавлении администратора');
    } finally {
      if (addBtn) addBtn.disabled = false;
    }
  });

  return { load, showUnauthorized };
}
