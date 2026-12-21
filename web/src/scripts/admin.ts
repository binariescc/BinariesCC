import { createAdminPackagesController, type AdminPackageItem } from './admin-packages';
import { createAdminUsersController } from './admin-users';
import { createFeedbackController } from './clipboard';
import { uploadFileToGoogleDrive } from './gdrive-upload';
import { createSpringLoop, Spring1D, SPRING_SNAPPY } from './spring';

type SourceMode = 'gdrive' | 'url';
type AdminView = 'publish' | 'packages' | 'users';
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

const THEME_KEY = 'binariescc-theme';
const SECRET_SESSION_KEY = 'binariescc-admin-secret';
const POLL_INTERVAL_MS = 5000;

const STATUS_LABELS: Record<JobStatus, string> = {
  queued: 'В очереди',
  running: 'Собирается',
  success: 'Готово',
  failed: 'Ошибка',
};

function formatHumanBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б';
  const units = ['Б', 'КБ', 'МБ', 'ГБ'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  const digits = idx === 0 ? 0 : val >= 100 ? 1 : 2;
  return `${val.toFixed(digits)} ${units[idx]}`;
}

function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '— МБ/с';
  const mbps = bytesPerSecond / (1024 * 1024);
  if (mbps < 0.1) {
    return `${(bytesPerSecond / 1024).toFixed(0)} КБ/с`;
  }
  return `${mbps.toFixed(mbps >= 100 ? 0 : 1)} МБ/с`;
}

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

function inferMetadataFromFilename(filename: string): {
  slug?: string;
  name?: string;
  version?: string;
  arch?: 'x86_64' | 'aarch64';
  libc?: 'appimage' | 'musl' | 'glibc';
} {
  const lower = filename.toLowerCase();
  const out: {
    slug?: string;
    name?: string;
    version?: string;
    arch?: 'x86_64' | 'aarch64';
    libc?: 'appimage' | 'musl' | 'glibc';
  } = {};

  if (lower.endsWith('.appimage')) out.libc = 'appimage';
  else if (lower.includes('musl')) out.libc = 'musl';

  if (lower.includes('aarch64') || lower.includes('arm64')) out.arch = 'aarch64';
  else if (lower.includes('x86_64') || lower.includes('amd64')) out.arch = 'x86_64';

  const stripped = filename.replace(/\.(appimage|tar\.gz|tgz|tar\.xz|txz|tar\.zst|zip)$/i, '');
  const verMatch = /(?:[-_v])(\d+\.\d+(?:\.\d+)?(?:[-+][a-z0-9.]+)?)/i.exec(stripped);
  if (verMatch) {
    out.version = verMatch[1];
  }

  const baseName = stripped
    .split(/[-_]/)[0]
    ?.replace(/[^a-z0-9-]/gi, '')
    .toLowerCase();
  if (baseName && /^[a-z0-9][a-z0-9-]{0,32}$/.test(baseName)) {
    out.slug = baseName;
    out.name = baseName.charAt(0).toUpperCase() + baseName.slice(1);
  }
  return out;
}

export function initAdmin(): void {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const feedback = createFeedbackController(reducedMotion);

  // Theme toggle (synced with storefront via binariescc-theme)
  const themeBtn = document.getElementById('btn-admin-theme');
  const syncThemeIcons = () => {
    const isLight = document.documentElement.dataset.theme === 'light';
    themeBtn?.setAttribute('aria-pressed', String(isLight));
    themeBtn
      ?.querySelector<HTMLElement>('[data-icon="sun"]')
      ?.classList.toggle('hidden', !isLight);
    themeBtn
      ?.querySelector<HTMLElement>('[data-icon="moon"]')
      ?.classList.toggle('hidden', isLight);
  };
  syncThemeIcons();

  themeBtn?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // Ignore storage errors
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'light' ? '#f5f5f7' : '#0d0e11');
    syncThemeIcons();
  });

  // Auth helpers
  const authPill = document.getElementById('admin-auth-pill');
  const topLogoutBtn = document.getElementById('btn-top-logout');
  const authBanner = document.getElementById('admin-auth-banner');
  const authTitle = document.getElementById('admin-auth-title');
  const authMessage = document.getElementById('admin-auth-message');
  const googleLoginBtn = document.getElementById('btn-google-login');
  const githubLoginBtn = document.getElementById('btn-github-login');
  const localSecretForm = document.getElementById('local-secret-form') as HTMLFormElement | null;
  const localSecretInput = document.getElementById('local-secret-input') as HTMLInputElement | null;
  const forbiddenActions = document.getElementById('admin-forbidden-actions');
  const forbiddenLogoutBtn = document.getElementById('btn-forbidden-logout');

  const getLocalSecret = (): string => {
    try {
      return sessionStorage.getItem(SECRET_SESSION_KEY) ?? '';
    } catch {
      return '';
    }
  };

  const setLocalSecret = (value: string) => {
    try {
      if (value) sessionStorage.setItem(SECRET_SESSION_KEY, value);
      else sessionStorage.removeItem(SECRET_SESSION_KEY);
    } catch {
      // Ignore storage errors
    }
  };

  const getAuthHeaders = (): Record<string, string> => {
    const secret = getLocalSecret();
    return secret ? { 'X-Admin-Secret': secret } : {};
  };

  const setFlexVisible = (el: HTMLElement | null, visible: boolean) => {
    if (!el) return;
    el.classList.toggle('hidden', !visible);
    el.classList.toggle('flex', visible);
  };

  const setOAuthButtonsVisible = (visible: boolean) => {
    for (const btn of [googleLoginBtn, githubLoginBtn]) {
      btn?.classList.toggle('hidden', !visible);
      btn?.classList.toggle('inline-flex', visible);
    }
  };

  const showAuthRequired = (mode: string, message?: string) => {
    if (!authBanner || !authMessage) return;
    setFlexVisible(authBanner, true);
    if (authTitle) authTitle.textContent = 'Вход в панель публикации';
    authMessage.textContent =
      message || 'Войдите через Google или GitHub с правами администратора.';
    setOAuthButtonsVisible(true);
    const allowLocal =
      mode === 'oauth-or-local' || mode === 'google-or-local' || mode === 'local-secret';
    setFlexVisible(localSecretForm, allowLocal);
    setFlexVisible(forbiddenActions, false);
    authPill?.classList.add('hidden');
    topLogoutBtn?.classList.add('hidden');
  };

  const showForbidden = (email?: string, message?: string) => {
    if (!authBanner || !authMessage) return;
    setFlexVisible(authBanner, true);
    if (authTitle) authTitle.textContent = 'Нет прав администратора';
    authMessage.textContent = email
      ? `Аккаунт ${email} авторизован с ролью user. Для доступа к публикации нужна роль admin.`
      : message || 'Этот аккаунт не обладает правами администратора.';
    setOAuthButtonsVisible(false);
    setFlexVisible(localSecretForm, false);
    setFlexVisible(forbiddenActions, true);
    authPill?.classList.add('hidden');
    topLogoutBtn?.classList.add('hidden');
  };

  const hideAuthBanner = (mode: string, email?: string) => {
    setFlexVisible(authBanner, false);
    const isOAuth = mode === 'oauth' || mode === 'google';
    if (authPill) {
      authPill.textContent = isOAuth
        ? email
          ? `${email} · admin`
          : 'Аккаунт · admin'
        : 'Local Dev';
      authPill.classList.remove('hidden');
    }
    if (topLogoutBtn) {
      topLogoutBtn.classList.toggle('hidden', !isOAuth);
      topLogoutBtn.classList.toggle('inline-flex', isOAuth);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    setLocalSecret('');
    feedback.showToast('Вы вышли из аккаунта');
    void fetchJobs(false);
    void packagesCtrl.load(true);
    void usersCtrl.load(true);
  };

  topLogoutBtn?.addEventListener('click', () => {
    void handleLogout();
  });
  forbiddenLogoutBtn?.addEventListener('click', () => {
    void handleLogout();
  });

  // Top admin view switcher (Публикация | Пакеты | Пользователи) with Spring1D pill
  const adminTabsList = document.getElementById('admin-section-tabs');
  const adminTabPill = document.getElementById('admin-section-pill');
  const adminTabButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-admin-view]')
  );
  const publishViewEl = document.getElementById('admin-view-publish');
  const packagesViewEl = document.getElementById('admin-view-packages');
  const usersViewEl = document.getElementById('admin-view-users');

  let activeAdminView: AdminView = 'publish';
  const viewPillX = new Spring1D(0, SPRING_SNAPPY);
  const viewPillW = new Spring1D(0, SPRING_SNAPPY);

  const renderAdminViewPill = () => {
    if (!adminTabPill) return;
    adminTabPill.style.transform = `translate3d(${viewPillX.value}px, 0, 0)`;
    adminTabPill.style.width = `${viewPillW.value}px`;
  };

  const viewPillLoop = createSpringLoop((dt) => {
    viewPillX.step(dt);
    viewPillW.step(dt);
    renderAdminViewPill();
    if (viewPillX.isSettled(0.05, 0.2) && viewPillW.isSettled(0.05, 0.2)) {
      viewPillX.snap(viewPillX.target);
      viewPillW.snap(viewPillW.target);
      renderAdminViewPill();
      return true;
    }
    return false;
  });

  const moveAdminViewPillTo = (btn: HTMLButtonElement, immediate: boolean) => {
    if (!adminTabsList || !adminTabPill) return;
    const x = btn.offsetLeft;
    const w = btn.offsetWidth;
    if (immediate || reducedMotion) {
      viewPillLoop.stop();
      viewPillX.snap(x);
      viewPillW.snap(w);
      renderAdminViewPill();
      return;
    }
    viewPillX.setTarget(x);
    viewPillW.setTarget(w);
    viewPillLoop.start();
  };

  const snapCurrentAdminPill = () => {
    const current = adminTabButtons.find((b) => b.dataset.adminView === activeAdminView);
    if (current) moveAdminViewPillTo(current, true);
  };

  const handleSubUnauthorized = (
    status: 401 | 403,
    data: { auth_mode?: string; email?: string; error?: string }
  ) => {
    if (status === 401) showAuthRequired(data.auth_mode || 'oauth', data.error);
    else showForbidden(data.email, data.error);
  };

  const usersCtrl = createAdminUsersController({
    getAuthHeaders,
    feedback,
    onUnauthorized: handleSubUnauthorized,
  });

  const packagesCtrl = createAdminPackagesController({
    getAuthHeaders,
    feedback,
    onCountChange: snapCurrentAdminPill,
    onUnauthorized: handleSubUnauthorized,
    onLoadIntoPublish: (pkg: AdminPackageItem) => {
      if (fieldSlug) fieldSlug.value = pkg.slug;
      if (fieldName) fieldName.value = pkg.name;
      if (fieldVersion) fieldVersion.value = pkg.version;
      if (fieldShortLabel) fieldShortLabel.value = pkg.short_label;
      if (fieldLicense) fieldLicense.value = pkg.license;
      if (fieldTagline) fieldTagline.value = pkg.tagline;
      if (fieldDescription) fieldDescription.value = pkg.description;
      if (fieldIconUrl) fieldIconUrl.value = pkg.icon_url;
      if (fieldBinPath) fieldBinPath.value = '';
      if (fieldDepsJson) fieldDepsJson.value = '';
      if (fieldInstallDir) fieldInstallDir.value = '';
      if (fieldArchDeps) fieldArchDeps.value = '';
      if (fieldSourceUrl) fieldSourceUrl.value = '';
      setRadioValue('category', pkg.category);
      setRadioValue('arch', pkg.arch[0] || 'x86_64');
      setRadioValue('libc', pkg.libc);
      updateCardPreview();
      setAdminView('publish', false);
      feedback.showToast(`Метаданные ${pkg.slug} загружены в форму`);
      window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
    },
  });

  const setAdminView = (view: AdminView, immediate = false) => {
    activeAdminView = view;
    adminTabButtons.forEach((btn) => {
      const selected = btn.dataset.adminView === view;
      btn.setAttribute('aria-selected', String(selected));
      btn.dataset.active = String(selected);
      if (selected) moveAdminViewPillTo(btn, immediate);
    });
    if (publishViewEl) {
      publishViewEl.classList.toggle('hidden', view !== 'publish');
      publishViewEl.classList.toggle('grid', view === 'publish');
    }
    setFlexVisible(packagesViewEl, view === 'packages');
    setFlexVisible(usersViewEl, view === 'users');
    if (view === 'packages') {
      void packagesCtrl.load(false);
    } else if (view === 'users') {
      void usersCtrl.load(false);
    } else {
      const currentSource = tabButtons.find((b) => b.dataset.sourceTab === activeMode);
      if (currentSource) moveTabPillTo(currentSource, true);
    }
  };

  adminTabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const raw = btn.dataset.adminView;
      const next: AdminView =
        raw === 'packages' ? 'packages' : raw === 'users' ? 'users' : 'publish';
      if (next !== activeAdminView) setAdminView(next, false);
    });
  });

  // Segmented source mode tabs with spring sliding indicator
  const tabsList = document.getElementById('source-tabs-list');
  const tabPill = document.getElementById('source-tab-pill');
  const tabButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-source-tab]')
  );
  const gdrivePanel = document.getElementById('panel-source-gdrive');
  const urlPanel = document.getElementById('panel-source-url');

  let activeMode: SourceMode = 'gdrive';
  const pillSpringX = new Spring1D(0, SPRING_SNAPPY);
  const pillSpringW = new Spring1D(0, SPRING_SNAPPY);

  const renderTabPill = () => {
    if (!tabPill) return;
    tabPill.style.transform = `translate3d(${pillSpringX.value}px, 0, 0)`;
    tabPill.style.width = `${pillSpringW.value}px`;
  };

  const tabLoop = createSpringLoop((dt) => {
    pillSpringX.step(dt);
    pillSpringW.step(dt);
    renderTabPill();
    if (pillSpringX.isSettled(0.05, 0.2) && pillSpringW.isSettled(0.05, 0.2)) {
      pillSpringX.snap(pillSpringX.target);
      pillSpringW.snap(pillSpringW.target);
      renderTabPill();
      return true;
    }
    return false;
  });

  const moveTabPillTo = (btn: HTMLButtonElement, immediate: boolean) => {
    if (!tabsList || !tabPill) return;
    const x = btn.offsetLeft;
    const w = btn.offsetWidth;
    if (immediate || reducedMotion) {
      tabLoop.stop();
      pillSpringX.snap(x);
      pillSpringW.snap(w);
      renderTabPill();
      return;
    }
    pillSpringX.setTarget(x);
    pillSpringW.setTarget(w);
    tabLoop.start();
  };

  const setSourceMode = (mode: SourceMode, immediate = false) => {
    activeMode = mode;
    tabButtons.forEach((btn) => {
      const selected = btn.dataset.sourceTab === mode;
      btn.setAttribute('aria-selected', String(selected));
      btn.dataset.active = String(selected);
      if (selected) moveTabPillTo(btn, immediate);
    });
    gdrivePanel?.classList.toggle('hidden', mode !== 'gdrive');
    setFlexVisible(urlPanel, mode === 'url');
    updateSubmitState();
  };

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.sourceTab === 'url' ? 'url' : 'gdrive';
      if (next !== activeMode) setSourceMode(next, false);
    });
  });

  window.addEventListener('resize', () => {
    const current = tabButtons.find((b) => b.dataset.sourceTab === activeMode);
    if (current) moveTabPillTo(current, true);
    const currentAdmin = adminTabButtons.find((b) => b.dataset.adminView === activeAdminView);
    if (currentAdmin) moveAdminViewPillTo(currentAdmin, true);
  });

  // Form references
  const publishForm = document.getElementById('publish-form') as HTMLFormElement | null;
  const fieldSlug = document.getElementById('field-slug') as HTMLInputElement | null;
  const fieldName = document.getElementById('field-name') as HTMLInputElement | null;
  const fieldVersion = document.getElementById('field-version') as HTMLInputElement | null;
  const fieldCategory = document.getElementById('field-category') as HTMLInputElement | null;
  const fieldShortLabel = document.getElementById('field-short-label') as HTMLInputElement | null;
  const fieldLicense = document.getElementById('field-license') as HTMLInputElement | null;
  const fieldArch = document.getElementById('field-arch') as HTMLInputElement | null;
  const fieldLibc = document.getElementById('field-libc') as HTMLInputElement | null;

  const radioTargets: Record<string, HTMLInputElement | null> = {
    category: fieldCategory,
    arch: fieldArch,
    libc: fieldLibc,
  };

  // Live Card Preview elements & updater
  const previewModePill = document.getElementById('preview-mode-pill');
  const previewTileWrap = document.getElementById('preview-tile-wrap');
  const previewGameWrap = document.getElementById('preview-game-wrap');
  const previewTileIcon = document.getElementById('preview-tile-icon') as HTMLImageElement | null;
  const previewTileFallback = document.getElementById('preview-tile-fallback');
  const previewTileName = document.getElementById('preview-tile-name');
  const previewTileVersion = document.getElementById('preview-tile-version');
  const previewTileLabel = document.getElementById('preview-tile-label');
  const previewGameIcon = document.getElementById('preview-game-icon') as HTMLImageElement | null;
  const previewGameFallback = document.getElementById('preview-game-fallback');
  const previewGameName = document.getElementById('preview-game-name');
  const previewGameVersion = document.getElementById('preview-game-version');
  const previewGameLabel = document.getElementById('preview-game-label');
  const previewGameMeta = document.getElementById('preview-game-meta');

  const syncPreviewIcon = (
    img: HTMLImageElement | null,
    fallback: HTMLElement | null,
    url: string
  ) => {
    if (!img || !fallback) return;
    const valid = url.startsWith('/icons/') || url.startsWith('https://');
    if (!valid) {
      img.removeAttribute('src');
      img.classList.add('hidden');
      fallback.classList.remove('hidden');
      return;
    }
    if (img.getAttribute('src') !== url) {
      img.classList.add('hidden');
      fallback.classList.remove('hidden');
      img.src = url;
    }
    if (img.complete && img.naturalWidth > 0) {
      img.classList.remove('hidden');
      fallback.classList.add('hidden');
    } else {
      img.classList.add('hidden');
      fallback.classList.remove('hidden');
    }
  };

  const bindPreviewIconEvents = (img: HTMLImageElement | null, fallback: HTMLElement | null) => {
    if (!img) return;
    img.addEventListener('load', () => {
      if (img.getAttribute('src') && img.naturalWidth > 0) {
        img.classList.remove('hidden');
        fallback?.classList.add('hidden');
      }
    });
    img.addEventListener('error', () => {
      img.classList.add('hidden');
      fallback?.classList.remove('hidden');
    });
  };
  bindPreviewIconEvents(previewTileIcon, previewTileFallback);
  bindPreviewIconEvents(previewGameIcon, previewGameFallback);

  function updateCardPreview(): void {
    const category = fieldCategory?.value || 'apps';
    const isGame = category === 'games';
    const name = fieldName?.value.trim() || (isGame ? 'Veloren' : 'Ghostty');
    const version = fieldVersion?.value.trim() || (isGame ? '0.17.0' : '1.1.3');
    const shortLabel = fieldShortLabel?.value.trim() || (isGame ? 'Voxel RPG' : 'GPU-терминал');
    const arch = fieldArch?.value || 'x86_64';
    const iconUrl = fieldIconUrl?.value.trim() || '';
    const sizeText = selectedFile ? formatHumanBytes(selectedFile.size) : '—';

    if (previewModePill) previewModePill.textContent = isGame ? 'game row' : 'tile';
    previewTileWrap?.classList.toggle('hidden', isGame);
    previewGameWrap?.classList.toggle('hidden', !isGame);

    if (previewTileName) previewTileName.textContent = name;
    if (previewTileVersion) previewTileVersion.textContent = version;
    if (previewTileLabel) previewTileLabel.textContent = shortLabel;
    syncPreviewIcon(previewTileIcon, previewTileFallback, iconUrl);

    if (previewGameName) previewGameName.textContent = name;
    if (previewGameVersion) previewGameVersion.textContent = version;
    if (previewGameLabel) previewGameLabel.textContent = shortLabel;
    if (previewGameMeta) previewGameMeta.textContent = `${sizeText} · ${arch}`;
    syncPreviewIcon(previewGameIcon, previewGameFallback, iconUrl);
  }

  const setRadioValue = (groupName: string, value: string) => {
    const hiddenInput = radioTargets[groupName];
    if (hiddenInput) hiddenInput.value = value;
    const group = document.querySelector<HTMLElement>(`[data-radio-group="${groupName}"]`);
    group?.querySelectorAll<HTMLButtonElement>('[role="radio"]').forEach((btn) => {
      btn.setAttribute('aria-checked', String(btn.dataset.value === value));
    });
    updateCardPreview();
  };

  document.querySelectorAll<HTMLElement>('[data-radio-group]').forEach((group) => {
    const groupName = group.dataset.radioGroup ?? '';
    group.querySelectorAll<HTMLButtonElement>('[role="radio"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.value) setRadioValue(groupName, btn.dataset.value);
      });
    });
  });
  const fieldTagline = document.getElementById('field-tagline') as HTMLInputElement | null;
  const fieldDescription = document.getElementById('field-description') as HTMLTextAreaElement | null;
  const fieldSourceUrl = document.getElementById('field-source-url') as HTMLInputElement | null;
  const fieldBinPath = document.getElementById('field-bin-path') as HTMLInputElement | null;
  const fieldDepsJson = document.getElementById('field-deps-json') as HTMLInputElement | null;
  const fieldIconUrl = document.getElementById('field-icon-url') as HTMLInputElement | null;
  const fieldInstallDir = document.getElementById('field-install-dir') as HTMLInputElement | null;
  const fieldArchDeps = document.getElementById('field-arch-deps') as HTMLInputElement | null;
  [fieldName, fieldVersion, fieldShortLabel, fieldIconUrl].forEach((input) => {
    input?.addEventListener('input', updateCardPreview);
  });
  const formError = document.getElementById('form-error');
  const publishBtn = document.getElementById('btn-publish') as HTMLButtonElement | null;
  const publishLabelEl = document.getElementById('btn-publish-label');
  const resetFormBtn = document.getElementById('btn-reset-form');

  // Upload state & elements
  const fileInput = document.getElementById('file-input') as HTMLInputElement | null;
  const dropzone = document.getElementById('dropzone');
  const uploadIdle = document.getElementById('upload-idle');
  const uploadActive = document.getElementById('upload-active');
  const uploadDone = document.getElementById('upload-done');
  const uploadError = document.getElementById('upload-error');
  const pickFileBtn = document.getElementById('btn-pick-file');
  const cancelUploadBtn = document.getElementById('btn-upload-cancel');
  const resetUploadBtn = document.getElementById('btn-upload-reset');
  const retryUploadBtn = document.getElementById('btn-upload-retry');
  const rechooseUploadBtn = document.getElementById('btn-upload-rechoose');

  const uploadFilenameEl = document.getElementById('upload-filename');
  const uploadSizeEl = document.getElementById('upload-size');
  const uploadFillEl = document.getElementById('upload-progress-fill');
  const uploadPercentEl = document.getElementById('upload-percent');
  const uploadSpeedEl = document.getElementById('upload-speed');
  const uploadBytesEl = document.getElementById('upload-bytes');
  const uploadChunkEl = document.getElementById('upload-chunk');
  const uploadRetryingEl = document.getElementById('upload-retrying');
  const uploadDoneNameEl = document.getElementById('upload-done-name');
  const uploadDoneMetaEl = document.getElementById('upload-done-meta');
  const uploadErrorTextEl = document.getElementById('upload-error-text');

  let selectedFile: File | null = null;
  let uploadedFileId: string | null = null;
  let isUploading = false;
  let isSubmitting = false;
  let uploadAbort: AbortController | null = null;

  const showFormError = (msg: string | null) => {
    if (!formError) return;
    if (!msg) {
      formError.textContent = '';
      formError.classList.add('hidden');
      return;
    }
    formError.textContent = msg;
    formError.classList.remove('hidden');
  };

  function updateSubmitState(): void {
    if (!publishBtn) return;
    const blocked = isUploading || isSubmitting;
    publishBtn.disabled = blocked;
    publishBtn.classList.toggle('opacity-55', blocked);
    publishBtn.classList.toggle('cursor-not-allowed', blocked);
  }

  const setUploadView = (view: 'idle' | 'active' | 'done' | 'error') => {
    setFlexVisible(uploadIdle, view === 'idle');
    setFlexVisible(uploadActive, view === 'active');
    setFlexVisible(uploadDone, view === 'done');
    setFlexVisible(uploadError, view === 'error');
  };

  const applyFilenameSuggestions = (file: File) => {
    const inferred = inferMetadataFromFilename(file.name);
    if (fieldSlug && !fieldSlug.value.trim() && inferred.slug) {
      fieldSlug.value = inferred.slug;
    }
    if (fieldName && !fieldName.value.trim() && inferred.name) {
      fieldName.value = inferred.name;
    }
    if (fieldVersion && !fieldVersion.value.trim() && inferred.version) {
      fieldVersion.value = inferred.version;
    }
    if (inferred.arch) {
      setRadioValue('arch', inferred.arch);
    }
    if (inferred.libc) {
      setRadioValue('libc', inferred.libc);
    }
    updateCardPreview();
  };

  const startDriveUpload = async (file: File) => {
    uploadAbort?.abort();
    const controller = new AbortController();
    uploadAbort = controller;

    selectedFile = file;
    uploadedFileId = null;
    isUploading = true;
    showFormError(null);
    updateSubmitState();
    updateCardPreview();

    if (uploadFilenameEl) uploadFilenameEl.textContent = file.name;
    if (uploadSizeEl) uploadSizeEl.textContent = formatHumanBytes(file.size);
    if (uploadFillEl) uploadFillEl.style.transform = 'scaleX(0)';
    if (uploadPercentEl) uploadPercentEl.textContent = '0.0%';
    if (uploadSpeedEl) uploadSpeedEl.textContent = '— МБ/с';
    if (uploadBytesEl) uploadBytesEl.textContent = `0 Б / ${formatHumanBytes(file.size)}`;
    if (uploadChunkEl) uploadChunkEl.textContent = 'Инициализация…';
    uploadRetryingEl?.classList.add('hidden');
    setUploadView('active');

    try {
      const result = await uploadFileToGoogleDrive({
        file,
        extraHeaders: getAuthHeaders(),
        signal: controller.signal,
        onProgress: (p) => {
          if (uploadFillEl) {
            uploadFillEl.style.transform = `scaleX(${Math.min(Math.max(p.percent / 100, 0), 1)})`;
          }
          if (uploadPercentEl) uploadPercentEl.textContent = `${p.percent.toFixed(1)}%`;
          if (uploadSpeedEl) uploadSpeedEl.textContent = formatSpeed(p.bytesPerSecond);
          if (uploadBytesEl) {
            uploadBytesEl.textContent = `${formatHumanBytes(p.uploadedBytes)} / ${formatHumanBytes(p.totalBytes)}`;
          }
          if (uploadChunkEl) {
            uploadChunkEl.textContent = `Чанк ${p.chunkIndex} / ${p.totalChunks}`;
          }
          uploadRetryingEl?.classList.toggle('hidden', !p.retrying);
        },
      });

      uploadedFileId = result.fileId;
      isUploading = false;
      uploadAbort = null;
      if (uploadDoneNameEl) uploadDoneNameEl.textContent = file.name;
      if (uploadDoneMetaEl) {
        uploadDoneMetaEl.textContent = `${formatHumanBytes(file.size)} · Drive ID ${result.fileId.slice(0, 14)}…`;
      }
      setUploadView('done');
      updateSubmitState();
      feedback.showToast('Файл загружен в буфер Google Drive');
    } catch (err) {
      isUploading = false;
      uploadAbort = null;
      updateSubmitState();

      if (err instanceof DOMException && err.name === 'AbortError') {
        selectedFile = null;
        uploadedFileId = null;
        setUploadView('idle');
        updateCardPreview();
        feedback.showToast('Загрузка отменена');
        return;
      }

      const message = err instanceof Error ? err.message : 'Неизвестная ошибка загрузки';
      if (uploadErrorTextEl) uploadErrorTextEl.textContent = message;
      setUploadView('error');
    }
  };

  const handlePickedFile = (file: File | undefined) => {
    if (!file) return;
    applyFilenameSuggestions(file);
    void startDriveUpload(file);
  };

  pickFileBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput?.click();
  });

  dropzone?.addEventListener('click', () => {
    if (!isUploading && !uploadedFileId) {
      fileInput?.click();
    }
  });

  dropzone?.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && !isUploading && !uploadedFileId) {
      e.preventDefault();
      fileInput?.click();
    }
  });

  fileInput?.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    handlePickedFile(file);
  });

  let dragDepth = 0;
  dropzone?.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth += 1;
    dropzone.dataset.dragging = 'true';
  });
  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  dropzone?.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropzone.dataset.dragging = 'false';
  });
  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropzone.dataset.dragging = 'false';
    const file = e.dataTransfer?.files?.[0];
    handlePickedFile(file);
  });

  cancelUploadBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    uploadAbort?.abort();
  });

  const resetUpload = () => {
    uploadAbort?.abort();
    selectedFile = null;
    uploadedFileId = null;
    isUploading = false;
    setUploadView('idle');
    updateSubmitState();
    updateCardPreview();
  };

  resetUploadBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    resetUpload();
  });

  retryUploadBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (selectedFile) void startDriveUpload(selectedFile);
  });

  rechooseUploadBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    resetUpload();
    fileInput?.click();
  });

  // Live jobs panel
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

  const scheduleNextPoll = () => {
    stopPolling();
    if (!hasActiveJobs || document.visibilityState !== 'visible') return;
    pollTimer = window.setTimeout(() => {
      void fetchJobs(true);
    }, POLL_INTERVAL_MS);
  };

  const renderJobs = (jobs: BuildJob[]) => {
    if (!jobsListEl) return;
    jobsListEl.replaceChildren();

    if (jobsCountPill) jobsCountPill.textContent = String(jobs.length);

    if (jobs.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'rounded-[16px] bg-[var(--code-bg)] px-4 py-6 text-center text-[13px] text-[var(--muted-foreground)]';
      empty.textContent = 'Сборок пока нет — запустите первый релиз слева.';
      jobsListEl.append(empty);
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
      metaRow.className = 'flex items-center justify-between gap-2 text-[11.5px] text-[var(--subtle-foreground)]';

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

  const fetchJobs = async (silent = false) => {
    stopPolling();
    try {
      const res = await fetch('/api/admin/jobs', {
        headers: {
          Accept: 'application/json',
          ...getAuthHeaders(),
        },
      });

      const data = (await res.json().catch(() => ({}))) as {
        jobs?: BuildJob[];
        auth_mode?: string;
        auth_email?: string;
        email?: string;
        error?: string;
      };

      if (res.status === 401) {
        hasActiveJobs = false;
        showAuthRequired(data.auth_mode || 'oauth', data.error);
        if (jobsPollLabel) jobsPollLabel.textContent = 'Требуется вход';
        if (jobsListEl) {
          jobsListEl.replaceChildren();
          const msg = document.createElement('div');
          msg.className = 'rounded-[16px] bg-[var(--code-bg)] px-4 py-6 text-center text-[13px] text-[var(--muted-foreground)]';
          msg.textContent = 'Войдите, чтобы увидеть историю сборок.';
          jobsListEl.append(msg);
        }
        return;
      }

      if (res.status === 403) {
        hasActiveJobs = false;
        showForbidden(data.email, data.error);
        if (jobsPollLabel) jobsPollLabel.textContent = 'Нет прав';
        if (jobsListEl) {
          jobsListEl.replaceChildren();
          const msg = document.createElement('div');
          msg.className = 'rounded-[16px] bg-[var(--code-bg)] px-4 py-6 text-center text-[13px] text-[var(--muted-foreground)]';
          msg.textContent = 'История сборок доступна только администраторам.';
          jobsListEl.append(msg);
        }
        return;
      }

      if (!res.ok) {
        if (!silent && jobsPollLabel) {
          jobsPollLabel.textContent = data.error || `Ошибка HTTP ${res.status}`;
        }
        return;
      }

      hideAuthBanner(data.auth_mode || 'oauth', data.auth_email);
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

  localSecretForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = localSecretInput?.value.trim() || '';
    if (!val) return;
    setLocalSecret(val);
    if (localSecretInput) localSecretInput.value = '';
    void fetchJobs(false);
    void packagesCtrl.load(true);
    void usersCtrl.load(true);
  });

  refreshJobsBtn?.addEventListener('click', () => {
    void fetchJobs(false);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && hasActiveJobs) {
      void fetchJobs(true);
    } else {
      stopPolling();
    }
  });

  // Publish submit
  publishForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isUploading || isSubmitting) return;
    showFormError(null);

    const slug = (fieldSlug?.value || '').trim().toLowerCase();
    const name = (fieldName?.value || '').trim();
    const version = (fieldVersion?.value || '').trim();
    const category = fieldCategory?.value || 'apps';
    const shortLabel = (fieldShortLabel?.value || '').trim();
    const license = (fieldLicense?.value || 'MIT').trim();
    const arch = fieldArch?.value || 'x86_64';
    const libc = fieldLibc?.value || 'glibc';
    const tagline = (fieldTagline?.value || '').trim();
    const description = (fieldDescription?.value || '').trim();
    const binPath = (fieldBinPath?.value || '').trim();
    const depsJson = (fieldDepsJson?.value || '').trim();
    const iconUrl = (fieldIconUrl?.value || '').trim();
    const installDir = (fieldInstallDir?.value || '').trim();
    const archDeps = (fieldArchDeps?.value || '').trim();

    let sourceRef = '';
    if (activeMode === 'gdrive') {
      if (!uploadedFileId) {
        showFormError('Сначала загрузите файл в буфер Google Drive или переключитесь на вкладку URL.');
        return;
      }
      sourceRef = uploadedFileId;
    } else {
      sourceRef = (fieldSourceUrl?.value || '').trim();
      if (!sourceRef.startsWith('https://')) {
        showFormError('Укажите прямую HTTPS-ссылку на архив или AppImage.');
        fieldSourceUrl?.focus();
        return;
      }
    }

    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) {
      showFormError('Slug может содержать только строчные латинские буквы, цифры и дефис.');
      fieldSlug?.focus();
      return;
    }

    if (!name) {
      showFormError('Укажите название пакета.');
      fieldName?.focus();
      return;
    }

    if (!/^[0-9A-Za-z._+-]{1,48}$/.test(version)) {
      showFormError('Укажите корректную версию пакета (например, 1.1.3).');
      fieldVersion?.focus();
      return;
    }

    if (!shortLabel) {
      showFormError('Укажите короткую русскую подпись для карточки каталога.');
      fieldShortLabel?.focus();
      return;
    }

    if (!tagline) {
      showFormError('Укажите краткий Tagline на английском.');
      fieldTagline?.focus();
      return;
    }

    if (!description) {
      showFormError('Заполните описание пакета на английском.');
      fieldDescription?.focus();
      return;
    }

    if (
      installDir &&
      (!/^\/opt(?:\/[A-Za-z0-9._-]+)+$/.test(installDir) ||
        installDir.split('/').some((seg) => seg === '.' || seg === '..'))
    ) {
      showFormError('install_dir должен быть путём вида /opt/my-app (без ..).');
      fieldInstallDir?.focus();
      return;
    }

    if (archDeps && !/^[A-Za-z0-9._+@-]+(?: +[A-Za-z0-9._+@-]+)*$/.test(archDeps)) {
      showFormError('arch_deps — имена пакетов через пробел (например: python3).');
      fieldArchDeps?.focus();
      return;
    }

    if (depsJson) {
      try {
        JSON.parse(depsJson);
      } catch {
        showFormError('Поле deps_json должно быть валидным JSON (например: ["glibc", "gtk4"]).');
        fieldDepsJson?.focus();
        return;
      }
    }

    isSubmitting = true;
    updateSubmitState();
    const prevLabel = publishLabelEl?.textContent ?? 'Запустить сборку';
    if (publishLabelEl) publishLabelEl.textContent = 'Отправка в Actions…';

    try {
      const res = await fetch('/api/admin/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          slug,
          name,
          version,
          category,
          short_label: shortLabel,
          tagline,
          description,
          license,
          arch,
          libc,
          source_type: activeMode,
          source_ref: sourceRef,
          bin_path: binPath,
          deps_json: depsJson,
          icon_url: iconUrl,
          install_dir: installDir,
          arch_deps: archDeps,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        job_id?: string;
        auth_mode?: string;
        email?: string;
        error?: string;
      };

      if (res.status === 401) {
        showAuthRequired(data.auth_mode || 'oauth', data.error);
        showFormError('Войдите через Google или GitHub, чтобы запускать сборки.');
        return;
      }

      if (res.status === 403) {
        showForbidden(data.email, data.error);
        showFormError('Нет прав администратора для публикации пакетов.');
        return;
      }

      if (!res.ok) {
        showFormError(data.error || `Ошибка запуска сборки (HTTP ${res.status})`);
        return;
      }

      feedback.showToast(`Сборка ${slug} v${version} поставлена в очередь`);
      if (activeMode === 'gdrive') {
        resetUpload();
      }
      await fetchJobs(false);
    } catch (err) {
      showFormError(
        err instanceof Error ? err.message : 'Сетевая ошибка при отправке задания'
      );
    } finally {
      isSubmitting = false;
      if (publishLabelEl) publishLabelEl.textContent = prevLabel;
      updateSubmitState();
    }
  });

  resetFormBtn?.addEventListener('click', () => {
    publishForm?.reset();
    setRadioValue('category', 'apps');
    setRadioValue('arch', 'x86_64');
    setRadioValue('libc', 'glibc');
    resetUpload();
    showFormError(null);
    updateCardPreview();
  });

  // Initial state
  document.fonts?.ready.then(() => {
    setSourceMode('gdrive', true);
    setAdminView(activeAdminView, true);
  });
  setSourceMode('gdrive', true);
  setAdminView('publish', true);
  updateCardPreview();
  void fetchJobs(false);
  void packagesCtrl.load(true);
  void usersCtrl.load(true);
}
