import type { RailSection } from '../lib/catalog';
import { Spring1D, createSpringLoop, type SpringConfig } from './spring';

export interface CarouselOptions {
  readonly reducedMotion: boolean;
  readonly onOpenItem: (slug: string, sourceEl: HTMLElement | null) => void;
  readonly onNavigate: (section: RailSection) => void;
}

export interface CarouselController {
  handleResize(): void;
}

const CAROUSEL_SPRING: SpringConfig = { dampingRatio: 0.9, response: 0.42 };
const SLIDE_GAP_PX = 16;

/**
 * Peeking spring hero carousel clamped to maxOffset so the last slide never
 * exposes trailing whitespace. Zero idle CPU once settled.
 */
export function createCarouselController(opts: CarouselOptions): CarouselController {
  const section = document.getElementById('hero-carousel-section');
  const track = document.getElementById('carousel-track');
  const prevBtn = document.getElementById('carousel-prev');
  const nextBtn = document.getElementById('carousel-next');
  const slides = Array.from(document.querySelectorAll<HTMLElement>('[data-carousel-slide]'));

  let activeIndex = 0;
  const springX = new Spring1D(0, CAROUSEL_SPRING);

  const loop = createSpringLoop((dt) => {
    if (!track) return true;
    const x = springX.step(dt);
    const settled = springX.isSettled(0.2, 1.0);
    track.style.transform = `translate3d(${settled ? springX.target : x.toFixed(2)}px, 0, 0)`;
    return settled;
  });

  const update = (instant = false) => {
    if (!track || !section || slides.length === 0) return;

    const viewportW = section.getBoundingClientRect().width;
    const slideW = slides[0].getBoundingClientRect().width;
    if (viewportW <= 0 || slideW <= 0) return;

    const totalW = slides.length * slideW + (slides.length - 1) * SLIDE_GAP_PX;
    const maxOffset = Math.max(totalW - viewportW, 0);
    const targetX = -Math.min(activeIndex * (slideW + SLIDE_GAP_PX), maxOffset);

    if (instant || opts.reducedMotion) {
      loop.stop();
      springX.snap(targetX);
      track.style.transform = `translate3d(${targetX}px, 0, 0)`;
      return;
    }

    springX.setTarget(targetX, CAROUSEL_SPRING);
    loop.start();
  };

  prevBtn?.addEventListener('click', () => {
    if (slides.length === 0) return;
    activeIndex = (activeIndex - 1 + slides.length) % slides.length;
    update(false);
  });

  nextBtn?.addEventListener('click', () => {
    if (slides.length === 0) return;
    activeIndex = (activeIndex + 1) % slides.length;
    update(false);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-hero-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const slug = btn.dataset.heroOpen;
      if (slug) {
        opts.onOpenItem(slug, btn.closest<HTMLElement>('[data-carousel-slide]'));
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-hero-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.heroNav as RailSection | undefined;
      if (target) opts.onNavigate(target);
    });
  });

  return {
    handleResize: () => update(true),
  };
}
