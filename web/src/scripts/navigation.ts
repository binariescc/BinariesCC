import {
  RAIL_SECTION_TITLES,
  matchesCatalogQuery,
  type CatalogItem,
  type RailSection,
} from '../lib/catalog';
import type { FeedbackController } from './clipboard';
import type { PreferencesController } from './preferences';
import { SPRING_SNAPPY, Spring1D, createSpringLoop, type SpringConfig } from './spring';

export interface NavigationOptions {
  readonly bySlug: ReadonlyMap<string, CatalogItem>;
  readonly reducedMotion: boolean;
  readonly feedback: FeedbackController;
  readonly preferences: PreferencesController;
  readonly onOpenItem: (slug: string, sourceEl: HTMLElement | null) => void;
  readonly onSectionChange: () => void;
}

export interface NavigationController {
  selectSection(section: RailSection, animate?: boolean, scrollTop?: boolean): void;
  submitSearch(query: string): void;
  clearSearch(): void;
  resetHome(): void;
  markCatalogReady(animate?: boolean): void;
  refreshView(animate?: boolean): void;
  handleResize(): void;
}

const CASCADE_STEP_MS = 24;
const CASCADE_MAX_DELAY_MS = 180;
const STAGE_SPRING: SpringConfig = { dampingRatio: 0.78, response: 0.30 };
const STAGE_OPACITY_SPRING: SpringConfig = { dampingRatio: 1.0, response: 0.16 };
const TITLE_REEL_SPRING: SpringConfig = { dampingRatio: 0.72, response: 0.28 };
const SECTION_ORDER: Record<RailSection, number> = {
  all: 0,
  apps: 1,
  games: 2,
  devcli: 3,
  repos: 4,
  saved: 5,
};

/**
 * Manages the spring-gliding left rail circle (with velocity squash-and-stretch),
 * section filtering, staggered tile entrance cascade, and card triggers.
 */
export function createNavigationController(
  opts: NavigationOptions
): NavigationController {
  const railNavList = document.getElementById('rail-nav-list');
  const railPill = document.getElementById('rail-active-pill');
  const navButtons = document.querySelectorAll<HTMLButtonElement>('[data-nav-category]');
  const seeAllButtons = document.querySelectorAll<HTMLButtonElement>('[data-see-all]');
  const sections = document.querySelectorAll<HTMLElement>('[data-catalog-section]');
  const cards = document.querySelectorAll<HTMLElement>('[data-item-card]');
  const stageEl = document.getElementById('catalog-stage');
  const focusedHeader = document.getElementById('focused-header');
  const focusedTitle = document.getElementById('focused-title');
  const focusedCount = document.getElementById('focused-count');
  const heroSection = document.getElementById('hero-carousel-section');
  const emptyState = document.getElementById('empty-state');
  const emptyTitle = document.getElementById('empty-title');
  const emptySubtitle = document.getElementById('empty-subtitle');
  const emptyResetBtn = document.getElementById('empty-reset-btn');

  let activeSection: RailSection = 'all';
  let submittedQuery = '';
  let catalogReady = opts.bySlug.size > 0;
  let navDirection: 1 | -1 = 1;
  let animateTitleReel = false;

  const stageSpringY = new Spring1D(0, STAGE_SPRING);
  const stageSpringOp = new Spring1D(1, STAGE_OPACITY_SPRING);
  const titleSpringY = new Spring1D(0, TITLE_REEL_SPRING);

  const reelLoop = createSpringLoop((dt) => {
    const sy = stageSpringY.step(dt);
    const sop = stageSpringOp.step(dt);
    const ty = animateTitleReel ? titleSpringY.step(dt) : 0;

    const stageSettled =
      stageSpringY.isSettled(0.08, 0.5) && stageSpringOp.isSettled(0.004, 0.02);
    const titleSettled = !animateTitleReel || titleSpringY.isSettled(0.15, 0.8);

    if (stageEl) {
      if (stageSettled) {
        stageEl.style.transform = '';
        stageEl.style.opacity = '';
      } else {
        const scale = 1 - Math.min(Math.abs(sy) / 1600, 0.014);
        stageEl.style.transform = `translate3d(0, ${sy.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
        stageEl.style.opacity = Math.min(Math.max(sop, 0), 1).toFixed(3);
      }
    }

    if (focusedTitle) {
      if (titleSettled) {
        focusedTitle.style.transform = '';
        focusedTitle.style.opacity = '';
      } else {
        const titleOp = Math.min(1, Math.max(0, 1 - Math.abs(ty) / 115));
        focusedTitle.style.transform = `translate3d(0, ${ty.toFixed(2)}%, 0)`;
        focusedTitle.style.opacity = titleOp.toFixed(3);
      }
    }

    return stageSettled && titleSettled;
  });

  const railSpringY = new Spring1D(0, SPRING_SNAPPY);
  const railLoop = createSpringLoop((dt) => {
    if (!railPill) return true;
    const y = railSpringY.step(dt);
    if (railSpringY.isSettled(0.08, 0.5)) {
      railPill.style.transform = `translate3d(0, ${railSpringY.target}px, 0)`;
      return true;
    }
    const stretchY = 1 + Math.min(Math.abs(railSpringY.velocity) / 2600, 0.14);
    const squashX = 1 / Math.sqrt(stretchY);
    railPill.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0) scale(${squashX.toFixed(4)}, ${stretchY.toFixed(4)})`;
    return false;
  });

  const updateRailPill = (instant = false) => {
    if (!railPill || !railNavList) return;
    const activeBtn = railNavList.querySelector<HTMLButtonElement>(
      `[data-nav-category="${activeSection}"]`
    );
    if (!activeBtn) {
      railPill.style.opacity = '0';
      return;
    }

    railPill.style.opacity = '1';
    const targetY = activeBtn.offsetTop;

    if (instant || opts.reducedMotion) {
      railLoop.stop();
      railSpringY.snap(targetY);
      railPill.style.transform = `translate3d(0, ${targetY}px, 0)`;
      return;
    }

    railSpringY.setTarget(targetY, SPRING_SNAPPY);
    railLoop.start();
  };

  const playSectionReel = (animateTitle: boolean) => {
    animateTitleReel = animateTitle;

    if (opts.reducedMotion) {
      reelLoop.stop();
      stageSpringY.snap(0);
      titleSpringY.snap(0);
      stageSpringOp.snap(0.7);
      stageSpringOp.setTarget(1, STAGE_OPACITY_SPRING);
      reelLoop.start();
      return;
    }

    stageSpringY.snap(navDirection * 18);
    stageSpringY.setTarget(0, STAGE_SPRING);
    stageSpringOp.snap(0.2);
    stageSpringOp.setTarget(1, STAGE_OPACITY_SPRING);

    if (animateTitle) {
      titleSpringY.snap(navDirection * 105);
      titleSpringY.setTarget(0, TITLE_REEL_SPRING);
    } else {
      titleSpringY.snap(0);
      if (focusedTitle) {
        focusedTitle.style.transform = '';
        focusedTitle.style.opacity = '';
      }
    }

    reelLoop.start();
  };

  const triggerCascade = (animateTitle = false) => {
    playSectionReel(animateTitle);
    if (opts.reducedMotion) return;
    let index = 0;
    document
      .querySelectorAll<HTMLElement>(
        '[data-catalog-section]:not([hidden]) .surface-tile:not([hidden])'
      )
      .forEach((tile) => {
        tile.classList.remove('cascade-enter');
        tile.style.animationDelay = `${Math.min(index * CASCADE_STEP_MS, CASCADE_MAX_DELAY_MS)}ms`;
        void tile.offsetWidth;
        tile.classList.add('cascade-enter');
        index++;
      });
  };

  const renderView = (animate = false) => {
    navButtons.forEach((btn) => {
      const isActive = btn.dataset.navCategory === activeSection;
      btn.dataset.active = String(isActive);
      btn.setAttribute('aria-current', isActive ? 'page' : 'false');
    });

    const trimmedQuery = submittedQuery.trim();
    const hasQuery = trimmedQuery.length > 0;
    const isFocused = activeSection !== 'all' || hasQuery;

    if (focusedHeader) focusedHeader.hidden = !isFocused;
    if (heroSection) heroSection.hidden = isFocused;
    if (focusedTitle) {
      focusedTitle.textContent = hasQuery
        ? `Поиск: «${trimmedQuery}»`
        : RAIL_SECTION_TITLES[activeSection];
    }

    if (activeSection === 'repos' && !hasQuery) {
      sections.forEach((sec) => {
        sec.hidden = sec.dataset.catalogSection !== 'repos';
      });
      if (focusedCount) focusedCount.textContent = '4 менеджера';
      if (emptyState) emptyState.hidden = true;
      if (animate) triggerCascade(true);
      return;
    }

    let totalVisible = 0;

    sections.forEach((sec) => {
      const secKey = sec.dataset.catalogSection ?? '';
      if (secKey === 'repos') {
        sec.hidden = true;
        return;
      }

      const sectionAllowed =
        activeSection === 'all' ||
        activeSection === 'saved' ||
        hasQuery ||
        secKey === activeSection;

      let secVisible = 0;
      sec.querySelectorAll<HTMLElement>('[data-item-card]').forEach((card) => {
        const slug = card.dataset.itemCard ?? '';
        const item = opts.bySlug.get(slug);
        if (!item) return;

        const matchSaved = activeSection !== 'saved' || opts.preferences.isSaved(slug);
        const show = sectionAllowed && matchSaved && matchesCatalogQuery(item, trimmedQuery);
        card.hidden = !show;
        if (show) {
          secVisible++;
          totalVisible++;
        }
      });

      sec.hidden = secVisible === 0;
      const head = sec.querySelector<HTMLElement>('[data-section-head]');
      if (head) head.hidden = activeSection === secKey && !hasQuery;
    });

    if (focusedCount) focusedCount.textContent = `${totalVisible} шт.`;
    if (emptyState) {
      const showEmpty = catalogReady && totalVisible === 0;
      emptyState.hidden = !showEmpty;
      if (showEmpty) {
        const emptyCatalog = opts.bySlug.size === 0 && !hasQuery && activeSection === 'all';
        if (emptyTitle) {
          emptyTitle.textContent = emptyCatalog
            ? 'Каталог пока пуст'
            : activeSection === 'saved' && !hasQuery
              ? 'Нет сохранённых пакетов'
              : 'Ничего не найдено';
        }
        if (emptySubtitle) {
          emptySubtitle.textContent = emptyCatalog
            ? 'Здесь появятся пакеты, опубликованные через панель публикации.'
            : activeSection === 'saved' && !hasQuery
              ? 'Нажмите «Сохранить» в карточке любого пакета, чтобы быстро находить его здесь.'
              : 'Попробуйте изменить запрос или вернуться ко всем разделам.';
        }
        if (emptyResetBtn) {
          emptyResetBtn.hidden = emptyCatalog;
        }
      }
    }
    if (animate) triggerCascade(isFocused);
  };

  const selectSection = (section: RailSection, animate = true, scrollTop = false) => {
    navDirection = SECTION_ORDER[section] >= SECTION_ORDER[activeSection] ? 1 : -1;
    activeSection = section;
    submittedQuery = '';
    opts.onSectionChange();
    renderView(animate);
    updateRailPill();
    if (scrollTop) {
      window.scrollTo({ top: 0, behavior: opts.reducedMotion ? 'auto' : 'smooth' });
    }
  };

  const resetHome = () => {
    navDirection = -1;
    activeSection = 'all';
    submittedQuery = '';
    opts.onSectionChange();
    opts.feedback.pulseBrand();
    renderView(true);
    updateRailPill();
  };

  navButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const section = btn.dataset.navCategory as RailSection | undefined;
      if (section) selectSection(section, true, true);
    });
  });

  seeAllButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const section = btn.dataset.seeAll as RailSection | undefined;
      if (section) selectSection(section, true, false);
    });
  });

  cards.forEach((card) => {
    card.addEventListener('click', () => {
      const slug = card.dataset.itemCard;
      if (slug) opts.onOpenItem(slug, card);
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const slug = card.dataset.itemCard;
        if (slug) opts.onOpenItem(slug, card);
      }
    });
  });

  ['brand-home-btn', 'mobile-brand-btn', 'focused-back-btn', 'empty-reset-btn'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', resetHome);
  });

  renderView(false);
  requestAnimationFrame(() => updateRailPill(true));

  return {
    selectSection,
    submitSearch: (query) => {
      submittedQuery = query;
      renderView(true);
    },
    clearSearch: () => {
      submittedQuery = '';
      renderView(false);
    },
    resetHome,
    markCatalogReady: (animate = true) => {
      catalogReady = true;
      renderView(animate);
    },
    refreshView: (animate = false) => {
      renderView(animate);
    },
    handleResize: () => updateRailPill(true),
  };
}
