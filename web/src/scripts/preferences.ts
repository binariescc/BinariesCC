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
  isAccountOpen(): boolean;
  setAccountOpen(open: boolean): void;
}

const THEME_STORAGE_KEY = 'binariescc-theme';
const DISTRO_STORAGE_KEY = 'binariescc-distro';
const SAVED_STORAGE_KEY = 'binariescc-saved';
const DEFAULT_SAVED = ['ghostty', 'veloren'] as const;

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

function readStoredSaved(validSlugs: ReadonlySet<string>): Set<string> {
  try {
    const raw = localStorage.getItem(SAVED_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const filtered = parsed.filter(
          (item): item is string => typeof item === 'string' && validSlugs.has(item)
        );
        return new Set(filtered);
      }
    }
  } catch {}
  return new Set(DEFAULT_SAVED.filter((slug) => validSlugs.has(slug)));
}

/**
 * Manages dark/light theme, preferred Linux package manager, saved package slugs,
 * and the origin-aware account popover.
 */
export function createPreferencesController(
  opts: PreferencesOptions
): PreferencesController {
  let activeDistro: PackageManager = readStoredDistro();
  let accountOpen = false;
  const savedSlugs = readStoredSaved(opts.validSlugs);

  const themeBtn = document.getElementById('btn-catalog-theme') as HTMLButtonElement | null;
  const accountBtn = document.getElementById('btn-account') as HTMLButtonElement | null;
  const accountPopover = document.getElementById('account-popover');
  const accountDistroLabel = document.getElementById('account-distro-label');
  const savedCountBadge = document.getElementById('saved-count-badge');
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
    opts.topTooltip?.updateLabel(1, `Профиль · ${activeDistro}`);
  };

  const syncSavedBadge = () => {
    if (savedCountBadge) {
      savedCountBadge.textContent = String(savedSlugs.size);
    }
  };

  const setAccountOpen = (open: boolean) => {
    accountOpen = open;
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
    return added;
  };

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
      opts.feedback.showToast(`Выбран пакетный менеджер ${activeDistro}`);
    });
  });

  openSavedBtn?.addEventListener('click', () => {
    setAccountOpen(false);
    opts.onOpenSaved();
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

  syncThemeUI();
  syncDistroUI();
  syncSavedBadge();

  return {
    getPackageManager: () => activeDistro,
    isSaved: (slug) => savedSlugs.has(slug),
    toggleSaved,
    isAccountOpen: () => accountOpen,
    setAccountOpen,
  };
}
