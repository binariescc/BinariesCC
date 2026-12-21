import type { CatalogItem, RailSection } from '../lib/catalog';
import { createCarouselController } from './carousel';
import { syncLiveCatalog } from './catalog-sync';
import { createFeedbackController } from './clipboard';
import { createModalController } from './modal';
import { createNavigationController } from './navigation';
import { createPreferencesController } from './preferences';
import { mountReelTooltipGroup } from './reel-tooltip';
import { createSearchController } from './search';

const SECTION_SHORTCUTS: Record<string, RailSection> = {
  '1': 'all',
  '2': 'apps',
  '3': 'games',
  '4': 'devcli',
  '5': 'repos',
  '6': 'saved',
};

export function initApp(initialItems: readonly CatalogItem[] = []): void {
  const items: CatalogItem[] = [...initialItems];
  const bySlug = new Map<string, CatalogItem>(items.map((item) => [item.slug, item]));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const railTooltip = mountReelTooltipGroup({
    containerId: 'left-rail',
    anchorId: 'rail-tooltip-anchor',
    reelId: 'rail-tooltip-reel',
    hoverPillId: 'rail-hover-pill',
    triggerSelector: '[data-reel-item]',
    axis: 'vertical',
    offsetPx: 66,
  });

  const topTooltip = mountReelTooltipGroup({
    containerId: 'top-right-controls',
    anchorId: 'top-tooltip-anchor',
    reelId: 'top-tooltip-reel',
    triggerSelector: '[data-top-reel-item]',
    axis: 'horizontal',
    offsetPx: 46,
  });

  const feedback = createFeedbackController(reducedMotion);

  const validSlugs = new Set<string>(bySlug.keys());

  const preferences = createPreferencesController({
    validSlugs,
    feedback,
    topTooltip,
    onPopoverOpen: () => search.setOpen(false),
    onOpenSaved: () => navigation.selectSection('saved', true, false),
    onSavedChange: () => navigation.refreshView(false),
  });

  const modal = createModalController({ bySlug, reducedMotion, feedback, preferences });

  const navigation = createNavigationController({
    bySlug,
    reducedMotion,
    feedback,
    preferences,
    onOpenItem: (slug, sourceEl) => modal.open(slug, sourceEl),
    onSectionChange: () => {
      search.clearInput();
      search.setOpen(false);
    },
  });

  const search = createSearchController({
    items,
    onFocusOpen: () => preferences.setAccountOpen(false),
    onPickItem: (slug, sourceEl) => modal.open(slug, sourceEl),
    onSubmitQuery: (query) => navigation.submitSearch(query),
    onClearQuery: () => navigation.clearSearch(),
  });

  const carousel = createCarouselController({
    reducedMotion,
    onOpenItem: (slug, sourceEl) => modal.open(slug, sourceEl),
    onNavigate: (section) => navigation.selectSection(section, true, false),
  });

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      search.focus();
    } else if ((e.metaKey || e.ctrlKey) && SECTION_SHORTCUTS[e.key]) {
      e.preventDefault();
      preferences.setAccountOpen(false);
      navigation.selectSection(SECTION_SHORTCUTS[e.key], false, false);
    } else if (e.key === 'Escape') {
      if (modal.isOpen()) {
        modal.close();
      } else if (preferences.isAccountOpen()) {
        preferences.setAccountOpen(false);
      } else if (search.isOpen()) {
        search.setOpen(false);
        search.blur();
      }
    }
  });

  window.addEventListener(
    'resize',
    () => {
      railTooltip?.handleResize();
      topTooltip?.handleResize();
      navigation.handleResize();
      modal.handleResize();
      carousel.handleResize();
    },
    { passive: true }
  );

  void syncLiveCatalog({
    items,
    bySlug,
    validSlugs,
    onOpenItem: (slug, sourceEl) => modal.open(slug, sourceEl),
    onCatalogSynced: (syncedOk) => {
      if (syncedOk) preferences.pruneSavedSlugs();
      search.refreshResults();
      navigation.markCatalogReady(false);
    },
  });
}
