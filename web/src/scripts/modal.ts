import {
  INSTALL_TABS,
  getArtifactForTab,
  getDownloadArtifact,
  getInstallCommand,
  type CatalogItem,
  type CatalogMirror,
  type InstallTab,
} from '../lib/catalog';
import type { FeedbackController } from './clipboard';
import type { PreferencesController } from './preferences';
import {
  SPRING_PLAYFUL,
  SPRING_SNAPPY,
  Spring1D,
  createSpringLoop,
  type SpringConfig,
} from './spring';

export interface ModalOptions {
  readonly bySlug: ReadonlyMap<string, CatalogItem>;
  readonly reducedMotion: boolean;
  readonly feedback: FeedbackController;
  readonly preferences: PreferencesController;
}

export interface ModalController {
  open(slug: string, sourceEl?: HTMLElement | null): void;
  close(): void;
  isOpen(): boolean;
  handleResize(): void;
}

const MORPH_OPEN_SPRING: SpringConfig = { dampingRatio: 0.84, response: 0.32 };
const MORPH_CLOSE_SPRING: SpringConfig = { dampingRatio: 0.94, response: 0.24 };
const CMD_REEL_SPRING: SpringConfig = { dampingRatio: 0.76, response: 0.28 };
const CMD_ROW_HEIGHT = 26;

function createMirrorRow(mirror: CatalogMirror): HTMLAnchorElement {
  const link = document.createElement('a');
  link.href = mirror.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.className =
    'code-strip flex items-center justify-between px-3.5 py-2 text-[12.5px] text-[var(--foreground)] no-underline transition-colors hover:bg-[var(--surface-hover)]';

  const label = document.createElement('span');
  label.className = 'font-medium';
  label.textContent = mirror.label;

  const region = document.createElement('span');
  region.className = 'mono-num text-[11px] text-[var(--muted-foreground)]';
  region.textContent = mirror.region;

  link.append(label, region);
  return link;
}

/**
 * Shared-element FLIP spring dialog with a sliding package-manager pill tab
 * indicator and a vertical odometer command reel. Zero idle CPU once settled.
 */
export function createModalController(opts: ModalOptions): ModalController {
  const scrim = document.getElementById('detail-modal-scrim');
  const sheet = document.getElementById('detail-modal-sheet');
  const inner = document.getElementById('detail-modal-inner');
  const closeBtn = document.getElementById('detail-modal-close') as HTMLButtonElement | null;
  const iconEl = document.getElementById('modal-icon') as HTMLImageElement | null;
  const nameEl = document.getElementById('modal-name');
  const versionEl = document.getElementById('modal-version');
  const metaEl = document.getElementById('modal-meta');
  const descEl = document.getElementById('modal-desc');
  const shaEl = document.getElementById('modal-sha');
  const mirrorsEl = document.getElementById('modal-mirrors');
  const saveBtn = document.getElementById('modal-save-btn') as HTMLButtonElement | null;
  const downloadBtn = document.getElementById('modal-download-btn') as HTMLButtonElement | null;
  const copyCmdBtn = document.getElementById('modal-copy-cmd') as HTMLButtonElement | null;
  const copyShaBtn = document.getElementById('modal-copy-sha') as HTMLButtonElement | null;
  const tabsList = document.getElementById('modal-tabs-list');
  const tabPill = document.getElementById('modal-tab-pill');
  const tabButtons = document.querySelectorAll<HTMLButtonElement>('[data-modal-tab]');
  const cmdTrack = document.getElementById('modal-cmd-track');
  const cmdSlots = document.querySelectorAll<HTMLElement>('[data-cmd-slot]');

  let activeSlug: string | null = null;
  let activeSourceEl: HTMLElement | null = null;
  let activeTab: InstallTab = opts.preferences.getPackageManager();
  let morphClosing = false;
  let closeStartDist = 0;
  let closeStartScale = 0;

  const morphTx = new Spring1D(0, SPRING_PLAYFUL);
  const morphTy = new Spring1D(0, SPRING_PLAYFUL);
  const morphSx = new Spring1D(1, SPRING_PLAYFUL);
  const morphSy = new Spring1D(1, SPRING_PLAYFUL);

  const tabSpringX = new Spring1D(0, SPRING_SNAPPY);
  const tabSpringW = new Spring1D(58, SPRING_SNAPPY);
  const cmdReelSpring = new Spring1D(0, CMD_REEL_SPRING);

  const finishCloseMorph = (hideSheet = true) => {
    morphLoop.stop();
    morphClosing = false;
    if (scrim && !activeSlug) {
      scrim.dataset.open = 'false';
    }
    if (sheet) {
      sheet.style.opacity = hideSheet ? '0' : '1';
      sheet.style.transform = '';
    }
    if (inner) {
      inner.style.opacity = '';
    }
  };

  const morphLoop = createSpringLoop((dt) => {
    if (!sheet) return true;
    const x = morphTx.step(dt);
    const y = morphTy.step(dt);
    const sx = morphSx.step(dt);
    const sy = morphSy.step(dt);
    sheet.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;

    const settled =
      morphTx.isSettled(0.25, 1.5) &&
      morphTy.isSettled(0.25, 1.5) &&
      morphSx.isSettled(0.002, 0.01) &&
      morphSy.isSettled(0.002, 0.01);

    if (morphClosing) {
      const remDist = Math.hypot(morphTx.target - x, morphTy.target - y);
      const remScale = Math.hypot(morphSx.target - sx, morphSy.target - sy);
      const distProgress =
        closeStartDist > 1 ? 1 - Math.min(remDist / closeStartDist, 1) : 1;
      const scaleProgress =
        closeStartScale > 0.005 ? 1 - Math.min(remScale / closeStartScale, 1) : 1;
      const progress =
        closeStartDist > 1 ? Math.min(distProgress, scaleProgress) : scaleProgress;

      // Keep the flying sheet solid through the first half of the flight, then blend into the card
      const sheetOpacity =
        progress < 0.52 ? 1 : Math.max(0, 1 - (progress - 0.52) / 0.42);
      sheet.style.opacity = sheetOpacity.toFixed(3);

      if (settled || sheetOpacity <= 0.01) {
        finishCloseMorph();
        return true;
      }
      return false;
    }

    if (settled) {
      sheet.style.transform = 'none';
      sheet.style.opacity = '';
    }
    return settled;
  });

  const tabLoop = createSpringLoop((dt) => {
    if (!tabPill) return true;
    const x = tabSpringX.step(dt);
    const w = tabSpringW.step(dt);
    const settled = tabSpringX.isSettled(0.1, 0.5) && tabSpringW.isSettled(0.1, 0.5);

    tabPill.style.transform = `translate3d(${settled ? tabSpringX.target : x.toFixed(2)}px, 0, 0)`;
    tabPill.style.width = `${settled ? tabSpringW.target : Math.max(w, 24).toFixed(1)}px`;
    return settled;
  });

  const cmdReelLoop = createSpringLoop((dt) => {
    if (!cmdTrack) return true;
    const y = cmdReelSpring.step(dt);
    const settled = cmdReelSpring.isSettled(0.08, 0.4);
    cmdTrack.style.transform = `translate3d(0, ${settled ? cmdReelSpring.target : y.toFixed(2)}px, 0)`;
    return settled;
  });

  const syncSaveButton = () => {
    if (!saveBtn || !activeSlug) return;
    const saved = opts.preferences.isSaved(activeSlug);
    saveBtn.setAttribute('aria-pressed', String(saved));
    saveBtn.textContent = saved ? 'Сохранено' : 'Сохранить';
  };

  const updateTabPill = (instant = false) => {
    if (!tabPill || !tabsList) return;
    const activeBtn = tabsList.querySelector<HTMLButtonElement>(
      `[data-modal-tab="${activeTab}"]`
    );
    if (!activeBtn) return;

    const tx = activeBtn.offsetLeft;
    const tw = activeBtn.offsetWidth;
    if (instant || opts.reducedMotion) {
      tabLoop.stop();
      tabSpringX.snap(tx);
      tabSpringW.snap(tw);
      tabPill.style.transform = `translate3d(${tx}px, 0, 0)`;
      tabPill.style.width = `${tw}px`;
      return;
    }

    tabSpringX.setTarget(tx, SPRING_SNAPPY);
    tabSpringW.setTarget(tw, SPRING_SNAPPY);
    tabLoop.start();
  };

  const syncActiveArtifactUI = (item: CatalogItem) => {
    const tabArtifact = getArtifactForTab(item, activeTab);
    if (shaEl) {
      shaEl.textContent = tabArtifact?.sha256 ?? item.sha256;
    }
    if (metaEl) {
      const sizeText = tabArtifact?.size ?? item.size;
      metaEl.textContent = `${item.license}, ${item.arch.join(' / ')}, ${item.libc}, ${sizeText}`;
    }
  };

  const renderCommandReel = (animateRoll: boolean) => {
    tabButtons.forEach((tab) => {
      tab.setAttribute('aria-pressed', String(tab.dataset.modalTab === activeTab));
    });
    updateTabPill(!animateRoll);

    if (activeSlug) {
      const currentItem = opts.bySlug.get(activeSlug);
      if (currentItem) syncActiveArtifactUI(currentItem);
    }

    if (!cmdTrack) return;
    const idx = Math.max(INSTALL_TABS.indexOf(activeTab), 0);
    const targetY = -idx * CMD_ROW_HEIGHT;

    if (!animateRoll || opts.reducedMotion) {
      cmdReelLoop.stop();
      cmdReelSpring.snap(targetY);
      cmdTrack.style.transform = `translate3d(0, ${targetY}px, 0)`;
      return;
    }

    cmdReelSpring.setTarget(targetY, CMD_REEL_SPRING);
    cmdReelLoop.start();
  };

  const computeOriginDelta = (sourceEl: HTMLElement | null) => {
    if (!sheet || !sourceEl) return { dx: 0, dy: 14, sx: 0.95, sy: 0.95 };

    const cardRect = sourceEl.getBoundingClientRect();
    const prevTransform = sheet.style.transform;
    sheet.style.transform = 'none';
    const sheetRect = sheet.getBoundingClientRect();
    sheet.style.transform = prevTransform;

    if (
      cardRect.width < 10 ||
      sheetRect.width < 10 ||
      cardRect.bottom <= 0 ||
      cardRect.top >= window.innerHeight ||
      cardRect.right <= 0 ||
      cardRect.left >= window.innerWidth
    ) {
      return { dx: 0, dy: 14, sx: 0.95, sy: 0.95 };
    }

    return {
      dx: cardRect.left + cardRect.width * 0.5 - (sheetRect.left + sheetRect.width * 0.5),
      dy: cardRect.top + cardRect.height * 0.5 - (sheetRect.top + sheetRect.height * 0.5),
      sx: Math.max(cardRect.width / sheetRect.width, 0.45),
      sy: Math.max(cardRect.height / sheetRect.height, 0.36),
    };
  };

  const open = (slug: string, sourceEl: HTMLElement | null = null) => {
    const item = opts.bySlug.get(slug);
    if (!item || !scrim || !sheet) return;

    morphClosing = false;
    activeSlug = slug;
    activeSourceEl = sourceEl;
    activeTab = opts.preferences.getPackageManager();

    if (iconEl) {
      iconEl.dataset.fallbackApplied = 'false';
      iconEl.src = item.iconSrc;
      iconEl.classList.toggle('rounded-[22%]', item.clipSquare);
    }
    if (nameEl) nameEl.textContent = item.name;
    if (versionEl) versionEl.textContent = `v${item.version}`;
    if (metaEl) {
      metaEl.textContent = `${item.license}, ${item.arch.join(' / ')}, ${item.libc}, ${item.size}`;
    }
    if (descEl) descEl.textContent = item.description;
    if (shaEl) shaEl.textContent = item.sha256;
    if (mirrorsEl) mirrorsEl.replaceChildren(...item.mirrors.map(createMirrorRow));

    cmdSlots.forEach((slot) => {
      const tab = slot.dataset.cmdSlot as InstallTab | undefined;
      if (tab) slot.textContent = getInstallCommand(item, tab);
    });

    syncSaveButton();
    sheet.scrollTop = 0;
    document.documentElement.dataset.modalOpen = 'true';
    scrim.dataset.open = 'true';
    scrim.setAttribute('aria-hidden', 'false');
    renderCommandReel(false);

    if (opts.reducedMotion) {
      morphLoop.stop();
      sheet.style.opacity = '1';
      sheet.style.transform = 'none';
      if (inner) inner.style.opacity = '1';
      closeBtn?.focus();
      return;
    }

    const delta = computeOriginDelta(sourceEl);
    morphLoop.stop();
    morphTx.snap(delta.dx);
    morphTy.snap(delta.dy);
    morphSx.snap(delta.sx);
    morphSy.snap(delta.sy);
    sheet.style.opacity = '1';
    sheet.style.transform = `translate3d(${delta.dx}px, ${delta.dy}px, 0) scale(${delta.sx}, ${delta.sy})`;

    if (inner) {
      inner.style.opacity = '0.25';
      requestAnimationFrame(() => {
        if (!morphClosing) inner.style.opacity = '1';
      });
    }

    morphTx.setTarget(0, MORPH_OPEN_SPRING);
    morphTy.setTarget(0, MORPH_OPEN_SPRING);
    morphSx.setTarget(1, MORPH_OPEN_SPRING);
    morphSy.setTarget(1, MORPH_OPEN_SPRING);
    morphLoop.start();

    requestAnimationFrame(() => updateTabPill(true));
    closeBtn?.focus();
  };

  const close = () => {
    if (!scrim || !sheet || !activeSlug) return;
    const sourceEl = activeSourceEl;
    activeSlug = null;
    activeSourceEl = null;

    scrim.setAttribute('aria-hidden', 'true');
    delete document.documentElement.dataset.modalOpen;
    sourceEl?.focus({ preventScroll: true });

    if (opts.reducedMotion) {
      finishCloseMorph(false);
      return;
    }

    const delta = computeOriginDelta(sourceEl);
    closeStartDist = Math.hypot(delta.dx - morphTx.value, delta.dy - morphTy.value);
    closeStartScale = Math.hypot(delta.sx - morphSx.value, delta.sy - morphSy.value);

    // Keep scrim container opaque while its backdrop clears so the flying sheet stays visible
    morphClosing = true;
    scrim.dataset.open = 'closing';
    sheet.style.opacity = '1';
    if (inner) inner.style.opacity = '0.2';

    morphTx.setTarget(delta.dx, MORPH_CLOSE_SPRING);
    morphTy.setTarget(delta.dy, MORPH_CLOSE_SPRING);
    morphSx.setTarget(delta.sx, MORPH_CLOSE_SPRING);
    morphSy.setTarget(delta.sy, MORPH_CLOSE_SPRING);
    morphLoop.start();
  };

  iconEl?.addEventListener('error', () => {
    if (iconEl.dataset.fallbackApplied === 'true') return;
    iconEl.dataset.fallbackApplied = 'true';
    iconEl.src = '/icons/ghostty.png';
  });

  closeBtn?.addEventListener('click', close);
  scrim?.addEventListener('click', (e) => {
    if (e.target === scrim) close();
  });

  // Keyboard focus trap while DetailModal is open
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || !activeSlug || !sheet) return;
    const focusables = Array.from(
      sheet.querySelectorAll<HTMLElement>(
        'button:not([disabled]):not([hidden]), a[href]:not([hidden]), [tabindex]:not([tabindex="-1"]):not([hidden])'
      )
    ).filter((el) => el.offsetParent !== null);
    if (focusables.length === 0) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const current = document.activeElement as HTMLElement | null;

    if (!current || !sheet.contains(current)) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && current === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && current === last) {
      e.preventDefault();
      first.focus();
    }
  });

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.modalTab as InstallTab | undefined;
      if (!tab || !activeSlug) return;
      activeTab = tab;
      renderCommandReel(true);
    });
  });

  copyCmdBtn?.addEventListener('click', () => {
    if (!activeSlug) return;
    const item = opts.bySlug.get(activeSlug);
    if (item) {
      void opts.feedback.copyText(
        getInstallCommand(item, activeTab),
        'Команда скопирована',
        copyCmdBtn
      );
    }
  });

  copyShaBtn?.addEventListener('click', () => {
    if (shaEl?.textContent) {
      void opts.feedback.copyText(shaEl.textContent, 'SHA256 скопирован', copyShaBtn);
    }
  });

  saveBtn?.addEventListener('click', () => {
    if (!activeSlug) return;
    opts.preferences.toggleSaved(activeSlug);
    syncSaveButton();
  });

  downloadBtn?.addEventListener('click', () => {
    if (!activeSlug) return;
    const item = opts.bySlug.get(activeSlug);
    if (!item) return;

    const artifact = getDownloadArtifact(item, activeTab);
    opts.feedback.pulseBrand();

    if (artifact) {
      opts.feedback.showToast(`Скачивание ${artifact.filename} (${artifact.size})`);
      window.location.assign(artifact.url);
      return;
    }

    opts.feedback.showToast(`Скачивание ${item.name} v${item.version} (${item.size})`);
    if (item.binaryUrl && item.binaryUrl.startsWith('https://')) {
      window.location.assign(item.binaryUrl);
    }
  });

  return {
    open,
    close,
    isOpen: () => activeSlug !== null,
    handleResize: () => updateTabPill(true),
  };
}
