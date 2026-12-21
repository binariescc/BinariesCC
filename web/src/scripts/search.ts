import { matchesCatalogQuery, type CatalogItem } from '../lib/catalog';

export interface SearchOptions {
  readonly items: readonly CatalogItem[];
  readonly onFocusOpen: () => void;
  readonly onPickItem: (slug: string, sourceEl: HTMLElement | null) => void;
  readonly onSubmitQuery: (query: string) => void;
  readonly onClearQuery: () => void;
}

export interface SearchController {
  isOpen(): boolean;
  setOpen(open: boolean): void;
  focus(): void;
  blur(): void;
  clearInput(): void;
  refreshResults(): void;
}

const MAX_DROPDOWN_RESULTS = 6;
const DEFAULT_SUGGESTIONS = 5;

function filterItems(items: readonly CatalogItem[], rawQuery: string): CatalogItem[] {
  if (!rawQuery.trim()) return items.slice(0, DEFAULT_SUGGESTIONS);
  return items.filter((item) => matchesCatalogQuery(item, rawQuery));
}

/**
 * Live command search dropdown over a solid dimmed backdrop.
 * Typing updates dropdown suggestions in place without rearranging the catalog grid.
 */
export function createSearchController(opts: SearchOptions): SearchController {
  const wrapper = document.getElementById('search-wrapper');
  const input = document.getElementById('catalog-search') as HTMLInputElement | null;
  const clearBtn = document.getElementById('search-clear') as HTMLButtonElement | null;
  const backdrop = document.getElementById('search-backdrop');
  const dropdown = document.getElementById('search-dropdown');
  const resultsList = document.getElementById('search-results-list');

  let dropdownOpen = false;
  let activeIndex = -1;
  let liveMatches: CatalogItem[] = [];
  let dismissedByEscape = false;

  const setOpen = (open: boolean) => {
    dropdownOpen = open;
    input?.setAttribute('aria-expanded', String(open));
    if (backdrop) {
      backdrop.dataset.open = String(open);
      backdrop.setAttribute('aria-hidden', String(!open));
    }
    if (dropdown) {
      dropdown.dataset.open = String(open);
      dropdown.setAttribute('aria-hidden', String(!open));
    }
  };

  const renderResults = () => {
    if (!resultsList || !input) return;
    const raw = input.value;
    const q = raw.trim();
    if (clearBtn) clearBtn.hidden = q.length === 0;

    liveMatches = filterItems(opts.items, raw).slice(0, MAX_DROPDOWN_RESULTS);
    resultsList.replaceChildren();

    if (liveMatches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'px-4 py-5 text-center text-[13px] text-[var(--muted-foreground)]';
      empty.textContent = q
        ? `По запросу «${q}» ничего не найдено`
        : 'В каталоге пока нет пакетов';
      resultsList.append(empty);
      return;
    }

    liveMatches.forEach((item, idx) => {
      const isSelected = idx === activeIndex;
      const row = document.createElement('button');
      row.type = 'button';
      row.role = 'option';
      row.setAttribute('aria-selected', String(isSelected));
      row.className = `flex w-full cursor-pointer items-center justify-between gap-3 border-0 px-4 py-2.5 text-left transition-colors ${
        isSelected
          ? 'bg-[var(--surface-hover)]'
          : 'bg-transparent hover:bg-[var(--surface-hover)]'
      }`;

      const left = document.createElement('div');
      left.className = 'flex min-w-0 items-center gap-3';

      const icon = document.createElement('img');
      icon.src = item.iconSrc;
      icon.alt = '';
      icon.draggable = false;
      icon.className = `size-8 shrink-0 object-contain select-none ${
        item.clipSquare ? 'rounded-[22%]' : ''
      }`;
      icon.addEventListener(
        'error',
        () => {
          icon.src = '/icons/ghostty.png';
        },
        { once: true }
      );

      const info = document.createElement('div');
      info.className = 'min-w-0';

      const title = document.createElement('div');
      title.className = 'truncate text-[13.5px] font-medium text-[var(--foreground)]';
      title.textContent = item.name;

      const subtitle = document.createElement('div');
      subtitle.className = 'truncate text-[11.5px] text-[var(--muted-foreground)]';
      subtitle.textContent = item.shortLabel;

      info.append(title, subtitle);
      left.append(icon, info);

      const version = document.createElement('span');
      version.className = 'mono-num shrink-0 text-[12px] text-[var(--muted-foreground)]';
      version.textContent = item.version;

      row.append(left, version);
      row.addEventListener('click', () => {
        setOpen(false);
        const cardEl = document.querySelector<HTMLElement>(`[data-item-card="${item.slug}"]`);
        opts.onPickItem(item.slug, cardEl);
      });

      resultsList.append(row);
    });
  };

  const openDropdown = () => {
    opts.onFocusOpen();
    activeIndex = -1;
    renderResults();
    setOpen(true);
  };

  input?.addEventListener('focus', () => {
    if (dismissedByEscape) return;
    openDropdown();
  });

  input?.addEventListener('click', () => {
    dismissedByEscape = false;
    if (!dropdownOpen) openDropdown();
  });

  input?.addEventListener('input', () => {
    dismissedByEscape = false;
    activeIndex = -1;
    renderResults();
    if (!dropdownOpen && document.activeElement === input) setOpen(true);
  });

  input?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (liveMatches.length > 0) {
        activeIndex = (activeIndex + 1) % liveMatches.length;
        renderResults();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (liveMatches.length > 0) {
        activeIndex = (activeIndex - 1 + liveMatches.length) % liveMatches.length;
        renderResults();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIndex >= 0 && liveMatches[activeIndex]) {
        const picked = liveMatches[activeIndex];
        setOpen(false);
        input.blur();
        const cardEl = document.querySelector<HTMLElement>(`[data-item-card="${picked.slug}"]`);
        opts.onPickItem(picked.slug, cardEl);
      } else {
        setOpen(false);
        input.blur();
        opts.onSubmitQuery(input.value.trim());
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      dismissedByEscape = true;
      setOpen(false);
      input.blur();
      window.setTimeout(() => {
        dismissedByEscape = false;
      }, 100);
    }
  });

  clearBtn?.addEventListener('click', () => {
    if (!input) return;
    input.value = '';
    activeIndex = -1;
    renderResults();
    opts.onClearQuery();
    input.focus();
  });

  backdrop?.addEventListener('click', () => setOpen(false));

  document.addEventListener('click', (e) => {
    if (dropdownOpen && wrapper && !wrapper.contains(e.target as Node)) {
      setOpen(false);
    }
  });

  return {
    isOpen: () => dropdownOpen,
    setOpen,
    focus: () => {
      dismissedByEscape = false;
      input?.focus();
      input?.select();
      if (!dropdownOpen) openDropdown();
    },
    blur: () => input?.blur(),
    clearInput: () => {
      if (input) input.value = '';
      if (clearBtn) clearBtn.hidden = true;
    },
    refreshResults: () => {
      if (dropdownOpen) renderResults();
    },
  };
}
