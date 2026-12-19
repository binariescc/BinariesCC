import { Spring1D, createSpringLoop, type SpringConfig, type SpringLoop } from './spring';

export interface ReelTooltipItem {
  readonly trigger: HTMLElement;
  readonly label: string;
  readonly shortcut?: string;
}

export interface ReelTooltipOptions {
  readonly container: HTMLElement;
  readonly pillEl: HTMLElement;
  readonly reelEl: HTMLElement;
  readonly hoverPillEl?: HTMLElement | null;
  readonly items: readonly ReelTooltipItem[];
  readonly axis?: 'vertical' | 'horizontal';
  readonly rowHeight?: number;
  readonly offsetPx?: number;
}

export interface MountReelTooltipGroupOptions {
  readonly containerId: string;
  readonly anchorId: string;
  readonly reelId: string;
  readonly hoverPillId?: string;
  readonly triggerSelector: string;
  readonly axis: 'vertical' | 'horizontal';
  readonly offsetPx: number;
  readonly rowHeight?: number;
}

const PILL_POS_SPRING: SpringConfig = { dampingRatio: 0.78, response: 0.27 };
const PILL_SIZE_SPRING: SpringConfig = { dampingRatio: 0.82, response: 0.25 };
const REEL_SPRING: SpringConfig = { dampingRatio: 0.76, response: 0.29 };
const HOVER_BG_SPRING: SpringConfig = { dampingRatio: 0.84, response: 0.21 };
const LEAVE_GRACE_MS = 70;

/**
 * Shared morphing tooltip capsule with a vertical rolling text reel and
 * spring-gliding position, width, and hover indicator. Zero idle CPU.
 */
export class ReelTooltipController {
  private readonly opts: ReelTooltipOptions;
  private readonly rowHeight: number;
  private readonly axis: 'vertical' | 'horizontal';
  private readonly offsetPx: number;
  private readonly reducedMotion: boolean;
  private readonly loop: SpringLoop;

  private itemWidths: number[] = [];
  private itemOffsets: number[] = [];
  private isVisible = false;
  private activeIndex = -1;
  private hideTimer: number | null = null;

  private readonly posSpring = new Spring1D(0, PILL_POS_SPRING);
  private readonly widthSpring = new Spring1D(96, PILL_SIZE_SPRING);
  private readonly reelSpring = new Spring1D(0, REEL_SPRING);
  private readonly hoverPosSpring = new Spring1D(0, HOVER_BG_SPRING);

  constructor(opts: ReelTooltipOptions) {
    this.opts = opts;
    this.rowHeight = opts.rowHeight ?? 30;
    this.axis = opts.axis ?? 'vertical';
    this.offsetPx = opts.offsetPx ?? 12;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.loop = createSpringLoop((dt) => {
      this.posSpring.step(dt);
      this.widthSpring.step(dt);
      this.reelSpring.step(dt);
      this.hoverPosSpring.step(dt);

      const settled =
        this.posSpring.isSettled(0.1, 0.4) &&
        this.widthSpring.isSettled(0.15, 0.5) &&
        this.reelSpring.isSettled(0.08, 0.4) &&
        this.hoverPosSpring.isSettled(0.1, 0.4);

      if (settled) {
        this.posSpring.snap(this.posSpring.target);
        this.widthSpring.snap(this.widthSpring.target);
        this.reelSpring.snap(this.reelSpring.target);
        this.hoverPosSpring.snap(this.hoverPosSpring.target);
      }

      this.applyStyles();
      return settled;
    });

    this.buildReelDOM();
    this.measureWidths();
    this.bindEvents();

    document.fonts?.ready.then(() => {
      this.measureWidths();
      if (this.isVisible && this.activeIndex >= 0) {
        const { main, hoverY } = this.getTriggerCoord(this.activeIndex);
        this.loop.stop();
        this.posSpring.snap(main);
        this.widthSpring.snap(this.itemWidths[this.activeIndex] ?? 96);
        this.reelSpring.snap(this.getReelTarget(this.activeIndex));
        this.hoverPosSpring.snap(hoverY);
        this.applyStyles();
      }
    });
  }

  private buildReelDOM(): void {
    const { reelEl, items } = this.opts;
    reelEl.replaceChildren();
    reelEl.style.display = 'flex';
    reelEl.style.flexDirection = this.axis === 'horizontal' ? 'row' : 'column';
    reelEl.style.willChange = 'transform';

    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'reel-row';
      row.style.height = `${this.rowHeight}px`;

      const labelEl = document.createElement('span');
      labelEl.className = 'reel-label';
      labelEl.textContent = item.label;
      row.append(labelEl);

      if (item.shortcut) {
        const shortcutEl = document.createElement('span');
        shortcutEl.className = 'reel-shortcut mono-num';
        shortcutEl.textContent = item.shortcut;
        row.append(shortcutEl);
      }

      reelEl.append(row);
    }
  }

  private getReelTarget(index: number): number {
    if (this.axis === 'horizontal') {
      return -(this.itemOffsets[index] ?? 0);
    }
    return -index * this.rowHeight;
  }

  public measureWidths(): void {
    const rows = Array.from(this.opts.reelEl.querySelectorAll<HTMLElement>('.reel-row'));
    // Use offsetWidth (layout space) so closed scale(0.92-0.93) transforms never under-measure width.
    this.itemWidths = rows.map((row) => {
      const labelW = row.querySelector<HTMLElement>('.reel-label')?.offsetWidth ?? 0;
      const kbdEl = row.querySelector<HTMLElement>('.reel-shortcut');
      const kbdW = kbdEl ? kbdEl.offsetWidth + 8 : 0;
      return Math.max(Math.ceil(labelW + kbdW + 28), 64);
    });

    if (this.axis === 'horizontal') {
      let cursor = 0;
      this.itemOffsets = [];
      rows.forEach((row, idx) => {
        const w = this.itemWidths[idx] ?? 96;
        row.style.width = `${w}px`;
        this.itemOffsets.push(cursor);
        cursor += w;
      });
    }
  }

  public updateLabel(index: number, nextLabel: string): void {
    const row = this.opts.reelEl.querySelectorAll<HTMLElement>('.reel-row')[index];
    const labelEl = row?.querySelector<HTMLElement>('.reel-label');
    if (!labelEl) return;

    labelEl.textContent = nextLabel;
    this.measureWidths();
    if (this.isVisible && this.activeIndex >= 0) {
      const { main } = this.getTriggerCoord(this.activeIndex);
      const targetW = this.itemWidths[this.activeIndex] ?? 96;
      const targetReel = this.getReelTarget(this.activeIndex);
      if (this.reducedMotion) {
        this.loop.stop();
        this.posSpring.snap(main);
        this.widthSpring.snap(targetW);
        this.reelSpring.snap(targetReel);
        this.applyStyles();
        return;
      }
      this.posSpring.setTarget(main, PILL_POS_SPRING);
      this.widthSpring.setTarget(targetW, PILL_SIZE_SPRING);
      this.reelSpring.setTarget(targetReel, REEL_SPRING);
      this.loop.start();
    }
  }

  public hide(): void {
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    this.isVisible = false;
    this.activeIndex = -1;
    this.opts.pillEl.dataset.open = 'false';
    this.opts.pillEl.setAttribute('aria-hidden', 'true');
    if (this.opts.hoverPillEl) {
      this.opts.hoverPillEl.dataset.open = 'false';
    }
  }

  public handleResize(): void {
    this.measureWidths();
    if (this.isVisible && this.activeIndex >= 0) {
      const { main, hoverY } = this.getTriggerCoord(this.activeIndex);
      this.loop.stop();
      this.posSpring.snap(main);
      this.widthSpring.snap(this.itemWidths[this.activeIndex] ?? 96);
      this.reelSpring.snap(this.getReelTarget(this.activeIndex));
      this.hoverPosSpring.snap(hoverY);
      this.applyStyles();
    }
  }

  private getTriggerCoord(index: number): { main: number; hoverY: number } {
    const trigger = this.opts.items[index]?.trigger;
    if (!trigger) return { main: 0, hoverY: 0 };

    const containerRect = this.opts.container.getBoundingClientRect();
    const trRect = trigger.getBoundingClientRect();
    const hoverParentRect =
      this.opts.hoverPillEl?.parentElement?.getBoundingClientRect() ?? containerRect;
    const hoverY = trRect.top - hoverParentRect.top;

    if (this.axis === 'vertical') {
      const centerY = trRect.top - containerRect.top + trRect.height * 0.5;
      return { main: centerY - this.rowHeight * 0.5, hoverY };
    }

    const centerX = trRect.left - containerRect.left + trRect.width * 0.5;
    const width = this.itemWidths[index] ?? 100;
    const idealX = centerX - width * 0.5;
    const maxX = containerRect.width - width;
    return { main: Math.min(idealX, maxX), hoverY };
  }

  private showAt(index: number): void {
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }

    if (this.itemWidths.every((w) => w <= 64)) {
      this.measureWidths();
    }

    const wasVisible = this.isVisible;
    const { main, hoverY } = this.getTriggerCoord(index);
    const targetW = this.itemWidths[index] ?? 100;
    const targetReel = this.getReelTarget(index);

    this.activeIndex = index;
    this.isVisible = true;
    this.opts.pillEl.dataset.open = 'true';
    this.opts.pillEl.setAttribute('aria-hidden', 'false');

    if (this.opts.hoverPillEl) {
      const inNavStack = this.opts.hoverPillEl.parentElement?.contains(
        this.opts.items[index].trigger
      );
      this.opts.hoverPillEl.dataset.open = inNavStack ? 'true' : 'false';
    }

    if (!wasVisible || this.reducedMotion) {
      this.loop.stop();
      this.posSpring.snap(main);
      this.widthSpring.snap(targetW);
      this.reelSpring.snap(targetReel);
      this.hoverPosSpring.snap(hoverY);
      this.applyStyles();
      return;
    }

    this.posSpring.setTarget(main, PILL_POS_SPRING);
    this.widthSpring.setTarget(targetW, PILL_SIZE_SPRING);
    this.reelSpring.setTarget(targetReel, REEL_SPRING);
    this.hoverPosSpring.setTarget(hoverY, HOVER_BG_SPRING);
    this.loop.start();
  }

  private scheduleHide(): void {
    if (this.hideTimer !== null) window.clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => {
      this.isVisible = false;
      this.activeIndex = -1;
      this.opts.pillEl.dataset.open = 'false';
      this.opts.pillEl.setAttribute('aria-hidden', 'true');
      if (this.opts.hoverPillEl) {
        this.opts.hoverPillEl.dataset.open = 'false';
      }
      this.hideTimer = null;
    }, LEAVE_GRACE_MS);
  }

  private bindEvents(): void {
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

    this.opts.items.forEach((item, idx) => {
      item.trigger.addEventListener('pointerenter', (e) => {
        if (e.pointerType !== 'mouse' && !finePointer.matches) return;
        if (item.trigger.getAttribute('aria-expanded') === 'true') return;
        this.showAt(idx);
      });
      item.trigger.addEventListener('focus', () => {
        if (item.trigger.getAttribute('aria-expanded') === 'true') return;
        if (item.trigger.matches(':focus-visible')) this.showAt(idx);
      });
      item.trigger.addEventListener('blur', () => this.scheduleHide());
    });

    this.opts.container.addEventListener('pointerleave', () => this.scheduleHide());
  }

  private applyStyles(): void {
    const { pillEl, reelEl, hoverPillEl } = this.opts;
    const width = Math.max(this.widthSpring.value, 56);

    pillEl.style.width = `${width.toFixed(1)}px`;
    pillEl.style.height = `${this.rowHeight}px`;

    if (this.axis === 'vertical') {
      pillEl.style.transform = `translate3d(${this.offsetPx}px, ${this.posSpring.value.toFixed(2)}px, 0)`;
      if (hoverPillEl) {
        hoverPillEl.style.transform = `translate3d(0, ${this.hoverPosSpring.value.toFixed(2)}px, 0)`;
      }
      reelEl.style.transform = `translate3d(0, ${this.reelSpring.value.toFixed(2)}px, 0)`;
    } else {
      pillEl.style.transform = `translate3d(${this.posSpring.value.toFixed(2)}px, ${this.offsetPx}px, 0)`;
      reelEl.style.transform = `translate3d(${this.reelSpring.value.toFixed(2)}px, 0, 0)`;
    }
  }
}

export function mountReelTooltipGroup(
  cfg: MountReelTooltipGroupOptions
): ReelTooltipController | null {
  const container = document.getElementById(cfg.containerId);
  const pillEl = document.getElementById(cfg.anchorId);
  const reelEl = document.getElementById(cfg.reelId);
  if (!container || !pillEl || !reelEl) return null;

  const hoverPillEl = cfg.hoverPillId ? document.getElementById(cfg.hoverPillId) : null;
  const triggers = Array.from(container.querySelectorAll<HTMLElement>(cfg.triggerSelector));

  return new ReelTooltipController({
    container,
    pillEl,
    reelEl,
    hoverPillEl,
    axis: cfg.axis,
    offsetPx: cfg.offsetPx,
    rowHeight: cfg.rowHeight ?? 30,
    items: triggers.map((trigger) => ({
      trigger,
      label: trigger.dataset.reelLabel ?? '',
      shortcut: trigger.dataset.reelShortcut,
    })),
  });
}
