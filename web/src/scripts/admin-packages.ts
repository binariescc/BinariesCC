import type { FeedbackController } from './clipboard';

export interface AdminPackageArtifact {
  format: string;
  arch?: string;
  filename: string;
  size_bytes: number;
  size: string;
  sha256: string;
  has_vk_doc: boolean;
  mirror_url: string | null;
}

export interface AdminBuildOptions {
  bin_path?: string;
  deps_json?: string;
  install_dir?: string;
  arch_deps?: string;
  source_url?: string;
}

export interface AdminPackageItem {
  slug: string;
  name: string;
  version: string;
  category: 'apps' | 'games' | 'dev' | 'cli';
  short_label: string;
  tagline: string;
  description: string;
  license: string;
  arch: string[];
  libc: 'glibc' | 'musl' | 'static' | 'appimage';
  size: string;
  sha256: string;
  icon_url: string;
  clip_square: boolean;
  build_options?: AdminBuildOptions;
  updated_at: string;
  downloads_count: number;
  artifacts: AdminPackageArtifact[];
}

export interface AdminPackagesController {
  load(silent?: boolean): Promise<void>;
  showUnauthorized(status: 401 | 403): void;
}

export interface AdminPackagesOptions {
  readonly getAuthHeaders: () => Record<string, string>;
  readonly feedback: FeedbackController;
  readonly onLoadIntoPublish: (pkg: AdminPackageItem) => void;
  readonly onCountChange?: () => void;
  readonly onUnauthorized: (
    status: 401 | 403,
    data: { auth_mode?: string; email?: string; error?: string }
  ) => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  apps: 'Софт',
  games: 'Игры',
  dev: 'Dev',
  cli: 'CLI',
};

function getArtifactStorageTag(
  art: AdminPackageArtifact
): { label: string; detail: string } | null {
  if (art.mirror_url) {
    try {
      const host = new URL(art.mirror_url).hostname.toLowerCase();
      if (host === 'downloads.sourceforge.net' || host.endsWith('.sourceforge.net')) {
        return {
          label: art.has_vk_doc ? 'SF+VK' : 'SF',
          detail: art.has_vk_doc
            ? 'SourceForge FRS (основной) + VK Docs (резерв)'
            : 'SourceForge FRS',
        };
      }
      if (host === 'huggingface.co' || host.endsWith('.huggingface.co') || host === 'hf.co') {
        return {
          label: art.has_vk_doc ? 'HF+VK' : 'HF',
          detail: art.has_vk_doc
            ? 'Hugging Face Hub (основной) + VK Docs (резерв)'
            : 'Hugging Face Hub',
        };
      }
    } catch {
      // fall through to generic mirror label
    }
    return {
      label: art.has_vk_doc ? 'URL+VK' : 'URL',
      detail: art.has_vk_doc
        ? 'Прямое зеркало HTTPS + VK Docs (резерв)'
        : 'Прямое зеркало HTTPS',
    };
  }
  if (art.has_vk_doc) {
    return { label: 'VK', detail: 'VK Docs' };
  }
  return null;
}

function createLabeledField(
  labelText: string,
  controlEl: HTMLElement
): HTMLElement {
  const isNativeField =
    controlEl instanceof HTMLInputElement || controlEl instanceof HTMLTextAreaElement;
  const wrap = document.createElement(isNativeField ? 'label' : 'div');
  wrap.className = 'flex flex-col gap-1';
  const span = document.createElement('span');
  span.className = 'text-[11.5px] font-medium text-[var(--muted-foreground)]';
  span.textContent = labelText;
  wrap.append(span, controlEl);
  return wrap;
}

function createTextInput(value: string, mono = false, placeholder = ''): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'text';
  input.value = value;
  if (placeholder) input.placeholder = placeholder;
  input.className = `field-input h-9 bg-[var(--surface)] px-3 text-[12.5px] ${mono ? 'mono-num' : ''}`;
  return input;
}

function createInlinePillRadio(
  options: readonly [string, string][],
  initialValue: string,
  ariaLabel: string,
  mono = false
): { el: HTMLDivElement; getValue: () => string } {
  let current = initialValue;
  const group = document.createElement('div');
  group.className = `pill-radio-group h-9 bg-[var(--surface)] ${mono ? 'mono-num' : ''}`;
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', ariaLabel);

  const buttons: HTMLButtonElement[] = [];
  for (const [val, text] of options) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(val === current));
    btn.className = 'pill-radio-option px-2 text-[11.5px]';
    btn.textContent = text;
    btn.addEventListener('click', () => {
      current = val;
      for (const b of buttons) {
        b.setAttribute('aria-checked', String(b === btn));
      }
    });
    buttons.push(btn);
    group.append(btn);
  }

  return { el: group, getValue: () => current };
}

function createInlinePillMultiSelect(
  options: readonly [string, string][],
  initialValues: readonly string[],
  ariaLabel: string,
  mono = false
): { el: HTMLDivElement; getValues: () => string[] } {
  const allowed = new Set(options.map(([val]) => val));
  const selected = new Set(initialValues.filter((val) => allowed.has(val)));
  if (selected.size === 0 && options.length > 0) {
    selected.add(options[0][0]);
  }

  const group = document.createElement('div');
  group.className = `pill-radio-group h-9 bg-[var(--surface)] ${mono ? 'mono-num' : ''}`;
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', ariaLabel);

  for (const [val, text] of options) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-pressed', String(selected.has(val)));
    btn.className = 'pill-radio-option px-2 text-[11.5px]';
    btn.textContent = text;
    btn.addEventListener('click', () => {
      if (selected.has(val)) {
        if (selected.size <= 1) return;
        selected.delete(val);
        btn.setAttribute('aria-pressed', 'false');
      } else {
        selected.add(val);
        btn.setAttribute('aria-pressed', 'true');
      }
    });
    group.append(btn);
  }

  return {
    el: group,
    getValues: () => options.map(([val]) => val).filter((val) => selected.has(val)),
  };
}

export function createAdminPackagesController(
  opts: AdminPackagesOptions
): AdminPackagesController {
  const listEl = document.getElementById('packages-list');
  const countPill = document.getElementById('packages-count-pill');
  const tabCountEl = document.getElementById('admin-tab-packages-count');
  const statsEl = document.getElementById('packages-stats-label');
  const filterInput = document.getElementById('packages-filter') as HTMLInputElement | null;
  const refreshBtn = document.getElementById('btn-refresh-packages');
  const errorEl = document.getElementById('packages-error');

  let allPackages: AdminPackageItem[] = [];
  let editingSlug: string | null = null;
  const deleteTimers = new WeakMap<HTMLButtonElement, number>();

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

  const deletePackage = async (pkg: AdminPackageItem, btn: HTMLButtonElement) => {
    btn.disabled = true;
    setError(null);
    try {
      const res = await fetch(`/api/admin/packages?slug=${encodeURIComponent(pkg.slug)}`, {
        method: 'DELETE',
        headers: opts.getAuthHeaders(),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || `Ошибка удаления пакета (HTTP ${res.status})`);
        return;
      }
      if (editingSlug === pkg.slug) editingSlug = null;
      opts.feedback.showToast(`Пакет ${pkg.slug} удалён из D1`);
      await load(true);
    } catch {
      setError('Сетевая ошибка при удалении пакета');
    } finally {
      btn.disabled = false;
    }
  };

  const buildInlineEditForm = (pkg: AdminPackageItem): HTMLFormElement => {
    const form = document.createElement('form');
    form.className =
      'mt-3 flex flex-col gap-3.5 border-t border-[var(--hairline)] pt-3.5';

    const grid = document.createElement('div');
    grid.className = 'grid grid-cols-1 gap-3 sm:grid-cols-3';

    const nameIn = createTextInput(pkg.name);
    const versionIn = createTextInput(pkg.version, true);
    const shortLabelIn = createTextInput(pkg.short_label);
    const licenseIn = createTextInput(pkg.license, true);
    const iconIn = createTextInput(pkg.icon_url, true, '/icons/... или https://...');
    iconIn.setAttribute('list', 'local-icon-options');

    const categoryRadio = createInlinePillRadio(
      [
        ['apps', 'Софт'],
        ['games', 'Игры'],
        ['dev', 'Dev'],
        ['cli', 'CLI'],
      ],
      pkg.category,
      'Категория'
    );

    const libcRadio = createInlinePillRadio(
      [
        ['glibc', 'glibc'],
        ['musl', 'musl'],
        ['static', 'static'],
        ['appimage', 'appimage'],
      ],
      pkg.libc,
      'Рантайм (libc)',
      true
    );

    const archMulti = createInlinePillMultiSelect(
      [
        ['x86_64', 'x86_64'],
        ['aarch64', 'aarch64'],
      ],
      pkg.arch,
      'Архитектура',
      true
    );

    grid.append(
      createLabeledField('Название', nameIn),
      createLabeledField('Версия', versionIn),
      createLabeledField('Категория', categoryRadio.el),
      createLabeledField('Короткая подпись (RU)', shortLabelIn),
      createLabeledField('Лицензия (SPDX)', licenseIn),
      createLabeledField('Рантайм (libc)', libcRadio.el),
      createLabeledField('Архитектура', archMulti.el),
      createLabeledField('Иконка (icon_url)', iconIn)
    );

    const clipWrap = document.createElement('label');
    clipWrap.className =
      'flex cursor-pointer items-center gap-2 self-end pb-2 text-[12.5px] text-[var(--muted-foreground)] select-none';
    const clipCheck = document.createElement('input');
    clipCheck.type = 'checkbox';
    clipCheck.checked = pkg.clip_square;
    clipCheck.className = 'size-4 accent-[var(--primary)]';
    const clipSpan = document.createElement('span');
    clipSpan.textContent = 'Скруглить квадратную иконку';
    clipWrap.append(clipCheck, clipSpan);
    grid.append(clipWrap);

    const taglineIn = createTextInput(pkg.tagline);
    const descIn = document.createElement('textarea');
    descIn.rows = 2;
    descIn.value = pkg.description;
    descIn.className = 'field-input resize-y bg-[var(--surface)] px-3 py-2 text-[12.5px] leading-relaxed';

    const actions = document.createElement('div');
    actions.className = 'flex items-center justify-end gap-2';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'pill-btn-ghost h-8 px-3.5 text-[12px]';
    cancelBtn.textContent = 'Отмена';
    cancelBtn.addEventListener('click', () => {
      editingSlug = null;
      renderPackages();
    });

    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'pill-btn-primary h-8 px-4 text-[12px]';
    saveBtn.textContent = 'Сохранить';

    actions.append(cancelBtn, saveBtn);
    form.append(
      grid,
      createLabeledField('Tagline (EN)', taglineIn),
      createLabeledField('Описание (EN)', descIn),
      actions
    );

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      saveBtn.disabled = true;
      setError(null);
      try {
        const res = await fetch('/api/admin/packages', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...opts.getAuthHeaders(),
          },
          body: JSON.stringify({
            slug: pkg.slug,
            name: nameIn.value.trim(),
            version: versionIn.value.trim(),
            category: categoryRadio.getValue(),
            short_label: shortLabelIn.value.trim(),
            license: licenseIn.value.trim(),
            libc: libcRadio.getValue(),
            arch: archMulti.getValues(),
            icon_url: iconIn.value.trim(),
            clip_square: clipCheck.checked,
            tagline: taglineIn.value.trim(),
            description: descIn.value.trim(),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setError(data.error || `Ошибка сохранения (HTTP ${res.status})`);
          return;
        }
        editingSlug = null;
        opts.feedback.showToast(`Пакет ${pkg.slug} обновлён`);
        await load(true);
      } catch {
        setError('Сетевая ошибка при сохранении пакета');
      } finally {
        saveBtn.disabled = false;
      }
    });

    return form;
  };

  const renderPackages = () => {
    if (!listEl) return;
    listEl.replaceChildren();

    const totalDownloads = allPackages.reduce((sum, p) => sum + p.downloads_count, 0);
    if (countPill) countPill.textContent = String(allPackages.length);
    if (tabCountEl) tabCountEl.textContent = String(allPackages.length);
    if (statsEl) {
      statsEl.textContent = `Пакетов: ${allPackages.length} · скачиваний: ${totalDownloads}`;
    }
    opts.onCountChange?.();

    const query = (filterInput?.value || '').trim().toLowerCase();
    const visible = query
      ? allPackages.filter(
          (p) =>
            p.slug.toLowerCase().includes(query) ||
            p.name.toLowerCase().includes(query) ||
            p.short_label.toLowerCase().includes(query) ||
            p.category.toLowerCase().includes(query)
        )
      : allPackages;

    if (allPackages.length === 0) {
      renderMessage('Опубликованных пакетов пока нет — соберите первый во вкладке «Публикация».');
      return;
    }

    if (visible.length === 0) {
      renderMessage(`По запросу «${query}» пакетов не найдено.`);
      return;
    }

    for (const pkg of visible) {
      const card = document.createElement('div');
      card.className =
        'flex flex-col rounded-[16px] bg-[var(--code-bg)] px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--hairline)]';

      const mainRow = document.createElement('div');
      mainRow.className = 'flex flex-col justify-between gap-3 sm:flex-row sm:items-center';

      // Left: icon + meta
      const left = document.createElement('div');
      left.className = 'flex min-w-0 items-center gap-3.5';

      const iconWrap = document.createElement('div');
      iconWrap.className =
        'flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-[12px] bg-[var(--secondary)]';

      const iconImg = document.createElement('img');
      iconImg.src = pkg.icon_url;
      iconImg.alt = pkg.name;
      iconImg.className = `size-9 object-contain ${pkg.clip_square ? 'rounded-[22%]' : ''}`;
      iconImg.addEventListener('error', () => {
        iconWrap.replaceChildren();
        const fallback = document.createElement('span');
        fallback.className = 'text-[14px] font-medium text-[var(--foreground)]';
        fallback.textContent = pkg.name.charAt(0).toUpperCase();
        iconWrap.append(fallback);
      });
      iconWrap.append(iconImg);

      const info = document.createElement('div');
      info.className = 'min-w-0';

      const titleRow = document.createElement('div');
      titleRow.className = 'flex flex-wrap items-center gap-2';

      const nameEl = document.createElement('span');
      nameEl.className = 'truncate text-[14px] font-medium text-[var(--foreground)]';
      nameEl.textContent = pkg.name;

      const verEl = document.createElement('span');
      verEl.className = 'mono-num text-[12px] text-[var(--muted-foreground)]';
      verEl.textContent = `v${pkg.version}`;

      const catBadge = document.createElement('span');
      catBadge.className = 'pill-badge';
      catBadge.textContent = CATEGORY_LABELS[pkg.category] ?? pkg.category;

      titleRow.append(nameEl, verEl, catBadge);

      const metaRow = document.createElement('div');
      metaRow.className =
        'mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--muted-foreground)]';

      const shortEl = document.createElement('span');
      shortEl.textContent = pkg.short_label;

      const techEl = document.createElement('span');
      techEl.className = 'mono-num text-[11.5px] text-[var(--subtle-foreground)]';
      techEl.textContent = `· ${pkg.slug} · ${pkg.size} · ${pkg.libc} · ${pkg.arch.join('/')}`;

      metaRow.append(shortEl, techEl);
      info.append(titleRow, metaRow);
      left.append(iconWrap, info);

      // Right: formats + downloads + actions
      const right = document.createElement('div');
      right.className = 'flex flex-wrap items-center gap-2 sm:shrink-0';

      const statsCluster = document.createElement('div');
      statsCluster.className = 'flex items-center gap-1.5';

      const distinctArches = new Set(pkg.artifacts.map((a) => a.arch || 'x86_64'));
      const showArchTag = distinctArches.size > 1;

      for (const art of pkg.artifacts) {
        const fmtPill = document.createElement('span');
        fmtPill.className = 'pill-badge mono-num';
        const backend = getArtifactStorageTag(art);
        const fmtLabel = showArchTag && art.arch ? `${art.format}/${art.arch}` : art.format;
        fmtPill.textContent = backend ? `${fmtLabel} · ${backend.label}` : fmtLabel;
        const archNote = art.arch ? ` [${art.arch}]` : '';
        fmtPill.title = backend
          ? `${art.filename}${archNote} (${art.size}) · ${backend.detail}`
          : `${art.filename}${archNote} (${art.size})`;
        statsCluster.append(fmtPill);
      }

      const dlPill = document.createElement('span');
      dlPill.className = 'pill-badge mono-num text-[var(--foreground)]';
      dlPill.textContent = `↓ ${pkg.downloads_count}`;
      dlPill.title = 'Всего скачиваний';
      statsCluster.append(dlPill);

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'pill-btn-soft h-8 px-3 text-[12px]';
      editBtn.textContent = editingSlug === pkg.slug ? 'Скрыть' : 'Изменить';
      editBtn.addEventListener('click', () => {
        editingSlug = editingSlug === pkg.slug ? null : pkg.slug;
        renderPackages();
      });

      const rebuildBtn = document.createElement('button');
      rebuildBtn.type = 'button';
      rebuildBtn.className = 'pill-btn-soft h-8 px-3 text-[12px]';
      rebuildBtn.textContent = 'В форму';
      rebuildBtn.title = 'Загрузить метаданные в форму публикации для пересборки или обновления';
      rebuildBtn.addEventListener('click', () => {
        opts.onLoadIntoPublish(pkg);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.dataset.armed = 'false';
      delBtn.className = 'pill-btn-ghost h-8 px-3 text-[12px]';
      delBtn.textContent = 'Удалить';
      delBtn.addEventListener('click', () => {
        if (delBtn.dataset.armed !== 'true') {
          delBtn.dataset.armed = 'true';
          delBtn.classList.add('status-err-text');
          delBtn.textContent = 'Подтвердить';
          const prev = deleteTimers.get(delBtn);
          if (prev !== undefined) window.clearTimeout(prev);
          deleteTimers.set(
            delBtn,
            window.setTimeout(() => {
              delBtn.dataset.armed = 'false';
              delBtn.classList.remove('status-err-text');
              delBtn.textContent = 'Удалить';
              deleteTimers.delete(delBtn);
            }, 4000)
          );
          return;
        }
        const prev = deleteTimers.get(delBtn);
        if (prev !== undefined) window.clearTimeout(prev);
        void deletePackage(pkg, delBtn);
      });

      right.append(statsCluster, editBtn, rebuildBtn, delBtn);
      mainRow.append(left, right);
      card.append(mainRow);

      if (editingSlug === pkg.slug) {
        card.append(buildInlineEditForm(pkg));
      }

      listEl.append(card);
    }
  };

  const showUnauthorized = (status: 401 | 403) => {
    if (statsEl) statsEl.textContent = status === 401 ? 'Требуется вход' : 'Нет прав';
    renderMessage(
      status === 401
        ? 'Войдите, чтобы управлять пакетами каталога.'
        : 'Управление пакетами доступно только администраторам.'
    );
  };

  const load = async (silent = false) => {
    if (!silent) setError(null);
    try {
      const res = await fetch('/api/admin/packages', {
        headers: {
          Accept: 'application/json',
          ...opts.getAuthHeaders(),
        },
      });
      const data = (await res.json().catch(() => ({}))) as {
        packages?: AdminPackageItem[];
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
        if (!silent) setError(data.error || `Не удалось загрузить пакеты (HTTP ${res.status})`);
        return;
      }

      allPackages = Array.isArray(data.packages) ? data.packages : [];
      renderPackages();
    } catch {
      if (!silent) setError('Нет соединения с API пакетов');
    }
  };

  refreshBtn?.addEventListener('click', () => {
    void load(false);
  });

  filterInput?.addEventListener('input', () => {
    renderPackages();
  });

  return { load, showUnauthorized };
}
