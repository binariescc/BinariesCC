import type { AppIconKind } from '../lib/icons';

export type HeroSlideAction =
  | { readonly type: 'open-item'; readonly slug: string }
  | { readonly type: 'navigate'; readonly section: 'repos' };

export type HeroSlideVisual =
  | { readonly type: 'app-icon'; readonly kind: AppIconKind }
  | { readonly type: 'terminal-badge' }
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
    id: 'binaries',
    meta: 'tar.zst · pkg.tar.zst · SHA-256',
    title: 'Нативные бинарники для Linux',
    description:
      'Прямые сборки программ, игр и CLI-утилит с проверкой контрольных сумм и чистой установкой под x86_64 и aarch64.',
    ctaLabel: 'Репозитории',
    action: { type: 'navigate', section: 'repos' },
    visual: { type: 'terminal-badge' },
  },
  {
    id: 'repos',
    meta: 'apt · pacman · dnf · apk',
    title: 'Обновления прямо из пакетника',
    description:
      'Инструкции и пакеты для основных пакетных менеджеров Linux без лишних обёрток и сторонних лончеров.',
    ctaLabel: 'Подключить',
    action: { type: 'navigate', section: 'repos' },
    visual: { type: 'repo-badge' },
  },
];
