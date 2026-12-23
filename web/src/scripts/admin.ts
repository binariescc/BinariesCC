import { createAdminJobsController } from './admin-jobs';
import { createAdminPackagesController, type AdminPackageItem } from './admin-packages';
import { createAdminPreviewController } from './admin-preview';
import { createAdminUploadController } from './admin-upload';
import { createAdminUsersController } from './admin-users';
import { createFeedbackController } from './clipboard';
import { createSpringLoop, Spring1D, SPRING_SNAPPY } from './spring';

type SourceMode = 'gdrive' | 'url';
type AdminView = 'publish' | 'packages' | 'users';

const THEME_KEY = 'binariescc-theme';
const SECRET_SESSION_KEY = 'binariescc-admin-secret';
const INSTALL_DIR_RE = /^\/opt(?:\/[A-Za-z0-9._-]+)+$/;
const ARCH_DEPS_RE =
  /^[A-Za-z0-9._+@-]+(?:[><=]+[0-9A-Za-z._:+-]+)?(?: +[A-Za-z0-9._+@-]+(?:[><=]+[0-9A-Za-z._:+-]+)?)*$/;

function setFlexVisible(el: HTMLElement | null, visible: boolean): void {
  if (!el) return;
  el.classList.toggle('hidden', !visible);
  el.classList.toggle('flex', visible);
}

function createSlidingPill(
  listEl: HTMLElement | null,
  pillEl: HTMLElement | null,
  reducedMotion: boolean
): { moveTo: (btn: HTMLButtonElement, immediate: boolean) => void } {
  const springX = new Spring1D(0, SPRING_SNAPPY);
  const springW = new Spring1D(0, SPRING_SNAPPY);

  const render = () => {
    if (!pillEl) return;
    pillEl.style.transform = `translate3d(${springX.value}px, 0, 0)`;
    pillEl.style.width = `${springW.value}px`;
  };

  const loop = createSpringLoop((dt) => {
    springX.step(dt);
    springW.step(dt);
    render();
    if (springX.isSettled(0.05, 0.2) && springW.isSettled(0.05, 0.2)) {
      springX.snap(springX.target);
      springW.snap(springW.target);
      render();
      return true;
    }
    return false;
  });

  return {
    moveTo(btn, immediate) {
      if (!listEl || !pillEl) return;
      const x = btn.offsetLeft;
      const w = btn.offsetWidth;
      if (immediate || reducedMotion) {
        loop.stop();
        springX.snap(x);
        springW.snap(w);
        render();
        return;
      }
      springX.setTarget(x);
      springW.setTarget(w);
      loop.start();
    },
  };
}

export function initAdmin(): void {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const feedback = createFeedbackController(reducedMotion);

  // Theme toggle (synced with storefront via binariescc-theme)
  const themeBtn = document.getElementById('btn-admin-theme');
  const syncThemeIcons = () => {
    const isLight = document.documentElement.dataset.theme === 'light';
    themeBtn?.setAttribute('aria-pressed', String(isLight));
    themeBtn?.querySelector<HTMLElement>('[data-icon="sun"]')?.classList.toggle('hidden', !isLight);
    themeBtn?.querySelector<HTMLElement>('[data-icon="moon"]')?.classList.toggle('hidden', isLight);
  };
  syncThemeIcons();

  themeBtn?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {}
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'light' ? '#f5f5f7' : '#0d0e11');
    syncThemeIcons();
  });

  // Auth banner & session helpers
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
    } catch {}
  };

  const getAuthHeaders = (): Record<string, string> => {
    const secret = getLocalSecret();
    return secret ? { 'X-Admin-Secret': secret } : {};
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

  const handleUnauthorized = (
    status: 401 | 403,
    data: { auth_mode?: string; email?: string; error?: string }
  ) => {
    if (status === 401) showAuthRequired(data.auth_mode || 'oauth', data.error);
    else showForbidden(data.email, data.error);
  };

  // Form field references
  const publishForm = document.getElementById('publish-form') as HTMLFormElement | null;
  const fieldSlug = document.getElementById('field-slug') as HTMLInputElement | null;
  const fieldName = document.getElementById('field-name') as HTMLInputElement | null;
  const fieldVersion = document.getElementById('field-version') as HTMLInputElement | null;
  const fieldCategory = document.getElementById('field-category') as HTMLInputElement | null;
  const fieldShortLabel = document.getElementById('field-short-label') as HTMLInputElement | null;
  const fieldLicense = document.getElementById('field-license') as HTMLInputElement | null;
  const fieldArch = document.getElementById('field-arch') as HTMLInputElement | null;
  const fieldLibc = document.getElementById('field-libc') as HTMLInputElement | null;
  const fieldTagline = document.getElementById('field-tagline') as HTMLInputElement | null;
  const fieldDescription = document.getElementById('field-description') as HTMLTextAreaElement | null;
  const fieldSourceUrl = document.getElementById('field-source-url') as HTMLInputElement | null;
  const fieldBinPath = document.getElementById('field-bin-path') as HTMLInputElement | null;
  const fieldDepsJson = document.getElementById('field-deps-json') as HTMLInputElement | null;
  const fieldIconUrl = document.getElementById('field-icon-url') as HTMLInputElement | null;
  const fieldInstallDir = document.getElementById('field-install-dir') as HTMLInputElement | null;
  const fieldArchDeps = document.getElementById('field-arch-deps') as HTMLInputElement | null;
  const formError = document.getElementById('form-error');
  const publishBtn = document.getElementById('btn-publish') as HTMLButtonElement | null;
  const publishLabelEl = document.getElementById('btn-publish-label');
  const resetFormBtn = document.getElementById('btn-reset-form');

  const radioTargets: Record<string, HTMLInputElement | null> = {
    category: fieldCategory,
    arch: fieldArch,
    libc: fieldLibc,
  };

  let isSubmitting = false;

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

  // Sub-controllers (preview, upload, jobs, packages, users)
  const uploadCtrl = createAdminUploadController({
    getAuthHeaders,
    feedback,
    onClearFormError: () => showFormError(null),
    onFilenameInferred: (inferred) => {
      if (fieldSlug && !fieldSlug.value.trim() && inferred.slug) fieldSlug.value = inferred.slug;
      if (fieldName && !fieldName.value.trim() && inferred.name) fieldName.value = inferred.name;
      if (fieldVersion && !fieldVersion.value.trim() && inferred.version) {
        fieldVersion.value = inferred.version;
      }
      if (inferred.arch) setRadioValue('arch', inferred.arch);
      if (inferred.libc) setRadioValue('libc', inferred.libc);
      previewCtrl.update();
    },
    onStateChange: () => {
      updateSubmitState();
      previewCtrl.update();
    },
  });

  const previewCtrl = createAdminPreviewController(() => ({
    category: fieldCategory?.value || 'apps',
    name: fieldName?.value.trim() || '',
    version: fieldVersion?.value.trim() || '',
    shortLabel: fieldShortLabel?.value.trim() || '',
    arch: fieldArch?.value || 'x86_64',
    iconUrl: fieldIconUrl?.value.trim() || '',
    fileSizeBytes: uploadCtrl.getSelectedFileSize(),
  }));

  function updateSubmitState(): void {
    if (!publishBtn) return;
    const blocked = uploadCtrl.isUploading() || isSubmitting;
    publishBtn.disabled = blocked;
    publishBtn.classList.toggle('opacity-55', blocked);
    publishBtn.classList.toggle('cursor-not-allowed', blocked);
  }

  function setRadioValue(groupName: string, value: string): void {
    const hiddenInput = radioTargets[groupName];
    if (hiddenInput) hiddenInput.value = value;
    const group = document.querySelector<HTMLElement>(`[data-radio-group="${groupName}"]`);
    group?.querySelectorAll<HTMLButtonElement>('[role="radio"]').forEach((btn) => {
      btn.setAttribute('aria-checked', String(btn.dataset.value === value));
    });
    previewCtrl.update();
  }

  document.querySelectorAll<HTMLElement>('[data-radio-group]').forEach((group) => {
    const groupName = group.dataset.radioGroup ?? '';
    group.querySelectorAll<HTMLButtonElement>('[role="radio"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.value) setRadioValue(groupName, btn.dataset.value);
      });
    });
  });

  [fieldName, fieldVersion, fieldShortLabel, fieldIconUrl].forEach((input) => {
    input?.addEventListener('input', () => previewCtrl.update());
  });

  // Top admin view switcher + source mode tabs (shared Spring1D pill helper)
  const adminTabButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-admin-view]')
  );
  const publishViewEl = document.getElementById('admin-view-publish');
  const packagesViewEl = document.getElementById('admin-view-packages');
  const usersViewEl = document.getElementById('admin-view-users');
  const adminViewPill = createSlidingPill(
    document.getElementById('admin-section-tabs'),
    document.getElementById('admin-section-pill'),
    reducedMotion
  );

  const sourceTabButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-source-tab]')
  );
  const gdrivePanel = document.getElementById('panel-source-gdrive');
  const urlPanel = document.getElementById('panel-source-url');
  const sourceTabPill = createSlidingPill(
    document.getElementById('source-tabs-list'),
    document.getElementById('source-tab-pill'),
    reducedMotion
  );

  let activeAdminView: AdminView = 'publish';
  let activeMode: SourceMode = 'gdrive';

  const snapCurrentAdminPill = () => {
    const current = adminTabButtons.find((b) => b.dataset.adminView === activeAdminView);
    if (current) adminViewPill.moveTo(current, true);
  };

  const setSourceMode = (mode: SourceMode, immediate = false) => {
    activeMode = mode;
    sourceTabButtons.forEach((btn) => {
      const selected = btn.dataset.sourceTab === mode;
      btn.setAttribute('aria-selected', String(selected));
      btn.dataset.active = String(selected);
      if (selected) sourceTabPill.moveTo(btn, immediate);
    });
    gdrivePanel?.classList.toggle('hidden', mode !== 'gdrive');
    setFlexVisible(urlPanel, mode === 'url');
    updateSubmitState();
  };

  const jobsCtrl = createAdminJobsController({
    getAuthHeaders,
    onAuthorized: hideAuthBanner,
    onUnauthorized: handleUnauthorized,
  });

  const usersCtrl = createAdminUsersController({
    getAuthHeaders,
    feedback,
    onUnauthorized: handleUnauthorized,
  });

  const packagesCtrl = createAdminPackagesController({
    getAuthHeaders,
    feedback,
    onCountChange: snapCurrentAdminPill,
    onUnauthorized: handleUnauthorized,
    onLoadIntoPublish: (pkg: AdminPackageItem) => {
      const opts = pkg.build_options ?? {};
      if (fieldSlug) fieldSlug.value = pkg.slug;
      if (fieldName) fieldName.value = pkg.name;
      if (fieldVersion) fieldVersion.value = pkg.version;
      if (fieldShortLabel) fieldShortLabel.value = pkg.short_label;
      if (fieldLicense) fieldLicense.value = pkg.license;
      if (fieldTagline) fieldTagline.value = pkg.tagline;
      if (fieldDescription) fieldDescription.value = pkg.description;
      if (fieldIconUrl) fieldIconUrl.value = pkg.icon_url;
      if (fieldBinPath) fieldBinPath.value = opts.bin_path ?? '';
      if (fieldDepsJson) fieldDepsJson.value = opts.deps_json ?? '';
      if (fieldInstallDir) fieldInstallDir.value = opts.install_dir ?? '';
      if (fieldArchDeps) fieldArchDeps.value = opts.arch_deps ?? '';
      if (fieldSourceUrl) fieldSourceUrl.value = opts.source_url ?? '';
      const advancedDetails = document.getElementById(
        'advanced-repack-details'
      ) as HTMLDetailsElement | null;
      if (advancedDetails) {
        advancedDetails.open = Boolean(
          opts.bin_path || opts.deps_json || opts.install_dir || opts.arch_deps
        );
      }
      setRadioValue('category', pkg.category);
      setRadioValue('arch', pkg.arch[0] || 'x86_64');
      setRadioValue('libc', pkg.libc);
      setSourceMode(opts.source_url ? 'url' : 'gdrive', true);
      previewCtrl.update();
      updateSubmitState();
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
      if (selected) adminViewPill.moveTo(btn, immediate);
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
      const currentSource = sourceTabButtons.find((b) => b.dataset.sourceTab === activeMode);
      if (currentSource) sourceTabPill.moveTo(currentSource, true);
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

  sourceTabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next: SourceMode = btn.dataset.sourceTab === 'url' ? 'url' : 'gdrive';
      if (next !== activeMode) setSourceMode(next, false);
    });
  });

  window.addEventListener('resize', () => {
    const currentSource = sourceTabButtons.find((b) => b.dataset.sourceTab === activeMode);
    if (currentSource) sourceTabPill.moveTo(currentSource, true);
    snapCurrentAdminPill();
  });

  const reloadAllPanels = () => {
    void jobsCtrl.load(false);
    void packagesCtrl.load(true);
    void usersCtrl.load(true);
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    setLocalSecret('');
    feedback.showToast('Вы вышли из аккаунта');
    reloadAllPanels();
  };

  topLogoutBtn?.addEventListener('click', () => void handleLogout());
  forbiddenLogoutBtn?.addEventListener('click', () => void handleLogout());

  localSecretForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = localSecretInput?.value.trim() || '';
    if (!val) return;
    setLocalSecret(val);
    if (localSecretInput) localSecretInput.value = '';
    reloadAllPanels();
  });

  // Publish submit
  publishForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (uploadCtrl.isUploading() || isSubmitting) return;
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
      const fileId = uploadCtrl.getUploadedFileId();
      if (!fileId) {
        showFormError('Сначала загрузите файл в буфер Google Drive или переключитесь на вкладку URL.');
        return;
      }
      sourceRef = fileId;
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
      (!INSTALL_DIR_RE.test(installDir) ||
        installDir.split('/').some((seg) => seg === '.' || seg === '..'))
    ) {
      showFormError('install_dir должен быть путём вида /opt/my-app (без ..).');
      fieldInstallDir?.focus();
      return;
    }
    if (archDeps && !ARCH_DEPS_RE.test(archDeps)) {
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
      if (activeMode === 'gdrive') uploadCtrl.reset();
      await jobsCtrl.load(false);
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
    uploadCtrl.reset();
    showFormError(null);
    previewCtrl.update();
  });

  // Initial state: re-snap current active pills after webfonts settle (preserving activeMode)
  document.fonts?.ready.then(() => {
    setSourceMode(activeMode, true);
    setAdminView(activeAdminView, true);
  });
  setSourceMode('gdrive', true);
  setAdminView('publish', true);
  previewCtrl.update();
  reloadAllPanels();
}
