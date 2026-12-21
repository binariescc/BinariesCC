import type { CatalogItem } from '../lib/catalog';

export interface CatalogSyncOptions {
  readonly items: CatalogItem[];
  readonly bySlug: Map<string, CatalogItem>;
  readonly validSlugs: Set<string>;
  readonly onOpenItem: (slug: string, sourceEl: HTMLElement | null) => void;
  readonly onCatalogSynced: (syncedOk: boolean) => void;
}

function sectionForCategory(category: CatalogItem['category']): 'apps' | 'games' | 'devcli' {
  if (category === 'apps') return 'apps';
  if (category === 'games') return 'games';
  return 'devcli';
}

function buildAppTileCard(
  item: CatalogItem,
  onOpenItem: (slug: string, sourceEl: HTMLElement | null) => void
): HTMLElement {
  const card = document.createElement('article');
  card.dataset.itemCard = item.slug;
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', `${item.name} ${item.version}`);
  card.className = 'surface-tile flex cursor-pointer flex-col items-center px-4 pt-6 pb-5 text-center';

  const iconWrap = document.createElement('div');
  iconWrap.className = 'relative flex size-16 shrink-0 items-center justify-center';
  iconWrap.setAttribute('aria-hidden', 'true');

  const img = document.createElement('img');
  img.src = item.iconSrc;
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  img.className = `size-full object-contain select-none drop-shadow-[0_6px_14px_rgba(0,0,0,0.22)] ${
    item.clipSquare ? 'rounded-[22%]' : ''
  }`;
  img.addEventListener(
    'error',
    () => {
      img.src = '/icons/ghostty.png';
    },
    { once: true }
  );
  iconWrap.append(img);

  const title = document.createElement('h3');
  title.className = 'mt-3.5 max-w-full truncate text-[14.5px] font-medium tracking-[-0.01em] text-[var(--foreground)]';
  title.textContent = item.name;

  const ver = document.createElement('div');
  ver.className = 'mono-num mt-0.5 text-[12px] text-[var(--muted-foreground)]';
  ver.textContent = item.version;

  const label = document.createElement('div');
  label.className = 'mt-1 text-[12px] text-[var(--subtle-foreground)]';
  label.textContent = item.shortLabel;

  card.append(iconWrap, title, ver, label);
  bindCardTriggers(card, item.slug, onOpenItem);
  return card;
}

function buildGameRowCard(
  item: CatalogItem,
  onOpenItem: (slug: string, sourceEl: HTMLElement | null) => void
): HTMLElement {
  const card = document.createElement('article');
  card.dataset.itemCard = item.slug;
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', `${item.name} ${item.version}`);
  card.className = 'surface-tile flex cursor-pointer items-center justify-between gap-4 p-4';

  const left = document.createElement('div');
  left.className = 'flex min-w-0 items-center gap-4';

  const iconWrap = document.createElement('div');
  iconWrap.className = 'relative flex size-16 shrink-0 items-center justify-center';
  iconWrap.setAttribute('aria-hidden', 'true');

  const img = document.createElement('img');
  img.src = item.iconSrc;
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  img.className = `size-full object-contain select-none drop-shadow-[0_6px_14px_rgba(0,0,0,0.22)] ${
    item.clipSquare ? 'rounded-[22%]' : ''
  }`;
  img.addEventListener(
    'error',
    () => {
      img.src = '/icons/ghostty.png';
    },
    { once: true }
  );
  iconWrap.append(img);

  const info = document.createElement('div');
  info.className = 'flex min-w-0 flex-col gap-0.5';

  const row = document.createElement('div');
  row.className = 'flex items-baseline gap-2';

  const title = document.createElement('h3');
  title.className = 'truncate text-[15px] font-medium tracking-[-0.01em] text-[var(--foreground)]';
  title.textContent = item.name;

  const ver = document.createElement('span');
  ver.className = 'mono-num shrink-0 text-[11.5px] text-[var(--muted-foreground)]';
  ver.textContent = item.version;

  row.append(title, ver);

  const label = document.createElement('div');
  label.className = 'truncate text-[13px] text-[var(--muted-foreground)]';
  label.textContent = item.shortLabel;

  const meta = document.createElement('div');
  meta.className = 'mono-num text-[11.5px] text-[var(--subtle-foreground)]';
  meta.textContent = `${item.size} · ${item.arch.join(' / ')}`;

  info.append(row, label, meta);
  left.append(iconWrap, info);

  const pill = document.createElement('span');
  pill.className = 'pill-btn-soft h-8 shrink-0 px-4 text-[12.5px]';
  pill.textContent = 'Открыть';

  card.append(left, pill);
  bindCardTriggers(card, item.slug, onOpenItem);
  return card;
}

function bindCardTriggers(
  card: HTMLElement,
  slug: string,
  onOpenItem: (slug: string, sourceEl: HTMLElement | null) => void
): void {
  card.addEventListener('click', () => onOpenItem(slug, card));
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpenItem(slug, card);
    }
  });
}

/**
 * Softly hydrates live package metadata & real D1 artifacts from `/api/catalog`
 * after first paint without blocking static rendering or breaking offline preview.
 */
export async function syncLiveCatalog(opts: CatalogSyncOptions): Promise<void> {
  let syncedOk = false;
  try {
    const res = await fetch('/api/catalog', { headers: { Accept: 'application/json' } });
    if (!res.ok) return;

    const payload = (await res.json()) as { items?: CatalogItem[] };
    if (!Array.isArray(payload.items)) return;
    syncedOk = true;

    for (const liveItem of payload.items) {
      if (!liveItem?.slug) continue;

      const existing = opts.bySlug.get(liveItem.slug);
      opts.bySlug.set(liveItem.slug, liveItem);
      opts.validSlugs.add(liveItem.slug);

      if (existing) {
        const idx = opts.items.findIndex((entry) => entry.slug === liveItem.slug);
        if (idx >= 0) opts.items[idx] = liveItem;
        continue;
      }

      opts.items.push(liveItem);
      const secKey = sectionForCategory(liveItem.category);
      const grid = document.querySelector<HTMLElement>(
        `[data-catalog-section="${secKey}"] .grid`
      );
      if (grid && !grid.querySelector(`[data-item-card="${liveItem.slug}"]`)) {
        const card =
          secKey === 'games'
            ? buildGameRowCard(liveItem, opts.onOpenItem)
            : buildAppTileCard(liveItem, opts.onOpenItem);
        grid.append(card);
      }
    }
  } catch {
    // Graceful fallback when /api/catalog is unavailable (e.g. static astro preview)
  } finally {
    opts.onCatalogSynced(syncedOk);
  }
}
