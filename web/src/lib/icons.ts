export const APP_ICON_KINDS = [
  'ghostty',
  'zed',
  'blender',
  'obs',
  'krita',
  'veloren',
  'mindustry',
  'supertuxkart',
  'zero-ad',
  'ripgrep',
  'neovim',
  'btop',
] as const;

export type AppIconKind = (typeof APP_ICON_KINDS)[number];

export interface AppIconMeta {
  readonly src: string;
  readonly clipSquare?: boolean;
  readonly opticalPad?: string;
}

export const APP_ICON_META: Record<AppIconKind, AppIconMeta> = {
  ghostty: { src: '/icons/ghostty.png' },
  zed: { src: '/icons/zed.png' },
  blender: { src: '/icons/blender.svg', opticalPad: 'p-[2px]' },
  obs: { src: '/icons/obs.svg', opticalPad: 'p-[2px]' },
  krita: { src: '/icons/krita.png', opticalPad: 'p-[2px]' },
  veloren: { src: '/icons/veloren.png', opticalPad: 'p-[2px]' },
  mindustry: { src: '/icons/mindustry.png', clipSquare: true, opticalPad: 'p-[2px]' },
  supertuxkart: { src: '/icons/supertuxkart.png', opticalPad: 'p-[1px]' },
  'zero-ad': { src: '/icons/zero-ad.png', opticalPad: 'p-[2px]' },
  neovim: { src: '/icons/neovim.svg', opticalPad: 'p-[4px]' },
  ripgrep: { src: '/icons/ripgrep.svg', opticalPad: 'p-[1px]' },
  btop: { src: '/icons/btop.svg', opticalPad: 'p-[3px]' },
};
