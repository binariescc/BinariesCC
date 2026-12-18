import type { AppIconKind } from '../lib/icons';

export type HeroSlideAction =
  | { readonly type: 'open-item'; readonly slug: string }
  | { readonly type: 'navigate'; readonly section: 'repos' };

export type HeroSlideVisual =
  | { readonly type: 'app-icon'; readonly kind: AppIconKind }
  | { readonly type: 'repo-badge' };

export interface HeroSlide {
  readonly id: string;
  readonly meta: string;
  readonly title: string;
  readonly description: string;
  readonly ctaLabel: string;
  readonly action: HeroSlideAction;
  readonly visual: HeroSlideVisual;
}

export const HERO_SLIDES: readonly HeroSlide[] = [
  {
    id: 'ghostty',
    meta: 'v1.1.3 · 14.8 MB',
    title: 'Ghostty для Linux',
    description:
      'Нативный GPU-терминал на Zig с OpenGL и Vulkan, сплитами и поддержкой Wayland из коробки.',
    ctaLabel: 'Подробнее',
    action: { type: 'open-item', slug: 'ghostty' },
    visual: { type: 'app-icon', kind: 'ghostty' },
  },
  {
    id: 'repos',
    meta: 'apt · pacman · dnf · apk',
    title: 'Обновления прямо из пакетника',
    description:
      'Подписанные статические репозитории на Cloudflare R2 с проверкой GPG-ключей.',
    ctaLabel: 'Подключить',
    action: { type: 'navigate', section: 'repos' },
    visual: { type: 'repo-badge' },
  },
  {
    id: 'veloren',
    meta: 'v0.17.0 · Vulkan',
    title: 'Veloren без Wine и Proton',
    description:
      'Открытая воксельная Action RPG на Rust с мультиплеером под x86_64 и aarch64.',
    ctaLabel: 'Открыть',
    action: { type: 'open-item', slug: 'veloren' },
    visual: { type: 'app-icon', kind: 'veloren' },
  },
];
