import { PACKAGE_MANAGERS, type PackageManager } from '../data/repos';
import type { FeedbackController } from './clipboard';
import type { ReelTooltipController } from './reel-tooltip';

export interface PreferencesOptions {
  readonly validSlugs: ReadonlySet<string>;
  readonly feedback: FeedbackController;
  readonly topTooltip: ReelTooltipController | null;
  readonly onOpenSaved: () => void;
  readonly onPopoverOpen: () => void;
  readonly onSavedChange: () => void;
}

export interface PreferencesController {
  getPackageManager(): PackageManager;
  isSaved(slug: string): boolean;
  toggleSaved(slug: string): boolean;
  pruneSavedSlugs(): void;
  isAccountOpen(): boolean;
  setAccountOpen(open: boolean): void;
}

interface AuthUser {
  id: number;
  email: string | null;
  display_name: string;
  avatar_url: string | null;
  role: 'user' | 'admin';
  preferred_distro: string;
  saved_slugs: string[];
}

const THEME_STORAGE_KEY = 'binariescc-theme';
const DISTRO_STORAGE_KEY = 'binariescc-distro';
const SAVED_STORAGE_KEY = 'binariescc-saved';

function isPackageManager(value: string | null | undefined): value is PackageManager {
  return Boolean(value && (PACKAGE_MANAGERS as readonly string[]).includes(value));
}

function readStoredDistro(): PackageManager {
  try {
    const raw = localStorage.getItem(DISTRO_STORAGE_KEY);
    if (isPackageManager(raw)) return raw;
  } catch {}
  return 'pacman';
}

function readStoredSaved(): Set<string> {
  try {
    const raw = localStorage.getItem(SAVED_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return new Set(
          parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
        );
      }
    }
  } catch {}
  return new Set();
}

/**
 * Manages dark/light theme, preferred Linux package manager, saved package slugs,
 * Google OAuth account state sync, and the origin-aware account popover.
 */
export function createPreferencesController(
  opts: PreferencesOptions
): PreferencesController {
  let activeDistro: PackageManager = readStoredDistro();
  let accountOpen = false;
  let currentUser: AuthUser | null = null;
  const savedSlugs = readStoredSaved();

  const themeBtn = document.getElementById('btn-catalog-theme') as HTMLButtonElement | null;
  const accountBtn = document.getElementById('btn-account') as HTMLButtonElement | null;
  const accountPopover = document.getElementById('account-popover');
  const accountDistroLabel = document.getElementById('account-distro-label');
  const accountDisplayName = document.getElementById('account-display-name');
  const accountSubtitlePrefix = document.getElementById('account-subtitle-prefix');
  const accountAvatarFallback = document.getElementById('account-avatar-fallback');
  const accountAvatarImg = document.getElementById('account-avatar-img') as HTMLImageElement | null;
  const accountGuestActions = document.getElementById('account-guest-actions');
  const accountUserActions = document.getElementById('account-user-actions');
  const accountAdminLink = document.getElementById('account-admin-link');
  const accountLogoutBtn = document.getElementById('account-logout-btn');
  const accountDeleteBtn = document.getElementById('account-delete-btn') as HTMLButtonElement | null;
  const accountDeleteLabel = document.getElementById('account-delete-label');
  const savedCountBadge = document.getElementById('saved-count-badge');
  let deleteArmTimer: number | null = null;
  const distroButtons = document.querySelectorAll<HTMLButtonElement>('[data-distro-pick]');
  const openSavedBtn = document.getElementById('account-open-saved');

  const syncThemeUI = () => {
    const current = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    opts.topTooltip?.updateLabel(0, current === 'dark' ? 'Светлая тема' : 'Тёмная тема');
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) {
      meta.content = current === 'dark' ? '#0d0e11' : '#f5f5f7';
    }
  };

  const syncDistroUI = () => {
    distroButtons.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.distroPick === activeDistro));
    });
    if (accountDistroLabel) {
      accountDistroLabel.textContent = activeDistro;
    }
    const labelPrefix = currentUser ? currentUser.display_name : 'Профиль';
    opts.topTooltip?.updateLabel(1, `${labelPrefix} · ${activeDistro}`);
  };

  const syncSavedBadge = () => {
    if (savedCountBadge) {
      savedCountBadge.textContent = String(savedSlugs.size);
    }
  };

  const syncAuthUI = () => {
    const signedIn = currentUser !== null;

    if (accountDisplayName) {
      accountDisplayName.textContent = currentUser ? currentUser.display_name : 'Linux desktop';
    }
    if (accountSubtitlePrefix) {
      accountSubtitlePrefix.textContent = currentUser?.email || (signedIn ? 'Аккаунт' : 'x86_64');
    }

    if (accountAvatarImg && accountAvatarFallback) {
      if (currentUser?.avatar_url) {
        accountAvatarImg.src = currentUser.avatar_url;
        accountAvatarImg.alt = currentUser.display_name;
        accountAvatarImg.classList.remove('hidden');
        accountAvatarFallback.classList.add('hidden');
      } else {
        accountAvatarImg.removeAttribute('src');
        accountAvatarImg.classList.add('hidden');
        accountAvatarFallback.classList.remove('hidden');
      }
    }

    accountGuestActions?.classList.toggle('hidden', signedIn);
    if (accountUserActions) {
      accountUserActions.classList.toggle('hidden', !signedIn);
      accountUserActions.classList.toggle('flex', signedIn);
    }

    const isAdmin = currentUser?.role === 'admin';
    if (accountAdminLink) {
      accountAdminLink.classList.toggle('hidden', !isAdmin);
      accountAdminLink.classList.toggle('inline-flex', isAdmin);
    }

    syncDistroUI();
  };

  const pushPreferencesToServer = () => {
    if (!currentUser) return;
    void fetch('/api/auth/preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preferred_distro: activeDistro,
        saved_slugs: [...savedSlugs],
      }),
    }).catch(() => {});
  };

  const resetDeleteArm = () => {
    if (deleteArmTimer !== null) {
      window.clearTimeout(deleteArmTimer);
      deleteArmTimer = null;
    }
    if (accountDeleteBtn) {
      accountDeleteBtn.dataset.armed = 'false';
      accountDeleteBtn.classList.remove('status-err-text');
    }
    if (accountDeleteLabel) accountDeleteLabel.textContent = 'Удалить аккаунт';
  };

  const setAccountOpen = (open: boolean) => {
    accountOpen = open;
    if (open) opts.topTooltip?.hide();
    if (!open) resetDeleteArm();
    if (accountPopover) {
      accountPopover.dataset.open = String(open);
      accountPopover.setAttribute('aria-hidden', String(!open));
    }
    accountBtn?.setAttribute('aria-expanded', String(open));
  };

  const toggleSaved = (slug: string): boolean => {
    let added: boolean;
    if (savedSlugs.has(slug)) {
      savedSlugs.delete(slug);
      opts.feedback.showToast('Удалено из сохранённых');
      added = false;
    } else {
      savedSlugs.add(slug);
      opts.feedback.pulseBrand();
      opts.feedback.showToast('Добавлено в сохранённые');
      added = true;
    }

    try {
      localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify([...savedSlugs]));
    } catch {}

    syncSavedBadge();
    opts.onSavedChange();
    pushPreferencesToServer();
    return added;
  };

  accountAvatarImg?.addEventListener('error', () => {
    accountAvatarImg.classList.add('hidden');
    accountAvatarFallback?.classList.remove('hidden');
  });

  themeBtn?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {}
    syncThemeUI();
  });

  accountBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const next = !accountOpen;
    if (next) opts.onPopoverOpen();
    setAccountOpen(next);
  });

  distroButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const picked = btn.dataset.distroPick;
      if (!isPackageManager(picked)) return;
      activeDistro = picked;
      try {
        localStorage.setItem(DISTRO_STORAGE_KEY, activeDistro);
      } catch {}
      syncDistroUI();
      pushPreferencesToServer();
      opts.feedback.showToast(`Выбран пакетный менеджер ${activeDistro}`);
    });
  });

  openSavedBtn?.addEventListener('click', () => {
    setAccountOpen(false);
    opts.onOpenSaved();
  });

  accountLogoutBtn?.addEventListener('click', async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    currentUser = null;
    syncAuthUI();
    setAccountOpen(false);
    opts.feedback.showToast('Вы вышли из аккаунта');
  });

  accountDeleteBtn?.addEventListener('click', async () => {
    if (!currentUser) return;
    if (accountDeleteBtn.dataset.armed !== 'true') {
      accountDeleteBtn.dataset.armed = 'true';
      accountDeleteBtn.classList.add('status-err-text');
      if (accountDeleteLabel) accountDeleteLabel.textContent = 'Подтвердить удаление';
      if (deleteArmTimer !== null) window.clearTimeout(deleteArmTimer);
      deleteArmTimer = window.setTimeout(resetDeleteArm, 4000);
      return;
    }

    resetDeleteArm();
    try {
      const res = await fetch('/api/auth/account', { method: 'DELETE' });
      if (!res.ok) {
        opts.feedback.showToast('Не удалось удалить аккаунт');
        return;
      }
      currentUser = null;
      syncAuthUI();
      setAccountOpen(false);
      opts.feedback.showToast('Аккаунт и данные удалены');
    } catch {
      opts.feedback.showToast('Нет соединения с сервером');
    }
  });

  document.addEventListener('click', (e) => {
    const target = e.target as Node;
    if (
      accountOpen &&
      accountPopover &&
      !accountPopover.contains(target) &&
      !accountBtn?.contains(target)
    ) {
      setAccountOpen(false);
    }
  });

  const pruneSavedSlugs = () => {
    let changed = false;
    for (const slug of [...savedSlugs]) {
      if (!opts.validSlugs.has(slug)) {
        savedSlugs.delete(slug);
        changed = true;
      }
    }
    if (changed) {
      try {
        localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify([...savedSlugs]));
      } catch {}
    }
    syncSavedBadge();
  };

  const hydrateAuthSession = async () => {
    try {
      const res = await fetch('/api/auth/me', { headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const data = (await res.json()) as { user?: AuthUser | null };
      if (!data.user) return;

      currentUser = data.user;
      if (isPackageManager(data.user.preferred_distro)) {
        activeDistro = data.user.preferred_distro;
        try {
          localStorage.setItem(DISTRO_STORAGE_KEY, activeDistro);
        } catch {}
      }

      if (Array.isArray(data.user.saved_slugs)) {
        savedSlugs.clear();
        for (const slug of data.user.saved_slugs) {
          if (typeof slug === 'string' && slug.length > 0) {
            if (opts.validSlugs.size === 0 || opts.validSlugs.has(slug)) {
              savedSlugs.add(slug);
            }
          }
        }
        try {
          localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify([...savedSlugs]));
        } catch {}
        syncSavedBadge();
        opts.onSavedChange();
      }

      syncAuthUI();
    } catch {
      // Static preview or offline mode — stay gracefully in local guest mode
    }
  };

  syncThemeUI();
  syncDistroUI();
  syncSavedBadge();
  void hydrateAuthSession();

  return {
    getPackageManager: () => activeDistro,
    isSaved: (slug) => savedSlugs.has(slug),
    toggleSaved,
    pruneSavedSlugs,
    isAccountOpen: () => accountOpen,
    setAccountOpen,
  };
}
